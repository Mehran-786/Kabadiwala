// listings.test.js: creating listings, photos, bids, accept, privacy, schedules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestEnv, signedInClient, TINY_PNG, sampleListing, bidAs as bidAsIn } from './helpers/testEnv.js';

let env;
test.before(async () => { env = await startTestEnv(); });
test.after(async () => { await env.close(); });

const bidAs = (collector, listingId, rates) => bidAsIn(env, collector, listingId, rates);

async function newListing(seller, extra) {
  const res = await seller.post('/api/listings', sampleListing(extra));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data.id;
}

function photoForm(files) {
  const form = new FormData();
  const JPEG = Buffer.from('ffd8ffe000104a4649460001ffffd9','hex');
  for (const { name = 'photos', buffer, type = 'image/png', filename = 'a.png', angle } of files) {
    const bytes = buffer || (type === 'image/jpeg' ? JPEG : TINY_PNG);
    form.append(name, new Blob([bytes], { type }), filename);
    if (angle) form.append('angles', angle);
  }
  return form;
}

test('seller creates a listing and sees it in their list', async () => {
  const seller = await signedInClient(env, 'household');
  const id = await newListing(seller);
  const list = await seller.get('/api/listings');
  assert.equal(list.status, 200);
  assert.equal(list.body.data.length, 1);
  assert.equal(list.body.data[0].id, id);
  assert.equal(list.body.data[0].items.length, 2);
});

test('listing validation errors', async () => {
  const seller = await signedInClient(env, 'household');
  const cases = [
    [{ items: [] }, /1 to 8 items/],
    [{ items: [{ material: 'gold', est_min_kg: 1, est_max_kg: 2 }] }, /Unknown material/],
    [{ lat: 200 }, /pin/],
    [{ address: 'x' }, /full address/],
  ];
  for (const [extra, msg] of cases) {
    const res = await seller.post('/api/listings', sampleListing(extra));
    assert.equal(res.status, 400);
    assert.match(res.body.error, msg);
  }
  // A rule only the marketplace layer knows (min above max) also comes back as 400.
  const sqlRule = await seller.post('/api/listings', sampleListing({ items: [{ material: 'iron', est_min_kg: 9, est_max_kg: 2 }] }));
  assert.equal(sqlRule.status, 400);
  assert.match(sqlRule.body.error, /not valid/);
});

test('an unapproved business cannot list (400 from the marketplace rule)', async () => {
  const biz = await signedInClient(env, 'business', { approve: false });
  const res = await biz.post('/api/listings', sampleListing());
  assert.equal(res.status, 400);
  assert.match(res.body.error, /waiting for admin approval/);
});

test('photo upload: images stored, signed URLs returned', async () => {
  const seller = await signedInClient(env, 'household');
  const id = await newListing(seller);
  const up = await seller.upload(`/api/listings/${id}/photos`, photoForm([{ angle: 'top' }, { angle: 'gate', type: 'image/jpeg', filename: 'g.jpg' }]));
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.equal(up.body.data.length, 2);
  assert.deepEqual(up.body.data.map((p) => p.angle), ['top', 'gate']);
  assert.ok(env.fake.helpers.hasFile(up.body.data[0].path));

  const detail = await seller.get(`/api/listings/${id}`);
  assert.equal(detail.body.data.photos.length, 2);
  const img = await fetch(detail.body.data.photos[0].url);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
});

test('photo upload rejects non-images, too many files, and other sellers', async () => {
  const seller = await signedInClient(env, 'household');
  const other = await signedInClient(env, 'household');
  const id = await newListing(seller);
  const txt = await seller.upload(`/api/listings/${id}/photos`, photoForm([{ buffer: Buffer.from('hello'), type: 'text/plain', filename: 'x.txt' }]));
  assert.equal(txt.status, 400);
  assert.match(txt.body.error, /Only JPEG, PNG or WebP/);

  const nine = photoForm(Array.from({ length: 9 }, () => ({})));
  assert.equal((await seller.upload(`/api/listings/${id}/photos`, nine)).status, 400);

  const empty = await seller.upload(`/api/listings/${id}/photos`, new FormData());
  assert.equal(empty.status, 400);

  const notMine = await other.upload(`/api/listings/${id}/photos`, photoForm([{}]));
  assert.equal(notMine.status, 404);
});

