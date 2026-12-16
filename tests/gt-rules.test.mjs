// Security rules tests for Grand Tour drafts and swaps. Run with: npm run test:rules
//
// The real calendar is in 2027, so these tests load a copy of the rules with
// the calendar block (GT-CALENDAR-START … END) swapped for dates around the
// test's own time:
//   giro    the draft window is open now; the race starts tomorrow
//   tour    the race is on, and rest day 1 (after stage 3) is open now
//   vuelta  the race is over
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment, assertSucceeds, assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, serverTimestamp,
} from 'firebase/firestore';
import {
  buildLobby, buildStart, buildPick, pickerFor, riderKey,
} from '../js/draft-model.js';
import { rosterState } from '../js/transfer-model.js';
import {
  buildRestSwap, buildRestDone, buildInjuryRequest, buildInjuryClear, buildInjuryApprove,
} from '../js/gt-model.js';

const MEMBERS = ['dan', 'tan'];
let env;

const D = (n) => `request.time + duration.value(${n}, 'd')`;
const TEST_CALENDAR = `
    function gtOpens(g) {
      return g == 'giro' ? ${D(-1)} : (g == 'tour' ? ${D(-8)} : ${D(-40)});
    }
    function gtStart(g) {
      return g == 'giro' ? ${D(1)} : (g == 'tour' ? ${D(-4)} : ${D(-37)});
    }
    function gtEnd(g) {
      return g == 'giro' ? ${D(24)} : (g == 'tour' ? ${D(20)} : ${D(-14)});
    }
    function gtRest(g, w) {
      return g == 'giro'
          ? (w == 'rest1' ? ${D(10)} : (w == 'rest2' ? ${D(17)} : null))
        : (g == 'tour'
          ? (w == 'rest1' ? request.time : (w == 'rest2' ? ${D(7)} : (w == 'rest3' ? ${D(14)} : null)))
          : (w == 'rest1' ? ${D(-28)} : (w == 'rest2' ? ${D(-21)} : null)));
    }
    function gtAfter(g, w) {
      return g == 'tour' ? (w == 'rest1' ? 3 : (w == 'rest2' ? 9 : 15)) : (w == 'rest1' ? 9 : 15);
    }
`;

function rulesWithTestCalendar() {
  const rules = readFileSync('firestore.rules', 'utf8');
  const a = rules.indexOf('// GT-CALENDAR-START');
  const b = rules.indexOf('// GT-CALENDAR-END');
  if (a < 0 || b < 0) throw new Error('rules no longer have the GT calendar markers');
  return rules.slice(0, a) + TEST_CALENDAR + rules.slice(b);
}

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-velodraft',
    firestore: { rules: rulesWithTestCalendar() },
  });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await seed();
});

const dbFor = (uid) => env.authenticatedContext(uid).firestore();
const draftDoc = (db, game) => doc(db, 'leagues', 'L1', 'drafts', game);
const transfersDoc = (db, game = 'tour') => doc(db, 'leagues', 'L1', 'transfers', game);

// A finished Grand Tour draft, snake order: Dan holds D1..D20, Tanner T1..T20.
function finishedDraft(game) {
  const picks = [];
  const count = { dan: 0, tan: 0 };
  for (let n = 0; n < 40; n += 1) {
    const uid = pickerFor(n, 'dan', MEMBERS, 'snake');
    count[uid] += 1;
    const name = `${uid === 'dan' ? 'D' : 'T'}${count[uid]}`;
    picks.push({ key: riderKey(name), name, uid });
  }
  return {
    game, status: 'done', firstUid: 'dan', flippedBy: 'dan', total: 40, order: 'snake', excluded: [],
    picks, keys: picks.map((p) => p.key), createdAt: new Date(), updatedAt: new Date(), startedAt: new Date(),
  };
}

const drafts = {};
async function seed() {
  drafts.tour = finishedDraft('tour');
  drafts.vuelta = finishedDraft('vuelta');
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'leagues', 'L1'), {
      name: 'Daniel vs Tanner', ownerId: 'dan', memberIds: MEMBERS,
      members: { dan: { name: 'Daniel', slot: 0 }, tan: { name: 'Tanner', slot: 1 } },
      games: { annual: false, giro: true, tour: true, vuelta: true }, excluded: [],
      season: 2027, status: 'active', inviteCode: 'c'.repeat(24), createdAt: new Date(),
    });
    await setDoc(draftDoc(db, 'tour'), drafts.tour);
    await setDoc(draftDoc(db, 'vuelta'), drafts.vuelta);
  });
}

async function current(game = 'tour') {
  let data = null;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const snapshot = await getDoc(transfersDoc(ctx.firestore(), game));
    data = snapshot.exists() ? snapshot.data() : null;
  });
  return data;
}

