// client-format.test.js: the pure helpers behind the React pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { barPercent, filterAndSortRates, splitAction, errorShare, money } from '../client/src/lib/format.js';

const rates = [
  { material: 'iron', rate_per_kg: 90 },
  { material: 'copper', rate_per_kg: 1500 },
  { material: 'paper', rate_per_kg: 25 },
];

test('barPercent clamps and rounds', () => {
  assert.equal(barPercent(50, 200), 25);
  assert.equal(barPercent(5, 0), 0);
  assert.equal(barPercent(500, 200), 100);
});

test('filterAndSortRates searches and sorts', () => {
  assert.deepEqual(filterAndSortRates(rates, 'cop', 'name').map((r) => r.material), ['copper']);
  assert.deepEqual(filterAndSortRates(rates, '', 'high').map((r) => r.material), ['copper', 'iron', 'paper']);
  assert.deepEqual(filterAndSortRates(rates, '', 'low').map((r) => r.material), ['paper', 'iron', 'copper']);
  assert.deepEqual(filterAndSortRates(rates, '', 'name').map((r) => r.material), ['copper', 'iron', 'paper']);
  assert.deepEqual(filterAndSortRates(rates, 'zzz', 'name'), []);
});

test('splitAction, errorShare and money', () => {
  assert.deepEqual(splitAction('POST /api/x'), { method: 'POST', path: '/api/x' });
  assert.equal(errorShare(1, 4), 25);
  assert.equal(errorShare(0, 0), 0);
  assert.match(money(1500), /^Rs 1,500/);
});
