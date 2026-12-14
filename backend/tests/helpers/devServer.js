import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createApp } from '../../server.js';
import { seedDemo, PASSWORD } from '../../../database/seeds/seed-demo.js';
import { startJobs } from '../../src/jobs.js';
import { pathToFileURL } from 'node:url';

async function startDevServer({ port = Number(process.env.PORT) || 3000, log = console.log, jobs = true } = {}) {
  const replset = await MongoMemoryReplSet.create({
    replSet: { name: 'rs0', count: 1, storageEngine: 'wiredTiger' },
  });
  const config = {
    port,
    mongoUri: replset.getUri('kabadiwala_dev'),
    authSecret: 'development-auth-secret-at-least-32-characters',
    cookieSecure: false,
    authRateLimit: 1000,
    apiRateLimit: 300,
    runJobs: jobs,
    trustProxy: false,
    corsOrigins: [],
    cronSecret: process.env.CRON_SECRET || '',
  };
  const app = createApp(config);
  await app.locals.store.ready();
  await seedDemo({ store: app.locals.store, log });
  const server = await new Promise((resolve) => {
    const s = app.listen(port, '127.0.0.1', () => resolve(s));
  });
  const stopJobs = jobs ? startJobs(app.locals.store.marketplace, { log: { info: () => {}, error: log } }) : () => {};
  const url = `http://127.0.0.1:${server.address().port}`;
  log(`\nDev server running on ${url}`);
  log(`Demo password: ${PASSWORD}`);
  log('Demo admin: admin@kabadiwala.test');
  async function stop() {
    stopJobs();
    await new Promise((r) => { server.close(r); server.closeAllConnections?.(); });
    await app.locals.store.close();
    await replset.stop();
  }
  return { url, stop, replset, app };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startDevServer().then(({ stop }) => {
    const quit = () => stop().then(() => process.exit(0));
    process.on('SIGINT', quit);
    process.on('SIGTERM', quit);
  }).catch((err) => { console.error(err.message); process.exit(1); });
}

export { startDevServer };
