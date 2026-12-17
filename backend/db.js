// db.js: MongoDB models and the small helpers every feature file uses.
import mongoose from 'mongoose';
import expressValidator from 'express-validator';

mongoose.set('sanitizeFilter', true); // blocks NoSQL injection like {"$ne": null}
export const { trusted } = mongoose;  // marks our own $ operators as safe

// ---------- models ----------
const reqStr = { type: String, required: true };
const num = { type: Number, required: true };
const str = { type: String, default: null };
const date = { type: Date, default: Date.now };
const mixed = mongoose.Schema.Types.Mixed;
const unique = { unique: true };

function model(name, fields, indexes = []) {
  const schema = new mongoose.Schema(fields, { versionKey: false });
  for (const [keys, options] of indexes) schema.index(keys, options);
  return mongoose.model(name, schema);
}

export const Counter = model('Counter', { _id: String, seq: { type: Number, default: 0 } });

export const User = model('User', {
  id: reqStr, email: { ...reqStr, lowercase: true, trim: true }, password_hash: reqStr,
  full_name: String, phone: String, role: String, verification_status: String,
  business_name: str, business_type: str, min_pickup_kg: { type: Number, default: 0 }, created_at: date,
}, [[{ id: 1 }, unique], [{ email: 1 }, unique]]);

export const RefreshToken = model('RefreshToken', {
  token: reqStr, user_id: reqStr, family_id: reqStr, used_at: { type: Date, default: null },
  replacing_token: str, revoked_at: { type: Date, default: null }, expires_at: { type: Date, required: true },
}, [[{ token: 1 }, unique], [{ family_id: 1 }], [{ expires_at: 1 }, { expireAfterSeconds: 0 }]]);

export const Rate = model('Rate', {
  id: num, material: reqStr, rate_per_kg: num, set_by: str, created_at: date,
}, [[{ id: 1 }, unique], [{ material: 1, created_at: -1, id: -1 }]]);

export const Listing = model('Listing', {
  id: reqStr, seller_id: reqStr, status: { type: String, default: 'open' },
  approx_lat: num, approx_lng: num, area: String, city: String,
  bidding_closes_at: { type: Date, required: true }, accepted_bid_id: str,
  total_amount: { type: Number, default: null },
  location: mixed, items: [mixed], events: [mixed], created_at: date, updated_at: date,
}, [[{ id: 1 }, unique], [{ seller_id: 1, created_at: -1 }], [{ status: 1, bidding_closes_at: 1 }]]);

export const Bid = model('Bid', {
  id: reqStr, listing_id: reqStr, collector_id: reqStr, status: { type: String, default: 'pending' },
  note: String, items: [mixed], created_at: date, updated_at: date,
}, [[{ id: 1 }, unique], [{ listing_id: 1, collector_id: 1 }, unique]]);

export const Message = model('Message', {
  id: num, listing_id: reqStr, sender_id: reqStr, body: reqStr, read_at: { type: Date, default: null }, created_at: date,
}, [[{ id: 1 }, unique], [{ listing_id: 1, id: 1 }]]);

export const Transaction = model('Transaction', {
  id: reqStr, listing_id: reqStr, seller_id: reqStr, collector_id: reqStr, amount: num, created_at: date,
}, [[{ id: 1 }, unique], [{ listing_id: 1 }, unique]]); // one payment per listing

export const WalletLedger = model('WalletLedger', {
  id: num, user_id: reqStr, amount: num, kind: reqStr, transaction_id: str, note: String, created_at: date,
}, [[{ id: 1 }, unique], [{ user_id: 1, id: -1 }]]);

export const Wallet = model('Wallet', {
  user_id: reqStr, balance: { type: Number, default: 0 }, version: { type: Number, default: 0 },
}, [[{ user_id: 1 }, unique]]);

