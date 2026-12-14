// admin-users.js: pending / approved / rejected tabs, approve or reject, wallet top-up.
import { Kb } from './components.js';
import { api } from './api.js';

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
