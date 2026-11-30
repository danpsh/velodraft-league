// Security rules tests for Annual League transfers. Run with: npm run test:rules
//
// The real windows are in 2027, so these tests load a copy of the rules with
// the dates moved: the Giro window is open now, the Tour window is still to
// come, and the Vuelta window is long past. Everything else is the real file.
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment, assertSucceeds, assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp,
} from 'firebase/firestore';
import { pickerFor, riderKey } from '../js/draft-model.js';
import { buildSwap, rosterState } from '../js/transfer-model.js';

const MEMBERS = ['dan', 'tan'];
let env;

function rulesWithGiroWindowOpen() {
  const rules = readFileSync('firestore.rules', 'utf8');
  const swaps = [
    ['timestamp.date(2027, 5, 3)', 'timestamp.date(2020, 1, 1)'],  // Giro opened long ago
    ['timestamp.date(2027, 5, 7)', 'timestamp.date(2100, 1, 1)'],  // and closes far in the future
    ['timestamp.date(2027, 8, 17)', 'timestamp.date(2020, 1, 1)'], // Vuelta opened
    ['timestamp.date(2027, 8, 21)', 'timestamp.date(2020, 1, 2)'], // and closed in the past
  ];
  let out = rules;
  for (const [from, to] of swaps) {
    if (!out.includes(from)) throw new Error(`rules no longer contain ${from}`);
    out = out.replace(from, to);
  }
  return out;
}

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-velodraft',
    firestore: { rules: rulesWithGiroWindowOpen() },
  });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await seed();
});

const dbFor = (uid) => env.authenticatedContext(uid).firestore();
const anonDb = () => env.unauthenticatedContext().firestore();
const transfersDoc = (db, leagueId = 'L1') => doc(db, 'leagues', leagueId, 'transfers', 'annual');

// A finished draft: Dan holds D1..D30, Tanner T1..T30.
function finishedDraft(status = 'done') {
  const picks = [];
  const count = { dan: 0, tan: 0 };
  for (let n = 0; n < 60; n += 1) {
    const uid = pickerFor(n, 'dan', MEMBERS);
    count[uid] += 1;
    const name = `${uid === 'dan' ? 'D' : 'T'}${count[uid]}`;
    picks.push({ key: riderKey(name), name, uid });
  }
  return {
    game: 'annual', status, firstUid: 'dan', flippedBy: 'dan', total: 60,
    picks, keys: picks.map((p) => p.key), createdAt: new Date(), updatedAt: new Date(), startedAt: new Date(),
  };
}
let draft;
async function seed(draftStatus = 'done') {
  draft = finishedDraft(draftStatus);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'leagues', 'L1'), {
      name: 'Daniel vs Tanner', ownerId: 'dan', memberIds: MEMBERS,
      members: { dan: { name: 'Daniel', slot: 0 }, tan: { name: 'Tanner', slot: 1 } },
      games: { annual: true, giro: true, tour: true, vuelta: true }, excluded: ['tadej pogacar'],
      season: 2027, status: 'active', inviteCode: 'c'.repeat(24), createdAt: new Date(),
    });
    await setDoc(doc(db, 'leagues', 'L1', 'drafts', 'annual'), draft);
  });
}
async function current() {
  let data = null;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const snapshot = await getDoc(transfersDoc(ctx.firestore()));
    data = snapshot.exists() ? snapshot.data() : null;
  });
  return data;
}
// The same write the site makes for a swap. `tamper` can alter it first.
async function swap(uid, outKey, inName, { windowId = 'giro', tamper = (w) => w } = {}) {
  const transfers = await current();
  const { holders } = rosterState(draft, transfers);
  const out = holders.get(outKey) || { key: outKey };
  let write;
  try {
    write = buildSwap({ draft, transfers, uid, out, incoming: { name: inName }, now: serverTimestamp(), windowId });
  } catch {
    // The site would never build this swap (the rider is not held); send the
    // nearest thing a tampering client could.
    const base = transfers || { moves: [], dropped: [], held: {}, counts: {} };
    write = {
      ...(transfers ? {} : { game: 'annual', createdAt: serverTimestamp() }),
      moves: [...base.moves, { uid, window: windowId, outKey, outName: outKey, outPick: -1, inKey: riderKey(inName), inName }],
      dropped: base.dropped, held: { ...base.held, [riderKey(inName)]: uid },
      counts: { ...base.counts, [`${uid}_${windowId}`]: (base.counts[`${uid}_${windowId}`] || 0) + 1 },
      updatedAt: serverTimestamp(),
    };
  }
  write = tamper(write, transfers);
  const ref = transfersDoc(dbFor(uid));
  return transfers ? updateDoc(ref, write) : setDoc(ref, write);
}

