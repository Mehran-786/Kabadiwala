// tools.js: everything you run by hand.
//   node tools.js dev                        demo server with a temporary database
//   node tools.js seed                       add demo data to the database in .env
//   node tools.js admin <email> <password>   create or promote an admin
//   node tools.js reconcile [--fix]          check wallet balances against the ledger
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { createApp, loadConfig, assertConfig, startJobs } from './server.js';
import { User, Wallet, WalletLedger, Listing, one, round2 } from './db.js';
import { createUser } from './auth.js';
import { createListing, placeBid, acceptBid, setStatus, submitWeights } from './listings.js';
import { approvePayout, sendMessage, raiseDispute, ledgerBalance } from './wallet.js';
import { topUp } from './admin.js';

const PASSWORD = 'Password123!';
// [key, email, name, role, approved, business name, phone]
const PEOPLE = [
  ['admin', 'admin@kabadiwala.test', 'Sana Admin', 'admin', true],
  ['h1', 'ayesha@kabadiwala.test', 'Ayesha Malik', 'household', true, null, '0300 1112233'],
  ['h2', 'usman@kabadiwala.test', 'Usman Tariq', 'household', true, null, '0301 2223344'],
  ['b1', 'textile@kabadiwala.test', 'Imran Sheikh', 'business', true, 'Sheikh Textiles'],
  ['b2', 'office@kabadiwala.test', 'Hina Raza', 'business', true, 'Raza Printing Press'],
  ['c1', 'rashid@kabadiwala.test', 'Rashid Kabadi', 'collector', true],
  ['c2', 'akram@kabadiwala.test', 'Akram Scrap Co', 'collector', true],
  ['c3', 'naveed@kabadiwala.test', 'Naveed Recyclers', 'collector', true],
  ['p1', 'newcollector@kabadiwala.test', 'Bilal (new)', 'collector', false],
];

// Demo users, listings, bids, a chat and a dispute.
async function seed() {
  const ids = {};
  for (const [key, email, full_name, role, approved, business_name, phone] of PEOPLE) {
    const user = await one(User, { email }) || await createUser(email, PASSWORD, { full_name, role, business_name, phone });
    await User.updateOne({ id: user.id }, { $set: { role, full_name, verification_status: approved ? 'approved' : 'pending' } });
    ids[key] = user.id;
  }
  // Collectors start with demo money so sellers can approve payments.
  for (const key of ['c1', 'c2', 'c3']) {
    if (!(await ledgerBalance(ids[key]))) await topUp(ids[key], 50000);
  }
  if (await Listing.countDocuments()) return;

  const collector = { id: ids.c1, role: 'collector' };
  // Creates a listing and takes it to the given stage: open, accepted or weighed.
  const deal = async (seller, stage) => {
    const material = stage === 'open' ? 'paper' : 'copper';
    const id = await createListing(ids[seller], {
      items: [material === 'paper'
        ? { material, est_min_kg: 8, est_max_kg: 12, label: 'newspapers' }
        : { material, est_min_kg: 2, est_max_kg: 4, label: 'copper wires' }],
      lat: 31.5102, lng: 74.3441, address: 'House 12, Street 4, Gulberg',
      area: 'Gulberg', city: 'Lahore', landmark: 'Near the park', gate_note: 'Green gate',
    });
    if (stage === 'open') return id;
    const bid = await placeBid(ids.c1, id, [{ material, rate_per_kg: 1400 }]);
    await acceptBid(ids[seller], id, bid);
    if (stage === 'weighed') {
      await setStatus(collector, id, 'on_the_way');
      await setStatus(collector, id, 'arrived');
      await submitWeights(ids.c1, id, [{ material, weight_kg: 3 }]);
    }
    return id;
  };
  const open = await deal('h1', 'open');
  await placeBid(ids.c2, open, [{ material: 'paper', rate_per_kg: 42 }], 'Can come this evening');
  await placeBid(ids.c3, open, [{ material: 'paper', rate_per_kg: 39 }]);
  const accepted = await deal('h1', 'accepted');
  await sendMessage(ids.h1, accepted, 'Salam, when can you come for the pickup?');
  await sendMessage(ids.c1, accepted, 'Tomorrow at 11 am, inshallah.');
  await deal('h1', 'weighed');
  await approvePayout(ids.b1, await deal('b1', 'weighed'));
  const disputed = await deal('b2', 'weighed');
  await sendMessage(ids.c1, disputed, 'The scale showed 3 kg of copper wire.');
  await sendMessage(ids.b2, disputed, 'We packed at least 4 kg.');
  await raiseDispute(ids.b2, disputed, 'The weight recorded is lower than what we handed over.');
}

