// The Annual dashboard's race-by-race results, gap chart and calendar, and
// the draft room's nudge message.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  raceResults, racesWon, gapSeries, calendarRows, scheduleFromCalendar, raceLabel, isoDay,
} from '../js/dashboard-model.js';
import { nudgeMessage, smsHref } from '../js/nudge-model.js';

const owners = ['dan', 'tan'];
const day = (iso) => isoDay(iso);
const f = (race, iso, owner, place, pts, stage = '') => ({ race, date: day(iso), owner, place, pts, stage, rider: `${owner}-${place}`, tier: 'Tier 2' });

test('races are grouped, newest first, with what each player scored and who won the day', () => {
  const history = [
    f('Paris-Nice', '2027-03-08', 'dan', 1, 20, 'Stage 1'),
    f('Paris-Nice', '2027-03-09', 'tan', 2, 18, 'Stage 2'),
    f('Paris-Nice', '2027-03-08', 'tan', 5, 12, 'Stage 1'),
    f('Strade Bianche', '2027-03-06', 'tan', 3, 16),
    f('Omloop', '2027-02-27', 'dan', 4, 14),
    f('Omloop', '2027-02-27', 'tan', 4, 14),
  ];
  const results = raceResults(history, owners);
  assert.deepEqual(results.map((r) => r.race), ['Paris-Nice', 'Strade Bianche', 'Omloop']);
  const pn = results[0];
  assert.deepEqual(pn.pts, { dan: 20, tan: 30 });
  assert.equal(pn.winner, 'tan');
  assert.equal(pn.margin, 10);
  assert.equal(pn.first, day('2027-03-08'));
  assert.equal(pn.last, day('2027-03-09'));
  assert.deepEqual(pn.finishes.map((x) => [x.stage, x.place]), [['Stage 1', 1], ['Stage 1', 5], ['Stage 2', 2]]);
  assert.equal(results[2].winner, null, 'level race');
  assert.deepEqual(racesWon(results, owners), { dan: 0, tan: 2 });
});

test('the gap starts at zero, follows the running totals, and counts lead changes', () => {
  const timeline = [
    { date: day('2027-01-20'), totals: { dan: 10, tan: 0 } },
    { date: day('2027-01-21'), totals: { dan: 10, tan: 10 } },
    { date: day('2027-01-22'), totals: { dan: 10, tan: 40 } },
    { date: day('2027-01-23'), totals: { dan: 60, tan: 40 } },
  ];
  const gap = gapSeries(timeline, owners);
  assert.deepEqual(gap.points.map((p) => p.gap), [0, 10, 0, -30, 20]);
  assert.equal(gap.points[0].date, day('2027-01-19'));
  assert.equal(gap.leadChanges, 2, 'Daniel, then Tanner (a level day in between does not count), then Daniel');
  assert.deepEqual(gap.biggest, { date: day('2027-01-22'), gap: -30 });
  assert.deepEqual(gapSeries([], owners), { points: [], leadChanges: 0, biggest: null });
});

test('the calendar marks scored races, the race on today, and the next one', () => {
  const races = [
    { race: 'B', slug: 'b', start: '2027-03-01', end: '2027-03-01', tier: 'Tier 2', kind: 'oneday' },
    { race: 'A', slug: 'a', start: '2027-02-20', end: '2027-02-24', tier: 'Tier 3', kind: 'stage' },
    { race: 'C', slug: 'c', start: '2027-03-05', end: '2027-03-05', tier: 'Tier 1', kind: 'oneday' },
    { race: 'D', slug: 'd', start: '2027-03-09', end: '2027-03-09', tier: 'Tier 1', kind: 'oneday' },
  ];
  const results = raceResults([f('A', '2027-02-20', 'dan', 1, 10)], owners);
  const rows = calendarRows(races, results, day('2027-03-01') + 3600000);
  assert.deepEqual(rows.map((r) => [r.race, r.state]), [['A', 'scored'], ['B', 'live'], ['C', 'next'], ['D', 'later']]);
  assert.equal(rows[0].result.winner, 'dan');
  assert.equal(rows[0].when, 'Feb 20 – 24');
  assert.equal(rows[0].month, 1);
});

