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
  undoProblem, buildUndoRequest, buildUndoClear, buildUndoApprove, mergeRiderPool,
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
  // Letters that have no accent to strip, and apostrophes: ProCyclingStats and
  // a typed name must still land on the same key.
  assert.equal(norm('Søren Wærenskjold'), norm('Soren Waerenskjold'));
  assert.equal(norm('Michał Kwiatkowski'), 'michal kwiatkowski');
  assert.equal(norm("Ben O'Connor"), 'ben o connor');
  assert.equal(norm('Ben O\u2019Connor'), 'ben o connor');
  assert.equal(norm('Lukáš  Kubiš'), 'lukas kubis');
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
  assert.match(pickProblem(draft, league, 'dan', { name: 'Tadej Pogačar' }), /left out of this draft/);
  assert.match(pickProblem(draft, league, 'dan', { name: 'tadej  POGACAR' }), /left out of this draft/);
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

// ----- Transfers -----

const {
  TRANSFER_WINDOWS, SWAPS_PER_WINDOW, openWindow, nextWindow, swapsUsed, rosterState,
  swapProblem, buildSwap, entriesWithTransfers, transferLog,
} = await import('../js/transfer-model.js');

const DAY = 86400000;
const config2027 = await readSheets(buffer('tests/fixtures/annual-2027-config.xlsx'));
const schedule2027 = rowsToObjects(config2027.Schedule);

// A finished 60-pick draft: Dan holds "D1".."D30", Tanner "T1".."T30".
function finishedDraft() {
  const picks = [];
  const count = { dan: 0, tan: 0 };
  for (let n = 0; n < 60; n += 1) {
    const uid = pickerFor(n, 'dan', ['dan', 'tan']);
    count[uid] += 1;
    const name = `${uid === 'dan' ? 'D' : 'T'}${count[uid]}`;
    picks.push({ key: riderKey(name), name, uid });
  }
  return { status: 'done', firstUid: 'dan', total: 60, picks, keys: picks.map((p) => p.key) };
}
const giro = TRANSFER_WINDOWS[0];
const inGiroWindow = giro.opens + DAY;

test('each window opens four days before its Grand Tour and closes when it starts', () => {
  assert.equal(SWAPS_PER_WINDOW, 3);
  assert.deepEqual(TRANSFER_WINDOWS.map((w) => w.id), ['giro', 'tour', 'vuelta']);
  // The race calendar is the source of the dates (the original 2027 schedule
  // spreadsheet had the Grand Tours on the wrong days).
  const grandTours = JSON.parse(readFileSync('data/annual-2027-races.json', 'utf8')).races
    .filter((r) => /Grand Tour/.test(r.type))
    .sort((a, b) => a.start.localeCompare(b.start));
  assert.deepEqual(grandTours.map((r) => r.slug), ['giro-d-italia', 'tour-de-france', 'vuelta-a-espana']);
  TRANSFER_WINDOWS.forEach((window, i) => {
    const [y, m, d] = grandTours[i].start.split('-').map(Number);
    const start = Date.UTC(y, m - 1, d);
    assert.equal(window.closes, start, `${window.id} closes when ${grandTours[i].race} starts`);
    assert.equal(window.opens, start - 4 * DAY, `${window.id} opens four days earlier`);
  });
  assert.equal(giro.opens, Date.UTC(2027, 4, 4));
  assert.equal(TRANSFER_WINDOWS[2].closes, Date.UTC(2027, 8, 4));
  assert.equal(openWindow(giro.opens - 1), null);
  assert.equal(openWindow(giro.opens).id, 'giro');
  assert.equal(openWindow(giro.closes - 1).id, 'giro');
  assert.equal(openWindow(giro.closes), null);
  assert.equal(nextWindow(Date.UTC(2027, 0, 1)).id, 'giro');
  assert.equal(nextWindow(giro.opens).id, 'tour');
  assert.equal(nextWindow(Date.UTC(2027, 11, 1)), null);
});

