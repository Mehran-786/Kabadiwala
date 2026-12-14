// pages.test.js: every page loads (HTTP 200) for the right role with no
// console errors, and screenshots at 1280 px and 390 px go to docs/screenshots/web/.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startStack, openPage, login } from './browser.js';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SHOTS = path.join(__dirname, '..', '..', '..', 'docs', 'screenshots');
const WIDTHS = [[1280, 800], [390, 844]];

let stack;
let ids;
test.before(async () => {
  stack = await startStack();
  fs.mkdirSync(SHOTS, { recursive: true });
  const ayesha = await stack.userId('ayesha@kabadiwala.test');
  const byStatus = async (status) => (await stack.app.locals.store.repos.listings.list({ sellerId: ayesha, status, limit: 1 }))[0]?.id;
  ids = { open: await byStatus('open'), accepted: await byStatus('accepted'), weighed: await byStatus('weighed') };
});
test.after(async () => { await stack.close(); });

// [role login email or null, screenshot name, path, text that must appear]
const PAGES = () => [
  [null, 'home', '/', 'Sell your scrap'],
  [null, 'rates', '/rates.html', "Today's scrap rates"],
  [null, 'styleguide', '/styleguide.html', 'Style guide'],
  [null, 'login', '/auth/login.html', 'Log in'],
  [null, 'register', '/auth/register.html', 'Create an account'],
  ['ayesha@kabadiwala.test', 'seller-dashboard', '/seller/', 'Needs your attention'],
  ['ayesha@kabadiwala.test', 'seller-new-listing', '/seller/new-listing.html', 'List your scrap'],
  ['ayesha@kabadiwala.test', 'seller-listings', '/seller/listings.html', 'My listings'],
  ['ayesha@kabadiwala.test', 'seller-listing-bids', `/seller/listing.html?id=${ids.open}`, 'Estimated total'],
  ['ayesha@kabadiwala.test', 'seller-listing-accepted', `/seller/listing.html?id=${ids.accepted}`, 'Chosen collector'],
  ['ayesha@kabadiwala.test', 'seller-wallet', '/seller/wallet.html', 'Waiting for your approval'],
  ['ayesha@kabadiwala.test', 'seller-chat', `/seller/chat.html?id=${ids.accepted}`, 'when can you come'],
  ['ayesha@kabadiwala.test', 'seller-dispute', `/seller/dispute.html?id=${ids.weighed}`, 'What went wrong'],
  ['textile@kabadiwala.test', 'business-history', '/seller/history.html', 'Earnings by month'],
  ['textile@kabadiwala.test', 'business-new-listing', '/seller/new-listing.html', 'Weekly pickup'],
  ['rashid@kabadiwala.test', 'collector-use-app', '/seller/', 'Please use the mobile app'],
  ['admin@kabadiwala.test', 'admin-hub', '/admin/', 'Admin hub'],
  ['admin@kabadiwala.test', 'admin-users', '/admin/users.html', 'Bilal (new)'],
  ['admin@kabadiwala.test', 'admin-rates', '/admin/rates.html', 'Market rates'],
  ['admin@kabadiwala.test', 'admin-disputes', '/admin/disputes.html', 'Chat transcript'],
  ['admin@kabadiwala.test', 'admin-analytics', '/admin/analytics.html', 'Log AI accuracy'],
];

test('every page loads with no console errors, screenshots at 1280 and 390 px', async () => {
  const pages = PAGES();
  for (const [width, height] of WIDTHS) {
    const sessions = {}; // one logged-in page per role and width
    for (const [email, name, url, mustSee] of pages) {
      const key = email || 'guest';
      if (!sessions[key]) {
        sessions[key] = await openPage(stack, { width, height });
        if (email) await login(stack, sessions[key], email);
      }
      const page = sessions[key];
      page.errors.length = 0;
      const res = await page.goto(stack.url + url, { waitUntil: 'networkidle' });
      assert.equal(res.status(), 200, `${url} status`);
      await page.locator('main').getByText(mustSee).first().waitFor({ timeout: 5000 });
      // Pages with no horizontal scroll: nothing wider than the screen.
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `${name} at ${width}px overflows by ${overflow}px`);
      await page.screenshot({ path: path.join(SHOTS, `${name}-${width}.png`), fullPage: true });
      assert.deepEqual(page.errors, [], `console errors on ${url} at ${width}px`);
    }
    await Promise.all(Object.values(sessions).map((p) => p.context().close()));
  }
});

test('guests are sent to login from private pages', async () => {
  const page = await openPage(stack);
  await page.goto(`${stack.url}/seller/wallet.html`);
  await page.waitForURL(/\/auth\/login\.html\?next=/);
  assert.match(page.url(), /next=%2Fseller%2Fwallet\.html/);
  await page.context().close();
});

test('a seller cannot open admin pages', async () => {
  const page = await openPage(stack);
  await login(stack, page, 'usman@kabadiwala.test');
  await page.goto(`${stack.url}/admin/users.html`);
  await page.getByText('This page is not available for your account.').waitFor();
  await page.context().close();
});
