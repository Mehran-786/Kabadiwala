// rates.js: public rates table with search, sort and a bar chart.
import { Kb } from './components.js';
import { api } from './api.js';

document.addEventListener('DOMContentLoaded', async () => {
  await Kb.init();
  const body = document.getElementById('rates-body');
  const search = document.getElementById('search');
  const sort = document.getElementById('sort');
  let rates = [];

  function render() {
    const term = search.value.trim().toLowerCase();
    const rows = rates
      .filter((r) => Kb.material(r.material).toLowerCase().includes(term))
      .sort((a, b) => {
        if (sort.value === 'high') return b.rate_per_kg - a.rate_per_kg;
        if (sort.value === 'low') return a.rate_per_kg - b.rate_per_kg;
        return Kb.material(a.material).localeCompare(Kb.material(b.material));
      });
    body.innerHTML = rows.length
      ? rows.map((r) => `<tr><td>${Kb.esc(Kb.material(r.material))}</td>
          <td class="num rate-value">${Kb.money(r.rate_per_kg)}</td>
          <td class="num">${Kb.money(r.rate_per_kg * 10)}</td></tr>`).join('')
      : '<tr><td colspan="3" class="empty">No material matches your search.</td></tr>';
  }

  try {
    rates = await api.get('/api/rates', { quiet: true });
  } catch (err) {
    body.innerHTML = `<tr><td colspan="3"><div class="alert alert-error" role="alert">${Kb.esc(err.message)}</div></td></tr>`;
    return;
  }
  const newest = rates.reduce((a, r) => (r.created_at > a ? r.created_at : a), '');
  document.getElementById('updated').textContent = newest ? `Updated ${Kb.date(newest)}` : '';
  render();
  search.addEventListener('input', render);
  sort.addEventListener('change', render);

  const sorted = [...rates].sort((a, b) => b.rate_per_kg - a.rate_per_kg);
  new Chart(document.getElementById('rates-chart'), {
    type: 'bar',
    data: {
      labels: sorted.map((r) => Kb.material(r.material)),
      datasets: [{ label: 'Rs per kg', data: sorted.map((r) => r.rate_per_kg), backgroundColor: '#3a7f26', borderRadius: 4 }],
    },
    options: {
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { y: { type: 'logarithmic', title: { display: true, text: 'Rs per kg (log scale)' } } },
    },
  });
});