test('sealed bids: seller sees bids sorted by estimated total, then accepts one', async () => {
  const seller = await signedInClient(env, 'household');
  const a = await signedInClient(env, 'collector');
  const b = await signedInClient(env, 'collector');
  const id = await newListing(seller);
  // Midpoints: iron 15 kg, paper 6.5 kg.
  const bidA = await bidAs(a, id, { iron: 100, paper: 30 }); // 1500 + 195 = 1695
  const bidB = await bidAs(b, id, { iron: 110, paper: 20 }); // 1650 + 130 = 1780

  const bids = await seller.get(`/api/listings/${id}/bids`);
  assert.equal(bids.status, 200);
  assert.deepEqual(bids.body.data.map((x) => x.id), [bidB, bidA]);
  assert.equal(bids.body.data[0].estimated_total, 1780);
  assert.ok(bids.body.data[0].collector_name.startsWith('Test collector'));

  // Another seller cannot see them.
  const other = await signedInClient(env, 'household');
  assert.equal((await other.get(`/api/listings/${id}/bids`)).status, 404);

  // A bid from a different listing is refused.
  const id2 = await newListing(seller);
  const wrong = await seller.post(`/api/listings/${id2}/accept-bid`, { bid_id: bidA });
  assert.equal(wrong.status, 400);

  const acc = await seller.post(`/api/listings/${id}/accept-bid`, { bid_id: bidA });
  assert.equal(acc.status, 200);
  const again = await seller.post(`/api/listings/${id}/accept-bid`, { bid_id: bidB });
  assert.equal(again.status, 400);
  assert.match(again.body.error, /already has an accepted bid/);

  const detail = await seller.get(`/api/listings/${id}`);
  assert.equal(detail.body.data.listing.status, 'accepted');
  assert.equal(detail.body.data.accepted_bid.id, bidA);
  assert.deepEqual(detail.body.data.events.map((e) => e.status), ['open', 'accepted']);
});

test('listing detail: exact location only for parties', async () => {
  const seller = await signedInClient(env, 'household');
  const winner = await signedInClient(env, 'collector');
  const loser = await signedInClient(env, 'collector');
  const id = await newListing(seller);
  const bid = await bidAs(winner, id, { iron: 100, paper: 30 });
  await bidAs(loser, id, { iron: 90, paper: 30 });

  assert.equal((await seller.get(`/api/listings/${id}`)).body.data.location.address, 'House 12, Street 4, Gulberg III');
  assert.equal((await winner.get(`/api/listings/${id}`)).body.data.location, null);
  await seller.post(`/api/listings/${id}/accept-bid`, { bid_id: bid });
  assert.equal(Number((await winner.get(`/api/listings/${id}`)).body.data.location.lat), 31.5204);
  assert.equal((await loser.get(`/api/listings/${id}`)).body.data.location, null);

  const stranger = await signedInClient(env, 'household');
  assert.equal((await stranger.get(`/api/listings/${id}`)).status, 404);
  assert.equal((await stranger.get('/api/listings/not-a-uuid')).status, 400);
});

test('collector steps and weights through the API', async () => {
  const seller = await signedInClient(env, 'household');
  const collector = await signedInClient(env, 'collector');
  const id = await newListing(seller);
  const bid = await bidAs(collector, id, { iron: 100, paper: 30 });
  await seller.post(`/api/listings/${id}/accept-bid`, { bid_id: bid });

  assert.equal((await seller.post(`/api/listings/${id}/status`, { status: 'on_the_way' })).status, 400);
  assert.equal((await collector.post(`/api/listings/${id}/status`, { status: 'on_the_way' })).status, 200);
  assert.equal((await collector.post(`/api/listings/${id}/status`, { status: 'arrived' })).status, 200);
  const w = await collector.post(`/api/listings/${id}/weights`, { weights: [{ material: 'iron', weight_kg: 12 }, { material: 'paper', weight_kg: 4 }] });
  assert.equal(w.status, 200);
  assert.equal(w.body.data.total_amount, 1320);
});

test('seller cancels an open listing', async () => {
  const seller = await signedInClient(env, 'household');
  const id = await newListing(seller);
  assert.equal((await seller.post(`/api/listings/${id}/cancel`)).status, 200);
  assert.equal((await seller.get(`/api/listings/${id}`)).body.data.listing.status, 'cancelled');
  const again = await seller.post(`/api/listings/${id}/cancel`);
  assert.equal(again.status, 400);
});

test('admin sees all listings and can filter by status', async () => {
  const admin = await signedInClient(env, 'admin');
  const all = await admin.get('/api/listings');
  assert.ok(all.body.data.length > 3);
  const cancelled = await admin.get('/api/listings?status=cancelled');
  assert.ok(cancelled.body.data.length >= 1);
  assert.ok(cancelled.body.data.every((l) => l.status === 'cancelled'));
});

test('weekly schedules: business only, create, list, delete', async () => {
  const biz = await signedInClient(env, 'business');
  const household = await signedInClient(env, 'household');
  const body = { weekday: 3, template: sampleListing({ items: [{ material: 'cardboard', est_min_kg: 40, est_max_kg: 60 }] }) };
  assert.equal((await household.post('/api/schedules', body)).status, 403);
  assert.equal((await biz.post('/api/schedules', { ...body, weekday: 9 })).status, 400);
  const created = await biz.post('/api/schedules', body);
  assert.equal(created.status, 201);
  const list = await biz.get('/api/schedules');
  assert.equal(list.body.data.length, 1);
  assert.equal(list.body.data[0].weekday, 3);
  assert.equal((await biz.del(`/api/schedules/${created.body.data.id}`)).status, 200);
  assert.equal((await biz.get('/api/schedules')).body.data.length, 0);
});
