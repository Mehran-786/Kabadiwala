// admin-home.js: counts on the admin hub.
import { Kb } from './components.js';
import { api } from './api.js';

document.addEventListener('DOMContentLoaded', async () => {
  const user = await Kb.init({ roles: ['admin'] });
  if (!user) return;
  try {
    const s = await api.get('/api/admin/stats');
    document.getElementById('s-pending').textContent = s.pending_verifications;
    document.getElementById('s-disputes').textContent = s.open_disputes;
    document.getElementById('s-open').textContent = s.listings_by_status.open || 0;
    document.getElementById('s-value').textContent = Kb.money(s.completed_value);
  } catch (err) {
    Kb.state(document.getElementById('hub-error'), 'error', err.message);
  }
});
