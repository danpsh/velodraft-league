// Grand Tour scoring, with no Firebase imports, so the site and the tests use
// exactly the same code. The 2027 rules (see GT_POINTS in season-model.js):
//   - stage results: the top 12 of every stage score, and stage points add up
//   - GC (top 10) and the three jerseys (top 3 in each) count only as they
//     stand after the latest stage: they are a snapshot, not a running total
//   - a rider swapped in on a rest day takes the dropped rider's draft slot
//     and scores from the next stage on, with no penalty
// A rider counts for whoever has him on the stage in question.
import { riderKey } from './draft-model.js';
import { GT_POINTS } from './season-model.js';
import { sameRider } from './annual-engine.js';

export const JERSEYS = [
  { id: 'points', label: 'Points', short: 'Points' },
  { id: 'mountains', label: 'Mountains', short: 'KOM' },
  { id: 'youth', label: 'Youth', short: 'Youth' },
];

// A rider's draft-order group, five picks at a time ("Picks 1–5").
export const GT_TIER_SIZE = 5;

const clean = (list) => (Array.isArray(list) ? list.map((n) => String(n || '').trim()) : []);
const filled = (list) => clean(list).some(Boolean);

// Who held which rider when. `picks` are in draft order ({ key, name, uid });
// each player's own picks are numbered 1, 2, 3… as their slots. `moves` are
// rest-day swaps in order ({ uid, outKey, inKey, inName, afterStage }): the
// rider out stops scoring after `afterStage`, the rider in starts the stage
// after it, in the same slot.
export function gtStints(picks, moves = []) {
  const stints = [];
  const count = {};
  for (const p of picks || []) {
    count[p.uid] = (count[p.uid] || 0) + 1;
    stints.push({ uid: p.uid, key: p.key || riderKey(p.name), name: p.name, slot: count[p.uid], from: 1, to: Infinity, isSub: false, replaces: '' });
  }
  for (const m of moves || []) {
    const out = stints.find((s) => s.uid === m.uid && s.key === m.outKey && s.to === Infinity);
    if (!out) continue;
    out.to = m.afterStage;
    stints.push({ uid: m.uid, key: m.inKey || riderKey(m.inName), name: m.inName, slot: out.slot, from: m.afterStage + 1, to: Infinity, isSub: true, replaces: out.name });
  }
  return stints;
}

// The GC and jersey points each rider would get from one stage's standings.
function snapshotOf(stage) {
  const pts = new Map();
  const add = (key, n, cat) => {
    const row = pts.get(key) || { gc: 0, jersey: 0 };
    row[cat] += n;
    pts.set(key, row);
  };
  clean(stage.gc).forEach((name, i) => { if (name && GT_POINTS.gc[i]) add(riderKey(name), GT_POINTS.gc[i], 'gc'); });
  for (const j of JERSEYS) {
    clean(stage[j.id]).forEach((name, i) => { if (name && GT_POINTS.jersey[i]) add(riderKey(name), GT_POINTS.jersey[i], 'jersey'); });
  }
  return pts;
}

// Scores a Grand Tour for two players.
//   owners  the two uids, in seat order
//   picks   the draft, in pick order
//   moves   rest-day swaps (see gtStints)
//   stages  [{ stage, date, results: [12 names], gc: [10], points: [3],
//             mountains: [3], youth: [3] }]; a stage with no results (say,
//             neutralised) is listed but scores nothing
// Returns { totals, parts, leader, lead, stagesDone, latest, days, rosters,
//   standings, freeAgents, stats, tiers }; see the comments below.
// Results recorded under a longer or shorter form of a rostered rider's name
// ("Derek Gee-West" for "Derek Gee") count for that rider, on the same terms
// as the Annual League (see linkNameForms in annual-engine.js): exactly one
// roster name fits, the roster's own form never appears in the results, and
// no other form fits it too. Returns the stages with those names rewritten.
export function linkGtNames(stages, rosterNames) {
  const roster = new Map();
  for (const n of rosterNames) if (!roster.has(riderKey(n))) roster.set(riderKey(n), n);
  const fields = ['results', 'gc', ...JERSEYS.map((j) => j.id)];
  const seen = new Set();
  for (const st of stages || []) for (const f of fields) for (const n of clean(st[f])) if (n) seen.add(riderKey(n));
  const claims = new Map();
  for (const m of seen) {
    if (roster.has(m)) continue;
    const fits = [...roster.keys()].filter((r) => sameRider(r, m));
    if (fits.length !== 1 || seen.has(fits[0])) continue;
    (claims.get(fits[0]) || claims.set(fits[0], []).get(fits[0])).push(m);
  }
  const alias = new Map();
  for (const [r, forms] of claims) if (forms.length === 1) alias.set(forms[0], roster.get(r));
  if (!alias.size) return stages;
  const fix = (n) => (n && alias.has(riderKey(n)) ? alias.get(riderKey(n)) : n);
  return (stages || []).map((st) => {
    const out = { ...st };
    for (const f of fields) if (Array.isArray(st[f])) out[f] = st[f].map(fix);
    return out;
  });
}

