// marketplace.js: shared domain logic for Online Kabadiwala.
// Works identically against MongoDB (production/Vercel) and in-memory repos (local dev/tests).
import crypto from 'node:crypto';

const MATERIALS = ['paper', 'books', 'cardboard', 'plastic', 'iron', 'aluminium', 'copper', 'ewaste'];
const ANGLES = ['top', 'bottom', 'left', 'right', 'gate', 'collage', 'other'];
const DEFAULT_RATES = {
  paper: 40, books: 35, cardboard: 30, plastic: 60,
  iron: 120, aluminium: 350, copper: 1400, ewaste: 200,
};

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const round0 = (n) => Math.round(Number(n));

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function createMarketplace(repos) {
  // Simple per-key async mutex so concurrent requests (acceptBid, payout, withdraw)
  // serialize cleanly within a process.
  const locks = new Map();
  async function withLock(key, fn) {
    const prev = locks.get(key) || Promise.resolve();
    let release;
    const next = new Promise((r) => { release = r; });
    locks.set(key, next);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(key) === next) locks.delete(key);
    }
  }

  async function requireUser(userId) {
    const u = userId ? await repos.users.findById(userId) : null;
    if (!u) throw fail('Please log in', 401);
    return u;
  }

  async function requireAdmin(userId) {
    const u = await requireUser(userId);
    if (u.role !== 'admin') throw fail('Only admins can do this', 403);
    return u;
  }

  // Collector-only features: wrong role, pending or rejected accounts get 403.
  async function requireApprovedCollector(userId, wrongRoleMessage) {
    const u = await requireUser(userId);
    if (u.role !== 'collector') throw fail(wrongRoleMessage, 403);
    if (u.verification_status === 'rejected') throw fail('Your collector account was rejected', 403);
    if (u.verification_status !== 'approved') throw fail('Your collector account is waiting for admin approval', 403);
    return u;
  }

  async function listingCollectorId(listing) {
    if (!listing || !listing.accepted_bid_id) return null;
    const bid = await repos.bids.findById(listing.accepted_bid_id);
    return bid ? bid.collector_id : null;
  }

  async function isParty(listing, userId) {
    if (!listing || !userId) return false;
    if (listing.seller_id === userId) return true;
    return (await listingCollectorId(listing)) === userId;
  }

  function checkListingInput(items, lat, lng) {
    if (lat === null || lat === undefined || lng === null || lng === undefined
      || Number.isNaN(Number(lat)) || Number.isNaN(Number(lng))
      || lat < -90 || lat > 90 || lng < -180 || lng > 180
      || (Number(lat) === 0 && Number(lng) === 0)) {
      throw fail('Please drop a valid GPS pin');
    }
    if (!Array.isArray(items) || items.length === 0) throw fail('Add at least one item');
    if (items.length > 8) throw fail('At most 8 items per listing');
    const seen = new Set();
    for (const item of items) {
      const m = item.material;
      if (!MATERIALS.includes(m)) throw fail(`Unknown material: ${m || '(empty)'}`);
      if (seen.has(m)) throw fail(`Each material may appear only once: ${m}`);
      seen.add(m);
      const minKg = Number(item.est_min_kg);
      const maxKg = Number(item.est_max_kg);
      if (!Number.isFinite(minKg) || !Number.isFinite(maxKg) || minKg < 0 || maxKg <= 0 || maxKg < minKg || maxKg > 100000) {
        throw fail(`Weight range for ${m} is not valid`);
      }
    }
  }

  async function insertListing(sellerId, {
    items, lat, lng, accuracy_m = null, address = '', area = '', city = '',
    landmark = '', gate_note = '', bidding_hours = 24, schedule_id = null,
  }) {
    checkListingInput(items, lat, lng);
    const now = new Date();
    const hours = Math.max(1, Math.min(Number(bidding_hours) || 24, 168));
    const listingId = crypto.randomUUID();
    const doc = {
      id: listingId,
      seller_id: sellerId,
      status: 'open',
      approx_lat: round2(lat),
      approx_lng: round2(lng),
      area: area || '',
      city: city || '',
      bidding_closes_at: new Date(now.getTime() + hours * 3600 * 1000),
      accepted_bid_id: null,
      total_amount: null,
      schedule_id,
      location: {
        lat: Number(lat),
        lng: Number(lng),
        accuracy_m: accuracy_m ?? null,
        address: address || '',
        landmark: landmark || '',
        gate_note: gate_note || '',
      },
      items: items.map((i) => ({
        material: i.material,
        label: i.label || '',
        est_min_kg: Number(i.est_min_kg),
        est_max_kg: Number(i.est_max_kg),
        ai_confidence: i.ai_confidence === null || i.ai_confidence === undefined
          ? null
          : Math.min(1, Math.max(0, Number(i.ai_confidence))),
        accepted_rate_per_kg: null,
        final_weight_kg: null,
      })),
      photos: [],
      events: [{
        id: await repos.nextSeq('status_events'),
        status: 'open',
        actor_id: sellerId,
        note: 'Listing created',
        created_at: now,
      }],
      created_at: now,
      updated_at: now,
    };
    await repos.listings.create(doc);
    return listingId;
  }

  async function appendEvent(listing, status, actorId, note = '') {
    const ev = {
      id: await repos.nextSeq('status_events'),
      status,
      actor_id: actorId || null,
      note: note || '',
      created_at: new Date(),
    };
    listing.events.push(ev);
    return listing.events;
  }

  async function doPayout(listingId) {
    const listing = await repos.listings.findById(listingId);
    if (!listing) throw fail('Listing not found', 404);
    const existing = await repos.transactions.findByListingId(listingId);
    if (existing) return existing.id;
    if (!['weighed', 'disputed'].includes(listing.status)) {
      throw fail('This listing is not waiting for approval');
    }
    return repos.withTransaction(({ session }) => payoutInSession(listingId, session));
  }

  // The money movement itself. Runs inside the caller's transaction so that a
  // dispute resolution and its payout commit (or roll back) together.
  async function payoutInSession(listingId, session) {
    const again = await repos.transactions.findByListingId(listingId);
    if (again) return again.id;
    const current = await repos.listings.findById(listingId);
    if (!current || !['weighed', 'disputed'].includes(current.status)) throw fail('This listing is not waiting for approval');
    const collectorId = await listingCollectorId(current);
    if (!collectorId) throw fail('No accepted collector for this listing');
    const listing = current;
    await repos.wallets.ensure(collectorId, await repos.walletLedger.sumByUser(collectorId), { session });
    const updatedWallet = await repos.wallets.decrement(collectorId, Number(current.total_amount), { session });
    if (!updatedWallet) {
      throw fail(`Collector wallet balance is too low for this payout (needs Rs ${current.total_amount})`);
    }
    const now = new Date();
    const txId = crypto.randomUUID();
    await repos.transactions.create({
      id: txId,
      listing_id: current.id,
      seller_id: current.seller_id,
      collector_id: collectorId,
      amount: current.total_amount,
      created_at: now,
    }, { session });
    await repos.walletLedger.create({
      id: await repos.nextSeq('wallet_ledger'),
      user_id: collectorId,
      amount: -current.total_amount,
      kind: 'payout',
      transaction_id: txId,
      note: 'Paid for pickup',
      created_at: now,
    }, { session });
    await repos.walletLedger.create({
      id: await repos.nextSeq('wallet_ledger'),
      user_id: current.seller_id,
      amount: current.total_amount,
      kind: 'sale',
      transaction_id: txId,
      note: 'Scrap sale',
      created_at: now,
    }, { session });
    await repos.wallets.increment(current.seller_id, Number(current.total_amount), { session });
    const changed = await repos.listings.updateIfStatus
      ? await repos.listings.updateIfStatus(current.id, current.status, {
          status: 'completed',
          updated_at: now,
        }, { session })
      : true;
    if (!changed) throw fail('Listing status changed while payment was being processed');
    const completedEvent = {
      id: await repos.nextSeq('status_events'),
      status: 'completed',
      actor_id: listing.seller_id,
      note: 'Payment released',
      created_at: now,
    };
    await repos.listings.pushEvent(current.id, completedEvent, { session });
    return txId;
  }

  return {
    async seedDefaultRates() {
      if ((await repos.rates.count()) > 0) return;
      const now = new Date();
      for (const [material, rate] of Object.entries(DEFAULT_RATES)) {
        await repos.rates.create({
          id: await repos.nextSeq('rates'),
          material,
          rate_per_kg: rate,
          set_by: null,
          created_at: now,
        });
      }
    },

    async getProfile(userId) {
      const u = await repos.users.findById(userId);
      if (!u) return null;
      return {
        id: u.id,
        email: u.email,
        full_name: u.full_name,
        phone: u.phone,
        role: u.role,
        verification_status: u.verification_status,
        min_pickup_kg: u.min_pickup_kg,
        business_name: u.business_name ?? null,
        business_type: u.business_type ?? null,
      };
    },

    // ---------- Admin accounts & rates ----------

    async adminListUsers(adminId, status) {
      await requireAdmin(adminId);
      const users = await repos.users.list({ status });
      return Promise.all(users.map(async (u) => ({
        id: u.id,
        email: u.email,
        full_name: u.full_name,
        phone: u.phone,
        role: u.role,
        verification_status: u.verification_status,
        created_at: u.created_at,
        business_name: u.business_name ?? null,
        business_type: u.business_type ?? null,
        balance: await repos.walletLedger.sumByUser(u.id),
      })));
    },

    async adminSetVerification(adminId, userId, status) {
      await requireAdmin(adminId);
      if (!['pending', 'approved', 'rejected'].includes(status)) {
        throw fail('Status must be pending, approved or rejected');
      }
      const updated = await repos.users.updateById(userId, { verification_status: status });
      if (!updated) throw fail('User not found');
    },

    async adminTopup(adminId, userId, amount) {
      await requireAdmin(adminId);
      const n = Number(amount);
      if (!Number.isFinite(n) || round2(n) < 1 || n > 10000000) {
        throw fail('Top-up amount must be between 1 and 10,000,000');
      }
      const user = await repos.users.findById(userId);
      if (!user) throw fail('User not found');
      await repos.withTransaction(async ({ session }) => {
        await repos.walletLedger.create({
          id: await repos.nextSeq('wallet_ledger'),
          user_id: userId,
          amount: round2(n),
          kind: 'topup',
          transaction_id: null,
          note: 'Admin top-up',
          created_at: new Date(),
        }, { session });
        await repos.wallets.increment(userId, round2(n), { session });
      });
    },

    async latestRates() {
      const rows = await repos.rates.all();
      const latest = new Map();
      for (const r of rows) {
        if (!latest.has(r.material)) {
          latest.set(r.material, {
            id: r.id,
            material: r.material,
            rate_per_kg: r.rate_per_kg,
            created_at: r.created_at,
          });
        }
      }
      return [...latest.values()].sort((a, b) => a.material.localeCompare(b.material));
    },

    async adminSetRate(adminId, material, ratePerKg) {
      await requireAdmin(adminId);
      if (!MATERIALS.includes(material)) throw fail(`Unknown material: ${material}`);
      const n = Number(ratePerKg);
      if (!Number.isFinite(n) || round2(n) <= 0) throw fail('Rate must be at least 0.01');
      const id = await repos.nextSeq('rates');
      await repos.rates.create({
        id,
        material,
        rate_per_kg: round2(n),
        set_by: adminId,
        created_at: new Date(),
      });
      return id;
    },

    async adminDeleteRate(adminId, rateId) {
      await requireAdmin(adminId);
      return repos.rates.deleteById(rateId);
    },

    // ---------- Listings & photos ----------

    async createListing(sellerId, input) {
      const me = await repos.users.findById(sellerId);
      if (!me || !['household', 'business'].includes(me.role)) {
        throw fail('Only households and businesses can list scrap');
      }
      if (me.verification_status !== 'approved') {
        throw fail('Your account is waiting for admin approval');
      }
      return insertListing(me.id, input);
    },

    async listListings(user, { status } = {}) {
      const isAdmin = user.role === 'admin';
      const rows = await repos.listings.list({
        sellerId: isAdmin ? undefined : user.id,
        status: status || undefined,
        limit: 200,
      });
      const sellerUsers = await repos.users.findByIds(rows.map((l) => l.seller_id));
      const allUsers = new Map(sellerUsers.map((u) => [u.id, u]));
      const bidCounts = await repos.bids.countByListings(rows.map((l) => l.id));
      return rows.map((l) => ({
        id: l.id,
        status: l.status,
        area: l.area,
        city: l.city,
        created_at: l.created_at,
        bidding_closes_at: l.bidding_closes_at,
        total_amount: l.total_amount,
        seller_id: l.seller_id,
        seller_name: allUsers.get(l.seller_id)?.full_name || null,
        items: l.items.map((i) => ({
          material: i.material,
          label: i.label,
          est_min_kg: i.est_min_kg,
          est_max_kg: i.est_max_kg,
        })),
        bid_count: bidCounts.get(l.id) || 0,
        photo_count: l.photos.length,
      }));
    },

    async getListingDetail(user, listingId) {
      const l = await repos.listings.findById(listingId);
      if (!l) return null;

      const isAdmin = user.role === 'admin';
      const isSeller = l.seller_id === user.id;
      const collectorId = await listingCollectorId(l);
      const isChosenCollector = collectorId === user.id;
      const myBid = user.role === 'collector'
        ? await repos.bids.findByListingAndCollector(l.id, user.id)
        : null;
      const canSeeListing = isAdmin
        || isSeller
        || isChosenCollector
        || Boolean(myBid)
        || (user.role === 'collector' && user.verification_status === 'approved' && l.status === 'open');
      if (!canSeeListing) return null;

      const seller = await repos.users.findById(l.seller_id);
      let acceptedBid = null;
      if (l.accepted_bid_id) {
        const b = await repos.bids.findById(l.accepted_bid_id);
        if (b) {
          const cUser = await repos.users.findById(b.collector_id);
          const ratingStats = await repos.ratings.statsByCollector(b.collector_id);
          acceptedBid = {
            id: b.id,
            collector_id: b.collector_id,
            collector_name: cUser?.full_name || null,
            rating_avg: ratingStats.rating_avg,
            rating_count: ratingStats.rating_count,
          };
        }
      }
      const disputeDoc = await repos.disputes.findLatestByListing(l.id);
      const dispute = disputeDoc ? {
        id: disputeDoc.id,
        status: disputeDoc.status,
        reason: disputeDoc.reason,
        outcome: disputeDoc.outcome,
        resolution_note: disputeDoc.resolution_note,
        created_at: disputeDoc.created_at,
      } : null;
      const ratingDoc = await repos.ratings.findByListingId(l.id);
      const canSeeExactLocation = isAdmin || isSeller || isChosenCollector;

      return {
        listing: {
          id: l.id,
          seller_id: l.seller_id,
          status: l.status,
          approx_lat: l.approx_lat,
          approx_lng: l.approx_lng,
          area: l.area,
          city: l.city,
          bidding_closes_at: l.bidding_closes_at,
          accepted_bid_id: l.accepted_bid_id,
          total_amount: l.total_amount,
          schedule_id: l.schedule_id,
          created_at: l.created_at,
          updated_at: l.updated_at,
          seller_name: seller?.full_name || null,
        },
        items: l.items.map((i) => ({
          material: i.material,
          label: i.label,
          est_min_kg: i.est_min_kg,
          est_max_kg: i.est_max_kg,
          ai_confidence: i.ai_confidence,
          accepted_rate_per_kg: i.accepted_rate_per_kg,
          final_weight_kg: i.final_weight_kg,
        })),
        location: canSeeExactLocation ? l.location : null,
        photos: l.photos.map((p) => ({ id: p.id, path: p.path, angle: p.angle })),
        events: l.events.map((e) => ({ status: e.status, note: e.note, created_at: e.created_at })),
        accepted_bid: acceptedBid,
        dispute,
        rating: ratingDoc ? ratingDoc.rating : null,
        is_seller: isSeller,
      };
    },

    async getListingOwnerId(listingId) {
      const l = await repos.listings.findById(listingId);
      return l ? l.seller_id : null;
    },

    async addListingPhoto(sellerId, listingId, path, angle = 'other') {
      const l = await repos.listings.findById(listingId);
      if (!l || l.seller_id !== sellerId) {
        throw fail('You can add photos only to your own listing');
      }
      if (!path || !path.startsWith(`${sellerId}/`)) {
        throw fail('Photo must be inside your own folder');
      }
      if (!ANGLES.includes(angle)) {
        throw fail(`Unknown photo angle: ${angle}`);
      }
      const id = await repos.nextSeq('listing_photos');
      const photo = { id, path, angle, created_at: new Date() };
      const pushed = await repos.listings.pushPhotoIfCapacity
        ? await repos.listings.pushPhotoIfCapacity(l.id, photo)
        : false;
      if (!pushed) throw fail('A listing can have at most 8 photos');
      return id;
    },

    // ---------- Bids ----------

    async placeBid(collectorId, listingId, items, note = '') {
      const collector = await repos.users.findById(collectorId);
      if (!collector || collector.role !== 'collector' || collector.verification_status !== 'approved') {
        throw fail('Only approved collectors can bid', 403);
      }
      return withLock(`listing:${listingId}`, async () => {
        const l = await repos.listings.findById(listingId);
        if (!l) throw fail('Listing not found');
        if (l.status !== 'open' || new Date(l.bidding_closes_at) <= new Date()) {
          throw fail('Bidding is closed for this listing');
        }
        if (!Array.isArray(items)) throw fail('Give a rate for every material');
        const needed = l.items.map((i) => i.material).sort();
        const givenSet = [...new Set(items.map((x) => x.material))].sort();
        if (items.length !== needed.length || JSON.stringify(needed) !== JSON.stringify(givenSet)) {
          throw fail('Give exactly one rate for every material in the listing');
        }
        for (const item of items) {
          const r = Number(item.rate_per_kg);
          if (!Number.isFinite(r) || round2(r) <= 0) {
            throw fail(`Rate for ${item.material} must be at least 0.01`);
          }
        }
        const now = new Date();
        const bid = await repos.bids.upsert(listingId, collectorId, {
          id: crypto.randomUUID(),
          status: 'pending',
          note: note || '',
          items: items.map((x) => ({ material: x.material, rate_per_kg: round2(x.rate_per_kg) })),
          created_at: now,
          updated_at: now,
        });
        return bid.id;
      });
    },

    async withdrawBid(collectorId, listingId) {
      return withLock(`listing:${listingId}`, async () => {
        await requireApprovedCollector(collectorId, 'Only collectors can withdraw bids');
        const l = await repos.listings.findById(listingId);
        if (!l) throw fail('Listing not found');
        if (l.accepted_bid_id) {
          const accepted = await repos.bids.findById(l.accepted_bid_id);
          if (accepted?.collector_id === collectorId) throw fail('Accepted bids cannot be withdrawn');
        }
        const bid = await repos.bids.findByListingAndCollector(listingId, collectorId);
        if (!bid) throw fail('Bid not found');
        if (bid.status !== 'pending') throw fail('Only pending bids can be withdrawn');
        await repos.bids.updateById(bid.id, { status: 'rejected', updated_at: new Date() });
      });
    },

    async collectorBrowse(collectorId, { lat, lng, radius_km = 25, material, limit = 50, cursor } = {}) {
      await requireApprovedCollector(collectorId, 'Only collectors can browse listings');
      const now = new Date();
      const rows = await repos.listings.list({ status: 'open', limit: 100000 });
      const wantedLimit = Math.max(1, Math.min(Number(limit) || 50, 100));
      const radius = Math.max(0, Math.min(Number(radius_km) || 25, 100));
      const hasPin = lat !== undefined && lng !== undefined;
      const cursorDate = cursor ? new Date(cursor) : null;
      const myBids = new Map((await repos.bids.findByCollector(collectorId)).map((b) => [b.listing_id, b]));
      const result = [];
      // rows are newest first; the cursor is the created_at of the last row
      // already shown, so the next page holds only older listings.
      for (const l of rows) {
        if (new Date(l.bidding_closes_at) <= now) continue;
        if (cursorDate && new Date(l.created_at) >= cursorDate) continue;
        if (material && !l.items.some((i) => i.material === material)) continue;
        if (hasPin) {
          const rad = Math.PI / 180;
          const dLat = (l.approx_lat - Number(lat)) * rad;
          const dLng = (l.approx_lng - Number(lng)) * rad;
          const a = Math.sin(dLat / 2) ** 2 + Math.cos(Number(lat) * rad) * Math.cos(l.approx_lat * rad) * Math.sin(dLng / 2) ** 2;
          const km = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
          if (km > radius) continue;
        }
        const bid = myBids.get(l.id);
        result.push({
          id: l.id,
          created_at: l.created_at,
          status: l.status,
          approx_lat: l.approx_lat,
          approx_lng: l.approx_lng,
          area: l.area,
          city: l.city,
          bidding_closes_at: l.bidding_closes_at,
          time_left_seconds: Math.max(0, Math.floor((new Date(l.bidding_closes_at) - now) / 1000)),
          items: l.items.map((i) => ({ material: i.material, est_min_kg: i.est_min_kg, est_max_kg: i.est_max_kg })),
          bid_count: 0,
          my_bid: bid ? { id: bid.id, status: bid.status, note: bid.note, items: bid.items, updated_at: bid.updated_at } : null,
        });
        if (result.length >= wantedLimit) break;
      }
      const counts = await repos.bids.countByListings(result.map((r) => r.id));
      for (const r of result) r.bid_count = counts.get(r.id) || 0;
      const next = result.length === wantedLimit && result[result.length - 1]
        ? result[result.length - 1].created_at
        : null;
      return { items: result, next_cursor: next };
    },

    async collectorBids(collectorId) {
      await requireApprovedCollector(collectorId, 'Only collectors can view bids');
      return repos.bids.findByCollector ? repos.bids.findByCollector(collectorId) : [];
    },

    async collectorJobs(collectorId) {
      await requireApprovedCollector(collectorId, 'Only collectors can view jobs');
      const bids = repos.bids.findByCollector ? await repos.bids.findByCollector(collectorId) : [];
      const allowed = new Set(['accepted', 'on_the_way', 'arrived', 'weighed', 'disputed', 'completed']);
      const jobs = [];
      for (const bid of bids) {
        if (bid.status !== 'accepted') continue;
        const l = await repos.listings.findById(bid.listing_id);
        if (!l || !allowed.has(l.status)) continue;
        const nextAction = l.status === 'accepted' ? 'mark_on_the_way'
          : l.status === 'on_the_way' ? 'mark_arrived'
          : l.status === 'arrived' ? 'submit_weights'
          : l.status === 'weighed' || l.status === 'disputed' ? 'waiting_for_payment'
          : 'completed';
        jobs.push({
          id: l.id,
          status: l.status,
          bidding_closes_at: l.bidding_closes_at,
          total_amount: l.total_amount,
          location: l.location,
          items: l.items,
          next_allowed_action: nextAction,
        });
      }
      const balance = await repos.walletLedger.sumByUser(collectorId);
      return { balance, jobs };
    },

    async listListingBids(sellerId, listingId) {
      const l = await repos.listings.findById(listingId);
      if (!l || l.seller_id !== sellerId) return null;
      const bids = await repos.bids.findByListing(listingId);
      const itemMap = new Map(l.items.map((i) => [i.material, i]));
      const rows = await Promise.all(bids.map(async (b) => {
        const cUser = await repos.users.findById(b.collector_id);
        const ratingStats = await repos.ratings.statsByCollector(b.collector_id);
        const sortedItems = [...b.items].sort((a, b2) => a.material.localeCompare(b2.material));
        const est = sortedItems.reduce((sum, bi) => {
          const li = itemMap.get(bi.material);
          if (!li) return sum;
          return sum + bi.rate_per_kg * (li.est_min_kg + li.est_max_kg) / 2;
        }, 0);
        return {
          id: b.id,
          status: b.status,
          note: b.note,
          created_at: b.created_at,
          updated_at: b.updated_at,
          collector_id: b.collector_id,
          collector_name: cUser?.full_name || null,
          rating_avg: ratingStats.rating_avg,
          rating_count: ratingStats.rating_count,
          items: sortedItems,
          estimated_total: round0(est),
        };
      }));
      return rows.sort((a, b) => b.estimated_total - a.estimated_total || new Date(a.created_at) - new Date(b.created_at));
    },

    async acceptBid(sellerId, listingId, bidId) {
      return repos.withTransaction(async ({ session }) => {
        const bid = await repos.bids.findById(bidId);
        if (!bid || bid.listing_id !== listingId) {
          throw fail('This bid is not for this listing');
        }
        const l = await repos.listings.findById(listingId);
        if (!l) throw fail('Listing not found');
        if (l.seller_id !== sellerId) throw fail('Only the seller can accept a bid');
        if (l.status !== 'open') throw fail('This listing already has an accepted bid or is closed');
        if (bid.status !== 'pending') throw fail('This bid was withdrawn or is no longer available');

        const now = new Date();
        const rateByMaterial = new Map(bid.items.map((bi) => [bi.material, bi.rate_per_kg]));
        const items = l.items.map((item) => ({
          ...item,
          accepted_rate_per_kg: rateByMaterial.get(item.material) ?? item.accepted_rate_per_kg,
        }));
        const events = await appendEvent(l, 'accepted', sellerId, 'Bid accepted');
        const changed = await repos.listings.updateIfStatus
          ? await repos.listings.updateIfStatus(l.id, 'open', {
          status: 'accepted',
          accepted_bid_id: bid.id,
          items,
          updated_at: now,
        }, { session })
          : false;
        if (!changed) throw fail('Listing changed before the bid could be accepted');
        await repos.listings.pushEvent(l.id, events[events.length - 1], { session });
        await repos.bids.updateById(bid.id, { status: 'accepted', updated_at: now }, { session });
        await repos.bids.rejectOtherBids(l.id, bid.id, now, { session });
      });
    },

    // ---------- Pickup lifecycle ----------

    async setListingStatus(userId, listingId, status, note = '') {
      const user = await requireUser(userId);
      return repos.withTransaction(async ({ session }) => {
        const l = await repos.listings.findById(listingId);
        if (!l) throw fail('Listing not found');
        const collectorId = await listingCollectorId(l);
        const isChosenCollector = collectorId === user.id;

        if (status === 'on_the_way') {
          if (!isChosenCollector) throw fail('Only the chosen collector can do this');
          if (l.status !== 'accepted') throw fail('Listing must be accepted first');
        } else if (status === 'arrived') {
          if (!isChosenCollector) throw fail('Only the chosen collector can do this');
          if (l.status !== 'on_the_way') throw fail('Mark on the way first');
        } else if (status === 'cancelled') {
          if (user.role === 'admin') {
            if (['completed', 'cancelled', 'expired'].includes(l.status)) {
              throw fail('This listing is already closed');
            }
          } else if (l.seller_id === user.id) {
            if (!['open', 'accepted'].includes(l.status)) {
              throw fail('You can only cancel before the collector is on the way');
            }
          } else {
            throw fail('Only the seller can cancel this listing');
          }
        } else {
          throw fail(`Status ${status} cannot be set here`);
        }

        const now = new Date();
        const events = await appendEvent(l, status, user.id, note);
        const changed = await repos.listings.updateIfStatus
          ? await repos.listings.updateIfStatus(l.id, l.status, { status, updated_at: now }, { session })
          : false;
        if (!changed) throw fail('Listing status changed before this update');
        await repos.listings.pushEvent(l.id, events[events.length - 1], { session });
        if (status === 'cancelled') {
          await repos.bids.rejectPendingForListings([l.id], now, { session });
          if (l.accepted_bid_id) {
            await repos.bids.updateById(l.accepted_bid_id, { status: 'rejected', updated_at: now }, { session });
          }
        }
      });
    },

    async submitWeights(collectorId, listingId, weights) {
      return repos.withTransaction(async ({ session }) => {
        const l = await repos.listings.findById(listingId);
        if (!l) throw fail('Listing not found');
        if ((await listingCollectorId(l)) !== collectorId) {
          throw fail('Only the chosen collector can submit weights');
        }
        if (l.status !== 'arrived') {
          throw fail('Weights can be submitted only after arriving');
        }
        if (!Array.isArray(weights)) throw fail('Give a weight for every material');
        const needed = l.items.map((i) => i.material).sort();
        const givenSet = [...new Set(weights.map((x) => x.material))].sort();
        if (weights.length !== needed.length || JSON.stringify(needed) !== JSON.stringify(givenSet)) {
          throw fail('Give exactly one weight for every material');
        }
        const weightMap = new Map();
        for (const w of weights) {
          const val = Number(w.weight_kg);
          if (!Number.isFinite(val) || val < 0 || val > 100000) {
            throw fail(`Weight for ${w.material} is not valid`);
          }
          weightMap.set(w.material, round2(val));
        }
        const items = l.items.map((i) => ({
          ...i,
          final_weight_kg: weightMap.get(i.material),
        }));
        const total = round2(items.reduce((sum, i) => sum + i.final_weight_kg * (i.accepted_rate_per_kg || 0), 0));
        const now = new Date();
        const events = await appendEvent(l, 'weighed', collectorId, `Total Rs ${total}`);
        const changed = await repos.listings.updateIfStatus
          ? await repos.listings.updateIfStatus(l.id, 'arrived', {
          status: 'weighed',
          items,
          total_amount: total,
          updated_at: now,
        }, { session })
          : false;
        if (!changed) throw fail('Listing status changed before weights were submitted');
        await repos.listings.pushEvent(l.id, events[events.length - 1], { session });
        return total;
      });
    },

    // ---------- Wallet, payout, rating ----------

    async getWallet(userId) {
      const balance = await repos.walletLedger.sumByUser(userId);
      const ledger = (await repos.walletLedger.listByUser(userId, 100)).map((w) => ({
        id: w.id,
        amount: w.amount,
        kind: w.kind,
        note: w.note,
        created_at: w.created_at,
        listing_id: null,
        transaction_id: w.transaction_id,
      }));
      const txById = new Map((await repos.transactions.findByUser(userId)).map((t) => [t.id, t]));
      for (const row of ledger) {
        if (row.transaction_id && txById.has(row.transaction_id)) {
          row.listing_id = txById.get(row.transaction_id).listing_id;
        }
        delete row.transaction_id;
      }
      return { balance, ledger };
    },

    async walletWithdraw(userId, amount) {
      await requireUser(userId);
      return repos.withTransaction(async ({ session }) => {
        const n = Number(amount);
        if (!Number.isFinite(n) || round2(n) < 1) throw fail('Enter an amount of at least 1');
        await repos.wallets.ensure(userId, await repos.walletLedger.sumByUser(userId), { session });
        const updated = await repos.wallets.decrement(userId, round2(n), { session });
        if (!updated) throw fail('Not enough balance to withdraw this amount');
        await repos.walletLedger.create({
          id: await repos.nextSeq('wallet_ledger'),
          user_id: userId,
          amount: -round2(n),
          kind: 'withdraw',
          transaction_id: null,
          note: 'Withdrawal',
          created_at: new Date(),
        }, { session });
        return round2(updated.balance);
      });
    },

    async getTransactions(userId) {
      const txs = await repos.transactions.findByUser(userId);
      const weighed = await repos.listings.list({ sellerId: userId, status: 'weighed', limit: 200 });
      // Collector ids of weighed listings are needed too: on a first sale the
      // collector has no transaction yet, so their name would otherwise be missing.
      const weighedCollectors = new Map();
      for (const l of weighed) weighedCollectors.set(l.id, await listingCollectorId(l));
      const ids = [...txs.flatMap((t) => [t.seller_id, t.collector_id]), ...weighedCollectors.values()].filter(Boolean);
      const usersMap = new Map((await repos.users.findByIds(ids)).map((u) => [u.id, u]));
      const transactions = await Promise.all(txs.map(async (t) => {
        const r = await repos.ratings.findByListingId(t.listing_id);
        return {
          id: t.id,
          listing_id: t.listing_id,
          amount: t.amount,
          created_at: t.created_at,
          seller_id: t.seller_id,
          collector_id: t.collector_id,
          collector_name: usersMap.get(t.collector_id)?.full_name || null,
          seller_name: usersMap.get(t.seller_id)?.full_name || null,
          rating: r ? r.rating : null,
        };
      }));

      const awaiting_approval = await Promise.all(
        weighed
          .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))
          .map(async (l) => {
            const collectorId = weighedCollectors.get(l.id);
            return {
              listing_id: l.id,
              total_amount: l.total_amount,
              updated_at: l.updated_at,
              area: l.area,
              city: l.city,
              collector_name: collectorId ? usersMap.get(collectorId)?.full_name || null : null,
              items: l.items.map((i) => ({
                material: i.material,
                weight_kg: i.final_weight_kg,
                rate_per_kg: i.accepted_rate_per_kg,
                amount: round2((i.final_weight_kg || 0) * (i.accepted_rate_per_kg || 0)),
              })),
            };
          }),
      );
      return { transactions, awaiting_approval };
    },

    async approvePayout(sellerId, listingId) {
      return withLock(`listing:${listingId}`, async () => {
        const l = await repos.listings.findById(listingId);
        if (!l || l.seller_id !== sellerId) {
          throw fail('Only the seller can approve this payment');
        }
        if (l.status === 'disputed') throw fail('Resolve the open dispute before approving payout');
        return doPayout(listingId);
      });
    },

    async rateCollector(sellerId, listingId, rating, comment = '') {
      const l = await repos.listings.findById(listingId);
      if (!l || l.seller_id !== sellerId) {
        throw fail('You can only rate pickups of your own listings');
      }
      if (l.status !== 'completed') {
        throw fail('You can rate only after the sale is completed');
      }
      const r = Number(rating);
      if (!Number.isInteger(r) || r < 1 || r > 5) {
        throw fail('Rating must be 1 to 5 stars');
      }
      if (await repos.ratings.findByListingId(l.id)) {
        throw fail('You already rated this pickup', 409);
      }
      const collectorId = await listingCollectorId(l);
      await repos.ratings.create({
        id: await repos.nextSeq('ratings'),
        listing_id: l.id,
        seller_id: l.seller_id,
        collector_id: collectorId,
        rating: r,
        comment: String(comment || '').slice(0, 500),
        created_at: new Date(),
      });
    },

    // ---------- Chat ----------

    async getMessages(user, listingId, afterId = 0) {
      const l = await repos.listings.findById(listingId);
      if (!l) return null;
      const party = (await isParty(l, user.id)) || user.role === 'admin';
      if (!party) return null;
      const msgs = await repos.messages.findByListing(listingId, { afterId, limit: 200 });
      if (user.role !== 'admin') {
        await repos.messages.markRead(listingId, user.id, new Date());
      }
      const usersMap = new Map((await repos.users.findByIds(msgs.map((m) => m.sender_id))).map((u) => [u.id, u]));
      return msgs.map((m) => ({
        id: m.id,
        body: m.body,
        created_at: m.created_at,
        read_at: m.read_at,
        sender_id: m.sender_id,
        sender_name: usersMap.get(m.sender_id)?.full_name || null,
        mine: m.sender_id === user.id,
      }));
    },

    async sendMessage(userId, listingId, bodyText) {
      const l = await repos.listings.findById(listingId);
      if (!l || !(await listingCollectorId(l))) {
        throw fail('Chat opens after a bid is accepted');
      }
      if (!(await isParty(l, userId))) {
        throw fail('Only the seller and the chosen collector can chat');
      }
      const trimmed = String(bodyText || '').trim();
      if (!trimmed || String(bodyText).length > 1000) {
        throw fail('Message must be 1 to 1000 characters');
      }
      const id = await repos.nextSeq('messages');
      await repos.messages.create({
        id,
        listing_id: listingId,
        sender_id: userId,
        body: trimmed,
        read_at: null,
        created_at: new Date(),
      });
      return id;
    },

    // ---------- Disputes ----------

    async raiseDispute(userId, listingId, reason) {
      return repos.withTransaction(async ({ session }) => {
        const l = await repos.listings.findById(listingId);
        if (!l || !(await isParty(l, userId))) {
          throw fail('Only the seller or the chosen collector can raise a dispute');
        }
        if (await repos.disputes.findOpenByListing(l.id)) {
          throw fail('This listing already has an open dispute', 409);
        }
        if (l.status !== 'weighed') {
          throw fail('A dispute can be raised only after weighing and before payment');
        }
        const trimmed = String(reason || '').trim();
        if (trimmed.length < 3) throw fail('Please describe the problem');
        const id = crypto.randomUUID();
        const now = new Date();
        await repos.disputes.create({
          id,
          listing_id: l.id,
          raised_by: userId,
          reason: trimmed.slice(0, 1000),
          status: 'open',
          outcome: null,
          resolution_note: '',
          resolved_by: null,
          resolved_at: null,
          created_at: now,
        }, { session });
        const events = await appendEvent(l, 'disputed', userId, 'Dispute raised');
        const changed = await repos.listings.updateIfStatus
          ? await repos.listings.updateIfStatus(l.id, 'weighed', { status: 'disputed', updated_at: now }, { session })
          : false;
        if (!changed) throw fail('Listing status changed before the dispute could be raised');
        await repos.listings.pushEvent(l.id, events[events.length - 1], { session });
        return id;
      });
    },

    async listDisputes(adminId, status) {
      await requireAdmin(adminId);
      const disputes = await repos.disputes.list({ status });
      const ids = [];
      for (const d of disputes) {
        ids.push(d.raised_by);
        const l = await repos.listings.findById(d.listing_id);
        if (l) {
          ids.push(l.seller_id);
          const collectorId = await listingCollectorId(l);
          if (collectorId) ids.push(collectorId);
        }
      }
      const usersMap = new Map((await repos.users.findByIds(ids)).map((u) => [u.id, u]));
      return Promise.all(disputes.map(async (d) => {
        const l = await repos.listings.findById(d.listing_id);
        const collectorId = l ? await listingCollectorId(l) : null;
        const msgs = await repos.messages.findByListing(d.listing_id, { afterId: 0, limit: 200 });
        return {
          ...d,
          raised_by_name: usersMap.get(d.raised_by)?.full_name || null,
          listing_status: l?.status || null,
          total_amount: l?.total_amount ?? null,
          area: l?.area || '',
          city: l?.city || '',
          seller_name: l ? usersMap.get(l.seller_id)?.full_name || null : null,
          collector_name: collectorId ? usersMap.get(collectorId)?.full_name || null : null,
          items: (l?.items || []).map((i) => ({
            material: i.material,
            est_min_kg: i.est_min_kg,
            est_max_kg: i.est_max_kg,
            final_weight_kg: i.final_weight_kg,
            accepted_rate_per_kg: i.accepted_rate_per_kg,
          })),
          messages: msgs.map((m) => ({
            body: m.body,
            created_at: m.created_at,
            sender_name: usersMap.get(m.sender_id)?.full_name || null,
          })),
        };
      }));
    },

    async resolveDispute(adminId, disputeId, outcome, note = '') {
      await requireAdmin(adminId);
      if (!['payout', 'cancel'].includes(outcome)) {
        throw fail('Outcome must be payout or cancel');
      }
      const d = await repos.disputes.findById(disputeId);
      if (!d) throw fail('Dispute not found', 404);
      if (d.status !== 'open') throw fail('This dispute is already resolved', 409);
      return repos.withTransaction(async ({ session }) => {
        const l = await repos.listings.findById(d.listing_id);
        if (outcome === 'payout') {
          // Same transaction as the dispute update below: all or nothing.
          await payoutInSession(d.listing_id, session);
        } else {
          const now = new Date();
          const events = await appendEvent(l, 'cancelled', adminId, 'Cancelled by admin after dispute');
          const changed = await repos.listings.updateIfStatus
            ? await repos.listings.updateIfStatus(l.id, 'disputed', { status: 'cancelled', updated_at: now }, { session })
            : false;
          if (!changed) throw fail('Listing status changed while resolving the dispute');
          await repos.listings.pushEvent(l.id, events[events.length - 1], { session });
          if (l.accepted_bid_id) await repos.bids.updateById(l.accepted_bid_id, { status: 'rejected', updated_at: now }, { session });
        }
        const resolved = await repos.disputes.resolveIfOpen(d.id, {
          status: 'resolved',
          outcome,
          resolution_note: note || '',
          resolved_by: adminId,
          resolved_at: new Date(),
        }, { session });
        if (!resolved) throw fail('This dispute is already resolved', 409);
      });
    },

    // ---------- Weekly schedules ----------

    async listSchedules(sellerId) {
      return repos.schedules.findBySeller(sellerId);
    },

    async createSchedule(sellerId, weekday, template) {
      const u = await repos.users.findById(sellerId);
      if (!u || u.role !== 'business' || u.verification_status !== 'approved') {
        throw fail('Only approved businesses can schedule weekly pickups');
      }
      const wd = Number(weekday);
      if (!Number.isInteger(wd) || wd < 0 || wd > 6) {
        throw fail('Weekday must be 0 (Sunday) to 6 (Saturday)');
      }
      checkListingInput(template.items, template.lat, template.lng);
      const id = crypto.randomUUID();
      await repos.schedules.create({
        id,
        seller_id: sellerId,
        weekday: wd,
        template,
        active: true,
        last_created_on: null,
        created_at: new Date(),
      });
      return id;
    },

    async deleteSchedule(sellerId, scheduleId) {
      const deleted = await repos.schedules.deleteByIdAndSeller(scheduleId, sellerId);
      if (!deleted) throw fail('Schedule not found');
    },

    // ---------- AI accuracy & stats ----------

    async logAiAccuracy(adminId, listingId) {
      await requireAdmin(adminId);
      const l = await repos.listings.findById(listingId);
      const weighedItems = (l?.items || []).filter((i) => i.final_weight_kg !== null && i.final_weight_kg !== undefined);
      if (!weighedItems.length) {
        throw fail('This listing has not been weighed yet');
      }
      const now = new Date();
      for (const i of weighedItems) {
        const mid = (i.est_min_kg + i.est_max_kg) / 2;
        const pct = i.final_weight_kg === 0
          ? 100
          : round2(Math.abs(mid - i.final_weight_kg) / i.final_weight_kg * 100);
        const within = i.final_weight_kg >= i.est_min_kg && i.final_weight_kg <= i.est_max_kg;
        await repos.aiAccuracy.upsert({
          id: await repos.nextSeq('ai_accuracy_log'),
          listing_id: l.id,
          material: i.material,
          est_min_kg: i.est_min_kg,
          est_max_kg: i.est_max_kg,
          actual_kg: i.final_weight_kg,
          abs_error_pct: pct,
          within_range: within,
          logged_at: now,
        });
      }
      return weighedItems.length;
    },

    async getAiAccuracy(adminId) {
      await requireAdmin(adminId);
      const logs = await repos.aiAccuracy.all();
      const count = logs.length;
      const avgErr = count ? round2(logs.reduce((s, x) => s + x.abs_error_pct, 0) / count) : 0;
      const withinPct = count ? round2(100 * logs.filter((x) => x.within_range).length / count) : 0;

      const byMatMap = new Map();
      for (const l of logs) {
        if (!byMatMap.has(l.material)) byMatMap.set(l.material, []);
        byMatMap.get(l.material).push(l);
      }
      const by_material = [...byMatMap.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([material, arr]) => ({
          material,
          count: arr.length,
          avg_abs_error_pct: round2(arr.reduce((s, x) => s + x.abs_error_pct, 0) / arr.length),
          within_range_pct: round2(100 * arr.filter((x) => x.within_range).length / arr.length),
        }));

      const candidateListings = await repos.listings.list({
        statuses: ['weighed', 'disputed', 'completed'],
        limit: 50,
      });
      const loggedSet = await repos.aiAccuracy.loggedListingIds(candidateListings.map((l) => l.id));
      const candidates = candidateListings
        .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))
        .map((l) => ({
          id: l.id,
          status: l.status,
          area: l.area,
          city: l.city,
          updated_at: l.updated_at,
          logged: loggedSet.has(l.id),
        }));

      return {
        overall: { count, avg_abs_error_pct: avgErr, within_range_pct: withinPct },
        by_material,
        recent: logs.slice(0, 20).map(({ id, ...rest }) => rest),
        candidates,
      };
    },

    async adminStats(adminId) {
      await requireAdmin(adminId);
      const users = await repos.users.all();
      const users_by_role = {};
      let pending_verifications = 0;
      for (const u of users) {
        users_by_role[u.role] = (users_by_role[u.role] || 0) + 1;
        if (u.verification_status === 'pending') pending_verifications += 1;
      }

      const listings = await repos.listings.list({ limit: 100000 });
      const listings_by_status = {};
      const matMap = new Map();
      for (const l of listings) {
        listings_by_status[l.status] = (listings_by_status[l.status] || 0) + 1;
        if (l.status === 'completed') {
          for (const i of l.items) {
            const cur = matMap.get(i.material) || { material: i.material, kg: 0, amount: 0 };
            const w = Number(i.final_weight_kg || 0);
            cur.kg += w;
            cur.amount += w * Number(i.accepted_rate_per_kg || 0);
            matMap.set(i.material, cur);
          }
        }
      }
      const kg_by_material = [...matMap.values()]
        .sort((a, b) => a.material.localeCompare(b.material))
        .map((m) => ({ material: m.material, kg: round2(m.kg), amount: round2(m.amount) }));

      const txs = await repos.transactions.all();
      const completed_count = txs.length;
      const completed_value = round2(txs.reduce((s, t) => s + Number(t.amount || 0), 0));

      const since30 = new Date(Date.now() - 30 * 24 * 3600 * 1000);
      const dayMap = new Map();
      for (const t of txs) {
        const dt = new Date(t.created_at);
        if (dt >= since30) {
          const day = dt.toISOString().slice(0, 10);
          const cur = dayMap.get(day) || { day, count: 0, amount: 0 };
          cur.count += 1;
          cur.amount = round2(cur.amount + Number(t.amount || 0));
          dayMap.set(day, cur);
        }
      }
      const sales_by_day = [...dayMap.values()].sort((a, b) => a.day.localeCompare(b.day));
      const open_disputes = (await repos.disputes.list({ status: 'open' })).length;

      return {
        users_by_role,
        pending_verifications,
        listings_by_status,
        completed_count,
        completed_value,
        open_disputes,
        kg_by_material,
        sales_by_day,
      };
    },

    async sellerStats(userId) {
      await requireUser(userId);
      const txs = (await repos.transactions.findByUser(userId)).filter((t) => t.seller_id === userId);
      const listings = await repos.listings.list({ sellerId: userId, limit: 100000 });

      const completed_count = txs.length;
      const total_amount = round2(txs.reduce((s, t) => s + Number(t.amount || 0), 0));
      let total_kg = 0;
      let open_listings = 0;
      const matMap = new Map();
      for (const l of listings) {
        if (!['completed', 'cancelled', 'expired'].includes(l.status)) open_listings += 1;
        if (l.status === 'completed') {
          for (const i of l.items) {
            const w = Number(i.final_weight_kg || 0);
            total_kg += w;
            const cur = matMap.get(i.material) || { material: i.material, kg: 0, amount: 0 };
            cur.kg += w;
            cur.amount += w * Number(i.accepted_rate_per_kg || 0);
            matMap.set(i.material, cur);
          }
        }
      }
      const by_material = [...matMap.values()]
        .sort((a, b) => a.material.localeCompare(b.material))
        .map((m) => ({ material: m.material, kg: round2(m.kg), amount: round2(m.amount) }));

      const monthMap = new Map();
      for (const t of txs) {
        const month = new Date(t.created_at).toISOString().slice(0, 7);
        const cur = monthMap.get(month) || { month, count: 0, amount: 0 };
        cur.count += 1;
        cur.amount = round2(cur.amount + Number(t.amount || 0));
        monthMap.set(month, cur);
      }
      const by_month = [...monthMap.values()].sort((a, b) => a.month.localeCompare(b.month));

      return {
        completed_count,
        total_amount,
        total_kg: round2(total_kg),
        open_listings,
        by_material,
        by_month,
      };
    },

    // ---------- Background jobs ----------

    async expireOpenListings(noBidMinutes = 30) {
      const now = new Date();
      const cutoff = new Date(now.getTime() - noBidMinutes * 60 * 1000);
      const due = await repos.listings.findOpenForExpiry(now, cutoff);
      if (!due.length) return 0;
      let expired = 0;
      for (const l of due) {
        await repos.withTransaction(async ({ session }) => {
          const fresh = await repos.listings.findById(l.id);
          if (!fresh || fresh.status !== 'open') return;
          const event = {
            id: await repos.nextSeq('status_events'),
            status: 'expired',
            actor_id: null,
            note: 'Expired automatically',
            created_at: now,
          };
          const changed = await repos.listings.updateIfStatus
            ? await repos.listings.updateIfStatus(fresh.id, 'open', { status: 'expired', updated_at: now }, { session })
            : false;
          if (changed) {
            await repos.listings.pushEvent(fresh.id, event, { session });
            await repos.bids.rejectPendingForListings([fresh.id], now, { session });
            expired += 1;
          }
        });
      }
      return expired;
    },

    async createRecurringListings(today = new Date()) {
      const weekday = today.getDay();
      const todayStr = today.toISOString().slice(0, 10);
      const due = await repos.schedules.findDue(weekday, todayStr);
      let created = 0;
      for (const s of due) {
        const seller = await repos.users.findById(s.seller_id);
        if (!seller || seller.verification_status !== 'approved') continue;
        await insertListing(s.seller_id, {
          ...s.template,
          bidding_hours: 24,
          schedule_id: s.id,
        });
        await repos.schedules.updateLastCreated(s.id, todayStr);
        created += 1;
      }
      return created;
    },
  };
}

export { createMarketplace, MATERIALS, ANGLES };
