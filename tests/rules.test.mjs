// Security rules tests. Run with: npm run test:rules
// They start the Firestore emulator, load firestore.rules, and check who can
// and cannot read or write leagues and invites.
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, collection, query,
  where, getDocs, serverTimestamp, arrayUnion,
} from 'firebase/firestore';

import { buildLeague, buildInvite, buildJoin } from '../js/league-model.js';

const CODE = 'abcdefghijkmnopqrstuvwxy'; // 24 chars
const GAMES = { annual: true, giro: true, tour: true, vuelta: true };
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-velodraft',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const dbFor = (uid) => env.authenticatedContext(uid).firestore();
const anonDb = () => env.unauthenticatedContext().firestore();

// Built by the same functions the site uses, so the rules are tested against
// the real document shapes. `overrides` lets a test tamper with one field.
function leagueData(uid, overrides = {}) {
  return {
    ...buildLeague({
      uid, leagueName: 'Daniel vs Tanner', managerName: 'Daniel', games: GAMES,
      inviteCode: CODE, now: serverTimestamp(),
    }),
    ...overrides,
  };
}
function inviteData(uid, leagueId, overrides = {}) {
  return {
    ...buildInvite({
      uid, leagueId, leagueName: 'Daniel vs Tanner', managerName: 'Daniel',
      games: GAMES, now: serverTimestamp(),
    }),
    ...overrides,
  };
}
// The same batch the site writes when a league is created.
function createLeague(db, uid, leagueId = 'L1', code = CODE, league = {}, invite = {}) {
  const batch = writeBatch(db);
  batch.set(doc(db, 'leagues', leagueId), leagueData(uid, { inviteCode: code, ...league }));
  batch.set(doc(db, 'invites', code), inviteData(uid, leagueId, invite));
  return batch.commit();
}
// The same update the site writes when the second player joins.
function joinLeague(db, uid, leagueId = 'L1', code = CODE, extra = {}) {
  return updateDoc(doc(db, 'leagues', leagueId), {
    ...buildJoin({
      uid, managerName: 'Tanner', inviteCode: code, now: serverTimestamp(), arrayUnion,
    }),
    ...extra,
  });
}

test('a signed-in user can create a league with its invite', async () => {
  await assertSucceeds(createLeague(dbFor('dan'), 'dan'));
});

test('signed-out users cannot create a league', async () => {
  await assertFails(createLeague(anonDb(), 'dan'));
});

test('you cannot create a league owned by someone else', async () => {
  await assertFails(setDoc(doc(dbFor('eve'), 'leagues', 'L1'), leagueData('dan')));
});

test('a league cannot start with two members or as active', async () => {
  const db = dbFor('dan');
  await assertFails(setDoc(doc(db, 'leagues', 'L1'), leagueData('dan', {
    memberIds: ['dan', 'eve'],
    members: { dan: { name: 'Daniel', slot: 0 }, eve: { name: 'Eve', slot: 1 } },
  })));
  await assertFails(setDoc(doc(db, 'leagues', 'L2'), leagueData('dan', { status: 'active' })));
});

test('league fields are validated on create', async () => {
  const db = dbFor('dan');
  const bad = [
    { name: '' },
    { name: 'x'.repeat(61) },
    { inviteCode: 'short' },
    { season: 2026 },
    { games: { annual: false, giro: false, tour: false, vuelta: false } },
    { games: { annual: true } },
    { members: { dan: { name: 'Daniel', slot: 1 } } },
    { members: { dan: { name: 'x'.repeat(25), slot: 0 } } },
    { extraField: 'nope' },
    { createdAt: new Date('2020-01-01') },
    { excluded: ['remco evenepoel'] },
    { excluded: ['tadej pogacar', 'tadej pogacar'] },
    { excluded: 'tadej pogacar' },
  ];
  for (const [i, overrides] of bad.entries()) {
    await assertFails(setDoc(doc(db, 'leagues', `bad${i}`), leagueData('dan', overrides)));
  }
});

test('only members can read a league', async () => {
  await createLeague(dbFor('dan'), 'dan');
  await assertSucceeds(getDoc(doc(dbFor('dan'), 'leagues', 'L1')));
  await assertFails(getDoc(doc(dbFor('eve'), 'leagues', 'L1')));
  await assertFails(getDoc(doc(anonDb(), 'leagues', 'L1')));
});

