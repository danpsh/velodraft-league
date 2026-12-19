// Draft rules and document shapes, with no Firebase imports, so the site and
// the automated tests build exactly the same writes. firestore.rules checks
// these shapes and the pick order; keep the two in step.
import { norm, sameRider } from './annual-engine.js';

// Riders per player in each competition's draft.
export const PICKS_EACH = { uci: 30, annual: 30, giro: 20, tour: 20, vuelta: 20 };

export function totalPicks(gameId) {
  return (PICKS_EACH[gameId] || 0) * 2;
}

// The key a rider is stored and matched under (see annual-engine norm()).
export function riderKey(name) {
  return norm(name);
}

// The pick orders players can choose in the draft room. Drafts made before
// the choice existed use 'one-two'.
export const DRAFT_ORDERS = [
  { id: 'snake', name: 'Snake', pattern: 'A B · B A · A B · B A', about: 'The order reverses every round, so the second picker gets two in a row each time.' },
  { id: 'one-two', name: 'One, then two', pattern: 'A · B B · A B A B', about: 'First pick, then two picks for the other player, then you take turns.' },
  { id: 'alternate', name: 'Take turns', pattern: 'A B · A B · A B', about: 'One pick each, all the way through. Simplest, but it favours whoever picks first.' },
];
export const DEFAULT_ORDER = 'snake';
export const orderOf = (draft) => (draft && draft.order) || 'one-two';

// Which seat makes pick number `n` (counting from 0): 0 is whoever picks
// first, 1 is the other player.
export function seatForPick(n, order = 'one-two') {
  if (order === 'snake') return Math.floor(n / 2) % 2 === 0 ? n % 2 : 1 - (n % 2);
  if (order === 'alternate') return n % 2;
  if (n === 0) return 0;
  if (n === 1 || n === 2) return 1;
  return n % 2 === 1 ? 0 : 1;
}

export function otherMember(memberIds, uid) {
  return (memberIds || []).find((id) => id !== uid) || null;
}

// The uid on the clock for pick `n`, or null if that is not knowable yet.
export function pickerFor(n, firstUid, memberIds, order = 'one-two') {
  if (!firstUid || !memberIds || memberIds.length !== 2) return null;
  return seatForPick(n, order) === 0 ? firstUid : otherMember(memberIds, firstUid);
}

// Coin flip: returns the uid that picks first.
export function flipCoin(memberIds, random = Math.random) {
  return memberIds[random() < 0.5 ? 0 : 1];
}

// The draft document written by the first coin flip.
export function buildLobby({ gameId, firstUid, uid, now, excluded = [], order = 'one-two' }) {
  return {
    game: gameId,
    status: 'lobby',
    firstUid,
    order: validOrder(order),
    flippedBy: uid,
    total: totalPicks(gameId),
    picks: [],
    keys: [],
    excluded: draftList(excluded),
    createdAt: now,
    updatedAt: now,
  };
}

// The riders a draft can leave out, chosen in the draft room before it
// starts. Only Pogačar for now; the database checks the same list.
export const DRAFT_LEAVE_OUT = [{ key: 'tadej pogacar', name: 'Tadej Pogačar' }];
export function draftList(keys) {
  const wanted = new Set(keys || []);
  return DRAFT_LEAVE_OUT.map((r) => r.key).filter((k) => wanted.has(k));
}

// Everyone left out of a draft: by the league (older leagues chose when they
// were created) or in the draft room.
export function leftOutKeys(league, draft) {
  return new Set([...((league && league.excluded) || []), ...((draft && draft.excluded) || [])]);
}

const validOrder = (order) => (DRAFT_ORDERS.some((o) => o.id === order) ? order : DEFAULT_ORDER);

// Proposing (or changing) the setup in the lobby: who picks first, the pick
// order and who is left out. Whoever changes it last can't start the draft;
// the other player starts it, which is how they agree.
export function buildSetup({ firstUid, order, excluded, uid, now }) {
  return { firstUid, order: validOrder(order), excluded: draftList(excluded), flippedBy: uid, updatedAt: now };
}

// Changing the draft list in the lobby. It counts as a flip: whoever changes
// it can't then start the draft alone.
export function buildDraftList({ uid, now, excluded }) {
  return { excluded: draftList(excluded), flippedBy: uid, updatedAt: now };
}

// A later flip, while still in the lobby.
export function buildFlip({ firstUid, uid, now }) {
  return { firstUid, flippedBy: uid, updatedAt: now };
}

// Starting the draft. Only the player who did not make the last flip may do
// this, so nobody can flip until they like the answer and then start alone.
export function buildStart({ now }) {
  return { status: 'live', startedAt: now, updatedAt: now };
}

