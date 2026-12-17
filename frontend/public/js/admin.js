// admin.js: one block for each page. <body data-page="..."> picks the block.
import { Kb, api } from './common.js';

const page = document.body.dataset.page;

// ==================== page: admin-home ====================
if (page === 'admin-home') {
  // admin-home.js: counts on the admin hub.

  document.addEventListener('DOMContentLoaded', async () => {
    const user = await Kb.init({ roles: ['admin'] });
    if (!user) return;
    try {
      const s = await api.get('/api/admin/stats');
      document.getElementById('s-pending').textContent = s.pending_verifications;
      document.getElementById('s-disputes').textContent = s.open_disputes;
      document.getElementById('s-open').textContent = s.listings_by_status.open || 0;
      document.getElementById('s-value').textContent = Kb.money(s.completed_value);
    } catch (err) {
      Kb.state(document.getElementById('hub-error'), 'error', err.message);
    }
  });
}

// ==================== page: admin-users ====================
if (page === 'admin-users') {
  // admin-users.js: pending / approved / rejected tabs, approve or reject, wallet top-up.

  document.addEventListener('DOMContentLoaded', async () => {
    const user = await Kb.init({ roles: ['admin'] });
    if (!user) return;
    const list = document.getElementById('users-list');
    const tabs = document.querySelectorAll('.tab');
    let status = 'pending';

    function card(u) {
      const business = u.business_name ? `<p class="small">${Kb.esc(u.business_name)} (${Kb.esc(u.business_type || 'business')})</p>` : '';
      const actions = [];
      if (u.verification_status !== 'approved') actions.push(`<button type="button" class="btn btn-small" data-verify="approved" data-id="${u.id}">Approve</button>`);
      if (u.verification_status !== 'rejected' && u.role !== 'admin') actions.push(`<button type="button" class="btn btn-small btn-danger" data-verify="rejected" data-id="${u.id}">Reject</button>`);
      return `<article class="card user-card">
        <div>
          <h2>${Kb.esc(u.full_name || '(no name)')}</h2>
          <div class="user-meta"><span class="chip">${Kb.esc(u.role)}</span>${Kb.chip(u.verification_status)}</div>
          <p class="small muted">${Kb.esc(u.email)} · ${Kb.esc(u.phone || 'no phone')} · joined ${Kb.date(u.created_at)}</p>
          ${business}
        </div>
        <div><span class="small muted">Wallet</span><div><strong>${Kb.money(u.balance)}</strong></div></div>
        <div>
          <div class="btn-row">${actions.join('')}</div>
          <form class="topup-form" data-id="${u.id}">
            <div><label for="amt-${u.id}">Top up (Rs)</label><input type="number" id="amt-${u.id}" min="1" step="1" required></div>
            <button type="submit" class="btn btn-small btn-outline">Add</button>
          </form>
        </div>
      </article>`;
    }

    async function load() {
      list.innerHTML = '<p class="loading">Loading…</p>';
      try {
        const users = await api.get(`/api/admin/users?status=${status}`);
        list.innerHTML = users.length ? users.map(card).join('') : `<p class="empty">No ${status} users.</p>`;
      } catch (err) {
        Kb.state(list, 'error', err.message);
      }
    }

    tabs.forEach((tab) => tab.addEventListener('click', () => {
      tabs.forEach((t) => t.setAttribute('aria-selected', String(t === tab)));
      status = tab.dataset.status;
      load();
    }));

    list.addEventListener('click', async (event) => {
      const btn = event.target.closest('[data-verify]');
      if (!btn) return;
      btn.disabled = true;
      try {
        await api.post(`/api/admin/users/${btn.dataset.id}/verify`, { status: btn.dataset.verify });
        Kb.toast(`User ${btn.dataset.verify}.`);
        load();
      } catch (err) {
        Kb.toast(err.message, 'error');
        btn.disabled = false;
      }
    });

    list.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.target;
      const amount = Number(form.querySelector('input').value);
      if (!(amount > 0)) {
        Kb.toast('Enter an amount greater than 0', 'error');
        return;
      }
      try {
        await api.post(`/api/admin/users/${form.dataset.id}/topup`, { amount });
        Kb.toast(`Added ${Kb.money(amount)} to the wallet.`);
        load();
      } catch (err) {
        Kb.toast(err.message, 'error');
      }
    });

    load();
  });
}

// ==================== page: admin-rates ====================
if (page === 'admin-rates') {
  // admin-rates.js: edit today's rate for each material.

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
}

