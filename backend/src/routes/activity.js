// activity.js: admin-only views of the MongoDB activity log.
import express from 'express';
import expressValidator from 'express-validator';
const { query } = expressValidator;
import { validate } from '../middleware/errorHandler.js';

export default function activityRoutes({ activityLog, mw }) {
  const router = express.Router();
  const admin = mw.requireRole('admin');

  // Newest entries first. ?limit=1..200  ?action=POST /api/...
  router.get('/admin/activity', admin,
    query('limit').optional().isInt({ min: 1, max: 200 }).withMessage('limit must be 1 to 200'),
    query('action').optional().isString().isLength({ max: 120 }).withMessage('Invalid action'),
    validate,
    async (req, res) => {
      const items = await activityLog.recent({
        limit: req.query.limit ? Number(req.query.limit) : 50,
        action: req.query.action,
      });
      res.json({ ok: true, data: { enabled: activityLog.enabled, items } });
    });

  // Totals per action and per day. ?days=1..90
  router.get('/admin/activity/summary', admin,
    query('days').optional().isInt({ min: 1, max: 90 }).withMessage('days must be 1 to 90'),
    validate,
    async (req, res) => {
      if (!activityLog.enabled) {
        return res.json({ ok: true, data: { enabled: false } });
      }
      const summary = await activityLog.summary({ days: req.query.days ? Number(req.query.days) : 7 });
      return res.json({ ok: true, data: { enabled: true, ...summary } });
    });

  return router;
}
