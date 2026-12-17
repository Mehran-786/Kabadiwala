// listings.js (Husnain): listings, sealed bids, choosing a bid, pickup and weighing.
import crypto from 'node:crypto';
import express from 'express';
import expressValidator from 'express-validator';
import {
  Listing, Bid, User, Rating, Dispute, WalletLedger, MATERIALS, trusted, one, many, nextSeq, transaction,
  withLock, namesOf, collectorOf, changeStatus, round2, fail, validate, scalar, send,
} from './db.js';
import { requireRole } from './auth.js';

const { body, param, query } = expressValidator;
const STATUSES = ['open', 'accepted', 'on_the_way', 'arrived', 'weighed', 'disputed', 'completed', 'cancelled', 'expired'];
const sameMaterials = (given, items) => given.length === items.length
  && items.every((item) => given.some((x) => x.material === item.material));

// ---------- create and read ----------
export async function createListing(sellerId, input) {
  const seller = await one(User, { id: sellerId });
  if (!['household', 'business'].includes(seller?.role)) throw fail('Only households and businesses can list scrap');
  if (seller.verification_status !== 'approved') throw fail('Your account is waiting for admin approval');

  const lat = Number(input.lat);
  const lng = Number(input.lng);
  if (lat === 0 && lng === 0) throw fail('Please drop a valid GPS pin');
  const materials = new Set();
  for (const item of input.items) {
    if (materials.has(item.material)) throw fail(`Each material may appear only once: ${item.material}`);
    materials.add(item.material);
    if (!(item.est_max_kg >= item.est_min_kg)) throw fail(`Weight range for ${item.material} is not valid`);
  }

  const now = new Date();
  const id = crypto.randomUUID();
  await Listing.create({
    id,
    seller_id: sellerId,
    status: 'open',
    // Collectors only see the rough area: 2 decimals is about 1 km.
    approx_lat: round2(lat),
    approx_lng: round2(lng),
    area: input.area || '',
    city: input.city || '',
    bidding_closes_at: new Date(now.getTime() + 24 * 3600 * 1000),
    location: {
      lat, lng, accuracy_m: input.accuracy_m ?? null, address: input.address || '',
      landmark: input.landmark || '', gate_note: input.gate_note || '',
    },
    items: input.items.map((i) => ({
      material: i.material, label: i.label || '', est_min_kg: i.est_min_kg, est_max_kg: i.est_max_kg,
      ai_confidence: i.ai_confidence ?? null, accepted_rate_per_kg: null, final_weight_kg: null,
    })),
    events: [{ id: await nextSeq('status_events'), status: 'open', actor_id: sellerId, note: 'Listing created', created_at: now }],
    created_at: now,
    updated_at: now,
  });
  return id;
}

async function ratingOf(collectorId) {
  const ratings = await many(Rating, { collector_id: collectorId });
  const total = ratings.reduce((sum, r) => sum + r.rating, 0);
  return { rating_avg: ratings.length ? round2(total / ratings.length) : 0, rating_count: ratings.length };
}

async function bidCounts(listingIds) {
  const rows = await Bid.aggregate([{ $match: { listing_id: { $in: listingIds } } }, { $group: { _id: '$listing_id', n: { $sum: 1 } } }]);
  return new Map(rows.map((r) => [r._id, r.n]));
}

async function listListings(user, status) {
  const filter = user.role === 'admin' ? {} : { seller_id: user.id };
  if (status) filter.status = status;
  const rows = await many(Listing, filter, { created_at: -1 }).limit(200);
  const names = await namesOf(rows.map((l) => l.seller_id));
  const counts = await bidCounts(rows.map((l) => l.id));
  return rows.map((l) => ({
    id: l.id, status: l.status, area: l.area, city: l.city, created_at: l.created_at,
    bidding_closes_at: l.bidding_closes_at, total_amount: l.total_amount, seller_id: l.seller_id,
    seller_name: names.get(l.seller_id) || null,
    items: l.items.map(({ material, label, est_min_kg, est_max_kg }) => ({ material, label, est_min_kg, est_max_kg })),
    bid_count: counts.get(l.id) || 0,
  }));
}

