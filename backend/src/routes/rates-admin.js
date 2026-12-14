// rates-admin.js: public market rates and admin rate changes.
import express from 'express';
import expressValidator from 'express-validator';
const { body, param } = expressValidator;
import { validate, scalar } from '../middleware/errorHandler.js';
import { MATERIALS } from '../lib/marketplace.js';

export default function rateRoutes({ marketplace, mw }) {
  const router = express.Router();

  // Public: anyone can see today's rates (no login needed).
  router.get('/rates', async (req, res) => {
    const rows = await marketplace.latestRates();
    res.json({ ok: true, data: rows });
  });

  router.post('/admin/rates', mw.requireRole('admin'),
    body('material').custom(scalar).bail().isIn(MATERIALS).withMessage('Unknown material'),
    // Same minimum as the admin form (min="0.01").
    body('rate_per_kg').custom(scalar).bail().isFloat({ min: 0.01, max: 1000000 }).withMessage('Rate must be between 0.01 and 1,000,000').toFloat(),
    validate,
    async (req, res) => {
      const id = await marketplace.adminSetRate(req.user.id, req.body.material, req.body.rate_per_kg);
      res.status(201).json({ ok: true, data: { id, material: req.body.material, rate_per_kg: req.body.rate_per_kg } });
    });

  // Deleting the newest row of a material brings back the previous rate.
  router.delete('/admin/rates/:id', mw.requireRole('admin'),
    param('id').isInt({ min: 1 }).withMessage('Invalid rate id'),
    validate,
    async (req, res) => {
      const deleted = await marketplace.adminDeleteRate(req.user.id, req.params.id);
      if (!deleted) return res.status(404).json({ ok: false, error: 'Rate not found' });
      return res.json({ ok: true, data: { id: Number(req.params.id) } });
    });

  return router;
}
