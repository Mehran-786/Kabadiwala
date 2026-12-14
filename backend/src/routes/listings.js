// listings.js: sellers create listings, add photos, see sealed bids and
// choose one. Also status changes, weights and weekly schedules.
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import expressValidator from 'express-validator';
const { body, param, query } = expressValidator;
import { validate, scalar } from '../middleware/errorHandler.js';
import { MATERIALS, ANGLES } from '../lib/marketplace.js';

const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const LISTING_STATUSES = ['open', 'accepted', 'on_the_way', 'arrived', 'weighed', 'disputed', 'completed', 'cancelled', 'expired'];
// A single value (not an array or object) before the type check runs.
const one = (chain) => chain.custom(scalar).bail();

// Photos stay in memory (max 8 x 5 MB) and go into app photo storage.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 8 },
  fileFilter: (req, file, cb) => {
    if (!['photos', 'photos[]'].includes(file.fieldname)) {
      return cb(Object.assign(new Error('Upload files in the "photos" field'), { status: 400 }));
    }
    if (!IMAGE_TYPES[file.mimetype]) {
      return cb(Object.assign(new Error('Only JPEG, PNG or WebP images are allowed'), { status: 400 }));
    }
    return cb(null, true);
  },
});

// Shared validation rules for the listing fields (also used by schedules).
function listingRules(prefix = '') {
  return [
    body(`${prefix}items`).isArray({ min: 1, max: 8 }).withMessage('Add 1 to 8 items'),
    body(`${prefix}items.*`).isObject().withMessage('Each item must be an object'),
    one(body(`${prefix}items.*.material`)).isIn(MATERIALS).withMessage('Unknown material'),
    one(body(`${prefix}items.*.est_min_kg`)).isFloat({ min: 0, max: 100000 }).withMessage('Minimum weight is not valid').toFloat(),
    // The form allows 0.5 kg as the smallest maximum, so the server does too.
    one(body(`${prefix}items.*.est_max_kg`)).isFloat({ min: 0.5, max: 100000 }).withMessage('Maximum weight is not valid (at least 0.5 kg)').toFloat(),
    body(`${prefix}items.*.label`).optional().isString().trim().isLength({ max: 60 }),
    one(body(`${prefix}items.*.ai_confidence`).optional({ values: 'null' })).isFloat({ min: 0, max: 1 }).toFloat(),
    one(body(`${prefix}lat`)).isFloat({ min: -90, max: 90 }).withMessage('Drop a pin on the map').toFloat(),
    one(body(`${prefix}lng`)).isFloat({ min: -180, max: 180 }).withMessage('Drop a pin on the map').toFloat(),
    one(body(`${prefix}accuracy_m`).optional({ values: 'null' })).isFloat({ min: 0, max: 100000 }).toFloat(),
    body(`${prefix}address`).isString().trim().isLength({ min: 5, max: 200 }).withMessage('Enter the full address'),
    body(`${prefix}area`).optional().isString().trim().isLength({ max: 80 }),
    body(`${prefix}city`).optional().isString().trim().isLength({ max: 80 }),
    body(`${prefix}landmark`).optional().isString().trim().isLength({ max: 120 }),
    body(`${prefix}gate_note`).optional().isString().trim().isLength({ max: 200 }),
  ];
}

function cleanItems(items) {
  return items.map((i) => ({
    material: i.material,
    label: i.label || '',
    est_min_kg: i.est_min_kg,
    est_max_kg: i.est_max_kg,
    ai_confidence: i.ai_confidence ?? null,
  }));
}

function validImageMagic(buffer, mime) {
  if (mime === 'image/png') return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (mime === 'image/jpeg') return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mime === 'image/webp') return buffer.length >= 12 && buffer.subarray(0,4).toString('ascii') === 'RIFF' && buffer.subarray(8,12).toString('ascii') === 'WEBP';
  return false;
}

