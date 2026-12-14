// store.js: wires MongoDB (or in-memory repos for local dev/tests),
// marketplace domain logic, auth, photo storage, and activity log.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { createMemoryRepos } from '../../../database/repositories/memoryRepos.js';
import { createMongoRepos } from '../../../database/repositories/mongoRepos.js';
import { createMarketplace } from './marketplace.js';
import { createAuthClient } from './auth.js';
import { createStorage } from './storage.js';
import { createActivityLog } from './activityLog.js';

function createStore(config) {
  const secret = config.authSecret || crypto.randomBytes(32).toString('hex');
  const conn = config.mongoUri
    ? mongoose.createConnection(config.mongoUri, { serverSelectionTimeoutMS: 5000 })
    : null;
  if (conn) {
    conn.on('error', (err) => console.error('MongoDB:', err.message));
  }

  const repos = conn ? createMongoRepos(conn) : createMemoryRepos();
  if (repos.syncIndexes) {
    repos.syncIndexes().catch((err) => console.error('MongoDB index sync failed:', err.message));
  }
  const marketplace = createMarketplace(repos);
  const auth = createAuthClient(repos, secret);
  const storage = createStorage(repos, secret);
  const activityLog = createActivityLog(config, conn);

  const readyPromise = Promise.all([
    marketplace.seedDefaultRates(),
    // Only creates wallets that are missing. It never rewrites a balance: a
    // rewrite racing a payout on another instance could allow an overdraw.
    // Drift is reported (and repaired on request) by `npm run wallet:reconcile`.
    (async () => {
      if (repos.wallets?.createMissing) await repos.wallets.createMissing();
    })(),
  ]).catch((err) => {
    console.error('Failed to initialize store:', err.message);
  });

  async function ready() {
    await readyPromise;
  }

  async function ping() {
    if (conn) {
      if (conn.readyState === 0) await conn.asPromise();
      await conn.db.admin().ping();
    }
  }

  async function close() {
    await repos.close();
  }

  return { repos, marketplace, auth, storage, activityLog, ready, ping, close };
}

export { createStore };