test('the rules file uses the same window dates', () => {
  const rules = readFileSync('firestore.rules', 'utf8');
  const dates = (name) => [...rules.slice(rules.indexOf(`function ${name}(`)).split('}')[0]
    .matchAll(/timestamp\.date\((\d+), (\d+), (\d+)\)/g)].map((m) => Date.UTC(+m[1], +m[2] - 1, +m[3]));
  assert.deepEqual(dates('windowOpens'), TRANSFER_WINDOWS.map((w) => w.opens));
  assert.deepEqual(dates('windowCloses'), TRANSFER_WINDOWS.map((w) => w.closes));
});

test('swaps: your own rider out, a free rider in, three per window', () => {
  const league = { memberIds: ['dan', 'tan'], excluded: ['tadej pogacar'] };
  const draft = finishedDraft();
  let transfers = null;
  const state = () => rosterState(draft, transfers);
  const mine = (key) => state().holders.get(key);
  const problem = (uid, outKey, name, now = inGiroWindow) => swapProblem({ draft, transfers, league, uid, out: mine(outKey), incoming: { name }, now });
  const swap = (uid, outKey, name) => { transfers = buildSwap({ draft, transfers, uid, out: mine(outKey), incoming: { name }, now: 0, windowId: 'giro' }); };

  assert.equal(problem('dan', 'd1', 'Free Rider', giro.opens - 1), 'No transfer window is open right now.');
  assert.match(problem('dan', 't1', 'Free Rider'), /your own riders/);
  assert.match(problem('dan', 'd1', 'T5'), /already on a roster/);
  assert.match(problem('dan', 'd1', 'D2'), /already on a roster/);
  assert.match(problem('dan', 'd1', 'Tadej Pogačar'), /left out of this league/);
  assert.equal(problem('dan', 'd1', 'Free Rider'), null);

  swap('dan', 'd1', 'Free Rider');
  assert.equal(transfers.game, 'annual');
  assert.deepEqual(transfers.moves[0], { uid: 'dan', window: 'giro', outKey: 'd1', outName: 'D1', outPick: 0, inKey: 'free rider', inName: 'Free Rider' });
  assert.deepEqual(transfers.dropped, ['d1']);
  assert.deepEqual(transfers.held, { 'free rider': 'dan' });
  assert.equal(swapsUsed(transfers, 'dan', 'giro'), 1);
  assert.equal(state().rosters.dan.length, 30);
  assert.equal(state().holders.has('d1'), false);

  // The dropped rider is free again: the opponent can take him.
  assert.equal(problem('tan', 't1', 'D1'), null);
  swap('tan', 't1', 'D1');
  assert.deepEqual(transfers.held, { 'free rider': 'dan', d1: 'tan' });
  // Swapping out a rider who came in by transfer.
  swap('dan', 'free rider', 'Another Rider');
  assert.deepEqual(transfers.held, { d1: 'tan', 'another rider': 'dan' });
  assert.deepEqual(transfers.dropped, ['d1', 't1']);
  assert.equal(transfers.moves[2].outPick, -1);
  swap('dan', 'd2', 'Third In');
  assert.equal(swapsUsed(transfers, 'dan', 'giro'), 3);
  assert.match(problem('dan', 'd3', 'Fourth In'), /used all 3 swaps/);
  assert.equal(problem('tan', 't2', 'Fourth In'), null);
  assert.equal(state().rosters.dan.length, 30);
  assert.equal(state().rosters.tan.length, 30);
  assert.equal(transferLog(transfers)[0].number, 4);
  assert.equal(transferLog(transfers)[0].race, "Giro d'Italia");
});

