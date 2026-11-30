// Reads and writes for leagues and invites.
import {
  db, doc, collection, getDoc, getDocs, query, where, writeBatch, updateDoc,
  serverTimestamp, arrayUnion,
} from './firebase.js';
import { buildLeague, buildInvite, buildJoin, newInviteCode } from './league-model.js';

function withId(snapshot) {
  return { id: snapshot.id, ...snapshot.data() };
}

function millis(timestamp) {
  return timestamp && typeof timestamp.toMillis === 'function' ? timestamp.toMillis() : Date.now();
}

// Creates the league and its invite together, so neither exists alone.
export async function createLeague(user, { leagueName, managerName, games }) {
  const leagueRef = doc(collection(db, 'leagues'));
  const inviteCode = newInviteCode();
  const now = serverTimestamp();
  const batch = writeBatch(db);
  batch.set(leagueRef, buildLeague({
    uid: user.uid, leagueName, managerName, games, inviteCode, now,
  }));
  batch.set(doc(db, 'invites', inviteCode), buildInvite({
    uid: user.uid, leagueId: leagueRef.id, leagueName, managerName, games, now,
  }));
  await batch.commit();
  return { id: leagueRef.id, inviteCode };
}

// Every league the user plays in, newest first.
export async function listMyLeagues(uid) {
  const mine = query(collection(db, 'leagues'), where('memberIds', 'array-contains', uid));
  const snapshot = await getDocs(mine);
  return snapshot.docs.map(withId).sort((a, b) => millis(b.createdAt) - millis(a.createdAt));
}

// Returns the league, or null if it does not exist or the user is not one of
// its two players (the database gives the same answer for both).
export async function getLeague(leagueId) {
  try {
    const snapshot = await getDoc(doc(db, 'leagues', leagueId));
    return snapshot.exists() ? withId(snapshot) : null;
  } catch (error) {
    if (error && error.code === 'permission-denied') return null;
    throw error;
  }
}

// The public preview behind an invite link, or null if the code is unknown.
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
