// audit.test.js: independent verification probes (T1-T12 and validation).
// Each test either proves an existing guarantee or pins a fixed defect.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { createApp } from '../server.js';
import { createAuthMiddleware } from '../src/middleware/auth.js';
import { loadConfig } from '../src/config/env.js';
import { createOrPromoteAdmin } from '../scripts/create-admin.js';
import {
  startTestEnv, createClient, signedInClient, sampleListing, bidAs, dealViaApi, TINY_PNG,
} from './helpers/testEnv.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(__dirname, '..');

let env;
let raw;
let second; // a second app instance on the same database
test.before(async () => {
  env = await startTestEnv();
  raw = await mongoose.createConnection(env.config.mongoUri).asPromise();
  second = await startExtraApp(env.config);
});
test.after(async () => {
  await second.close();
  await raw.close();
  await env.close();
});

async function startExtraApp(config) {
  const app = createApp(config);
  await app.locals.store.ready();
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    app,
    baseUrl,
    // A client on this instance that shares cookies with an existing client.
    as(client) { const c = createClient(baseUrl); for (const [k, v] of client.jar) c.jar.set(k, v); return c; },
    async close() {
      await new Promise((r) => { server.close(r); server.closeAllConnections?.(); });
      await app.locals.store.close();
    },
  };
}

const repos = () => env.app.locals.store.repos;
const market = () => env.app.locals.store.marketplace;
const copyClient = (c, baseUrl = env.baseUrl) => { const n = createClient(baseUrl); for (const [k, v] of c.jar) n.jar.set(k, v); return n; };
const is4xx = (res, label) => assert.ok(res.status >= 400 && res.status < 500, `${label}: expected 4xx, got ${res.status} ${JSON.stringify(res.body)}`);

// ---------------- T1: NoSQL injection ----------------

test('T1 injected refresh/session cookies get 401 and the real refresh token is not consumed', async () => {
  const seller = await signedInClient(env, 'household');
  const refresh = seller.jar.get('kb_refresh');
  for (const value of ['j:{"$ne":null}', 'j:{"$gt":""}', 'j:{"$regex":".*"}']) {
    for (const name of ['kb_refresh', 'kb_session']) {
      const c = env.client();
      c.jar.set(name, value);
      assert.equal((await c.get('/api/auth/me')).status, 401, `${name}=${value}`);
    }
  }
  const doc = await raw.collection('refreshtokens').findOne({ token: refresh });
  assert.equal(doc.used_at, null);
  assert.equal(doc.revoked_at, null);
  const onlyRefresh = env.client();
  onlyRefresh.jar.set('kb_refresh', refresh);
  assert.equal((await onlyRefresh.get('/api/auth/me')).status, 200);
});

test('T1 operator objects and arrays in JSON bodies get 400', async () => {
  const c = env.client();
  for (const body of [
    { email: { $ne: null }, password: 'x' },
    { email: ['a@b.c'], password: 'x' },
    { email: 'a@b.c', password: { $ne: null } },
    { email: 'a@b.c', password: ['x'] },
  ]) {
    assert.equal((await c.post('/api/auth/login', body)).status, 400, JSON.stringify(body));
  }
});

test('T1 operator keys and repeated params in query strings get 400', async () => {
  const admin = await signedInClient(env, 'admin');
  const collector = await signedInClient(env, 'collector');
  const { seller, listingId } = await dealViaApi(env, { until: 'accepted', topup: 0 });
  const cases = [
    [admin, '/api/listings?status[$ne]=x'],
    [admin, '/api/listings?status=open&status=closed'],
    [admin, '/api/listings?status=bogus'],
    [admin, '/api/admin/users?status[$ne]=x'],
    [admin, '/api/admin/disputes?status[$ne]=x'],
    [admin, '/api/admin/activity?action[$regex]=.'],
    [seller, `/api/listings/${listingId}/messages?after[$gt]=0`],
    [collector, '/api/collector/listings?material[$ne]=x'],
    [env.client(), '/api/auth/me?optional[$ne]=1'],
  ];
  for (const [c, url] of cases) assert.equal((await c.get(url)).status, 400, url);
  // Legitimate filters still work (sanitizeFilter keeps internal operators usable).
  assert.equal((await admin.get('/api/listings?status=accepted')).status, 200);
  assert.equal((await seller.get(`/api/listings/${listingId}/messages?after=0`)).status, 200);
});

// ---------------- T2: sessions ----------------

test('T2 four parallel requests with an expired access token and one refresh token all succeed', async () => {
  const c = await signedInClient(env, 'household');
  env.fake.helpers.expireToken(c.jar.get('kb_session'));
  const clients = [0, 1, 2, 3].map(() => copyClient(c));
  const results = await Promise.all(clients.map((x) => x.get('/api/auth/me')));
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200]);
  const newRefresh = new Set(clients.map((x) => x.jar.get('kb_refresh')));
  assert.equal(newRefresh.size, 1, 'all parallel refreshes receive the same rotated token');
});