// Starts a temporary MongoDB, fills it with demo data and serves the site.
export async function startDevServer({ port = Number(process.env.PORT) || 3000, log = console.log, jobs = true } = {}) {
  const { MongoMemoryReplSet } = await import('mongodb-memory-server');
  const database = await MongoMemoryReplSet.create({ replSet: { name: 'rs0', count: 1, storageEngine: 'wiredTiger' } });
  const app = createApp({
    ...loadConfig({}),
    mongoUri: database.getUri('kabadiwala_dev'),
    authSecret: 'development-auth-secret-at-least-32-characters',
    cookieSecure: false,
    authRateLimit: 1000,
    apiRateLimit: 3000,
  });
  await app.locals.ready();
  await seed();
  const server = await new Promise((resolve) => { const s = app.listen(port, '127.0.0.1', () => resolve(s)); });
  const timer = jobs ? startJobs() : null;
  const url = `http://127.0.0.1:${server.address().port}`;
  log(`\nDev server running on ${url}`);
  log(`Demo password: ${PASSWORD}`);
  log(PEOPLE.map((p) => `  ${p[3].padEnd(10)} ${p[1]}`).join('\n'));
  const stop = async () => {
    clearInterval(timer);
    server.closeAllConnections();
    server.close();
    await mongoose.disconnect();
    await database.stop();
  };
  return { url, stop };
}

// Runs a task on the real database from .env.
async function withDatabase(task) {
  const config = loadConfig();
  assertConfig(config);
  await createApp(config).locals.ready();
  try {
    await task();
  } finally {
    await mongoose.disconnect();
  }
}

async function makeAdmin(email, password) {
  if (!email || String(password).length < 12) throw new Error('Use: node tools.js admin <email> <password of 12+ characters>');
  const user = await one(User, { email: email.toLowerCase() }) || await createUser(email, password, { full_name: 'Administrator' });
  await User.updateOne({ id: user.id }, { $set: { role: 'admin', verification_status: 'approved' } });
  console.log('Admin account is ready');
}

// The ledger is the truth: report wallets that differ, and fix them with --fix.
async function reconcile(fix) {
  let wrong = 0;
  const ids = new Set([...await Wallet.distinct('user_id'), ...await WalletLedger.distinct('user_id')]);
  for (const user_id of ids) {
    const ledger = await ledgerBalance(user_id);
    const wallet = round2((await one(Wallet, { user_id }))?.balance || 0);
    if (ledger === wallet) continue;
    wrong += 1;
    console.log(`user ${user_id}: ledger ${ledger}, wallet ${wallet}`);
    if (fix) await Wallet.updateOne({ user_id }, { $set: { balance: ledger } }, { upsert: true });
  }
  console.log(wrong ? `${wrong} wallet(s) differ${fix ? ' and were fixed' : ''}` : 'All wallets match their ledger balances.');
  if (wrong && !fix) process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, a, b] = process.argv.slice(2);
  const commands = {
    dev: async () => {
      const { stop } = await startDevServer();
      process.on('SIGINT', () => stop().then(() => process.exit(0)));
    },
    seed: () => withDatabase(seed),
    admin: () => withDatabase(() => makeAdmin(a, b)),
    reconcile: () => withDatabase(() => reconcile(a === '--fix')),
  };
  const run = commands[command] || (async () => console.log('Commands: dev, seed, admin, reconcile'));
  run().catch((err) => { console.error(err.message); process.exit(1); });
}