async function listingDetail(user, listingId) {
  const l = await one(Listing, { id: listingId });
  if (!l) return null;
  const collectorId = await collectorOf(l);
  const isSeller = l.seller_id === user.id;
  const isChosen = collectorId === user.id;
  const isAdmin = user.role === 'admin';
  const canBrowse = user.role === 'collector' && (
    (user.verification_status === 'approved' && l.status === 'open')
    || Boolean(await one(Bid, { listing_id: l.id, collector_id: user.id })));
  if (!isAdmin && !isSeller && !isChosen && !canBrowse) return null;

  const names = await namesOf([l.seller_id, collectorId]);
  const [dispute] = await many(Dispute, { listing_id: l.id }, { created_at: -1 }).limit(1);
  const rating = await one(Rating, { listing_id: l.id });
  const { items, events, location, ...listing } = l;
  return {
    listing: { ...listing, seller_name: names.get(l.seller_id) || null },
    items,
    // The exact address is only for the seller, the chosen collector and admins.
    location: isAdmin || isSeller || isChosen ? location : null,
    events: events.map(({ status, note, created_at }) => ({ status, note, created_at })),
    accepted_bid: collectorId ? {
      id: l.accepted_bid_id, collector_id: collectorId, collector_name: names.get(collectorId) || null, ...(await ratingOf(collectorId)),
    } : null,
    dispute: dispute ? {
      id: dispute.id, status: dispute.status, reason: dispute.reason, outcome: dispute.outcome,
      resolution_note: dispute.resolution_note, created_at: dispute.created_at,
    } : null,
    rating: rating ? rating.rating : null,
    is_seller: isSeller,
  };
}

// ---------- sealed bids ----------
export function placeBid(collectorId, listingId, items, note = '') {
  return withLock(`listing:${listingId}`, async () => {
    const l = await one(Listing, { id: listingId });
    if (!l) throw fail('Listing not found');
    if (l.status !== 'open' || l.bidding_closes_at <= new Date()) throw fail('Bidding is closed for this listing');
    if (!sameMaterials(items, l.items)) throw fail('Give exactly one rate for every material in the listing');
    const now = new Date();
    // Bidding again replaces the old bid.
    const bid = await Bid.findOneAndUpdate(
      { listing_id: listingId, collector_id: collectorId },
      {
        $set: { note, items: items.map((x) => ({ material: x.material, rate_per_kg: round2(x.rate_per_kg) })), status: 'pending', updated_at: now },
        $setOnInsert: { id: crypto.randomUUID(), created_at: now },
      },
      { returnDocument: 'after', upsert: true, lean: true },
    );
    return bid.id;
  });
}

function withdrawBid(collectorId, listingId) {
  return withLock(`listing:${listingId}`, async () => {
    const l = await one(Listing, { id: listingId });
    if (!l) throw fail('Listing not found');
    if (await collectorOf(l) === collectorId) throw fail('Accepted bids cannot be withdrawn');
    const bid = await one(Bid, { listing_id: listingId, collector_id: collectorId });
    if (!bid) throw fail('Bid not found');
    if (bid.status !== 'pending') throw fail('Only pending bids can be withdrawn');
    await Bid.updateOne({ id: bid.id }, { $set: { status: 'rejected', updated_at: new Date() } });
  });
}

// The seller sees every bid, best estimated total first.
async function bidsForSeller(sellerId, listingId) {
  const l = await one(Listing, { id: listingId });
  if (!l || l.seller_id !== sellerId) return null;
  const bids = await many(Bid, { listing_id: listingId });
  const names = await namesOf(bids.map((b) => b.collector_id));
  const middleKg = new Map(l.items.map((i) => [i.material, (i.est_min_kg + i.est_max_kg) / 2]));
  const rows = await Promise.all(bids.map(async (b) => ({
    id: b.id, status: b.status, note: b.note, created_at: b.created_at, updated_at: b.updated_at,
    collector_id: b.collector_id, collector_name: names.get(b.collector_id) || null,
    ...(await ratingOf(b.collector_id)),
    items: [...b.items].sort((x, y) => x.material.localeCompare(y.material)),
    estimated_total: Math.round(b.items.reduce((sum, i) => sum + i.rate_per_kg * (middleKg.get(i.material) || 0), 0)),
  })));
  return rows.sort((a, b) => b.estimated_total - a.estimated_total || a.created_at - b.created_at);
}