test('"my leagues" query works, listing every league does not', async () => {
  await createLeague(dbFor('dan'), 'dan');
  const mine = query(collection(dbFor('dan'), 'leagues'), where('memberIds', 'array-contains', 'dan'));
  const snap = await assertSucceeds(getDocs(mine));
  if (snap.size !== 1) throw new Error(`expected 1 league, got ${snap.size}`);
  await assertFails(getDocs(collection(dbFor('dan'), 'leagues')));
  const spy = query(collection(dbFor('eve'), 'leagues'), where('memberIds', 'array-contains', 'dan'));
  await assertFails(getDocs(spy));
});

test('anyone with the code can read an invite, nobody can list invites', async () => {
  await createLeague(dbFor('dan'), 'dan');
  await assertSucceeds(getDoc(doc(anonDb(), 'invites', CODE)));
  await assertSucceeds(getDoc(doc(dbFor('tan'), 'invites', CODE)));
  await assertFails(getDocs(collection(dbFor('tan'), 'invites')));
  await assertFails(getDocs(collection(anonDb(), 'invites')));
});

test('an invite must match a league you own', async () => {
  await createLeague(dbFor('dan'), 'dan');
  const other = 'zzzzzzzzzzzzzzzzzzzzzzzz';
  // Eve tries to mint an invite pointing at Dan's league.
  await assertFails(setDoc(doc(dbFor('eve'), 'invites', other), inviteData('eve', 'L1')));
  // Dan tries to mint a second invite whose code is not the league's code.
  await assertFails(setDoc(doc(dbFor('dan'), 'invites', other), inviteData('dan', 'L1')));
  // An invite for a league that does not exist.
  await assertFails(setDoc(doc(dbFor('dan'), 'invites', other), inviteData('dan', 'nope')));
});

test('the second player can join with the invite code', async () => {
  await createLeague(dbFor('dan'), 'dan');
  await assertSucceeds(joinLeague(dbFor('tan'), 'tan'));
  const snap = await getDoc(doc(dbFor('tan'), 'leagues', 'L1'));
  const data = snap.data();
  if (data.memberIds.join() !== 'dan,tan') throw new Error('memberIds wrong');
  if (data.status !== 'active') throw new Error('status wrong');
  // Both players can now read it and it shows in the joiner's list.
  await assertSucceeds(getDoc(doc(dbFor('dan'), 'leagues', 'L1')));
  const mine = query(collection(dbFor('tan'), 'leagues'), where('memberIds', 'array-contains', 'tan'));
  await assertSucceeds(getDocs(mine));
});

test('joining needs the right code', async () => {
  await createLeague(dbFor('dan'), 'dan');
  await assertFails(joinLeague(dbFor('tan'), 'tan', 'L1', 'wrong-code-wrong-code-00'));
  await assertFails(updateDoc(doc(dbFor('tan'), 'leagues', 'L1'), {
    memberIds: arrayUnion('tan'),
    'members.tan': { name: 'Tanner', slot: 1 },
    status: 'active',
    joinedAt: serverTimestamp(),
  }));
});

test('a third player cannot join a full league', async () => {
  await createLeague(dbFor('dan'), 'dan');
  await joinLeague(dbFor('tan'), 'tan');
  await assertFails(joinLeague(dbFor('eve'), 'eve'));
});

test('signed-out users cannot join', async () => {
  await createLeague(dbFor('dan'), 'dan');
  await assertFails(joinLeague(anonDb(), 'tan'));
});

