// Grand Tour leagues: the 2027 calendar, the draft window, rest-day and
// injury swaps, with no Firebase imports, so the site and the tests build
// exactly the same writes. firestore.rules holds the same dates (gtCal) and
// limits; keep the two in step.
//
// Rules (claude/gt-rules.md in the project)
// - Draft: 20 riders each from the start list, in the three days before
//   stage 1. The window closes when stage 1 starts (10:00 UTC).
// - Rest-day swaps: up to 3 each on every rest day, for riders nobody holds.
//   The player with fewer points goes first, then one swap each in turn; "I'm
//   done" ends your turns. A rider swapped in scores from the next stage, in
//   the dropped rider's draft slot. Each rest day's window runs from 20:00
//   UTC the evening before to 10:00 UTC on the next stage day.
// - Injury swaps: after any stage, while the race is on, a player can ask to
//   swap out an injured rider. Nothing changes until the other player
//   approves; one request at a time.
import { riderKey, otherMember } from './draft-model.js';
import { rosterState, firstInWindow, windowTurn, swapsUsed, countKey } from './transfer-model.js';
import { GRAND_TOURS, GT_SWAPS_PER_REST_DAY } from './season-model.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const utc = (iso, hour = 0) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d, hour);
};

// Rest days and the stage each one follows. The Giro and Tour are from the
// published 2027 routes. The 2027 Vuelta route is not out yet: its rest days
// assume the usual Mondays after stages 9 and 15 (check in January).
const REST_DAYS = {
  giro: [['rest1', '2027-05-17', 9], ['rest2', '2027-05-24', 15]],
  tour: [['rest1', '2027-07-05', 3], ['rest2', '2027-07-12', 9], ['rest3', '2027-07-19', 15]],
  vuelta: [['rest1', '2027-09-13', 9], ['rest2', '2027-09-20', 15]],
};

export const GT_GAMES = GRAND_TOURS.map((gt) => gt.game);
export const isGrandTour = (game) => GT_GAMES.includes(game);

// Everything about one Grand Tour's calendar, in ms (UTC).
export function gtCalendar(game) {
  const gt = GRAND_TOURS.find((g) => g.game === game);
  if (!gt) return null;
  const start = utc(gt.start, 10);
  return {
    ...gt,
    draftOpens: start - 3 * DAY - 10 * HOUR, // 00:00 UTC three days before
    draftCloses: start,                       // stage 1, 10:00 UTC
    raceEnds: utc(gt.end) + DAY,              // the day after the last stage
    rests: REST_DAYS[game].map(([id, day, afterStage], i) => ({
      id, day, afterStage, number: i + 1,
      opens: utc(day) - 4 * HOUR,
      closes: utc(day) + 34 * HOUR,
    })),
  };
}

// Where a Grand Tour's draft stands at `now`: 'soon' (window not open),
// 'open', or 'closed' (stage 1 has started).
export function draftWindowState(game, now = Date.now()) {
  const cal = gtCalendar(game);
  if (!cal) return 'open';
  if (now < cal.draftOpens) return 'soon';
  if (now < cal.draftCloses) return 'open';
  return 'closed';
}

// The rest-day window open at `now`, or null.
export function openRestDay(game, now = Date.now()) {
  const cal = gtCalendar(game);
  return (cal && cal.rests.find((r) => now >= r.opens && now < r.closes)) || null;
}

// The next rest day that has not closed yet, or null.
export function nextRestDay(game, now = Date.now()) {
  const cal = gtCalendar(game);
  return (cal && cal.rests.find((r) => now < r.closes)) || null;
}

// 'before' (stage 1 not started), 'on' or 'after' (the last stage is done).
export function racePhase(game, now = Date.now()) {
  const cal = gtCalendar(game);
  if (now < cal.draftCloses) return 'before';
  if (now < cal.raceEnds) return 'on';
  return 'after';
}

// The latest stage with results in the feed (0 before stage 1).
export function latestStage(stages) {
  let latest = 0;
  for (const st of stages || []) {
    if ((st.results || []).some(Boolean) && st.stage > latest) latest = st.stage;
  }
  return latest;
}

