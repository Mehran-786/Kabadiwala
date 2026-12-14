// stats.test.js: the full happy path end to end, then the dashboards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestEnv, signedInClient, sampleListing, bidAs, TINY_PNG } from './helpers/testEnv.js';

let env;
test.before(async () => { env = await startTestEnv(); });
test.after(async () => { await env.close(); });

let shared; // ids from the happy path, reused by later tests

test('happy path: list with photos, bid, accept, pickup, approve, wallet, rate, stats', async () => {
  const seller = await signedInClient(env, 'household');
  const collector = await signedInClient(env, 'collector');
  const admin = await signedInClient(env, 'admin');

  // 1. Seller lists scrap with two photos.
  const created = await seller.post('/api/listings', sampleListing());
  assert.equal(created.status, 201);
  const id = created.body.data.id;
  const form = new FormData();
  form.append('photos', new Blob([TINY_PNG], { type: 'image/png' }), 'top.png');
  form.append('angles', 'top');
  form.append('photos', new Blob([TINY_PNG], { type: 'image/png' }), 'gate.png');
  form.append('angles', 'gate');
  assert.equal((await seller.upload(`/api/listings/${id}/photos`, form)).status, 201);

  // 2. Admin tops up the collector, who bids through the collector API.
  await admin.post(`/api/admin/users/${collector.id}/topup`, { amount: 10000 });
  const bidId = await bidAs(env, collector, id, { iron: 100, paper: 30 });

  // 3. Seller sees the bid and chooses it.
  const bids = await seller.get(`/api/listings/${id}/bids`);
  assert.equal(bids.body.data[0].id, bidId);
  assert.equal((await seller.post(`/api/listings/${id}/accept-bid`, { bid_id: bidId })).status, 200);

  // 4. Collector steps and weights through the API.
  await collector.post(`/api/listings/${id}/status`, { status: 'on_the_way' });
  await collector.post(`/api/listings/${id}/status`, { status: 'arrived' });
  await collector.post(`/api/listings/${id}/weights`, { weights: [
    { material: 'iron', weight_kg: 18 }, { material: 'paper', weight_kg: 7 }] });

  // 5. Seller approves, wallet shows the money, seller rates.
  const detail = await seller.get(`/api/listings/${id}`);
  assert.equal(detail.body.data.listing.status, 'weighed');
  assert.equal(detail.body.data.listing.total_amount, 18 * 100 + 7 * 30);
  assert.equal((await seller.post(`/api/transactions/${id}/approve`)).status, 200);
  assert.equal((await seller.get('/api/wallet')).body.data.balance, 2010);
  assert.equal((await seller.post(`/api/transactions/${id}/rate`, { rating: 5, comment: 'Great' })).status, 200);

  const events = (await seller.get(`/api/listings/${id}`)).body.data.events.map((e) => e.status);
  assert.deepEqual(events, ['open', 'accepted', 'on_the_way', 'arrived', 'weighed', 'completed']);

  // 6. Stats reflect the sale.
  const s = await seller.get('/api/seller/stats');
  assert.equal(s.status, 200);
  assert.equal(s.body.data.completed_count, 1);
  assert.equal(Number(s.body.data.total_amount), 2010);
  assert.equal(Number(s.body.data.total_kg), 25);

  shared = { seller, collector, admin, id };
});

test('admin stats', async () => {
  const res = await shared.admin.get('/api/admin/stats');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.completed_count, 1);
  assert.equal(Number(res.body.data.completed_value), 2010);
  assert.equal(res.body.data.listings_by_status.completed, 1);
  assert.equal(res.body.data.kg_by_material.length, 2);
});

test('AI accuracy: log a listing and read the summary', async () => {
  const { admin, seller, id } = shared;
  assert.equal((await seller.post(`/api/admin/ai-accuracy/log/${id}`)).status, 403);
  const before = await admin.get('/api/admin/ai-accuracy');
  assert.equal(before.body.data.overall.count, 0);
  assert.ok(before.body.data.candidates.some((c) => c.id === id && !c.logged));

  const logged = await admin.post(`/api/admin/ai-accuracy/log/${id}`);
  assert.equal(logged.status, 200);
  assert.equal(logged.body.data.logged, 2);

  const after = await admin.get('/api/admin/ai-accuracy');
  assert.equal(after.body.data.overall.count, 2);
  // iron: estimate 10-20 (mid 15), actual 18 -> 16.67%, in range
  // paper: estimate 5-8 (mid 6.5), actual 7 -> 7.14%, in range
  assert.equal(Number(after.body.data.overall.avg_abs_error_pct), 11.91);
  assert.equal(Number(after.body.data.overall.within_range_pct), 100);
  assert.ok(after.body.data.candidates.find((c) => c.id === id).logged);
});

test('AI accuracy log fails for an unweighed listing', async () => {
  const seller = await signedInClient(env, 'household');
  const id = (await seller.post('/api/listings', sampleListing())).body.data.id;
  const res = await shared.admin.post(`/api/admin/ai-accuracy/log/${id}`);
  assert.equal(res.status, 400);
  assert.match(res.body.error, /not been weighed/);
});

test('seller stats are per seller and closed to collectors', async () => {
  const fresh = await signedInClient(env, 'business');
  const s = await fresh.get('/api/seller/stats');
  assert.equal(s.body.data.completed_count, 0);
  assert.deepEqual(s.body.data.by_material, []);
  assert.equal((await shared.collector.get('/api/seller/stats')).status, 403);
});