// ==================== page: admin-disputes ====================
if (page === 'admin-disputes') {
  // admin-disputes.js: review open disputes (listing, weights, chat) and resolve them.
  // A dispute is "open" or "resolved"; the listing chip would say "Open for bids".

  function disputeChip(status) {
    return status === 'open'
      ? '<span class="chip chip-disputed">Open dispute</span>'
      : '<span class="chip chip-resolved">Resolved</span>';
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const user = await Kb.init({ roles: ['admin'] });
    if (!user) return;
    const list = document.getElementById('list');
    const tabs = document.querySelectorAll('.tab');
    let status = 'open';

    function resolveForm(d) {
      return `<form class="resolve-form" data-id="${d.id}">
        <fieldset>
          <legend>Decision</legend>
          <div class="options">
            <label class="check"><input type="radio" name="outcome-${d.id}" value="payout" required> Pay the seller ${Kb.money(d.total_amount)}</label>
            <label class="check"><input type="radio" name="outcome-${d.id}" value="cancel"> Cancel the sale (no payment)</label>
          </div>
          <label for="note-${d.id}">Note for the record</label>
          <textarea id="note-${d.id}" maxlength="500"></textarea>
        </fieldset>
        <button type="submit" class="btn">Resolve dispute</button>
      </form>`;
    }

    function card(d) {
      const items = d.items.map((i) => `<tr><td>${Kb.esc(Kb.material(i.material))}</td><td class="num">${i.est_min_kg} to ${i.est_max_kg} kg</td>
        <td class="num">${i.final_weight_kg ?? '-'} kg</td><td class="num">${Kb.money(i.accepted_rate_per_kg)}</td></tr>`).join('');
      const chat = d.messages.length
        ? d.messages.map((m) => `<li><strong>${Kb.esc(m.sender_name)}:</strong> ${Kb.esc(m.body)} <span class="small muted">${Kb.date(m.created_at)}</span></li>`).join('')
        : '<li class="muted">No messages.</li>';
      const outcome = d.status === 'resolved'
        ? `<div class="alert alert-success">Resolved: ${d.outcome === 'payout' ? 'seller paid' : 'sale cancelled'} on ${Kb.date(d.resolved_at)}. ${Kb.esc(d.resolution_note)}</div>`
        : resolveForm(d);
      return `<article class="card">
        <div class="page-header"><h2>${Kb.esc(d.seller_name)} and ${Kb.esc(d.collector_name)}</h2>${disputeChip(d.status)}</div>
        <p class="small muted">${Kb.esc(d.area)}, ${Kb.esc(d.city)} · raised by ${Kb.esc(d.raised_by_name)} on ${Kb.date(d.created_at)} · <a href="/seller/listing.html?id=${d.listing_id}">open listing</a></p>
        <p class="reason">${Kb.esc(d.reason)}</p>
        <div class="dispute-grid">
          <div><h3>Weights</h3><div class="table-wrap"><table>
            <thead><tr><th scope="col">Material</th><th scope="col" class="num">Estimate</th><th scope="col" class="num">Weighed</th><th scope="col" class="num">Rate</th></tr></thead>
            <tbody>${items}</tbody></table></div>
            <p><strong>Total: ${Kb.money(d.total_amount)}</strong></p></div>
          <div><h3>Chat transcript</h3><ol class="transcript">${chat}</ol></div>
        </div>
        ${outcome}
      </article>`;
    }

    async function load() {
      list.innerHTML = '<p class="loading">Loading…</p>';
      try {
        const disputes = await api.get(`/api/admin/disputes?status=${status}`);
        list.innerHTML = disputes.length ? disputes.map(card).join('') : `<p class="empty">No ${status} disputes.</p>`;
      } catch (err) {
        Kb.state(list, 'error', err.message);
      }
    }

    tabs.forEach((tab) => tab.addEventListener('click', () => {
      tabs.forEach((t) => t.setAttribute('aria-selected', String(t === tab)));
      status = tab.dataset.status;
      load();
    }));

    list.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.target;
      const choice = form.querySelector('input[type="radio"]:checked');
      if (!choice) {
        Kb.toast('Choose pay or cancel first', 'error');
        return;
      }
      try {
        await api.post(`/api/admin/disputes/${form.dataset.id}/resolve`, {
          outcome: choice.value, note: form.querySelector('textarea').value.trim(),
        });
        Kb.toast('Dispute resolved.');
        load();
      } catch (err) {
        Kb.toast(err.message, 'error');
      }
    });

    load();
  });
}

// ==================== page: admin-analytics ====================
if (page === 'admin-analytics') {
  // admin-analytics.js: four charts from /api/admin/stats and /api/admin/ai-accuracy,
  // plus a button per listing to log AI accuracy.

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
}
