// cors.test.js: the API answers other origins only when CORS_ORIGINS lists them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestEnv } from './helpers/testEnv.js';

const ALLOWED = 'http://localhost:5173';

let env;
let plain;
test.before(async () => {
  env = await startTestEnv({ corsOrigins: [ALLOWED] });
  plain = await startTestEnv();
});
test.after(async () => {
  await env.close();
  await plain.close();
});

test('an allowed origin gets CORS headers with credentials', async () => {
  const res = await fetch(`${env.baseUrl}/api/health`, { headers: { Origin: ALLOWED } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), ALLOWED);
  assert.equal(res.headers.get('access-control-allow-credentials'), 'true');
});

test('another origin gets no CORS headers', async () => {
  const res = await fetch(`${env.baseUrl}/api/health`, { headers: { Origin: 'http://evil.example' } });
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

test('preflight from an allowed origin is answered with the allowed methods', async () => {
  const res = await fetch(`${env.baseUrl}/api/listings`, {
    method: 'OPTIONS',
    headers: { Origin: ALLOWED, 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), ALLOWED);
  assert.match(res.headers.get('access-control-allow-methods'), /POST/);
});

test('with CORS_ORIGINS empty no CORS headers are sent at all', async () => {
  const res = await fetch(`${plain.baseUrl}/api/health`, { headers: { Origin: ALLOWED } });
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});