export const Dispute = model('Dispute', {
  id: reqStr, listing_id: reqStr, raised_by: reqStr, reason: reqStr, status: { type: String, default: 'open' },
  outcome: str, resolution_note: String, resolved_by: str, resolved_at: { type: Date, default: null }, created_at: date,
}, [[{ id: 1 }, unique], [{ listing_id: 1 }, { unique: true, partialFilterExpression: { status: 'open' } }]]);

export const Rating = model('Rating', {
  id: num, listing_id: reqStr, seller_id: reqStr, collector_id: reqStr, rating: num, comment: String, created_at: date,
}, [[{ id: 1 }, unique], [{ listing_id: 1 }, unique]]);

export const AiAccuracy = model('AiAccuracy', {
  id: num, listing_id: reqStr, material: reqStr, est_min_kg: num, est_max_kg: num, actual_kg: num,
  abs_error_pct: num, within_range: Boolean, logged_at: date,
}, [[{ listing_id: 1, material: 1 }, unique]]);

export const Activity = model('Activity', {
  userId: str, role: String, action: reqStr, path: reqStr, status: num, durationMs: Number, createdAt: date,
}, [[{ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 }]]);

// ---------- database helpers ----------
export const MATERIALS = ['paper', 'books', 'cardboard', 'plastic', 'iron', 'aluminium', 'copper', 'ewaste'];

// Reads return plain objects without MongoDB's _id.
export const one = (Model, filter) => Model.findOne(filter, '-_id').lean();
export const many = (Model, filter = {}, sort = {}) => Model.find(filter, '-_id').sort(sort).lean();

// Next number for readable ids (1, 2, 3...).
export async function nextSeq(name) {
  const doc = await Counter.findByIdAndUpdate(name, { $inc: { seq: 1 } }, { returnDocument: 'after', upsert: true, lean: true });
  return doc.seq;
}

// Everything done inside fn is saved together, or not at all.
export async function transaction(fn) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await fn(session); });
    return result;
  } finally {
    await session.endSession();
  }
}

// Runs requests for the same key one after another (e.g. two bids on one listing).
const locks = new Map();
export async function withLock(key, fn) {
  const previous = locks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  locks.set(key, current);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(key) === current) locks.delete(key);
  }
}

// Map of user id → name.
export async function namesOf(ids) {
  const users = await many(User, { id: trusted({ $in: [...new Set(ids.filter(Boolean))] }) });
  return new Map(users.map((u) => [u.id, u.full_name]));
}

// The collector whose bid the seller accepted (or null).
export async function collectorOf(listing) {
  if (!listing?.accepted_bid_id) return null;
  const bid = await one(Bid, { id: listing.accepted_bid_id });
  return bid ? bid.collector_id : null;
}

export async function isParty(listing, userId) {
  return Boolean(listing) && (listing.seller_id === userId || (await collectorOf(listing)) === userId);
}

// Moves a listing from one status to the next and adds a timeline event.
// The filter includes the old status, so two requests can never both succeed.
export async function changeStatus(listingId, from, to, { actorId = null, note = '', patch = {}, session } = {}) {
  const now = new Date();
  const event = { id: await nextSeq('status_events'), status: to, actor_id: actorId, note, created_at: now };
  const result = await Listing.updateOne(
    { id: listingId, status: from },
    { $set: { ...patch, status: to, updated_at: now }, $push: { events: event } },
    { session },
  );
  if (result.matchedCount !== 1) throw fail('This listing has just changed. Please refresh.');
}

// ---------- request helpers ----------
export const round2 = (n) => Math.round(Number(n) * 100) / 100;

export function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

// Put after express-validator rules: replies 400 with the first problem.
export function validate(req, res, next) {
  const result = expressValidator.validationResult(req);
  if (!result.isEmpty()) return res.status(400).json({ ok: false, error: result.array()[0].msg });
  return next();
}

// Rejects arrays and objects where one value is expected.
export function scalar(value) {
  if (value !== null && typeof value === 'object') throw new Error('Invalid value');
  return true;
}

export const send = (res, data, status = 200) => res.status(status).json({ ok: true, data });
