// seller-wallet.js: balance, approve weighed listings, rate collectors, withdraw, history.
import { Kb } from './components.js';
import { api } from './api.js';

const KIND_TEXT = { topup: 'Top-up', sale: 'Sale', payout: 'Payout', withdraw: 'Withdrawal' };

document.addEventListener('DOMContentLoaded', async () => {
  const user = await Kb.init({ roles: ['household', 'business'] });
  if (!user) return;

  // Five radio buttons shown as stars (row-reverse so CSS can colour the left ones).
  function starForm(listingId) {
    const stars = [5, 4, 3, 2, 1].map((n) => `
      <input type="radio" name="rating-${listingId}" id="star-${listingId}-${n}" value="${n}">
      <label for="star-${listingId}-${n}" title="${n} star${n > 1 ? 's' : ''}">★<span class="visually-hidden">${n} stars</span></label>`).join('');
    return `<form class="rate-form" data-listing="${listingId}">
      <fieldset class="stars"><legend class="visually-hidden">Rate the collector</legend>${stars}</fieldset>
      <label class="visually-hidden" for="comment-${listingId}">Comment</label>
      <input type="text" id="comment-${listingId}" placeholder="Comment (optional)" maxlength="500">
      <button type="submit" class="btn btn-small">Rate</button>
    </form>`;
  }

  function renderAwaiting(list) {
    const box = document.getElementById('awaiting');
    if (!list.length) {
      box.innerHTML = '<p class="card empty">Nothing waiting. When a collector weighs your scrap, it shows up here.</p>';
      return;
    }
    box.innerHTML = list.map((a) => `<article class="card approve-card">
      <h3>Pickup by ${Kb.esc(a.collector_name)}</h3>
      <p class="small muted">${Kb.esc(a.area)} · weighed ${Kb.date(a.updated_at)}</p>
      <div class="table-wrap"><table>
        <thead><tr><th scope="col">Material</th><th scope="col" class="num">Weight</th><th scope="col" class="num">Rate</th><th scope="col" class="num">Amount</th></tr></thead>
        <tbody>${a.items.map((i) => `<tr><td>${Kb.esc(Kb.material(i.material))}</td><td class="num">${Kb.kg(i.weight_kg)}</td>
          <td class="num">${Kb.money(i.rate_per_kg)}/kg</td><td class="num">${Kb.money(i.amount)}</td></tr>`).join('')}</tbody>
      </table></div>
      <p>Total: <span class="approve-total">${Kb.money(a.total_amount)}</span></p>
      <div class="btn-row">
        <button type="button" class="btn btn-accent" data-approve="${a.listing_id}">Approve and get paid</button>
        <a class="btn btn-outline" href="/seller/dispute.html?id=${a.listing_id}">Something is wrong</a>
      </div>
    </article>`).join('');
  }

  function renderSales(txs) {
    const sales = txs.filter((t) => t.seller_id === user.id);
    document.getElementById('sales').innerHTML = sales.length
      ? sales.map((t) => `<div class="sale-row">
          <span><a href="/seller/listing.html?id=${t.listing_id}">${Kb.money(t.amount)}</a> from ${Kb.esc(t.collector_name)}<br><span class="small muted">${Kb.date(t.created_at)}</span></span>
          ${t.rating ? `<span>${'★'.repeat(t.rating)}<span class="visually-hidden">${t.rating} stars</span></span>` : starForm(t.listing_id)}
        </div>`).join('')
      : '<p class="empty">No sales yet.</p>';
  }

  function renderLedger(rows) {
    document.getElementById('ledger').innerHTML = rows.length
      ? rows.map((r) => `<tr><td>${Kb.date(r.created_at)}</td><td>${KIND_TEXT[r.kind] || r.kind}</td>
          <td>${r.listing_id ? `<a href="/seller/listing.html?id=${r.listing_id}">${Kb.esc(r.note)}</a>` : Kb.esc(r.note)}</td>
          <td class="num ${r.amount >= 0 ? 'amount-in' : 'amount-out'}">${r.amount >= 0 ? '+' : '-'}${Kb.money(Math.abs(r.amount))}</td></tr>`).join('')
      : '<tr><td colspan="4" class="empty">No wallet activity yet.</td></tr>';
  }

  async function load() {
    try {
      const [wallet, tx] = await Promise.all([api.get('/api/wallet'), api.get('/api/transactions')]);
      document.getElementById('balance').textContent = Kb.money(wallet.balance);
      renderLedger(wallet.ledger);
      renderAwaiting(tx.awaiting_approval);
      renderSales(tx.transactions);
    } catch (err) {
      Kb.state(document.getElementById('awaiting'), 'error', err.message);
    }
  }

  document.getElementById('awaiting').addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-approve]');
    if (!btn) return;
    btn.disabled = true;
    try {
      await api.post(`/api/transactions/${btn.dataset.approve}/approve`);
      Kb.toast('Payment received in your wallet.');
      load();
    } catch (err) {
      Kb.toast(err.message, 'error');
      btn.disabled = false;
    }
  });

  document.getElementById('sales').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const checked = form.querySelector('input[type="radio"]:checked');
    if (!checked) {
      Kb.toast('Choose 1 to 5 stars', 'error');
      return;
    }
    try {
      await api.post(`/api/transactions/${form.dataset.listing}/rate`, {
        rating: Number(checked.value), comment: form.querySelector('input[type="text"]').value.trim(),
      });
      Kb.toast('Thanks for rating!');
      load();
    } catch (err) {
      Kb.toast(err.message, 'error');
    }
  });

  document.getElementById('withdraw-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = document.getElementById('amount');
    const amount = Number(input.value);
    if (!(amount > 0)) {
      input.setAttribute('aria-invalid', 'true');
      Kb.toast('Enter an amount greater than 0', 'error');
      return;
    }
    input.removeAttribute('aria-invalid');
    try {
      await api.post('/api/wallet/withdraw', { amount });
      Kb.toast(`Withdrew ${Kb.money(amount)}.`);
      input.value = '';
      load();
    } catch (err) {
      Kb.toast(err.message, 'error');
    }
  });

  load();
});
