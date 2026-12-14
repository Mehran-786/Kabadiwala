// seller-chat.js: chat with the chosen collector. Polls every 5 seconds for new messages.
import { Kb } from './components.js';
import { api } from './api.js';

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