test('T2 reuse of a rotated token after the grace window gets 401 and revokes the family', async () => {
  const c = await signedInClient(env, 'household');
  const first = c.jar.get('kb_refresh');
  env.fake.helpers.expireToken(c.jar.get('kb_session'));
  assert.equal((await c.get('/api/auth/me')).status, 200);
  const rotated = c.jar.get('kb_refresh');
  assert.notEqual(rotated, first);
  await raw.collection('refreshtokens').updateOne({ token: first }, { $set: { used_at: new Date(Date.now() - 60000) } });
  const thief = env.client();
  thief.jar.set('kb_refresh', first);
  assert.equal((await thief.get('/api/auth/me')).status, 401);
  const owner = env.client();
  owner.jar.set('kb_refresh', rotated);
  assert.equal((await owner.get('/api/auth/me')).status, 401, 'rotated token of the same family is revoked');
});

test('T2 loadUser does not clear cookies when refresh fails for a transient reason', async () => {
  const mw = createAuthMiddleware({
    auth: {
      getUser: async () => { throw Object.assign(new Error('expired'), { status: 401 }); },
      refresh: async () => { throw new Error('MongoServerSelectionError: timeout'); },
    },
    marketplace: {},
    config: { cookieSecure: false },
  });
  const cleared = [];
  const req = { cookies: { kb_session: 'a.b', kb_refresh: 'a'.repeat(64) } };
  const res = { clearCookie: (n) => cleared.push(n), cookie() {} };
  await mw.loadUser(req, res, () => {});
  assert.deepEqual(cleared, []);
  assert.equal(req.user, null);
});

// ---------------- T3: proxy and rate limits ----------------

test('T3 TRUST_PROXY=1 counts each forwarded client separately; health and photos are not limited', async () => {
  assert.equal(loadConfig({ TRUST_PROXY: '1' }).trustProxy, 1);
  assert.equal(loadConfig({ TRUST_PROXY: 'true' }).trustProxy, true);
  assert.equal(loadConfig({ TRUST_PROXY: 'false' }).trustProxy, false);
  assert.equal(loadConfig({}).trustProxy, false);
  const extra = await startExtraApp({ ...env.config, trustProxy: loadConfig({ TRUST_PROXY: '1' }).trustProxy, apiRateLimit: 2 });
  try {
    const hit = (ip, url = '/api/rates') => fetch(extra.baseUrl + url, { headers: { 'X-Forwarded-For': ip } }).then((r) => r.status);
    assert.deepEqual(await Promise.all(['198.51.100.1', '198.51.100.2', '198.51.100.3', '198.51.100.4'].map((ip) => hit(ip))), [200, 200, 200, 200]);
    assert.deepEqual([await hit('198.51.100.9'), await hit('198.51.100.9'), await hit('198.51.100.9')], [200, 200, 429]);
    for (let i = 0; i < 4; i += 1) assert.equal(await hit('198.51.100.9', '/api/health'), 200);
    assert.equal(await hit('198.51.100.9', '/api/photos?path=x&exp=1&sig=y'), 403, 'photos route is not starved by the limiter');
  } finally {
    await extra.close();
  }
});

// ---------------- T4: admin bootstrap ----------------

