// activity.test.js: the MongoDB activity log. The middleware is tested with an
// in-memory fake log; the real Mongoose model runs against a real MongoDB when
// MONGODB_TEST_URI is set (otherwise those tests skip).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { activityMiddleware, createActivityLog } from '../src/lib/activityLog.js';
import { startTestEnv, signedInClient } from './helpers/testEnv.js';

function fakeLog() {
  const entries = [];
  return { enabled: true, entries, record: async (e) => { entries.push(e); } };
}

async function callApp(app, method, url) {
  const server = await new Promise((r) => { const s = http.createServer(app).listen(0, '127.0.0.1', () => r(s)); });
  try {
    return await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method });
  } finally {
    await new Promise((r) => server.close(r));
  }
}

function makeApp(log) {
  const app = express();
  app.use('/api', activityMiddleware(log));
  app.get('/api/things/:id', (req, res) => res.json({ ok: true }));
  app.post('/api/things/:id', (req, res) => res.status(201).json({ ok: true }));
  app.get('/api/broken', (req, res) => res.status(500).json({ ok: false }));
  return app;
}

const UUID = '3f2b8c1e-5a4d-4e8a-9a41-0c2f6d7b1e90';

test('plain successful reads are not logged', async () => {
  const log = fakeLog();
  await callApp(makeApp(log), 'GET', `/api/things/${UUID}`);
  assert.equal(log.entries.length, 0);
});

test('writes are logged with ids replaced and no body', async () => {
  const log = fakeLog();
  await callApp(makeApp(log), 'POST', `/api/things/${UUID}?secret=1`);
  assert.equal(log.entries.length, 1);
  const e = log.entries[0];
  assert.equal(e.action, 'POST /api/things/:id');
  assert.equal(e.path, `/api/things/${UUID}`);
  assert.equal(e.status, 201);
  assert.equal(e.role, 'guest');
  assert.equal(e.userId, null);
});

test('failed reads are logged too', async () => {
  const log = fakeLog();
  await callApp(makeApp(log), 'GET', '/api/broken');
  assert.equal(log.entries[0].status, 500);
});

test('a disabled log does nothing and createActivityLog without a URI is off', async () => {
  const off = createActivityLog({ mongoUri: '' });
  assert.equal(off.enabled, false);
  assert.deepEqual(await off.recent(), []);
  assert.equal(await off.summary(), null);
});

test('admin activity routes: Mongo-backed and admin only', async () => {
  const env = await startTestEnv();
  try {
    const guest = env.client();
    assert.equal((await guest.get('/api/admin/activity')).status, 401);
    const household = await signedInClient(env, 'household');
    assert.equal((await household.get('/api/admin/activity')).status, 403);
    const admin = await signedInClient(env, 'admin');
    const list = await admin.get('/api/admin/activity');
    assert.equal(list.status, 200);
    assert.equal(list.body.data.enabled, true);
    const summary = await admin.get('/api/admin/activity/summary');
    assert.equal(summary.body.data.enabled, true);
    assert.equal((await admin.get('/api/admin/activity?limit=0')).status, 400);
    assert.equal((await admin.get('/api/admin/activity/summary?days=500')).status, 400);
  } finally {
    await env.close();
  }
});

test('Mongo log stores, lists and summarises entries', async () => {
  const env = await startTestEnv();
  const log = env.app.locals.activityLog;
  try {
    await log.record({ userId: 'u1', role: 'household', action: 'POST /api/listings', path: '/api/listings', status: 201, durationMs: 10 });
    await log.record({ userId: 'u1', role: 'household', action: 'POST /api/listings', path: '/api/listings', status: 400, durationMs: 30 });
    await log.record({ userId: null, role: 'guest', action: 'GET /api/nope', path: '/api/nope', status: 404, durationMs: 2 });
    const recent = await log.recent({ limit: 2 });
    assert.equal(recent.length, 2);
    assert.equal(recent[0].action, 'GET /api/nope');
    const only = await log.recent({ action: 'POST /api/listings' });
    assert.equal(only.length, 2);
    const s = await log.summary({ days: 1 });
    assert.equal(s.total, 3);
    const posts = s.byAction.find((a) => a.action === 'POST /api/listings');
    assert.deepEqual([posts.count, posts.errors, posts.avgMs], [2, 1, 20]);
    assert.equal(s.byDay.length, 1);
  } finally {
    await env.close();
  }
});

test('end to end: a request through the app lands in Mongo and the admin can read it', async () => {
  const env = await startTestEnv();
  try {
    const admin = await signedInClient(env, 'admin');
    await env.client().post('/api/auth/login', { email: 'nobody@test.local', password: 'wrong-Password1' });
    await new Promise((r) => setTimeout(r, 300));
    const list = await admin.get('/api/admin/activity?limit=50');
    assert.equal(list.body.data.enabled, true);
    assert.ok(list.body.data.items.some((i) => i.action === 'POST /api/auth/login' && i.status >= 400));
    const summary = await admin.get('/api/admin/activity/summary?days=1');
    assert.ok(summary.body.data.total >= 1);
  } finally {
    await env.close();
  }
});
