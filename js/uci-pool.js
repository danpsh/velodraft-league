// The UCI Points League's draft list, shared by the draft room and the mock
// draft's bot.
import { loadRiderPool, loadUciLastSeason } from './feed.js';
import { sameRider } from './annual-engine.js';
import { riderKey } from './draft-model.js';

let cached = null;

// Riders who retired or are suspended, kept by hand in data/rider-status.json.
let statusPromise = null;
export function loadRiderStatus() {
  if (!statusPromise) {
    statusPromise = fetch('data/rider-status.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((s) => ({ retired: (s && s.retired) || [], suspended: (s && s.suspended) || [] }));
  }
  return statusPromise;
}

// The status entry for a rider name (same rider under a longer or shorter
// name counts), or null.
export function statusFor(list, name) {
  const key = riderKey(name);
  return list.find((s) => sameRider(riderKey(s.name), key)) || null;
}

// What to warn about before drafting a rider: suspended, or no 2027 team.
export function riderFlag(rider, status) {
  const banned = statusFor(status.suspended, rider.name);
  if (banned) return { kind: 'suspended', label: 'Suspended', note: banned.note };
  if (!rider.team) return { kind: 'noteam', label: 'No 2027 team', note: 'No 2027 team on the list yet. He may have retired or not signed anywhere, and might not race in 2027.' };
  return null;
}

// The UCI Points League's riders: everyone in the rider pool (2027 teams),
// ranked by last season's UCI points when that list is there, then by last
// season's fantasy points.
async function build() {
  const [pool, last] = await Promise.all([loadRiderPool(), loadUciLastSeason().catch(() => null)]);
  if (!last) return pool;
  const uci = new Map();
  for (const r of last.riders) uci.set(riderKey(r.name), r);
  const lastFor = (name) => {
    const key = riderKey(name);
    return uci.get(key) || last.riders.find((u) => sameRider(riderKey(u.name), key));
  };
  let riders = pool.riders.map((r, i) => {
    const hit = lastFor(r.name);
    return { ...r, pts: hit ? Math.round(hit.points) : 0, order: i };
  });
  // Riders on last season's UCI list but not in the pool still belong in it.
  for (const u of last.riders) {
    const key = riderKey(u.name);
    if (!riders.some((r) => sameRider(riderKey(r.name), key))) {
      riders.push({ name: u.name, team: u.team || '', pts: Math.round(u.points), wins: 0, order: 1e6 });
    }
  }
  // One entry per rider: the pool can hold a longer and a shorter form of
  // the same name ("Fredrik Dversnes" on his team, "Fredrik Dversnes Lavik"
  // in last season's results). Keep the one with a 2027 team.
  const kept = [];
  for (const r of riders) {
    const key = riderKey(r.name);
    const twin = kept.findIndex((k) => sameRider(riderKey(k.name), key));
    if (twin < 0) { kept.push(r); continue; }
    if (!kept[twin].team && r.team) kept[twin] = { ...r, pts: Math.max(r.pts, kept[twin].pts) };
  }
  riders = kept.sort((a, b) => b.pts - a.pts || a.order - b.order);
  return { basedOn: `${last.season} UCI points`, riders };
}

export function uciPool() {
  if (!cached) {
    // Retired riders are left off; everyone else carries a flag when there is
    // something to warn about.
    cached = Promise.all([build(), loadRiderStatus()]).then(([pool, status]) => ({
      ...pool,
      riders: pool.riders
        .filter((r) => !statusFor(status.retired, r.name))
        .map((r) => ({ ...r, flag: riderFlag(r, status) })),
    }));
    cached.catch(() => { cached = null; });
  }
  return cached;
}
