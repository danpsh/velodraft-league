// The UCI Points League: name linking, scoring, and LRCP's tracked league.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { linkRiders, scoreUci, fmtPoints, UCI_PICKS_EACH } from '../js/uci-engine.js';
import { norm } from '../js/annual-engine.js';
import { PICKS_EACH, totalPicks } from '../js/draft-model.js';

const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const players = [{ uid: 'a', name: 'A', slot: 0 }, { uid: 'b', name: 'B', slot: 1 }];

test('drafted names link to the ranking: long forms, short first names, accents', () => {
  const ranking = [
    { name: 'Isaac Del Toro', team: 'UAE', points: 10 }, { name: 'Tom Pidcock', team: 'Q36.5', points: 9 },
    { name: 'Jonas Vingegaard', team: 'Visma', points: 8 }, { name: 'Afonso Eulálio', team: 'Bahrain', points: 7 },
  ];
  const linked = linkRiders(['Isaac del Toro Romero', 'Thomas Pidcock', 'Jonas Vingegaard Hansen', 'Afonso Oliveira Eulalio', 'Nobody Here'], ranking);
  assert.equal(linked.get(norm('Isaac del Toro Romero')).name, 'Isaac Del Toro');
  assert.equal(linked.get(norm('Thomas Pidcock')).name, 'Tom Pidcock');
  assert.equal(linked.get(norm('Jonas Vingegaard Hansen')).name, 'Jonas Vingegaard');
  assert.equal(linked.get(norm('Afonso Oliveira Eulalio')).name, 'Afonso Eulálio');
  assert.equal(linked.has(norm('Nobody Here')), false);
});

test('scores add every rider\'s points, with the gap at each weekly refresh', () => {
  const picks = [
    { key: 'x', name: 'Rider One', uid: 'a' }, { key: 'y', name: 'Rider Two', uid: 'b' },
    { key: 'z', name: 'Rider Three', uid: 'b' }, { key: 'w', name: 'Cristian Spelled', match: 'Christian Spelled', uid: 'a' },
  ];
  const ranking = {
    season: 2027, updated: '2027-02-01T20:00Z', dates: ['2027-01-21', '2027-01-28'],
    riders: [
      { name: 'Rider One', team: 'T1', points: 100.5, w: [40, 100.5] },
      { name: 'Rider Two', team: 'T2', points: 60, w: [60, 60] },
      { name: 'Rider Three', team: 'T3', points: 30.25, w: [0, 30.25] },
      { name: 'Christian Spelled', team: 'T4', points: 5, w: [5, 5] },
    ],
  };
  const s = scoreUci({ players, picks, ranking });
  assert.deepEqual(s.totals, { a: 105.5, b: 90.25 });
  assert.equal(s.leader, 'a');
  assert.equal(s.lead, 15.25);
  assert.deepEqual(s.weeks, [{ date: '2027-01-21', totals: { a: 45, b: 60 } }, { date: '2027-01-28', totals: { a: 105.5, b: 90.25 } }]);
  assert.equal(s.rosters.a[0].name, 'Rider One');
  assert.equal(s.rosters.a[1].as, 'Christian Spelled');
  assert.equal(s.top[0].points, 100.5);
  // Before the first refresh everyone is on zero and nobody leads.
  const none = scoreUci({ players, picks, ranking: null });
  assert.deepEqual(none.totals, { a: 0, b: 0 });
  assert.equal(none.leader, null);
  assert.equal(fmtPoints(1234.5), '1,234.5');
});

test('a UCI draft is 30 riders each', () => {
  assert.equal(PICKS_EACH.uci, UCI_PICKS_EACH);
  assert.equal(totalPicks('uci'), 60);
});

test('LRCP\'s league: 60 picks in snake order, every rider on last season\'s ranking', () => {
  const lrcp = json('data/tracked/lrcp-2027.json');
  assert.equal(lrcp.picks.length, 60);
  assert.deepEqual(lrcp.picks.map((p) => p.pick), Array.from({ length: 60 }, (_, i) => i + 1));
  const snake = (n) => ((n % 4 === 0 || n % 4 === 3) ? 'patrick' : 'benji');
  lrcp.picks.forEach((p, i) => assert.equal(p.uid, snake(i), `pick ${p.pick}`));
  const last = json('data/uci-2026.json');
  assert.equal(last.riders.length, 300);
  assert.ok(last.riders.every((r, i) => r.rank === i + 1 && r.name && r.team && r.points > 0));
  const linked = linkRiders(lrcp.picks.map((p) => p.match || p.name), last.riders);
  const missing = lrcp.picks.filter((p) => !linked.has(norm(p.match || p.name))).map((p) => p.name);
  assert.deepEqual(missing, []);
});

test('the same rider cannot be drafted twice under a longer or shorter name', async () => {
  const { pickProblem } = await import('../js/draft-model.js');
  const league = { memberIds: ['a', 'b'] };
  const draft = {
    status: 'live', total: 60, firstUid: 'a', order: 'alternate',
    picks: [{ key: 'daniel felipe martinez', name: 'Daniel Felipe Martínez', uid: 'a' }],
    keys: ['daniel felipe martinez'],
  };
  assert.match(pickProblem(draft, league, 'b', { name: 'Daniel Martínez' }), /already been drafted, as Daniel Felipe Martínez/);
  // Different riders with the same surname are still fine.
  assert.equal(pickProblem(draft, league, 'b', { name: 'Lenny Martinez' }), null);
});
