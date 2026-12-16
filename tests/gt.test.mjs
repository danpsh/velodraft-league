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

// ----- Grand Tour leagues: calendar and swaps (js/gt-model.js) -----
import {
  gtCalendar, draftWindowState, openRestDay, racePhase, stagesSoFar,
  buildRestSwap, buildInjuryRequest, buildInjuryApprove, injuryProblem, outOfRace,
} from '../js/gt-model.js';

test('Grand Tour calendar: draft window, rest days and race phase', () => {
  const at = (iso) => Date.parse(iso);
  assert.equal(draftWindowState('giro', at('2027-05-04T23:00:00Z')), 'soon');
  assert.equal(draftWindowState('giro', at('2027-05-05T00:00:00Z')), 'open');
  assert.equal(draftWindowState('giro', at('2027-05-08T09:59:00Z')), 'open');
  assert.equal(draftWindowState('giro', at('2027-05-08T10:00:00Z')), 'closed');
  assert.equal(gtCalendar('tour').rests.length, 3);
  assert.equal(gtCalendar('tour').rests[0].afterStage, 3);
  assert.equal(openRestDay('vuelta', at('2027-09-12T19:00:00Z')), null);
  assert.equal(openRestDay('vuelta', at('2027-09-12T21:00:00Z')).id, 'rest1');
  assert.equal(openRestDay('vuelta', at('2027-09-14T09:59:00Z')).afterStage, 9);
  assert.equal(openRestDay('vuelta', at('2027-09-14T10:00:00Z')), null);
  assert.equal(racePhase('vuelta', at('2027-09-15T12:00:00Z')), 'on');
  assert.equal(racePhase('vuelta', at('2027-09-27T00:00:00Z')), 'after');
});

test('stages show once their day is over', () => {
  const stages = [{ stage: 1, date: '2027-09-04' }, { stage: 2, date: '2027-09-05' }];
  assert.equal(stagesSoFar(stages, Date.parse('2027-09-05T12:00:00Z')).length, 1);
  assert.equal(stagesSoFar(stages, Date.parse('2027-09-05T19:00:00Z')).length, 2);
});

test('rest-day swap and injury swap documents', () => {
  const picks = [
    { key: 'a1', name: 'A1', uid: 'a' }, { key: 'b1', name: 'B1', uid: 'b' },
    { key: 'b2', name: 'B2', uid: 'b' }, { key: 'a2', name: 'A2', uid: 'a' },
  ];
  const draft = { status: 'done', picks, keys: picks.map((p) => p.key) };
  const league = { memberIds: ['a', 'b'], excluded: [] };
  const rest = { id: 'rest1', afterStage: 9 };
  const t1 = buildRestSwap({ game: 'vuelta', draft, transfers: null, uid: 'a', out: { key: 'a1' }, incoming: { name: 'Free One' }, rest, first: 'a', now: 1 });
  assert.deepEqual(t1.moves[0], { uid: 'a', window: 'rest1', outKey: 'a1', outName: 'A1', outPick: 0, inKey: 'free one', inName: 'Free One', afterStage: 9 });
  assert.equal(t1.lastAfter, 9);
  assert.equal(t1.injury, null);
  const ask = buildInjuryRequest({ game: 'vuelta', draft, transfers: t1, uid: 'b', out: { key: 'b2' }, incoming: { name: 'Fresh' }, afterStage: 12, now: 2 });
  const t2 = { ...t1, ...ask };
  assert.equal(t2.injury.by, 'b');
  assert.equal(injuryProblem({ game: 'vuelta', draft, transfers: t2, league, uid: 'a', out: { key: 'a2' }, incoming: { name: 'X' }, afterStage: 12, now: Date.parse('2027-09-17T20:00:00Z') }),
    'There is already an injury swap waiting for approval.');
  const t3 = { ...t2, ...buildInjuryApprove({ draft, transfers: t2, now: 3 }) };
  assert.equal(t3.moves[1].window, 'injury');
  assert.equal(t3.held.fresh, 'b');
  assert.ok(t3.dropped.includes('b2'));
  assert.ok(outOfRace(t3).has('b2'));
});

test('a longer or shorter form of a rostered name scores for that rider', () => {
  const picks = [{ key: 'derek gee', name: 'Derek Gee', uid: 'a' }, { key: 'b one', name: 'B One', uid: 'b' }];
  const stages = [{ stage: 1, date: '2027-09-04', results: ['Derek Gee-West', 'B One'], gc: ['Derek Gee-West'], points: [], mountains: [], youth: [] }];
  const r = computeGrandTour({ owners: ['a', 'b'], picks, moves: [], stages });
  assert.equal(r.totals.a, 12 + 40);
  assert.equal(r.totals.b, 10);
});

test('riders the feed lists as out of the race, first time only', async () => {
  const { leftRace } = await import('../js/gt-model.js');
  const out = leftRace([
    { stage: 19, out: [{ name: 'Stefan Küng', status: 'DNS' }, { name: 'Paul Double', status: 'DNF' }] },
    { stage: 2, out: [{ name: 'Sergio Chumil', status: 'DNF' }] },
    { stage: 20, out: [{ name: 'Stefan Kung', status: 'DNS' }] },
  ]);
  assert.deepEqual(out.get('stefan kung'), { name: 'Stefan Küng', status: 'DNS', stage: 19 });
  assert.equal(out.get('sergio chumil').stage, 2);
  assert.equal(out.size, 3);
});