test('T4 create-admin creates, is idempotent, promotes, never prints the password; admin can log in', async () => {
  const saved = { MONGODB_URI: process.env.MONGODB_URI, AUTH_SECRET: process.env.AUTH_SECRET };
  process.env.MONGODB_URI = env.config.mongoUri;
  process.env.AUTH_SECRET = env.config.authSecret;
  const password = 'Audit-Admin-Pass-1234';
  const printed = [];
  const { log, error } = console;
  console.log = (...a) => printed.push(a.join(' '));
  console.error = (...a) => printed.push(a.join(' '));
  const household = await signedInClient(env, 'household');
  try {
    await createOrPromoteAdmin({ email: 'root@audit.test', password, name: 'Root' });
    await createOrPromoteAdmin({ email: 'root@audit.test', password, name: 'Root' });
    await createOrPromoteAdmin({ email: household.email, password, name: 'Promoted' });
    await assert.rejects(createOrPromoteAdmin({ email: 'weak@audit.test', password: 'short-pass1' }), /at least 12/);
  } finally {
    console.log = log;
    console.error = error;
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  assert.ok(printed.every((line) => !line.includes(password)));
  assert.equal(await raw.collection('users').countDocuments({ email: 'root@audit.test' }), 1);
  const c = env.client();
  assert.equal((await c.post('/api/auth/login', { email: 'root@audit.test', password })).status, 200);
  assert.equal((await c.get('/api/admin/stats')).status, 200);
  const promoted = await raw.collection('users').findOne({ email: household.email });
  assert.deepEqual([promoted.role, promoted.verification_status], ['admin', 'approved']);
  assert.match(promoted.full_name, /^Test household/, 'existing name kept on promote');
  assert.equal((await env.client().post('/api/auth/register', { email: 'x-admin@audit.test', password: 'Password123!', full_name: 'X Admin', role: 'admin' })).status, 400);
});

// ---------------- T5: collector API ----------------

test('T5 browse hides exact location and contact details; filters are bounded', async () => {
  const seller = await signedInClient(env, 'household');
  const collector = await signedInClient(env, 'collector');
  const id = (await seller.post('/api/listings', sampleListing())).body.data.id;
  const res = await collector.get('/api/collector/listings?limit=100');
  assert.equal(res.status, 200);
  const row = res.body.data.items.find((x) => x.id === id);
  assert.ok(row);
  const text = JSON.stringify(res.body);
  for (const secret of ['House 12', 'Near the park', 'Green gate', seller.email, '0300 1234567', '"location"', '"gate_note"', '"landmark"', '"address"', '"phone"', '"email"']) {
    assert.ok(!text.includes(secret), `browse leaks ${secret}`);
  }
  for (const q of ['radius_km=101', 'limit=101', 'limit=0', 'material=gold', 'lat=91', 'cursor=yesterday']) {
    assert.equal((await collector.get(`/api/collector/listings?${q}`)).status, 400, q);
  }
});

test('T5 browse pagination returns the next page without repeats', async () => {
  const seller = await signedInClient(env, 'household');
  const collector = await signedInClient(env, 'collector');
  const ids = [];
  for (let i = 0; i < 3; i += 1) {
    ids.push((await seller.post('/api/listings', sampleListing({ lat: -33.9 + i * 0.001, lng: 18.4 }))).body.data.id);
    await new Promise((r) => setTimeout(r, 15));
  }
  const near = 'lat=-33.9&lng=18.4&radius_km=5';
  const page1 = await collector.get(`/api/collector/listings?${near}&limit=2`);
  assert.equal(page1.body.data.items.length, 2);
  assert.ok(page1.body.data.next_cursor);
  const page2 = await collector.get(`/api/collector/listings?${near}&limit=2&cursor=${encodeURIComponent(page1.body.data.next_cursor)}`);
  const seen = [...page1.body.data.items, ...page2.body.data.items].map((x) => x.id);
  assert.equal(new Set(seen).size, seen.length, 'no listing repeats across pages');
  assert.deepEqual([...seen].sort(), [...ids].sort());
});

test('T5 role gates: seller 403, pending/rejected collector 403, closed listing 400', async () => {
  const seller = await signedInClient(env, 'household');
  const pending = await signedInClient(env, 'collector', { approve: false });
  const rejected = await signedInClient(env, 'collector', { approve: false });
  await repos().users.updateById(rejected.id, { verification_status: 'rejected' });
  const collector = await signedInClient(env, 'collector');
  const id = (await seller.post('/api/listings', sampleListing())).body.data.id;
  const items = [{ material: 'iron', rate_per_kg: 100 }, { material: 'paper', rate_per_kg: 30 }];
  for (const url of ['/api/collector/listings', '/api/collector/bids', '/api/collector/jobs']) {
    assert.equal((await seller.get(url)).status, 403, `seller ${url}`);
    assert.equal((await pending.get(url)).status, 403, `pending ${url}`);
    assert.equal((await rejected.get(url)).status, 403, `rejected ${url}`);
  }
  assert.equal((await pending.post(`/api/listings/${id}/bids`, { items })).status, 403);
  assert.equal((await rejected.post(`/api/listings/${id}/bids`, { items })).status, 403);
  assert.equal((await seller.post(`/api/listings/${id}/bids`, { items })).status, 403);
  await seller.post(`/api/listings/${id}/cancel`);
  const closed = await collector.post(`/api/listings/${id}/bids`, { items });
  assert.equal(closed.status, 400);
  assert.match(closed.body.error, /closed/);
});

test('T5 a withdrawn bid cannot be accepted, and bidding again makes it pending', async () => {
  const seller = await signedInClient(env, 'household');
  const collector = await signedInClient(env, 'collector');
  const id = (await seller.post('/api/listings', sampleListing())).body.data.id;
  const bidId = await bidAs(env, collector, id, { iron: 100, paper: 30 });
  assert.equal((await collector.del(`/api/listings/${id}/bids`)).status, 200);
  const accept = await seller.post(`/api/listings/${id}/accept-bid`, { bid_id: bidId });
  assert.equal(accept.status, 400, 'withdrawn bid must not be accepted');
  assert.equal((await repos().listings.findById(id)).status, 'open');
  const again = await bidAs(env, collector, id, { iron: 105, paper: 30 });
  assert.equal(again, bidId, 'second bid updates the first');
  assert.equal((await repos().bids.findById(bidId)).status, 'pending');
  assert.equal((await seller.post(`/api/listings/${id}/accept-bid`, { bid_id: bidId })).status, 200);
});

// ---------------- T6: transactions and wallets ----------------

test('T6 failure between collector debit and seller credit leaves no transaction, no ledger rows, listing weighed', async () => {
  const { seller, collector, listingId } = await dealViaApi(env);
  const r = repos();
  const original = r.walletLedger.create;
  r.walletLedger.create = async (doc, opts) => {
    if (doc.kind === 'sale') throw new Error('injected failure');
    return original(doc, opts);
  };
  let res;
  try {
    res = await seller.post(`/api/transactions/${listingId}/approve`);
  } finally {
    r.walletLedger.create = original;
  }
  assert.equal(res.status, 500);
  assert.equal(await raw.collection('transactions').countDocuments({ listing_id: listingId }), 0);
  assert.equal(await raw.collection('walletledgers').countDocuments({ user_id: { $in: [seller.id, collector.id] }, kind: { $in: ['sale', 'payout'] } }), 0);
  assert.equal((await r.listings.findById(listingId)).status, 'weighed');
  assert.equal((await raw.collection('wallets').findOne({ user_id: collector.id })).balance, 5000);
  assert.equal((await seller.post(`/api/transactions/${listingId}/approve`)).status, 200);
});

test('Regression: approval card names the collector on a first sale (no transactions yet)', async () => {
  const { seller, collector, listingId } = await dealViaApi(env);
  const res = await seller.get('/api/transactions');
  assert.equal(res.status, 200);
  const card = res.body.data.awaiting_approval.find((a) => a.listing_id === listingId);
  assert.ok(card, 'weighed listing is awaiting approval');
  const name = (await repos().users.findById(collector.id)).full_name;
  assert.equal(card.collector_name, name);
});

test('T6 twenty parallel withdrawals across two app instances never overdraw', async () => {
  const seller = await signedInClient(env, 'household');
  const admin = await signedInClient(env, 'admin');
  assert.equal((await admin.post(`/api/admin/users/${seller.id}/topup`, { amount: 1000 })).status, 200);
  const other = second.as(seller);
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? other : seller).post('/api/wallet/withdraw', { amount: 100 })));
  assert.equal(results.filter((x) => x.status === 200).length, 10);
  assert.ok(results.every((x) => x.status === 200 || x.status === 400));
  assert.equal(await repos().walletLedger.sumByUser(seller.id), 0);
  assert.equal((await raw.collection('wallets').findOne({ user_id: seller.id })).balance, 0);
});

