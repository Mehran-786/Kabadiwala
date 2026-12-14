// seller-listing.js: one listing: bids (choose one), items, photos, map, timeline.
import { Kb } from './components.js';
import { api } from './api.js';

document.addEventListener('DOMContentLoaded', async () => {
  const user = await Kb.init({ roles: ['household', 'business', 'admin'] });
  if (!user) return;
  const id = Kb.param('id');
  const pageState = document.getElementById('page-state');
  if (!id) {
    Kb.state(pageState, 'error', 'No listing was chosen.');
    return;
  }
  let map = null;

  function renderActions(d) {
    const l = d.listing;
    const actions = [];
    const parties = ['accepted', 'on_the_way', 'arrived', 'weighed', 'disputed', 'completed'];
    if (parties.includes(l.status)) actions.push(`<a class="btn btn-outline" href="/seller/chat.html?id=${l.id}">Chat with collector</a>`);
    if (d.is_seller && l.status === 'weighed') {
      actions.push(`<a class="btn btn-accent" href="/seller/wallet.html">Review and approve payment</a>`);
      actions.push(`<a class="btn btn-outline" href="/seller/dispute.html?id=${l.id}">Report a problem</a>`);
    }
    if (d.is_seller && ['open', 'accepted'].includes(l.status)) actions.push('<button type="button" class="btn btn-danger" id="cancel-btn">Cancel listing</button>');
    document.getElementById('actions').innerHTML = actions.join('');
    const cancel = document.getElementById('cancel-btn');
    if (cancel) {
      cancel.addEventListener('click', async () => {
        if (!confirm('Cancel this listing? Collectors will no longer see it.')) return;
        try {
          await api.post(`/api/listings/${l.id}/cancel`);
          Kb.toast('Listing cancelled.');
          load();
        } catch (err) {
          Kb.toast(err.message, 'error');
        }
      });
    }
  }

  function renderNotice(d) {
    const l = d.listing;
    let html = '';
    if (Kb.param('created')) html += '<div class="alert alert-success">Your listing is live. Nearby collectors can now bid.</div>';
    if (d.accepted_bid) {
      const a = d.accepted_bid;
      html += `<div class="alert alert-info">Chosen collector: <strong>${Kb.esc(a.collector_name)}</strong> (rating ${a.rating_count ? `${a.rating_avg} from ${a.rating_count}` : 'new'}).</div>`;
    }
    if (l.status === 'completed') html += `<div class="alert alert-success">Sold for ${Kb.money(l.total_amount)}.${d.rating ? ` You rated ${d.rating} stars.` : ' <a href="/seller/wallet.html">Rate the collector</a>.'}</div>`;
    if (d.dispute && d.dispute.status === 'open') html += '<div class="alert alert-warning">A dispute is open. Our team will review it soon.</div>';
    document.getElementById('notice').innerHTML = html;
  }

  async function renderBids(d) {
    const box = document.getElementById('bids-box');
    if (!d.is_seller) {
      box.innerHTML = '<p class="muted">Only the seller sees the bids.</p>';
      return;
    }
    let bids;
    try {
      bids = await api.get(`/api/listings/${d.listing.id}/bids`);
    } catch (err) {
      Kb.state(box, 'error', err.message);
      return;
    }
    if (!bids.length) {
      box.innerHTML = d.listing.status === 'open'
        ? '<p class="empty">No bids yet. Collectors nearby are being notified.</p>'
        : '<p class="empty">No bids were placed.</p>';
      return;
    }
    const canChoose = d.listing.status === 'open';
    box.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th scope="col">Collector</th><th scope="col">Rates per kg</th><th scope="col" class="num">Estimated total</th><th scope="col"><span class="visually-hidden">Action</span></th></tr></thead>
      <tbody>${bids.map((b, i) => `<tr class="${i === 0 ? 'bid-best' : ''}">
        <td><strong>${Kb.esc(b.collector_name)}</strong><br><span class="small muted">${b.rating_count ? `${b.rating_avg} stars (${b.rating_count})` : 'No ratings yet'}</span>
          ${b.note ? `<br><span class="small">"${Kb.esc(b.note)}"</span>` : ''}</td>
        <td class="bid-rates">${b.items.map((it) => `${Kb.esc(Kb.material(it.material))}: ${Kb.money(it.rate_per_kg)}`).join('<br>')}</td>
        <td class="num"><strong>${Kb.money(b.estimated_total)}</strong></td>
        <td>${canChoose ? `<button type="button" class="btn btn-small" data-bid="${b.id}" aria-label="Choose bid from ${Kb.esc(b.collector_name)}">Choose</button>` : Kb.chip(b.status)}</td>
      </tr>`).join('')}</tbody></table></div>`;
  }

  function renderItems(d) {
    document.getElementById('items-body').innerHTML = d.items.map((i) => `<tr>
      <td>${Kb.esc(Kb.material(i.material))}${i.label ? `<br><span class="small muted">${Kb.esc(i.label)}</span>` : ''}</td>
      <td class="num">${i.est_min_kg} to ${i.est_max_kg} kg</td>
      <td class="num">${i.accepted_rate_per_kg ? Kb.money(i.accepted_rate_per_kg) : '-'}</td>
      <td class="num">${i.final_weight_kg !== null ? Kb.kg(i.final_weight_kg) : '-'}</td></tr>`).join('');
    const gallery = document.getElementById('gallery');
    gallery.innerHTML = d.photos.length
      ? d.photos.map((p) => `<figure>${p.url ? `<a href="${Kb.esc(p.url)}" target="_blank" rel="noopener"><img src="${Kb.esc(p.url)}" alt="${Kb.esc(p.angle)} view of the scrap" loading="lazy"></a>` : '<p class="muted small">Not available</p>'}<figcaption>${Kb.esc(p.angle)}</figcaption></figure>`).join('')
      : '<p class="empty">No photos.</p>';
  }

  function renderLocation(d) {
    const loc = d.location;
    const lat = loc ? loc.lat : d.listing.approx_lat;
    const lng = loc ? loc.lng : d.listing.approx_lng;
    if (!map) {
      map = L.map('map', { scrollWheelZoom: false }).setView([lat, lng], loc ? 16 : 13);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
      L.marker([lat, lng], { title: 'Pickup point' }).addTo(map);
    }
    const rows = loc
      ? [['Address', loc.address], ['Landmark', loc.landmark], ['Gate', loc.gate_note], ['Area', `${d.listing.area}, ${d.listing.city}`]]
      : [['Area', `${d.listing.area}, ${d.listing.city}`], ['Exact pin', 'Shown after a bid is accepted']];
    document.getElementById('loc-list').innerHTML = rows.filter(([, v]) => v)
      .map(([k, v]) => `<dt>${k}</dt><dd>${Kb.esc(v)}</dd>`).join('');
  }

  function renderTimeline(d) {
    document.getElementById('timeline').innerHTML = d.events.map((e) =>
      `<li><strong>${Kb.esc(Kb.statusText(e.status))}</strong>${e.note ? ` <span class="small">${Kb.esc(e.note)}</span>` : ''}<span class="when">${Kb.date(e.created_at)}</span></li>`).join('');
  }

  async function load() {
    let d;
    try {
      d = await api.get(`/api/listings/${encodeURIComponent(id)}`);
    } catch (err) {
      Kb.state(pageState, 'error', err.message);
      return;
    }
    pageState.classList.add('hidden');
    document.getElementById('content').classList.remove('hidden');
    const l = d.listing;
    document.getElementById('title').textContent = d.items.map((i) => Kb.material(i.material)).join(', ');
    document.title = `${document.getElementById('title').textContent} | Online Kabadiwala`;
    document.getElementById('subtitle').textContent = `${l.area || ''} ${l.city || ''} · posted ${Kb.date(l.created_at)}${l.status === 'open' ? ` · bidding closes ${Kb.date(l.bidding_closes_at)}` : ''}`;
    document.getElementById('status-chip').innerHTML = Kb.chip(l.status);
    renderNotice(d);
    renderActions(d);
    renderItems(d);
    renderLocation(d);
    renderTimeline(d);
    await renderBids(d);
  }

  document.getElementById('bids-box').addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-bid]');
    if (!btn) return;
    if (!confirm('Choose this collector? The other bids will be declined and the collector will see your address.')) return;
    btn.disabled = true;
    try {
      await api.post(`/api/listings/${id}/accept-bid`, { bid_id: btn.dataset.bid });
      Kb.toast('Collector chosen. You can now chat with them.');
      await load();
    } catch (err) {
      Kb.toast(err.message, 'error');
      btn.disabled = false;
    }
  });

  load();
});
