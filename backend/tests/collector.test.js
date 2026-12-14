import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestEnv, signedInClient, sampleListing } from './helpers/testEnv.js';

let env;
test.before(async () => { env = await startTestEnv(); });
test.after(async () => { await env.close(); });

test('approved collector can browse and bid; pending and seller cannot', async () => {
  const seller = await signedInClient(env, 'household');
  const pending = await signedInClient(env, 'collector', { approve: false });
  const collector = await signedInClient(env, 'collector');
  const listingId = (await seller.post('/api/listings', sampleListing())).body.data.id;
  assert.equal((await pending.post(`/api/listings/${listingId}/bids`, { items: [{ material: 'iron', rate_per_kg: 100 }, { material: 'paper', rate_per_kg: 30 }] })).status, 403);
  assert.equal((await seller.get('/api/collector/listings')).status, 403);
  const browse = await collector.get('/api/collector/listings');
  assert.equal(browse.status, 200);
  const row = browse.body.data.items.find((item) => item.id === listingId);
  assert.ok(row);
  assert.equal(row.location, undefined);
  assert.equal(row.address, undefined);
  const first = await collector.post(`/api/listings/${listingId}/bids`, { items: [{ material: 'iron', rate_per_kg: 100 }, { material: 'paper', rate_per_kg: 30 }], note: 'Available today' });
  assert.equal(first.status, 201);
  const second = await collector.post(`/api/listings/${listingId}/bids`, { items: [{ material: 'iron', rate_per_kg: 110 }, { material: 'paper', rate_per_kg: 35 }], note: 'Updated' });
  assert.equal(second.status, 201);
  const bids = await collector.get('/api/collector/bids');
  assert.equal(bids.body.data.filter((bid) => bid.listing_id === listingId).length, 1);
});
