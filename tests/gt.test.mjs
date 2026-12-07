import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeGrandTour, gtSeatForPick, gtStints } from '../js/gt-engine.js';

const owners = ['a', 'b'];
const pick = (name, uid) => ({ name, uid, key: name.toLowerCase() });
const picks = [pick('Ann', 'a'), pick('Bo', 'b'), pick('Cy', 'b'), pick('Di', 'a')];
const row = (names, n) => Array.from({ length: n }, (_, i) => names[i] || '');

test('Grand Tour drafts are a full snake', () => {
  assert.deepEqual(Array.from({ length: 8 }, (_, n) => gtSeatForPick(n)), [0, 1, 1, 0, 0, 1, 1, 0]);
});

test('stage points add up; GC and jerseys count once, as they stand now', () => {
  const stages = [
    { stage: 1, date: '2026-08-22', results: row(['Ann', 'Bo', 'Zed'], 12), gc: row(['Ann', 'Bo'], 10), points: row(['Ann'], 3), mountains: [], youth: [] },
    { stage: 2, date: '2026-08-23', results: row(['Bo', 'Di'], 12), gc: row(['Bo', 'Ann'], 10), points: row(['Bo'], 3), mountains: row(['Di'], 3), youth: [] },
  ];
  const r = computeGrandTour({ owners, picks, stages });
  // a: Ann 12 (s1) + Di 10 (s2) stage; GC Ann 2nd 35; KOM Di 12.
  // b: Bo 10 (s1) + 12 (s2) stage; GC Bo 1st 40; points Bo 12.
  assert.deepEqual(r.parts.a, { stage: 22, gc: 35, jersey: 12 });
  assert.deepEqual(r.parts.b, { stage: 22, gc: 40, jersey: 12 });
  assert.equal(r.totals.a, 69);
  assert.equal(r.leader, 'b');
  assert.equal(r.lead, 5);
  // After stage 1 the standing used stage 1's GC and jerseys.
  assert.deepEqual(r.days[0].standing, { a: 12 + 40 + 12, b: 10 + 35 });
  assert.equal(r.days[1].winner, 'b');
  assert.equal(r.stats.a.wins, 1);
  assert.equal(r.freeAgents[0].rider, 'Zed');
  assert.equal(r.standings.gc[0].owner, 'b');
});

test('a rider swapped in on a rest day takes the slot and scores from the next stage', () => {
  const moves = [{ uid: 'a', outKey: 'di', inKey: 'eve', inName: 'Eve', afterStage: 1 }];
  const stints = gtStints(picks, moves);
  assert.equal(stints.find((s) => s.key === 'eve').slot, 2);
  const stages = [
    { stage: 1, date: 'x', results: row(['Eve', 'Di'], 12), gc: [], points: [], mountains: [], youth: [] },
    { stage: 2, date: 'y', results: row(['Di', 'Eve'], 12), gc: row(['Eve'], 10), points: [], mountains: [], youth: [] },
  ];
  const r = computeGrandTour({ owners, picks, moves, stages });
  const rows = r.rosters.a;
  assert.deepEqual(rows.map((x) => [x.slot, x.rider, x.pts]), [[1, 'Ann', 0], [2, 'Di', 10], [2, 'Eve', 10 + 40]]);
  assert.equal(r.totals.a, 60);
});

test('a neutralised stage is listed but scores nothing', () => {
  const stages = [{ stage: 3, date: 'x', results: row([], 12), gc: [], points: [], mountains: [], youth: [] }];
  const r = computeGrandTour({ owners, picks, stages });
  assert.equal(r.days[0].ran, false);
  assert.equal(r.stagesDone, 0);
});

test('the example Vuelta league scores and stays close to the end', () => {
  const ex = JSON.parse(readFileSync(new URL('../data/example-vuelta.json', import.meta.url), 'utf8'));
  assert.deepEqual(ex.players.map((p) => p.name), ['You', 'Friend']);
  assert.equal(ex.picks.length, 40);
  ex.picks.forEach((p, n) => assert.equal(p.uid, gtSeatForPick(n) === 0 ? 'you' : 'friend'));
  assert.ok(!ex.picks.some((p) => p.key === 'tadej pogacar'), 'Pogačar is left out, as in a default league');
  const r = computeGrandTour({ owners: ['you', 'friend'], picks: ex.picks, moves: ex.moves, stages: ex.stages });
  assert.equal(r.days.length, 21);
  assert.equal(r.stagesDone, 20);
  assert.ok(r.totals.you > 400 && r.totals.friend > 400);
});
