// seller-new-listing.js: map pin, item rows, photo pickers, validation, submit.
import { Kb } from './components.js';
import { api } from './api.js';

const ANGLES = [['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left side'], ['right', 'Right side'], ['gate', 'Your gate']];
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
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

  // ---------- photos ----------
  const photosBox = document.getElementById('photos');
  photosBox.innerHTML = ANGLES.map(([angle, text]) => `
    <div class="photo-slot">
      <img class="photo-preview" id="prev-${angle}" alt="" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">
      <label for="photo-${angle}">${text}</label>
      <input type="file" id="photo-${angle}" accept="image/jpeg,image/png,image/webp" data-angle="${angle}">
    </div>`).join('');
  photosBox.addEventListener('change', (e) => {
    const input = e.target;
    const file = input.files[0];
    const img = document.getElementById(`prev-${input.dataset.angle}`);
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > MAX_PHOTO_BYTES) {
      Kb.toast('Choose a JPEG, PNG or WebP photo under 5 MB', 'error');
      input.value = '';
      return;
    }
    img.src = URL.createObjectURL(file);
    img.alt = `Preview of the ${input.dataset.angle} photo`;
  });

  // ---------- weekly repeat (business only) ----------
  const repeat = document.getElementById('repeat');
  if (user.role === 'business') document.getElementById('repeat-box').classList.remove('hidden');
  repeat.addEventListener('change', () => document.getElementById('repeat-day-row').classList.toggle('hidden', !repeat.checked));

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
      const photoForm = new FormData();
      photosBox.querySelectorAll('input[type="file"]').forEach((input) => {
        if (input.files[0]) {
          photoForm.append('photos', input.files[0]);
          photoForm.append('angles', input.dataset.angle);
        }
      });
      if (photoForm.has('photos')) await api.upload(`/api/listings/${id}/photos`, photoForm);
      if (repeat.checked) {
        await api.post('/api/schedules', { weekday: Number(document.getElementById('weekday').value), template: data });
      }
      location.href = `/seller/listing.html?id=${id}&created=1`;
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.classList.remove('hidden');
      button.disabled = false;
      button.textContent = 'Post listing';
    }
  });
});
