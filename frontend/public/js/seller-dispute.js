// seller-dispute.js: raise a dispute on a weighed listing.
import { Kb } from './components.js';
import { api } from './api.js';

document.addEventListener('DOMContentLoaded', async () => {
  const user = await Kb.init({ roles: ['household', 'business'] });
  if (!user) return;
  const id = Kb.param('id');
  const summary = document.getElementById('summary');
  const form = document.getElementById('dispute-form');
  const errorBox = document.getElementById('form-error');

  let d;
  try {
    d = await api.get(`/api/listings/${encodeURIComponent(id || '')}`);
  } catch (err) {
    Kb.state(summary, 'error', err.message);
    return;
  }
  const l = d.listing;
  summary.innerHTML = `<p>${Kb.chip(l.status)} ${Kb.esc(d.items.map((i) => Kb.material(i.material)).join(', '))}</p>
    <ul>${d.items.map((i) => `<li>${Kb.esc(Kb.material(i.material))}: estimated ${i.est_min_kg} to ${i.est_max_kg} kg, weighed ${i.final_weight_kg ?? '-'} kg</li>`).join('')}</ul>
    <p class="summary-total">Total: ${Kb.money(l.total_amount)}</p>`;

  if (l.status !== 'weighed') {
    const why = l.status === 'disputed' ? 'A dispute is already open for this listing. Our team will contact you.' : 'You can report a problem only after the collector has weighed the scrap and before you approve payment.';
    summary.insertAdjacentHTML('beforeend', `<div class="alert alert-info">${Kb.esc(why)}</div>`);
    return;
  }
  form.classList.remove('hidden');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const reason = document.getElementById('reason');
    errorBox.classList.add('hidden');
    if (reason.value.trim().length < 10) {
      reason.setAttribute('aria-invalid', 'true');
      errorBox.textContent = 'Please describe the problem in at least 10 characters.';
      errorBox.classList.remove('hidden');
      reason.focus();
      return;
    }
    try {
      await api.post('/api/disputes', { listing_id: id, reason: reason.value.trim() });
      location.href = `/seller/listing.html?id=${id}`;
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.classList.remove('hidden');
    }
  });
});
