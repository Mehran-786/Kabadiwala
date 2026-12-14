// admin-analytics.js: four charts from /api/admin/stats and /api/admin/ai-accuracy,
// plus a button per listing to log AI accuracy.
import { Kb } from './components.js';
import { api } from './api.js';

const COLORS = ['#3a7f26', '#f08a3c', '#4a7fb5', '#f2b544', '#b3261e', '#10231a', '#7cc52b', '#8a8f84', '#c9f36b'];
const charts = {};

// Creates or replaces a chart on a canvas.
function drawChart(id, config) {
  if (charts[id]) charts[id].destroy();
  charts[id] = new Chart(document.getElementById(id), {
    ...config,
    options: { maintainAspectRatio: false, ...config.options },
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  const user = await Kb.init({ roles: ['admin'] });
  if (!user) return;

  async function load() {
    let stats;
    let ai;
    try {
      [stats, ai] = await Promise.all([api.get('/api/admin/stats'), api.get('/api/admin/ai-accuracy')]);
    } catch (err) {
      Kb.state(document.getElementById('error'), 'error', err.message);
      return;
    }
    document.getElementById('k-sales').textContent = stats.completed_count;
    document.getElementById('k-value').textContent = Kb.money(stats.completed_value);
    document.getElementById('k-ai-error').textContent = ai.overall.count ? `${ai.overall.avg_abs_error_pct}%` : 'n/a';
    document.getElementById('k-ai-range').textContent = ai.overall.count ? `${ai.overall.within_range_pct}%` : 'n/a';

    const statuses = Object.keys(stats.listings_by_status);
    drawChart('c-status', {
      type: 'doughnut',
      data: { labels: statuses.map(Kb.statusText), datasets: [{ data: statuses.map((s) => stats.listings_by_status[s]), backgroundColor: COLORS }] },
      options: { plugins: { legend: { position: 'bottom' } } },
    });
    drawChart('c-sales', {
      type: 'bar',
      data: {
        labels: stats.sales_by_day.map((d) => d.day),
        datasets: [{ label: 'Rs paid', data: stats.sales_by_day.map((d) => d.amount), backgroundColor: '#3a7f26', borderRadius: 4, maxBarThickness: 48 }],
      },
      options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } },
    });
    drawChart('c-material', {
      type: 'bar',
      data: {
        labels: stats.kg_by_material.map((m) => Kb.material(m.material)),
        datasets: [{ label: 'kg', data: stats.kg_by_material.map((m) => m.kg), backgroundColor: '#f08a3c', borderRadius: 4 }],
      },
      options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } },
    });
    drawChart('c-ai', {
      type: 'bar',
      data: {
        labels: ai.by_material.map((m) => Kb.material(m.material)),
        datasets: [
          { label: 'Average error %', data: ai.by_material.map((m) => m.avg_abs_error_pct), backgroundColor: '#b3261e', borderRadius: 4 },
          { label: 'Inside range %', data: ai.by_material.map((m) => m.within_range_pct), backgroundColor: '#3a7f26', borderRadius: 4 },
        ],
      },
      options: { plugins: { legend: { position: 'bottom' } }, scales: { y: { beginAtZero: true, max: 100 } } },
    });

    document.getElementById('candidates').innerHTML = ai.candidates.length
      ? ai.candidates.map((c) => `<tr>
          <td><a href="/seller/listing.html?id=${c.id}">${Kb.esc(c.area || c.city || c.id.slice(0, 8))}</a></td>
          <td>${Kb.chip(c.status)}</td><td>${Kb.date(c.updated_at)}</td>
          <td>${c.logged ? '<span class="logged">Logged</span> ' : ''}<button type="button" class="btn btn-small btn-outline" data-log="${c.id}">${c.logged ? 'Log again' : 'Log accuracy'}</button></td>
        </tr>`).join('')
      : '<tr><td colspan="4" class="empty">No weighed listings yet.</td></tr>';
  }

  document.getElementById('candidates').addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-log]');
    if (!btn) return;
    btn.disabled = true;
    try {
      const r = await api.post(`/api/admin/ai-accuracy/log/${btn.dataset.log}`);
      Kb.toast(`Logged ${r.logged} item(s).`);
      load();
    } catch (err) {
      Kb.toast(err.message, 'error');
      btn.disabled = false;
    }
  });

  load();
});
