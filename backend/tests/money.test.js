// money.test.js: wallet, approval, rating, withdraw, disputes, chat and rates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestEnv, signedInClient, dealViaApi } from './helpers/testEnv.js';

let env;
test.before(async () => { env = await startTestEnv(); });
test.after(async () => { await env.close(); });

// ---------------- wallet and approval ----------------

test('weighed listing shows in awaiting approval with the breakdown', async () => {
  const { seller, listingId } = await dealViaApi(env);
  const res = await seller.get('/api/transactions');
  assert.equal(res.status, 200);
  const waiting = res.body.data.awaiting_approval.find((a) => a.listing_id === listingId);
  assert.equal(waiting.total_amount, 1680);
  const iron = waiting.items.find((i) => i.material === 'iron');
  assert.deepEqual([iron.weight_kg, iron.rate_per_kg, iron.amount], [15, 100, 1500]);
});

test('approve pays the seller, shows in the ledger, and a second approve pays nothing more', async () => {
  const { seller, collector, listingId } = await dealViaApi(env);
  const ok = await seller.post(`/api/transactions/${listingId}/approve`);
  assert.equal(ok.status, 200);
  const twice = await seller.post(`/api/transactions/${listingId}/approve`);
  assert.equal(twice.status, 200);
  assert.equal(twice.body.data.transaction_id, ok.body.data.transaction_id);

  const wallet = await seller.get('/api/wallet');
  assert.equal(wallet.body.data.balance, 1680);
  assert.equal(wallet.body.data.ledger.length, 1);
  assert.equal(wallet.body.data.ledger[0].kind, 'sale');
  assert.equal((await collector.get('/api/wallet')).body.data.balance, 5000 - 1680);

  const tx = await seller.get('/api/transactions');
  assert.equal(tx.body.data.transactions.length, 1);
  assert.equal(tx.body.data.awaiting_approval.length, 0);
});

test('approve fails clearly when the collector has too little money', async () => {
  const { seller, listingId } = await dealViaApi(env, { topup: 0 });
  const res = await seller.post(`/api/transactions/${listingId}/approve`);
  assert.equal(res.status, 400);
  assert.match(res.body.error, /balance is too low/);
});

test('only the seller can approve; collectors get 403', async () => {
  const { collector, listingId } = await dealViaApi(env);
  assert.equal((await collector.post(`/api/transactions/${listingId}/approve`)).status, 403);
  const other = await signedInClient(env, 'household');
  const res = await other.post(`/api/transactions/${listingId}/approve`);
  assert.equal(res.status, 400);
  assert.match(res.body.error, /Only the seller/);
});

test('rate the collector after completion', async () => {
  const { seller, listingId } = await dealViaApi(env);
  assert.equal((await seller.post(`/api/transactions/${listingId}/rate`, { rating: 5 })).status, 400); // not completed yet
  await seller.post(`/api/transactions/${listingId}/approve`);
  assert.equal((await seller.post(`/api/transactions/${listingId}/rate`, { rating: 9 })).status, 400);
  const ok = await seller.post(`/api/transactions/${listingId}/rate`, { rating: 4, comment: 'Polite and on time' });
  assert.equal(ok.status, 200);
  const tx = await seller.get('/api/transactions');
  assert.equal(tx.body.data.transactions[0].rating, 4);
});

test('withdraw: validation and balance check', async () => {
  const { seller, listingId } = await dealViaApi(env);
  await seller.post(`/api/transactions/${listingId}/approve`);
  assert.equal((await seller.post('/api/wallet/withdraw', { amount: 0 })).status, 400);
  const tooMuch = await seller.post('/api/wallet/withdraw', { amount: 99999 });
  assert.equal(tooMuch.status, 400);
  assert.match(tooMuch.body.error, /Not enough balance/);
  const ok = await seller.post('/api/wallet/withdraw', { amount: 680 });
  assert.equal(ok.body.data.balance, 1000);
});

// ---------------- disputes ----------------

