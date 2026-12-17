// admin.js (Abdullah): approve users, set rates, statistics and the activity log.
import express from 'express';
import expressValidator from 'express-validator';
import {
  User, Rate, Listing, Transaction, Dispute, AiAccuracy, Activity, MATERIALS, trusted, one, many,
  nextSeq, transaction, round2, fail, validate, scalar, send,
} from './db.js';
import { requireRole } from './auth.js';
import { ledgerBalance, moveMoney } from './wallet.js';

const { body, param, query } = expressValidator;
const byName = (key) => (a, b) => a[key].localeCompare(b[key]);

// ---------- users ----------
async function listUsers(status) {
  const users = await many(User, status ? { verification_status: status } : {}, { created_at: -1 });
  return Promise.all(users.map(async ({ password_hash, min_pickup_kg, ...u }) => ({ ...u, balance: await ledgerBalance(u.id) })));
}

export async function topUp(userId, amount) {
  if (!(await one(User, { id: userId }))) throw fail('User not found');
  await transaction((session) => moveMoney(userId, amount, 'topup', 'Admin top-up', session));
}

// ---------- market rates ----------
export async function addRate(material, ratePerKg, adminId = null) {
  const id = await nextSeq('rates');
  await Rate.create({ id, material, rate_per_kg: round2(ratePerKg), set_by: adminId });
  return id;
}

// The newest row of each material is today's rate.
async function latestRates() {
  const latest = new Map();
  for (const { id, material, rate_per_kg, created_at } of await many(Rate, {}, { created_at: -1, id: -1 })) {
    if (!latest.has(material)) latest.set(material, { id, material, rate_per_kg, created_at });
  }
  return [...latest.values()].sort(byName('material'));
}

// ---------- statistics ----------
// Adds up kilograms and rupees per material for completed listings.
function byMaterial(listings) {
  const totals = new Map();
  for (const l of listings.filter((x) => x.status === 'completed')) {
    for (const i of l.items) {
      const row = totals.get(i.material) || { material: i.material, kg: 0, amount: 0 };
      row.kg += i.final_weight_kg;
      row.amount += i.final_weight_kg * i.accepted_rate_per_kg;
      totals.set(i.material, row);
    }
  }
  return [...totals.values()].sort(byName('material')).map((r) => ({ material: r.material, kg: round2(r.kg), amount: round2(r.amount) }));
}

// Groups payments by day (first 10 letters of the date) or month (7 letters).
function byPeriod(payments, key, length) {
  const totals = new Map();
  for (const t of payments) {
    const period = t.created_at.toISOString().slice(0, length);
    const row = totals.get(period) || { [key]: period, count: 0, amount: 0 };
    row.count += 1;
    row.amount = round2(row.amount + t.amount);
    totals.set(period, row);
  }
  return [...totals.values()].sort(byName(key));
}

const countBy = (rows, key) => rows.reduce((all, row) => ({ ...all, [row[key]]: (all[row[key]] || 0) + 1 }), {});

async function platformStats() {
  const users = await many(User);
  const listings = await many(Listing, {}, { created_at: -1 });
  const payments = await many(Transaction);
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  return {
    users_by_role: countBy(users, 'role'),
    pending_verifications: users.filter((u) => u.verification_status === 'pending').length,
    listings_by_status: countBy(listings, 'status'),
    completed_count: payments.length,
    completed_value: round2(payments.reduce((sum, t) => sum + t.amount, 0)),
    open_disputes: await Dispute.countDocuments({ status: 'open' }),
    kg_by_material: byMaterial(listings),
    sales_by_day: byPeriod(payments.filter((t) => t.created_at >= since), 'day', 10),
  };
}

async function sellerStats(userId) {
  const payments = await many(Transaction, { seller_id: userId });
  const listings = await many(Listing, { seller_id: userId });
  const materials = byMaterial(listings);
  return {
    completed_count: payments.length,
    total_amount: round2(payments.reduce((sum, t) => sum + t.amount, 0)),
    total_kg: round2(materials.reduce((sum, m) => sum + m.kg, 0)),
    open_listings: listings.filter((l) => !['completed', 'cancelled', 'expired'].includes(l.status)).length,
    by_material: materials,
    by_month: byPeriod(payments, 'month', 7),
  };
}

// ---------- AI estimate accuracy (estimate against real weight) ----------
async function logAccuracy(listingId) {
  const l = await one(Listing, { id: listingId });
  const weighed = (l?.items || []).filter((i) => i.final_weight_kg !== null);
  if (!weighed.length) throw fail('This listing has not been weighed yet');
  for (const i of weighed) {
    const middle = (i.est_min_kg + i.est_max_kg) / 2;
    const actual = i.final_weight_kg;
    await AiAccuracy.updateOne(
      { listing_id: listingId, material: i.material },
      {
        $set: {
          est_min_kg: i.est_min_kg, est_max_kg: i.est_max_kg, actual_kg: actual,
          abs_error_pct: actual === 0 ? 100 : round2(Math.abs(middle - actual) / actual * 100),
          within_range: actual >= i.est_min_kg && actual <= i.est_max_kg, logged_at: new Date(),
        },
        $setOnInsert: { id: await nextSeq('ai_accuracy_log') },
      },
      { upsert: true },
    );
  }
  return weighed.length;
}

function summarise(logs) {
  const average = (value) => (logs.length ? round2(logs.reduce((sum, x) => sum + value(x), 0) / logs.length) : 0);
  return {
    count: logs.length,
    avg_abs_error_pct: average((x) => x.abs_error_pct),
    within_range_pct: average((x) => (x.within_range ? 100 : 0)),
  };
}

