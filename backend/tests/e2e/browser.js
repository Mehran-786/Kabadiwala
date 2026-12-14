// browser.js: shared setup for the browser tests. Starts the dev stack
// (in-memory MongoDB replica set + demo data) and a headless Chromium,
// and records console errors on every page.
import playwright from 'playwright';
const { chromium } = playwright;
import { startDevServer } from '../helpers/devServer.js';

// Map tiles come from the internet; if the machine is offline those
// requests fail, which is not a bug in our pages.
const IGNORED_URLS = [/tile\.openstreetmap\.org/];

async function startStack() {
  const stack = await startDevServer({ port: 0, log: () => {}, jobs: false });
  let browser;
  try {
    browser = await chromium.launch();
  } catch (err) {
    // Stop the database and server so the run fails instead of hanging.
    await stack.stop();
    throw err;
  }
  const userId = async (email) => (await stack.app.locals.store.repos.users.findByEmail(email))?.id;
  return {
    ...stack,
    browser,
    userId,
    async close() {
      await browser.close();
      await stack.stop();
    },
  };
}

// A new page that collects console errors into page.errors.
async function openPage(stack, { width = 1280, height = 800 } = {}) {
  // Reduced motion: charts draw at once, so screenshots show the final chart.
  const context = await stack.browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.errors = [];
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const url = (msg.location() && msg.location().url) || '';
    if (IGNORED_URLS.some((re) => re.test(url) || re.test(msg.text()))) return;
    page.errors.push(`${msg.text()} ${url}`);
  });
  page.on('pageerror', (err) => page.errors.push(err.message));
  page.on('dialog', (dialog) => dialog.accept());
  return page;
}

async function login(stack, page, email) {
  await page.goto(`${stack.url}/auth/login.html`);
  await page.fill('#email', email);
  await page.fill('#password', 'Password123!');
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/auth/')), page.click('button[type="submit"]')]);
}

export { startStack, openPage, login };