test('a player can swap one of their riders for a free rider while the window is open', async () => {
  await assertSucceeds(swap('dan', 'd1', 'Free Rider'));
  const transfers = await current();
  if (transfers.moves.length !== 1 || transfers.held['free rider'] !== 'dan' || transfers.dropped[0] !== 'd1') throw new Error('swap not recorded');
  await assertSucceeds(swap('tan', 't1', 'Other Free Rider'));
});

test('only the league\'s players can read or write transfers', async () => {
  await swap('dan', 'd1', 'Free Rider');
  await assertSucceeds(getDoc(transfersDoc(dbFor('tan'))));
  await assertFails(getDoc(transfersDoc(dbFor('eve'))));
  await assertFails(getDoc(transfersDoc(anonDb())));
  await assertFails(deleteDoc(transfersDoc(dbFor('dan'))));
  const transfers = await current();
  await assertFails(updateDoc(transfersDoc(dbFor('eve')),
    buildSwap({ draft, transfers, uid: 'eve', out: { key: 'd2' }, incoming: { name: 'X Rider' }, now: serverTimestamp(), windowId: 'giro' })));
});

test('no swaps outside an open window', async () => {
  await assertFails(swap('dan', 'd1', 'Free Rider', { windowId: 'tour' }));   // not open yet
  await assertFails(swap('dan', 'd1', 'Free Rider', { windowId: 'vuelta' })); // already closed
  await assertFails(swap('dan', 'd1', 'Free Rider', { windowId: 'made-up' }));
  await assertSucceeds(swap('dan', 'd1', 'Free Rider'));
});

test('no swaps until the draft is complete', async () => {
  await seed('live');
  await assertFails(swap('dan', 'd1', 'Free Rider'));
});

test('you can only swap out a rider you hold', async () => {
  await assertFails(swap('dan', 't1', 'Free Rider'));           // the opponent's rider
  await assertFails(swap('dan', 'nobody', 'Free Rider'));       // not on any roster
  // Pointing at the wrong draft pick, or at somebody else's.
  await assertFails(swap('dan', 'd1', 'Free Rider', { tamper: (w) => ({ ...w, moves: w.moves.map((m) => ({ ...m, outPick: 1 })) }) }));
  await assertFails(swap('dan', 'd1', 'Free Rider', { tamper: (w) => ({ ...w, moves: w.moves.map((m) => ({ ...m, outPick: 99 })) }) }));
  // Signing the move as the other player.
  await assertFails(swap('dan', 'd1', 'Free Rider', { tamper: (w) => ({ ...w, moves: w.moves.map((m) => ({ ...m, uid: 'tan' })) }) }));
  await assertSucceeds(swap('dan', 'd1', 'Free Rider'));
  // A dropped rider cannot be dropped again, even by pointing back at the draft pick.
  await assertFails(swap('dan', 'd1', 'Second Free Rider'));
  await assertFails(swap('dan', 'd1', 'Second Free Rider', {
    tamper: (w, before) => ({
      ...w,
      moves: w.moves.map((m, i) => (i === w.moves.length - 1 ? { ...m, outPick: 0, outName: 'D1' } : m)),
      dropped: [...before.dropped, 'd1'],
    }),
  }));
});