async function accuracy() {
  const logs = await many(AiAccuracy, {}, { logged_at: -1, id: -1 });
  const materials = [...new Set(logs.map((x) => x.material))].sort();
  const listings = await many(Listing, { status: trusted({ $in: ['weighed', 'disputed', 'completed'] }) }, { updated_at: -1 }).limit(50);
  const logged = new Set(logs.map((x) => x.listing_id));
  return {
    overall: summarise(logs),
    by_material: materials.map((material) => ({ material, ...summarise(logs.filter((x) => x.material === material)) })),
    recent: logs.slice(0, 20).map(({ id, ...row }) => row),
    candidates: listings.map(({ id, status, area, city, updated_at }) => ({ id, status, area, city, updated_at, logged: logged.has(id) })),
  };
}

// ---------- activity log ----------
// Records every change and every failed call (never the request body).
export function recordActivity(req, res, next) {
  const started = Date.now();
  res.on('finish', () => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) && res.statusCode < 400) return;
    const path = req.originalUrl.split('?')[0];
    Activity.create({
      userId: req.user?.id || null,
      role: req.user?.role || 'guest',
      action: `${req.method} ${path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id')}`,
      path,
      status: res.statusCode,
      durationMs: Date.now() - started,
    }).catch((err) => console.error('Activity log failed:', err.message));
  });
  next();
}

async function activitySummary(days) {
  const since = new Date(Date.now() - days * 24 * 3600 * 1000);
  const [result] = await Activity.aggregate([
    { $match: { createdAt: { $gte: since } } },
    { $facet: {
      byAction: [
        { $group: { _id: '$action', count: { $sum: 1 }, errors: { $sum: { $cond: [{ $gte: ['$status', 400] }, 1, 0] } }, avgMs: { $avg: '$durationMs' } } },
        { $sort: { count: -1, _id: 1 } },
        { $limit: 12 },
      ],
      byDay: [{ $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }],
      total: [{ $count: 'n' }],
    } },
  ]);
  return {
    enabled: true,
    days,
    total: result.total[0]?.n || 0,
    byAction: result.byAction.map((r) => ({ action: r._id, count: r.count, errors: r.errors, avgMs: Math.round(r.avgMs || 0) })),
    byDay: result.byDay.map((r) => ({ day: r._id, count: r.count })),
  };
}

// ---------- routes ----------
const router = express.Router();
const admin = requireRole('admin');
const value = (name) => body(name).custom(scalar).bail();
const userId = param('id').isUUID().withMessage('Invalid user id');

router.get('/admin/users', admin,
  query('status').optional().isIn(['pending', 'approved', 'rejected']).withMessage('Unknown status'), validate,
  async (req, res) => send(res, await listUsers(req.query.status)));

router.post('/admin/users/:id/verify', admin, userId,
  value('status').isIn(['approved', 'rejected', 'pending']).withMessage('Status must be approved, rejected or pending'), validate,
  async (req, res) => {
    const result = await User.updateOne({ id: req.params.id }, { $set: { verification_status: req.body.status } });
    if (!result.matchedCount) throw fail('User not found');
    send(res, { id: req.params.id, verification_status: req.body.status });
  });

router.post('/admin/users/:id/topup', admin, userId,
  value('amount').isFloat({ min: 1, max: 10000000 }).withMessage('Amount must be between 1 and 10,000,000').toFloat(), validate,
  async (req, res) => {
    await topUp(req.params.id, req.body.amount);
    send(res, { id: req.params.id, amount: req.body.amount });
  });

// Public: anyone can see today's rates.
router.get('/rates', async (req, res) => send(res, await latestRates()));

router.post('/admin/rates', admin,
  value('material').isIn(MATERIALS).withMessage('Unknown material'),
  value('rate_per_kg').isFloat({ min: 0.01, max: 1000000 }).withMessage('Rate must be between 0.01 and 1,000,000').toFloat(), validate,
  async (req, res) => {
    const { material, rate_per_kg } = req.body;
    send(res, { id: await addRate(material, rate_per_kg, req.user.id), material, rate_per_kg }, 201);
  });

// Deleting the newest rate brings back the previous one.
router.delete('/admin/rates/:id', admin, param('id').isInt({ min: 1 }).withMessage('Invalid rate id'), validate, async (req, res) => {
  const result = await Rate.deleteOne({ id: Number(req.params.id) });
  if (!result.deletedCount) return res.status(404).json({ ok: false, error: 'Rate not found' });
  return send(res, { id: Number(req.params.id) });
});

router.get('/admin/stats', admin, async (req, res) => send(res, await platformStats()));
router.get('/seller/stats', requireRole('household', 'business'), async (req, res) => send(res, await sellerStats(req.user.id)));
router.get('/admin/ai-accuracy', admin, async (req, res) => send(res, await accuracy()));
router.post('/admin/ai-accuracy/log/:listingId', admin, param('listingId').isUUID().withMessage('Invalid listing id'), validate,
  async (req, res) => send(res, { logged: await logAccuracy(req.params.listingId) }));

router.get('/admin/activity', admin,
  query('limit').optional().isInt({ min: 1, max: 200 }).withMessage('limit must be 1 to 200'),
  query('action').optional().isString().isLength({ max: 120 }).withMessage('Invalid action'), validate,
  async (req, res) => {
    const filter = req.query.action ? { action: req.query.action } : {};
    const rows = await Activity.find(filter).sort({ createdAt: -1 }).limit(Number(req.query.limit) || 50).lean();
    send(res, { enabled: true, items: rows.map(({ _id, ...row }) => ({ id: String(_id), ...row })) });
  });

router.get('/admin/activity/summary', admin, query('days').optional().isInt({ min: 1, max: 90 }).withMessage('days must be 1 to 90'), validate,
  async (req, res) => send(res, await activitySummary(Number(req.query.days) || 7)));

export default router;
