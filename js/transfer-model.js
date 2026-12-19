// Annual League transfers: windows, limits and document shapes, with no
// Firebase imports, so the site and the tests build exactly the same writes.
// firestore.rules enforces the same windows and limits; keep the two in step.
//
// Rules
// - There is one window before each Grand Tour. It opens four days before the
//   race starts and closes when the race's first day begins (00:00 UTC).
// - Each player can make three swaps in each window, one at a time in turn:
//   the player with fewer points goes first (if level, whoever picked second
//   in the draft). A player can say they are done; then the other player
//   carries on alone.
// - A swap drops one of your riders and brings in a rider nobody holds.
// - Swaps take effect when the race starts: the outgoing rider scores for you
//   up to the day before, the incoming rider from the first day on. A dropped
//   rider keeps the points he scored while he was yours.
import { riderKey, otherMember, draftScoresFrom } from './draft-model.js';

const DAY = 86400000;

export const SWAPS_PER_WINDOW = 3;

export const TRANSFER_WINDOWS = [
  { id: 'giro', race: "Giro d'Italia", opens: Date.UTC(2027, 4, 4), closes: Date.UTC(2027, 4, 8) },
  { id: 'tour', race: 'Tour de France', opens: Date.UTC(2027, 5, 28), closes: Date.UTC(2027, 6, 2) },
  { id: 'vuelta', race: 'Vuelta a España', opens: Date.UTC(2027, 7, 31), closes: Date.UTC(2027, 8, 4) },
];

export function windowById(id) {
  return TRANSFER_WINDOWS.find((w) => w.id === id) || null;
}

// The window that is open at `now`, or null.
export function openWindow(now = Date.now()) {
  return TRANSFER_WINDOWS.find((w) => now >= w.opens && now < w.closes) || null;
}

// The next window that has not opened yet, or null after the last one.
export function nextWindow(now = Date.now()) {
  return TRANSFER_WINDOWS.find((w) => now < w.opens) || null;
}

export function countKey(uid, windowId) {
  return `${uid}_${windowId}`;
}

export function swapsUsed(transfers, uid, windowId) {
  return ((transfers && transfers.counts) || {})[countKey(uid, windowId)] || 0;
}

// Who goes first in a window: once recorded (by the window's first swap or
// "done"), that; before then, the player with fewer points (`totals`: uid ->
// points), or if level, whoever picked second in the draft.
export function firstInWindow({ transfers, windowId, totals, draft, memberIds }) {
  const recorded = transfers && transfers.first && transfers.first[windowId];
  if (recorded) return recorded;
  const [a, b] = memberIds || [];
  const ta = (totals && totals[a]) || 0;
  const tb = (totals && totals[b]) || 0;
  if (ta !== tb) return ta < tb ? a : b;
  return otherMember(memberIds, draft && draft.firstUid) || a;
}

// Whose turn it is in a window, and who is done. Same as firestore.rules.
export function windowTurn({ transfers, windowId, first, memberIds }) {
  const other = otherMember(memberIds, first);
  const counts = (transfers && transfers.counts) || {};
  const doneMap = (transfers && transfers.done) || {};
  const used = (uid) => counts[countKey(uid, windowId)] || 0;
  const isDone = (uid) => !!doneMap[countKey(uid, windowId)] || used(uid) >= SWAPS_PER_WINDOW;
  let turn = null;
  if (!isDone(first) && !isDone(other)) turn = used(first) <= used(other) ? first : other;
  else if (!isDone(first)) turn = first;
  else if (!isDone(other)) turn = other;
  return { first, turn, done: { [first]: isDone(first), [other]: isDone(other) } };
}

// Who holds which rider right now, from the finished draft plus every swap.
// Returns { holders: Map(key -> { uid, name, outPick }), rosters: { uid: [...] } }
// where outPick is the rider's position in the draft's pick list, or -1 for a
// rider who came in by transfer.
export function rosterState(draft, transfers) {
  const dropped = new Set((transfers && transfers.dropped) || []);
  const held = (transfers && transfers.held) || {};
  const names = {};
  for (const move of (transfers && transfers.moves) || []) names[move.inKey] = move.inName;
  const holders = new Map();
  (draft ? draft.picks : []).forEach((pick, index) => {
    if (!dropped.has(pick.key)) holders.set(pick.key, { uid: pick.uid, name: pick.name, key: pick.key, outPick: index });
  });
  for (const [key, uid] of Object.entries(held)) {
    holders.set(key, { uid, name: names[key] || key, key, outPick: -1 });
  }
  const rosters = {};
  for (const rider of holders.values()) (rosters[rider.uid] = rosters[rider.uid] || []).push(rider);
  return { holders, rosters };
}

