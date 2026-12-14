// wallet.js: mock wallet, sales waiting for approval, payout and rating.
import express from 'express';
import expressValidator from 'express-validator';
const { body, param } = expressValidator;
import { validate, scalar } from '../middleware/errorHandler.js';

export default function walletRoutes({ marketplace, mw }) {
  const router = express.Router();
  const sellers = mw.requireRole('household', 'business');
  const listingParam = param('listingId').isUUID().withMessage('Invalid listing id');

  router.get('/wallet', mw.requireAuth, async (req, res) => {
    const data = await marketplace.getWallet(req.user.id);
    res.json({ ok: true, data });
  });

  router.post('/wallet/withdraw', mw.requireAuth,
    // The wallet form asks for at least 1 rupee; the server enforces the same.
    body('amount').custom(scalar).bail().isFloat({ min: 1, max: 10000000 }).withMessage('Enter an amount of at least 1').toFloat(),
    validate,
    async (req, res) => {
      const balance = await marketplace.walletWithdraw(req.user.id, req.body.amount);
      res.json({ ok: true, data: { balance } });
    });

  router.get('/transactions', mw.requireAuth, async (req, res) => {
    const data = await marketplace.getTransactions(req.user.id);
    res.json({ ok: true, data });
  });

  router.post('/transactions/:listingId/approve', sellers, listingParam, validate, async (req, res) => {
    const txId = await marketplace.approvePayout(req.user.id, req.params.listingId);
    res.json({ ok: true, data: { transaction_id: txId } });
  });

  router.post('/transactions/:listingId/rate', sellers, listingParam,
    body('rating').custom(scalar).bail().isInt({ min: 1, max: 5 }).withMessage('Rating must be 1 to 5 stars').toInt(),
    body('comment').optional().isString().trim().isLength({ max: 500 }).withMessage('Comment is too long'),
    validate,
    async (req, res) => {
      await marketplace.rateCollector(req.user.id, req.params.listingId, req.body.rating, req.body.comment || '');
      res.json({ ok: true, data: { listing_id: req.params.listingId, rating: req.body.rating } });
    });

  return router;
}
