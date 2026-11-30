// Security rules tests for drafts. Run with: npm run test:rules
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment, assertSucceeds, assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp,
} from 'firebase/firestore';
import {
  buildLobby, buildFlip, buildStart, buildPick, pickerFor, totalPicks,
} from '../js/draft-model.js';

const GAMES = { annual: true, giro: true, tour: true, vuelta: true };
const MEMBERS = ['dan', 'tan'];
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
  await seedLeague('L1');
});

const dbFor = (uid) => env.authenticatedContext(uid).firestore();
const anonDb = () => env.unauthenticatedContext().firestore();
const draftDoc = (db, leagueId = 'L1', gameId = 'annual') => doc(db, 'leagues', leagueId, 'drafts', gameId);

// Put a league straight into the database, bypassing the rules.
async function seedLeague(id, overrides = {}) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'leagues', id), {
      name: 'Daniel vs Tanner', ownerId: 'dan', memberIds: MEMBERS,
      members: { dan: { name: 'Daniel', slot: 0 }, tan: { name: 'Tanner', slot: 1 } },
      games: GAMES, season: 2027, status: 'active', inviteCode: 'c'.repeat(24),
      createdAt: new Date(), ...overrides,
    });
  });
}
async function seedDraft(data, leagueId = 'L1') {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(draftDoc(ctx.firestore(), leagueId), data);
  });
}
async function readDraft(leagueId = 'L1') {
  let data;
  await env.withSecurityRulesDisabled(async (ctx) => {
    data = (await getDoc(draftDoc(ctx.firestore(), leagueId))).data();
  });
  return data;
}

const lobby = (uid, firstUid = 'dan') => buildLobby({ gameId: 'annual', firstUid, uid, now: serverTimestamp() });
const flip = (uid, firstUid) => updateDoc(draftDoc(dbFor(uid)), buildFlip({ firstUid, uid, now: serverTimestamp() }));
const start = (uid) => updateDoc(draftDoc(dbFor(uid)), buildStart({ now: serverTimestamp() }));
// The same update the site writes for a pick, built from the current draft.
async function pick(uid, name, tamper = (update) => update) {
  const draft = await readDraft();
  const update = buildPick(draft, { uid, rider: { name }, now: serverTimestamp() });
  return updateDoc(draftDoc(dbFor(uid)), tamper(update, draft));
}
// A draft that is live with Dan picking first (Dan flipped, Tanner started).
async function liveDraft() {
  await setDoc(draftDoc(dbFor('dan')), lobby('dan', 'dan'));
  await start('tan');
}

test('a player can flip the coin, which creates the draft in the lobby', async () => {
  await assertSucceeds(setDoc(draftDoc(dbFor('dan')), lobby('dan', 'tan')));
  const draft = await readDraft();
  if (draft.status !== 'lobby' || draft.total !== 60 || draft.picks.length !== 0) throw new Error('bad lobby');
});

test('outsiders and signed-out visitors cannot create or read a draft', async () => {
  await assertFails(setDoc(draftDoc(dbFor('eve')), lobby('eve', 'dan')));
  await assertFails(setDoc(draftDoc(anonDb()), lobby('dan', 'dan')));
  await setDoc(draftDoc(dbFor('dan')), lobby('dan'));
  await assertSucceeds(getDoc(draftDoc(dbFor('dan'))));
  await assertSucceeds(getDoc(draftDoc(dbFor('tan'))));
  await assertFails(getDoc(draftDoc(dbFor('eve'))));
  await assertFails(getDoc(draftDoc(anonDb())));
});

test('a draft cannot be created with anything already decided', async () => {
  const db = dbFor('dan');
  const bad = [
    { status: 'live' },
    { status: 'done' },
    { firstUid: 'eve' },
    { flippedBy: 'tan' },
    { total: 4 },
    { picks: [{ key: 'x', name: 'X', uid: 'dan' }], keys: ['x'] },
    { game: 'giro' },
    { extra: true },
    { createdAt: new Date('2020-01-01') },
  ];
  for (const overrides of bad) {
    await assertFails(setDoc(draftDoc(db), { ...lobby('dan'), ...overrides }));
  }
});