// All steps happen in one transaction.
export function acceptBid(sellerId, listingId, bidId) {
  return transaction(async (session) => {
    const bid = await one(Bid, { id: bidId });
    if (!bid || bid.listing_id !== listingId) throw fail('This bid is not for this listing');
    const l = await one(Listing, { id: listingId });
    if (l.seller_id !== sellerId) throw fail('Only the seller can accept a bid');
    if (l.status !== 'open') throw fail('This listing already has an accepted bid or is closed');
    if (bid.status !== 'pending') throw fail('This bid was withdrawn or is no longer available');

    const rates = new Map(bid.items.map((i) => [i.material, i.rate_per_kg]));
    const items = l.items.map((i) => ({ ...i, accepted_rate_per_kg: rates.get(i.material) }));
    await changeStatus(listingId, 'open', 'accepted', { actorId: sellerId, note: 'Bid accepted', patch: { accepted_bid_id: bid.id, items }, session });
    const updated_at = new Date();
    await Bid.updateOne({ id: bid.id }, { $set: { status: 'accepted', updated_at } }, { session });
    await Bid.updateMany({ listing_id: listingId, id: trusted({ $ne: bid.id }) }, { $set: { status: 'rejected', updated_at } }, { session });
  });
}

// ---------- pickup: accepted → on_the_way → arrived → weighed ----------
export function setStatus(user, listingId, status, note = '') {
  return transaction(async (session) => {
    const l = await one(Listing, { id: listingId });
    if (!l) throw fail('Listing not found');
    if (status === 'cancelled') {
      if (user.role === 'admin') {
        if (['completed', 'cancelled', 'expired'].includes(l.status)) throw fail('This listing is already closed');
      } else if (l.seller_id !== user.id) {
        throw fail('Only the seller can cancel this listing');
      } else if (!['open', 'accepted'].includes(l.status)) {
        throw fail('You can only cancel before the collector is on the way');
      }
    } else {
      if (await collectorOf(l) !== user.id) throw fail('Only the chosen collector can do this');
      if (status === 'on_the_way' && l.status !== 'accepted') throw fail('Listing must be accepted first');
      if (status === 'arrived' && l.status !== 'on_the_way') throw fail('Mark on the way first');
    }
    await changeStatus(listingId, l.status, status, { actorId: user.id, note, session });
    if (status === 'cancelled') {
      await Bid.updateMany({ listing_id: listingId }, { $set: { status: 'rejected', updated_at: new Date() } }, { session });
    }
  });
}

export function submitWeights(collectorId, listingId, weights) {
  return transaction(async (session) => {
    const l = await one(Listing, { id: listingId });
    if (!l) throw fail('Listing not found');
    if (await collectorOf(l) !== collectorId) throw fail('Only the chosen collector can submit weights');
    if (l.status !== 'arrived') throw fail('Weights can be submitted only after arriving');
    if (!sameMaterials(weights, l.items)) throw fail('Give exactly one weight for every material');
    const kg = new Map(weights.map((w) => [w.material, round2(w.weight_kg)]));
    const items = l.items.map((i) => ({ ...i, final_weight_kg: kg.get(i.material) }));
    const total = round2(items.reduce((sum, i) => sum + i.final_weight_kg * i.accepted_rate_per_kg, 0));
    await changeStatus(listingId, 'arrived', 'weighed', { actorId: collectorId, note: `Total Rs ${total}`, patch: { items, total_amount: total }, session });
    return total;
  });
}

// Background job: close listings past the deadline, or with no bid after 30 minutes.
export async function expireListings() {
  const now = new Date();
  const halfHourAgo = new Date(now.getTime() - 30 * 60 * 1000);
  let expired = 0;
  for (const l of await many(Listing, { status: 'open' })) {
    const noBids = l.created_at <= halfHourAgo && !(await Bid.exists({ listing_id: l.id }));
    if (l.bidding_closes_at > now && !noBids) continue;
    await transaction(async (session) => {
      await changeStatus(l.id, 'open', 'expired', { note: 'Expired automatically', session });
      await Bid.updateMany({ listing_id: l.id }, { $set: { status: 'rejected', updated_at: now } }, { session });
    });
    expired += 1;
  }
  return expired;
}

// ---------- collector API (used by the mobile app) ----------
const distanceKm = (lat1, lng1, lat2, lng2) => {
  const rad = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lng2 - lng1) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a)); // 12742 = Earth's diameter in km
};