test('the real calendar gives the engine all 60 races with their tiers, and short display names', () => {
  const { races } = JSON.parse(readFileSync('data/annual-2027-races.json', 'utf8'));
  const schedule = scheduleFromCalendar(races);
  assert.equal(schedule.length, 60);
  assert.ok(schedule.every((r) => /^Tier [123]$/.test(r.tier) && r.race_name));
  assert.equal(raceLabel("Giro d'Italia", races), 'Giro d’Italia');
  assert.equal(raceLabel('Ronde van Vlaanderen - Tour des Flandres', races), 'Tour of Flanders');
  assert.equal(raceLabel('Not On The Calendar', races), 'Not On The Calendar');
  const rows = calendarRows(races, [], Date.UTC(2026, 11, 1));
  assert.equal(rows[0].state, 'next');
  assert.equal(rows[0].name, 'Tour Down Under');
  assert.equal(rows.filter((r) => r.state === 'next').length, 1);
});

test('the nudge message names the rival, the pick and the link, and opens the messages app', () => {
  const url = 'https://danpsh.github.io/velodraft-league/draft.html?league=L1';
  const pick = nudgeMessage({ kind: 'pick', rival: 'Tanner', me: 'Daniel', pick: 7, total: 60, url });
  assert.equal(pick, `Tanner, you're on the clock in our VeloDraft draft. Pick 7 of 60, Daniel is waiting: ${url}`);
  assert.match(nudgeMessage({ kind: 'start', rival: 'Tanner', url }), /^Tanner, the coin is flipped\. Start our VeloDraft draft.*league=L1$/);
  assert.match(nudgeMessage({ kind: 'undo', rival: 'Tanner', url }), /undo a pick.*league=L1$/);
  const href = smsHref(pick);
  assert.ok(href.startsWith('sms:?&body=Tanner%2C%20you'));
  assert.equal(decodeURIComponent(href.slice('sms:?&body='.length)), pick);
});

test('the season board snakes: left to right, then back', async () => {
  const { boardPlace } = await import('../js/dashboard-model.js');
  assert.deepEqual([0, 9, 10, 19, 20, 59].map((i) => boardPlace(i, 10)),
    [{ row: 1, col: 1 }, { row: 1, col: 10 }, { row: 2, col: 10 }, { row: 2, col: 1 }, { row: 3, col: 1 }, { row: 6, col: 1 }]);
  assert.deepEqual([4, 5, 9, 10].map((i) => boardPlace(i, 5)),
    [{ row: 1, col: 5 }, { row: 2, col: 5 }, { row: 2, col: 1 }, { row: 3, col: 1 }]);
});

test('the example league: made-up players, a legal draft, real results', () => {
  const ex = JSON.parse(readFileSync('data/example-league.json', 'utf8'));
  assert.deepEqual(ex.players.map((p) => p.name), ['You', 'Friend']);
  assert.equal(ex.picks.length, 60);
  ex.picks.forEach((p, n) => {
    const first = n === 0 || (n >= 3 && n % 2 === 1);
    assert.equal(p.uid, first ? 'you' : 'rival', `pick ${n + 1} follows the draft order`);
  });
  assert.equal(new Set(ex.picks.map((p) => p.key)).size, 60, 'no rider twice');
  assert.ok(!ex.picks.some((p) => p.key === 'tadej pogacar'), 'Pogačar left out, as in a default league');
  assert.equal(ex.races.length, 60);
  assert.equal(ex.schedule.length, 60);
  assert.ok(ex.results.length > 150);
  assert.doesNotMatch(JSON.stringify({ players: ex.players, about: ex.about }), /Daniel|Tanner/);
});