test('no draft before the opponent joins, or for a competition the league skips', async () => {
  await seedLeague('L2', { memberIds: ['dan'], members: { dan: { name: 'Daniel', slot: 0 } }, status: 'pending' });
  await assertFails(setDoc(draftDoc(dbFor('dan'), 'L2'), lobby('dan')));
  await seedLeague('L3', { games: { ...GAMES, annual: false } });
  await assertFails(setDoc(draftDoc(dbFor('dan'), 'L3'), lobby('dan')));
  // Grand Tour drafts are not open yet.
  await assertFails(setDoc(draftDoc(dbFor('dan'), 'L1', 'giro'),
    { ...lobby('dan'), game: 'giro' }));
});

test('either player can flip again in the lobby, but only as themselves', async () => {
  await setDoc(draftDoc(dbFor('dan')), lobby('dan', 'dan'));
  await assertSucceeds(flip('tan', 'tan'));
  await assertSucceeds(flip('dan', 'dan'));
  await assertFails(flip('eve', 'dan'));
  await assertFails(flip('tan', 'eve'));
  await assertFails(updateDoc(draftDoc(dbFor('tan')), buildFlip({ firstUid: 'tan', uid: 'dan', now: serverTimestamp() })));
  await assertFails(updateDoc(draftDoc(dbFor('tan')), { ...buildFlip({ firstUid: 'tan', uid: 'tan', now: serverTimestamp() }), total: 2 }));
});

test('only the player who did not flip last can start the draft', async () => {
  await setDoc(draftDoc(dbFor('dan')), lobby('dan', 'dan'));
  await assertFails(start('dan'));
  await assertFails(start('eve'));
  await assertFails(updateDoc(draftDoc(dbFor('tan')), { ...buildStart({ now: serverTimestamp() }), firstUid: 'tan' }));
  await assertSucceeds(start('tan'));
  // Once live, there is no going back to the lobby or flipping again.
  await assertFails(flip('dan', 'tan'));
  await assertFails(flip('tan', 'tan'));
  await assertFails(start('tan'));
});

test('nobody can pick before the draft starts', async () => {
  await setDoc(draftDoc(dbFor('dan')), lobby('dan', 'dan'));
  await assertFails(pick('dan', 'Rider One'));
});

test('picks follow the order: first player once, other twice, then alternating', async () => {
  await liveDraft();
  const expected = ['dan', 'tan', 'tan', 'dan', 'tan', 'dan', 'tan', 'dan'];
  for (const [n, uid] of expected.entries()) {
    const wrong = uid === 'dan' ? 'tan' : 'dan';
    await assertFails(pick(wrong, `Wrong ${n}`));
    await assertSucceeds(pick(uid, `Rider ${n}`));
  }
  const draft = await readDraft();
  if (draft.picks.map((p) => p.uid).join() !== expected.join()) throw new Error('order wrong');
});

test('the order flips with the coin', async () => {
  await setDoc(draftDoc(dbFor('dan')), lobby('dan', 'tan'));
  await start('tan');
  await assertFails(pick('dan', 'Rider A'));
  await assertSucceeds(pick('tan', 'Rider A'));
  await assertFails(pick('tan', 'Rider B'));
  await assertSucceeds(pick('dan', 'Rider B'));
  await assertSucceeds(pick('dan', 'Rider C'));
});

