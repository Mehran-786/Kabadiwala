// seller-listings.js: my listings with status filter tabs.
import { Kb } from './components.js';
import { api } from './api.js';

const GROUPS = {
  active: ['open', 'accepted', 'on_the_way', 'arrived', 'weighed', 'disputed'],
  completed: ['completed'],
  closed: ['cancelled', 'expired'],
};

document.addEventListener('DOMContentLoaded', async () => {
  const user = await Kb.init({ roles: ['household', 'business'] });
  if (!user) return;
  const box = document.getElementById('list');
  const tabs = document.querySelectorAll('.tab');
  let listings = [];
  let filter = 'active';

  function card(l) {
    const names = l.items.map((i) => Kb.material(i.material)).join(', ');
    const min = l.items.reduce((s, i) => s + i.est_min_kg, 0);
    const max = l.items.reduce((s, i) => s + i.est_max_kg, 0);
    const money = l.total_amount ? Kb.money(l.total_amount) : `${l.bid_count} bid(s)`;
    return `<article class="card listing-card">
      <div><h2><a href="/seller/listing.html?id=${l.id}">${Kb.esc(names)}</a></h2>
        <p class="small muted">${Kb.esc(l.area || l.city)} · ${Kb.date(l.created_at)} · ${l.photo_count} photo(s)</p></div>
      <div>${min} to ${max} kg</div>
      <div>${Kb.esc(money)}</div>
      <div>${Kb.chip(l.status)}</div>
    </article>`;
  }

  function render() {
    const shown = filter === 'all' ? listings : listings.filter((l) => GROUPS[filter].includes(l.status));
    box.innerHTML = shown.length ? shown.map(card).join('') : '<p class="empty">No listings here.</p>';
  }

  tabs.forEach((tab) => tab.addEventListener('click', () => {
    tabs.forEach((t) => t.setAttribute('aria-selected', String(t === tab)));
    filter = tab.dataset.filter;
    render();
  }));

  try {
    listings = await api.get('/api/listings');
    render();
  } catch (err) {
    Kb.state(box, 'error', err.message);
  }
});
