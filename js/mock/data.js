// The mock draft's stand-in for js/data.js (mock.html maps it in). The draft
// lives in this page only, and the other player is a bot: it starts the draft
// you set up, approves an undo, and picks when it's on the clock, mostly the
// best rider left on last season's UCI points. Nothing is saved anywhere.
import {
  buildLobby, buildStart, buildPick, pickProblem, buildSetup,
  undoProblem, buildUndoRequest, buildUndoClear, buildUndoApprove, describeDraft, riderKey,
} from '../draft-model.js';
import { uciPool } from '../uci-pool.js';

export const BOT = 'velobot';
const BOT_NAME = 'VeloBot';
const LEAGUE = {
  id: 'mock',
  name: 'You vs VeloBot',
  ownerId: 'you',
  memberIds: ['you', BOT],
  members: { you: { name: 'You', slot: 0 }, [BOT]: { name: BOT_NAME, slot: 1 } },
  games: { uci: true },
  excluded: [],
  season: 2027,
  status: 'active',
};

let draft = null;
const listeners = new Set();
const now = () => new Date();
const copy = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));

function notAllowed(message) {
  const error = new Error(message);
  error.code = 'draft/not-allowed';
  return error;
}

function changed(next) {
  draft = { ...draft, ...next };
  // Kept for this tab only, so the mock league page (mock-league.html) can
  // show the finished draft. Closing the tab forgets it.
  try { sessionStorage.setItem('vdMockDraft', JSON.stringify(draft)); } catch { /* private mode */ }
  listeners.forEach((fn) => fn(copy(draft)));
  botTurn();
}

// ----- The bot -----

let botTimer = null;
function later(fn, ms) {
  clearTimeout(botTimer);
  botTimer = setTimeout(fn, ms);
}

// Mostly the best rider left; now and then the second or third best, so it
// doesn't feel like a list being read out.
async function botPick() {
  const pool = (await uciPool()).riders;
  const d = draft;
  const options = [];
  for (const r of pool) {
    if (!r.flag && !pickProblem(d, LEAGUE, BOT, { name: r.name })) options.push(r); // the bot skips flagged riders
    if (options.length === 3) break;
  }
  if (!options.length) return;
  const roll = Math.random();
  const choice = options[roll < 0.7 ? 0 : roll < 0.9 ? 1 : 2] || options[0];
  if (pickProblem(draft, LEAGUE, BOT, { name: choice.name })) return; // the draft moved on meanwhile
  changed(buildPick(draft, { uid: BOT, rider: { name: choice.name, key: riderKey(choice.name) }, now: now() }));
}

function botTurn() {
  if (!draft) return;
  const v = describeDraft(draft, LEAGUE, BOT);
  if (draft.status === 'lobby' && draft.flippedBy !== BOT) {
    later(() => changed(buildStart({ now: now() })), 1400); // happy with any setup
  } else if (v.undo && !v.undo.mine) {
    later(() => changed(buildUndoApprove(draft, { now: now() })), 1200);
  } else if (v.canPick) {
    later(() => botPick().catch((error) => console.error(error)), 900 + Math.random() * 900);
  }
}

// Finishes the mock draft at once: every pick left, in the pick order. Your
// picks come from `preferKeys` (your starred riders, in order) first, then the
// best rider left; VeloBot picks as it always does. Nothing is saved.
async function autoFinish(preferKeys = []) {
  if (!draft || draft.status !== 'live' || draft.undo) return;
  clearTimeout(botTimer);
  const pool = (await uciPool()).riders;
  const byKey = new Map(pool.map((r) => [riderKey(r.name), r]));
  let d = { ...draft };
  for (let guard = 0; d.status === 'live' && guard < 200; guard += 1) {
    const uid = describeDraft(d, LEAGUE, 'you').onClock;
    const ok = (r) => r && !pickProblem(d, LEAGUE, uid, { name: r.name });
    let choice = null;
    if (uid === 'you') choice = preferKeys.map((k) => byKey.get(k)).find(ok) || pool.find((r) => !r.flag && ok(r));
    else {
      const options = pool.filter((r) => !r.flag && ok(r)).slice(0, 3);
      const roll = Math.random();
      choice = options[roll < 0.7 ? 0 : roll < 0.9 ? 1 : 2] || options[0];
    }
    if (!choice) break;
    d = { ...d, ...buildPick(d, { uid, rider: { name: choice.name }, now: now() }) };
  }
  draft = d;
  changed({});
}
if (typeof window !== 'undefined') window.vdMockAutoFinish = autoFinish;

// ----- What the draft room calls -----

export async function getLeague() {
  return copy(LEAGUE);
}

// The mock league page reads the draft made in this tab; the draft room
// itself always starts fresh.
export async function getDraft() {
  try { return JSON.parse(sessionStorage.getItem('vdMockDraft') || 'null'); } catch { return null; }
}

export function watchDraft(leagueId, gameId, onChange) {
  listeners.add(onChange);
  setTimeout(() => onChange(copy(draft)), 0);
  return () => listeners.delete(onChange);
}

export async function saveDraftSetup(league, gameId, user, { firstUid, order, excluded }) {
  if (!draft) {
    draft = buildLobby({ gameId, firstUid, uid: user.uid, now: now(), excluded, order });
    changed({});
  } else {
    changed(buildSetup({ firstUid, order, excluded, uid: user.uid, now: now() }));
  }
}

export async function startDraft() {
  changed(buildStart({ now: now() }));
}

export async function makePick(league, gameId, user, rider) {
  const problem = pickProblem(draft, LEAGUE, user.uid, rider);
  if (problem) throw notAllowed(problem);
  changed(buildPick(draft, { uid: user.uid, rider, now: now() }));
}

export async function requestUndo(leagueId, gameId, user) {
  const problem = undoProblem(draft, user.uid);
  if (problem) throw notAllowed(problem);
  changed(buildUndoRequest(draft, { uid: user.uid, now: now() }));
}

export async function clearUndo() {
  changed(buildUndoClear({ now: now() }));
}

export async function approveUndo(leagueId, gameId, user) {
  if (!draft || !draft.undo) throw notAllowed('That undo request is no longer open.');
  if (draft.undo.by === user.uid) throw notAllowed('The other player has to approve your request.');
  changed(buildUndoApprove(draft, { now: now() }));
}

// The header's chat badge: the mock draft has no chat.
export function watchMessages() {
  return () => {};
}
