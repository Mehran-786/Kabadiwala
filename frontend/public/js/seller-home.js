// seller-home.js: seller dashboard with totals, to-do items and recent listings.
import { Kb } from './components.js';
import { api } from './api.js';


// "Paper, Iron" from a listing's items.
function itemNames(items) {
  return (items || []).map((i) => Kb.material(i.material)).join(', ');
}

document.addEventListener('DOMContentLoaded', async () => {
  const user = await Kb.init({ roles: ['household', 'business'] });
  if (!user) return;
  document.getElementById('greeting').textContent = `Salam, ${user.full_name.split(' ')[0] || 'there'}`;

  if (user.verification_status !== 'approved') {
    document.getElementById('approval-banner').innerHTML = `<div class="alert alert-warning">Your business account is waiting for approval by our team. You can list scrap once it is approved.</div>`;
    document.getElementById('new-btn').classList.add('hidden');
  }

  try {
    const [stats, wallet, listings] = await Promise.all([
      api.get('/api/seller/stats'), api.get('/api/wallet'), api.get('/api/listings'),
    ]);
    document.getElementById('s-balance').textContent = Kb.money(wallet.balance);
    document.getElementById('s-open').textContent = stats.open_listings;
    document.getElementById('s-sales').textContent = stats.completed_count;
    document.getElementById('s-kg').textContent = Kb.kg(stats.total_kg);

    const todo = [];
    for (const l of listings) {
      const link = `<a href="/seller/listing.html?id=${l.id}">${Kb.esc(itemNames(l.items))}</a>`;
      if (l.status === 'open' && l.bid_count > 0) {
        todo.push(`<li><span>${link}: ${l.bid_count} bid(s) waiting</span><a class="btn btn-small" href="/seller/listing.html?id=${l.id}#bids">Choose a bid</a></li>`);
      } else if (l.status === 'weighed') {
        todo.push(`<li><span>${link}: weighed at ${Kb.money(l.total_amount)}</span><a class="btn btn-small btn-accent" href="/seller/wallet.html">Approve payment</a></li>`);
      }
    }
    document.getElementById('todo').innerHTML = todo.length ? todo.join('') : '<li class="empty">Nothing waiting for you right now.</li>';

    const recent = listings.slice(0, 5);
    document.getElementById('recent').innerHTML = recent.length
      ? recent.map((l) => `<div class="listing-row">
          <a href="/seller/listing.html?id=${l.id}">${Kb.esc(itemNames(l.items))}</a>
          <span class="small muted">${Kb.esc(l.area)} · ${Kb.date(l.created_at)}</span>${Kb.chip(l.status)}</div>`).join('')
      : '<p class="empty">No listings yet. <a href="/seller/new-listing.html">Create your first one.</a></p>';
  } catch (err) {
    Kb.state(document.getElementById('recent'), 'error', err.message);
    document.getElementById('todo').innerHTML = '';
  }
});