test('T6 repo wallet decrement is guarded even without a session', async () => {
  const userId = `wallet-guard-${Date.now()}`;
  await repos().wallets.ensure(userId, 100);
  const out = await Promise.all(Array.from({ length: 20 }, () => repos().wallets.decrement(userId, 10)));
  assert.equal(out.filter(Boolean).length, 10);
  assert.equal((await repos().wallets.get(userId)).balance, 0);
});

test('T6 parallel approvals across two instances create exactly one transaction', async () => {
  const { seller, listingId } = await dealViaApi(env);
  const other = second.as(seller);
  const results = await Promise.all([seller, other, seller, other].map((c) => c.post(`/api/transactions/${listingId}/approve`)));
  const ok = results.filter((x) => x.status === 200);
  assert.ok(ok.length >= 1);
  assert.equal(new Set(ok.map((x) => x.body.data.transaction_id)).size, 1);
  assert.ok(results.every((x) => x.status < 500), JSON.stringify(results.map((x) => x.status)));
  assert.equal(await raw.collection('transactions').countDocuments({ listing_id: listingId }), 1);
  const tx = await raw.collection('transactions').findOne({ listing_id: listingId });
  assert.equal(await raw.collection('walletledgers').countDocuments({ transaction_id: tx.id }), 2);
});

test('T6 booting does not rewrite wallets; reconcile reports drift and repairs only with fix', async () => {
  const user = await signedInClient(env, 'household');
  const admin = await signedInClient(env, 'admin');
  await admin.post(`/api/admin/users/${user.id}/topup`, { amount: 100 });
  await raw.collection('wallets').updateOne({ user_id: user.id }, { $set: { balance: 999 } });
  const booted = await startExtraApp(env.config);
  await booted.close();
  assert.equal((await raw.collection('wallets').findOne({ user_id: user.id })).balance, 999, 'boot must not silently overwrite');
  const report = await repos().wallets.reconcile();
  const mine = report.find((m) => m.user_id === user.id);
  assert.deepEqual(mine && [mine.ledger_balance, mine.wallet_balance], [100, 999]);
  assert.equal((await raw.collection('wallets').findOne({ user_id: user.id })).balance, 999, 'report mode does not modify');
  await repos().wallets.reconcile({ fix: true });
  assert.equal((await raw.collection('wallets').findOne({ user_id: user.id })).balance, 100);
  assert.equal((await repos().wallets.reconcile()).find((m) => m.user_id === user.id), undefined);
});

test('T6 npm run wallet:reconcile reports zero drift on a healthy DB and detects injected drift', async () => {
  const uri = env.config.mongoUri.replace('/kabadiwala_test', '/kabadiwala_script');
  const app = createApp({ ...env.config, mongoUri: uri });
  await app.locals.store.ready();
  const { user } = await app.locals.store.auth.signUp('script@audit.test', 'Password123!', { full_name: 'Script', role: 'household' });
  const adminSession = await app.locals.store.auth.signUp('script-admin@audit.test', 'Password123!', { full_name: 'Admin', role: 'household' });
  await app.locals.store.repos.users.updateById(adminSession.user.id, { role: 'admin', verification_status: 'approved' });
  await app.locals.store.marketplace.adminTopup(adminSession.user.id, user.id, 250);
  await app.locals.store.close();
  const run = (...args) => spawnSync(process.execPath, [path.join(WEB, '..', 'database', 'scripts', 'wallet-reconcile.js'), ...args], {
    cwd: WEB, encoding: 'utf8', env: { ...process.env, MONGODB_URI: uri, AUTH_SECRET: env.config.authSecret },
  });
  const healthy = run();
  assert.equal(healthy.status, 0, healthy.stdout + healthy.stderr);
  assert.match(healthy.stdout, /All wallets match/);
  const conn = await mongoose.createConnection(uri).asPromise();
  try {
    await conn.collection('wallets').updateOne({ user_id: user.id }, { $set: { balance: 1 } });
    const drift = run();
    assert.equal(drift.status, 2, drift.stdout + drift.stderr);
    assert.match(drift.stdout, /1 wallet mismatch/);
    assert.equal((await conn.collection('wallets').findOne({ user_id: user.id })).balance, 1);
    const fixed = run('--fix');
    assert.equal(fixed.status, 0, fixed.stdout + fixed.stderr);
    assert.equal((await conn.collection('wallets').findOne({ user_id: user.id })).balance, 250);
    assert.match(run().stdout, /All wallets match/);
  } finally {
    await conn.close();
  }
});

