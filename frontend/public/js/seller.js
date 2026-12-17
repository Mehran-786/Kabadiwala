// seller.js: one block for each page. <body data-page="..."> picks the block.
import { Kb, api } from './common.js';

const page = document.body.dataset.page;

// ==================== page: seller-home ====================
if (page === 'seller-home') {
  // seller-home.js: seller dashboard with totals, to-do items and recent listings.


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
}

// ==================== page: seller-listings ====================
if (page === 'seller-listings') {
  // seller-listings.js: my listings with status filter tabs.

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
          <p class="small muted">${Kb.esc(l.area || l.city)} · ${Kb.date(l.created_at)}</p></div>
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
}

// ==================== page: seller-new-listing ====================
if (page === 'seller-new-listing') {
  // seller-new-listing.js: map pin, item rows, validation, submit.

  const LAHORE = [31.5204, 74.3587];

  document.addEventListener('DOMContentLoaded', async () => {
    const user = await Kb.init({ roles: ['household', 'business'] });
    if (!user) return;
    const form = document.getElementById('listing-form');
    const errorBox = document.getElementById('form-error');
    if (user.verification_status !== 'approved') {
      form.classList.add('hidden');
      errorBox.className = 'alert alert-warning';
      errorBox.textContent = 'Your business account is waiting for approval. You can list scrap once it is approved.';
      return;
    }

    // ---------- map ----------
    const pin = { lat: LAHORE[0], lng: LAHORE[1], accuracy: null };
    const map = L.map('map').setView(LAHORE, 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    const marker = L.marker(LAHORE, { draggable: true, keyboard: true, title: 'Pickup point' }).addTo(map);
    let circle = null;
    const pinText = document.getElementById('pin-text');
    function showPin() {
      pinText.textContent = `Pin: ${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}${pin.accuracy ? ` (accuracy about ${Math.round(pin.accuracy)} m)` : ''}`;
    }
    function movePin(lat, lng, accuracy = null) {
      Object.assign(pin, { lat, lng, accuracy });
      marker.setLatLng([lat, lng]);
      if (circle) circle.remove();
      circle = accuracy ? L.circle([lat, lng], { radius: accuracy, color: '#3a7f26', weight: 1 }).addTo(map) : null;
      showPin();
    }
    marker.on('dragend', () => {
      const p = marker.getLatLng();
      movePin(p.lat, p.lng);
    });
    map.on('click', (e) => movePin(e.latlng.lat, e.latlng.lng));
    showPin();

    const locateStatus = document.getElementById('locate-status');
    document.getElementById('locate-btn').addEventListener('click', () => {
      if (!navigator.geolocation) {
        locateStatus.textContent = 'Your browser cannot share location. Drag the pin instead.';
        return;
      }
      locateStatus.textContent = 'Finding you…';
      navigator.geolocation.getCurrentPosition((pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        movePin(latitude, longitude, accuracy);
        map.setView([latitude, longitude], 17);
        locateStatus.textContent = accuracy > 50
          ? `Found you within ${Math.round(accuracy)} m. Please drag the pin to your exact gate.`
          : `Found you within ${Math.round(accuracy)} m.`;
      }, () => {
        locateStatus.textContent = 'Location was blocked or unavailable. Drag the pin instead.';
      }, { enableHighAccuracy: true, timeout: 10000 });
    });

    // ---------- items ----------
    const itemsBox = document.getElementById('items');
    const template = document.getElementById('item-template');
    let rowCount = 0;
    function addItem() {
      rowCount += 1;
      const row = template.content.firstElementChild.cloneNode(true);
      const select = row.querySelector('.i-material');
      select.innerHTML = Object.entries(Kb.MATERIALS).map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
      // Give every input its own id so each label is linked to it.
      row.querySelectorAll('.form-row').forEach((fr) => {
        const input = fr.querySelector('input, select');
        input.id = `${input.className}-${rowCount}`;
        fr.querySelector('label').htmlFor = input.id;
      });
      row.querySelector('.i-remove').addEventListener('click', () => {
        if (itemsBox.children.length > 1) row.remove();
      });
      itemsBox.appendChild(row);
    }
    document.getElementById('add-item').addEventListener('click', () => {
      if (itemsBox.children.length < 8) addItem();
    });
    addItem();

    // ---------- submit ----------
    function readForm() {
      const items = [...itemsBox.children].map((row) => ({
        material: row.querySelector('.i-material').value,
        label: row.querySelector('.i-label').value.trim(),
        est_min_kg: Number(row.querySelector('.i-min').value),
        est_max_kg: Number(row.querySelector('.i-max').value),
        minInput: row.querySelector('.i-min'),
        maxInput: row.querySelector('.i-max'),
      }));
      return {
        items,
        lat: pin.lat,
        lng: pin.lng,
        accuracy_m: pin.accuracy,
        address: form.address.value.trim(),
        area: form.area.value.trim(),
        city: form.city.value.trim(),
        landmark: form.landmark.value.trim(),
        gate_note: form.gate_note.value.trim(),
      };
    }

    function validate(data) {
      form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
      const problems = [];
      if (data.address.length < 5) {
        form.address.setAttribute('aria-invalid', 'true');
        problems.push('Enter the full address.');
      }
      const seen = new Set();
      for (const item of data.items) {
        if (seen.has(item.material)) problems.push(`${Kb.material(item.material)} is listed twice.`);
        seen.add(item.material);
        if (!(item.est_max_kg > 0) || item.minInput.value === '' || item.est_min_kg < 0 || item.est_max_kg < item.est_min_kg) {
          item.minInput.setAttribute('aria-invalid', 'true');
          item.maxInput.setAttribute('aria-invalid', 'true');
          problems.push(`Check the weight range for ${Kb.material(item.material)} (max must be at least min).`);
        }
      }
      return problems;
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorBox.classList.add('hidden');
      const data = readForm();
      const problems = validate(data);
      if (problems.length) {
        errorBox.innerHTML = `<ul>${problems.map((p) => `<li>${Kb.esc(p)}</li>`).join('')}</ul>`;
        errorBox.classList.remove('hidden');
        errorBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      data.items = data.items.map(({ minInput, maxInput, ...rest }) => rest);
      const button = document.getElementById('submit-btn');
      button.disabled = true;
      button.textContent = 'Posting…';
      try {
        const { id } = await api.post('/api/listings', data);
        location.href = `/seller/listing.html?id=${id}&created=1`;
      } catch (err) {
        errorBox.textContent = err.message;
        errorBox.classList.remove('hidden');
        button.disabled = false;
        button.textContent = 'Post listing';
      }
    });
  });
}

// ==================== page: seller-listing ====================
if (page === 'seller-listing') {
  // seller-listing.js: one listing: bids (choose one), items, map, timeline.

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
}

// ==================== page: seller-wallet ====================
if (page === 'seller-wallet') {
  // seller-wallet.js: balance, approve weighed listings, rate collectors, withdraw, history.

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
}

// ==================== page: seller-history ====================
if (page === 'seller-history') {
  // seller-history.js: totals and charts from /api/seller/stats.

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
}

// ==================== page: seller-chat ====================
if (page === 'seller-chat') {
  // seller-chat.js: chat with the chosen collector. Polls every 5 seconds for new messages.

  const POLL_MS = 5000;

  document.addEventListener('DOMContentLoaded', async () => {
    const user = await Kb.init({ roles: ['household', 'business', 'admin'] });
    if (!user) return;
    const id = Kb.param('id');
    const list = document.getElementById('messages');
    const errorBox = document.getElementById('chat-error');
    const form = document.getElementById('chat-form');
    document.getElementById('back-link').href = `/seller/listing.html?id=${encodeURIComponent(id || '')}`;
    let lastId = 0;
    let first = true;

    function add(m) {
      const li = document.createElement('li');
      li.className = `msg${m.mine ? ' msg-mine' : ''}`;
      li.innerHTML = `${Kb.esc(m.body)}<span class="meta">${m.mine ? 'You' : Kb.esc(m.sender_name)} · ${Kb.date(m.created_at)}</span>`;
      list.appendChild(li);
      lastId = Math.max(lastId, m.id);
    }

    async function poll() {
      try {
        const msgs = await api.get(`/api/listings/${encodeURIComponent(id)}/messages?after=${lastId}`);
        if (first) {
          list.innerHTML = msgs.length ? '' : '<li class="empty" id="no-msgs">No messages yet. Say salam!</li>';
          first = false;
        }
        if (msgs.length) {
          const empty = document.getElementById('no-msgs');
          if (empty) empty.remove();
          msgs.forEach(add);
          list.scrollTop = list.scrollHeight;
        }
        errorBox.innerHTML = '';
        return true;
      } catch (err) {
        Kb.state(errorBox, 'error', err.message);
        if (first) list.innerHTML = '';
        return err.status !== 403 && err.status !== 400;
      }
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const input = document.getElementById('body');
      const text = input.value.trim();
      if (!text) return;
      input.disabled = true;
      try {
        await api.post(`/api/listings/${encodeURIComponent(id)}/messages`, { body: text });
        input.value = '';
        await poll();
      } catch (err) {
        Kb.toast(err.message, 'error');
      } finally {
        input.disabled = false;
        input.focus();
      }
    });

    if (!id) {
      Kb.state(errorBox, 'error', 'No listing was chosen.');
      return;
    }
    if (user.role === 'admin') form.classList.add('hidden');
    const keepPolling = await poll();
    if (keepPolling) setInterval(poll, POLL_MS);
    else form.classList.add('hidden');
  });
}