// Stages are shown once their day is over; a feed can list the whole race
// ahead of time, so later stages are dropped here.
export function stagesSoFar(stages, now = Date.now()) {
  const today = Math.floor(now / DAY) * DAY;
  return (stages || []).filter((st) => !st.date || utc(st.date) < today || (utc(st.date) === today && now >= today + 18 * HOUR));
}

// The moves as the scoring engine wants them, in order.
export function gtMoves(transfers) {
  return ((transfers && transfers.moves) || []).map((m) => ({
    uid: m.uid, outKey: m.outKey, outName: m.outName, inKey: m.inKey, inName: m.inName,
    afterStage: m.afterStage, window: m.window,
  }));
}

// Who goes first on a rest day: the player with fewer points (`totals`).
export function restFirst({ transfers, rest, totals, draft, memberIds }) {
  return firstInWindow({ transfers, windowId: rest.id, totals, draft, memberIds });
}

export { windowTurn as restTurn };

const cleanName = (name) => String(name || '').replace(/\s+/g, ' ').trim();

// Problems with bringing in `incoming` for `out` (shared by both kinds of swap).
function riderProblem({ draft, transfers, league, uid, out, incoming }) {
  const { holders } = rosterState(draft, transfers);
  const mine = out && holders.get(out.key);
  if (!mine || mine.uid !== uid) return 'Choose one of your own riders to swap out.';
  const name = cleanName(incoming && incoming.name);
  const key = riderKey(name);
  if (!key) return 'Choose a rider to bring in.';
  if (name.length > 80) return 'That name is too long.';
  if (key === out.key) return 'Choose a different rider to bring in.';
  if ((league.excluded || []).includes(key) || ((draft && draft.excluded) || []).includes(key)) return `${name} is left out of this draft.`;
  if (holders.has(key)) return `${holders.get(key).name} is already on a roster.`;
  if (outOfRace(transfers).has(key)) return `${name} was swapped out injured, so he can’t come back in.`;
  return null;
}

// Riders ProCyclingStats lists as out of the race (DNF, DNS, OTL…), from the
// feed's stages: Map(rider key -> { name, status, stage }), first time only.
export function leftRace(stages) {
  const out = new Map();
  for (const st of [...(stages || [])].sort((a, b) => a.stage - b.stage)) {
    for (const o of st.out || []) {
      const key = riderKey(o.name);
      if (key && !out.has(key)) out.set(key, { name: o.name, status: o.status, stage: st.stage });
    }
  }
  return out;
}

// Riders swapped out in an injury swap: out of the race, so nobody can bring
// them back in.
export function outOfRace(transfers) {
  return new Set(((transfers && transfers.moves) || []).filter((m) => m.window === 'injury').map((m) => m.outKey));
}

// Returns a message if `uid` cannot make this rest-day swap now, else null.
export function restSwapProblem({ game, draft, transfers, league, uid, out, incoming, first, now = Date.now() }) {
  if (!draft || draft.status !== 'done') return 'Swaps open once the draft is complete.';
  const rest = openRestDay(game, now);
  if (!rest) return 'Rest-day swaps are only open on a rest day.';
  if (swapsUsed(transfers, uid, rest.id) >= GT_SWAPS_PER_REST_DAY) return `You have used all ${GT_SWAPS_PER_REST_DAY} swaps for this rest day.`;
  const t = windowTurn({ transfers, windowId: rest.id, first, memberIds: league.memberIds });
  if (t.done[uid]) return 'You are done swapping on this rest day.';
  if (t.turn !== uid) return 'It is not your turn to swap. You take turns, one swap each.';
  return riderProblem({ draft, transfers, league, uid, out, incoming });
}

function base(game, transfers, now) {
  return transfers ? null : {
    game, moves: [], dropped: [], held: {}, counts: {}, first: {}, done: {}, injury: null, lastAfter: 0, createdAt: now,
  };
}

// The rider changes for a swap by `uid` (dropped and held after it).
function change({ draft, transfers, uid, out, incoming }) {
  const current = { dropped: [], held: {}, ...(transfers || {}) };
  const inName = cleanName(incoming.name);
  const inKey = riderKey(inName);
  const { holders } = rosterState(draft, transfers);
  const mine = holders.get(out.key);
  const held = { ...current.held };
  let dropped = current.dropped;
  if (mine.outPick >= 0) dropped = [...current.dropped, out.key];
  else delete held[out.key];
  held[inKey] = uid;
  return { move: { uid, outKey: out.key, outName: mine.name, outPick: mine.outPick, inKey, inName }, dropped, held };
}

