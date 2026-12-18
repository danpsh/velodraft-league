// UCI Points League: each rider scores every UCI point he earns in the
// season, whatever the race. No add/drops: a roster is the 30 riders drafted.
//
// The points come from the scraper's file (data/uci-2027.json), built from
// ProCyclingStats' UCI season ranking:
//   { season, updated, dates: [refresh dates],
//     riders: [{ name, team, points, w: [points at each of `dates`] }] }
// `w` is the rider's running total at each refresh, for the gap chart.
//
// Drafts made elsewhere use other spellings ("Isaac del Toro Romero",
// "Thomas Pidcock"), so names are linked to the ranking's the same way the
// Annual League links name forms, plus common short first names.
import { norm, sameRider } from './annual-engine.js';

export const UCI_PICKS_EACH = 30;

// Short and long forms of first names, both ways.
const NICKNAMES = [
  ['tom', 'thomas'], ['ben', 'benjamin'], ['matt', 'matthew'], ['mike', 'michael'], ['alex', 'alexander'],
  ['alex', 'alexandre'], ['alex', 'alejandro'], ['chris', 'christopher'], ['dan', 'daniel'], ['nick', 'nicholas'],
  ['sam', 'samuel'], ['will', 'william'], ['fred', 'frederik'], ['max', 'maximilian'], ['jon', 'jonathan'],
];
const firstNames = (word) => [word, ...NICKNAMES.filter((p) => p.includes(word)).map((p) => (p[0] === word ? p[1] : p[0]))];

// Every way a drafted name might be written in the ranking.
function forms(key) {
  const [first, ...rest] = key.split(' ');
  return firstNames(first).map((f) => [f, ...rest].join(' '));
}

// Links each drafted name to a ranking entry: the same name, or a longer or
// shorter form of it (or with a short first name), when exactly one ranking
// name fits. Returns Map(drafted key -> ranking entry).
export function linkRiders(drafted, ranking) {
  const byKey = new Map();
  for (const r of ranking) {
    const k = norm(r.name);
    if (k && !byKey.has(k)) byKey.set(k, r);
  }
  const keys = [...byKey.keys()];
  const out = new Map();
  for (const d of drafted) {
    const key = norm(d);
    const exact = forms(key).find((f) => byKey.has(f));
    if (exact) { out.set(key, byKey.get(exact)); continue; }
    const fits = keys.filter((k) => forms(key).some((f) => sameRider(f, k)));
    if (fits.length === 1) out.set(key, byKey.get(fits[0]));
  }
  return out;
}

// The league's score.
//   players  [{ uid, name, slot }]
//   picks    [{ key, name, uid, match? }] in draft order; `match` is the
//            ranking's spelling when the drafted one differs too much
//            ("Christian Scaroni" for "Cristian Scaroni")
//   ranking  the scraper's file (or null before the first refresh)
// Returns { totals, rosters: { uid: [{ pick, name, team, points, linked }] },
//   leader, lead, top: [...], weeks: [{ date, totals }] }.
export function scoreUci({ players, picks, ranking }) {
  const riders = (ranking && ranking.riders) || [];
  const nameOf = (p) => p.match || p.name;
  const linked = linkRiders(picks.map(nameOf), riders);
  const rosters = Object.fromEntries(players.map((p) => [p.uid, []]));
  const totals = Object.fromEntries(players.map((p) => [p.uid, 0]));
  picks.forEach((p, i) => {
    const hit = linked.get(norm(nameOf(p)));
    const points = hit ? Math.round(hit.points * 100) / 100 : 0;
    if (!rosters[p.uid]) return;
    rosters[p.uid].push({ pick: i + 1, name: p.name, team: hit ? hit.team : '', points, linked: !!hit, as: hit ? hit.name : '' });
    totals[p.uid] += points;
  });
  for (const uid of Object.keys(totals)) totals[uid] = Math.round(totals[uid] * 100) / 100;
  for (const uid of Object.keys(rosters)) rosters[uid].sort((a, b) => b.points - a.points || a.pick - b.pick);
  const [a, b] = players.map((p) => p.uid);
  const lead = Math.round(Math.abs(totals[a] - totals[b]) * 100) / 100;
  const leader = totals[a] === totals[b] ? null : (totals[a] > totals[b] ? a : b);
  // The running totals at each refresh, for the gap chart.
  const weeks = ((ranking && ranking.dates) || []).map((date, i) => {
    const t = Object.fromEntries(players.map((p) => [p.uid, 0]));
    picks.forEach((p) => {
      const hit = linked.get(norm(nameOf(p)));
      if (hit && t[p.uid] !== undefined) t[p.uid] += (hit.w && hit.w[i]) || 0;
    });
    return { date, totals: t };
  });
  const top = players.flatMap((p) => rosters[p.uid].map((r) => ({ ...r, uid: p.uid })))
    .filter((r) => r.points > 0).sort((x, y) => y.points - x.points).slice(0, 10);
  return { totals, rosters, leader, lead, top, weeks, updated: ranking ? ranking.updated : null };
}

// Points with up to two decimals, as the UCI gives them ("1,234.5").
export function fmtPoints(n) {
  return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
}
