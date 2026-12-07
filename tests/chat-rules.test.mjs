// Security rules tests for the league chat. Run with: npm run test:rules
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment, assertSucceeds, assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, collection, query, orderBy, limit,
  serverTimestamp,
} from 'firebase/firestore';

let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-velodraft',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const league = (memberIds, status) => ({
      name: 'Test', ownerId: 'dan', memberIds,
      members: Object.fromEntries(memberIds.map((u, i) => [u, { name: u, slot: i }])),
      games: { annual: true }, excluded: [], season: 2027, status,
      inviteCode: 'c'.repeat(24), createdAt: new Date(),
    });
    await setDoc(doc(db, 'leagues', 'L1'), league(['dan', 'tan'], 'active'));
    await setDoc(doc(db, 'leagues', 'P1'), league(['dan'], 'pending'));
    await setDoc(doc(db, 'leagues', 'L1', 'messages', 'm1'), { uid: 'tan', text: 'Del Toro in round 2? Bold.', createdAt: new Date() });
  });
});

const dbFor = (uid) => env.authenticatedContext(uid).firestore();
const messages = (db, leagueId = 'L1') => collection(db, 'leagues', leagueId, 'messages');
const post = (db, data, leagueId = 'L1') => addDoc(messages(db, leagueId), data);
const good = (uid, text = 'Ask me after the Giro.') => ({ uid, text, createdAt: serverTimestamp() });

test('both players can read the chat, newest first', async () => {
  await assertSucceeds(getDocs(query(messages(dbFor('dan')), orderBy('createdAt', 'desc'), limit(100))));
  await assertSucceeds(getDoc(doc(dbFor('tan'), 'leagues', 'L1', 'messages', 'm1')));
});

test('nobody else can read the chat', async () => {
  await assertFails(getDocs(query(messages(dbFor('eve')), orderBy('createdAt', 'desc'), limit(100))));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'leagues', 'L1', 'messages', 'm1')));
});

test('a player can post as themselves', async () => {
  await assertSucceeds(post(dbFor('dan'), good('dan')));
});

test('no posting as your rival, from outside, or before both have joined', async () => {
  await assertFails(post(dbFor('dan'), good('tan')));
  await assertFails(post(dbFor('eve'), good('eve')));
  await assertFails(post(env.unauthenticatedContext().firestore(), good('dan')));
  await assertFails(post(dbFor('dan'), good('dan'), 'P1'));
});

test('messages need 1 to 500 characters, the server time and no extra fields', async () => {
  await assertFails(post(dbFor('dan'), good('dan', '')));
  await assertSucceeds(post(dbFor('dan'), good('dan', 'x'.repeat(500))));
  await assertFails(post(dbFor('dan'), good('dan', 'x'.repeat(501))));
  await assertFails(post(dbFor('dan'), { uid: 'dan', text: 'hi', createdAt: new Date(2020, 0, 1) }));
  await assertFails(post(dbFor('dan'), { ...good('dan'), pinned: true }));
  await assertFails(post(dbFor('dan'), { uid: 'dan', text: 42, createdAt: serverTimestamp() }));
});

test('messages cannot be edited', async () => {
  await assertFails(updateDoc(doc(dbFor('tan'), 'leagues', 'L1', 'messages', 'm1'), { text: 'never mind' }));
});

test('you can delete your own messages, not your rival’s', async () => {
  await assertFails(deleteDoc(doc(dbFor('dan'), 'leagues', 'L1', 'messages', 'm1')));
  await assertSucceeds(deleteDoc(doc(dbFor('tan'), 'leagues', 'L1', 'messages', 'm1')));
});
