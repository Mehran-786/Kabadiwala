// wallet.js (Haziq): wallet, payment, rating, chat and disputes.
import crypto from 'node:crypto';
import express from 'express';
import expressValidator from 'express-validator';
import {
  Listing, Bid, Message, Transaction, Wallet, WalletLedger, Dispute, Rating, trusted, one, many, nextSeq,
  transaction, withLock, namesOf, collectorOf, isParty, changeStatus, round2, fail, validate, scalar, send,
} from './db.js';
import { requireRole } from './auth.js';

const { body, param, query } = expressValidator;

// ---------- wallet ----------
// The ledger (one row per money movement) is the truth.
export async function ledgerBalance(userId) {
  const rows = await many(WalletLedger, { user_id: userId });
  return round2(rows.reduce((sum, row) => sum + row.amount, 0));
}

// Updates the fast balance and writes a ledger row in the same transaction.
// Money can only be taken out if the balance covers it (checked atomically).
// Returns the new balance, or null when there is not enough money.
export async function moveMoney(userId, amount, kind, note, session, transactionId = null) {
  const value = round2(amount);
  await Wallet.updateOne({ user_id: userId }, { $setOnInsert: { balance: await ledgerBalance(userId), version: 0 } }, { upsert: true, session });
  const filter = { user_id: userId, ...(value < 0 && { balance: { $gte: -value } }) };
  const wallet = await Wallet.collection.findOneAndUpdate(filter,
    [{ $set: { balance: { $round: [{ $add: ['$balance', value] }, 2] }, version: { $add: ['$version', 1] } } }],
    { returnDocument: 'after', session });
  if (!wallet) return null;
  const row = { id: await nextSeq('wallet_ledger'), user_id: userId, amount: value, kind, note, transaction_id: transactionId };
  await WalletLedger.create([row], { session });
  return wallet.balance;
}

async function getWallet(userId) {
  const rows = await many(WalletLedger, { user_id: userId }, { id: -1 }).limit(100);
  const payments = await many(Transaction, { $or: [{ seller_id: userId }, { collector_id: userId }] });
  const listingByPayment = new Map(payments.map((t) => [t.id, t.listing_id]));
  return {
    balance: await ledgerBalance(userId),
    ledger: rows.map(({ id, amount, kind, note, created_at, transaction_id }) => (
      { id, amount, kind, note, created_at, listing_id: listingByPayment.get(transaction_id) || null })),
  };
}

function withdraw(userId, amount) {
  return transaction(async (session) => {
    const balance = await moveMoney(userId, -amount, 'withdraw', 'Withdrawal', session);
    if (balance === null) throw fail('Not enough balance to withdraw this amount');
    return balance;
  });
}

// ---------- payment ----------
// Collector pays, seller receives, listing completes: all together or nothing.
async function payout(listingId, session) {
  const done = await one(Transaction, { listing_id: listingId });
  if (done) return done.id;
  const l = await one(Listing, { id: listingId });
  if (!['weighed', 'disputed'].includes(l?.status)) throw fail('This listing is not waiting for approval');
  const collectorId = await collectorOf(l);
  if (!collectorId) throw fail('No accepted collector for this listing');
  const id = crypto.randomUUID();
  if (await moveMoney(collectorId, -l.total_amount, 'payout', 'Paid for pickup', session, id) === null) {
    throw fail(`Collector wallet balance is too low for this payout (needs Rs ${l.total_amount})`);
  }
  await moveMoney(l.seller_id, l.total_amount, 'sale', 'Scrap sale', session, id);
  await Transaction.create([{ id, listing_id: l.id, seller_id: l.seller_id, collector_id: collectorId, amount: l.total_amount }], { session });
  await changeStatus(l.id, l.status, 'completed', { actorId: l.seller_id, note: 'Payment released', session });
  return id;
}

export function approvePayout(sellerId, listingId) {
  return withLock(`listing:${listingId}`, async () => {
    const l = await one(Listing, { id: listingId });
    if (!l || l.seller_id !== sellerId) throw fail('Only the seller can approve this payment');
    if (l.status === 'disputed') throw fail('Resolve the open dispute before approving payout');
    return transaction((session) => payout(listingId, session));
  });
}