test('T6 money: no float drift (0.3 = 0.1 + 0.2) and amounts that round to zero are rejected', async () => {
  const seller = await signedInClient(env, 'household');
  const admin = await signedInClient(env, 'admin');
  assert.equal((await admin.post(`/api/admin/users/${seller.id}/topup`, { amount: 1.3 })).status, 200);
  const a = await seller.post('/api/wallet/withdraw', { amount: 1.1 });
  assert.equal(a.status, 200);
  assert.equal(a.body.data.balance, 0.2);
  const b = await seller.post('/api/wallet/withdraw', { amount: 0.2 });
  assert.equal(b.status, 400, 'below the 1 rupee minimum the form enforces');
  assert.equal((await admin.post(`/api/admin/users/${seller.id}/topup`, { amount: 1.1 })).status, 200);
  const c = await seller.post('/api/wallet/withdraw', { amount: 1.3 });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(c.body.data.balance, 0);
  assert.equal((await raw.collection('wallets').findOne({ user_id: seller.id })).balance, 0);
  for (const [client, url, body] of [
    [seller, '/api/wallet/withdraw', { amount: 0.001 }],
    [admin, `/api/admin/users/${seller.id}/topup`, { amount: 0.004 }],
    [admin, '/api/admin/rates', { material: 'iron', rate_per_kg: 0.004 }],
  ]) {
    assert.equal((await client.post(url, body)).status, 400, `${url} ${JSON.stringify(body)}`);
  }
  const s2 = await signedInClient(env, 'household');
  const col = await signedInClient(env, 'collector');
  const id = (await s2.post('/api/listings', sampleListing())).body.data.id;
  const tiny = await col.post(`/api/listings/${id}/bids`, { items: [{ material: 'iron', rate_per_kg: 0.001 }, { material: 'paper', rate_per_kg: 30 }] });
  assert.equal(tiny.status, 400);
});

// ---------------- T7: state machine ----------------

test('T7 accept then expire leaves the listing accepted; a race yields exactly one transition', async () => {
  const seller = await signedInClient(env, 'household');
  const collector = await signedInClient(env, 'collector');
  const id1 = (await seller.post('/api/listings', sampleListing())).body.data.id;
  const bid1 = await bidAs(env, collector, id1, { iron: 100, paper: 30 });
  await repos().listings.updateById(id1, { bidding_closes_at: new Date(Date.now() - 1000) });
  assert.equal((await seller.post(`/api/listings/${id1}/accept-bid`, { bid_id: bid1 })).status, 200);
  await market().expireOpenListings();
  assert.equal((await repos().listings.findById(id1)).status, 'accepted');

  const id2 = (await seller.post('/api/listings', sampleListing())).body.data.id;
  const bid2 = await bidAs(env, collector, id2, { iron: 100, paper: 30 });
  await repos().listings.updateById(id2, { bidding_closes_at: new Date(Date.now() - 1000) });
  await Promise.allSettled([seller.post(`/api/listings/${id2}/accept-bid`, { bid_id: bid2 }), market().expireOpenListings()]);
  const l = await repos().listings.findById(id2);
  assert.ok(['accepted', 'expired'].includes(l.status));
  const transitions = l.events.filter((e) => ['accepted', 'expired'].includes(e.status));
  assert.equal(transitions.length, 1, JSON.stringify(l.events));
  assert.equal((await repos().bids.findById(bid2)).status, l.status === 'accepted' ? 'accepted' : 'rejected');
});

test('T7 two simultaneous accepts of different bids accept exactly one', async () => {
  const seller = await signedInClient(env, 'household');
  const a = await signedInClient(env, 'collector');
  const b = await signedInClient(env, 'collector');
  const id = (await seller.post('/api/listings', sampleListing())).body.data.id;
  const bidA = await bidAs(env, a, id, { iron: 100, paper: 30 });
  const bidB = await bidAs(env, b, id, { iron: 101, paper: 30 });
  const res = await Promise.all([
    seller.post(`/api/listings/${id}/accept-bid`, { bid_id: bidA }),
    second.as(seller).post(`/api/listings/${id}/accept-bid`, { bid_id: bidB }),
  ]);
  assert.deepEqual(res.map((r) => r.status).sort(), [200, 400]);
  const bids = await repos().bids.findByListing(id);
  assert.equal(bids.filter((x) => x.status === 'accepted').length, 1);
  const l = await repos().listings.findById(id);
  assert.equal(l.accepted_bid_id, bids.find((x) => x.status === 'accepted').id);
  assert.equal(l.events.filter((e) => e.status === 'accepted').length, 1);
});

