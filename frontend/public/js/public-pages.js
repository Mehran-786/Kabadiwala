// public-pages.js: one block for each page. <body data-page="..."> picks the block.
import { Kb, api, startMotion, setIndexes, observe } from './common.js';

const page = document.body.dataset.page;

// ==================== page: home ====================
if (page === 'home') {
  // home.js: landing page. Adjusts the main button for logged-in users and fills
  // the rate ticker, the comparison bars and the material cards from /api/rates.

  const ORDER = ['copper', 'aluminium', 'iron', 'ewaste', 'plastic', 'books', 'paper', 'cardboard'];

  function fillTicker(rates) {
    const strip = document.getElementById('rate-strip');
    const items = rates.map((r) =>
      `<li>${Kb.esc(Kb.material(r.material))} <strong>${Kb.money(r.rate_per_kg)}/kg</strong></li>`).join('');
    // The list is doubled so the marquee loops without a gap; the copy is hidden from screen readers.
    strip.innerHTML = items + items.replace(/<li>/g, '<li aria-hidden="true">');
    strip.classList.add('moving');
  }

  function fillBars(rates) {
    const host = document.getElementById('rate-bars');
    const top = rates.slice(0, 5);
    const max = Math.max(...top.map((r) => Number(r.rate_per_kg)));
    host.innerHTML = top.map((r) => `
      <li><span>${Kb.esc(Kb.material(r.material))}</span>
        <span class="bar"><i></i></span>
        <strong>${Kb.money(r.rate_per_kg)}</strong></li>`).join('');
    host.querySelectorAll('.bar i').forEach((bar, i) => {
      // Square root keeps cheap materials visible next to copper.
      const pct = Math.max(6, Math.round(Math.sqrt(Number(top[i].rate_per_kg) / max) * 100));
      bar.style.setProperty('--w', `${pct}%`);
    });
  }

  function fillMaterials(rates) {
    const grid = document.getElementById('mat-grid');
    grid.innerHTML = rates.map((r, i) => `
      <li class="mat-card reveal" data-i="${i % 4}">
        <img src="/img/home/mat-${Kb.esc(r.material)}.webp" width="640" height="640" loading="lazy" alt="">
        <h3>${Kb.esc(Kb.material(r.material))}</h3>
        <p>${Kb.money(r.rate_per_kg)}/kg</p>
      </li>`).join('');
    setIndexes(grid);
    observe('#mat-grid .reveal');
  }

  document.addEventListener('DOMContentLoaded', async () => {
    startMotion();
    const user = await Kb.init();
    const cta = document.getElementById('hero-cta');
    if (user && (user.role === 'household' || user.role === 'business')) {
      cta.textContent = 'List your scrap';
      cta.href = '/seller/new-listing.html';
    } else if (user && user.role === 'admin') {
      cta.textContent = 'Open admin hub';
      cta.href = '/admin/';
    }

    try {
      const rates = (await api.get('/api/rates', { quiet: true }))
        .filter((r) => ORDER.includes(r.material))
        .sort((a, b) => ORDER.indexOf(a.material) - ORDER.indexOf(b.material));
      const copper = rates.find((r) => r.material === 'copper');
      if (copper) document.getElementById('hero-copper').textContent = `${Kb.money(copper.rate_per_kg)}/kg`;
      fillTicker(rates);
      fillBars(rates);
      fillMaterials(rates);
    } catch {
      document.getElementById('rate-strip').innerHTML = '<li>Rates are not available right now.</li>';
      document.getElementById('rate-bars').innerHTML = '<li>Rates are not available right now.</li>';
      document.getElementById('hero-copper').textContent = 'See rates page';
    }
  });
}

// ==================== page: rates ====================
if (page === 'rates') {
  // rates.js: public rates table with search, sort and a bar chart.

  document.addEventListener('DOMContentLoaded', async () => {
    await Kb.init();
    const body = document.getElementById('rates-body');
    const search = document.getElementById('search');
    const sort = document.getElementById('sort');
    let rates = [];

    function render() {
      const term = search.value.trim().toLowerCase();
      const rows = rates
        .filter((r) => Kb.material(r.material).toLowerCase().includes(term))
        .sort((a, b) => {
          if (sort.value === 'high') return b.rate_per_kg - a.rate_per_kg;
          if (sort.value === 'low') return a.rate_per_kg - b.rate_per_kg;
          return Kb.material(a.material).localeCompare(Kb.material(b.material));
        });
      body.innerHTML = rows.length
        ? rows.map((r) => `<tr><td>${Kb.esc(Kb.material(r.material))}</td>
            <td class="num rate-value">${Kb.money(r.rate_per_kg)}</td>
            <td class="num">${Kb.money(r.rate_per_kg * 10)}</td></tr>`).join('')
        : '<tr><td colspan="3" class="empty">No material matches your search.</td></tr>';
    }

    try {
      rates = await api.get('/api/rates', { quiet: true });
    } catch (err) {
      body.innerHTML = `<tr><td colspan="3"><div class="alert alert-error" role="alert">${Kb.esc(err.message)}</div></td></tr>`;
      return;
    }
    const newest = rates.reduce((a, r) => (r.created_at > a ? r.created_at : a), '');
    document.getElementById('updated').textContent = newest ? `Updated ${Kb.date(newest)}` : '';
    render();
    search.addEventListener('input', render);
    sort.addEventListener('change', render);

    const sorted = [...rates].sort((a, b) => b.rate_per_kg - a.rate_per_kg);
    new Chart(document.getElementById('rates-chart'), {
      type: 'bar',
      data: {
        labels: sorted.map((r) => Kb.material(r.material)),
        datasets: [{ label: 'Rs per kg', data: sorted.map((r) => r.rate_per_kg), backgroundColor: '#3a7f26', borderRadius: 4 }],
      },
      options: {
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { type: 'logarithmic', title: { display: true, text: 'Rs per kg (log scale)' } } },
      },
    });
  });
}

