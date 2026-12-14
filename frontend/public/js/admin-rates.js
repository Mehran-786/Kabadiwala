// admin-rates.js: edit today's rate for each material.
import { Kb } from './components.js';
import { api } from './api.js';

document.addEventListener('DOMContentLoaded', async () => {
  const user = await Kb.init({ roles: ['admin'] });
  if (!user) return;
  const box = document.getElementById('rates-box');

  async function load() {
    try {
      const rates = await api.get('/api/rates');
      const byMaterial = Object.fromEntries(rates.map((r) => [r.material, r]));
      box.innerHTML = Object.keys(Kb.MATERIALS).map((m) => {
        const r = byMaterial[m];
        return `<form class="rate-row" data-material="${m}">
          <div><h2>${Kb.material(m)}</h2><span class="small muted">${r ? `since ${Kb.date(r.created_at)}` : 'no rate yet'}</span></div>
          <div><label for="rate-${m}">Rs per kg</label><input type="number" id="rate-${m}" min="0.01" step="0.01" value="${r ? r.rate_per_kg : ''}" required></div>
          <button type="submit" class="btn btn-small">Save</button>
          ${r ? `<button type="button" class="btn btn-small btn-outline" data-delete="${r.id}">Undo last change</button>` : '<span></span>'}
        </form>`;
      }).join('');
    } catch (err) {
      Kb.state(box, 'error', err.message);
    }
  }

  box.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const input = form.querySelector('input');
    const rate = Number(input.value);
    if (!(rate > 0)) {
      input.setAttribute('aria-invalid', 'true');
      Kb.toast('Rate must be greater than 0', 'error');
      return;
    }
    try {
      await api.post('/api/admin/rates', { material: form.dataset.material, rate_per_kg: rate });
      Kb.toast(`${Kb.material(form.dataset.material)} rate saved.`);
      load();
    } catch (err) {
      Kb.toast(err.message, 'error');
    }
  });

  box.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-delete]');
    if (!btn) return;
    try {
      await api.del(`/api/admin/rates/${btn.dataset.delete}`);
      Kb.toast('Last change removed.');
      load();
    } catch (err) {
      Kb.toast(err.message, 'error');
    }
  });

  load();
});
