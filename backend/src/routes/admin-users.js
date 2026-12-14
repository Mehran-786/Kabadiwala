// admin-users.js: admins list users, approve or reject them, and top up wallets.
import express from 'express';
import expressValidator from 'express-validator';
const { body, param, query } = expressValidator;
import { validate, scalar } from '../middleware/errorHandler.js';

export default function adminUserRoutes({ marketplace, mw }) {
  const router = express.Router();
  router.use(mw.requireRole('admin'));

  router.get('/',
    query('status').optional().isIn(['pending', 'approved', 'rejected']).withMessage('Unknown status'),
    validate,
    async (req, res) => {
      const rows = await marketplace.adminListUsers(req.user.id, req.query.status || null);
      res.json({ ok: true, data: rows });
    });

  router.post('/:id/verify',
    param('id').isUUID().withMessage('Invalid user id'),
    body('status').custom(scalar).bail().isIn(['approved', 'rejected', 'pending']).withMessage('Status must be approved, rejected or pending'),
    validate,
    async (req, res) => {
      await marketplace.adminSetVerification(req.user.id, req.params.id, req.body.status);
      res.json({ ok: true, data: { id: req.params.id, verification_status: req.body.status } });
    });

  router.post('/:id/topup',
    param('id').isUUID().withMessage('Invalid user id'),
    // The admin form asks for at least 1 rupee; the server enforces the same.
    body('amount').custom(scalar).bail().isFloat({ min: 1, max: 10000000 }).withMessage('Amount must be between 1 and 10,000,000').toFloat(),
    validate,
    async (req, res) => {
      await marketplace.adminTopup(req.user.id, req.params.id, req.body.amount);
      res.json({ ok: true, data: { id: req.params.id, amount: req.body.amount } });
    });

  return router;
}