test('dispute flow: raise, admin sees it with chat, resolve with payout', async () => {
  const { seller, collector, listingId } = await dealViaApi(env);
  await collector.post(`/api/listings/${listingId}/messages`, { body: 'Scale shows 15 kg iron' });
  assert.equal((await seller.post('/api/disputes', { listing_id: listingId, reason: 'short' })).status, 400);
  const raised = await seller.post('/api/disputes', { listing_id: listingId, reason: 'I think the iron was at least 20 kg' });
  assert.equal(raised.status, 201);
  const dup = await seller.post('/api/disputes', { listing_id: listingId, reason: 'Raising it a second time now' });
  assert.equal(dup.status, 409);

  const admin = await signedInClient(env, 'admin');
  assert.equal((await seller.get('/api/admin/disputes')).status, 403);
  const open = await admin.get('/api/admin/disputes?status=open');
  const d = open.body.data.find((x) => x.id === raised.body.data.id);
  assert.ok(d);
  assert.equal(d.items.length, 2);
  assert.equal(d.messages[0].body, 'Scale shows 15 kg iron');

  assert.equal((await admin.post(`/api/admin/disputes/${d.id}/resolve`, { outcome: 'refund' })).status, 400);
  const resolved = await admin.post(`/api/admin/disputes/${d.id}/resolve`, { outcome: 'payout', note: 'Photos match 15 kg' });
  assert.equal(resolved.status, 200);
  assert.equal((await seller.get('/api/wallet')).body.data.balance, 1680);
  const closed = await admin.get('/api/admin/disputes?status=resolved');
  assert.ok(closed.body.data.some((x) => x.id === d.id && x.outcome === 'payout'));
});

test('dispute resolved with cancel', async () => {
  const { collector, listingId } = await dealViaApi(env);
  const raised = await collector.post('/api/disputes', { listing_id: listingId, reason: 'Seller refused to hand over the scrap' });
  const admin = await signedInClient(env, 'admin');
  await admin.post(`/api/admin/disputes/${raised.body.data.id}/resolve`, { outcome: 'cancel' });
  const detail = await admin.get(`/api/listings/${listingId}`);
  assert.equal(detail.body.data.listing.status, 'cancelled');
});

// ---------------- chat ----------------

test('chat permissions and polling with ?after=', async () => {
  const { seller, collector, listingId } = await dealViaApi(env, { until: 'accepted' });
  const outsider = await signedInClient(env, 'collector');

  const m1 = await seller.post(`/api/listings/${listingId}/messages`, { body: 'Please come after 5 pm' });
  assert.equal(m1.status, 201);
  await collector.post(`/api/listings/${listingId}/messages`, { body: 'OK, see you then' });

  const all = await collector.get(`/api/listings/${listingId}/messages`);
  assert.equal(all.body.data.length, 2);
  assert.equal(all.body.data[0].mine, false);
  assert.equal(all.body.data[1].mine, true);

  const newer = await seller.get(`/api/listings/${listingId}/messages?after=${m1.body.data.id}`);
  assert.deepEqual(newer.body.data.map((m) => m.body), ['OK, see you then']);

  assert.equal((await outsider.get(`/api/listings/${listingId}/messages`)).status, 403);
  const sent = await outsider.post(`/api/listings/${listingId}/messages`, { body: 'hi' });
  assert.equal(sent.status, 400);
  assert.equal((await seller.post(`/api/listings/${listingId}/messages`, { body: '' })).status, 400);
});

test('chat is closed before a bid is accepted', async () => {
  const seller = await signedInClient(env, 'household');
  const listing = await seller.post('/api/listings', {
    items: [{ material: 'books', est_min_kg: 3, est_max_kg: 5 }], lat: 31.5, lng: 74.3, address: 'House 1, Street 1',
  });
  const res = await seller.post(`/api/listings/${listing.body.data.id}/messages`, { body: 'hello' });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /after a bid is accepted/);
});

// ---------------- rates ----------------

test('public rates, admin rate change and delete', async () => {
  const anon = env.client();
  const rates = await anon.get('/api/rates');
  assert.equal(rates.status, 200);
  assert.equal(rates.body.data.length, 8);

  const admin = await signedInClient(env, 'admin');
  assert.equal((await admin.post('/api/admin/rates', { material: 'gold', rate_per_kg: 5 })).status, 400);
  assert.equal((await admin.post('/api/admin/rates', { material: 'iron', rate_per_kg: 0 })).status, 400);
  const created = await admin.post('/api/admin/rates', { material: 'iron', rate_per_kg: 145 });
  assert.equal(created.status, 201);
  const iron = (await anon.get('/api/rates')).body.data.find((r) => r.material === 'iron');
  assert.equal(iron.rate_per_kg, 145);

  assert.equal((await admin.del(`/api/admin/rates/${created.body.data.id}`)).status, 200);
  const back = (await anon.get('/api/rates')).body.data.find((r) => r.material === 'iron');
  assert.equal(back.rate_per_kg, 120);
  assert.equal((await admin.del(`/api/admin/rates/${created.body.data.id}`)).status, 404);
});