// ---------------- T8: disputes ----------------

test('T8 dispute payout with low balance leaves state unchanged; retry after top-up succeeds; resolving twice is 409', async () => {
  const { seller, collector, listingId } = await dealViaApi(env, { topup: 0 });
  const admin = await signedInClient(env, 'admin');
  const raised = await seller.post('/api/disputes', { listing_id: listingId, reason: 'The measured weight is incorrect' });
  assert.equal(raised.status, 201);
  assert.equal((await seller.post(`/api/transactions/${listingId}/approve`)).status, 400);
  const low = await admin.post(`/api/admin/disputes/${raised.body.data.id}/resolve`, { outcome: 'payout' });
  assert.equal(low.status, 400);
  assert.match(low.body.error, /balance is too low/);
  assert.equal((await repos().listings.findById(listingId)).status, 'disputed');
  assert.equal((await repos().disputes.findById(raised.body.data.id)).status, 'open');
  await admin.post(`/api/admin/users/${collector.id}/topup`, { amount: 5000 });
  assert.equal((await admin.post(`/api/admin/disputes/${raised.body.data.id}/resolve`, { outcome: 'payout' })).status, 200);
  assert.equal((await repos().listings.findById(listingId)).status, 'completed');
  assert.equal((await admin.post(`/api/admin/disputes/${raised.body.data.id}/resolve`, { outcome: 'cancel' })).status, 409);
});

test('T8 resolveDispute is atomic: a failure after payout rolls the payout back', async () => {
  const { seller, collector, listingId } = await dealViaApi(env);
  const admin = await signedInClient(env, 'admin');
  const disputeId = (await collector.post('/api/disputes', { listing_id: listingId, reason: 'Seller says the weight is wrong' })).body.data.id;
  const d = repos().disputes;
  const key = d.resolveIfOpen ? 'resolveIfOpen' : 'updateById';
  const original = d[key];
  d[key] = async () => { throw new Error('injected failure'); };
  let res;
  try {
    res = await admin.post(`/api/admin/disputes/${disputeId}/resolve`, { outcome: 'payout' });
  } finally {
    d[key] = original;
  }
  assert.equal(res.status, 500);
  assert.equal(await raw.collection('transactions').countDocuments({ listing_id: listingId }), 0);
  assert.equal((await repos().listings.findById(listingId)).status, 'disputed');
  assert.equal((await repos().disputes.findById(disputeId)).status, 'open');
  assert.equal(await repos().walletLedger.sumByUser(seller.id), 0);
  assert.equal(await repos().walletLedger.sumByUser(collector.id), 5000);
});

test('T8 cancelling an accepted listing rejects the accepted bid', async () => {
  const { seller, collector, listingId, bidId } = await dealViaApi(env, { until: 'accepted', topup: 0 });
  assert.equal((await seller.post(`/api/listings/${listingId}/cancel`)).status, 200);
  assert.equal((await repos().bids.findById(bidId)).status, 'rejected');
  const jobs = await collector.get('/api/collector/jobs');
  assert.ok(!jobs.body.data.jobs.some((j) => j.id === listingId));
});

// ---------------- T11: cron ----------------

test('T11 cron endpoint accepts GET (Vercel) and POST only with the right secret', async () => {
  const call = (method, auth) => fetch(`${env.baseUrl}/api/internal/jobs/run`, { method, headers: auth ? { Authorization: auth } : {} }).then((r) => r.status);
  assert.equal(await call('POST'), 401);
  assert.equal(await call('POST', 'Bearer wrong'), 401);
  assert.equal(await call('POST', 'Bearer test-cron-secret-but-longer'), 401);
  assert.equal(await call('GET', 'Bearer wrong-secret-xxxx'), 401);
  assert.equal(await call('POST', `Bearer ${env.config.cronSecret}`), 200);
  assert.equal(await call('GET', `Bearer ${env.config.cronSecret}`), 200);
});

// ---------------- T12: hardening ----------------

test('T12 seller listing page with 50 rows uses a bounded number of queries', async () => {
  const seller = await signedInClient(env, 'household');
  const collector = await signedInClient(env, 'collector');
  const ids = [];
  for (let i = 0; i < 50; i += 1) ids.push(await market().createListing(seller.id, sampleListing()));
  await bidAs(env, collector, ids[0], { iron: 100, paper: 30 });
  let count = 0;
  mongoose.set('debug', () => { count += 1; });
  let res;
  try {
    res = await seller.get('/api/listings');
  } finally {
    mongoose.set('debug', false);
  }
  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 50);
  assert.equal(res.body.data.find((l) => l.id === ids[0]).bid_count, 1);
  assert.ok(count <= 8, `GET /api/listings with 50 rows ran ${count} queries`);
});

