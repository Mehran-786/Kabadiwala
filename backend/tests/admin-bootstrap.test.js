import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrPromoteAdmin } from '../scripts/create-admin.js';

test('create-admin rejects weak passwords', async () => {
  await assert.rejects(
    createOrPromoteAdmin({ email: 'weak@test.local', password: 'short', name: 'Weak' }),
    /at least 12 characters/,
  );
});