// The transfers document after one more rest-day swap.
export function buildRestSwap({ game, draft, transfers, uid, out, incoming, rest, first, now }) {
  const current = { moves: [], counts: {}, first: {}, ...(transfers || {}) };
  const { move, dropped, held } = change({ draft, transfers, uid, out, incoming });
  const key = countKey(uid, rest.id);
  const next = {
    moves: [...current.moves, { uid, window: rest.id, ...move, afterStage: rest.afterStage }],
    dropped,
    held,
    counts: { ...current.counts, [key]: (current.counts[key] || 0) + 1 },
    first: { ...current.first, [rest.id]: current.first[rest.id] || first },
    lastAfter: rest.afterStage,
    updatedAt: now,
  };
  const fresh = base(game, transfers, now);
  return fresh ? { ...fresh, ...next } : next;
}

// Saying you are done swapping on this rest day (on your turn).
export function buildRestDone({ game, transfers, uid, rest, first, now }) {
  const current = { first: {}, done: {}, ...(transfers || {}) };
  const next = {
    first: { ...current.first, [rest.id]: current.first[rest.id] || first },
    done: { ...current.done, [countKey(uid, rest.id)]: true },
    updatedAt: now,
  };
  const fresh = base(game, transfers, now);
  return fresh ? { ...fresh, ...next } : next;
}

// Returns a message if `uid` cannot ask for an injury swap now, else null.
export function injuryProblem({ game, draft, transfers, league, uid, out, incoming, afterStage, now = Date.now() }) {
  if (!draft || draft.status !== 'done') return 'Swaps open once the draft is complete.';
  if (racePhase(game, now) !== 'on') return 'Injury swaps are only possible while the race is on.';
  if (transfers && transfers.injury) return 'There is already an injury swap waiting for approval.';
  if (!afterStage) return 'Injury swaps can be made once stage 1 is done.';
  if (afterStage < ((transfers && transfers.lastAfter) || 0)) return 'That stage is before the latest swap.';
  return riderProblem({ draft, transfers, league, uid, out, incoming });
}

// Asking for an injury swap: nothing changes on the rosters yet.
export function buildInjuryRequest({ game, draft, transfers, uid, out, incoming, afterStage, now }) {
  const { move } = change({ draft, transfers, uid, out, incoming });
  const next = { injury: { by: uid, ...move, afterStage }, updatedAt: now };
  delete next.injury.uid;
  const fresh = base(game, transfers, now);
  return fresh ? { ...fresh, ...next } : next;
}

// Declining (the other player) or cancelling (the player who asked).
export function buildInjuryClear({ now }) {
  return { injury: null, updatedAt: now };
}

// Approving: only the other player. The swap is made for the player who asked.
export function buildInjuryApprove({ draft, transfers, now }) {
  const i = transfers.injury;
  const { dropped, held } = change({ draft, transfers, uid: i.by, out: { key: i.outKey }, incoming: { name: i.inName } });
  const afterStage = injuryEffectiveStage(transfers);
  return {
    moves: [...(transfers.moves || []), {
      uid: i.by, window: 'injury', outKey: i.outKey, outName: i.outName, outPick: i.outPick,
      inKey: i.inKey, inName: i.inName, afterStage,
    }],
    dropped,
    held,
    injury: null,
    lastAfter: afterStage,
    updatedAt: now,
  };
}

// The stage an approved injury swap takes effect after: as asked, or after
// the latest swap if rest-day swaps were made while it waited (swaps never
// go back in time).
export function injuryEffectiveStage(transfers) {
  const i = transfers && transfers.injury;
  return i ? Math.max(i.afterStage, (transfers && transfers.lastAfter) || 0) : 0;
}

// The approver can only approve a request that still works (the rider might
// have been swapped in a rest-day swap since).
export function injuryStillValid({ draft, transfers, league }) {
  const i = transfers && transfers.injury;
  if (!i) return false;
  return !riderProblem({ draft, transfers: { ...transfers, injury: null }, league, uid: i.by, out: { key: i.outKey }, incoming: { name: i.inName } });
}

export { otherMember };
