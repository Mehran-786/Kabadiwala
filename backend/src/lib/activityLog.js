// activityLog.js: an audit trail kept in MongoDB with Mongoose.
// Each entry is a small document (who, what, status, time). Documents suit
// this job: entries are written once, never joined, and may gain new fields.
// With no MONGODB_URI the log is switched off and every call does nothing.
import mongoose from 'mongoose';

const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_DAYS = 90;

const activitySchema = new mongoose.Schema({
  userId: { type: String, default: null },
  role: { type: String, default: 'guest' },
  action: { type: String, required: true }, // "POST /api/listings/:id/bids"
  path: { type: String, required: true },
  status: { type: Number, required: true },
  durationMs: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
}, { versionKey: false });

activitySchema.index({ createdAt: -1 });
activitySchema.index({ action: 1, createdAt: -1 });
// MongoDB deletes entries older than 90 days by itself.
activitySchema.index({ createdAt: 1 }, { expireAfterSeconds: KEEP_DAYS * 24 * 3600 });

const disabledLog = {
  enabled: false,
  record: async () => {},
  recent: async () => [],
  summary: async () => null,
  close: async () => {},
};

// Opens the connection in the background (or reuses an existing one); Mongoose queues calls until up.
function createActivityLog(config, existingConn = null) {
  if (!config.mongoUri) return disabledLog;

  const conn = existingConn || mongoose.createConnection(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
  if (!existingConn) {
    conn.on('error', (err) => console.error('MongoDB:', err.message));
  }
  const Activity = conn.model('Activity', activitySchema);

  return {
    enabled: true,

    async record(entry) {
      try {
        await Activity.create(entry);
      } catch (err) {
        console.error('Activity log write failed:', err.message); // never break a request
      }
    },

    async recent({ limit = 50, action } = {}) {
      const filter = typeof action === 'string' ? { action } : {};
      const docs = await Activity.find(filter).sort({ createdAt: -1 }).limit(Math.min(Math.max(Number(limit) || 50, 1), 200)).lean();
      return docs.map(({ _id, ...rest }) => ({ id: String(_id), ...rest }));
    },

    // Totals per action and per day, calculated inside MongoDB.
    async summary({ days = 7 } = {}) {
      const since = new Date(Date.now() - days * DAY_MS);
      const [result] = await Activity.aggregate([
        { $match: { createdAt: { $gte: since } } },
        { $facet: {
          byAction: [
            { $group: {
              _id: '$action',
              count: { $sum: 1 },
              errors: { $sum: { $cond: [{ $gte: ['$status', 400] }, 1, 0] } },
              avgMs: { $avg: { $ifNull: ['$durationMs', 0] } },
            } },
            { $sort: { count: -1, _id: 1 } },
            { $limit: 12 },
          ],
          byDay: [
            { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } },
            { $sort: { _id: 1 } },
          ],
          total: [{ $count: 'n' }],
        } },
      ]);
      const { byAction, byDay } = result;
      const total = result.total[0]?.n || 0;
      return {
        days,
        total,
        byAction: byAction.map((r) => ({ action: r._id, count: r.count, errors: r.errors, avgMs: Math.round(r.avgMs || 0) })),
        byDay: byDay.map((r) => ({ day: r._id, count: r.count })),
      };
    },

    close: () => (existingConn ? Promise.resolve() : conn.close()),
  };
}

// Express middleware: after the reply is sent, records writes (POST, PUT,
// PATCH, DELETE) and any failed call (status 400 or more). Plain reads are
// skipped so polling pages do not fill the log. Bodies are never stored.
function activityMiddleware(log) {
  return (req, res, next) => {
    if (!log.enabled) return next();
    const started = Date.now();
    res.on('finish', () => {
      const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
      if (!isWrite && res.statusCode < 400) return;
      const pathOnly = req.originalUrl.split('?')[0];
      const pattern = pathOnly.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id');
      log.record({
        userId: req.user ? req.user.id : null,
        role: req.user ? req.user.role : 'guest',
        action: `${req.method} ${pattern}`,
        path: pathOnly,
        status: res.statusCode,
        durationMs: Date.now() - started,
      });
    });
    return next();
  };
}

export { createActivityLog, activityMiddleware };
