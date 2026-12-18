// server.js: settings, security, routes and the background job. Start reading here.
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import mongoose from 'mongoose';
import { Rate, Wallet, WalletLedger, MATERIALS, round2 } from './db.js';
import authRoutes, { loadUser, ensureAdmin } from './auth.js';
import listingRoutes, { expireListings } from './listings.js';
import walletRoutes from './wallet.js';
import adminRoutes, { recordActivity, addRate } from './admin.js';

const folder = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(folder, '.env'), quiet: true });

// ---------- settings (from backend/.env) ----------
function loadConfig(env = process.env) {
  const proxy = env.TRUST_PROXY || '';
  return {
    port: Number(env.PORT) || 3000,
    mongoUri: env.MONGODB_URI || '',
    authSecret: env.AUTH_SECRET || '',
    cookieSecure: env.COOKIE_SECURE !== 'false', // false only on http://localhost
    trustProxy: /^\d+$/.test(proxy) ? Number(proxy) : proxy === 'true' || (proxy !== 'false' && proxy) || false,
    authRateLimit: Number(env.AUTH_RATE_LIMIT) || 30,
    apiRateLimit: Number(env.API_RATE_LIMIT) || 300,
    cronSecret: env.CRON_SECRET || '',
    corsOrigins: (env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    runJobs: env.RUN_JOBS !== 'false',
  };
}

function assertConfig(config) {
  if (!config.mongoUri || config.authSecret.length < 32) {
    throw new Error('Set MONGODB_URI and AUTH_SECRET (at least 32 characters) in backend/.env');
  }
}

// ---------- database start-up ----------
async function startDatabase(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  // Creates missing indexes and never deletes any. A failure here must not stop the start-up.
  await Promise.allSettled(Object.values(mongoose.models).map((m) => m.init()));
  if (!(await Rate.countDocuments())) {
    const rates = [40, 35, 30, 60, 120, 350, 1400, 200]; // same order as MATERIALS
    for (const [i, material] of MATERIALS.entries()) await addRate(material, rates[i]);
  }
  // The admin account comes from ADMIN_EMAIL / ADMIN_PASSWORD (secret variables on Vercel).
  const { ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME } = process.env;
  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    await ensureAdmin(ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME || 'Administrator')
      .catch((err) => console.error('Admin setup failed:', err.message));
  }
  // Create any missing wallet from its ledger (never overwrites one).
  const totals = await WalletLedger.aggregate([{ $group: { _id: '$user_id', total: { $sum: '$amount' } } }]);
  for (const row of totals) {
    await Wallet.updateOne({ user_id: row._id }, { $setOnInsert: { balance: round2(row.total), version: 0 } }, { upsert: true });
  }
}

// ---------- the app ----------
function createApp(config) {
  const ready = startDatabase(config.mongoUri).catch((err) => console.error('Database start failed:', err.message));
  const app = express();
  app.set('config', config);
  app.set('trust proxy', config.trustProxy);
  app.locals.ready = () => ready;

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'https://*.tile.openstreetmap.org'], // map tiles
        connectSrc: ["'self'"],
        upgradeInsecureRequests: config.cookieSecure ? [] : null,
      },
    },
  }));
  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());

  // Query strings must be plain text: no ?a[$ne]=x and no repeated keys.
  app.use('/api', (req, res, next) => {
    const bad = Object.entries(req.query).some(([key, v]) => /[[\]$]/.test(key) || typeof v !== 'string');
    return bad ? res.status(400).json({ ok: false, error: 'Invalid query string' }) : next();
  });

  const limiter = (limit, message, skip) => rateLimit({
    windowMs: 15 * 60 * 1000, limit, skip, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { ok: false, error: message },
  });
  app.use('/api', limiter(config.apiRateLimit, 'Too many API requests. Please wait a few minutes.', (req) => req.path === '/health'));

  if (config.corsOrigins.length) {
    app.use('/api', cors({ origin: config.corsOrigins, credentials: true, methods: ['GET', 'POST', 'DELETE'], maxAge: 600 }));
  }

  app.use('/api', async (req, res, next) => { await ready; next(); });

  app.get('/api/health', async (req, res) => {
    await mongoose.connection.db.admin().ping();
    res.json({ ok: true, data: { status: 'up' } });
  });

  // Vercel Cron calls this once a day with the secret.
  app.all('/api/internal/jobs/run', async (req, res) => {
    const given = Buffer.from(req.headers.authorization || '');
    const wanted = Buffer.from(`Bearer ${config.cronSecret}`);
    if (!config.cronSecret || given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    return res.json({ ok: true, data: { expired: await expireListings() } });
  });

  app.use('/api/auth', limiter(config.authRateLimit, 'Too many attempts. Please wait a few minutes.')); // slows password guessing
  app.use('/api', recordActivity, loadUser);
  app.use('/api/auth', authRoutes);
  app.use('/api', listingRoutes, walletRoutes, adminRoutes);
  app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'Not found' }));

  app.use(express.static(path.join(folder, '..', 'frontend', 'public'), { extensions: ['html'] }));

  // Every error ends here and leaves as { ok: false, error }.
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ ok: false, error: 'Request body is not valid JSON' });
    if (err.code === 11000) return res.status(409).json({ ok: false, error: 'This already exists' });
    const status = Number(err.status);
    if (status >= 400 && status < 500) return res.status(status).json({ ok: false, error: err.message });
    console.error(err);
    return res.status(500).json({ ok: false, error: 'Something went wrong. Please try again.' });
  });
  return app;
}

// Expire old listings every minute.
function startJobs() {
  const run = () => expireListings().catch((err) => console.error('Expiry job failed:', err.message));
  run();
  return setInterval(run, 60 * 1000);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig();
  assertConfig(config);
  const app = createApp(config);
  app.listen(config.port, () => console.log(`Online Kabadiwala running on http://localhost:${config.port}`));
  await app.locals.ready();
  if (config.runJobs) startJobs();
}

export { createApp, loadConfig, assertConfig, startJobs };