const write = (uid, transfers, data, game = 'tour') => {
  const ref = transfersDoc(dbFor(uid), game);
  return transfers ? updateDoc(ref, data) : setDoc(ref, data);
};

const REST1 = { id: 'rest1', afterStage: 3 };

// The same write the site makes for a rest-day swap. `tamper` can alter it.
async function restSwap(uid, outKey, inName, { rest = REST1, first = null, tamper = (w) => w, game = 'tour' } = {}) {
  const transfers = await current(game);
  first = first || (transfers && transfers.first && transfers.first[rest.id]) || uid;
  const { holders } = rosterState(drafts[game], transfers);
  const out = holders.get(outKey);
  const data = buildRestSwap({ game, draft: drafts[game], transfers, uid, out, incoming: { name: inName }, rest, first, now: serverTimestamp() });
  return write(uid, transfers, tamper(data), game);
}

async function restDone(uid, { first = null } = {}) {
  const transfers = await current();
  first = first || (transfers && transfers.first && transfers.first.rest1) || uid;
  return write(uid, transfers, buildRestDone({ game: 'tour', transfers, uid, rest: REST1, first, now: serverTimestamp() }));
}

async function askInjury(uid, outKey, inName, { afterStage = 3, game = 'tour', tamper = (w) => w } = {}) {
  const transfers = await current(game);
  const { holders } = rosterState(drafts[game], transfers);
  const data = buildInjuryRequest({ game, draft: drafts[game], transfers, uid, out: holders.get(outKey), incoming: { name: inName }, afterStage, now: serverTimestamp() });
  return write(uid, transfers, tamper(data), game);
}

async function approveInjury(uid, { tamper = (w) => w } = {}) {
  const transfers = await current();
  return write(uid, transfers, tamper(buildInjuryApprove({ draft: drafts.tour, transfers, now: serverTimestamp() })));
}

// ----- Drafts -----

test('a Grand Tour draft can be set up and made in its window: 20 riders each', async () => {
  await assertSucceeds(setDoc(draftDoc(dbFor('dan'), 'giro'), buildLobby({ gameId: 'giro', firstUid: 'dan', uid: 'dan', order: 'snake', now: serverTimestamp() })));
  await assertSucceeds(updateDoc(draftDoc(dbFor('tan'), 'giro'), buildStart({ now: serverTimestamp() })));
  let draft = null;
  for (let n = 0; n < 40; n += 1) {
    await env.withSecurityRulesDisabled(async (ctx) => { draft = (await getDoc(draftDoc(ctx.firestore(), 'giro'))).data(); });
    const uid = pickerFor(n, 'dan', MEMBERS, 'snake');
    await assertSucceeds(updateDoc(draftDoc(dbFor(uid), 'giro'), buildPick(draft, { uid, rider: { name: `Rider ${n}` }, now: serverTimestamp() })));
  }
  await env.withSecurityRulesDisabled(async (ctx) => { draft = (await getDoc(draftDoc(ctx.firestore(), 'giro'))).data(); });
  if (draft.status !== 'done' || draft.picks.length !== 40) throw new Error('the Giro draft should be done after 40 picks');
});

test('no Grand Tour draft once stage 1 has started, and the total must be 40', async () => {
  await env.clearFirestore();
  await seed();
  // The Tour has started: no new draft.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const { deleteDoc } = await import('firebase/firestore');
    await deleteDoc(draftDoc(ctx.firestore(), 'tour'));
  });
  await assertFails(setDoc(draftDoc(dbFor('dan'), 'tour'), buildLobby({ gameId: 'tour', firstUid: 'dan', uid: 'dan', now: serverTimestamp() })));
  await assertFails(setDoc(draftDoc(dbFor('dan'), 'giro'), { ...buildLobby({ gameId: 'giro', firstUid: 'dan', uid: 'dan', now: serverTimestamp() }), total: 60 }));
});

// ----- Rest-day swaps -----

test('on an open rest day a player swaps a rider for a free one, effective after that stage', async () => {
  await assertSucceeds(restSwap('dan', 'd1', 'Free Rider'));
  const t = await current();
  if (t.moves[0].afterStage !== 3 || t.held['free rider'] !== 'dan' || t.lastAfter !== 3) throw new Error('rest swap not recorded');
});

test('rest swaps need the open rest day and its stage', async () => {
  await assertFails(restSwap('dan', 'd1', 'Free Rider', { rest: { id: 'rest2', afterStage: 9 } })); // not open yet
  await assertFails(restSwap('dan', 'd1', 'Free Rider', { rest: { id: 'rest1', afterStage: 4 } })); // wrong stage
  await assertFails(restSwap('dan', 'd1', 'Free Rider', { game: 'vuelta', rest: { id: 'rest1', afterStage: 9 } })); // race over
});

