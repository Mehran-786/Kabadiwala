import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestEnv, signedInClient } from './helpers/testEnv.js';

let env;
test.before(async () => { env = await startTestEnv(); });
test.after(async () => { await env.close(); });

test('refresh and session object cookies are rejected without consuming tokens', async () => {
  const seller = await signedInClient(env, 'household');
  const refresh = seller.jar.get('kb_refresh');
  assert.match(refresh, /^[0-9a-f]{64}$/i);
  for (const value of ['j:{"$ne":null}', 'j:{"$gt":""}', 'j:{"$regex":".*"}']) {
    const c = env.client();
    c.jar.set('kb_refresh', value);
    c.jar.set('kb_session', 'j:{"$ne":null}');
    assert.equal((await c.get('/api/auth/me')).status, 401);
  }
  assert.equal((await seller.get('/api/auth/me')).status, 200);
  assert.equal(typeof refresh, 'string');
});

test('object email body is rejected and logout revokes refresh token', async () => {
  const c = env.client();
  assert.equal((await c.post('/api/auth/register', {
    email: { $ne: null }, password: 'x', full_name: 'Bad User', role: 'household',
  })).status, 400);
  const seller = await signedInClient(env, 'household');
  const oldRefresh = seller.jar.get('kb_refresh');
  assert.equal((await seller.post('/api/auth/logout')).status, 200);
  assert.equal(seller.jar.size, 0);
  const replay = env.client();
  replay.jar.set('kb_refresh', oldRefresh);
  assert.equal((await replay.get('/api/auth/me')).status, 401);
});
