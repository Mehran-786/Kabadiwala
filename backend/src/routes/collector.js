import express from 'express';
import expressValidator from 'express-validator';
const { body, param, query } = expressValidator;
import { validate, scalar } from '../middleware/errorHandler.js';
import { MATERIALS } from '../lib/marketplace.js';

export default function collectorRoutes({ marketplace, mw }) {
  const router = express.Router();
  const collector = mw.requireRole('collector');
  const idParam = param('id').isUUID().withMessage('Invalid listing id');

  router.get('/collector/listings', collector,
    query('lat').optional().isFloat({ min: -90, max: 90 }).toFloat(),
    query('lng').optional().isFloat({ min: -180, max: 180 }).toFloat(),
    query('radius_km').optional().isFloat({ min: 0, max: 100 }).toFloat(),
    query('material').optional().isIn(MATERIALS).withMessage('Unknown material'),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
    query('cursor').optional().isISO8601(),
    validate,
    async (req, res) => {
      const data = await marketplace.collectorBrowse(req.user.id, req.query);
      res.json({ ok: true, data });
    });

  router.post('/listings/:id/bids', collector, idParam,
    body('items').isArray({ min: 1, max: 8 }).withMessage('Give a rate for every material'),
    body('items.*').isObject().withMessage('Each rate must be an object'),
    body('items.*.material').custom(scalar).bail().isIn(MATERIALS).withMessage('Unknown material'),
    body('items.*.rate_per_kg').custom(scalar).bail().isFloat({ min: 0.01, max: 1000000 })
      .withMessage('Rate must be between 0.01 and 1,000,000 per kg').toFloat(),
    body('note').optional().isString().trim().isLength({ max: 300 }).withMessage('Note is too long'),
    validate,
    async (req, res) => {
      const id = await marketplace.placeBid(req.user.id, req.params.id, req.body.items, req.body.note || '');
      res.status(201).json({ ok: true, data: { id } });
    });

  router.delete('/listings/:id/bids', collector, idParam, validate, async (req, res) => {
    await marketplace.withdrawBid(req.user.id, req.params.id);
    res.json({ ok: true, data: { listing_id: req.params.id, withdrawn: true } });
  });

  router.get('/collector/bids', collector, async (req, res) => {
    res.json({ ok: true, data: await marketplace.collectorBids(req.user.id) });
  });

  router.get('/collector/jobs', collector, async (req, res) => {
    res.json({ ok: true, data: await marketplace.collectorJobs(req.user.id) });
  });

  return router;
}