test('a joiner cannot change anything else while joining', async () => {
  await createLeague(dbFor('dan'), 'dan');
  const db = dbFor('tan');
  await assertFails(joinLeague(db, 'tan', 'L1', CODE, { name: 'Hijacked' }));
  await assertFails(joinLeague(db, 'tan', 'L1', CODE, { ownerId: 'tan' }));
  await assertFails(joinLeague(db, 'tan', 'L1', CODE, { inviteCode: 'aaaaaaaaaaaaaaaaaaaaaaaa' }));
  await assertFails(joinLeague(db, 'tan', 'L1', CODE, { 'members.dan': { name: 'Loser', slot: 0 } }));
  await assertFails(joinLeague(db, 'tan', 'L1', CODE, { 'members.tan': { name: 'Tanner', slot: 0 } }));
  await assertFails(joinLeague(db, 'tan', 'L1', CODE, { status: 'pending' }));
  // Adding somebody else instead of yourself.
  await assertFails(updateDoc(doc(db, 'leagues', 'L1'), {
    memberIds: arrayUnion('eve'),
    'members.eve': { name: 'Eve', slot: 1 },
    status: 'active',
    joinedWith: CODE,
    joinedAt: serverTimestamp(),
  }));
  // The league is still joinable after all of those were rejected.
  await assertSucceeds(joinLeague(db, 'tan'));
});

test('members cannot edit the league or remove each other', async () => {
  await createLeague(dbFor('dan'), 'dan');
  await joinLeague(dbFor('tan'), 'tan');
  await assertFails(updateDoc(doc(dbFor('dan'), 'leagues', 'L1'), { memberIds: ['dan'] }));
  await assertFails(updateDoc(doc(dbFor('tan'), 'leagues', 'L1'), { ownerId: 'tan' }));
  await assertFails(updateDoc(doc(dbFor('dan'), 'leagues', 'L1'), { name: 'New name' }));
});

test('the owner can delete a league only while nobody has joined', async () => {
  await createLeague(dbFor('dan'), 'dan');
  await assertFails(deleteDoc(doc(dbFor('eve'), 'leagues', 'L1')));
  await assertFails(deleteDoc(doc(dbFor('eve'), 'invites', CODE)));
  const db = dbFor('dan');
  const b = writeBatch(db);
  b.delete(doc(db, 'leagues', 'L1'));
  b.delete(doc(db, 'invites', CODE));
  await assertSucceeds(b.commit());

  await createLeague(dbFor('dan'), 'dan', 'L2');
  await joinLeague(dbFor('tan'), 'tan', 'L2');
  await assertFails(deleteDoc(doc(dbFor('dan'), 'leagues', 'L2')));
  await assertFails(deleteDoc(doc(dbFor('tan'), 'leagues', 'L2')));
});

test('invites cannot be edited, and other collections are closed', async () => {
  await createLeague(dbFor('dan'), 'dan');
  await assertFails(updateDoc(doc(dbFor('dan'), 'invites', CODE), { leagueName: 'Changed' }));
  await assertFails(setDoc(doc(dbFor('dan'), 'users', 'dan'), { name: 'Daniel' }));
  await assertFails(getDoc(doc(dbFor('dan'), 'anything', 'else')));
  await assertFails(setDoc(doc(dbFor('dan'), 'leagues', 'L1', 'drafts', 'd1'), { x: 1 }));
});

test('a league can leave Pogačar out or allow him, and its invite must say the same', async () => {
  const out = { excluded: ['tadej pogacar'] };
  await assertSucceeds(createLeague(dbFor('dan'), 'dan', 'L1', CODE, out, out));
  const other = 'zzzzzzzzzzzzzzzzzzzzzzzz';
  await assertSucceeds(createLeague(dbFor('dan'), 'dan', 'L2', other, { excluded: [] }, { excluded: [] }));
  // The invite preview cannot disagree with the league.
  const third = 'yyyyyyyyyyyyyyyyyyyyyyyy';
  await assertFails(createLeague(dbFor('dan'), 'dan', 'L3', third, out, { excluded: [] }));
  // A league without the setting at all is refused.
  const { excluded, ...missing } = leagueData('dan');
  await assertFails(setDoc(doc(dbFor('dan'), 'leagues', 'L4'), missing));
});

test('the setting cannot be changed by joining', async () => {
  await createLeague(dbFor('dan'), 'dan', 'L1', CODE, { excluded: ['tadej pogacar'] }, { excluded: ['tadej pogacar'] });
  await assertFails(joinLeague(dbFor('tan'), 'tan', 'L1', CODE, { excluded: [] }));
  await assertSucceeds(joinLeague(dbFor('tan'), 'tan'));
  await assertFails(updateDoc(doc(dbFor('dan'), 'leagues', 'L1'), { excluded: [] }));
  await assertFails(updateDoc(doc(dbFor('tan'), 'leagues', 'L1'), { excluded: [] }));
});
