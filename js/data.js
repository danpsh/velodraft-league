// Reads and writes for leagues and invites.
import {
  db, doc, collection, getDoc, getDocs, query, where, writeBatch, updateDoc,
  onSnapshot, runTransaction, serverTimestamp, arrayUnion, addDoc, deleteDoc, orderBy, limit,
} from './firebase.js';
import { cleanMessage, MESSAGE_LIMIT } from './chat-model.js';
import { buildAddGame } from './game-offer.js';
import { buildLeague, buildInvite, buildJoin, newInviteCode, leagueTitle } from './league-model.js';
import { swapProblem, buildSwap, buildDone, windowTurn, openWindow } from './transfer-model.js';
import {
  buildLobby, buildStart, buildPick, pickProblem, buildSetup,
  undoProblem, buildUndoRequest, buildUndoClear, buildUndoApprove,
} from './draft-model.js';
import {
  restSwapProblem, buildRestSwap, buildRestDone, openRestDay, restTurn,
  injuryProblem, buildInjuryRequest, buildInjuryClear, buildInjuryApprove, injuryStillValid,
} from './gt-model.js';

// A league with its display name ("Daniel vs Tanner"); see leagueTitle.
const titled = (league) => ({ ...league, name: leagueTitle(league) });

function withId(snapshot) {
  return { id: snapshot.id, ...snapshot.data() };
}

function millis(timestamp) {
  return timestamp && typeof timestamp.toMillis === 'function' ? timestamp.toMillis() : Date.now();
}

// Creates the league and its invite together, so neither exists alone.
export async function createLeague(user, { leagueName, managerName, games, excluded }) {
  const leagueRef = doc(collection(db, 'leagues'));
  const inviteCode = newInviteCode();
  const now = serverTimestamp();
  const batch = writeBatch(db);
  batch.set(leagueRef, buildLeague({
    uid: user.uid, leagueName, managerName, games, excluded, inviteCode, now,
  }));
  batch.set(doc(db, 'invites', inviteCode), buildInvite({
    uid: user.uid, leagueId: leagueRef.id, leagueName, managerName, games, excluded, now,
  }));
  await batch.commit();
  return { id: leagueRef.id, inviteCode };
}

// Every league the user plays in, newest first.
export async function listMyLeagues(uid) {
  const mine = query(collection(db, 'leagues'), where('memberIds', 'array-contains', uid));
  const snapshot = await getDocs(mine);
  return snapshot.docs.map(withId).map(titled).sort((a, b) => millis(b.createdAt) - millis(a.createdAt));
}

// Returns the league, or null if it does not exist or the user is not one of
// its two players (the database gives the same answer for both).
export async function getLeague(leagueId) {
  try {
    const snapshot = await getDoc(doc(db, 'leagues', leagueId));
    return snapshot.exists() ? titled(withId(snapshot)) : null;
  } catch (error) {
    if (error && error.code === 'permission-denied') return null;
    throw error;
  }
}

// Calls onChange with the league whenever it changes (e.g. the friend joins).
export function watchLeague(leagueId, onChange, onError) {
  return onSnapshot(doc(db, 'leagues', leagueId),
    (snapshot) => onChange(snapshot.exists() ? titled(withId(snapshot)) : null),
    onError);
}

// The public preview behind an invite link, or null if the code is unknown.
// Turns on a game the league doesn't play yet (either player can).
export async function addGame(league, gameId) {
  await updateDoc(doc(db, 'leagues', league.id), buildAddGame(league, gameId));
}

export async function getInvite(code) {
  const snapshot = await getDoc(doc(db, 'invites', code));
  return snapshot.exists() ? { code: snapshot.id, ...snapshot.data() } : null;
}

// Takes the open spot. The database refuses if the league is already full
// or the code is wrong; callers see that as a 'permission-denied' error.
export async function joinLeague(user, { leagueId, inviteCode, managerName }) {
  await updateDoc(doc(db, 'leagues', leagueId), buildJoin({
    uid: user.uid, managerName, inviteCode, now: serverTimestamp(), arrayUnion,
  }));
}

// Removes a league nobody has joined, along with its invite link.
export async function deleteLeague(league) {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'leagues', league.id));
  if (league.inviteCode) batch.delete(doc(db, 'invites', league.inviteCode));
  await batch.commit();
}

// ----- Drafts -----

function draftRef(leagueId, gameId) {
  return doc(db, 'leagues', leagueId, 'drafts', gameId);
}

// The draft for one competition, or null if nobody has sent a setup yet.
export async function getDraft(leagueId, gameId) {
  const snapshot = await getDoc(draftRef(leagueId, gameId));
  return snapshot.exists() ? snapshot.data() : null;
}