test('T12 parallel photo uploads never exceed 8 photos or leave orphan files', async () => {
  const seller = await signedInClient(env, 'household');
  const id = (await seller.post('/api/listings', sampleListing())).body.data.id;
  const form = () => {
    const f = new FormData();
    for (let i = 0; i < 5; i += 1) { f.append('photos', new Blob([TINY_PNG], { type: 'image/png' }), `p${i}.png`); f.append('angles', 'top'); }
    return f;
  };
  const res = await Promise.all([seller.upload(`/api/listings/${id}/photos`, form()), seller.upload(`/api/listings/${id}/photos`, form())]);
  assert.ok(res.every((r) => r.status < 500), JSON.stringify(res.map((r) => r.status)));
  const listing = await repos().listings.findById(id);
  assert.ok(listing.photos.length <= 8, `listing has ${listing.photos.length} photos`);
  const stored = await raw.collection('photos').countDocuments({ path: { $regex: `^${seller.id}/${id}/` } });
  assert.equal(stored, listing.photos.length, 'stored files match listing photos (no orphans)');
});

test('T12 required indexes exist', async () => {
  const names = async (c) => (await raw.collection(c).indexes()).map((i) => `${i.name}${i.unique ? ' unique' : ''}${i.expireAfterSeconds !== undefined ? ' ttl' : ''}${i.partialFilterExpression ? ' partial' : ''}`);
  const expect = {
    users: ['id_1 unique', 'email_1 unique'],
    refreshtokens: ['token_1 unique', 'family_id_1', 'expires_at_1 ttl'],
    listings: ['id_1 unique', 'seller_id_1', 'status_1', 'status_1_bidding_closes_at_1', 'seller_id_1_created_at_-1'],
    bids: ['id_1 unique', 'listing_id_1_collector_id_1 unique', 'collector_id_1_created_at_-1'],
    transactions: ['id_1 unique', 'listing_id_1 unique', 'seller_id_1', 'collector_id_1'],
    walletledgers: ['id_1 unique', 'user_id_1_id_-1'],
    wallets: ['user_id_1 unique'],
    disputes: ['id_1 unique', 'listing_id_1 unique partial'],
    ratings: ['listing_id_1 unique', 'collector_id_1'],
    messages: ['id_1 unique', 'listing_id_1_id_1'],
  };
  for (const [coll, wanted] of Object.entries(expect)) {
    const have = await names(coll);
    for (const w of wanted) assert.ok(have.includes(w), `${coll} missing ${w}; has ${have.join(', ')}`);
  }
});

// ---------------- Part B: validation ----------------

