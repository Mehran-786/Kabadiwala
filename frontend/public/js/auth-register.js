// auth-register.js: sign-up form. Business fields appear only for businesses.
import { Kb } from './components.js';
import { api } from './api.js';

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