// Past sales plus weighed listings still waiting for the seller's approval.
async function salesOf(userId) {
  const payments = await many(Transaction, { $or: [{ seller_id: userId }, { collector_id: userId }] }, { created_at: -1 });
  const weighed = await many(Listing, { seller_id: userId, status: 'weighed' }, { updated_at: -1 });
  const collectors = new Map();
  for (const l of weighed) collectors.set(l.id, await collectorOf(l));
  const names = await namesOf([...payments.flatMap((t) => [t.seller_id, t.collector_id]), ...collectors.values()]);
  const transactions = await Promise.all(payments.map(async (t) => ({
    ...t,
    collector_name: names.get(t.collector_id) || null,
    seller_name: names.get(t.seller_id) || null,
    rating: (await one(Rating, { listing_id: t.listing_id }))?.rating ?? null,
  })));
  const awaiting_approval = weighed.map((l) => ({
    listing_id: l.id, total_amount: l.total_amount, updated_at: l.updated_at, area: l.area, city: l.city,
    collector_name: names.get(collectors.get(l.id)) || null,
    items: l.items.map((i) => ({
      material: i.material, weight_kg: i.final_weight_kg, rate_per_kg: i.accepted_rate_per_kg,
      amount: round2(i.final_weight_kg * i.accepted_rate_per_kg),
    })),
  }));
  return { transactions, awaiting_approval };
}

async function rate(sellerId, listingId, rating, comment) {
  const l = await one(Listing, { id: listingId });
  if (!l || l.seller_id !== sellerId) throw fail('You can only rate pickups of your own listings');
  if (l.status !== 'completed') throw fail('You can rate only after the sale is completed');
  if (await one(Rating, { listing_id: listingId })) throw fail('You already rated this pickup', 409);
  await Rating.create({
    id: await nextSeq('ratings'), listing_id: listingId, seller_id: sellerId,
    collector_id: await collectorOf(l), rating, comment,
  });
}

// ---------- chat (opens after a bid is accepted) ----------
async function getMessages(user, listingId, afterId) {
  const l = await one(Listing, { id: listingId });
  if (!l || (user.role !== 'admin' && !(await isParty(l, user.id)))) return null;
  const rows = await many(Message, { listing_id: listingId, id: trusted({ $gt: afterId }) }, { id: 1 }).limit(200);
  if (user.role !== 'admin') {
    await Message.updateMany({ listing_id: listingId, read_at: null, sender_id: trusted({ $ne: user.id }) }, { $set: { read_at: new Date() } });
  }
  const names = await namesOf(rows.map((m) => m.sender_id));
  return rows.map(({ id, body: text, created_at, read_at, sender_id }) => (
    { id, body: text, created_at, read_at, sender_id, sender_name: names.get(sender_id) || null, mine: sender_id === user.id }));
}

export async function sendMessage(userId, listingId, text) {
  const l = await one(Listing, { id: listingId });
  if (!(await collectorOf(l))) throw fail('Chat opens after a bid is accepted');
  if (!(await isParty(l, userId))) throw fail('Only the seller and the chosen collector can chat');
  const id = await nextSeq('messages');
  await Message.create({ id, listing_id: listingId, sender_id: userId, body: text });
  return id;
}

// ---------- disputes ----------
export function raiseDispute(userId, listingId, reason) {
  return transaction(async (session) => {
    const l = await one(Listing, { id: listingId });
    if (!(await isParty(l, userId))) throw fail('Only the seller or the chosen collector can raise a dispute');
    if (await one(Dispute, { listing_id: listingId, status: 'open' })) throw fail('This listing already has an open dispute', 409);
    if (l.status !== 'weighed') throw fail('A dispute can be raised only after weighing and before payment');
    const id = crypto.randomUUID();
    await Dispute.create([{ id, listing_id: listingId, raised_by: userId, reason, resolution_note: '' }], { session });
    await changeStatus(listingId, 'weighed', 'disputed', { actorId: userId, note: 'Dispute raised', session });
    return id;
  });
}

async function listDisputes(status) {
  const disputes = await many(Dispute, status ? { status } : {}, { created_at: -1 });
  return Promise.all(disputes.map(async (d) => {
    const l = await one(Listing, { id: d.listing_id });
    const collectorId = await collectorOf(l);
    const messages = await many(Message, { listing_id: d.listing_id }, { id: 1 }).limit(200);
    const names = await namesOf([d.raised_by, l?.seller_id, collectorId, ...messages.map((m) => m.sender_id)]);
    return {
      ...d,
      raised_by_name: names.get(d.raised_by) || null,
      listing_status: l?.status || null,
      total_amount: l?.total_amount ?? null,
      area: l?.area || '',
      city: l?.city || '',
      seller_name: names.get(l?.seller_id) || null,
      collector_name: names.get(collectorId) || null,
      items: (l?.items || []).map(({ material, est_min_kg, est_max_kg, final_weight_kg, accepted_rate_per_kg }) => (
        { material, est_min_kg, est_max_kg, final_weight_kg, accepted_rate_per_kg })),
      messages: messages.map((m) => ({ body: m.body, created_at: m.created_at, sender_name: names.get(m.sender_id) || null })),
    };
  }));
}

