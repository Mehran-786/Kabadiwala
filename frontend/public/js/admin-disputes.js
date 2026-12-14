// admin-disputes.js: review open disputes (listing, weights, chat) and resolve them.
// A dispute is "open" or "resolved"; the listing chip would say "Open for bids".
import { Kb } from './components.js';
import { api } from './api.js';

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
