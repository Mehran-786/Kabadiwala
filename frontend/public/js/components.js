// components.js: shared navbar and footer, page guard by role, and small
// formatting helpers used by every page (the Kb object).
import { api } from './api.js';

const MATERIALS = {
  paper: 'Paper', books: 'Books', cardboard: 'Cardboard', plastic: 'Plastic',
  iron: 'Iron', aluminium: 'Aluminium', copper: 'Copper', ewaste: 'E-waste',
};
const STATUS = {
  open: 'Open for bids', accepted: 'Bid accepted', on_the_way: 'Collector on the way',
  arrived: 'Collector arrived', weighed: 'Weighed, needs approval', disputed: 'In dispute',
  completed: 'Completed', cancelled: 'Cancelled', expired: 'Expired',
  pending: 'Pending', approved: 'Approved', rejected: 'Rejected', resolved: 'Resolved',
};
const SELLER_LINKS = [
  ['/seller/', 'Dashboard'], ['/seller/listings.html', 'My listings'], ['/seller/new-listing.html', 'New listing'],
  ['/seller/wallet.html', 'Wallet'], ['/seller/history.html', 'Sales history'],
];
const ADMIN_LINKS = [
  ['/admin/', 'Admin hub'], ['/admin/users.html', 'Users'], ['/admin/rates.html', 'Rates'],
  ['/admin/disputes.html', 'Disputes'], ['/admin/analytics.html', 'Analytics'],
];

// ---------- helpers ----------

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

const money = (n) => `Rs ${Number(n || 0).toLocaleString('en-PK', { maximumFractionDigits: 2 })}`;
const kg = (n) => `${Number(n || 0).toLocaleString('en-PK', { maximumFractionDigits: 2 })} kg`;
const date = (s) => (s ? new Date(s).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' }) : '');
const material = (m) => MATERIALS[m] || m;
const statusText = (s) => STATUS[s] || s;
const chip = (s) => `<span class="chip chip-${esc(s)}">${esc(statusText(s))}</span>`;
const param = (name) => new URLSearchParams(location.search).get(name);

function toast(message, type = 'info') {
  let area = document.querySelector('.toast-area');
  if (!area) {
    area = document.createElement('div');
    area.className = 'toast-area';
    area.setAttribute('role', 'status');
    area.setAttribute('aria-live', 'polite');
    document.body.appendChild(area);
  }
  const box = document.createElement('div');
  box.className = `toast${type === 'error' ? ' toast-error' : ''}`;
  box.textContent = message;
  area.appendChild(box);
  setTimeout(() => box.remove(), 4000);
}

// Shows a message box inside an element (loading, empty, error states).
function state(target, kind, message) {
  const cls = kind === 'error' ? 'alert alert-error' : kind;
  target.innerHTML = `<div class="${cls}"${kind === 'error' ? ' role="alert"' : ''}>${esc(message)}</div>`;
}

// ---------- navbar and footer ----------

function linksFor(user) {
  if (!user) return [['/', 'Home'], ['/rates.html', 'Rates'], ['/auth/login.html', 'Log in'], ['/auth/register.html', 'Register']];
  if (user.role === 'admin') return ADMIN_LINKS;
  if (user.role === 'collector') return [['/', 'Home'], ['/rates.html', 'Rates']];
  return SELLER_LINKS;
}

function renderNav(user) {
  const host = document.getElementById('site-nav');
  if (!host) return;
  const here = location.pathname.replace(/index\.html$/, '');
  const items = linksFor(user).map(([href, text]) =>
    `<li><a href="${href}"${here === href ? ' aria-current="page"' : ''}>${esc(text)}</a></li>`).join('');
  const who = user ? `<li class="nav-user">${esc(user.full_name || user.email)}</li><li><button type="button" id="logout-btn">Log out</button></li>` : '';
  host.innerHTML = `
    <a class="skip-link" href="#main">Skip to content</a>
    <nav class="navbar" aria-label="Main">
      <div class="container">
        <a class="brand" href="/"><img src="/img/logo-wordmark.webp" alt="Online Kabadiwala, home" width="606" height="120"></a>
        <button type="button" class="nav-toggle" aria-expanded="false" aria-controls="nav-links">Menu</button>
        <ul class="nav-links" id="nav-links">${items}${who}</ul>
      </div>
    </nav>`;
  const toggle = host.querySelector('.nav-toggle');
  const list = host.querySelector('.nav-links');
  toggle.addEventListener('click', () => {
    const open = list.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
  });
  const logout = host.querySelector('#logout-btn');
  if (logout) {
    logout.addEventListener('click', async () => {
      await api.post('/api/auth/logout').catch(() => {});
      location.href = '/';
    });
  }
}

function renderFooter() {
  const host = document.getElementById('site-footer');
  if (!host) return;
  host.innerHTML = `
    <footer class="site-footer">
      <div class="container">
        <span class="footer-brand"><img src="/img/logo-mark-light.webp" alt="" width="114" height="96">Online Kabadiwala: sell scrap at a fair price, recycle more.</span>
        <span><a href="/rates.html">Today's rates</a> · <a href="/styleguide.html">Style guide</a></span>
      </div>
    </footer>`;
}

// ---------- page start ----------

// Every page calls Kb.init(). With `roles`, the page needs a logged-in
// user with one of those roles; otherwise it shows a message and returns null.
async function init({ roles } = {}) {
  let user = null;
  try {
    user = await api.get('/api/auth/me?optional=1', { quiet: true });
  } catch {
    user = null;
  }
  Kb.user = user;
  renderNav(user);
  renderFooter();

  if (!roles) return user;
  const main = document.getElementById('main');
  if (!user) {
    location.href = `/auth/login.html?next=${encodeURIComponent(location.pathname + location.search)}`;
    return null;
  }
  if (!roles.includes(user.role)) {
    const message = user.role === 'collector'
      ? 'Collectors use the Online Kabadiwala mobile app to see nearby scrap, bid and manage pickups. Please open the app on your phone.'
      : 'This page is not available for your account.';
    main.innerHTML = `<div class="container page"><div class="card"><h1>${user.role === 'collector' ? 'Please use the mobile app' : 'Not available'}</h1>
      <p>${esc(message)}</p><a class="btn" href="/">Go to home page</a></div></div>`;
    return null;
  }
  return user;
}

export const Kb = { init, esc, money, kg, date, material, statusText, chip, param, toast, state, MATERIALS, user: null };

// Charts appear without animation for people who ask for reduced motion.
if (window.Chart && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
  window.Chart.defaults.animation = false;
}
