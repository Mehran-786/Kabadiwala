// memoryRepos.js: in-memory repository adapter used for local dev (`npm run dev`)
// and automated tests when MONGODB_URI is not set.

const clone = (v) => (v === null || v === undefined ? v : structuredClone(v));

function errWith(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function createMemoryRepos() {
  const seqs = new Map();
  const users = new Map();
  const refreshTokens = new Map();
  const rates = [];
  const listings = new Map();
  const bids = new Map();
  const messages = [];
  const transactions = new Map();
  const walletLedger = [];
  const disputes = new Map();
  const ratings = new Map();
  const schedules = new Map();
  const aiAccuracy = [];
  const photos = new Map();
  const wallets = new Map();

  return {
    async withTransaction(fn) {
      const snapshot = {
        users: clone(new Map(users)), listings: clone(new Map(listings)), bids: clone(new Map(bids)),
        messages: clone(messages), transactions: clone(new Map(transactions)), walletLedger: clone(walletLedger),
        disputes: clone(new Map(disputes)), ratings: clone(new Map(ratings)), schedules: clone(new Map(schedules)),
        aiAccuracy: clone(aiAccuracy), photos: clone(new Map(photos)), wallets: clone(new Map(wallets)),
      };
      try {
        return await fn({ session: {} });
      } catch (err) {
        users.clear(); for (const [k, v] of snapshot.users) users.set(k, v);
        listings.clear(); for (const [k, v] of snapshot.listings) listings.set(k, v);
        bids.clear(); for (const [k, v] of snapshot.bids) bids.set(k, v);
        messages.splice(0, messages.length, ...snapshot.messages);
        transactions.clear(); for (const [k, v] of snapshot.transactions) transactions.set(k, v);
        walletLedger.splice(0, walletLedger.length, ...snapshot.walletLedger);
        disputes.clear(); for (const [k, v] of snapshot.disputes) disputes.set(k, v);
        ratings.clear(); for (const [k, v] of snapshot.ratings) ratings.set(k, v);
        schedules.clear(); for (const [k, v] of snapshot.schedules) schedules.set(k, v);
        aiAccuracy.splice(0, aiAccuracy.length, ...snapshot.aiAccuracy);
        photos.clear(); for (const [k, v] of snapshot.photos) photos.set(k, v);
        wallets.clear(); for (const [k, v] of snapshot.wallets) wallets.set(k, v);
        throw err;
      }
    },
    async nextSeq(name) {
      const next = (seqs.get(name) || 0) + 1;
      seqs.set(name, next);
      return next;
    },

    users: {
      async findByIds(ids) {
        const set = new Set(ids);
        return [...users.values()].filter((u) => set.has(u.id)).map(clone);
      },
      async findById(id) { return clone(users.get(id) || null); },
      async findByEmail(email) {
        const lower = String(email || '').toLowerCase();
        for (const u of users.values()) {
          if (u.email === lower) return clone(u);
        }
        return null;
      },
      async list({ status } = {}) {
        return [...users.values()]
          .filter((u) => !status || u.verification_status === status)
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
          .map(clone);
      },
      async all() { return [...users.values()].map(clone); },
      async create(doc) {
        for (const u of users.values()) {
          if (u.email === doc.email) throw errWith('User already registered', 409);
        }
        const saved = clone(doc);
        users.set(saved.id, saved);
        return clone(saved);
      },
      async updateById(id, patch) {
        const u = users.get(id);
        if (!u) return null;
        Object.assign(u, clone(patch));
        return clone(u);
      },
    },

    refreshTokens: {
      async create(doc) {
        refreshTokens.set(doc.token, clone(doc));
      },
      async revokeToken(token) {
        const hit = typeof token === 'string' ? refreshTokens.get(token) : null;
        if (!hit) return false;
        hit.revoked_at = new Date();
        return true;
      },
      async consume(token, replacementToken = null) {
        if (typeof token !== 'string' || !/^[0-9a-f]{64}$/i.test(token)) return null;
        const hit = refreshTokens.get(token);
        if (!hit) return null;
        if (new Date(hit.expires_at) <= new Date()) return null;
        if (hit.revoked_at) return null;
        if (hit.used_at) {
          const graceUntil = new Date(new Date(hit.used_at).getTime() + 10000);
          if (new Date() <= graceUntil && hit.replacing_token) {
            return clone({ ...hit, rotating: true, replacement_token: hit.replacing_token });
          }
          for (const row of refreshTokens.values()) {
            if (row.family_id === hit.family_id) row.revoked_at = new Date();
          }
          return clone({ reused: true });
        }
        hit.used_at = new Date();
        hit.replacing_token = typeof replacementToken === 'string' && /^[0-9a-f]{64}$/i.test(replacementToken)
          ? replacementToken
          : null;
        if (hit.replacing_token) {
          refreshTokens.set(hit.replacing_token, clone({
            token: hit.replacing_token,
            user_id: hit.user_id,
            family_id: hit.family_id,
            expires_at: new Date(Date.now() + 30 * 24 * 3600 * 1000),
            used_at: null,
            replacing_token: null,
            revoked_at: null,
          }));
        }
        return clone({ ...hit, replacement_token: hit.replacing_token });
      },
    },

    rates: {
      async count() { return rates.length; },
      async all() {
        return [...rates]
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at) || b.id - a.id)
          .map(clone);
      },
      async create(doc) {
        const saved = clone(doc);
        rates.push(saved);
        return clone(saved);
      },
      async deleteById(id) {
        const idx = rates.findIndex((r) => r.id === Number(id));
        if (idx === -1) return false;
        rates.splice(idx, 1);
        return true;
      },
    },

    listings: {
      async findById(id) { return clone(listings.get(id) || null); },
      async list({ sellerId, status, statuses, limit = 200 } = {}) {
        return [...listings.values()]
          .filter((l) => (!sellerId || l.seller_id === sellerId)
            && (!status || l.status === status)
            && (!statuses || statuses.includes(l.status)))
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
          .slice(0, limit)
          .map(clone);
      },
      async findOpenForExpiry(now, cutoff) {
        const bidListingIds = new Set([...bids.values()].map((b) => b.listing_id));
        return [...listings.values()]
          .filter((l) => l.status === 'open' && (
            new Date(l.bidding_closes_at) <= now
            || (new Date(l.created_at) <= cutoff && !bidListingIds.has(l.id))
          ))
          .map(clone);
      },
      async create(doc) {
        const saved = clone(doc);
        listings.set(saved.id, saved);
        return clone(saved);
      },
      async updateById(id, patch) {
        const l = listings.get(id);
        if (!l) return null;
        Object.assign(l, clone(patch));
        return clone(l);
      },
      async updateIfStatus(id, expectedStatus, patch) {
        const l = listings.get(id);
        if (!l || l.status !== expectedStatus) return false;
        Object.assign(l, clone(patch));
        return true;
      },
      async pushEvent(id, event) {
        const l = listings.get(id);
        if (l) l.events.push(clone(event));
      },
      async pushPhotoIfCapacity(id, photo) {
        const l = listings.get(id);
        if (!l || l.photos.length >= 8) return false;
        l.photos.push(clone(photo));
        return true;
      },
    },

    bids: {
      async findById(id) { return clone(bids.get(id) || null); },
      async findByListingAndCollector(listingId, collectorId) {
        for (const b of bids.values()) {
          if (b.listing_id === listingId && b.collector_id === collectorId) return clone(b);
        }
        return null;
      },
      async findByListing(listingId) {
        return [...bids.values()]
          .filter((b) => b.listing_id === listingId)
          .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
          .map(clone);
      },
      async findByCollector(collectorId) {
        return [...bids.values()]
          .filter((b) => b.collector_id === collectorId)
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
          .map(clone);
      },
      async countByListing(listingId) {
        let n = 0;
        for (const b of bids.values()) if (b.listing_id === listingId) n += 1;
        return n;
      },
      async countByListings(listingIds) {
        const want = new Set(listingIds);
        const out = new Map();
        for (const b of bids.values()) if (want.has(b.listing_id)) out.set(b.listing_id, (out.get(b.listing_id) || 0) + 1);
        return out;
      },
      async upsert(listingId, collectorId, data) {
        for (const b of bids.values()) {
          if (b.listing_id === listingId && b.collector_id === collectorId) {
            b.note = data.note;
            b.items = clone(data.items);
            b.status = 'pending';
            b.updated_at = data.updated_at;
            return clone(b);
          }
        }
        const saved = clone({ ...data, status: 'pending', listing_id: listingId, collector_id: collectorId });
        bids.set(saved.id, saved);
        return clone(saved);
      },
      async updateById(id, patch) {
        const b = bids.get(id);
        if (!b) return null;
        Object.assign(b, clone(patch));
        return clone(b);
      },
      async rejectOtherBids(listingId, acceptedBidId, now) {
        for (const b of bids.values()) {
          if (b.listing_id === listingId && b.id !== acceptedBidId) {
            b.status = 'rejected';
            b.updated_at = now;
          }
        }
      },
      async rejectPendingForListings(listingIds, now) {
        const set = new Set(listingIds);
        for (const b of bids.values()) {
          if (set.has(b.listing_id) && b.status === 'pending') {
            b.status = 'rejected';
            b.updated_at = now;
          }
        }
      },
    },

    messages: {
      async findByListing(listingId, { afterId = 0, limit = 200 } = {}) {
        return messages
          .filter((m) => m.listing_id === listingId && m.id > afterId)
          .sort((a, b) => a.id - b.id)
          .slice(0, limit)
          .map(clone);
      },
      async create(doc) {
        const saved = clone(doc);
        messages.push(saved);
        return clone(saved);
      },
      async markRead(listingId, readerId, now) {
        let count = 0;
        for (const m of messages) {
          if (m.listing_id === listingId && m.sender_id !== readerId && !m.read_at) {
            m.read_at = now;
            count += 1;
          }
        }
        return count;
      },
    },

    transactions: {
      async findByListingId(listingId) {
        for (const t of transactions.values()) {
          if (t.listing_id === listingId) return clone(t);
        }
        return null;
      },
      async findByUser(userId) {
        return [...transactions.values()]
          .filter((t) => t.seller_id === userId || t.collector_id === userId)
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
          .map(clone);
      },
      async all() { return [...transactions.values()].map(clone); },
      async create(doc) {
        for (const t of transactions.values()) {
          if (t.listing_id === doc.listing_id) throw errWith('Transaction already exists', 400);
        }
        const saved = clone(doc);
        transactions.set(saved.id, saved);
        return clone(saved);
      },
    },

    walletLedger: {
      async sumByUser(userId) {
        let sum = 0;
        for (const w of walletLedger) if (w.user_id === userId) sum += Number(w.amount);
        return Math.round(sum * 100) / 100;
      },
      async listByUser(userId, limit = 100) {
        return walletLedger
          .filter((w) => w.user_id === userId)
          .sort((a, b) => b.id - a.id)
          .slice(0, limit)
          .map(clone);
      },
      async create(doc) {
        const saved = clone(doc);
        walletLedger.push(saved);
        return clone(saved);
      },
    },

    wallets: {
      async get(userId) {
        const row = wallets.get(userId);
        return row ? clone(row) : null;
      },
      async ensure(userId, balance = 0) {
        if (!wallets.has(userId)) wallets.set(userId, { user_id: userId, balance: Number(balance) || 0, version: 0 });
        return clone(wallets.get(userId));
      },
      async decrement(userId, amount) {
        const row = wallets.get(userId) || { user_id: userId, balance: 0, version: 0 };
        if (row.balance < amount) return null;
        row.balance = Math.round((row.balance - amount) * 100) / 100;
        row.version += 1;
        wallets.set(userId, row);
        return clone(row);
      },
      async increment(userId, amount) {
        const row = wallets.get(userId) || { user_id: userId, balance: 0, version: 0 };
        row.balance = Math.round((row.balance + amount) * 100) / 100;
        row.version += 1;
        wallets.set(userId, row);
        return clone(row);
      },
      async createMissing() {
        for (const w of walletLedger) {
          if (wallets.has(w.user_id)) continue;
          const sum = walletLedger.filter((x) => x.user_id === w.user_id).reduce((n, x) => n + Number(x.amount), 0);
          wallets.set(w.user_id, { user_id: w.user_id, balance: Math.round(sum * 100) / 100, version: 0 });
        }
      },
      async reconcile({ fix = false } = {}) {
        const ledger = new Map();
        for (const w of walletLedger) ledger.set(w.user_id, (ledger.get(w.user_id) || 0) + Number(w.amount));
        const mismatches = [];
        for (const userId of new Set([...ledger.keys(), ...wallets.keys()])) {
          const ledgerBalance = Math.round((ledger.get(userId) || 0) * 100) / 100;
          const row = wallets.get(userId);
          const walletBalance = row ? Math.round(row.balance * 100) / 100 : null;
          if (walletBalance === ledgerBalance || (walletBalance === null && ledgerBalance === 0)) continue;
          mismatches.push({ user_id: userId, ledger_balance: ledgerBalance, wallet_balance: walletBalance });
          if (fix) wallets.set(userId, { user_id: userId, balance: ledgerBalance, version: (row?.version || 0) + 1 });
        }
        return mismatches;
      },
    },

    disputes: {
      async findById(id) { return clone(disputes.get(id) || null); },
      async findOpenByListing(listingId) {
        for (const d of disputes.values()) {
          if (d.listing_id === listingId && d.status === 'open') return clone(d);
        }
        return null;
      },
      async findLatestByListing(listingId) {
        const list = [...disputes.values()]
          .filter((d) => d.listing_id === listingId)
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        return clone(list[0] || null);
      },
      async list({ status } = {}) {
        return [...disputes.values()]
          .filter((d) => !status || d.status === status)
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
          .map(clone);
      },
      async create(doc) {
        const saved = clone(doc);
        disputes.set(saved.id, saved);
        return clone(saved);
      },
      async updateById(id, patch) {
        const d = disputes.get(id);
        if (!d) return null;
        Object.assign(d, clone(patch));
        return clone(d);
      },
      async resolveIfOpen(id, patch) {
        const d = disputes.get(id);
        if (!d || d.status !== 'open') return false;
        Object.assign(d, clone(patch));
        return true;
      },
    },

    ratings: {
      async findByListingId(listingId) { return clone(ratings.get(listingId) || null); },
      async statsByCollector(collectorId) {
        const list = [...ratings.values()].filter((r) => r.collector_id === collectorId);
        if (!list.length) return { rating_avg: 0, rating_count: 0 };
        const avg = list.reduce((s, r) => s + r.rating, 0) / list.length;
        return { rating_avg: Math.round(avg * 100) / 100, rating_count: list.length };
      },
      async create(doc) {
        if (ratings.has(doc.listing_id)) throw errWith('You already rated this pickup', 409);
        const saved = clone(doc);
        ratings.set(saved.listing_id, saved);
        return clone(saved);
      },
    },

    schedules: {
      async findBySeller(sellerId) {
        return [...schedules.values()]
          .filter((s) => s.seller_id === sellerId)
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
          .map(clone);
      },
      async findDue(weekday, todayStr) {
        return [...schedules.values()]
          .filter((s) => s.active && s.weekday === weekday && (!s.last_created_on || s.last_created_on < todayStr))
          .map(clone);
      },
      async create(doc) {
        const saved = clone(doc);
        schedules.set(saved.id, saved);
        return clone(saved);
      },
      async updateLastCreated(id, dateStr) {
        const s = schedules.get(id);
        if (s) s.last_created_on = dateStr;
      },
      async deleteByIdAndSeller(id, sellerId) {
        const s = schedules.get(id);
        if (!s || s.seller_id !== sellerId) return false;
        schedules.delete(id);
        return true;
      },
    },

    aiAccuracy: {
      async all() {
        return [...aiAccuracy]
          .sort((a, b) => new Date(b.logged_at) - new Date(a.logged_at) || b.id - a.id)
          .map(clone);
      },
      async loggedListingIds(listingIds) {
        const want = new Set(listingIds);
        const found = new Set();
        for (const a of aiAccuracy) if (want.has(a.listing_id)) found.add(a.listing_id);
        return found;
      },
      async upsert(doc) {
        const idx = aiAccuracy.findIndex((a) => a.listing_id === doc.listing_id && a.material === doc.material);
        const saved = clone(doc);
        if (idx >= 0) {
          saved.id = aiAccuracy[idx].id;
          aiAccuracy[idx] = saved;
        } else {
          aiAccuracy.push(saved);
        }
        return clone(saved);
      },
    },

    photos: {
      async save(doc) {
        photos.set(doc.path, { ...doc, data: Buffer.from(doc.data) });
      },
      async deleteByPath(path) { photos.delete(path); },
      async findByPath(path) {
        const p = photos.get(path);
        return p ? { ...p, data: Buffer.from(p.data) } : null;
      },
    },

    async close() {},
  };
}

export { createMemoryRepos };