test('close riders: a typed name one letter off finds the listed rider', async () => {
  const { closeRiders, riderKey } = await import('../js/draft-model.js');
  const pool = ['Tom Pidcock', 'Wout van Aert', 'Remco Evenepoel', 'Tom Gloag'].map((name, i) => ({ name, key: riderKey(name), pts: 100 - i }));
  const names = (typed) => closeRiders(pool, typed).map((r) => r.name);
  assert.deepEqual(names('Tom Pidock'), ['Tom Pidcock']);
  assert.deepEqual(names('pidcok'), ['Tom Pidcock']);
  assert.deepEqual(names('Evenpoel'), ['Remco Evenepoel']);
  assert.deepEqual(names('Wout van Aerts'), ['Wout van Aert']);
  assert.deepEqual(names('Tom'), []);   // words under four letters do not count
  assert.deepEqual(names('Somebody New'), []);
});

test('pick vs pick pairs slots, counts swaps into the slot, and tallies slots won', async () => {
  const { pickPairs } = await import('../js/dashboard-model.js');
  const rosters = {
    a: [{ slot: 1, rider: 'A1', pts: 30 }, { slot: 2, rider: 'A2', pts: 5 }, { slot: 2, rider: 'A2b', pts: 10, isSub: true }, { slot: 3, rider: 'A3', pts: 7 }],
    b: [{ slot: 1, rider: 'B1', pts: 53 }, { slot: 2, rider: 'B2', pts: 12 }, { slot: 3, rider: 'B3', pts: 7 }],
  };
  const { rows, won } = pickPairs(rosters, ['a', 'b']);
  assert.deepEqual(rows.map((r) => [r.slot, r.sides[0].rider, r.sides[0].pts, r.sides[1].pts, r.winner]),
    [[1, 'A1', 30, 53, 1], [2, 'A2b', 15, 12, 0], [3, 'A3', 7, 7, null]]);
  assert.ok(rows[1].sides[0].swapped);
  assert.deepEqual(won, [1, 1]);
});

test('this week: races on now and in the next seven days, else the next three', async () => {
  const { racesThisWeek } = await import('../js/dashboard-model.js');
  const races = [
    { race: 'A', slug: 'a', start: '2027-03-20', end: '2027-03-20', tier: 'Tier 1' },
    { race: 'B', slug: 'b', start: '2027-03-22', end: '2027-03-28', tier: 'Tier 2' },
    { race: 'C', slug: 'c', start: '2027-03-26', end: '2027-03-26', tier: 'Tier 2' },
    { race: 'D', slug: 'd', start: '2027-04-10', end: '2027-04-10', tier: 'Tier 1' },
  ];
  const at = (iso) => Date.parse(`${iso}T12:00:00Z`);
  assert.deepEqual(racesThisWeek(races, at('2027-03-23')).map((r) => [r.race, r.live]), [['B', true], ['C', false]]);
  assert.deepEqual(racesThisWeek(races, at('2027-01-01')).map((r) => r.race), ['A', 'B', 'C']);
  assert.deepEqual(racesThisWeek(races, at('2027-11-01')), []);
});

test('race center groups finishes by stage, newest first, and can show one player only', async () => {
  const { finishGroups } = await import('../js/dashboard-model.js');
  const f = (date, stage, place, owner) => ({ date: Date.parse(date), stage, place, owner, rider: `${owner}${place}`, pts: 1 });
  const finishes = [f('2027-03-08', 'Stage 1', 3, 'a'), f('2027-03-09', 'Stage 2', 1, 'b'), f('2027-03-09', 'Stage 2', 4, 'a'), f('2027-03-08', 'Stage 1', 1, 'b')];
  assert.deepEqual(finishGroups(finishes).map((g) => [g.stage, g.finishes.map((x) => x.place)]), [['Stage 2', [1, 4]], ['Stage 1', [1, 3]]]);
  assert.deepEqual(finishGroups(finishes, 'a').map((g) => [g.stage, g.finishes.map((x) => x.owner + x.place)]), [['Stage 2', ['a4']], ['Stage 1', ['a3']]]);
});
