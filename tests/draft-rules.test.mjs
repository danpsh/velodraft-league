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
  buildUndoRequest, buildUndoClear, buildUndoApprove, buildDraftList, buildSetup,
} from '../js/draft-model.js';

const GAMES = { annual: true, giro: true, tour: true, vuelta: true };
const MEMBERS = ['dan', 'tan'];
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-velodraft',
    // Annual drafts lock on Jan 18, 2027; these tests run any time.
    firestore: { rules: readFileSync('firestore.rules', 'utf8').replace('timestamp.date(2027, 1, 18)', 'timestamp.date(2100, 1, 1)') },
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

test('a rider the league left out cannot be picked', async () => {
  await seedLeague('L1', { excluded: ['tadej pogacar'] });
  await liveDraft();
  await assertFails(pick('dan', 'Tadej Pogačar'));
  await assertFails(pick('dan', 'tadej pogacar'));
  await assertSucceeds(pick('dan', 'Remco Evenepoel'));
});

test('leagues that allow him, or were created before the setting existed, can pick him', async () => {
  await seedLeague('L1', { excluded: [] });
  await liveDraft();
  await assertSucceeds(pick('dan', 'Tadej Pogačar'));
  // beforeEach seeds L1 with no `excluded` field at all; use a second league for that case.
  await seedLeague('L5');
  await setDoc(draftDoc(dbFor('dan'), 'L5'), lobby('dan', 'dan'));
  await updateDoc(draftDoc(dbFor('tan'), 'L5'), buildStart({ now: serverTimestamp() }));
  let draft;
  await env.withSecurityRulesDisabled(async (ctx) => { draft = (await getDoc(draftDoc(ctx.firestore(), 'L5'))).data(); });
  await assertSucceeds(updateDoc(draftDoc(dbFor('dan'), 'L5'),
    buildPick(draft, { uid: 'dan', rider: { name: 'Tadej Pogačar' }, now: serverTimestamp() })));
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

// Undo helpers: the same updates the site writes.
async function askUndo(uid, tamper = (u) => u) {
  const draft = await readDraft();
  return updateDoc(draftDoc(dbFor(uid)), tamper(buildUndoRequest(draft, { uid, now: serverTimestamp() })));
}
const clearUndo = (uid) => updateDoc(draftDoc(dbFor(uid)), buildUndoClear({ now: serverTimestamp() }));
async function approveUndo(uid, tamper = (u) => u) {
  const draft = await readDraft();
  return updateDoc(draftDoc(dbFor(uid)), tamper(buildUndoApprove(draft, { now: serverTimestamp() }), draft));
}

test('either player can ask to undo the last pick, but only as themselves and only once', async () => {
  await liveDraft();
  await assertFails(askUndo('dan')); // nothing to undo yet
  await assertSucceeds(pick('dan', 'Rider One'));
  await assertFails(askUndo('eve'));
  await assertFails(askUndo('dan', (u) => ({ ...u, undo: { by: 'tan', at: 1 } })));
  await assertFails(askUndo('dan', (u) => ({ ...u, undo: { by: 'dan', at: 5 } })));
  await assertFails(askUndo('dan', (u) => ({ ...u, picks: [], keys: [] })));
  await assertSucceeds(askUndo('dan'));
  await assertFails(askUndo('tan')); // one request at a time
});

test('picks are paused while an undo request is open', async () => {
  await liveDraft();
  await pick('dan', 'Rider One');
  await askUndo('dan');
  await assertFails(pick('tan', 'Rider Two'));
  await assertSucceeds(clearUndo('tan')); // declined
  await assertSucceeds(pick('tan', 'Rider Two'));
});

test('only the other player can approve, and exactly the last pick comes off', async () => {
  await liveDraft();
  await pick('dan', 'Rider One');
  await pick('tan', 'Rider Two');
  await askUndo('tan');
  await assertFails(approveUndo('tan')); // cannot approve your own request
  await assertFails(approveUndo('eve'));
  await assertFails(approveUndo('dan', (u) => ({ ...u, picks: [], keys: [] }))); // two picks removed
  await assertFails(approveUndo('dan', (u) => ({ ...u, picks: [{ key: 'swapped', name: 'Swapped', uid: 'dan' }], keys: ['swapped'] })));
  await assertFails(approveUndo('dan', (u) => ({ ...u, status: 'done' })));
  await assertFails(approveUndo('dan', (u) => ({ ...u, firstUid: 'tan' })));
  await assertSucceeds(approveUndo('dan'));
  const draft = await readDraft();
  if (draft.picks.length !== 1 || draft.picks[0].name !== 'Rider One' || draft.undo !== null) throw new Error('undo did not remove the last pick');
  // Tanner is back on the clock and can take the same rider or another.
  await assertFails(pick('dan', 'Rider Three'));
  await assertSucceeds(pick('tan', 'Rider Two'));
});

test('the player who asked can cancel, outsiders cannot touch requests, and nothing can be approved without one', async () => {
  await liveDraft();
  await pick('dan', 'Rider One');
  await assertFails(approveUndo('tan')); // no request open
  await assertFails(clearUndo('tan'));
  await askUndo('dan');
  await assertFails(clearUndo('eve'));
  await assertSucceeds(clearUndo('dan'));
  const draft = await readDraft();
  if (draft.picks.length !== 1) throw new Error('cancel changed the picks');
});

test('the final pick can be undone, which reopens the draft', async () => {
  const total = totalPicks('annual');
  const picks = [];
  for (let n = 0; n < total; n += 1) picks.push({ key: `rider ${n}`, name: `Rider ${n}`, uid: pickerFor(n, 'dan', MEMBERS) });
  await seedDraft({
    game: 'annual', status: 'done', firstUid: 'dan', flippedBy: 'dan', total,
    picks, keys: picks.map((p) => p.key), createdAt: new Date(), updatedAt: new Date(), startedAt: new Date(),
  });
  const last = picks[total - 1].uid;
  const other = last === 'dan' ? 'tan' : 'dan';
  await assertSucceeds(askUndo(last));
  await assertSucceeds(approveUndo(other));
  const draft = await readDraft();
  if (draft.status !== 'live' || draft.picks.length !== total - 1) throw new Error('draft did not reopen');
  await assertSucceeds(pick(last, 'Better Choice'));
  if ((await readDraft()).status !== 'done') throw new Error('draft did not finish again');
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

test('the draft room can leave Pogačar out: at the flip, or changed in the lobby', async () => {
  const withOut = buildLobby({ gameId: 'annual', firstUid: 'dan', uid: 'dan', now: serverTimestamp(), excluded: ['tadej pogacar'] });
  await assertSucceeds(setDoc(draftDoc(dbFor('dan')), withOut));
  // Only riders on the list can be left out, and only as yourself.
  await assertFails(updateDoc(draftDoc(dbFor('tan')), { excluded: ['remco evenepoel'], flippedBy: 'tan', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(draftDoc(dbFor('tan')), { excluded: [], flippedBy: 'dan', updatedAt: serverTimestamp() }));
  // Tanner lets him back in; that counts as his flip, so Dan has to start.
  await assertSucceeds(updateDoc(draftDoc(dbFor('tan')), buildDraftList({ uid: 'tan', now: serverTimestamp(), excluded: [] })));
  await assertFails(start('tan'));
  await assertSucceeds(updateDoc(draftDoc(dbFor('dan')), buildDraftList({ uid: 'dan', now: serverTimestamp(), excluded: ['tadej pogacar'] })));
  await assertSucceeds(start('tan'));
  // Once the draft has started the list is fixed, and he can't be picked.
  await assertFails(updateDoc(draftDoc(dbFor('dan')), buildDraftList({ uid: 'dan', now: serverTimestamp(), excluded: [] })));
  await assertFails(pick('dan', 'Tadej Pogačar'));
  await assertSucceeds(pick('dan', 'Remco Evenepoel'));
});

test('a draft that leaves nobody out can pick him', async () => {
  await liveDraft();
  await assertSucceeds(pick('dan', 'Tadej Pogačar'));
});

test('players choose who picks first and the pick order; the other player agrees by starting', async () => {
  const setup = (uid, firstUid, order, excluded = []) => buildSetup({ firstUid, order, excluded, uid, now: serverTimestamp() });
  const created = buildLobby({ gameId: 'annual', firstUid: 'tan', uid: 'dan', now: serverTimestamp(), order: 'snake' });
  await assertSucceeds(setDoc(draftDoc(dbFor('dan')), created));
  // Only known orders.
  await assertFails(updateDoc(draftDoc(dbFor('tan')), { ...setup('tan', 'tan', 'snake'), order: 'random' }));
  // Tanner changes the order: now Dan has to start.
  await assertSucceeds(updateDoc(draftDoc(dbFor('tan')), setup('tan', 'tan', 'alternate')));
  await assertFails(start('tan'));
  await assertSucceeds(updateDoc(draftDoc(dbFor('dan')), setup('dan', 'tan', 'snake')));
  await assertSucceeds(start('tan'));
  // Snake with Tanner first: T, D, D, T, T, D …
  await assertFails(pick('dan', 'Rider 0'));
  await assertSucceeds(pick('tan', 'Rider 0'));
  await assertSucceeds(pick('dan', 'Rider 1'));
  await assertSucceeds(pick('dan', 'Rider 2'));
  await assertFails(pick('dan', 'Rider 3'));
  await assertSucceeds(pick('tan', 'Rider 3'));
  await assertSucceeds(pick('tan', 'Rider 4'));
  // The order can't change once the draft is live.
  await assertFails(updateDoc(draftDoc(dbFor('dan')), setup('dan', 'tan', 'alternate')));
});

test('take turns: one pick each', async () => {
  await setDoc(draftDoc(dbFor('dan')), buildLobby({ gameId: 'annual', firstUid: 'dan', uid: 'dan', now: serverTimestamp(), order: 'alternate' }));
  await start('tan');
  await assertSucceeds(pick('dan', 'Rider 0'));
  await assertFails(pick('dan', 'Rider 1'));
  await assertSucceeds(pick('tan', 'Rider 1'));
  await assertSucceeds(pick('dan', 'Rider 2'));
  await assertSucceeds(pick('tan', 'Rider 3'));
});
