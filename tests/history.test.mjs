// The draft room's UCI-points-by-season card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { riderHistory } from '../js/uci-history.js';

const seasons = [
  { season: 2025, riders: [{ rank: 1, name: 'Tadej Pogačar', points: 11000 }, { rank: 2, name: 'Joao Almeida', points: 4331.4 }] },
  { season: 2026, riders: [{ rank: 1, name: 'Tadej Pogačar', points: 9331.75 }, { rank: 3, name: 'Isaac Del Toro', points: 5606.46 }] },
];

test('newest season first, points rounded, rank kept', () => {
  assert.deepEqual(riderHistory(seasons, 'Tadej Pogačar'), [
    { season: 2026, points: 9332, rank: 1, listed: 2 },
    { season: 2025, points: 11000, rank: 1, listed: 2 },
  ]);
});

test('a season without the rider says how deep its list goes', () => {
  const rows = riderHistory(seasons, 'Isaac Del Toro');
  assert.equal(rows[0].points, 5606);
  assert.deepEqual(rows[1], { season: 2025, points: null, rank: null, listed: 2 });
});

test('the same rider under a longer name and without accents', () => {
  assert.equal(riderHistory(seasons, 'João Almeida')[1].points, 4331);
  assert.equal(riderHistory(seasons, 'Isaac del Toro Romero')[0].points, 5606);
});