test('a swap takes effect when the race starts, and banked points are kept', () => {
  const draft = { status: 'done', picks: [{ key: 'old rider', name: 'Old Rider', uid: 'dan' }, { key: 'rival', name: 'Rival', uid: 'tan' }], keys: ['old rider', 'rival'] };
  const transfers = buildSwap({
    draft, transfers: null, uid: 'dan', out: { key: 'old rider' }, incoming: { name: 'New Rider' }, now: 0, windowId: 'giro',
  });
  const entries = entriesWithTransfers(draft, transfers);
  assert.deepEqual(entries, [
    { name: 'Old Rider', owner: 'dan', drop: giro.closes - DAY },
    { name: 'Rival', owner: 'tan' },
    { name: 'New Rider', owner: 'dan', add: giro.closes, replaces: 'Old Rider' },
  ]);
  const sched = [{ race_name: 'Race', tier: 'Tier 1' }];
  const res = [
    { Date: '4/20/2027', 'Race Name': 'Race', Stage: 'A', '1st': 'Old Rider', '2nd': 'New Rider' }, // before the window
    { Date: '5/7/2027', 'Race Name': 'Race', Stage: 'B', '1st': 'Old Rider', '2nd': 'New Rider' },  // day before the Giro
    { Date: '5/8/2027', 'Race Name': 'Race', Stage: 'C', '1st': 'Old Rider', '2nd': 'New Rider' },  // Giro day one
  ];
  const data = computeAnnual({ owners: ['dan', 'tan'], entries, schedule: sched, results: res, defaultYear: 2027 });
  assert.equal(data.totals.dan, 30 + 30 + 27);
  assert.deepEqual(data.rosters.dan.map((r) => [r.slot, r.rider, r.pts, r.isSub, r.dropped]),
    [[1, 'Old Rider', 60, false, true], [1, 'New Rider', 27, true, false]]);
});

// Where the race calendar corrects the original 2027 schedule spreadsheet.
// Checked on Dec 1, 2026 against the UCI's 2027 WorldTour calendar and the
// 2027 World Championships programme (men's road race Aug 29, elite time
// trials Sep 1). Eschborn-Frankfurt: May 1, its traditional date.
const CORRECTED_2027 = {
  'eschborn-frankfurt': ['2027-05-01', '2027-05-01'],
  'giro-d-italia': ['2027-05-08', '2027-05-30'],
  'tour-de-france': ['2027-07-02', '2027-07-25'],
  'bretagne-classic': ['2027-08-22', '2027-08-22'],
  'world-championship': ['2027-08-29', '2027-08-29'],
  'world-championship-itt': ['2027-09-01', '2027-09-01'],
  'vuelta-a-espana': ['2027-09-04', '2027-09-26'],
};

