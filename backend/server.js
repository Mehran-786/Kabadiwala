// server.js: builds the Express app. createApp(config) is exported so the
// tests can start it on any port; running this file starts the real server.
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';

import { loadConfig, assertConfig } from './src/config/env.js';
import { createStore } from './src/lib/store.js';
import { activityMiddleware } from './src/lib/activityLog.js';
import { createAuthMiddleware } from './src/middleware/auth.js';
import { errorHandler, notFound, plainQuery } from './src/middleware/errorHandler.js';
import { startJobs } from './src/jobs.js';

import authRoutes from './src/routes/auth.js';
import adminUserRoutes from './src/routes/admin-users.js';
import listingRoutes from './src/routes/listings.js';
import walletRoutes from './src/routes/wallet.js';
import rateRoutes from './src/routes/rates-admin.js';
import disputeRoutes from './src/routes/disputes.js';
import chatRoutes from './src/routes/chat.js';
import statsRoutes from './src/routes/stats.js';
import activityRoutes from './src/routes/activity.js';
import collectorRoutes from './src/routes/collector.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function createApp(config) {
  mongoose.set('sanitizeFilter', true);
  const store = createStore(config);
  const { marketplace, auth, storage, activityLog } = store;
  const mw = createAuthMiddleware({ auth, marketplace, config });
  const deps = { store, marketplace, auth, storage, config, mw, activityLog };

  const app = express();
  app.set('trust proxy', config.trustProxy || false);
  app.locals.store = store;
  app.locals.activityLog = activityLog;

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        // Map tiles from OpenStreetMap, photos from signed /api/photos URLs.
        imgSrc: ["'self'", 'data:', 'blob:', 'https://*.tile.openstreetmap.org'],
        connectSrc: ["'self'"],
        upgradeInsecureRequests: config.cookieSecure ? [] : null,
      },
    },
  }));
  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());
  app.use('/api', plainQuery);

  app.use('/api', rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.apiRateLimit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: (req) => ['/health', '/photos'].includes(req.path),
    message: { ok: false, error: 'Too many API requests. Please wait a few minutes.' },
  }));

  // CORS is off unless CORS_ORIGINS lists the sites allowed to call the API
  // from another origin (for example the Vite dev server of the React app).
  if (config.corsOrigins && config.corsOrigins.length) {
    app.use('/api', cors({
      origin: config.corsOrigins,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      maxAge: 600,
    }));
  }

  // Health check (no login, no database user).
  app.get('/api/health', async (req, res) => {
    await store.ready();
    await store.ping();
    res.json({ ok: true, data: { status: 'up' } });
  });

  // Vercel Cron calls with GET; other schedulers may POST. Both need the secret.
  app.all('/api/internal/jobs/run', async (req, res, next) => {
    if (!['GET', 'POST'].includes(req.method)) return next();
    const header = req.headers.authorization || '';
    const supplied = header.startsWith('Bearer ') ? header.slice(7) : '';
    const secret = config.cronSecret || '';
    if (!secret || supplied.length !== secret.length) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    const a = Buffer.from(supplied);
    const b = Buffer.from(secret);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    await store.ready();
    const expired = await store.marketplace.expireOpenListings();
    const recurring = await store.marketplace.createRecurringListings();
    return res.json({ ok: true, data: { expired, recurring } });
  });

  // Serves listing photos using short-lived HMAC-signed URLs.
  app.get('/api/photos', async (req, res) => {
    const { path: filePath, exp, sig } = req.query;
    if (!storage.verifySignedParams(filePath, exp, sig)) {
      return res.status(403).json({ ok: false, error: 'Invalid or expired photo link' });
    }
    const photo = await storage.readPhoto(filePath);
    if (!photo) return res.status(404).json({ ok: false, error: 'Photo not found' });
    res.set('Content-Type', photo.content_type);
    res.set('Cache-Control', 'private, max-age=300');
    return res.send(photo.data);
  });

  // Ensure default rates are seeded before handling API requests.
  app.use('/api', async (req, res, next) => {
    await store.ready();
    next();
  });

  // Slows down password guessing on login and register.
  app.use('/api/auth', rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.authRateLimit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { ok: false, error: 'Too many attempts. Please wait a few minutes.' },
  }));

  // Writes and failed calls go to the MongoDB activity log (when it is on).
  app.use('/api', activityMiddleware(activityLog));

  app.use('/api', mw.loadUser);
  app.use('/api/auth', authRoutes(deps));
  app.use('/api/admin/users', adminUserRoutes(deps));
  app.use('/api', listingRoutes(deps));
  app.use('/api', walletRoutes(deps));
  app.use('/api', rateRoutes(deps));
  app.use('/api', disputeRoutes(deps));
  app.use('/api', chatRoutes(deps));
  app.use('/api', statsRoutes(deps));
  app.use('/api', activityRoutes(deps));
  app.use('/api', collectorRoutes(deps));
  app.use('/api', notFound);

  app.use(express.static(path.join(__dirname, '..', 'frontend', 'public'), { extensions: ['html'] }));
  app.use(errorHandler);
  return app;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const config = loadConfig();
  assertConfig(config);
  const app = createApp(config);
  app.listen(config.port, () => {
    console.log(`Online Kabadiwala running on http://localhost:${config.port}`);
  });
  if (config.runJobs) startJobs(app.locals.store.marketplace);
}

export { createApp };