export function computeGrandTour({ owners, picks, moves = [], stages: rawStages }) {
  const stints = gtStints(picks, moves);
  const stages = linkGtNames(rawStages, stints.map((s) => s.name));
  const ownerAt = (key, s) => stints.find((x) => x.key === key && x.from <= s && s <= x.to) || null;
  const list = [...(stages || [])].sort((a, b) => a.stage - b.stage);
  const zero = () => Object.fromEntries(owners.map((o) => [o, 0]));

  const stintPts = new Map(stints.map((s) => [s, { stage: 0, gc: 0, jersey: 0 }]));
  const stagePts = zero();
  const stats = Object.fromEntries(owners.map((o) => [o, { wins: 0, podiums: 0, top12: 0, daysWon: 0 }]));
  const days = [];
  let snapshot = null;
  let snapStage = null;
  let latest = 0;

  for (const st of list) {
    const ran = filled(st.results);
    if (ran || filled(st.gc)) latest = st.stage;
    const finishes = [];
    const pts = zero();
    clean(st.results).forEach((name, i) => {
      if (!name || !GT_POINTS.stage[i]) return;
      const holder = ownerAt(riderKey(name), st.stage);
      if (!holder) return;
      const n = GT_POINTS.stage[i];
      pts[holder.uid] += n;
      stagePts[holder.uid] += n;
      stintPts.get(holder).stage += n;
      finishes.push({ rider: holder.name, owner: holder.uid, place: i + 1, pts: n });
      if (i === 0) stats[holder.uid].wins += 1;
      if (i < 3) stats[holder.uid].podiums += 1;
      stats[holder.uid].top12 += 1;
    });
    if (filled(st.gc)) { snapshot = snapshotOf(st); snapStage = st.stage; }
    // Where the score stood after this stage: stage points so far plus the
    // GC and jerseys as they stood then, for whoever held those riders.
    const standing = { ...stagePts };
    if (snapshot) {
      for (const [key, v] of snapshot) {
        const holder = ownerAt(key, st.stage);
        if (holder) standing[holder.uid] += v.gc + v.jersey;
      }
    }
    let winner = null;
    if (ran && pts[owners[0]] !== pts[owners[1]]) winner = pts[owners[0]] > pts[owners[1]] ? owners[0] : owners[1];
    if (winner) stats[winner].daysWon += 1;
    const first = clean(st.results)[0] || '';
    days.push({
      stage: st.stage, date: st.date, ran, winnerRider: first,
      winnerOwner: first ? (ownerAt(riderKey(first), st.stage) || {}).uid || null : null,
      pts, winner, margin: winner ? Math.abs(pts[owners[0]] - pts[owners[1]]) : 0,
      finishes, standing,
    });
  }

  // The GC and jerseys count once, as they stand after the latest stage.
  const parts = Object.fromEntries(owners.map((o) => [o, { stage: stagePts[o], gc: 0, jersey: 0 }]));
  if (snapshot) {
    for (const [key, v] of snapshot) {
      const holder = ownerAt(key, latest || snapStage);
      if (!holder) continue;
      parts[holder.uid].gc += v.gc;
      parts[holder.uid].jersey += v.jersey;
      const sp = stintPts.get(holder);
      sp.gc += v.gc;
      sp.jersey += v.jersey;
    }
  }
  const totals = Object.fromEntries(owners.map((o) => [o, parts[o].stage + parts[o].gc + parts[o].jersey]));
  const [a, b] = owners;
  const leader = totals[a] === totals[b] ? null : (totals[a] > totals[b] ? a : b);

  // Rosters: by slot, the drafted rider first, then anyone swapped in.
  const rosters = Object.fromEntries(owners.map((o) => [o, stints
    .filter((s) => s.uid === o)
    .sort((x, y) => x.slot - y.slot || x.from - y.from)
    .map((s) => {
      const p = stintPts.get(s);
      return {
        slot: s.slot, rider: s.name, key: s.key, isSub: s.isSub, replaces: s.replaces,
        dropped: s.to !== Infinity, from: s.from, to: s.to === Infinity ? null : s.to,
        stage: p.stage, gc: p.gc, jersey: p.jersey, pts: p.stage + p.gc + p.jersey,
      };
    })]));

  // Points by draft group: picks 1–5, 6–10, …
  const tiers = [];
  const slots = Math.max(0, ...stints.map((s) => s.slot));
  for (let start = 1; start <= slots; start += GT_TIER_SIZE) {
    const end = Math.min(slots, start + GT_TIER_SIZE - 1);
    const pts = zero();
    for (const o of owners) for (const r of rosters[o]) if (r.slot >= start && r.slot <= end) pts[o] += r.pts;
    tiers.push({ label: `Picks ${start}–${end}`, pts });
  }

  // The latest standings, with who holds each rider.
  const standings = { stage: latest, gc: [], jerseys: {} };
  const final = list.slice().reverse().find((st) => filled(st.gc));
  if (final) {
    const row = (name, i, table) => {
      const holder = ownerAt(riderKey(name), latest);
      return { place: i + 1, rider: name, owner: holder ? holder.uid : null, pts: table[i] || 0 };
    };
    standings.gc = clean(final.gc).filter(Boolean).map((n, i) => row(n, i, GT_POINTS.gc));
    for (const j of JERSEYS) standings.jerseys[j.id] = clean(final[j.id]).filter(Boolean).map((n, i) => row(n, i, GT_POINTS.jersey));
  }

  // Riders nobody drafted or swapped in, by the points they would have scored.
  const owned = new Set(stints.map((s) => s.key));
  const loose = new Map();
  const bump = (name, n) => {
    const key = riderKey(name);
    if (!key || owned.has(key)) return;
    const row = loose.get(key) || { rider: name, pts: 0 };
    row.pts += n;
    loose.set(key, row);
  };
  for (const st of list) clean(st.results).forEach((n, i) => { if (n && GT_POINTS.stage[i]) bump(n, GT_POINTS.stage[i]); });
  if (final) {
    clean(final.gc).forEach((n, i) => { if (n && GT_POINTS.gc[i]) bump(n, GT_POINTS.gc[i]); });
    for (const j of JERSEYS) clean(final[j.id]).forEach((n, i) => { if (n && GT_POINTS.jersey[i]) bump(n, GT_POINTS.jersey[i]); });
  }
  const freeAgents = [...loose.values()]
    .sort((x, y) => y.pts - x.pts || x.rider.localeCompare(y.rider))
    .map((r, i) => ({ ...r, rank: i + 1 }));

  return {
    totals, parts, leader, lead: Math.abs(totals[a] - totals[b]),
    stagesDone: days.filter((d) => d.ran).length, latest, days, rosters, standings, freeAgents, stats, tiers,
  };
}

// Pick order for a Grand Tour draft: a full snake. Pick `n` (from 0) belongs
// to seat 0 (who won the coin flip) or seat 1: A, B, B, A, A, B, B, A …
export function gtSeatForPick(n) {
  return Math.floor(n / 2) % 2 === 0 ? (n % 2) : 1 - (n % 2);
}

// Every rider's points in the race so far, whoever holds him: stage points
// plus the latest GC and jersey standings. Map(rider key -> points).
export function gtRiderPoints(stages) {
  const pts = new Map();
  const add = (name, n) => { const key = riderKey(name); if (key && n) pts.set(key, (pts.get(key) || 0) + n); };
  const list = [...(stages || [])].sort((a, b) => a.stage - b.stage);
  for (const st of list) clean(st.results).forEach((n, i) => add(n, GT_POINTS.stage[i] || 0));
  const final = list.slice().reverse().find((st) => filled(st.gc));
  if (final) {
    clean(final.gc).forEach((n, i) => add(n, GT_POINTS.gc[i] || 0));
    for (const j of JERSEYS) clean(final[j.id]).forEach((n, i) => add(n, GT_POINTS.jersey[i] || 0));
  }
  return pts;
}