test('the incoming rider must be free and allowed', async () => {
  await assertFails(swap('dan', 'd1', 'T5'));            // on the opponent's roster
  await assertFails(swap('dan', 'd1', 'D2'));            // on your own roster
  await assertFails(swap('dan', 'd1', 'D1'));            // the rider going out
  await assertFails(swap('dan', 'd1', 'Tadej Pogačar')); // left out of this league
  await assertSucceeds(swap('dan', 'd1', 'Free Rider'));
  await assertFails(swap('tan', 't1', 'Free Rider'));    // just taken
});

test('three swaps per player in a window, counted separately for each player', async () => {
  await assertSucceeds(swap('dan', 'd1', 'In One'));
  await assertSucceeds(swap('dan', 'd2', 'In Two'));
  await assertSucceeds(swap('dan', 'd3', 'In Three'));
  await assertFails(swap('dan', 'd4', 'In Four'));
  // Lying about the count does not help.
  await assertFails(swap('dan', 'd4', 'In Four', { tamper: (w) => ({ ...w, counts: { ...w.counts, dan_giro: 1 } }) }));
  await assertFails(swap('dan', 'd4', 'In Four', { tamper: (w) => ({ ...w, counts: { ...w.counts, dan_giro: 3 } }) }));
  await assertSucceeds(swap('tan', 't1', 'In Five'));
  // Nor does touching the other player's count.
  await assertFails(swap('tan', 't2', 'In Six', { tamper: (w) => ({ ...w, counts: { ...w.counts, dan_giro: 0 } }) }));
  const transfers = await current();
  if (transfers.counts.dan_giro !== 3 || transfers.counts.tan_giro !== 1) throw new Error('counts wrong');
});

test('a dropped rider is free again, and a rider brought in can be swapped out later', async () => {
  await swap('dan', 'd1', 'Free Rider');
  await assertSucceeds(swap('tan', 't1', 'D1'));               // Tanner picks up Dan's dropped rider
  await assertFails(swap('dan', 'd1', 'Whoever'));             // Dan no longer holds D1
  await assertFails(swap('dan', 'free rider', 'T1', { tamper: (w) => ({ ...w, held: { ...w.held, d1: 'dan' } }) })); // cannot rewrite who holds D1
  await assertSucceeds(swap('dan', 'free rider', 'T1'));       // T1 was dropped, so he is free
  await assertFails(swap('tan', 'free rider', 'Somebody'));    // Tanner never held him
  const transfers = await current();
  const { rosters } = rosterState(draft, transfers);
  if (rosters.dan.length !== 30 || rosters.tan.length !== 30) throw new Error('rosters are not 30 each');
  if (transfers.held.d1 !== 'tan' || transfers.held.t1 !== 'dan' || 'free rider' in transfers.held) throw new Error('held map wrong');
});

test('a swap cannot change anything else', async () => {
  await swap('dan', 'd1', 'Free Rider');
  const tampers = [
    (w) => ({ ...w, moves: [{ ...w.moves[0], inName: 'Rewritten' }, w.moves[1]] }),
    (w) => ({ ...w, moves: [...w.moves, { ...w.moves[1], outKey: 'd9', inKey: 'bonus', inName: 'Bonus' }] }),
    (w) => ({ ...w, held: { ...w.held, 'extra rider': 'dan' } }),
    (w) => ({ ...w, held: { ...w.held, [w.moves[1].inKey]: 'tan' } }),
    (w) => ({ ...w, dropped: [] }),
    (w) => ({ ...w, dropped: [...w.dropped, 't9'] }),
    (w) => ({ ...w, game: 'giro' }),
    (w) => ({ ...w, moves: w.moves.map((m, i) => (i === 1 ? { ...m, extra: true } : m)) }),
  ];
  for (const tamper of tampers) {
    await assertFails(swap('dan', 'd2', 'Second In', { tamper }));
  }
  await assertSucceeds(swap('dan', 'd2', 'Second In'));
});