test('the race calendar is the 2027 schedule: same races and tiers, dates corrected where they were wrong', async () => {
  const calendar = JSON.parse(readFileSync('data/annual-2027-races.json', 'utf8'));
  const rows = rowsToObjects((await readSheets(buffer('tests/fixtures/annual-2027-config.xlsx'))).Schedule);
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const iso = (text) => {
    const [, month, day] = text.trim().match(/^([A-Za-z]{3})[a-z]*\s+(\d+)$/);
    return `2027-${String(months.indexOf(month.toLowerCase()) + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
  };
  assert.equal(calendar.year, 2027);
  assert.equal(calendar.races.length, rows.length);
  const slugs = new Set();
  for (const row of rows) {
    const race = calendar.races.find((r) => r.race === row.race_name);
    assert.ok(race, `missing from the calendar: ${row.race_name}`);
    const [first, last] = row.date.split(/\s*[\u2013-]\s*/);
    assert.equal(race.tier, row.tier, row.race_name);
    const [start, end] = CORRECTED_2027[race.slug] || [iso(first), iso(last || first)];
    assert.equal(race.start, start, `${row.race_name} start`);
    assert.equal(race.end, end, `${row.race_name} end`);
    assert.equal(race.kind, race.end > race.start ? 'stage' : 'oneday', row.race_name);
    assert.match(race.slug, /^[a-z0-9-]+$/);
    assert.ok(!slugs.has(race.slug), `two races share ${race.slug}`);
    slugs.add(race.slug);
  }
});

test('the draft list is every rider on a 2027 team plus last season\'s scorers', () => {
  const scorers = { riders: [
    { name: 'Wout Van Aert', pts: 200, wins: 3 }, { name: 'Derek Gee-West', pts: 116, wins: 1 },
    { name: 'Magnus Cort', pts: 90, wins: 1 }, { name: 'Retired Rider', pts: 50, wins: 0 },
    { name: 'Ion Izagirre', pts: 40, wins: 0 }, { name: 'Sam Smith', pts: 30, wins: 0 },
  ] };
  const teams = { teams: [
    { name: 'Team One', riders: ['Wout van Aert', 'New Kid', 'Søren Wærenskjold', 'Derek Gee', 'Sam Smith Jones'] },
    { name: 'Team Two', riders: ['Another Rider', 'New Kid', 'Magnus Cort Nielsen', 'Gorka Izagirre', 'Sam Smith Brown'] },
  ] };
  const pool = mergeRiderPool(scorers, teams);
  assert.deepEqual(pool, [
    { name: 'Wout van Aert', pts: 200, wins: 3, team: 'Team One' },        // written as ProCyclingStats writes it
    { name: 'Derek Gee', pts: 116, wins: 1, team: 'Team One' },            // a longer form of the same name
    { name: 'Magnus Cort Nielsen', pts: 90, wins: 1, team: 'Team Two' },   // a shorter form
    { name: 'Retired Rider', pts: 50, wins: 0, team: '' },
    { name: 'Ion Izagirre', pts: 40, wins: 0, team: '' },                  // not his brother
    { name: 'Sam Smith', pts: 30, wins: 0, team: '' },                     // two candidates: no guessing
    { name: 'Another Rider', pts: 0, wins: 0, team: 'Team Two' },
    { name: 'Gorka Izagirre', pts: 0, wins: 0, team: 'Team Two' },
    { name: 'New Kid', pts: 0, wins: 0, team: 'Team One' },                // listed once
    { name: 'Sam Smith Brown', pts: 0, wins: 0, team: 'Team Two' },
    { name: 'Sam Smith Jones', pts: 0, wins: 0, team: 'Team One' },
    { name: 'Søren Wærenskjold', pts: 0, wins: 0, team: 'Team One' },
  ]);
  // Without a teams file the list is just the scorers.
  assert.deepEqual(mergeRiderPool(scorers, null).map((r) => r.name).slice(0, 2), ['Wout Van Aert', 'Derek Gee-West']);
  assert.deepEqual(mergeRiderPool(null, null), []);
});

test('the real 2027 list: every scorer once, written as ProCyclingStats writes them', () => {
  const scorers = JSON.parse(readFileSync('data/annual-2027-riders.json', 'utf8'));
  const teams = JSON.parse(readFileSync('data/annual-2027-teams.json', 'utf8'));
  assert.equal(teams.year, 2027);
  assert.ok(teams.teams.filter((t) => t.level === 'WorldTeam').length === 18);
  assert.ok(teams.teams.every((t) => t.riders.length >= 15 && t.riders.length <= 31), 'a team has an odd number of riders');
  const pool = mergeRiderPool(scorers, teams);
  const keys = pool.map((r) => riderKey(r.name));
  assert.equal(new Set(keys).size, keys.length, 'a rider is listed twice');
  assert.equal(pool.reduce((sum, r) => sum + r.pts, 0), scorers.riders.reduce((sum, r) => sum + r.pts, 0), 'points were lost or doubled');
  assert.equal(pool[0].name, 'Tadej Pogačar');
  assert.equal(pool.find((r) => riderKey(r.name) === 'mathieu van der poel').name, 'Mathieu van der Poel');
});

test('a finish under a longer or shorter form of a drafted name scores, when there is no doubt', async () => {
  const { computeAnnual, sameRider, norm } = await import('../js/annual-engine.js');
  assert.ok(sameRider(norm('Ivo Emanuel Alves Oliveira'), norm('Ivo Oliveira')));
  assert.ok(!sameRider(norm('Rui Oliveira'), norm('Ivo Oliveira')));
  assert.ok(!sameRider(norm('Oliveira'), norm('Ivo Oliveira')));
  const schedule = [{ race_name: 'R1', tier: 'Tier 1' }, { race_name: 'R2', tier: 'Tier 1' }];
  const row = (date, race, names) => Object.fromEntries([['Date', date], ['Race Name', race],
    ...['1st', '2nd', '3rd'].map((c, i) => [c, names[i] || ''])]);
  const results = [
    row('2027-03-01', 'R1', ['Juan Ayuso Pesquera', 'Ivo Emanuel Alves Oliveira', 'Jefferson Alveiro Cepeda']),
    row('2027-03-02', 'R2', ['Jefferson Cepeda', 'Magnus Cort Nielsen', 'Magnus Cort']),
  ];
  const entries = [
    { name: 'Juan Ayuso', owner: 'a' },         // longer form in the results: scores
    { name: 'Ivo Oliveira', owner: 'b' },       // longer form: scores
    { name: 'Jefferson Cepeda', owner: 'a' },   // "Jefferson Cepeda" is also in the results as it is: only that counts
    { name: 'Magnus Cort', owner: 'b' },        // likewise: "Magnus Cort Nielsen" is not merged
  ];
  const data = computeAnnual({ owners: ['a', 'b'], entries, schedule, results, defaultYear: 2027 });
  const pts = (who) => data.history.filter((h) => h.owner === who).map((h) => `${h.rider}:${h.pts}`).sort();
  assert.deepEqual(pts('a'), ['Jefferson Cepeda:30', 'Juan Ayuso:30']);
  assert.deepEqual(pts('b'), ['Ivo Oliveira:27', 'Magnus Cort:24']);
});

test('pick orders: snake, one-then-two and take turns', async () => {
  const { seatForPick, pickerFor, describeDraft, buildLobby, buildSetup, boardRounds } = await import('../js/draft-model.js');
  const seats = (order) => Array.from({ length: 8 }, (_, n) => seatForPick(n, order)).join('');
  assert.equal(seats('snake'), '01100110');
  assert.equal(seats('one-two'), '01101010');
  assert.equal(seats('alternate'), '01010101');
  assert.equal(seats(undefined), '01101010', 'drafts made before orders existed keep the old order');
  assert.equal(pickerFor(3, 'tan', ['dan', 'tan'], 'snake'), 'tan');
  const lobby = buildLobby({ gameId: 'annual', firstUid: 'tan', uid: 'dan', now: 1, order: 'snake' });
  assert.equal(lobby.order, 'snake');
  assert.equal(buildLobby({ gameId: 'annual', firstUid: 'tan', uid: 'dan', now: 1, order: 'nonsense' }).order, 'snake');
  assert.deepEqual(buildSetup({ firstUid: 'dan', order: 'alternate', excluded: ['tadej pogacar'], uid: 'tan', now: 2 }),
    { firstUid: 'dan', order: 'alternate', excluded: ['tadej pogacar'], flippedBy: 'tan', updatedAt: 2 });
  const live = { ...lobby, status: 'live', picks: [{ key: 'a', name: 'A', uid: 'tan' }, { key: 'b', name: 'B', uid: 'dan' }] };
  const league = { memberIds: ['dan', 'tan'] };
  assert.equal(describeDraft(live, league, 'dan').onClock, 'dan', 'snake: the second picker takes picks 2 and 3');
  const rounds = boardRounds(describeDraft(live, league, 'dan'), league.memberIds);
  assert.deepEqual(rounds.slice(0, 2).map((r) => r.cells.map((c) => c.overall)), [[1, 2], [4, 3]]);
});

test('transfer windows: fewer points goes first, then one swap each in turn', async () => {
  const { firstInWindow, windowTurn, buildSwap, buildDone, swapProblem } = await import('../js/transfer-model.js');
  const memberIds = ['dan', 'tan'];
  const draft = { status: 'done', firstUid: 'dan', picks: [{ key: 'a', name: 'A', uid: 'dan' }, { key: 'b', name: 'B', uid: 'tan' }, { key: 'c', name: 'C', uid: 'tan' }, { key: 'd', name: 'D', uid: 'dan' }] };
  assert.equal(firstInWindow({ transfers: null, windowId: 'giro', totals: { dan: 900, tan: 700 }, draft, memberIds }), 'tan');
  assert.equal(firstInWindow({ transfers: null, windowId: 'giro', totals: { dan: 5, tan: 5 }, draft, memberIds }), 'tan', 'level: whoever picked second');
  assert.equal(firstInWindow({ transfers: { first: { giro: 'dan' } }, windowId: 'giro', totals: { dan: 900, tan: 1 }, draft, memberIds }), 'dan', 'once recorded it stays');
  const now = Date.UTC(2027, 4, 5);
  const league = { memberIds, excluded: [] };
  // Dan can't go first.
  assert.match(swapProblem({ draft, transfers: null, league, uid: 'dan', out: { key: 'a' }, incoming: { name: 'X' }, first: 'tan', now }), /not your turn/);
  let t = buildSwap({ draft, transfers: null, uid: 'tan', out: { key: 'b' }, incoming: { name: 'X' }, now: 1, windowId: 'giro', first: 'tan' });
  assert.deepEqual(t.first, { giro: 'tan' });
  assert.equal(windowTurn({ transfers: t, windowId: 'giro', first: 'tan', memberIds }).turn, 'dan');
  t = { ...t, ...buildSwap({ draft, transfers: t, uid: 'dan', out: { key: 'a' }, incoming: { name: 'Y' }, now: 2, windowId: 'giro', first: 'tan' }) };
  assert.equal(windowTurn({ transfers: t, windowId: 'giro', first: 'tan', memberIds }).turn, 'tan');
  // Tanner is done: Dan carries on alone.
  t = { ...t, ...buildDone({ transfers: t, uid: 'tan', windowId: 'giro', first: 'tan', now: 3 }) };
  const w = windowTurn({ transfers: t, windowId: 'giro', first: 'tan', memberIds });
  assert.equal(w.turn, 'dan');
  assert.equal(w.done.tan, true);
  // A first write that is "done" creates the document.
  const created = buildDone({ transfers: null, uid: 'tan', windowId: 'giro', first: 'tan', now: 4 });
  assert.deepEqual(Object.keys(created).sort(), ['counts', 'createdAt', 'done', 'dropped', 'first', 'game', 'held', 'moves', 'updatedAt']);
});

test('a late Annual draft scores from the day after it started', async () => {
  const { entriesFromDraft } = await import('../js/draft-model.js');
  const { entriesWithTransfers } = await import('../js/transfer-model.js');
  const { computeAnnual } = await import('../js/annual-engine.js');
  const draft = {
    startedAt: new Date(Date.UTC(2027, 2, 10, 15)), // Mar 10, mid-afternoon
    picks: [{ name: 'Rider A', key: 'rider a', uid: 'a' }, { name: 'Rider B', key: 'rider b', uid: 'b' }],
  };
  const schedule = [{ race_name: 'Early', tier: 'Tier 1' }, { race_name: 'Same day', tier: 'Tier 1' }, { race_name: 'Later', tier: 'Tier 1' }];
  const results = [
    { Date: '2027-03-01', 'Race Name': 'Early', '1st': 'Rider A' },
    { Date: '2027-03-10', 'Race Name': 'Same day', '1st': 'Rider A' },
    { Date: '2027-03-11', 'Race Name': 'Later', '1st': 'Rider B', '2nd': 'Rider A' },
  ];
  for (const entries of [entriesFromDraft(draft), entriesWithTransfers(draft, null)]) {
    const out = computeAnnual({ owners: ['a', 'b'], entries, schedule, results, defaultYear: 2027 });
    assert.deepEqual(out.totals, { a: 27, b: 30 });
  }
  // A draft before the season loses nothing.
  const early = computeAnnual({ owners: ['a', 'b'], entries: entriesFromDraft({ ...draft, startedAt: new Date(Date.UTC(2027, 0, 10)) }), schedule, results, defaultYear: 2027 });
  assert.equal(early.totals.a, 87);
});
