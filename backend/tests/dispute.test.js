import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestEnv, signedInClient, sampleListing } from './helpers/testEnv.js';

test('open dispute blocks payout and can resolve with admin', async () => {
  const env = await startTestEnv();
  try {
    const seller = await signedInClient(env, 'household');
    const collector = await signedInClient(env, 'collector');
    const admin = await signedInClient(env, 'admin');
    const listingId = (await seller.post('/api/listings', sampleListing())).body.data.id;
    const bidId = (await collector.post(`/api/listings/${listingId}/bids`, { items: [{ material: 'iron', rate_per_kg: 100 }, { material: 'paper', rate_per_kg: 30 }] })).body.data.id;
    await seller.post(`/api/listings/${listingId}/accept-bid`, { bid_id: bidId });
    await collector.post(`/api/listings/${listingId}/status`, { status: 'on_the_way' });
    await collector.post(`/api/listings/${listingId}/status`, { status: 'arrived' });
    await collector.post(`/api/listings/${listingId}/weights`, { weights: [{ material: 'iron', weight_kg: 15 }, { material: 'paper', weight_kg: 6 }] });
    const dispute = await seller.post('/api/disputes', { listing_id: listingId, reason: 'The measured weight is incorrect' });
    assert.equal(dispute.status, 201);
    assert.equal((await seller.post(`/api/transactions/${listingId}/approve`)).status, 400);
    await admin.post(`/api/admin/users/${collector.id}/topup`, { amount: 5000 });
    const open = await admin.get('/api/admin/disputes?status=open');
    const resolved = await admin.post(`/api/admin/disputes/${open.body.data[0].id}/resolve`, { outcome: 'payout', note: 'Verified' });
    assert.equal(resolved.status, 200);
  } finally {
    await env.close();
  }
});