async function browse(collectorId, query) {
  const { lat, lng, material, cursor } = query;
  const radius = Number(query.radius_km) || 25; // query values arrive as text
  const limit = Number(query.limit) || 50;
  const now = new Date();
  const myBids = new Map((await many(Bid, { collector_id: collectorId })).map((b) => [b.listing_id, b]));
  // Newest first. The cursor is the date of the last row already shown.
  const rows = (await many(Listing, { status: 'open' }, { created_at: -1 })).filter((l) => l.bidding_closes_at > now
    && (!cursor || l.created_at < new Date(cursor))
    && (!material || l.items.some((i) => i.material === material))
    && (lat === undefined || lng === undefined || distanceKm(Number(lat), Number(lng), l.approx_lat, l.approx_lng) <= radius)).slice(0, limit);
  const counts = await bidCounts(rows.map((l) => l.id));
  const items = rows.map((l) => {
    const bid = myBids.get(l.id);
    return {
      id: l.id, created_at: l.created_at, status: l.status, approx_lat: l.approx_lat, approx_lng: l.approx_lng,
      area: l.area, city: l.city, bidding_closes_at: l.bidding_closes_at,
      time_left_seconds: Math.floor((l.bidding_closes_at - now) / 1000),
      items: l.items.map(({ material: m, est_min_kg, est_max_kg }) => ({ material: m, est_min_kg, est_max_kg })),
      bid_count: counts.get(l.id) || 0,
      my_bid: bid ? { id: bid.id, status: bid.status, note: bid.note, items: bid.items, updated_at: bid.updated_at } : null,
    };
  });
  return { items, next_cursor: rows.length === limit ? rows[rows.length - 1].created_at : null };
}

async function jobsFor(collectorId) {
  const next = {
    accepted: 'mark_on_the_way', on_the_way: 'mark_arrived', arrived: 'submit_weights',
    weighed: 'waiting_for_payment', disputed: 'waiting_for_payment', completed: 'completed',
  };
  const jobs = [];
  for (const bid of await many(Bid, { collector_id: collectorId, status: 'accepted' }, { created_at: -1 })) {
    const l = await one(Listing, { id: bid.listing_id });
    if (!next[l?.status]) continue;
    const { id, status, bidding_closes_at, total_amount, location, items } = l;
    jobs.push({ id, status, bidding_closes_at, total_amount, location, items, next_allowed_action: next[status] });
  }
  const ledger = await many(WalletLedger, { user_id: collectorId });
  return { balance: round2(ledger.reduce((sum, row) => sum + row.amount, 0)), jobs };
}

// ---------- routes ----------
const router = express.Router();
const sellers = requireRole('household', 'business');
const collector = requireRole('collector');
const approved = (req, res, next) => {
  if (req.user.verification_status === 'rejected') throw fail('Your collector account was rejected', 403);
  if (req.user.verification_status !== 'approved') throw fail('Your collector account is waiting for admin approval', 403);
  next();
};
const listingId = param('id').isUUID().withMessage('Invalid listing id');
const value = (name) => body(name).custom(scalar).bail();
const listingRules = [
  body('items').isArray({ min: 1, max: 8 }).withMessage('Add 1 to 8 items'),
  body('items.*').isObject().withMessage('Each item must be an object'),
  value('items.*.material').isIn(MATERIALS).withMessage('Unknown material'),
  value('items.*.est_min_kg').isFloat({ min: 0, max: 100000 }).withMessage('Minimum weight is not valid').toFloat(),
  value('items.*.est_max_kg').isFloat({ min: 0.5, max: 100000 }).withMessage('Maximum weight is not valid (at least 0.5 kg)').toFloat(),
  body('items.*.label').optional().isString().trim().isLength({ max: 60 }),
  body('items.*.ai_confidence').optional({ values: 'null' }).custom(scalar).bail().isFloat({ min: 0, max: 1 }).toFloat(),
  value('lat').isFloat({ min: -90, max: 90 }).withMessage('Drop a pin on the map').toFloat(),
  value('lng').isFloat({ min: -180, max: 180 }).withMessage('Drop a pin on the map').toFloat(),
  body('accuracy_m').optional({ values: 'null' }).custom(scalar).bail().isFloat({ min: 0, max: 100000 }).toFloat(),
  body('address').isString().trim().isLength({ min: 5, max: 200 }).withMessage('Enter the full address'),
  body('area').optional().isString().trim().isLength({ max: 80 }),
  body('city').optional().isString().trim().isLength({ max: 80 }),
  body('landmark').optional().isString().trim().isLength({ max: 120 }),
  body('gate_note').optional().isString().trim().isLength({ max: 200 }),
];

