// stats.js: dashboards for admins (platform, AI accuracy) and sellers.
import express from 'express';
import expressValidator from 'express-validator';
const { param } = expressValidator;
import { validate } from '../middleware/errorHandler.js';

export default function statsRoutes({ marketplace, mw }) {
  const router = express.Router();
  const admin = mw.requireRole('admin');

  router.get('/admin/stats', admin, async (req, res) => {
    res.json({ ok: true, data: await marketplace.adminStats(req.user.id) });
  });

  router.get('/admin/ai-accuracy', admin, async (req, res) => {
    res.json({ ok: true, data: await marketplace.getAiAccuracy(req.user.id) });
  });

  router.post('/admin/ai-accuracy/log/:listingId', admin,
    param('listingId').isUUID().withMessage('Invalid listing id'),
    validate,
    async (req, res) => {
      const n = await marketplace.logAiAccuracy(req.user.id, req.params.listingId);
      res.json({ ok: true, data: { logged: n } });
    });

  router.get('/seller/stats', mw.requireRole('household', 'business'), async (req, res) => {
    res.json({ ok: true, data: await marketplace.sellerStats(req.user.id) });
  });

  return router;
}