// Calls `onChange` with the draft (or null) now and after every change, so
// both players see picks as they happen. Returns a function that stops it.
export function watchDraft(leagueId, gameId, onChange, onError) {
  return onSnapshot(draftRef(leagueId, gameId),
    (snapshot) => onChange(snapshot.exists() ? snapshot.data() : null),
    onError);
}

// Proposes the draft setup: who picks first, the pick order and who is left
// out. The first proposal creates the draft in the lobby; later ones change
// it. Whoever proposed last waits for the other player to start the draft.
export async function saveDraftSetup(league, gameId, user, { firstUid, order, excluded }) {
  const ref = draftRef(league.id, gameId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    const now = serverTimestamp();
    if (!snapshot.exists()) {
      transaction.set(ref, buildLobby({ gameId, firstUid, uid: user.uid, now, excluded, order }));
    } else {
      transaction.update(ref, buildSetup({ firstUid, order, excluded, uid: user.uid, now }));
    }
  });
}

export async function startDraft(leagueId, gameId) {
  await updateDoc(draftRef(leagueId, gameId), buildStart({ now: serverTimestamp() }));
}

// Drafts one rider for `user`. Throws an Error with a readable message if it
// is not their turn or the rider has just been taken.
export async function makePick(league, gameId, user, rider) {
  const ref = draftRef(league.id, gameId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    const draft = snapshot.exists() ? snapshot.data() : null;
    const problem = pickProblem(draft, league, user.uid, rider);
    if (problem) {
      const error = new Error(problem);
      error.code = 'draft/not-allowed';
      throw error;
    }
    transaction.update(ref, buildPick(draft, { uid: user.uid, rider, now: serverTimestamp() }));
  });
}

function notAllowed(message) {
  const error = new Error(message);
  error.code = 'draft/not-allowed';
  return error;
}

// Asks the other player to undo the last pick.
export async function requestUndo(leagueId, gameId, user) {
  const ref = draftRef(leagueId, gameId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    const draft = snapshot.exists() ? snapshot.data() : null;
    const problem = undoProblem(draft, user.uid);
    if (problem) throw notAllowed(problem);
    transaction.update(ref, buildUndoRequest(draft, { uid: user.uid, now: serverTimestamp() }));
  });
}

// Declines an undo request, or cancels your own.
export async function clearUndo(leagueId, gameId) {
  await updateDoc(draftRef(leagueId, gameId), buildUndoClear({ now: serverTimestamp() }));
}

// Approves the other player's undo request: the last pick is removed.
export async function approveUndo(leagueId, gameId, user) {
  const ref = draftRef(leagueId, gameId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    const draft = snapshot.exists() ? snapshot.data() : null;
    if (!draft || !draft.undo) throw notAllowed('That undo request is no longer open.');
    if (draft.undo.by === user.uid) throw notAllowed('The other player has to approve your request.');
    if (draft.undo.at !== draft.picks.length) throw notAllowed('That undo request is out of date.');
    transaction.update(ref, buildUndoApprove(draft, { now: serverTimestamp() }));
  });
}

// ----- Transfers -----

function transfersRef(leagueId, gameId) {
  return doc(db, 'leagues', leagueId, 'transfers', gameId);
}

// Every swap made in the league, or null if there have been none.
export async function getTransfers(leagueId, gameId) {
  const snapshot = await getDoc(transfersRef(leagueId, gameId));
  return snapshot.exists() ? snapshot.data() : null;
}

export function watchTransfers(leagueId, gameId, onChange, onError) {
  return onSnapshot(transfersRef(leagueId, gameId),
    (snapshot) => onChange(snapshot.exists() ? snapshot.data() : null),
    onError);
}

// Swaps `out` (one of the player's riders) for `incoming` ({ name }).
// Throws an Error with a readable message if the swap is not allowed.
export async function makeSwap(league, gameId, user, out, incoming, first) {
  const ref = transfersRef(league.id, gameId);
  await runTransaction(db, async (transaction) => {
    const draftSnapshot = await transaction.get(draftRef(league.id, gameId));
    const snapshot = await transaction.get(ref);
    const draft = draftSnapshot.exists() ? draftSnapshot.data() : null;
    const transfers = snapshot.exists() ? snapshot.data() : null;
    const problem = swapProblem({ draft, transfers, league, uid: user.uid, out, incoming, first });
    if (problem) throw notAllowed(problem);
    const next = buildSwap({
      draft, transfers, uid: user.uid, out, incoming, now: serverTimestamp(), windowId: openWindow().id, first,
    });
    if (transfers) transaction.update(ref, next);
    else transaction.set(ref, next);
  });
}

