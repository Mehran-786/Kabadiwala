// env.js: reads settings from environment variables (and .env) in one place.
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

// Always read backend/.env, whichever folder the command was started from.
dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });

// Express reads a string "trust proxy" value as a list of proxy IPs, so a
// documented TRUST_PROXY=1 must become the number 1 (trust one hop).
function parseTrustProxy(value) {
  if (value === undefined || value === '' || value === 'false') return false;
  if (value === 'true') return true;
  if (/^\d+$/.test(value)) return Number(value);
  return value; // IP list or preset such as "loopback"
}

function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT) || 3000,
    // MongoDB connection string (used for app data and activity log).
    mongoUri: env.MONGODB_URI || '',
    // Secret used to sign session cookies and photo URLs.
    authSecret: env.AUTH_SECRET || '',
    // Set COOKIE_SECURE=false only for local http development.
    cookieSecure: env.COOKIE_SECURE !== 'false',
    // Requests allowed per 15 minutes on /api/auth (login brute-force guard).
    authRateLimit: Number(env.AUTH_RATE_LIMIT) || 30,
    runJobs: env.RUN_JOBS !== 'false',
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    apiRateLimit: Number(env.API_RATE_LIMIT) || 300,
    cronSecret: env.CRON_SECRET || '',
    // Sites allowed to call the API from another origin, comma separated.
    // Empty means same-origin only (CORS stays off).
    corsOrigins: (env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  };
}

// Stops the server early with a clear message when required settings are missing.
function assertConfig(config) {
  const missing = [];
  if (!config.mongoUri) missing.push('MONGODB_URI');
  if (!config.authSecret) missing.push('AUTH_SECRET');
  if (config.authSecret && config.authSecret.length < 32) missing.push('AUTH_SECRET (at least 32 characters)');
  if (missing.length) {
    throw new Error(`Missing settings in backend/.env: ${missing.join(', ')}`);
  }
}

export { loadConfig, assertConfig };