test('B oversized and malformed bodies get 4xx with a safe message, never 500', async () => {
  const big = await fetch(`${env.baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a@b.c', password: 'x'.repeat(300 * 1024) }),
  });
  assert.equal(big.status, 413);
  const bad = await fetch(`${env.baseUrl}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email": "a@b.c", "password": secret-123' });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'Request body is not valid JSON');
});

test('B wrong-type values on every write route give 4xx, never 500', async () => {
  const { seller, collector, listingId } = await dealViaApi(env, { until: 'accepted' });
  const admin = await signedInClient(env, 'admin');
  const biz = await signedInClient(env, 'business');
  const open = (await seller.post('/api/listings', sampleListing())).body.data.id;
  const WEIRD = [null, [], {}, '', '   ', 'x'.repeat(5000), '😀', -0, 1e308, '1e309', true, [1, 2], { $gt: '' }];
  const routes = [
    [env.client(), '/api/auth/register', { email: 'w@x.io', password: 'Password123!', full_name: 'Weird Type', role: 'household', phone: '0300 1234567', business_type: 'x' }],
    [env.client(), '/api/auth/login', { email: 'w@x.io', password: 'Password123!' }],
    [seller, '/api/listings', sampleListing()],
    [seller, `/api/listings/${listingId}/status`, { status: 'cancelled', note: 'n' }],
    [collector, `/api/listings/${open}/bids`, { items: [{ material: 'iron', rate_per_kg: 1 }, { material: 'paper', rate_per_kg: 1 }], note: 'n' }],
    [collector, `/api/listings/${listingId}/weights`, { weights: [{ material: 'iron', weight_kg: 1 }, { material: 'paper', weight_kg: 1 }] }],
    [seller, `/api/listings/${open}/accept-bid`, { bid_id: '00000000-0000-4000-8000-000000000000' }],
    [seller, '/api/wallet/withdraw', { amount: 1 }],
    [seller, `/api/transactions/${listingId}/rate`, { rating: 3, comment: 'c' }],
    [seller, '/api/disputes', { listing_id: listingId, reason: 'long enough reason' }],
    [seller, `/api/listings/${listingId}/messages`, { body: 'hello' }],
    [admin, '/api/admin/rates', { material: 'iron', rate_per_kg: 1 }],
    [admin, `/api/admin/users/${seller.id}/verify`, { status: 'approved' }],
    [admin, `/api/admin/users/${seller.id}/topup`, { amount: 1 }],
    [admin, '/api/admin/disputes/00000000-0000-4000-8000-000000000000/resolve', { outcome: 'payout', note: 'n' }],
    [biz, '/api/schedules', { weekday: 1, template: sampleListing() }],
  ];
  const failures = [];
  for (const [client, url, base] of routes) {
    for (const field of Object.keys(base)) {
      for (const value of WEIRD) {
        const res = await client.post(url, { ...base, [field]: value });
        if (res.status >= 500) failures.push(`${url} ${field}=${JSON.stringify(value)} -> ${res.status}`);
      }
    }
  }
  assert.deepEqual(failures, []);
  // Nested fields too (-0 is a legitimate 0 kg minimum, so it is skipped there).
  for (const value of WEIRD) {
    const r1 = value === 0
      ? { status: 400 }
      : await seller.post('/api/listings', sampleListing({ items: [{ material: 'iron', est_min_kg: value, est_max_kg: 2 }] }));
    const r2 = await collector.post(`/api/listings/${open}/bids`, { items: [{ material: value, rate_per_kg: 1 }] });
    is4xx(r1, `items.est_min_kg=${JSON.stringify(value)}`);
    is4xx(r2, `bid items.material=${JSON.stringify(value)}`);
  }
});

test('B conflicts return 409: duplicate email, duplicate rating, duplicate dispute', async () => {
  const body = { email: `dup${Date.now()}@audit.test`, password: 'Password123!', full_name: 'Dup User', role: 'household' };
  assert.equal((await env.client().post('/api/auth/register', body)).status, 201);
  assert.equal((await env.client().post('/api/auth/register', body)).status, 409);
  const { seller, listingId } = await dealViaApi(env);
  assert.equal((await seller.post('/api/disputes', { listing_id: listingId, reason: 'first dispute reason here' })).status, 201);
  assert.equal((await seller.post('/api/disputes', { listing_id: listingId, reason: 'second dispute reason here' })).status, 409);
  const deal = await dealViaApi(env);
  await deal.seller.post(`/api/transactions/${deal.listingId}/approve`);
  assert.equal((await deal.seller.post(`/api/transactions/${deal.listingId}/rate`, { rating: 4 })).status, 200);
  assert.equal((await deal.seller.post(`/api/transactions/${deal.listingId}/rate`, { rating: 5 })).status, 409);
});

test('B server matches client rules: password length message, minimum amounts, max weight, photo angle', async () => {
  const long = await env.client().post('/api/auth/register', { email: 'longpw@audit.test', password: 'x'.repeat(73), full_name: 'Long Pw', role: 'household' });
  assert.equal(long.status, 400);
  assert.match(long.body.error, /72/);
  const seller = await signedInClient(env, 'household');
  const admin = await signedInClient(env, 'admin');
  assert.equal((await admin.post(`/api/admin/users/${seller.id}/topup`, { amount: 0.5 })).status, 400);
  assert.equal((await seller.post('/api/wallet/withdraw', { amount: 0.5 })).status, 400);
  assert.equal((await seller.post('/api/listings', sampleListing({ items: [{ material: 'iron', est_min_kg: 0, est_max_kg: 0.2 }] }))).status, 400);
  const id = (await seller.post('/api/listings', sampleListing())).body.data.id;
  const f = new FormData();
  f.append('photos', new Blob([TINY_PNG], { type: 'image/png' }), 'a.png');
  f.append('angles', 'sideways');
  assert.equal((await seller.upload(`/api/listings/${id}/photos`, f)).status, 400);
  const login = await env.client().post('/api/auth/login', { email: 'a@b.c', password: 'x'.repeat(2000) });
  assert.equal(login.status, 400);
});

test('B mass assignment: clients cannot set protected fields', async () => {
  const c = env.client();
  const reg = await c.post('/api/auth/register', {
    email: `mass${Date.now()}@audit.test`, password: 'Password123!', full_name: 'Mass Assign', role: 'collector',
    verification_status: 'approved', id: '00000000-0000-4000-8000-000000000001', created_at: '2000-01-01', min_pickup_kg: 99,
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.body.data.verification_status, 'pending');
  assert.notEqual(reg.body.data.id, '00000000-0000-4000-8000-000000000001');
  assert.equal(reg.body.data.min_pickup_kg, 0);
  const seller = await signedInClient(env, 'household');
  const other = await signedInClient(env, 'household');
  const created = await seller.post('/api/listings', sampleListing({
    status: 'completed', seller_id: other.id, total_amount: 9999, accepted_bid_id: 'x', created_at: '2000-01-01', id: 'mine',
  }));
  const l = await repos().listings.findById(created.body.data.id);
  assert.deepEqual([l.status, l.seller_id, l.total_amount, l.accepted_bid_id], ['open', seller.id, null, null]);
  assert.ok(new Date(l.created_at).getFullYear() > 2000);
});

test('Regression: a seller cannot read another seller listing, bids or chat', async () => {
  const { listingId } = await dealViaApi(env, { until: 'accepted', topup: 0 });
  const stranger = await signedInClient(env, 'household');
  assert.equal((await stranger.get(`/api/listings/${listingId}`)).status, 404);
  assert.equal((await stranger.get(`/api/listings/${listingId}/bids`)).status, 404);
  assert.equal((await stranger.get(`/api/listings/${listingId}/messages`)).status, 403);
  assert.ok((await stranger.post(`/api/listings/${listingId}/messages`, { body: 'hi' })).status >= 400);
});
