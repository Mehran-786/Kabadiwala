// auth-login.js: log in, then go back to the page that asked for it.
// Where to go after login, by role (only same-site paths are allowed).
import { Kb } from './components.js';
import { api } from './api.js';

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