router.get('/listings', requireRole('household', 'business', 'admin'),
  query('status').optional().isIn(STATUSES).withMessage('Unknown status'), validate,
  async (req, res) => send(res, await listListings(req.user, req.query.status)));

router.post('/listings', sellers, ...listingRules, validate,
  async (req, res) => send(res, { id: await createListing(req.user.id, req.body) }, 201));

router.get('/listings/:id', requireRole(), listingId, validate, async (req, res) => {
  const data = await listingDetail(req.user, req.params.id);
  if (!data) return res.status(404).json({ ok: false, error: 'Listing not found' });
  return send(res, data);
});

router.post('/listings/:id/cancel', sellers, listingId, validate, async (req, res) => {
  await setStatus(req.user, req.params.id, 'cancelled', 'Cancelled by seller');
  send(res, { id: req.params.id, status: 'cancelled' });
});

router.post('/listings/:id/status', requireRole(), listingId,
  value('status').isIn(['on_the_way', 'arrived', 'cancelled']).withMessage('Unknown status'),
  body('note').optional().isString().trim().isLength({ max: 200 }), validate,
  async (req, res) => {
    await setStatus(req.user, req.params.id, req.body.status, req.body.note || '');
    send(res, { id: req.params.id, status: req.body.status });
  });

router.post('/listings/:id/weights', collector, listingId,
  body('weights').isArray({ min: 1, max: 8 }).withMessage('Give a weight for every material'),
  body('weights.*').isObject().withMessage('Each weight must be an object'),
  value('weights.*.material').isIn(MATERIALS).withMessage('Unknown material'),
  value('weights.*.weight_kg').isFloat({ min: 0, max: 100000 }).withMessage('Weight is not valid').toFloat(), validate,
  async (req, res) => send(res, { id: req.params.id, total_amount: await submitWeights(req.user.id, req.params.id, req.body.weights) }));

router.get('/listings/:id/bids', sellers, listingId, validate, async (req, res) => {
  const rows = await bidsForSeller(req.user.id, req.params.id);
  if (!rows) return res.status(404).json({ ok: false, error: 'Listing not found' });
  return send(res, rows);
});

router.post('/listings/:id/accept-bid', sellers, listingId,
  value('bid_id').isUUID().withMessage('Choose a bid'), validate,
  async (req, res) => {
    await acceptBid(req.user.id, req.params.id, req.body.bid_id);
    send(res, { id: req.params.id, accepted_bid_id: req.body.bid_id });
  });

router.get('/collector/listings', collector, approved,
  query('lat').optional().isFloat({ min: -90, max: 90 }).toFloat(),
  query('lng').optional().isFloat({ min: -180, max: 180 }).toFloat(),
  query('radius_km').optional().isFloat({ min: 0, max: 100 }).toFloat(),
  query('material').optional().isIn(MATERIALS).withMessage('Unknown material'),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('cursor').optional().isISO8601(), validate,
  async (req, res) => send(res, await browse(req.user.id, req.query)));

router.post('/listings/:id/bids', collector, approved, listingId,
  body('items').isArray({ min: 1, max: 8 }).withMessage('Give a rate for every material'),
  body('items.*').isObject().withMessage('Each rate must be an object'),
  value('items.*.material').isIn(MATERIALS).withMessage('Unknown material'),
  value('items.*.rate_per_kg').isFloat({ min: 0.01, max: 1000000 }).withMessage('Rate must be between 0.01 and 1,000,000 per kg').toFloat(),
  body('note').optional().isString().trim().isLength({ max: 300 }).withMessage('Note is too long'), validate,
  async (req, res) => send(res, { id: await placeBid(req.user.id, req.params.id, req.body.items, req.body.note || '') }, 201));

router.delete('/listings/:id/bids', collector, approved, listingId, validate, async (req, res) => {
  await withdrawBid(req.user.id, req.params.id);
  send(res, { listing_id: req.params.id, withdrawn: true });
});

router.get('/collector/bids', collector, approved,
  async (req, res) => send(res, await many(Bid, { collector_id: req.user.id }, { created_at: -1 })));

router.get('/collector/jobs', collector, approved, async (req, res) => send(res, await jobsFor(req.user.id)));

export default router;