test('rest swaps take turns, three each, only for riders nobody holds', async () => {
  await assertSucceeds(restSwap('dan', 'd1', 'Free A'));
  await assertFails(restSwap('dan', 'd2', 'Free B'));        // Tanner's turn
  await assertFails(restSwap('tan', 't1', 'Free A'));        // Dan holds him now
  await assertFails(restSwap('tan', 't1', 'D2'));            // Dan's draft pick
  await assertSucceeds(restSwap('tan', 't1', 'D1'));         // dropped by Dan: free again
  await assertSucceeds(restSwap('dan', 'd2', 'Free B'));
  await assertSucceeds(restSwap('tan', 't2', 'Free C'));
  await assertSucceeds(restSwap('dan', 'd3', 'Free D'));
  await assertSucceeds(restSwap('tan', 't3', 'Free E'));
  await assertFails(restSwap('dan', 'd4', 'Free F'));        // three used
  const t = await current();
  if (t.counts.dan_rest1 !== 3 || t.counts.tan_rest1 !== 3) throw new Error('counts wrong');
});

test('"done" on a rest day ends your turns', async () => {
  await assertSucceeds(restDone('dan'));
  await assertSucceeds(restSwap('tan', 't1', 'Free A'));
  await assertSucceeds(restSwap('tan', 't2', 'Free B'));     // Dan is done, so Tanner carries on
  await assertFails(restSwap('dan', 'd1', 'Free C'));
});

// ----- Injury swaps -----

test('an injury swap needs the other player to approve it', async () => {
  await assertSucceeds(askInjury('dan', 'd5', 'Fresh Legs', { afterStage: 4 }));
  let t = await current();
  if (!t.injury || t.moves.length) throw new Error('the request should change nothing yet');
  await assertFails(approveInjury('dan'));                   // not your own
  await assertSucceeds(approveInjury('tan'));
  t = await current();
  if (t.injury !== null || t.moves[0].window !== 'injury' || t.moves[0].uid !== 'dan' || t.held['fresh legs'] !== 'dan' || t.lastAfter !== 4) {
    throw new Error('injury swap not recorded');
  }
});

test('one injury request at a time; either player can clear it', async () => {
  await assertSucceeds(askInjury('dan', 'd5', 'Fresh Legs'));
  await assertFails(askInjury('tan', 't5', 'Other Legs'));
  await assertSucceeds(write('tan', await current(), buildInjuryClear({ now: serverTimestamp() })));
  await assertSucceeds(askInjury('tan', 't5', 'Other Legs'));
  await assertSucceeds(write('tan', await current(), buildInjuryClear({ now: serverTimestamp() })));
});

test('injury swaps only while the race is on, as asked, and not before the latest swap', async () => {
  await assertFails(askInjury('dan', 'd5', 'Fresh Legs', { game: 'vuelta', afterStage: 12 }));
  await assertSucceeds(restSwap('dan', 'd1', 'Free A'));     // lastAfter 3
  await assertFails(askInjury('tan', 't5', 'Other Legs', { afterStage: 2 }));
  await assertSucceeds(askInjury('tan', 't5', 'Other Legs', { afterStage: 3 }));
  // The approval must make exactly the swap that was asked for.
  await assertFails(approveInjury('dan', { tamper: (w) => ({ ...w, moves: w.moves.map((m, i) => (i === w.moves.length - 1 ? { ...m, inName: 'Someone Else' } : m)) }) }));
  await assertSucceeds(approveInjury('dan'));
});

test('an injury approval fails if the rider brought in is taken by then', async () => {
  await assertSucceeds(askInjury('tan', 't5', 'Free A', { afterStage: 3 }));
  await assertSucceeds(restSwap('dan', 'd1', 'Free A'));     // Dan takes him on the rest day
  await assertFails(approveInjury('dan'));
});

test('an injury swap approved after rest-day swaps takes effect after the latest one', async () => {
  // Asked after stage 2 (before rest day 1's swaps), approved after them.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(transfersDoc(ctx.firestore()), {
      game: 'tour', moves: [], dropped: [], held: {}, counts: {}, first: {}, done: {}, lastAfter: 0,
      injury: { by: 'tan', outKey: 't5', outName: 'T5', outPick: 9, inKey: 'fresh legs', inName: 'Fresh Legs', afterStage: 2 },
      createdAt: new Date(), updatedAt: new Date(),
    });
  });
  await assertSucceeds(restSwap('dan', 'd1', 'Free A'));     // lastAfter 3
  // Exactly as asked (after stage 2) is refused: swaps never go back in time.
  await assertFails(approveInjury('dan', { tamper: (w) => ({ ...w, lastAfter: 2, moves: w.moves.map((m, i) => (i === w.moves.length - 1 ? { ...m, afterStage: 2 } : m)) }) }));
  await assertSucceeds(approveInjury('dan'));
  const t = await current();
  if (t.moves[1].afterStage !== 3 || t.lastAfter !== 3) throw new Error('should take effect after stage 3');
});
