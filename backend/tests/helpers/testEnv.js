import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createApp } from '../../server.js';

async function startTestEnv({ authRateLimit = 1000, apiRateLimit = 3000, ...overrides } = {}) {
  const replset = await MongoMemoryReplSet.create({
    replSet: { name: 'rs0', count: 1, storageEngine: 'wiredTiger' },
  });
  const mongoUri = replset.getUri('kabadiwala_test');
  const config = {
    port: 0,
    mongoUri,
    authSecret: 'test-auth-secret-32-characters-long-minimum',
    cookieSecure: false,
    authRateLimit,
    apiRateLimit,
    runJobs: false,
    trustProxy: false,
    corsOrigins: [],
    cronSecret: 'test-cron-secret',
    ...overrides,
  };
  const app = createApp(config);
  await app.locals.store.ready();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function close() {
    await new Promise((r) => { server.close(r); server.closeAllConnections?.(); });
    await app.locals.store.close();
    await replset.stop();
  }
  const fake = {
    helpers: {
      expireToken(token) {
        app.locals.store.auth.expireToken(token);
      },
      async hasFile(path) {
        return Boolean(await app.locals.store.repos.photos.findByPath(path));
      },
    },
  };
  return { replset, fake, app, config, baseUrl, close, client: () => createClient(baseUrl) };
}

function createClient(baseUrl) {
  const jar = new Map();
  function storeCookies(res) {
    const raw = res.headers.getSetCookie();
    for (const line of raw) {
      const [pair] = line.split(';');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = /max-age=0/i.test(line) || /expires=Thu, 01 Jan 1970/i.test(line);
      if (expired || value === '') jar.delete(name);
      else jar.set(name, value);
    }
    return raw;
  }
  async function request(method, url, data, { form } = {}) {
    const headers = {};
    if (jar.size) headers.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    let body;
    if (form) body = form;
    else if (data !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(data); }
    const res = await fetch(baseUrl + url, { method, headers, body, redirect: 'manual' });
    const setCookies = storeCookies(res);
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json, setCookies, headers: res.headers };
  }
  return {
    jar,
    get: (url) => request('GET', url),
    post: (url, data) => request('POST', url, data),
    del: (url) => request('DELETE', url),
    upload: (url, form) => request('POST', url, undefined, { form }),
  };
}

let emailCounter = 0;
async function signedInClient(env, role = 'household', { approve = true, extra = {} } = {}) {
  emailCounter += 1;
  const c = env.client();
  const email = `${role}${emailCounter}_${Date.now()}@test.local`;
  const res = await c.post('/api/auth/register', {
    email,
    password: 'Password123!',
    full_name: `Test ${role} ${emailCounter}`,
    phone: '0300 1234567',
    role: role === 'admin' ? 'household' : role,
    business_name: role === 'business' ? 'Test Factory' : undefined,
    ...extra,
  });
  if (res.status !== 201) throw new Error(`register failed: ${JSON.stringify(res.body)}`);
  const id = res.body.data.id;
  if (role === 'admin') {
    await env.app.locals.store.repos.users.updateById(id, { role: 'admin', verification_status: 'approved' });
  } else if (approve && role !== 'household') {
    await env.app.locals.store.repos.users.updateById(id, { verification_status: 'approved' });
  }
  c.id = id;
  c.email = email;
  return c;
}

const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWlC6+gAAAABJRU5ErkJggg==', 'base64');
const sampleListing = (extra = {}) => ({
  items: [
    { material: 'iron', est_min_kg: 10, est_max_kg: 20, label: 'old pipes' },
    { material: 'paper', est_min_kg: 5, est_max_kg: 8 },
  ],
  lat: 31.5204,
  lng: 74.3587,
  accuracy_m: 12,
  address: 'House 12, Street 4, Gulberg III',
  area: 'Gulberg',
  city: 'Lahore',
  landmark: 'Near the park',
  gate_note: 'Green gate',
  ...extra,
});

async function bidAs(env, collector, listingId, rates) {
  const items = Object.entries(rates).map(([material, rate_per_kg]) => ({ material, rate_per_kg }));
  const res = await collector.post(`/api/listings/${listingId}/bids`, { items });
  if (res.status !== 201) throw new Error(`bid failed: ${JSON.stringify(res.body)}`);
  return res.body.data.id;
}

async function dealViaApi(env, { until = 'weighed', topup = 5000 } = {}) {
  const seller = await signedInClient(env, 'household');
  const collector = await signedInClient(env, 'collector');
  const listingId = (await seller.post('/api/listings', sampleListing())).body.data.id;
  const bidId = await bidAs(env, collector, listingId, { iron: 100, paper: 30 });
  await seller.post(`/api/listings/${listingId}/accept-bid`, { bid_id: bidId });
  if (topup) await env.app.locals.store.marketplace.adminTopup((await signedInClient(env, 'admin')).id, collector.id, topup);
  if (until === 'weighed') {
    await collector.post(`/api/listings/${listingId}/status`, { status: 'on_the_way' });
    await collector.post(`/api/listings/${listingId}/status`, { status: 'arrived' });
    await collector.post(`/api/listings/${listingId}/weights`, { weights: [{ material: 'iron', weight_kg: 15 }, { material: 'paper', weight_kg: 6 }] });
  }
  return { seller, collector, listingId, bidId };
}

export { startTestEnv, createClient, signedInClient, TINY_PNG, sampleListing, bidAs, dealViaApi };
