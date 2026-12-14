// flow.test.js: the happy path through the real UI: log in as each role,
// create a listing with a photo, choose a bid, approve the payout and rate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startStack, openPage, login } from './browser.js';

let stack;
test.before(async () => { stack = await startStack(); });
test.after(async () => { await stack.close(); });

// 1x1 PNG for the photo picker.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('each role lands on its own home after login', async () => {
  const cases = [
    ['ayesha@kabadiwala.test', '/seller/'],
    ['textile@kabadiwala.test', '/seller/'],
    ['rashid@kabadiwala.test', '/'],
    ['admin@kabadiwala.test', '/admin/'],
  ];
  for (const [email, home] of cases) {
    const page = await openPage(stack);
    await login(stack, page, email);
    assert.equal(new URL(page.url()).pathname, home, email);
    assert.deepEqual(page.errors, []);
    await page.context().close();
  }
});

test('wrong password shows an error', async () => {
  const page = await openPage(stack);
  await page.goto(`${stack.url}/auth/login.html`);
  await page.fill('#email', 'ayesha@kabadiwala.test');
  await page.fill('#password', 'nope-nope');
  await page.click('button[type="submit"]');
  await page.getByText('Wrong email or password').waitFor();
  await page.context().close();
});

test('register as a business shows the business fields', async () => {
  const page = await openPage(stack);
  await page.goto(`${stack.url}/auth/register.html`);
  assert.equal(await page.isVisible('#business_name'), false);
  await page.check('input[name="role"][value="business"]');
  assert.equal(await page.isVisible('#business_name'), true);
  await page.fill('#full_name', 'Zara Steel');
  await page.fill('#email', 'zara@kabadiwala.test');
  await page.fill('#password', 'Password123!');
  await page.fill('#business_name', 'Zara Steel Mills');
  await Promise.all([page.waitForURL(/\/seller\/$/), page.click('button[type="submit"]')]);
  await page.getByText('waiting for approval').first().waitFor();
  await page.context().close();
});

test('admin approves a pending collector', async () => {
  const page = await openPage(stack);
  await login(stack, page, 'admin@kabadiwala.test');
  await page.goto(`${stack.url}/admin/users.html`);
  const card = page.locator('.user-card', { hasText: 'newcollector@kabadiwala.test' });
  await card.getByRole('button', { name: 'Approve' }).click();
  await page.getByText('User approved.').waitFor();
  const pending = await stack.app.locals.store.repos.users.findByEmail('newcollector@kabadiwala.test');
  assert.equal(pending.verification_status, 'approved');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('happy path: list, see bid, choose it, approve payout, rate', async () => {
  const page = await openPage(stack);
  await login(stack, page, 'usman@kabadiwala.test');

  // 1. Create a listing with one item and a top photo.
  await page.goto(`${stack.url}/seller/new-listing.html`);
  await page.fill('#address', 'House 77, Street 9, Model Town');
  await page.fill('#area', 'Model Town');
  await page.selectOption('.i-material', 'copper');
  await page.fill('.i-label', 'motor windings');
  await page.fill('.i-min', '2');
  await page.fill('.i-max', '4');
  await page.setInputFiles('#photo-top', { name: 'top.png', mimeType: 'image/png', buffer: PNG });
  await Promise.all([page.waitForURL(/listing\.html\?id=.*created=1/), page.click('#submit-btn')]);
  const listingId = new URL(page.url()).searchParams.get('id');
  await page.getByText('Your listing is live').waitFor();
  await page.getByText('No bids yet').waitFor();
  assert.equal(await page.locator('.gallery img').count(), 1);

  // 2. A collector bids (marketplace call, as the mobile app would).
  const collectorId = await stack.userId('akram@kabadiwala.test');
  await stack.app.locals.store.marketplace.placeBid(collectorId, listingId, [{ material: 'copper', rate_per_kg: 1400 }]);

  // 3. The seller sees the bid and chooses it.
  await page.reload();
  await page.getByRole('button', { name: /Choose bid from Akram/ }).click();
  await page.getByText('Chosen collector').waitFor();
  assert.equal(await page.locator('#status-chip').innerText(), 'Bid accepted');

  // 4. Collector travels, arrives and weighs 3 kg (marketplace calls).
  await stack.app.locals.store.marketplace.setListingStatus(collectorId, listingId, 'on_the_way');
  await stack.app.locals.store.marketplace.setListingStatus(collectorId, listingId, 'arrived');
  await stack.app.locals.store.marketplace.submitWeights(collectorId, listingId, [{ material: 'copper', weight_kg: 3 }]);

  // 5. Seller approves on the wallet page and the balance updates.
  await page.goto(`${stack.url}/seller/wallet.html`);
  const card = page.locator('.approve-card', { hasText: 'Akram' });
  await card.getByText('Rs 4,200').first().waitFor();
  await card.getByRole('button', { name: 'Approve and get paid' }).click();
  await page.getByText('Payment received in your wallet.').waitFor();
  await page.locator('#balance', { hasText: 'Rs 4,200' }).waitFor();

  // 6. Rate the collector 5 stars.
  const rateForm = page.locator(`form.rate-form[data-listing="${listingId}"]`);
  await rateForm.locator(`label[for="star-${listingId}-5"]`).click();
  await rateForm.getByRole('button', { name: 'Rate' }).click();
  await page.getByText('Thanks for rating!').waitFor();
  const rating = await stack.app.locals.store.repos.ratings.findByListingId(listingId);
  assert.equal(rating.rating, 5);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});