// ==================== page: auth-login ====================
if (page === 'auth-login') {
  // auth-login.js: log in, then go back to the page that asked for it.
  // Where to go after login, by role (only same-site paths are allowed).

  function homeFor(user) {
    if (user.role === 'admin') return '/admin/';
    if (user.role === 'collector') return '/';
    return '/seller/';
  }

  function safeNext() {
    const next = Kb.param('next');
    return next && next.startsWith('/') && !next.startsWith('//') ? next : null;
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const user = await Kb.init();
    if (user) {
      location.href = safeNext() || homeFor(user);
      return;
    }
    const form = document.getElementById('login-form');
    const errorBox = document.getElementById('form-error');

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorBox.classList.add('hidden');
      const email = form.email.value.trim();
      const password = form.password.value;
      if (!email || !password) {
        errorBox.textContent = 'Enter your email and password.';
        errorBox.classList.remove('hidden');
        return;
      }
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      try {
        const me = await api.post('/api/auth/login', { email, password }, { quiet: true });
        location.href = safeNext() || homeFor(me);
      } catch (err) {
        errorBox.textContent = err.message;
        errorBox.classList.remove('hidden');
        button.disabled = false;
      }
    });
  });
}

// ==================== page: auth-register ====================
if (page === 'auth-register') {
  // auth-register.js: sign-up form. Business fields appear only for businesses.

  document.addEventListener('DOMContentLoaded', async () => {
    const user = await Kb.init();
    if (user) {
      location.href = user.role === 'admin' ? '/admin/' : '/seller/';
      return;
    }
    const form = document.getElementById('register-form');
    const errorBox = document.getElementById('form-error');
    const businessFields = document.getElementById('business-fields');

    const role = () => form.querySelector('input[name="role"]:checked').value;
    function showBusinessFields() {
      businessFields.classList.toggle('hidden', role() !== 'business');
    }
    // ?role=business or ?role=collector preselects the choice.
    const wanted = Kb.param('role');
    const preset = form.querySelector(`input[name="role"][value="${wanted}"]`);
    if (preset) preset.checked = true;
    showBusinessFields();
    form.querySelectorAll('input[name="role"]').forEach((r) => r.addEventListener('change', showBusinessFields));

    function fieldError(input, message) {
      input.setAttribute('aria-invalid', 'true');
      const p = document.createElement('p');
      p.className = 'field-error';
      p.id = `${input.id}-error`;
      p.textContent = message;
      input.setAttribute('aria-describedby', p.id);
      input.after(p);
    }

    function clearErrors() {
      errorBox.classList.add('hidden');
      form.querySelectorAll('.field-error').forEach((p) => p.remove());
      form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
    }

    // Same rules as the server, checked first for quick feedback.
    function check(data) {
      const problems = [];
      if (data.full_name.length < 2) problems.push([form.full_name, 'Enter your full name']);
      if (!/^\S+@\S+\.\S+$/.test(data.email)) problems.push([form.email, 'Enter a valid email']);
      if (data.password.length < 8) problems.push([form.password, 'Password must be at least 8 characters']);
      if (data.phone && !/^[0-9+\- ]{7,20}$/.test(data.phone)) problems.push([form.phone, 'Enter a valid phone number']);
      if (data.role === 'business' && data.business_name.length < 2) problems.push([form.business_name, 'Enter the business name']);
      return problems;
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearErrors();
      const data = {
        role: role(),
        full_name: form.full_name.value.trim(),
        phone: form.phone.value.trim(),
        email: form.email.value.trim(),
        password: form.password.value,
        business_name: form.business_name.value.trim(),
        business_type: form.business_type.value,
      };
      const problems = check(data);
      if (problems.length) {
        problems.forEach(([input, msg]) => fieldError(input, msg));
        problems[0][0].focus();
        return;
      }
      if (data.role !== 'business') {
        delete data.business_name;
        delete data.business_type;
      }
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      try {
        const me = await api.post('/api/auth/register', data, { quiet: true });
        location.href = me.role === 'collector' ? '/' : '/seller/';
      } catch (err) {
        errorBox.textContent = err.message;
        errorBox.classList.remove('hidden');
        button.disabled = false;
      }
    });
  });
}

// ==================== page: styleguide ====================
if (page === 'styleguide') {
  // styleguide.js: fills the chip examples and wires the toast demo.

  document.addEventListener('DOMContentLoaded', async () => {
    await Kb.init();
    const statuses = ['open', 'accepted', 'on_the_way', 'arrived', 'weighed', 'disputed', 'completed', 'cancelled', 'expired', 'pending', 'approved', 'rejected'];
    document.getElementById('sg-chips').innerHTML = statuses.map(Kb.chip).join('');
    document.getElementById('sg-toast').addEventListener('click', () => Kb.toast('Saved. This is a toast message.'));
  });
}