// Returns a message if `uid` cannot draft `rider` right now, otherwise null.
export function pickProblem(draft, league, uid, rider) {
  if (!draft || draft.status !== 'live') return 'The draft is not running.';
  const made = draft.picks.length;
  if (made >= draft.total) return 'The draft is complete.';
  if (draft.undo) return 'An undo request is waiting for an answer.';
  if (pickerFor(made, draft.firstUid, league.memberIds, orderOf(draft)) !== uid) return 'It is not your pick.';
  const name = String((rider && rider.name) || '').replace(/\s+/g, ' ').trim();
  const key = riderKey(name);
  if (!key) return 'Choose a rider.';
  if (name.length > 80) return 'That name is too long.';
  if (draft.keys.includes(key)) return `${name} has already been drafted.`;
  // The same rider under a longer or shorter name ("Daniel Martínez" and
  // "Daniel Felipe Martínez") would score twice.
  const twin = draft.picks.find((p) => sameRider(p.key, key));
  if (twin) return `${name} has already been drafted, as ${twin.name}.`;
  if (leftOutKeys(league, draft).has(key)) return `${name} is left out of this draft.`;
  return null;
}

// The update that adds one pick. `draft` is the current document.
export function buildPick(draft, { uid, rider, now }) {
  const name = String(rider.name).replace(/\s+/g, ' ').trim();
  const key = riderKey(name);
  const made = draft.picks.length;
  return {
    picks: [...draft.picks, { key, name, uid }],
    keys: [...draft.keys, key],
    status: made + 1 >= draft.total ? 'done' : 'live',
    updatedAt: now,
  };
}

// ----- Undo -----
// Either player can ask to undo the last pick. Nothing changes unless the
// other player approves. While a request is open, no picks can be made.

export function undoProblem(draft, uid) {
  if (!draft || (draft.status !== 'live' && draft.status !== 'done')) return 'The draft is not running.';
  if (!draft.picks.length) return 'There is no pick to undo.';
  if (draft.undo) return 'An undo request is already waiting for an answer.';
  return null;
}

// Asking: records who asked and which pick (by count) the request is about.
export function buildUndoRequest(draft, { uid, now }) {
  return { undo: { by: uid, at: draft.picks.length }, updatedAt: now };
}

// Declining (the other player) or cancelling (the player who asked).
export function buildUndoClear({ now }) {
  return { undo: null, updatedAt: now };
}

// Approving: the last pick comes off and the draft is live again.
export function buildUndoApprove(draft, { now }) {
  return {
    picks: draft.picks.slice(0, -1),
    keys: draft.keys.slice(0, -1),
    status: 'live',
    undo: null,
    updatedAt: now,
  };
}

// The draft as one player sees it. `draft` may be null (no coin flip yet).
export function describeDraft(draft, league, uid) {
  const memberIds = league.memberIds || [];
  const status = draft ? draft.status : 'none';
  const picks = draft ? draft.picks : [];
  const total = draft ? draft.total : 0;
  const made = picks.length;
  const onClock = status === 'live' ? pickerFor(made, draft.firstUid, memberIds, orderOf(draft)) : null;
  const undo = draft && draft.undo && made > 0
    ? { by: draft.undo.by, mine: draft.undo.by === uid, pick: { ...picks[made - 1], overall: made } }
    : null;
  const rosters = Object.fromEntries(memberIds.map((id) => [id, []]));
  picks.forEach((pick, i) => {
    if (!rosters[pick.uid]) rosters[pick.uid] = [];
    rosters[pick.uid].push({ ...pick, overall: i + 1, slot: rosters[pick.uid].length + 1 });
  });
  return {
    status,
    total,
    made,
    left: Math.max(0, total - made),
    firstUid: draft ? draft.firstUid : null,
    order: orderOf(draft),
    flippedBy: draft ? draft.flippedBy : null,
    canStart: status === 'lobby' && draft.flippedBy !== uid && memberIds.includes(uid),
    onClock,
    myTurn: onClock === uid,
    undo,
    canPick: onClock === uid && !undo,
    canAskUndo: (status === 'live' || status === 'done') && made > 0 && !undo,
    rosters,
    taken: new Set(draft ? draft.keys : []),
    log: picks.map((pick, i) => ({ ...pick, overall: i + 1 })).reverse(),
  };
}

// A Firestore timestamp, Date, or ms as ms (null if missing).
export function toMs(t) {
  if (t == null) return null;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (t instanceof Date) return +t;
  if (typeof t === 'number') return t;
  if (typeof t.seconds === 'number') return t.seconds * 1000;
  return null;
}

// Annual League riders score from the day after the draft started (UTC), so
// a league that drafts mid-season can't pick riders who have just won. A
// draft started before the first race loses nothing. null = no start date.
export function draftScoresFrom(draft) {
  const started = toMs(draft && draft.startedAt);
  if (started == null) return null;
  return (Math.floor(started / 86400000) + 1) * 86400000;
}

// Roster rows for the scoring engine, in pick order. Drafted riders count
// from the day after the draft started (see draftScoresFrom).
export function entriesFromDraft(draft) {
  const add = draftScoresFrom(draft);
  return (draft ? draft.picks : []).map((pick) => (add == null ? { name: pick.name, owner: pick.uid } : { name: pick.name, owner: pick.uid, add }));
}

