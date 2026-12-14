// seller-history.js: totals and charts from /api/seller/stats.
import { Kb } from './components.js';
import { api } from './api.js';

const PALETTE = ['#3a7f26', '#f08a3c', '#4a7fb5', '#f2b544', '#b3261e', '#10231a', '#7cc52b', '#8a8f84'];

document.addEventListener('DOMContentLoaded', async () => {
  const user = await Kb.init({ roles: ['household', 'business'] });
  if (!user) return;
  let s;
  try {
    s = await api.get('/api/seller/stats');
  } catch (err) {
    Kb.state(document.getElementById('error'), 'error', err.message);
    return;
  }
  document.getElementById('t-amount').textContent = Kb.money(s.total_amount);
  document.getElementById('t-count').textContent = s.completed_count;
  document.getElementById('t-kg').textContent = Kb.kg(s.total_kg);

  document.getElementById('by-material').innerHTML = s.by_material.length
    ? s.by_material.map((m) => `<tr><td>${Kb.esc(Kb.material(m.material))}</td><td class="num">${Kb.kg(m.kg)}</td>
        <td class="num">${Kb.money(m.amount)}</td><td class="num">${Kb.money(m.kg ? m.amount / m.kg : 0)}/kg</td></tr>`).join('')
    : '<tr><td colspan="4" class="empty">No completed sales yet. <a href="/seller/new-listing.html">List some scrap.</a></td></tr>';

  if (!s.completed_count) {
    document.getElementById('charts').innerHTML = '<p class="card empty">Charts appear after your first completed sale.</p>';
    return;
  }
  new Chart(document.getElementById('c-month'), {
    type: 'bar',
    data: { labels: s.by_month.map((m) => m.month), datasets: [{ label: 'Rs', data: s.by_month.map((m) => m.amount), backgroundColor: '#3a7f26', borderRadius: 4 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } },
  });
  new Chart(document.getElementById('c-material'), {
    type: 'doughnut',
    data: { labels: s.by_material.map((m) => Kb.material(m.material)), datasets: [{ data: s.by_material.map((m) => m.amount), backgroundColor: PALETTE }] },
    options: { maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
  });
});