// Returns a message if `uid` cannot make this swap right now, otherwise null.
// `out` is one of the player's current riders (from rosterState); `incoming`
// is { name }.
export function swapProblem({ draft, transfers, league, uid, out, incoming, first, now = Date.now() }) {
  if (!draft || draft.status !== 'done') return 'Transfers open once the draft is complete.';
  const window = openWindow(now);
  if (!window) return 'No transfer window is open right now.';
  if (swapsUsed(transfers, uid, window.id) >= SWAPS_PER_WINDOW) {
    return `You have used all ${SWAPS_PER_WINDOW} swaps for this window.`;
  }
  if (first) {
    const t = windowTurn({ transfers, windowId: window.id, first, memberIds: league.memberIds });
    if (t.done[uid]) return 'You are done swapping in this window.';
    if (t.turn !== uid) return 'It is not your turn to swap. You take turns, one swap each.';
  }
  const { holders } = rosterState(draft, transfers);
  const mine = out && holders.get(out.key);
  if (!mine || mine.uid !== uid) return 'Choose one of your own riders to swap out.';
  const name = String((incoming && incoming.name) || '').replace(/\s+/g, ' ').trim();
  const key = riderKey(name);
  if (!key) return 'Choose a rider to bring in.';
  if (name.length > 80) return 'That name is too long.';
  if (key === out.key) return 'Choose a different rider to bring in.';
  if ((league.excluded || []).includes(key) || ((draft && draft.excluded) || []).includes(key)) return `${name} is left out of this league.`;
  if (holders.has(key)) return `${holders.get(key).name} is already on a roster.`;
  return null;
}

// The transfers document after one more swap. `transfers` is the current
// document, or null before the league's first swap.
export function buildSwap({ draft, transfers, uid, out, incoming, now, windowId, first }) {
  const current = { moves: [], dropped: [], held: {}, counts: {}, first: {}, ...(transfers || {}) };
  const inName = String(incoming.name).replace(/\s+/g, ' ').trim();
  const inKey = riderKey(inName);
  const { holders } = rosterState(draft, transfers);
  const mine = holders.get(out.key);
  const held = { ...current.held };
  let dropped = current.dropped;
  if (mine.outPick >= 0) dropped = [...current.dropped, out.key];
  else delete held[out.key];
  held[inKey] = uid;
  const key = countKey(uid, windowId);
  const next = {
    moves: [...current.moves, {
      uid, window: windowId, outKey: out.key, outName: mine.name, outPick: mine.outPick, inKey, inName,
    }],
    dropped,
    held,
    counts: { ...current.counts, [key]: (current.counts[key] || 0) + 1 },
    first: { ...current.first, [windowId]: current.first[windowId] || first },
    updatedAt: now,
  };
  return transfers ? next : { game: 'annual', ...next, done: {}, createdAt: now };
}

// Saying you are done swapping in a window (on your turn).
export function buildDone({ transfers, uid, windowId, first, now }) {
  const current = { first: {}, done: {}, ...(transfers || {}) };
  const next = {
    first: { ...current.first, [windowId]: current.first[windowId] || first },
    done: { ...current.done, [countKey(uid, windowId)]: true },
    updatedAt: now,
  };
  return transfers ? next : { game: 'annual', moves: [], dropped: [], held: {}, counts: {}, ...next, createdAt: now };
}

// Roster rows for the scoring engine: the draft picks in order, then each
// swap. The outgoing rider's row gets a drop date (the day before the race
// starts); the incoming rider is added from the race's first day and inherits
// the outgoing rider's draft slot.
export function entriesWithTransfers(draft, transfers) {
  const add = draftScoresFrom(draft);
  const entries = (draft ? draft.picks : []).map((pick) => ({ name: pick.name, owner: pick.uid, key: pick.key, ...(add == null ? {} : { add }) }));
  for (const move of (transfers && transfers.moves) || []) {
    const window = windowById(move.window);
    if (!window) continue;
    const start = window.closes;
    let outgoing = null;
    for (const entry of entries) {
      if (entry.owner === move.uid && entry.key === move.outKey && entry.drop == null) outgoing = entry;
    }
    if (outgoing) outgoing.drop = start - DAY;
    entries.push({ name: move.inName, owner: move.uid, key: move.inKey, add: start, replaces: move.outName });
  }
  return entries.map(({ key, ...entry }) => entry);
}

// Every swap, newest first, with the window's race name.
export function transferLog(transfers) {
  return ((transfers && transfers.moves) || []).map((move, i) => ({
    ...move, number: i + 1, race: (windowById(move.window) || {}).race || move.window,
  })).reverse();
}
