// Annual League scoring. Same rules as the original VeloDraft engine, written
// for any two players instead of two fixed names. Pure functions, no Firebase.
//
// Rules
// - Every race has a tier. The top 10 of each race or stage score:
//     Tier 1: 30 27 24 21 18 15 12 9 6 3
//     Tier 2: 20 18 16 14 12 10  8 6 4 2
//     Tier 3: 10  9  8  7  6  5  4 3 2 1
// - A result counts for a player if they held that rider on the result's date
//   (from the rider's add date to their drop date, both inclusive).
// - Rosters are 30 riders, shown in draft order and grouped in fives.

export const ANNUAL_TIER = {
  'Tier 1': { 1: 30, 2: 27, 3: 24, 4: 21, 5: 18, 6: 15, 7: 12, 8: 9, 9: 6, 10: 3 },
  'Tier 2': { 1: 20, 2: 18, 3: 16, 4: 14, 5: 12, 6: 10, 7: 8, 8: 6, 9: 4, 10: 2 },
  'Tier 3': { 1: 10, 2: 9, 3: 8, 4: 7, 5: 6, 6: 5, 7: 4, 8: 3, 9: 2, 10: 1 },
};

export const ROSTER_SIZE = 30;
export const TIER_GROUP_SIZE = 5;

const PLACE_COLUMNS = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const START_OF_TIME = Date.UTC(2000, 0, 1);
const FAR_FUTURE = Date.UTC(2100, 0, 1);

// Letters that do not split into a base letter plus an accent.
const PLAIN_LETTERS = {
  ø: 'o', Ø: 'O', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ł: 'l', Ł: 'L',
  ß: 'ss', đ: 'd', Đ: 'D', ð: 'd', Ð: 'D', þ: 'th', Þ: 'Th', ı: 'i',
};

// The form of a rider's name used to match results to rosters: no accents,
// lower case, hyphens and apostrophes as spaces. "Søren Wærenskjold" and
// "Soren Waerenskjold" match, as do "Ben O'Connor" and "Ben O Connor".
// scraper/annual_results.py has the same function, called key().
export function norm(value) {
  return (typeof value !== 'string' ? '' : value)
    .replace(/[øØæÆœŒłŁßđĐðÐþÞı]/g, (letter) => PLAIN_LETTERS[letter])
    .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[-'’`]/g, ' ').replace(/\s+/g, ' ').trim();
}

// Whether two matched names (see norm) are a longer and a shorter form of one
// rider's name: "ivo oliveira" and "ivo emanuel alves oliveira". Same first
// name, and every word of the shorter (at least two) in the longer. The
// scraper's same_rider() uses the same rule.
export function sameRider(a, b) {
  const x = a.split(' ');
  const y = b.split(' ');
  if (a === b) return true;
  const [small, big] = x.length <= y.length ? [x, y] : [y, x];
  return x[0] === y[0] && small.length >= 2 && small.length < big.length && small.every((w) => big.includes(w));
}

// Finishes recorded under a longer or shorter form of a drafted rider's name
// ("Juan Ayuso Pesquera" for "Juan Ayuso") count for that rider, but only
// when there is no doubt: exactly one roster name fits, no finish uses that
// roster name as it is (that would be a different rider with the shorter
// name), and no other form of the name fits it too. They are then shown
// under the roster's spelling.
export function linkNameForms(finishes, roster) {
  const rosterMatch = new Map();
  for (const r of roster) if (!rosterMatch.has(r.match)) rosterMatch.set(r.match, r.name);
  const seen = new Set(finishes.map((f) => f.match));
  const claims = new Map();
  for (const m of seen) {
    if (rosterMatch.has(m)) continue;
    const fits = [...rosterMatch.keys()].filter((r) => sameRider(r, m));
    if (fits.length !== 1 || seen.has(fits[0])) continue;
    claims.set(fits[0], [...(claims.get(fits[0]) || []), m]);
  }
  const alias = new Map();
  for (const [r, forms] of claims) if (forms.length === 1) alias.set(forms[0], r);
  if (!alias.size) return finishes;
  return finishes.map((f) => (alias.has(f.match)
    ? { ...f, match: alias.get(f.match), rider: rosterMatch.get(alias.get(f.match)) }
    : f));
}

// UTC-midnight time in ms for an Excel serial, an ISO date, M/D/YYYY, or
// "Mon D" / "Mon D YYYY". Returns null when there is no date.
export function parseDate(value, defaultYear = new Date().getUTCFullYear()) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return value > 100000 ? value : Date.UTC(1899, 11, 30) + value * 86400000;
  const s = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Date.UTC(1899, 11, 30) + (+s) * 86400000;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return Date.UTC(+m[3], +m[1] - 1, +m[2]);
  m = s.match(/^([A-Za-z]{3})[a-z]*\s+(\d{1,2})(?:\s+(\d{4}))?$/);
  if (m && MONTHS.indexOf(m[1]) >= 0) return Date.UTC(m[3] ? +m[3] : defaultYear, MONTHS.indexOf(m[1]), +m[2]);
  const parsed = new Date(s);
  return Number.isNaN(+parsed) ? null : +parsed;
}

