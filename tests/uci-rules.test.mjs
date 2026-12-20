// Security rules tests for the UCI Points League. Run with: npm run test:rules
// Loads the rules with the Annual lock moved into the past, to show UCI
// drafts don't depend on it.
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, writeBatch, serverTimestamp, arrayUnion } from 'firebase/firestore';
import { buildLeague, buildInvite, buildJoin } from '../js/league-model.js';
import { buildLobby, buildStart, buildPick } from '../js/draft-model.js';

const CODE = 'abcdefghijkmnopqrstuvwxy';
const MEMBERS = ['dan', 'tan'];
let env;

before(async () => {
  const text = readFileSync('firestore.rules', 'utf8').replace('timestamp.date(2027, 10, 14)', 'timestamp.date(2020, 1, 1)');
  if (!text.includes('timestamp.date(2020, 1, 1)')) throw new Error('rules no longer have the Annual lock date');
  env = await initializeTestEnvironment({ projectId: 'demo-velodraft', firestore: { rules: text } });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const dbFor = (uid) => env.authenticatedContext(uid).firestore();

function create(db, games, leagueId = 'L1') {
  const batch = writeBatch(db);
  batch.set(doc(db, 'leagues', leagueId), buildLeague({
    uid: 'dan', leagueName: 'Daniel vs …', managerName: 'Daniel', games, inviteCode: CODE, now: serverTimestamp(),
  }));
  batch.set(doc(db, 'invites', CODE), buildInvite({
    uid: 'dan', leagueId, leagueName: 'Daniel vs …', managerName: 'Daniel', games, now: serverTimestamp(),
  }));
  return batch.commit();
}

// An active two-player league, written directly.
async function activeLeague(games) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'leagues', 'L1'), {
      name: 'Daniel vs Tanner', ownerId: 'dan', memberIds: MEMBERS,
      members: { dan: { name: 'Daniel', slot: 0 }, tan: { name: 'Tanner', slot: 1 } },
      games, excluded: [], season: 2027, status: 'active', inviteCode: CODE, createdAt: new Date(),
    });
  });
}
const UCI_ONLY = { uci: true, annual: false, giro: false, tour: false, vuelta: false };
const draftDoc = (uid, game = 'uci') => doc(dbFor(uid), 'leagues', 'L1', 'drafts', game);

test('a league can be created to play only the UCI Points League', async () => {
  await assertSucceeds(create(dbFor('dan'), ['uci']));
});

test('the uci key must be true or false', async () => {
  const db = dbFor('dan');
  const batch = writeBatch(db);
  const league = buildLeague({ uid: 'dan', leagueName: 'X', managerName: 'Daniel', games: ['uci'], inviteCode: CODE, now: serverTimestamp() });
  batch.set(doc(db, 'leagues', 'L1'), { ...league, games: { ...league.games, uci: 'yes' } });
  batch.set(doc(db, 'invites', CODE), buildInvite({ uid: 'dan', leagueId: 'L1', leagueName: 'X', managerName: 'Daniel', games: ['uci'], now: serverTimestamp() }));
  await assertFails(batch.commit());
});

test('a league with no competition on is still refused', async () => {
  await assertFails(create(dbFor('dan'), []));
});

test('a friend can join a UCI league', async () => {
  await create(dbFor('dan'), ['uci']);
  await assertSucceeds(updateDoc(doc(dbFor('tan'), 'leagues', 'L1'),
    buildJoin({ uid: 'tan', managerName: 'Tanner', inviteCode: CODE, now: serverTimestamp(), arrayUnion })));
});

