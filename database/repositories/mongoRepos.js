// mongoRepos.js: Mongoose repository adapter backed by MongoDB.
import mongoose from 'mongoose';

const { Schema } = mongoose;
// sanitizeFilter (set in server.js) turns any operator object in a filter into
// a literal match. Operators built here from validated values are marked
// trusted(); request-derived values are always plain strings or numbers.
const { trusted } = mongoose;
const safeString = (value) => typeof value === 'string' ? value : null;

const counterSchema = new Schema({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 },
}, { versionKey: false });

const userSchema = new Schema({
  id: { type: String, required: true, unique: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password_hash: { type: String, required: true },
  full_name: { type: String, default: '' },
  phone: { type: String, default: '' },
  role: { type: String, enum: ['household', 'business', 'collector', 'admin'], default: 'household' },
  verification_status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  business_name: { type: String, default: null },
  business_type: { type: String, default: null },
  min_pickup_kg: { type: Number, default: 0 },
  created_at: { type: Date, default: Date.now },
}, { versionKey: false });

const refreshTokenSchema = new Schema({
  token: { type: String, required: true, unique: true },
  user_id: { type: String, required: true },
  family_id: { type: String, required: true, index: true },
  used_at: { type: Date, default: null },
  replacing_token: { type: String, default: null },
  revoked_at: { type: Date, default: null },
  expires_at: { type: Date, required: true },
}, { versionKey: false });
refreshTokenSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });

const rateSchema = new Schema({
  id: { type: Number, required: true, unique: true },
  material: { type: String, required: true },
  rate_per_kg: { type: Number, required: true },
  set_by: { type: String, default: null },
  created_at: { type: Date, default: Date.now },
}, { versionKey: false });
rateSchema.index({ material: 1, created_at: -1, id: -1 });

const listingSchema = new Schema({
  id: { type: String, required: true, unique: true },
  seller_id: { type: String, required: true, index: true },
  status: { type: String, default: 'open', index: true },
  approx_lat: { type: Number, required: true },
  approx_lng: { type: Number, required: true },
  area: { type: String, default: '' },
  city: { type: String, default: '' },
  bidding_closes_at: { type: Date, required: true },
  accepted_bid_id: { type: String, default: null },
  total_amount: { type: Number, default: null },
  schedule_id: { type: String, default: null },
  location: { type: Schema.Types.Mixed, required: true },
  items: { type: [Schema.Types.Mixed], default: [] },
  photos: { type: [Schema.Types.Mixed], default: [] },
  events: { type: [Schema.Types.Mixed], default: [] },
  created_at: { type: Date, default: Date.now },
  updated_at: { type: Date, default: Date.now },
}, { versionKey: false });
listingSchema.index({ status: 1, bidding_closes_at: 1 });
listingSchema.index({ seller_id: 1, created_at: -1 });

const bidSchema = new Schema({
  id: { type: String, required: true, unique: true },
  listing_id: { type: String, required: true },
  collector_id: { type: String, required: true },
  status: { type: String, enum: ['pending', 'accepted', 'rejected'], default: 'pending' },
  note: { type: String, default: '' },
  items: { type: [Schema.Types.Mixed], default: [] },
  created_at: { type: Date, default: Date.now },
  updated_at: { type: Date, default: Date.now },
}, { versionKey: false });
bidSchema.index({ listing_id: 1, collector_id: 1 }, { unique: true });
bidSchema.index({ collector_id: 1, created_at: -1 });

const messageSchema = new Schema({
  id: { type: Number, required: true, unique: true },
  listing_id: { type: String, required: true },
  sender_id: { type: String, required: true },
  body: { type: String, required: true },
  read_at: { type: Date, default: null },
  created_at: { type: Date, default: Date.now },
}, { versionKey: false });
messageSchema.index({ listing_id: 1, id: 1 });

