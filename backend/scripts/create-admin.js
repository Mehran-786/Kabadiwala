import crypto from 'node:crypto';
import { loadConfig, assertConfig } from '../src/config/env.js';
import { createStore } from '../src/lib/store.js';

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : null;
}

async function createOrPromoteAdmin({ email, password, name } = {}) {
  const finalEmail = email || process.env.ADMIN_EMAIL;
  const finalPassword = password || process.env.ADMIN_PASSWORD;
  const finalName = name || process.env.ADMIN_NAME || 'Administrator';
  if (!finalEmail || !finalPassword) throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD are required');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(finalEmail)) throw new Error('Admin email is invalid');
  if (String(finalPassword).length < 12) throw new Error('Admin password must be at least 12 characters');

  const config = loadConfig();
  assertConfig(config);
  const store = createStore(config);
  await store.ready();
  const existing = await store.repos.users.findByEmail(finalEmail);
  if (existing) {
    await store.repos.users.updateById(existing.id, {
      role: 'admin',
      verification_status: 'approved',
      full_name: existing.full_name || finalName,
    });
  } else {
    const user = await store.auth.insertAdmin
      ? await store.auth.insertAdmin(finalEmail, finalPassword, { full_name: finalName })
      : await store.auth.signUp(finalEmail, finalPassword, { full_name: finalName, role: 'household' });
    await store.repos.users.updateById(user.user ? user.user.id : user.id, {
      role: 'admin',
      verification_status: 'approved',
      full_name: finalName,
    });
  }
  await store.close();
  return true;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).href) {
  createOrPromoteAdmin({
    email: arg('email'),
    password: arg('password'),
    name: arg('name'),
  }).then(() => console.log('Admin account is ready')).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

export { createOrPromoteAdmin };
