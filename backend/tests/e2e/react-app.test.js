// react-app.test.js: the React "Insights" page at /app/ (built by `npm run build`).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStack, openPage, login } from './browser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const built = fs.existsSync(path.join(__dirname, '..', '..', '..', 'frontend', 'public', 'app', 'index.html'));
const skip = !built && 'run "npm run build" first';

let stack;
test.before(async () => { if (built) stack = await startStack(); });
test.after(async () => { if (stack) await stack.close(); });

test('guest sees live rates, can search and sort them', { skip }, async () => {
  const page = await openPage(stack);
  await page.goto(`${stack.url}/app/`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Rates and activity at a glance' }).waitFor();
  const rows = page.getByTestId('rate-row');
  await rows.first().waitFor();
  const total = await rows.count();
  assert.ok(total >= 8, `expected all materials, got ${total}`);

  await page.getByLabel('Search material').fill('copper');
  assert.equal(await rows.count(), 1);
  assert.match(await rows.first().innerText(), /Copper/);

  await page.getByLabel('Search material').fill('');
  await page.getByLabel('Sort by').selectOption('high');
  const first = await rows.first().innerText();
  const last = await rows.last().innerText();
  const price = (s) => Number(s.match(/Rs ([\d,.]+)/)[1].replace(/,/g, ''));
  assert.ok(price(first) >= price(last));
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('activity tab asks guests to log in', { skip }, async () => {
  const page = await openPage(stack);
  await page.goto(`${stack.url}/app/`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Activity log' }).click();
  await page.getByText('The activity log is for admins.').waitFor();
  await page.context().close();
});

test('household user is told the log is admin only', { skip }, async () => {
  const page = await openPage(stack);
  await login(stack, page, 'ayesha@kabadiwala.test');
  await page.goto(`${stack.url}/app/`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Activity log' }).click();
  await page.getByText('only available to admins').waitFor();
  await page.context().close();
});

test('admin sees the activity dashboard (log is always on with MongoDB)', { skip }, async () => {
  const page = await openPage(stack);
  await login(stack, page, 'admin@kabadiwala.test');
  await page.goto(`${stack.url}/app/`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Activity log' }).click();
  await page.getByText('Busiest action').first().waitFor();
  assert.deepEqual(page.errors, []);
  await page.context().close();
});