// ==================== page: seller-dispute ====================
if (page === 'seller-dispute') {
  // seller-dispute.js: raise a dispute on a weighed listing.

  document.addEventListener('DOMContentLoaded', async () => {
    const user = await Kb.init({ roles: ['household', 'business'] });
    if (!user) return;
    const id = Kb.param('id');
    const summary = document.getElementById('summary');
    const form = document.getElementById('dispute-form');
    const errorBox = document.getElementById('form-error');

    let d;
    try {
      d = await api.get(`/api/listings/${encodeURIComponent(id || '')}`);
    } catch (err) {
      Kb.state(summary, 'error', err.message);
      return;
    }
    const l = d.listing;
    summary.innerHTML = `<p>${Kb.chip(l.status)} ${Kb.esc(d.items.map((i) => Kb.material(i.material)).join(', '))}</p>
      <ul>${d.items.map((i) => `<li>${Kb.esc(Kb.material(i.material))}: estimated ${i.est_min_kg} to ${i.est_max_kg} kg, weighed ${i.final_weight_kg ?? '-'} kg</li>`).join('')}</ul>
      <p class="summary-total">Total: ${Kb.money(l.total_amount)}</p>`;

    if (l.status !== 'weighed') {
      const why = l.status === 'disputed' ? 'A dispute is already open for this listing. Our team will contact you.' : 'You can report a problem only after the collector has weighed the scrap and before you approve payment.';
      summary.insertAdjacentHTML('beforeend', `<div class="alert alert-info">${Kb.esc(why)}</div>`);
      return;
    }
    form.classList.remove('hidden');

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const reason = document.getElementById('reason');
      errorBox.classList.add('hidden');
      if (reason.value.trim().length < 10) {
        reason.setAttribute('aria-invalid', 'true');
        errorBox.textContent = 'Please describe the problem in at least 10 characters.';
        errorBox.classList.remove('hidden');
        reason.focus();
        return;
      }
      try {
        await api.post('/api/disputes', { listing_id: id, reason: reason.value.trim() });
        location.href = `/seller/listing.html?id=${id}`;
      } catch (err) {
        errorBox.textContent = err.message;
        errorBox.classList.remove('hidden');
      }
    });
  });
}
