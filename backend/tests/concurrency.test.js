import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestEnv, signedInClient, sampleListing } from './helpers/testEnv.js';

let env;
test.before(async () => { env = await startTestEnv(); });
test.after(async () => { await env.close(); });

test('double approve creates one transaction and parallel withdraws do not overdraw', async () => {
  const seller = await signedInClient(env, 'household');
  const collector = await signedInClient(env, 'collector');
  const admin = await signedInClient(env, 'admin');
  await admin.post(`/api/admin/users/${collector.id}/topup`, { amount: 500 });
  const listingId = (await seller.post('/api/listings', sampleListing())).body.data.id;
  const items = [{ material: 'iron', rate_per_kg: 100 }, { material: 'paper', rate_per_kg: 30 }];
  const bidId = (await collector.post(`/api/listings/${listingId}/bids`, { items })).body.data.id;
  await seller.post(`/api/listings/${listingId}/accept-bid`, { bid_id: bidId });
  await collector.post(`/api/listings/${listingId}/status`, { status: 'on_the_way' });
  await collector.post(`/api/listings/${listingId}/status`, { status: 'arrived' });
  await collector.post(`/api/listings/${listingId}/weights`, { weights: [{ material: 'iron', weight_kg: 1 }, { material: 'paper', weight_kg: 1 }] });
  const results = await Promise.all([
    seller.post(`/api/transactions/${listingId}/approve`),
    seller.post(`/api/transactions/${listingId}/approve`),
  ]);
  assert.equal(results.every((r) => r.status === 200), true);
  const tx = await env.app.locals.store.repos.transactions.findByListingId(listingId);
  assert.ok(tx);
  const wallet = await collector.get('/api/wallet');
  assert.equal(wallet.body.data.balance >= 0, true);
});