const transactionSchema = new Schema({
  id: { type: String, required: true, unique: true },
  listing_id: { type: String, required: true, unique: true },
  seller_id: { type: String, required: true },
  collector_id: { type: String, required: true },
  amount: { type: Number, required: true },
  created_at: { type: Date, default: Date.now },
}, { versionKey: false });
transactionSchema.index({ seller_id: 1 });
transactionSchema.index({ collector_id: 1 });

const walletLedgerSchema = new Schema({
  id: { type: Number, required: true, unique: true },
  user_id: { type: String, required: true },
  amount: { type: Number, required: true },
  kind: { type: String, enum: ['topup', 'sale', 'payout', 'withdraw'], required: true },
  transaction_id: { type: String, default: null },
  note: { type: String, default: '' },
  created_at: { type: Date, default: Date.now },
}, { versionKey: false });
walletLedgerSchema.index({ user_id: 1, id: -1 });

const disputeSchema = new Schema({
  id: { type: String, required: true, unique: true },
  listing_id: { type: String, required: true },
  raised_by: { type: String, required: true },
  reason: { type: String, required: true },
  status: { type: String, enum: ['open', 'resolved'], default: 'open' },
  outcome: { type: String, default: null },
  resolution_note: { type: String, default: '' },
  resolved_by: { type: String, default: null },
  resolved_at: { type: Date, default: null },
  created_at: { type: Date, default: Date.now },
}, { versionKey: false });
disputeSchema.index({ listing_id: 1 }, { unique: true, partialFilterExpression: { status: 'open' } });

const ratingSchema = new Schema({
  id: { type: Number, required: true, unique: true },
  listing_id: { type: String, required: true, unique: true },
  seller_id: { type: String, required: true },
  collector_id: { type: String, required: true, index: true },
  rating: { type: Number, required: true },
  comment: { type: String, default: '' },
  created_at: { type: Date, default: Date.now },
}, { versionKey: false });

const scheduleSchema = new Schema({
  id: { type: String, required: true, unique: true },
  seller_id: { type: String, required: true, index: true },
  weekday: { type: Number, required: true },
  template: { type: Schema.Types.Mixed, required: true },
  active: { type: Boolean, default: true },
  last_created_on: { type: String, default: null },
  created_at: { type: Date, default: Date.now },
}, { versionKey: false });

const aiAccuracySchema = new Schema({
  id: { type: Number, required: true, unique: true },
  listing_id: { type: String, required: true },
  material: { type: String, required: true },
  est_min_kg: { type: Number, required: true },
  est_max_kg: { type: Number, required: true },
  actual_kg: { type: Number, required: true },
  abs_error_pct: { type: Number, required: true },
  within_range: { type: Boolean, required: true },
  logged_at: { type: Date, default: Date.now },
}, { versionKey: false });
aiAccuracySchema.index({ listing_id: 1, material: 1 }, { unique: true });

const photoSchema = new Schema({
  path: { type: String, required: true, unique: true },
  data: { type: Buffer, required: true },
  content_type: { type: String, required: true },
  created_at: { type: Date, default: Date.now },
}, { versionKey: false });

const walletSchema = new Schema({
  user_id: { type: String, required: true, unique: true },
  balance: { type: Number, required: true, default: 0 },
  version: { type: Number, required: true, default: 0 },
}, { versionKey: false });

