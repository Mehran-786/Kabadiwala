// home.js: landing page. Adjusts the main button for logged-in users and fills
// the rate ticker, the comparison bars and the material cards from /api/rates.
import { Kb } from './components.js';
import { api } from './api.js';
import { startMotion, setIndexes, observe } from './motion.js';

const ORDER = ['copper', 'aluminium', 'iron', 'ewaste', 'plastic', 'books', 'paper', 'cardboard'];

function fillTicker(rates) {
  const strip = document.getElementById('rate-strip');
  const items = rates.map((r) =>
    `<li>${Kb.esc(Kb.material(r.material))} <strong>${Kb.money(r.rate_per_kg)}/kg</strong></li>`).join('');
  // The list is doubled so the marquee loops without a gap; the copy is hidden from screen readers.
  strip.innerHTML = items + items.replace(/<li>/g, '<li aria-hidden="true">');
  strip.classList.add('moving');
}

function fillBars(rates) {
  const host = document.getElementById('rate-bars');
  const top = rates.slice(0, 5);
  const max = Math.max(...top.map((r) => Number(r.rate_per_kg)));
  host.innerHTML = top.map((r) => `
    <li><span>${Kb.esc(Kb.material(r.material))}</span>
      <span class="bar"><i></i></span>
      <strong>${Kb.money(r.rate_per_kg)}</strong></li>`).join('');
  host.querySelectorAll('.bar i').forEach((bar, i) => {
    // Square root keeps cheap materials visible next to copper.
    const pct = Math.max(6, Math.round(Math.sqrt(Number(top[i].rate_per_kg) / max) * 100));
    bar.style.setProperty('--w', `${pct}%`);
  });
}

function fillMaterials(rates) {
  const grid = document.getElementById('mat-grid');
  grid.innerHTML = rates.map((r, i) => `
    <li class="mat-card reveal" data-i="${i % 4}">
      <img src="/img/home/mat-${Kb.esc(r.material)}.webp" width="640" height="640" loading="lazy" alt="">
      <h3>${Kb.esc(Kb.material(r.material))}</h3>
      <p>${Kb.money(r.rate_per_kg)}/kg</p>
    </li>`).join('');
  setIndexes(grid);
  observe('#mat-grid .reveal');
}

document.addEventListener('DOMContentLoaded', async () => {
  startMotion();
  const user = await Kb.init();
  const cta = document.getElementById('hero-cta');
  if (user && (user.role === 'household' || user.role === 'business')) {
    cta.textContent = 'List your scrap';
    cta.href = '/seller/new-listing.html';
  } else if (user && user.role === 'admin') {
    cta.textContent = 'Open admin hub';
    cta.href = '/admin/';
  }

  try {
    const rates = (await api.get('/api/rates', { quiet: true }))
      .filter((r) => ORDER.includes(r.material))
      .sort((a, b) => ORDER.indexOf(a.material) - ORDER.indexOf(b.material));
    const copper = rates.find((r) => r.material === 'copper');
    if (copper) document.getElementById('hero-copper').textContent = `${Kb.money(copper.rate_per_kg)}/kg`;
    fillTicker(rates);
    fillBars(rates);
    fillMaterials(rates);
  } catch {
    document.getElementById('rate-strip').innerHTML = '<li>Rates are not available right now.</li>';
    document.getElementById('rate-bars').innerHTML = '<li>Rates are not available right now.</li>';
    document.getElementById('hero-copper').textContent = 'See rates page';
  }
});
