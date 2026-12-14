// auth.test.js: register, login, cookies, /me, role guards, admin users, rate limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestEnv, signedInClient } from './helpers/testEnv.js';

let env;
test.before(async () => { env = await startTestEnv(); });
test.after(async () => { await env.close(); });

test('health check works', async () => {
  const res = await env.client().get('/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, data: { status: 'up' } });
});

test('register a household: 201, approved, httpOnly cookies set', async () => {
  const c = env.client();
  const res = await c.post('/api/auth/register', {
    email: 'amna@test.local', password: 'Password123!', full_name: 'Amna Khan', phone: '0300 1111111', role: 'household',
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.data.role, 'household');
  assert.equal(res.body.data.verification_status, 'approved');
  const session = res.setCookies.find((s) => s.startsWith('kb_session='));
  const refresh = res.setCookies.find((s) => s.startsWith('kb_refresh='));
  assert.ok(session && refresh);
  for (const cookie of [session, refresh]) {
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
    assert.match(cookie, /Path=\//);
  }
});

test('register a business: pending, business profile saved', async () => {
  const c = env.client();
  const res = await c.post('/api/auth/register', {
    email: 'factory@test.local', password: 'Password123!', full_name: 'Bilal Ahmed', role: 'business',
    business_name: 'Bilal Textiles', business_type: 'factory',
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.verification_status, 'pending');
  assert.equal(res.body.data.business_name, 'Bilal Textiles');
});

test('register a collector: pending; /me works for collectors', async () => {
  const c = env.client();
  const res = await c.post('/api/auth/register', {
    email: 'collector@test.local', password: 'Password123!', full_name: 'Rashid', role: 'collector',
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.verification_status, 'pending');
  const me = await c.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.data.role, 'collector');
});

test('register cannot create an admin', async () => {
  const res = await env.client().post('/api/auth/register', {
    email: 'sneaky@test.local', password: 'Password123!', full_name: 'Sneaky', role: 'admin',
  });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /household, business or collector/);
});

test('register validation errors return 400 with a message', async () => {
  const c = env.client();
  const bad = [
    [{ email: 'nope', password: 'Password123!', full_name: 'A Name', role: 'household' }, /valid email/],
    [{ email: 'x@test.local', password: 'short', full_name: 'A Name', role: 'household' }, /at least 8/],
    [{ email: 'y@test.local', password: 'Password123!', full_name: 'A', role: 'household' }, /full name/],
    [{ email: 'z@test.local', password: 'Password123!', full_name: 'A Name', role: 'business' }, /business name/],
  ];
  for (const [body, msg] of bad) {
    const res = await c.post('/api/auth/register', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.ok, false);
    assert.match(res.body.error, msg);
  }
});

test('registering the same email twice fails with 409 Conflict', async () => {
  const body = { email: 'twice@test.local', password: 'Password123!', full_name: 'Twice', role: 'household' };
  assert.equal((await env.client().post('/api/auth/register', body)).status, 201);
  const again = await env.client().post('/api/auth/register', body);
  assert.equal(again.status, 409);
  assert.match(again.body.error, /already registered/);
});

test('login, /me, logout', async () => {
  const c = env.client();
  const login = await c.post('/api/auth/login', { email: 'amna@test.local', password: 'Password123!' });
  assert.equal(login.status, 200);
  assert.equal(login.body.data.full_name, 'Amna Khan');
  const me = await c.get('/api/auth/me');
  assert.equal(me.body.data.email, 'amna@test.local');
  const out = await c.post('/api/auth/logout');
  assert.equal(out.status, 200);
  assert.equal(c.jar.size, 0);
  assert.equal((await c.get('/api/auth/me')).status, 401);
});

test('wrong password gives 401', async () => {
  const res = await env.client().post('/api/auth/login', { email: 'amna@test.local', password: 'WrongPass1!' });
  assert.equal(res.status, 401);
  assert.equal(res.body.error, 'Wrong email or password');
});

test('/me without cookies gives 401, or null with ?optional=1', async () => {
  const res = await env.client().get('/api/auth/me');
  assert.equal(res.status, 401);
  assert.equal(res.body.ok, false);
  const optional = await env.client().get('/api/auth/me?optional=1');
  assert.equal(optional.status, 200);
  assert.equal(optional.body.data, null);
});

test('an expired access token is refreshed silently', async () => {
  const c = await signedInClient(env, 'household');
  const oldToken = c.jar.get('kb_session');
  env.fake.helpers.expireToken(oldToken);
  const me = await c.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.notEqual(c.jar.get('kb_session'), oldToken);
});

test('role guards: non-admins get 403 on admin routes', async () => {
  const seller = await signedInClient(env, 'household');
  const collector = await signedInClient(env, 'collector');
  for (const c of [seller, collector]) {
    assert.equal((await c.get('/api/admin/users')).status, 403);
    assert.equal((await c.post('/api/admin/rates', { material: 'iron', rate_per_kg: 1 })).status, 403);
    assert.equal((await c.get('/api/admin/stats')).status, 403);
  }
  // Collectors use the mobile app: seller routes are closed to them.
  assert.equal((await collector.get('/api/listings')).status, 403);
  assert.equal((await env.client().get('/api/admin/users')).status, 401);
});

test('admin lists users by status and verifies a collector', async () => {
  const admin = await signedInClient(env, 'admin');
  const pending = await signedInClient(env, 'collector', { approve: false });
  const list = await admin.get('/api/admin/users?status=pending');
  assert.equal(list.status, 200);
  assert.ok(list.body.data.some((u) => u.id === pending.id));
  assert.ok(list.body.data.every((u) => u.verification_status === 'pending'));

  assert.equal((await admin.post(`/api/admin/users/${pending.id}/verify`, { status: 'maybe' })).status, 400);
  const ok = await admin.post(`/api/admin/users/${pending.id}/verify`, { status: 'approved' });
  assert.equal(ok.status, 200);
  const me = await pending.get('/api/auth/me');
  assert.equal(me.body.data.verification_status, 'approved');
});

test('admin tops up a wallet; bad amount is 400', async () => {
  const admin = await signedInClient(env, 'admin');
  const collector = await signedInClient(env, 'collector');
  assert.equal((await admin.post(`/api/admin/users/${collector.id}/topup`, { amount: -1 })).status, 400);
  assert.equal((await admin.post(`/api/admin/users/${collector.id}/topup`, { amount: 3000 })).status, 200);
  const wallet = await collector.get('/api/wallet');
  assert.equal(wallet.body.data.balance, 3000);
  const bad = await admin.post('/api/admin/users/not-a-uuid/topup', { amount: 10 });
  assert.equal(bad.status, 400);
});

test('unknown API route gives 404 JSON', async () => {
  const res = await env.client().get('/api/nothing-here');
  assert.equal(res.status, 404);
  assert.equal(res.body.ok, false);
});

test('rate limiting on /api/auth', async () => {
  const limited = await startTestEnv({ authRateLimit: 3 });
  try {
    const c = limited.client();
    const statuses = [];
    for (let i = 0; i < 5; i += 1) {
      statuses.push((await c.post('/api/auth/login', { email: 'x@test.local', password: 'nope' })).status);
    }
    assert.deepEqual(statuses, [401, 401, 401, 429, 429]);
    const last = await c.post('/api/auth/login', { email: 'x@test.local', password: 'nope' });
    assert.match(last.body.error, /Too many attempts/);
  } finally {
    await limited.close();
  }
});