export function formatDay(ms) {
  const d = new Date(ms);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

// Every scoring finish in the results, with its tier and points.
// `schedule` rows: { race_name, date, tier, race_type }.
// `results` rows: { Date, 'Race Name', Stage, '1st' ... '10th' }.
export function scoreResults(schedule, results, defaultYear) {
  const tierOf = {};
  for (const row of schedule || []) tierOf[(row.race_name || '').trim()] = (row.tier || '').trim();
  const finishes = [];
  for (const row of results || []) {
    const race = (row['Race Name'] || '').trim();
    if (!race || !row['1st'] || String(row['1st']).trim() === '') continue;
    const date = parseDate(row.Date, defaultYear);
    const tier = tierOf[race];
    PLACE_COLUMNS.forEach((column, i) => {
      const rider = String(row[column] || '').trim();
      if (!rider) return;
      finishes.push({
        date, race, stage: String(row.Stage || '').trim(), rider, match: norm(rider),
        place: i + 1, tier, pts: (ANNUAL_TIER[tier] || {})[i + 1] || 0,
      });
    });
  }
  return finishes;
}

// Season points for every rider in the results, best first. Used for the
// "undrafted" list and to rank the rider pool.
export function riderTotals(finishes) {
  const byMatch = new Map();
  for (const f of finishes) {
    let row = byMatch.get(f.match);
    if (!row) { row = { rider: f.rider, match: f.match, pts: 0, wins: 0, podiums: 0, top10: 0 }; byMatch.set(f.match, row); }
    row.pts += f.pts;
    if (f.place === 1) row.wins += 1;
    if (f.place <= 3) row.podiums += 1;
    if (f.place <= 10) row.top10 += 1;
  }
  return [...byMatch.values()].sort((a, b) => b.pts - a.pts);
}

// Full league computation.
//   owners   the two player ids, in display order
//   entries  roster rows in pick order:
//            { name, owner, add?, drop?, replaces? }   (add/drop in ms; a
//            replacement names the rider it took over from in `replaces`)
//   schedule, results   spreadsheet rows as objects (see scoreResults)
export function computeAnnual({ owners, entries, schedule, results, defaultYear }) {
  const riders = (entries || []).map((entry, i) => ({
    name: entry.name,
    owner: entry.owner,
    add: entry.add != null ? entry.add : START_OF_TIME,
    drop: entry.drop != null ? entry.drop : null,
    replaces: (entry.replaces || '').trim(),
    match: norm(entry.name),
    index: i,
  }));

  // Draft slot: base riders count up per owner; a replacement inherits the
  // slot of the rider it (eventually) replaced.
  const count = {};
  for (const r of riders) {
    if (!r.replaces) { count[r.owner] = (count[r.owner] || 0) + 1; r.slot = count[r.owner]; }
  }
  const baseOf = {};
  for (const r of riders) if (!r.replaces) baseOf[`${r.owner}|${r.match}`] = r;
  const slotFor = (rider) => {
    let current = rider;
    for (let guard = 0; current.replaces && guard < 20; guard += 1) {
      const target = baseOf[`${current.owner}|${norm(current.replaces)}`]
        || riders.find((x) => x.owner === current.owner && x.match === norm(current.replaces));
      if (!target) break;
      if (!target.replaces) return target.slot;
      current = target;
    }
    return rider.slot;
  };
  for (const r of riders) r.effSlot = r.replaces ? slotFor(r) : r.slot;

  // Who currently holds each rider (not dropped, not since replaced).
  const replacedAt = {};
  for (const r of riders) {
    if (!r.replaces) continue;
    const key = `${r.owner}|${norm(r.replaces)}`;
    if (replacedAt[key] == null || r.add > replacedAt[key]) replacedAt[key] = r.add;
  }
  const activeOwner = {};
  for (const r of riders) {
    if (r.drop != null) continue;
    const later = replacedAt[`${r.owner}|${r.match}`];
    if (later != null && later > r.add) continue;
    activeOwner[r.match] = r.owner;
  }

  const finishes = linkNameForms(scoreResults(schedule, results, defaultYear), riders);

  // Give each finish to whoever held the rider that day. If two roster rows
  // match, the earlier row wins.
  const rowsByMatch = {};
  for (const r of riders) (rowsByMatch[r.match] = rowsByMatch[r.match] || []).push(r);
  const holder = (match, date) => {
    for (const r of rowsByMatch[match] || []) {
      if (date >= r.add && date <= (r.drop != null ? r.drop : FAR_FUTURE)) return r;
    }
    return null;
  };
  const scored = [];
  for (const f of finishes) {
    const row = holder(f.match, f.date);
    if (row) scored.push({ ...f, owner: row.owner, rosterIndex: row.index });
  }

  // Totals and the running score by date.
  const dates = [...new Set(scored.map((s) => s.date))].sort((a, b) => a - b);
  const byDateOwner = {};
  for (const s of scored) byDateOwner[`${s.date}|${s.owner}`] = (byDateOwner[`${s.date}|${s.owner}`] || 0) + s.pts;
  const running = Object.fromEntries(owners.map((o) => [o, 0]));
  const timeline = dates.map((date) => {
    for (const o of owners) running[o] += byDateOwner[`${date}|${o}`] || 0;
    return { date, label: formatDay(date), totals: { ...running } };
  });
  const totals = { ...running };
  const [a, b] = owners;
  const leader = totals[a] === totals[b] ? null : (totals[a] > totals[b] ? a : b);
  const allDates = finishes.map((f) => f.date).filter((d) => d != null);

  // Points per roster row (a re-added rider scores separately in each stint).
  const rowPts = {};
  for (const s of scored) rowPts[s.rosterIndex] = (rowPts[s.rosterIndex] || 0) + s.pts;

  // Rosters: base riders by slot, replacements listed under the slot they took.
  const rosters = {};
  for (const owner of owners) {
    const mine = riders.filter((r) => r.owner === owner);
    const list = [];
    for (const base of mine.filter((r) => !r.replaces).sort((x, y) => x.slot - y.slot)) {
      list.push({ slot: base.slot, rider: base.name, pts: rowPts[base.index] || 0, isSub: false, dropped: base.drop != null, replaces: '' });
      for (const sub of mine.filter((r) => r.replaces && r.effSlot === base.slot).sort((x, y) => x.add - y.add || x.index - y.index)) {
        list.push({ slot: base.slot, rider: sub.name, pts: rowPts[sub.index] || 0, isSub: true, dropped: sub.drop != null, replaces: sub.replaces, addLabel: formatDay(sub.add) });
      }
    }
    rosters[owner] = list;
  }

  // Whole-field leaderboard, and the best riders nobody holds.
  const teamPts = {};
  for (const s of scored) teamPts[s.match] = (teamPts[s.match] || 0) + s.pts;
  const leaderboard = riderTotals(finishes).map((row, i) => ({
    rank: i + 1, rider: row.rider, owner: activeOwner[row.match] || null, season: row.pts, team: teamPts[row.match] || 0,
  }));
  const freeAgents = leaderboard.filter((row) => !row.owner).map((row, i) => ({ rank: i + 1, rider: row.rider, pts: row.season }));

  // Every scoring result for a player's riders, newest first.
  const history = scored.slice()
    .sort((x, y) => y.date - x.date || x.race.localeCompare(y.race) || x.place - y.place)
    .map((s) => ({
      date: s.date, label: formatDay(s.date), race: s.race,
      stage: /one day/i.test(s.stage) ? '' : s.stage,
      rider: s.rider, owner: s.owner, place: s.place, pts: s.pts, tier: s.tier,
    }));

  const stats = {};
  for (const owner of owners) {
    const mine = scored.filter((s) => s.owner === owner);
    stats[owner] = {
      wins: mine.filter((s) => s.place === 1).length,
      podiums: mine.filter((s) => s.place <= 3).length,
      top10: mine.filter((s) => s.place <= 10).length,
    };
  }

  // Points by draft tier: picks 1-5, 6-10, and so on.
  const tiers = [];
  for (let from = 1; from <= ROSTER_SIZE; from += TIER_GROUP_SIZE) {
    const to = from + TIER_GROUP_SIZE - 1;
    const pts = Object.fromEntries(owners.map((o) => [o, 0]));
    for (const r of riders) {
      if (r.effSlot >= from && r.effSlot <= to && pts[r.owner] != null) pts[r.owner] += rowPts[r.index] || 0;
    }
    tiers.push({ label: `Picks ${from}–${to}`, pts });
  }

  const scoredRaces = new Set(finishes.map((f) => f.race));
  const calendar = (schedule || []).map((row) => ({
    race: (row.race_name || '').trim(), date: String(row.date || '').trim(),
    tier: (row.tier || '').trim(), type: (row.race_type || '').trim(),
    scored: scoredRaces.has((row.race_name || '').trim()),
  }));

  return {
    owners, totals, leader, lead: Math.abs(totals[a] - totals[b]),
    races: scoredRaces.size,
    lastDate: allDates.length ? formatDay(Math.max(...allDates)) : '',
    timeline, rosters, leaderboard, freeAgents, history, stats, tiers, calendar,
  };
}