test('a pick must be your own, new, and the only change', async () => {
  await liveDraft();
  await assertSucceeds(pick('dan', 'Tadej Pogačar'));
  // Tanner is on the clock.
  await assertFails(pick('eve', 'Rider X'));
  await assertFails(pick('tan', 'Tadej Pogacar')); // same rider, different spelling
  await assertFails(pick('tan', 'Rider X', (u) => ({ ...u, picks: u.picks.map((p, i) => (i === u.picks.length - 1 ? { ...p, uid: 'dan' } : p)) })));
  await assertFails(pick('tan', 'Rider X', (u) => ({ ...u, picks: [...u.picks, { key: 'rider y', name: 'Rider Y', uid: 'tan' }], keys: [...u.keys, 'rider y'] })));
  await assertFails(pick('tan', 'Rider X', (u) => ({ ...u, picks: [{ key: 'stolen', name: 'Stolen', uid: 'dan' }, u.picks[1]], keys: ['stolen', u.keys[1]] })));
  await assertFails(pick('tan', 'Rider X', (u) => ({ ...u, keys: u.keys.slice(0, -1).concat(['something else']) })));
  await assertFails(pick('tan', 'Rider X', (u) => ({ ...u, firstUid: 'tan' })));
  await assertFails(pick('tan', 'Rider X', (u) => ({ ...u, total: 2 })));
  await assertFails(pick('tan', 'Rider X', (u) => ({ ...u, status: 'done' })));
  await assertFails(pick('tan', 'Rider X', (u) => ({ ...u, picks: u.picks.map((p, i) => (i === u.picks.length - 1 ? { ...p, extra: 1 } : p)) })));
  await assertFails(pick('tan', 'x'.repeat(81)));
  // After all of that, the honest pick still works.
  await assertSucceeds(pick('tan', 'Rider X'));
});

test('the draft ends after 60 picks, 30 each, and then locks', async () => {
  // Start from a seeded draft with 58 picks so the test stays quick.
  const total = totalPicks('annual');
  const picks = [];
  for (let n = 0; n < total - 2; n += 1) {
    picks.push({ key: `rider ${n}`, name: `Rider ${n}`, uid: pickerFor(n, 'dan', MEMBERS) });
  }
  await seedDraft({
    game: 'annual', status: 'live', firstUid: 'dan', flippedBy: 'dan', total,
    picks, keys: picks.map((p) => p.key), createdAt: new Date(), updatedAt: new Date(), startedAt: new Date(),
  });
  const secondLast = pickerFor(total - 2, 'dan', MEMBERS);
  const last = pickerFor(total - 1, 'dan', MEMBERS);
  await assertSucceeds(pick(secondLast, 'Second Last'));
  // The final pick must close the draft.
  await assertFails(pick(last, 'Last One', (u) => ({ ...u, status: 'live' })));
  await assertSucceeds(pick(last, 'Last One'));
  const draft = await readDraft();
  if (draft.status !== 'done' || draft.picks.length !== 60) throw new Error('draft did not finish');
  const each = draft.picks.filter((p) => p.uid === 'dan').length;
  if (each !== 30) throw new Error(`expected 30 each, got ${each}`);
  await assertFails(pick('dan', 'One Too Many'));
  await assertFails(pick('tan', 'One Too Many'));
  await assertFails(flip('tan', 'tan'));
});

test('drafts cannot be deleted, and one league cannot touch another league\'s draft', async () => {
  await liveDraft();
  await assertFails(deleteDoc(draftDoc(dbFor('dan'))));
  await seedLeague('L9', { ownerId: 'eve', memberIds: ['eve', 'zed'], members: { eve: { name: 'Eve', slot: 0 }, zed: { name: 'Zed', slot: 1 } } });
  await assertSucceeds(setDoc(draftDoc(dbFor('eve'), 'L9'), buildLobby({ gameId: 'annual', firstUid: 'eve', uid: 'eve', now: serverTimestamp() })));
  await assertFails(getDoc(draftDoc(dbFor('dan'), 'L9')));
  await assertFails(updateDoc(draftDoc(dbFor('dan'), 'L9'), buildStart({ now: serverTimestamp() })));
  await assertFails(getDoc(draftDoc(dbFor('eve'), 'L1')));
});
