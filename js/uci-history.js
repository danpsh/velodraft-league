// A rider's UCI points in recent seasons, for the card that opens when you
// tap a rider's name in the draft room. Each season is a file like
// data/uci-2026.json ({ season, riders: [{ rank, name, team, points }] }),
// pasted in by hand from the UCI season ranking. A missing file is skipped.
import { UCI_HISTORY_URLS } from './config.js';
import { sameRider } from './annual-engine.js';
import { riderKey } from './draft-model.js';

let historyPromise = null;
export function loadUciHistory() {
  if (!historyPromise) {
    historyPromise = Promise.all(UCI_HISTORY_URLS.map((url) => fetch(url, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)))
      .then((seasons) => seasons.filter((s) => s && Array.isArray(s.riders)));
  }
  return historyPromise;
}

// [{ season, points, rank, listed }] for a rider, newest season first.
// `listed` is how deep that season's list goes (e.g. 300): a rider not on it
// has points null and is shown as "outside the top 300".
export function riderHistory(seasons, name) {
  const key = riderKey(name);
  return [...seasons]
    .sort((a, b) => b.season - a.season)
    .map((s) => {
      const hit = s.riders.find((r) => riderKey(r.name) === key)
        || s.riders.find((r) => sameRider(riderKey(r.name), key));
      return {
        season: s.season,
        points: hit ? Math.round(hit.points) : null,
        rank: hit ? (hit.rank || s.riders.indexOf(hit) + 1) : null,
        listed: s.riders.length,
      };
    });
}