test('a UCI draft is 60 picks and can be set up after the Annual lock', async () => {
  await activeLeague(UCI_ONLY);
  await assertFails(setDoc(draftDoc('dan'), { ...buildLobby({ gameId: 'uci', firstUid: 'dan', uid: 'dan', now: serverTimestamp() }), total: 40 }));
  await assertSucceeds(setDoc(draftDoc('dan'), buildLobby({ gameId: 'uci', firstUid: 'dan', uid: 'dan', now: serverTimestamp(), order: 'snake' })));
  // The Annual draft is locked in this test, whatever the league plays.
  await assertFails(setDoc(draftDoc('dan', 'annual'), buildLobby({ gameId: 'annual', firstUid: 'dan', uid: 'dan', now: serverTimestamp() })));
});

test('a league that does not play it cannot start a UCI draft', async () => {
  await activeLeague({ annual: true, giro: false, tour: false, vuelta: false }); // made before the UCI game
  await assertFails(setDoc(draftDoc('dan'), buildLobby({ gameId: 'uci', firstUid: 'dan', uid: 'dan', now: serverTimestamp() })));
});

test('a whole UCI draft can be made, in snake order, and then it is done', async () => {
  await activeLeague(UCI_ONLY);
  const lobby = buildLobby({ gameId: 'uci', firstUid: 'dan', uid: 'tan', now: new Date(), order: 'snake' });
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'leagues', 'L1', 'drafts', 'uci'), lobby);
  });
  await assertSucceeds(updateDoc(draftDoc('dan'), buildStart({ now: serverTimestamp() })));
  let draft = { ...lobby, status: 'live' };
  for (let n = 0; n < 60; n += 1) {
    const uid = (n % 4 === 0 || n % 4 === 3) ? 'dan' : 'tan';
    if (n === 1) {
      // Out of turn is refused.
      await assertFails(updateDoc(draftDoc('dan'), buildPick(draft, { uid: 'dan', rider: { name: 'Wrong Turn' }, now: serverTimestamp() })));
    }
    const update = buildPick(draft, { uid, rider: { name: `Rider ${String.fromCharCode(97 + (n % 26))}${String.fromCharCode(97 + Math.floor(n / 26))}` }, now: serverTimestamp() });
    await assertSucceeds(updateDoc(draftDoc(uid), update));
    draft = { ...draft, ...update };
  }
  assert(draft.status === 'done');
});

test('there are no transfers in the UCI Points League', async () => {
  await activeLeague(UCI_ONLY);
  await assertFails(setDoc(doc(dbFor('dan'), 'leagues', 'L1', 'transfers', 'uci'), {
    game: 'uci', moves: [], dropped: [], held: {}, counts: {}, first: {}, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  }));
});

function assert(ok) { if (!ok) throw new Error('assertion failed'); }

test('either player can add a game to an active league, but never turn one off', async () => {
  const { buildAddGame } = await import('../js/game-offer.js');
  await activeLeague(UCI_ONLY);
  const league = { id: 'L1', games: UCI_ONLY };
  await assertSucceeds(updateDoc(doc(dbFor('tan'), 'leagues', 'L1'), buildAddGame(league, 'giro')));
  await assertSucceeds(updateDoc(doc(dbFor('dan'), 'leagues', 'L1'), { games: { ...UCI_ONLY, giro: true, annual: true } }));
  // Turning a game off, or a non-player adding one, is refused.
  await assertFails(updateDoc(doc(dbFor('dan'), 'leagues', 'L1'), { games: { ...UCI_ONLY, uci: false, giro: true, annual: true } }));
  await assertFails(updateDoc(doc(dbFor('eve'), 'leagues', 'L1'), { games: { ...UCI_ONLY, giro: true, annual: true, tour: true } }));
  // Only the games can change this way.
  await assertFails(updateDoc(doc(dbFor('dan'), 'leagues', 'L1'), { games: { ...UCI_ONLY, giro: true, annual: true, tour: true }, name: 'Renamed' }));
});

test('a league still waiting for the friend cannot add games', async () => {
  await assertSucceeds(create(dbFor('dan'), ['uci']));
  await assertFails(updateDoc(doc(dbFor('dan'), 'leagues', 'L1'), { games: { ...UCI_ONLY, annual: true } }));
});
