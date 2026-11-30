// Tests for Annual scoring and the draft helpers. Run with: npm test
// The scoring test replays the whole 2026 season from the original site's
// spreadsheets and checks the totals the original engine produced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readSheets, readFirstSheet, rowsToObjects } from '../js/xlsx.js';
import {
  computeAnnual, scoreResults, riderTotals, parseDate, norm, ANNUAL_TIER,
} from '../js/annual-engine.js';
import {
  seatForPick, pickerFor, totalPicks, buildLobby, buildPick, pickProblem,
  describeDraft, entriesFromDraft, flipCoin, riderKey,
  undoProblem, buildUndoRequest, buildUndoClear, buildUndoApprove,
} from '../js/draft-model.js';

const buffer = (path) => { const b = readFileSync(path); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const config = await readSheets(buffer('tests/fixtures/annual-2026-config.xlsx'));
const schedule = rowsToObjects(config.Schedule);
const results = rowsToObjects(await readFirstSheet(buffer('tests/fixtures/annual-2026-results.xlsx')));
const roster2026 = rowsToObjects(config.Riders).map((r) => ({
  name: r.rider_name, owner: r.owner, add: parseDate(r.add_date), drop: parseDate(r.drop_date), replaces: r.replacement_for,
}));

test('spreadsheets are read: 60 races, 197 result rows, 78 roster rows', () => {
  assert.equal(schedule.length, 60);
  assert.equal(results.length, 197);
  assert.equal(roster2026.length, 78);
  assert.equal(schedule[0].race_name, 'Santos Tour Down Under');
  assert.equal(results[0]['1st'], 'Samuel Watson');
});

test('the 2026 season scores exactly as the original engine scored it', () => {
  const data = computeAnnual({ owners: ['Daniel', 'Tanner'], entries: roster2026, schedule, results, defaultYear: 2026 });
  assert.deepEqual(data.totals, { Daniel: 4630, Tanner: 4908 });
  assert.equal(data.leader, 'Tanner');
  assert.equal(data.lead, 278);
  assert.equal(data.races, 60);
  assert.equal(data.lastDate, 'Oct 14');
  assert.deepEqual(data.stats, {
    Daniel: { wins: 57, podiums: 147, top10: 346 },
    Tanner: { wins: 57, podiums: 158, top10: 351 },
  });
  assert.deepEqual(data.tiers[0], { label: 'Picks 1–5', pts: { Daniel: 1184, Tanner: 1278 } });
  assert.equal(data.history.length, 697);
  // Rosters: 30 base riders each plus 9 replacements, and they add up.
  for (const owner of data.owners) {
    assert.equal(data.rosters[owner].filter((r) => !r.isSub).length, 30);
    assert.equal(data.rosters[owner].filter((r) => r.isSub).length, 9);
    assert.equal(data.rosters[owner].reduce((sum, r) => sum + r.pts, 0), data.totals[owner]);
    assert.equal(data.tiers.reduce((sum, t) => sum + t.pts[owner], 0), data.totals[owner]);
  }
  assert.deepEqual(data.rosters.Daniel[2], { slot: 3, rider: 'Remco Evenepoel', pts: 484, isSub: false, dropped: false, replaces: '' });
  assert.deepEqual(data.freeAgents[0], { rank: 1, rider: 'Tadej Pogačar', pts: 621 });
  assert.equal(data.calendar.filter((c) => c.scored).length, 60);
});

test('points follow the tier tables and name matching ignores accents and hyphens', () => {
  assert.equal(ANNUAL_TIER['Tier 1'][1], 30);
  assert.equal(ANNUAL_TIER['Tier 2'][1], 20);
  assert.equal(ANNUAL_TIER['Tier 3'][10], 1);
  assert.equal(norm('Tadej Pogačar'), 'tadej pogacar');
  assert.equal(norm('Jean-Luc Élan'), 'jean luc elan');
  const finishes = scoreResults(
    [{ race_name: 'Big One', tier: 'Tier 1' }, { race_name: 'Small One', tier: 'Tier 3' }],
    [{ Date: '3/21/2027', 'Race Name': 'Big One', Stage: 'One day race', '1st': 'A Rider', '2nd': 'B Rider' },
      { Date: '3/22/2027', 'Race Name': 'Small One', Stage: 'One day race', '1st': 'B Rider', '10th': 'A Rider' },
      { Date: '3/23/2027', 'Race Name': 'Unknown Race', Stage: '', '1st': 'A Rider' }]);
  const totals = Object.fromEntries(riderTotals(finishes).map((r) => [r.rider, r.pts]));
  assert.deepEqual(totals, { 'A Rider': 31, 'B Rider': 37 });
});

test('a result only counts while the rider is on the roster', () => {
  const sched = [{ race_name: 'Race', tier: 'Tier 2' }];
  const res = [
    { Date: '2/1/2027', 'Race Name': 'Race', Stage: 'Stage 1', '1st': 'Swapped Out', '2nd': 'Swapped In' },
    { Date: '6/1/2027', 'Race Name': 'Race', Stage: 'Stage 2', '1st': 'Swapped Out', '2nd': 'Swapped In' },
  ];
  const data = computeAnnual({
    owners: ['a', 'b'],
    entries: [
      { name: 'Swapped Out', owner: 'a', drop: parseDate('5/5/2027') },
      { name: 'Swapped In', owner: 'a', add: parseDate('5/5/2027'), replaces: 'Swapped Out' },
    ],
    schedule: sched, results: res,
  });
  assert.equal(data.totals.a, 20 + 18); // the win before the swap, second place after it
  assert.equal(data.totals.b, 0);
  assert.equal(data.leader, 'a');
  assert.deepEqual(data.rosters.a.map((r) => [r.slot, r.rider, r.pts, r.isSub]), [[1, 'Swapped Out', 20, false], [1, 'Swapped In', 18, true]]);
});

test('with no results everything is zero and nobody leads', () => {
  const data = computeAnnual({ owners: ['a', 'b'], entries: [{ name: 'X', owner: 'a' }], schedule, results: [] });
  assert.deepEqual(data.totals, { a: 0, b: 0 });
  assert.equal(data.leader, null);
  assert.equal(data.races, 0);
  assert.equal(data.calendar.length, 60);
});

test('draft order: first player once, other twice, then alternating, 30 each', () => {
  const total = totalPicks('annual');
  assert.equal(total, 60);
  const seats = Array.from({ length: total }, (_, n) => seatForPick(n));
  assert.deepEqual(seats.slice(0, 8), [0, 1, 1, 0, 1, 0, 1, 0]);
  assert.equal(seats.filter((s) => s === 0).length, 30);
  assert.equal(seats.filter((s) => s === 1).length, 30);
  assert.equal(pickerFor(0, 'tan', ['dan', 'tan']), 'tan');
  assert.equal(pickerFor(1, 'tan', ['dan', 'tan']), 'dan');
  assert.equal(pickerFor(0, null, ['dan', 'tan']), null);
  assert.equal(flipCoin(['dan', 'tan'], () => 0.1), 'dan');
  assert.equal(flipCoin(['dan', 'tan'], () => 0.9), 'tan');
});

test('picks build up a draft, refuse repeats and wrong turns, and finish it', () => {
  const league = { memberIds: ['dan', 'tan'] };
  let draft = { ...buildLobby({ gameId: 'annual', firstUid: 'dan', uid: 'dan', now: 0 }), status: 'live' };
  assert.equal(pickProblem(draft, league, 'tan', { name: 'A' }), 'It is not your pick.');
  assert.equal(pickProblem(draft, league, 'dan', { name: '  ' }), 'Choose a rider.');
  draft = { ...draft, ...buildPick(draft, { uid: 'dan', rider: { name: ' Tadej  Pogačar ' }, now: 0 }) };
  assert.deepEqual(draft.picks, [{ key: 'tadej pogacar', name: 'Tadej Pogačar', uid: 'dan' }]);
  assert.match(pickProblem(draft, league, 'tan', { name: 'Tadej Pogacar' }), /already been drafted/);
  assert.equal(riderKey('Tadej Pogačar'), 'tadej pogacar');
  for (let n = 1; n < 60; n += 1) {
    const uid = pickerFor(n, 'dan', league.memberIds);
    assert.equal(pickProblem(draft, league, uid, { name: `Rider ${n}` }), null);
    draft = { ...draft, ...buildPick(draft, { uid, rider: { name: `Rider ${n}` }, now: 0 }) };
  }
  assert.equal(draft.status, 'done');
  const view = describeDraft(draft, league, 'dan');
  assert.equal(view.rosters.dan.length, 30);
  assert.equal(view.rosters.tan.length, 30);
  assert.equal(view.onClock, null);
  assert.equal(view.log[0].overall, 60);
  assert.equal(entriesFromDraft(draft).length, 60);
  assert.equal(pickProblem(draft, league, 'dan', { name: 'Late' }), 'The draft is not running.');
});

test('a rider the league left out cannot be drafted, however the name is typed', () => {
  const league = { memberIds: ['dan', 'tan'], excluded: ['tadej pogacar'] };
  const draft = { ...buildLobby({ gameId: 'annual', firstUid: 'dan', uid: 'dan', now: 0 }), status: 'live' };
  assert.match(pickProblem(draft, league, 'dan', { name: 'Tadej Pogačar' }), /left out of this league/);
  assert.match(pickProblem(draft, league, 'dan', { name: 'tadej  POGACAR' }), /left out of this league/);
  assert.equal(pickProblem(draft, league, 'dan', { name: 'Remco Evenepoel' }), null);
  assert.equal(pickProblem(draft, { memberIds: ['dan', 'tan'] }, 'dan', { name: 'Tadej Pogačar' }), null);
});

test('the rider pool file matches last season and has no duplicates', () => {
  const pool = JSON.parse(readFileSync('data/annual-2027-riders.json', 'utf8'));
  const expected = riderTotals(scoreResults(schedule, results, 2026)).filter((r) => r.pts > 0);
  assert.equal(pool.riders.length, expected.length);
  assert.deepEqual(pool.riders[0], { name: 'Tadej Pogačar', pts: 621, wins: 19 });
  assert.equal(new Set(pool.riders.map((r) => riderKey(r.name))).size, pool.riders.length);
});

test('undo: asking pauses picks, approving removes exactly the last pick', () => {
  const league = { memberIds: ['dan', 'tan'] };
  let draft = { ...buildLobby({ gameId: 'annual', firstUid: 'dan', uid: 'dan', now: 0 }), status: 'live' };
  assert.equal(undoProblem(draft, 'dan'), 'There is no pick to undo.');
  draft = { ...draft, ...buildPick(draft, { uid: 'dan', rider: { name: 'First Rider' }, now: 0 }) };
  draft = { ...draft, ...buildPick(draft, { uid: 'tan', rider: { name: 'Second Rider' }, now: 0 }) };
  assert.equal(undoProblem(draft, 'tan'), null);
  draft = { ...draft, ...buildUndoRequest(draft, { uid: 'tan', now: 0 }) };
  assert.deepEqual(draft.undo, { by: 'tan', at: 2 });
  assert.match(undoProblem(draft, 'dan'), /already waiting/);
  assert.match(pickProblem(draft, league, 'tan', { name: 'Third Rider' }), /undo request/);
  let view = describeDraft(draft, league, 'dan');
  assert.equal(view.undo.mine, false);
  assert.equal(view.undo.pick.name, 'Second Rider');
  assert.equal(view.canPick, false);
  assert.equal(describeDraft(draft, league, 'tan').undo.mine, true);
  // Declining leaves the picks alone.
  const declined = { ...draft, ...buildUndoClear({ now: 0 }) };
  assert.equal(declined.picks.length, 2);
  assert.equal(declined.undo, null);
  // Approving removes the last pick and puts that player back on the clock.
  draft = { ...draft, ...buildUndoApprove(draft, { now: 0 }) };
  assert.deepEqual(draft.picks.map((p) => p.name), ['First Rider']);
  assert.deepEqual(draft.keys, ['first rider']);
  assert.equal(draft.undo, null);
  view = describeDraft(draft, league, 'tan');
  assert.equal(view.onClock, 'tan');
  assert.equal(view.canPick, true);
  assert.equal(pickProblem(draft, league, 'tan', { name: 'Second Rider' }), null);
});