// The riders offered in a draft: everyone on next season's WorldTeams and
// ProTeams, plus last season's scorers, best first. `scorers` is the riders
// file ({riders: [{name, pts, wins}]}); `teams` is the teams file ({teams:
// [{name, riders: [names]}]}) and may be missing.
//
// A rider on both lists is written the way ProCyclingStats writes the name,
// because that is how the name will appear in next season's results. Last
// season's sheet sometimes used a longer or shorter form of a name ("Derek
// Gee-West" for "Derek Gee"); those are matched when exactly one team rider
// has the same first name and one name's words all appear in the other.
export function mergeRiderPool(scorers, teams) {
  const onTeam = new Map();   // key -> { name, team }
  for (const team of (teams && teams.teams) || []) {
    for (const name of team.riders || []) {
      const key = riderKey(name);
      if (key && !onTeam.has(key)) onTeam.set(key, { name, team: team.name });
    }
  }
  const sameRider = (key) => {
    const want = key.split(' ');
    let found = null;
    for (const [other, rider] of onTeam) {
      const have = other.split(' ');
      if (have[0] !== want[0]) continue;
      const [small, big] = have.length <= want.length ? [have, want] : [want, have];
      if (small.length < 2 || small.length === big.length || !small.every((word) => big.includes(word))) continue;
      if (found) return null;   // two candidates: do not guess
      found = other;
    }
    return found;
  };
  const pool = new Map();     // key -> { name, pts, wins, team }
  const waiting = [];
  for (const rider of (scorers && scorers.riders) || []) {
    const key = riderKey(rider.name);
    if (!key || pool.has(key)) continue;
    const listed = onTeam.get(key);
    if (listed) pool.set(key, { name: listed.name, pts: rider.pts || 0, wins: rider.wins || 0, team: listed.team });
    else waiting.push([key, rider]);
  }
  for (const [key, rider] of waiting) {
    const other = sameRider(key);
    if (other && !pool.has(other)) {
      const listed = onTeam.get(other);
      pool.set(other, { name: listed.name, pts: rider.pts || 0, wins: rider.wins || 0, team: listed.team });
    } else if (!pool.has(key)) {
      pool.set(key, { name: rider.name, pts: rider.pts || 0, wins: rider.wins || 0, team: '' });
    }
  }
  for (const [key, listed] of onTeam) {
    if (!pool.has(key)) pool.set(key, { name: listed.name, pts: 0, wins: 0, team: listed.team });
  }
  return [...pool.values()].sort((a, b) => b.pts - a.pts || b.wins - a.wins || a.name.localeCompare(b.name));
}

// Riders on the list whose name is close to what was typed: a word of four
// letters or more that matches one of theirs exactly or with one letter
// wrong, missing or extra ("pidock" for Pidcock). Used to suggest the listed
// rider before anyone drafts a misspelt name. Best matches first.
export function closeRiders(pool, typed, limit = 3) {
  const words = riderKey(typed).split(' ').filter((w) => w.length >= 4);
  if (!words.length) return [];
  const scored = [];
  for (const rider of pool) {
    const theirs = rider.key.split(' ');
    let score = 0;
    for (const w of words) {
      if (theirs.includes(w)) score += 2;
      else if (theirs.some((t) => t.length >= 4 && oneEditApart(w, t))) score += 1;
    }
    if (score) scored.push([score, rider]);
  }
  return scored.sort((a, b) => b[0] - a[0] || (b[1].pts || 0) - (a[1].pts || 0)).slice(0, limit).map(([, r]) => r);
}

function oneEditApart(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else { i += 1; j += 1; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

// The draft board: one row per round, one cell per player (whoever picks
// first on the left). Each cell has its overall pick number, the pick if it
// has been made, and whether it is on the clock now.
//   v  describeDraft's view; memberIds from the league
export function boardRounds(v, memberIds) {
  if (!v.firstUid || !memberIds || memberIds.length !== 2 || !v.total) return [];
  const seats = [v.firstUid, otherMember(memberIds, v.firstUid)];
  const rounds = [];
  const count = [0, 0];
  for (let n = 0; n < v.total; n += 1) {
    const seat = seatForPick(n, v.order);
    const k = count[seat];
    count[seat] += 1;
    if (!rounds[k]) rounds[k] = { round: k + 1, cells: [null, null] };
    const uid = seats[seat];
    rounds[k].cells[seat] = {
      uid,
      overall: n + 1,
      pick: (v.rosters[uid] || [])[k] || null,
      onClock: v.status === 'live' && n === v.made,
    };
  }
  return rounds;
}

// Move one key up a place in an ordered list (a private draft queue).
export function moveUp(list, key) {
  const i = list.indexOf(key);
  if (i <= 0) return list.slice();
  const out = list.slice();
  [out[i - 1], out[i]] = [out[i], out[i - 1]];
  return out;
}