async function resolveDispute(adminId, disputeId, outcome, note) {
  const d = await one(Dispute, { id: disputeId });
  if (!d) throw fail('Dispute not found', 404);
  if (d.status !== 'open') throw fail('This dispute is already resolved', 409);
  return transaction(async (session) => {
    if (outcome === 'payout') {
      await payout(d.listing_id, session);
    } else {
      await changeStatus(d.listing_id, 'disputed', 'cancelled', { actorId: adminId, note: 'Cancelled by admin after dispute', session });
      await Bid.updateMany({ listing_id: d.listing_id }, { $set: { status: 'rejected', updated_at: new Date() } }, { session });
    }
    const result = await Dispute.updateOne(
      { id: d.id, status: 'open' },
      { $set: { status: 'resolved', outcome, resolution_note: note, resolved_by: adminId, resolved_at: new Date() } },
      { session },
    );
    if (result.matchedCount !== 1) throw fail('This dispute is already resolved', 409);
  });
}

// ---------- routes ----------
const router = express.Router();
const sellers = requireRole('household', 'business');
const admin = requireRole('admin');
const value = (name) => body(name).custom(scalar).bail();
const listingParam = param('listingId').isUUID().withMessage('Invalid listing id');
const chatParam = param('id').isUUID().withMessage('Invalid listing id');

router.get('/wallet', requireRole(), async (req, res) => send(res, await getWallet(req.user.id)));

router.post('/wallet/withdraw', requireRole(),
  value('amount').isFloat({ min: 1, max: 10000000 }).withMessage('Enter an amount of at least 1').toFloat(), validate,
  async (req, res) => send(res, { balance: await withdraw(req.user.id, req.body.amount) }));

router.get('/transactions', requireRole(), async (req, res) => send(res, await salesOf(req.user.id)));

router.post('/transactions/:listingId/approve', sellers, listingParam, validate,
  async (req, res) => send(res, { transaction_id: await approvePayout(req.user.id, req.params.listingId) }));

router.post('/transactions/:listingId/rate', sellers, listingParam,
  value('rating').isInt({ min: 1, max: 5 }).withMessage('Rating must be 1 to 5 stars').toInt(),
  body('comment').optional().isString().trim().isLength({ max: 500 }).withMessage('Comment is too long'), validate,
  async (req, res) => {
    await rate(req.user.id, req.params.listingId, req.body.rating, req.body.comment || '');
    send(res, { listing_id: req.params.listingId, rating: req.body.rating });
  });

router.get('/listings/:id/messages', requireRole(), chatParam,
  query('after').optional().isInt({ min: 0 }).withMessage('after must be a message id').toInt(), validate,
  async (req, res) => {
    const rows = await getMessages(req.user, req.params.id, req.query.after || 0);
    if (!rows) return res.status(403).json({ ok: false, error: 'Only the seller and the chosen collector can see this chat' });
    return send(res, rows);
  });

router.post('/listings/:id/messages', requireRole(), chatParam,
  body('body').isString().trim().isLength({ min: 1, max: 1000 }).withMessage('Message must be 1 to 1000 characters'), validate,
  async (req, res) => send(res, { id: await sendMessage(req.user.id, req.params.id, req.body.body) }, 201));

router.post('/disputes', requireRole(),
  value('listing_id').isUUID().withMessage('Invalid listing id'),
  body('reason').isString().trim().isLength({ min: 10, max: 1000 }).withMessage('Describe the problem in at least 10 characters'), validate,
  async (req, res) => send(res, { id: await raiseDispute(req.user.id, req.body.listing_id, req.body.reason) }, 201));

router.get('/admin/disputes', admin,
  query('status').optional().isIn(['open', 'resolved']).withMessage('Status must be open or resolved'), validate,
  async (req, res) => send(res, await listDisputes(req.query.status)));

router.post('/admin/disputes/:id/resolve', admin,
  param('id').isUUID().withMessage('Invalid dispute id'),
  value('outcome').isIn(['payout', 'cancel']).withMessage('Outcome must be payout or cancel'),
  body('note').optional().isString().trim().isLength({ max: 500 }), validate,
  async (req, res) => {
    await resolveDispute(req.user.id, req.params.id, req.body.outcome, req.body.note || '');
    send(res, { id: req.params.id, outcome: req.body.outcome });
  });

export default router;