export default function listingRoutes({ marketplace, storage, mw, store }) {
  const router = express.Router();
  const sellers = mw.requireRole('household', 'business');
  const idParam = param('id').isUUID().withMessage('Invalid listing id');

  // ---------- list and create ----------

  router.get('/listings', mw.requireRole('household', 'business', 'admin'),
    query('status').optional().isIn(LISTING_STATUSES).withMessage('Unknown status'),
    validate,
    async (req, res) => {
      const rows = await marketplace.listListings(req.user, { status: req.query.status || null });
      res.json({ ok: true, data: rows });
    });

  router.post('/listings', sellers, ...listingRules(), validate, async (req, res) => {
    const b = req.body;
    const id = await marketplace.createListing(req.user.id, {
      items: cleanItems(b.items),
      lat: b.lat,
      lng: b.lng,
      accuracy_m: b.accuracy_m ?? null,
      address: b.address,
      area: b.area || '',
      city: b.city || '',
      landmark: b.landmark || '',
      gate_note: b.gate_note || '',
    });
    res.status(201).json({ ok: true, data: { id } });
  });

  // ---------- one listing ----------

  router.get('/listings/:id', mw.requireAuth, idParam, validate, async (req, res) => {
    const data = await marketplace.getListingDetail(req.user, req.params.id);
    if (!data) return res.status(404).json({ ok: false, error: 'Listing not found' });
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    for (const photo of data.photos) {
      photo.url = await storage.signedUrl(photo.path, 3600, baseUrl);
    }
    return res.json({ ok: true, data });
  });

  // multipart: photos (or photos[]) files and matching angles (or angles[]).
  router.post('/listings/:id/photos', sellers, idParam, validate, upload.any(), async (req, res) => {
    const files = req.files || [];
    if (files.length === 0) {
      return res.status(400).json({ ok: false, error: 'Choose at least one photo' });
    }
    let angles = req.body.angles ?? req.body['angles[]'] ?? [];
    if (!Array.isArray(angles)) angles = [angles];
    if (angles.some((a) => a !== '' && !ANGLES.includes(a))) {
      return res.status(400).json({ ok: false, error: `Photo angle must be one of: ${ANGLES.join(', ')}` });
    }

    const ownerId = await marketplace.getListingOwnerId(req.params.id);
    if (!ownerId || ownerId !== req.user.id) {
      return res.status(404).json({ ok: false, error: 'Listing not found' });
    }
    if (!files.every((file) => validImageMagic(file.buffer, file.mimetype))) {
      return res.status(400).json({ ok: false, error: 'One or more files are not valid images' });
    }
    const listing = await store.repos.listings.findById(req.params.id);
    if (!listing || listing.photos.length + files.length > 8) {
      return res.status(400).json({ ok: false, error: 'A listing can have at most 8 photos' });
    }

    const saved = [];
    for (let i = 0; i < files.length; i += 1) {
      const angle = ANGLES.includes(angles[i]) ? angles[i] : 'other';
      const filePath = `${req.user.id}/${req.params.id}/${Date.now()}-${crypto.randomUUID()}-${angle}.${IMAGE_TYPES[files[i].mimetype]}`;
      await storage.uploadPhoto(filePath, files[i].buffer, files[i].mimetype);
      try {
        // Atomic capacity check: a parallel upload cannot push past 8 photos.
        const id = await marketplace.addListingPhoto(req.user.id, req.params.id, filePath, angle);
        saved.push({ id, path: filePath, angle });
      } catch (err) {
        await storage.deletePhoto(filePath); // never leave an orphan file
        if (saved.length === 0) throw err;
        break; // keep the photos that fitted and report them
      }
    }
    return res.status(201).json({ ok: true, data: saved });
  });

  router.post('/listings/:id/cancel', sellers, idParam, validate, async (req, res) => {
    await marketplace.setListingStatus(req.user.id, req.params.id, 'cancelled', 'Cancelled by seller');
    res.json({ ok: true, data: { id: req.params.id, status: 'cancelled' } });
  });

  router.post('/listings/:id/status', mw.requireAuth, idParam,
    one(body('status')).isIn(['on_the_way', 'arrived', 'cancelled']).withMessage('Unknown status'),
    body('note').optional().isString().trim().isLength({ max: 200 }),
    validate,
    async (req, res) => {
      await marketplace.setListingStatus(req.user.id, req.params.id, req.body.status, req.body.note || '');
      res.json({ ok: true, data: { id: req.params.id, status: req.body.status } });
    });

  router.post('/listings/:id/weights', mw.requireRole('collector'), idParam,
    body('weights').isArray({ min: 1, max: 8 }).withMessage('Give a weight for every material'),
    body('weights.*').isObject().withMessage('Each weight must be an object'),
    one(body('weights.*.material')).isIn(MATERIALS).withMessage('Unknown material'),
    one(body('weights.*.weight_kg')).isFloat({ min: 0, max: 100000 }).withMessage('Weight is not valid').toFloat(),
    validate,
    async (req, res) => {
      const weights = req.body.weights.map((w) => ({ material: w.material, weight_kg: w.weight_kg }));
      const total = await marketplace.submitWeights(req.user.id, req.params.id, weights);
      res.json({ ok: true, data: { id: req.params.id, total_amount: total } });
    });

  // ---------- bids ----------

  router.get('/listings/:id/bids', sellers, idParam, validate, async (req, res) => {
    const rows = await marketplace.listListingBids(req.user.id, req.params.id);
    if (!rows) return res.status(404).json({ ok: false, error: 'Listing not found' });
    return res.json({ ok: true, data: rows });
  });

  router.post('/listings/:id/accept-bid', sellers, idParam,
    one(body('bid_id')).isUUID().withMessage('Choose a bid'),
    validate,
    async (req, res) => {
      await marketplace.acceptBid(req.user.id, req.params.id, req.body.bid_id);
      res.json({ ok: true, data: { id: req.params.id, accepted_bid_id: req.body.bid_id } });
    });

  // ---------- weekly schedules (business sellers) ----------

  router.get('/schedules', sellers, async (req, res) => {
    const rows = await marketplace.listSchedules(req.user.id);
    res.json({ ok: true, data: rows });
  });

  router.post('/schedules', mw.requireRole('business'),
    one(body('weekday')).isInt({ min: 0, max: 6 }).withMessage('Choose a weekday').toInt(),
    body('template').isObject().withMessage('Template must be an object'),
    ...listingRules('template.'),
    validate,
    async (req, res) => {
      const t = req.body.template;
      const template = {
        items: cleanItems(t.items),
        lat: t.lat,
        lng: t.lng,
        accuracy_m: t.accuracy_m ?? null,
        address: t.address,
        area: t.area || '',
        city: t.city || '',
        landmark: t.landmark || '',
        gate_note: t.gate_note || '',
      };
      const id = await marketplace.createSchedule(req.user.id, req.body.weekday, template);
      res.status(201).json({ ok: true, data: { id } });
    });

  router.delete('/schedules/:id', sellers, param('id').isUUID().withMessage('Invalid schedule id'), validate, async (req, res) => {
    await marketplace.deleteSchedule(req.user.id, req.params.id);
    res.json({ ok: true, data: { id: req.params.id } });
  });

  return router;
}
