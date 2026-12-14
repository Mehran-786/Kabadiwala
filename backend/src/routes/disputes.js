// disputes.js: a party raises a dispute on a weighed listing; admins resolve it.
import express from 'express';
import expressValidator from 'express-validator';
const { body, param, query } = expressValidator;
import { validate, scalar } from '../middleware/errorHandler.js';

export default function disputeRoutes({ marketplace, mw }) {
  const router = express.Router();

  router.post('/disputes', mw.requireAuth,
    body('listing_id').custom(scalar).bail().isUUID().withMessage('Invalid listing id'),
    body('reason').isString().trim().isLength({ min: 10, max: 1000 }).withMessage('Describe the problem in at least 10 characters'),
    validate,
    async (req, res) => {
      const id = await marketplace.raiseDispute(req.user.id, req.body.listing_id, req.body.reason);
      res.status(201).json({ ok: true, data: { id } });
    });

  router.get('/admin/disputes', mw.requireRole('admin'),
    query('status').optional().isIn(['open', 'resolved']).withMessage('Status must be open or resolved'),
    validate,
    async (req, res) => {
      const rows = await marketplace.listDisputes(req.user.id, req.query.status || null);
      res.json({ ok: true, data: rows });
    });

  router.post('/admin/disputes/:id/resolve', mw.requireRole('admin'),
    param('id').isUUID().withMessage('Invalid dispute id'),
    body('outcome').custom(scalar).bail().isIn(['payout', 'cancel']).withMessage('Outcome must be payout or cancel'),
    body('note').optional().isString().trim().isLength({ max: 500 }),
    validate,
    async (req, res) => {
      await marketplace.resolveDispute(req.user.id, req.params.id, req.body.outcome, req.body.note || '');
      res.json({ ok: true, data: { id: req.params.id, outcome: req.body.outcome } });
    });

  return router;
}