// Says you are done swapping in the open window, so your friend carries on.
export async function finishSwaps(league, gameId, user, first) {
  const ref = transfersRef(league.id, gameId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    const transfers = snapshot.exists() ? snapshot.data() : null;
    const window = openWindow();
    if (!window) throw notAllowed('No transfer window is open right now.');
    const turn = windowTurn({ transfers, windowId: window.id, first, memberIds: league.memberIds });
    if (turn.turn !== user.uid) throw notAllowed('It is not your turn.');
    const next = buildDone({ transfers, uid: user.uid, windowId: window.id, first, now: serverTimestamp() });
    if (transfers) transaction.update(ref, next);
    else transaction.set(ref, next);
  });
}

// ----- Grand Tour swaps -----
// Same document as the Annual transfers (leagues/{id}/transfers/{game}), with
// rest-day swaps, "done" per rest day and one injury request at a time.

// Runs `build(draft, transfers)` in a transaction and writes what it returns.
async function gtWrite(league, game, build) {
  const ref = transfersRef(league.id, game);
  await runTransaction(db, async (transaction) => {
    const draftSnapshot = await transaction.get(draftRef(league.id, game));
    const snapshot = await transaction.get(ref);
    const draft = draftSnapshot.exists() ? draftSnapshot.data() : null;
    const transfers = snapshot.exists() ? snapshot.data() : null;
    const next = build(draft, transfers);
    if (transfers) transaction.update(ref, next);
    else transaction.set(ref, next);
  });
}

export function makeRestSwap(league, game, user, out, incoming, first) {
  return gtWrite(league, game, (draft, transfers) => {
    const problem = restSwapProblem({ game, draft, transfers, league, uid: user.uid, out, incoming, first });
    if (problem) throw notAllowed(problem);
    return buildRestSwap({ game, draft, transfers, uid: user.uid, out, incoming, rest: openRestDay(game), first, now: serverTimestamp() });
  });
}

export function finishRestSwaps(league, game, user, first) {
  return gtWrite(league, game, (draft, transfers) => {
    const rest = openRestDay(game);
    if (!rest) throw notAllowed('No rest day is open right now.');
    const turn = restTurn({ transfers, windowId: rest.id, first, memberIds: league.memberIds });
    if (turn.turn !== user.uid) throw notAllowed('It is not your turn.');
    return buildRestDone({ game, transfers, uid: user.uid, rest, first, now: serverTimestamp() });
  });
}

export function askInjurySwap(league, game, user, out, incoming, afterStage) {
  return gtWrite(league, game, (draft, transfers) => {
    const problem = injuryProblem({ game, draft, transfers, league, uid: user.uid, out, incoming, afterStage });
    if (problem) throw notAllowed(problem);
    return buildInjuryRequest({ game, draft, transfers, uid: user.uid, out, incoming, afterStage, now: serverTimestamp() });
  });
}

export function clearInjurySwap(league, game) {
  return gtWrite(league, game, (draft, transfers) => {
    if (!transfers || !transfers.injury) throw notAllowed('There is no injury swap waiting.');
    return buildInjuryClear({ now: serverTimestamp() });
  });
}

export function approveInjurySwap(league, game, user) {
  return gtWrite(league, game, (draft, transfers) => {
    const i = transfers && transfers.injury;
    if (!i) throw notAllowed('There is no injury swap waiting.');
    if (i.by === user.uid) throw notAllowed('Your friend has to approve your injury swap.');
    if (!injuryStillValid({ draft, transfers, league })) throw notAllowed('That swap no longer works: one of the riders has changed hands since. Decline it, and it can be asked again.');
    return buildInjuryApprove({ draft, transfers, now: serverTimestamp() });
  });
}

// ----- League chat -----
// leagues/{id}/messages: { uid, text, createdAt }. Only the two players can
// read or post; you can delete your own messages (see firestore.rules).

const messagesRef = (leagueId) => collection(db, 'leagues', leagueId, 'messages');

// Calls back with the latest messages, oldest first, as
// { id, uid, text, at (ms), pending }, now and whenever one is added or deleted.
export function watchMessages(leagueId, onChange, onError) {
  const latest = query(messagesRef(leagueId), orderBy('createdAt', 'desc'), limit(MESSAGE_LIMIT));
  return onSnapshot(latest, (snap) => {
    const rows = snap.docs.map((d) => {
      const m = d.data({ serverTimestamps: 'estimate' }) || {};
      const at = m.createdAt && m.createdAt.toMillis ? m.createdAt.toMillis() : Date.now();
      return { id: d.id, uid: m.uid, text: m.text, at, pending: !!(d.metadata && d.metadata.hasPendingWrites) };
    });
    onChange(rows.reverse());
  }, onError);
}

// Posts a message as `uid`. Returns false when there was nothing to send.
export async function sendMessage(leagueId, uid, text) {
  const clean = cleanMessage(text);
  if (!clean) return false;
  await addDoc(messagesRef(leagueId), { uid, text: clean, createdAt: serverTimestamp() });
  return true;
}

export function deleteMessage(leagueId, messageId) {
  return deleteDoc(doc(db, 'leagues', leagueId, 'messages', messageId));
}