const stripId = (doc) => {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return rest;
};
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const strings = (ids) => [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string'))];

function createMongoRepos(conn) {
  const Counter = conn.model('Counter', counterSchema);
  const User = conn.model('User', userSchema);
  const RefreshToken = conn.model('RefreshToken', refreshTokenSchema);
  const Rate = conn.model('Rate', rateSchema);
  const Listing = conn.model('Listing', listingSchema);
  const Bid = conn.model('Bid', bidSchema);
  const Message = conn.model('Message', messageSchema);
  const Transaction = conn.model('Transaction', transactionSchema);
  const WalletLedger = conn.model('WalletLedger', walletLedgerSchema);
  const Dispute = conn.model('Dispute', disputeSchema);
  const Rating = conn.model('Rating', ratingSchema);
  const Schedule = conn.model('Schedule', scheduleSchema);
  const AiAccuracy = conn.model('AiAccuracy', aiAccuracySchema);
  const Photo = conn.model('Photo', photoSchema);
  const Wallet = conn.model('Wallet', walletSchema);

  return {
    syncIndexes: async () => {
      await Promise.all([
        User.syncIndexes(), RefreshToken.syncIndexes(), Rate.syncIndexes(), Listing.syncIndexes(),
        Bid.syncIndexes(), Message.syncIndexes(), Transaction.syncIndexes(), WalletLedger.syncIndexes(),
        Dispute.syncIndexes(), Rating.syncIndexes(), Schedule.syncIndexes(), AiAccuracy.syncIndexes(),
        Photo.syncIndexes(), Wallet.syncIndexes(),
      ]);
    },
    async withTransaction(fn) {
      const session = await conn.startSession();
      try {
        let result;
        await session.withTransaction(async () => {
          result = await fn({ session });
        });
        return result;
      } finally {
        await session.endSession();
      }
    },
    async nextSeq(name) {
      const doc = await Counter.findByIdAndUpdate(
        name,
        { $inc: { seq: 1 } },
        { returnDocument: 'after', upsert: true, lean: true },
      );
      return doc.seq;
    },

    users: {
      async findByIds(ids) {
        const unique = strings(ids);
        if (!unique.length) return [];
        return (await User.find({ id: trusted({ $in: unique }) }).lean()).map(stripId);
      },
      async findById(id) {
        if (typeof id !== 'string') return null;
        return stripId(await User.findOne({ id }).lean());
      },
      async findByEmail(email) {
        if (typeof email !== 'string') return null;
        return stripId(await User.findOne({ email: email.trim().toLowerCase() }).lean());
      },
      async list({ status } = {}) {
        const filter = status ? { verification_status: status } : {};
        return (await User.find(filter).sort({ created_at: -1 }).lean()).map(stripId);
      },
      async all() { return (await User.find({}).lean()).map(stripId); },
      async create(doc) {
        try {
          const created = await User.create(doc);
          return stripId(created.toObject());
        } catch (err) {
          if (err.code === 11000) throw Object.assign(new Error('User already registered'), { status: 409 });
          throw err;
        }
      },
      async updateById(id, patch) {
        return stripId(await User.findOneAndUpdate({ id }, { $set: patch }, { returnDocument: 'after', lean: true }));
      },
    },

    refreshTokens: {
      async create(doc) { await RefreshToken.create(doc); },
      async revokeToken(token) {
        if (typeof token !== 'string' || !/^[0-9a-f]{64}$/i.test(token)) return false;
        const doc = await RefreshToken.findOneAndUpdate(
          { token },
          { $set: { revoked_at: new Date() } },
          { returnDocument: 'after', lean: true },
        );
        return Boolean(doc);
      },
      async revokeFamily(familyId) {
        if (typeof familyId !== 'string') return 0;
        const res = await RefreshToken.updateMany({ family_id: familyId }, { $set: { revoked_at: new Date() } });
        return res.modifiedCount || 0;
      },
      async consume(token, replacementToken = null) {
        if (typeof token !== 'string' || !/^[0-9a-f]{64}$/i.test(token)) return null;
        const doc = await RefreshToken.findOne({ token }).lean();
        if (!doc || new Date(doc.expires_at) <= new Date()) return null;
        if (doc.revoked_at) return null;
        if (doc.used_at) {
          const graceUntil = new Date(new Date(doc.used_at).getTime() + 10000);
          if (new Date() <= graceUntil && doc.replacing_token) {
            return { ...stripId(doc), rotating: true, replacement_token: doc.replacing_token };
          }
          await RefreshToken.updateMany({ family_id: doc.family_id }, { $set: { revoked_at: new Date() } });
          return { reused: true };
        }
        const replacement = typeof replacementToken === 'string' && /^[0-9a-f]{64}$/i.test(replacementToken)
          ? replacementToken
          : null;
        const rotated = await RefreshToken.findOneAndUpdate(
          { token, used_at: null, revoked_at: null },
          { $set: { used_at: new Date(), replacing_token: replacement } },
          { returnDocument: 'after', lean: true },
        );
        if (!rotated) {
          const latest = await RefreshToken.findOne({ token }).lean();
          if (latest?.used_at && latest.replacing_token) {
            const graceUntil = new Date(new Date(latest.used_at).getTime() + 10000);
            if (new Date() <= graceUntil) return { ...stripId(latest), rotating: true, replacement_token: latest.replacing_token };
          }
          return null;
        }
        if (replacement) {
          await RefreshToken.create({
            token: replacement,
            user_id: doc.user_id,
            family_id: doc.family_id,
            expires_at: new Date(Date.now() + 30 * 24 * 3600 * 1000),
          });
        }
        return { ...stripId(doc), replacement_token: replacement };
      },
    },

    rates: {
      async count() { return Rate.countDocuments(); },
      async all() {
        return (await Rate.find({}).sort({ created_at: -1, id: -1 }).lean()).map(stripId);
      },
      async create(doc) {
        return stripId((await Rate.create(doc)).toObject());
      },
      async deleteById(id) {
        const res = await Rate.deleteOne({ id: Number(id) });
        return res.deletedCount > 0;
      },
    },

    listings: {
      async findById(id) { return stripId(await Listing.findOne({ id }).lean()); },
      async list({ sellerId, status, statuses, limit = 200 } = {}) {
        const filter = {};
        if (sellerId) filter.seller_id = String(sellerId);
        if (status) filter.status = String(status);
        else if (statuses) filter.status = trusted({ $in: strings(statuses) });
        const rows = await Listing.find(filter).sort({ created_at: -1 }).limit(Number(limit) || 200).lean();
        return rows.map(stripId);
      },
      async findOpenForExpiry(now, cutoff) {
        const open = await Listing.find({
          status: 'open',
          $or: [{ bidding_closes_at: trusted({ $lte: now }) }, { created_at: trusted({ $lte: cutoff }) }],
        }).lean();
        const withBids = new Set(await Bid.distinct('listing_id', { listing_id: trusted({ $in: open.map((l) => l.id) }) }));
        return open.filter((l) =>
          new Date(l.bidding_closes_at) <= now ||
          (new Date(l.created_at) <= cutoff && !withBids.has(l.id))
        ).map(stripId);
      },
      async create(doc) { return stripId((await Listing.create(doc)).toObject()); },
      async updateById(id, patch, { session } = {}) {
        return stripId(await Listing.findOneAndUpdate({ id }, { $set: patch }, { returnDocument: 'after', lean: true, session }));
      },
      async updateIfStatus(id, expectedStatus, patch, { session } = {}) {
        const res = await Listing.updateOne(
          { id, status: expectedStatus },
          { $set: patch },
          { session },
        );
        return res.matchedCount === 1;
      },
      async pushEvent(id, event, { session } = {}) {
        await Listing.updateOne({ id }, { $push: { events: event } }, { session });
      },
      // Atomic: the filter only matches while there is no 8th photo yet.
      async pushPhotoIfCapacity(id, photo, { session } = {}) {
        const res = await Listing.updateOne({ id, 'photos.7': trusted({ $exists: false }) }, { $push: { photos: photo } }, { session });
        return res.matchedCount === 1;
      },
    },

    bids: {
      async findById(id) { return stripId(await Bid.findOne({ id }).lean()); },
      async findByListingAndCollector(listingId, collectorId) {
        return stripId(await Bid.findOne({ listing_id: listingId, collector_id: collectorId }).lean());
      },
      async findByListing(listingId) {
        return (await Bid.find({ listing_id: listingId }).sort({ created_at: 1 }).lean()).map(stripId);
      },
      async findByCollector(collectorId) {
        if (typeof collectorId !== 'string') return [];
        return (await Bid.find({ collector_id: collectorId }).sort({ created_at: -1 }).lean()).map(stripId);
      },
      async countByListing(listingId) {
        return Bid.countDocuments({ listing_id: listingId });
      },
      // One query for many listings: Map(listing_id -> number of bids).
      async countByListings(listingIds) {
        const ids = strings(listingIds);
        if (!ids.length) return new Map();
        const rows = await Bid.aggregate([
          { $match: { listing_id: { $in: ids } } },
          { $group: { _id: '$listing_id', n: { $sum: 1 } } },
        ]);
        return new Map(rows.map((r) => [r._id, r.n]));
      },
      // Bidding again (also after a withdrawal) makes the bid pending again.
      async upsert(listingId, collectorId, data) {
        const doc = await Bid.findOneAndUpdate(
          { listing_id: listingId, collector_id: collectorId },
          {
            $set: { note: data.note, items: data.items, status: 'pending', updated_at: data.updated_at },
            $setOnInsert: { id: data.id, created_at: data.created_at },
          },
          { returnDocument: 'after', upsert: true, lean: true },
        );
        return stripId(doc);
      },
      async updateById(id, patch, { session } = {}) {
        return stripId(await Bid.findOneAndUpdate({ id }, { $set: patch }, { returnDocument: 'after', lean: true, session }));
      },
      async rejectOtherBids(listingId, acceptedBidId, now, { session } = {}) {
        await Bid.updateMany(
          { listing_id: listingId, id: trusted({ $ne: acceptedBidId }) },
          { $set: { status: 'rejected', updated_at: now } },
          { session },
        );
      },
      async rejectPendingForListings(listingIds, now, { session } = {}) {
        const ids = strings(listingIds);
        if (!ids.length) return;
        await Bid.updateMany(
          { listing_id: trusted({ $in: ids }), status: 'pending' },
          { $set: { status: 'rejected', updated_at: now } },
          { session },
        );
      },
    },

    messages: {
      async findByListing(listingId, { afterId = 0, limit = 200 } = {}) {
        return (await Message.find({ listing_id: listingId, id: trusted({ $gt: Number(afterId) || 0 }) })
          .sort({ id: 1 })
          .limit(limit)
          .lean()).map(stripId);
      },
      async create(doc) { return stripId((await Message.create(doc)).toObject()); },
      async markRead(listingId, readerId, now) {
        const res = await Message.updateMany(
          { listing_id: listingId, read_at: null, sender_id: trusted({ $ne: readerId }) },
          { $set: { read_at: now } },
        );
        return res.modifiedCount || 0;
      },
    },

    transactions: {
      async findByListingId(listingId) {
        return stripId(await Transaction.findOne({ listing_id: listingId }).lean());
      },
      async findByUser(userId) {
        if (typeof userId !== 'string') return [];
        const rows = await Transaction.find({ $or: [{ seller_id: userId }, { collector_id: userId }] }).sort({ created_at: -1 }).lean();
        return rows.map(stripId);
      },
      async all() { return (await Transaction.find({}).lean()).map(stripId); },
      async create(doc, { session } = {}) {
        const created = (await Transaction.create([doc], { session }))[0];
        return stripId(created.toObject());
      },
    },

    walletLedger: {
      async sumByUser(userId) {
        const agg = await WalletLedger.aggregate([
          { $match: { user_id: userId } },
          { $group: { _id: null, total: { $sum: '$amount' } } },
        ]);
        return Math.round(((agg[0] && agg[0].total) || 0) * 100) / 100;
      },
      async listByUser(userId, limit = 100) {
        return (await WalletLedger.find({ user_id: userId }).sort({ id: -1 }).limit(limit).lean()).map(stripId);
      },
      async create(doc, { session } = {}) {
        const created = (await WalletLedger.create([doc], { session }))[0];
        return stripId(created.toObject());
      },
    },

    wallets: {
      async get(userId) {
        if (typeof userId !== 'string') return null;
        return stripId(await Wallet.findOne({ user_id: userId }).lean());
      },
      async ensure(userId, balance = 0, { session } = {}) {
        return stripId(await Wallet.findOneAndUpdate(
          { user_id: userId },
          { $setOnInsert: { user_id: userId, balance, version: 0 } },
          { upsert: true, returnDocument: 'after', lean: true, session },
        ));
      },
      // Guarded and atomic in one statement: the filter only matches while the
      // balance covers the amount, and the new balance is rounded to paise so
      // repeated float additions never drift (0.3 - 0.1 stays 0.2).
      async decrement(userId, amount, { session } = {}) {
        const amt = round2(amount);
        if (typeof userId !== 'string' || !Number.isFinite(amt) || amt < 0) return null;
        const doc = await Wallet.collection.findOneAndUpdate(
          { user_id: userId, balance: { $gte: amt } },
          [{ $set: { balance: { $round: [{ $subtract: ['$balance', amt] }, 2] }, version: { $add: ['$version', 1] } } }],
          { returnDocument: 'after', session },
        );
        return doc ? stripId(doc) : null;
      },
      async increment(userId, amount, { session } = {}) {
        const amt = round2(amount);
        const doc = await Wallet.collection.findOneAndUpdate(
          { user_id: userId },
          [{ $set: {
            user_id: userId,
            balance: { $round: [{ $add: [{ $ifNull: ['$balance', 0] }, amt] }, 2] },
            version: { $add: [{ $ifNull: ['$version', 0] }, 1] },
          } }],
          { upsert: true, returnDocument: 'after', session },
        );
        return stripId(doc);
      },
      // Creates wallets that do not exist yet from the ledger; never overwrites.
      async createMissing() {
        const have = new Set(await Wallet.distinct('user_id'));
        const sums = await WalletLedger.aggregate([{ $group: { _id: '$user_id', total: { $sum: '$amount' } } }]);
        for (const row of sums) {
          if (have.has(row._id)) continue;
          await Wallet.updateOne(
            { user_id: row._id },
            { $setOnInsert: { user_id: row._id, balance: round2(row.total), version: 0 } },
            { upsert: true },
          );
        }
      },
      // Compares every wallet with its ledger sum. Report only, unless fix.
      async reconcile({ fix = false } = {}) {
        const sums = await WalletLedger.aggregate([{ $group: { _id: '$user_id', total: { $sum: '$amount' } } }]);
        const ledger = new Map(sums.map((r) => [r._id, round2(r.total)]));
        const wallets = await Wallet.find({}).lean();
        const walletMap = new Map(wallets.map((w) => [w.user_id, w.balance]));
        const mismatches = [];
        for (const userId of new Set([...ledger.keys(), ...walletMap.keys()])) {
          const ledgerBalance = ledger.get(userId) ?? 0;
          const walletBalance = walletMap.has(userId) ? round2(walletMap.get(userId)) : null;
          if (walletBalance === ledgerBalance || (walletBalance === null && ledgerBalance === 0)) continue;
          mismatches.push({ user_id: userId, ledger_balance: ledgerBalance, wallet_balance: walletBalance });
          if (fix) {
            await Wallet.updateOne({ user_id: userId }, { $set: { balance: ledgerBalance }, $inc: { version: 1 } }, { upsert: true });
          }
        }
        return mismatches;
      },
    },

    disputes: {
      async findById(id) { return stripId(await Dispute.findOne({ id }).lean()); },
      async findOpenByListing(listingId) {
        return stripId(await Dispute.findOne({ listing_id: listingId, status: 'open' }).lean());
      },
      async findLatestByListing(listingId) {
        return stripId(await Dispute.findOne({ listing_id: listingId }).sort({ created_at: -1 }).lean());
      },
      async list({ status } = {}) {
        const filter = status ? { status } : {};
        return (await Dispute.find(filter).sort({ created_at: -1 }).lean()).map(stripId);
      },
      async create(doc, { session } = {}) {
        const created = (await Dispute.create([doc], { session }))[0];
        return stripId(created.toObject());
      },
      async updateById(id, patch, { session } = {}) {
        return stripId(await Dispute.findOneAndUpdate({ id }, { $set: patch }, { returnDocument: 'after', lean: true, session }));
      },
      // Compare-and-set: only an open dispute can be resolved.
      async resolveIfOpen(id, patch, { session } = {}) {
        const res = await Dispute.updateOne({ id, status: 'open' }, { $set: patch }, { session });
        return res.matchedCount === 1;
      },
    },

    ratings: {
      async findByListingId(listingId) {
        return stripId(await Rating.findOne({ listing_id: listingId }).lean());
      },
      async statsByCollector(collectorId) {
        const agg = await Rating.aggregate([
          { $match: { collector_id: collectorId } },
          { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
        ]);
        if (!agg[0]) return { rating_avg: 0, rating_count: 0 };
        return { rating_avg: Math.round(agg[0].avg * 100) / 100, rating_count: agg[0].count };
      },
      async create(doc) { return stripId((await Rating.create(doc)).toObject()); },
    },

    schedules: {
      async findBySeller(sellerId) {
        return (await Schedule.find({ seller_id: sellerId }).sort({ created_at: -1 }).lean()).map(stripId);
      },
      async findDue(weekday, todayStr) {
        const rows = await Schedule.find({ active: true, weekday }).lean();
        return rows.filter((s) => !s.last_created_on || s.last_created_on < todayStr).map(stripId);
      },
      async create(doc) { return stripId((await Schedule.create(doc)).toObject()); },
      async updateLastCreated(id, dateStr) {
        await Schedule.updateOne({ id }, { $set: { last_created_on: dateStr } });
      },
      async deleteByIdAndSeller(id, sellerId) {
        const res = await Schedule.deleteOne({ id, seller_id: sellerId });
        return res.deletedCount > 0;
      },
    },

    aiAccuracy: {
      async all() {
        return (await AiAccuracy.find({}).sort({ logged_at: -1, id: -1 }).lean()).map(stripId);
      },
      async loggedListingIds(listingIds) {
        return new Set(await AiAccuracy.distinct('listing_id', { listing_id: trusted({ $in: strings(listingIds) }) }));
      },
      async upsert(doc) {
        const updated = await AiAccuracy.findOneAndUpdate(
          { listing_id: doc.listing_id, material: doc.material },
          {
            $set: {
              est_min_kg: doc.est_min_kg,
              est_max_kg: doc.est_max_kg,
              actual_kg: doc.actual_kg,
              abs_error_pct: doc.abs_error_pct,
              within_range: doc.within_range,
              logged_at: doc.logged_at,
            },
            $setOnInsert: { id: doc.id },
          },
          { returnDocument: 'after', upsert: true, lean: true },
        );
        return stripId(updated);
      },
    },

    photos: {
      async save(doc) {
        await Photo.findOneAndUpdate(
          { path: doc.path },
          { $setOnInsert: doc },
          { upsert: true },
        );
      },
      async deleteByPath(path) {
        if (typeof path !== 'string') return;
        await Photo.deleteOne({ path });
      },
      async findByPath(path) {
        if (typeof path !== 'string') return null;
        const doc = await Photo.findOne({ path }).lean();
        if (!doc) return null;
        return {
          path: doc.path,
          content_type: doc.content_type,
          data: Buffer.isBuffer(doc.data) ? doc.data : Buffer.from(doc.data.buffer || doc.data),
        };
      },
    },

    close: () => conn.close(),
  };
}

export { createMongoRepos };
