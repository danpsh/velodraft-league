// Security rules test: Annual drafts close after the last race (end of Oct 13, 2027). Loads
// the rules with the lock moved into the past.
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { buildLobby, buildStart, buildPick } from '../js/draft-model.js';

const MEMBERS = ['dan', 'tan'];
let env;
const rules = (lock) => readFileSync('firestore.rules', 'utf8').replace('timestamp.date(2027, 10, 14)', lock);

before(async () => {
  const text = rules('timestamp.date(2020, 1, 1)');
  if (!text.includes('timestamp.date(2020, 1, 1)')) throw new Error('rules no longer have the Annual lock date');
  env = await initializeTestEnvironment({ projectId: 'demo-velodraft', firestore: { rules: text } });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'leagues', 'L1'), {
      name: 'Daniel vs Tanner', ownerId: 'dan', memberIds: MEMBERS,
      members: { dan: { name: 'Daniel', slot: 0 }, tan: { name: 'Tanner', slot: 1 } },
      games: { annual: true, giro: false, tour: false, vuelta: false }, excluded: [],
      season: 2027, status: 'active', inviteCode: 'c'.repeat(24), createdAt: new Date(),
    });
  });
});

const draftDoc = (uid) => doc(env.authenticatedContext(uid).firestore(), 'leagues', 'L1', 'drafts', 'annual');

test('after the lock, no Annual draft can be set up', async () => {
  await assertFails(setDoc(draftDoc('dan'), buildLobby({ gameId: 'annual', firstUid: 'dan', uid: 'dan', now: serverTimestamp() })));
});

test('after the lock, a draft still going takes no more picks', async () => {
  const lobby = buildLobby({ gameId: 'annual', firstUid: 'dan', uid: 'tan', now: new Date() });
  const live = { ...lobby, status: 'live', startedAt: new Date() };
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'leagues', 'L1', 'drafts', 'annual'), live);
  });
  await assertFails(updateDoc(draftDoc('dan'), buildPick(live, { uid: 'dan', rider: { name: 'Late Pick' }, now: serverTimestamp() })));
});
