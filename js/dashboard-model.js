// What the Annual dashboard shows, worked out from the scoring engine's output
// and the race calendar. Pure functions, no Firebase or page code, so they are
// tested on their own (tests/dashboard.test.mjs).
import { shortName, dateRange } from './season-model.js';

const DAY = 86400000;

// UTC midnight of an ISO date ("2027-05-08").
export function isoDay(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

// One entry per race, newest first: what each player scored there and who
// won the day. `history` is computeAnnual's list of scoring finishes.
//   { race, tier, first, last, pts: { uid: n }, winner, margin, finishes }
// finishes are in race order (stage by stage, best place first); winner is
// null when level.
export function raceResults(history, owners) {
  const byRace = new Map();
  for (const f of history || []) {
    let r = byRace.get(f.race);
    if (!r) {
      r = { race: f.race, tier: f.tier, first: f.date, last: f.date, pts: Object.fromEntries(owners.map((o) => [o, 0])), finishes: [] };
      byRace.set(f.race, r);
    }
    if (f.date < r.first) r.first = f.date;
    if (f.date > r.last) r.last = f.date;
    if (r.pts[f.owner] != null) r.pts[f.owner] += f.pts;
    r.finishes.push(f);
  }
  const [a, b] = owners;
  return [...byRace.values()].map((r) => {
    r.finishes.sort((x, y) => x.date - y.date || x.place - y.place);
    const winner = r.pts[a] === r.pts[b] ? null : (r.pts[a] > r.pts[b] ? a : b);
    return { ...r, winner, margin: Math.abs(r.pts[a] - r.pts[b]) };
  }).sort((x, y) => y.last - x.last || x.race.localeCompare(y.race));
}

// Races won by each player (a level race counts for nobody).
export function racesWon(results, owners) {
  const won = Object.fromEntries(owners.map((o) => [o, 0]));
  for (const r of results) if (r.winner && won[r.winner] != null) won[r.winner] += 1;
  return won;
}

// The gap between the two players after each scoring day: first player's
// total minus the second's (positive = first player ahead). Starts at 0 on the
// day before the first result. Also counts how often the lead changed hands.
export function gapSeries(timeline, owners) {
  const [a, b] = owners;
  if (!timeline || !timeline.length) return { points: [], leadChanges: 0, biggest: null };
  const points = [{ date: timeline[0].date - DAY, gap: 0 }];
  let leadChanges = 0;
  let lastSign = 0;
  let biggest = null;
  for (const t of timeline) {
    const gap = (t.totals[a] || 0) - (t.totals[b] || 0);
    points.push({ date: t.date, gap });
    const sign = Math.sign(gap);
    if (sign !== 0) {
      if (lastSign !== 0 && sign !== lastSign) leadChanges += 1;
      lastSign = sign;
    }
    if (!biggest || Math.abs(gap) > Math.abs(biggest.gap)) biggest = { date: t.date, gap };
  }
  return { points, leadChanges, biggest };
}

// The calendar tab: every race of the season in date order, with its result
// between the two players once it has been scored.
//   races    data/annual-2027-races.json's `races`
//   results  raceResults() output
//   now      ms
// Each row: { race, name, when, tier, kind, state, result }, where state is
// 'scored' (has results), 'live' (on today, nothing scored yet), 'next' (the
// first race still to come) or 'later'.
export function calendarRows(races, results, now = Date.now()) {
  const scored = new Map((results || []).map((r) => [r.race, r]));
  const today = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
  let nextFound = false;
  return (races || []).slice()
    .sort((x, y) => x.start.localeCompare(y.start) || x.race.localeCompare(y.race))
    .map((race) => {
      const result = scored.get(race.race) || null;
      let state = 'later';
      if (result) state = 'scored';
      else if (isoDay(race.start) <= today && today <= isoDay(race.end)) state = 'live';
      else if (!nextFound && isoDay(race.start) > today) { state = 'next'; nextFound = true; }
      return {
        race: race.race,
        name: shortName(race),
        when: dateRange(race.start, race.end),
        month: Number(race.start.slice(5, 7)) - 1,
        tier: race.tier,
        kind: race.kind,
        state,
        result,
      };
    });
}

// The schedule rows the scoring engine expects, built from the race calendar.
// Used when the results spreadsheet has no Schedule tab to read.
export function scheduleFromCalendar(races) {
  return (races || []).map((r) => ({
    race_name: r.race,
    date: r.start === r.end ? r.start : `${r.start} – ${r.end}`,
    tier: r.tier,
    race_type: r.type || '',
  }));
}

// A race's display name for result lists: the calendar's short name when the
// race is on it, otherwise the name as it appears in the results.
export function raceLabel(raceName, races) {
  const race = (races || []).find((r) => r.race === raceName);
  return race ? shortName(race) : raceName;
}

// Where race number i (from 0) sits on a board `cols` squares wide that
// snakes: the first row left to right, the next right to left, and so on.
// Returns 1-based CSS grid row and column.
export function boardPlace(i, cols) {
  const row = Math.floor(i / cols);
  const pos = i % cols;
  return { row: row + 1, col: (row % 2 ? cols - 1 - pos : pos) + 1 };
}

// Pick vs pick: each player's 1st pick against the other's 1st, 2nd against
// 2nd, and so on. A slot's points include any rider swapped into it, and the
// name shown is whoever holds the slot now.
//   rosters  computeAnnual's rosters (rows with slot, rider, pts, isSub)
// Returns { rows: [{ slot, sides: [{ rider, pts, swapped }, …], winner }], won }
// where winner is an index into owners or null, and won counts slots won.
export function pickPairs(rosters, owners) {
  const bySlot = owners.map((o) => {
    const slots = new Map();
    for (const row of rosters[o] || []) {
      const s = slots.get(row.slot) || { rider: row.rider, pts: 0, swapped: false };
      s.pts += row.pts || 0;
      if (row.isSub) { s.rider = row.rider; s.swapped = true; }
      slots.set(row.slot, s);
    }
    return slots;
  });
  const count = Math.max(...bySlot.map((m) => m.size), 0);
  const rows = [];
  const won = owners.map(() => 0);
  for (let slot = 1; slot <= count; slot += 1) {
    const sides = bySlot.map((m) => m.get(slot) || null);
    let winner = null;
    if (sides.every(Boolean) && sides[0].pts !== sides[1].pts) winner = sides[0].pts > sides[1].pts ? 0 : 1;
    if (winner != null) won[winner] += 1;
    rows.push({ slot, sides, winner });
  }
  return { rows, won };
}

// The races to show under "This week": any race on now, plus those starting
// in the next seven days; before the season (or in a quiet week), the next
// three. None once the season is over.
export function racesThisWeek(races, now = Date.now()) {
  const DAY = 86400000;
  const today = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
  const sorted = (races || []).slice().sort((x, y) => x.start.localeCompare(y.start) || x.race.localeCompare(y.race));
  const coming = sorted.filter((r) => isoDay(r.end) >= today);
  const week = coming.filter((r) => isoDay(r.start) <= today + 7 * DAY);
  return (week.length ? week : coming.slice(0, 3)).map((r) => ({
    race: r.race, name: shortName(r), when: dateRange(r.start, r.end), tier: r.tier,
    live: isoDay(r.start) <= today,
  }));
}

// A race's finishes for the race center: newest first, grouped by stage (or
// day), optionally only one player's. Each group: { key, label, date, finishes }.
export function finishGroups(finishes, onlyOwner = null) {
  const groups = new Map();
  for (const f of finishes) {
    if (onlyOwner && f.owner !== onlyOwner) continue;
    const key = `${f.date}|${f.stage || ''}`;
    if (!groups.has(key)) groups.set(key, { key, stage: f.stage || '', date: f.date, finishes: [] });
    groups.get(key).finishes.push(f);
  }
  return [...groups.values()]
    .sort((x, y) => y.date - x.date || y.stage.localeCompare(x.stage, undefined, { numeric: true }))
    .map((g) => ({ ...g, finishes: g.finishes.sort((p, q) => p.place - q.place) }));
}
