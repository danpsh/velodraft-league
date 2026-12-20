// Tests for the plain data helpers. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GAMES, OPEN_GAMES, LIMITS, SEASON, cleanName, newInviteCode, normalizeGames, hasAnyGame,
  validateLeagueInput, buildLeague, buildInvite, buildJoin, describeLeague, inviteUrl,
  normalizeExcluded, excludedRiders, excludedSummary, EXCLUDABLE_RIDERS,
} from '../js/league-model.js';

const ALL = { uci: false, annual: true, giro: true, tour: true, vuelta: true };

test('cleanName trims, collapses spaces and caps length', () => {
  assert.equal(cleanName('  Daniel   vs\tTanner \n', 60), 'Daniel vs Tanner');
  assert.equal(cleanName('x'.repeat(100), LIMITS.managerName).length, LIMITS.managerName);
  assert.equal(cleanName(null, 10), '');
});

test('invite codes are 24 unambiguous characters and do not repeat', () => {
  const seen = new Set();
  for (let i = 0; i < 500; i += 1) {
    const code = newInviteCode();
    assert.match(code, /^[A-HJ-NP-Za-km-z2-9]{24}$/);
    seen.add(code);
  }
  assert.equal(seen.size, 500);
});

test('normalizeGames accepts a list or a map and always returns all five keys', () => {
  assert.deepEqual(normalizeGames(['annual', 'tour']), { uci: false, annual: true, giro: false, tour: true, vuelta: false });
  assert.deepEqual(normalizeGames({ giro: true, tour: false, bogus: true }), { uci: false, annual: false, giro: true, tour: false, vuelta: false });
  assert.deepEqual(normalizeGames(['uci']), { uci: true, annual: false, giro: false, tour: false, vuelta: false });
  assert.equal(hasAnyGame(normalizeGames([])), false);
  assert.equal(GAMES.length, 5);
  // New leagues are offered all three games, the UCI Points League first.
  assert.deepEqual(OPEN_GAMES.map((g) => g.id), ['uci', 'annual', 'giro', 'tour', 'vuelta']);
});

test('validateLeagueInput reports the first problem', () => {
  assert.match(validateLeagueInput({ leagueName: ' ', managerName: 'Dan', games: ALL }), /league a name/);
  assert.match(validateLeagueInput({ leagueName: 'A', managerName: '', games: ALL }), /play under/);
  assert.match(validateLeagueInput({ leagueName: 'A', managerName: 'Dan', games: {} }), /at least one/);
  assert.equal(validateLeagueInput({ leagueName: 'A', managerName: 'Dan', games: { giro: true } }), null);
});

test('buildLeague makes a pending league owned by its creator', () => {
  const league = buildLeague({ uid: 'u1', leagueName: ' Dan  vs Tan ', managerName: ' Dan ', games: ALL, excluded: ['tadej pogacar'], inviteCode: 'c'.repeat(24), now: 'NOW' });
  assert.deepEqual(league, {
    name: 'Dan vs Tan', ownerId: 'u1', memberIds: ['u1'],
    members: { u1: { name: 'Dan', slot: 0 } }, games: ALL, excluded: ['tadej pogacar'], season: SEASON,
    status: 'pending', inviteCode: 'c'.repeat(24), createdAt: 'NOW',
  });
});

test('buildInvite carries only the preview, never the member list', () => {
  const invite = buildInvite({ uid: 'u1', leagueId: 'L1', leagueName: 'Dan vs Tan', managerName: 'Dan', games: ALL, now: 'NOW' });
  assert.deepEqual(Object.keys(invite).sort(), ['createdAt', 'createdBy', 'excluded', 'games', 'leagueId', 'leagueName', 'ownerName', 'season']);
  assert.deepEqual(invite.excluded, []);
});

test('buildJoin adds only the joiner', () => {
  const join = buildJoin({ uid: 'u2', managerName: 'Tan', inviteCode: 'code', now: 'NOW', arrayUnion: (x) => ['union', x] });
  assert.deepEqual(join, {
    memberIds: ['union', 'u2'], 'members.u2': { name: 'Tan', slot: 1 },
    status: 'active', joinedWith: 'code', joinedAt: 'NOW',
  });
});

test('describeLeague orders players by slot and knows who is who', () => {
  const league = {
    ownerId: 'u1', memberIds: ['u2', 'u1'], status: 'active',
    members: { u1: { name: 'Dan', slot: 0 }, u2: { name: 'Tan', slot: 1 } },
    games: { annual: true, giro: false, tour: true, vuelta: false },
  };
  const view = describeLeague(league, 'u2');
  assert.deepEqual(view.players.map((p) => p.name), ['Dan', 'Tan']);
  assert.equal(view.me.name, 'Tan');
  assert.equal(view.opponent.name, 'Dan');
  assert.equal(view.isOwner, false);
  assert.equal(view.isPending, false);
  assert.deepEqual(view.games.map((g) => g.id), ['tour', 'annual']);
});

test('inviteUrl points at join.html next to whatever page you are on', () => {
  assert.equal(
    inviteUrl('abc', 'https://danpsh.github.io/velodraft-league/league.html?id=1&created=1'),
    'https://danpsh.github.io/velodraft-league/join.html?code=abc');
  assert.equal(
    inviteUrl('abc', 'https://danpsh.github.io/velodraft-league/'),
    'https://danpsh.github.io/velodraft-league/join.html?code=abc');
});

test('excluded riders: only known riders can be left out, and older leagues have none', () => {
  assert.deepEqual(EXCLUDABLE_RIDERS.map((r) => r.key), ['tadej pogacar']);
  assert.deepEqual(normalizeExcluded(['tadej pogacar', 'someone else', 'tadej pogacar']), ['tadej pogacar']);
  assert.deepEqual(normalizeExcluded(undefined), []);
  assert.deepEqual(buildLeague({ uid: 'u', leagueName: 'L', managerName: 'M', games: ALL, inviteCode: 'c', now: 0 }).excluded, []);
  assert.deepEqual(excludedRiders({ excluded: ['tadej pogacar'] }).map((r) => r.name), ['Tadej Pogačar']);
  assert.deepEqual(excludedRiders({}), []);
  assert.equal(excludedSummary({ excluded: ['tadej pogacar'] }), "Tadej Pogačar is left out of this league's drafts.");
  assert.equal(excludedSummary({ excluded: [] }), '');
});

test('draft board: rounds by player, pick numbers in draft order, the pick on the clock', async () => {
  const { boardRounds, describeDraft } = await import('../js/draft-model.js');
  const league = { memberIds: ['a', 'b'] };
  const picks = [{ uid: 'a', name: 'A1' }, { uid: 'b', name: 'B1' }, { uid: 'b', name: 'B2' }];
  const v = describeDraft({ status: 'live', firstUid: 'a', total: 6, picks, keys: [] }, league, 'a');
  const rounds = boardRounds(v, league.memberIds);
  assert.deepEqual(rounds.map((r) => r.cells.map((c) => [c.uid, c.overall, c.pick ? c.pick.name : null, c.onClock])), [
    [['a', 1, 'A1', false], ['b', 2, 'B1', false]],
    [['a', 4, null, true], ['b', 3, 'B2', false]],
    [['a', 6, null, false], ['b', 5, null, false]],
  ]);
});

test('queue: move a rider up one place', async () => {
  const { moveUp } = await import('../js/draft-model.js');
  assert.deepEqual(moveUp(['x', 'y', 'z'], 'z'), ['x', 'z', 'y']);
  assert.deepEqual(moveUp(['x', 'y'], 'x'), ['x', 'y']);
  assert.deepEqual(moveUp(['x'], 'q'), ['x']);
});

test('an invite code can be pasted alone or as the whole link', async () => {
  const { inviteCodeFrom, newInviteCode } = await import('../js/league-model.js');
  const code = newInviteCode();
  assert.equal(inviteCodeFrom(code), code);
  assert.equal(inviteCodeFrom(`  ${code}\n`), code);
  assert.equal(inviteCodeFrom(`https://danpsh.github.io/velodraft-league/join.html?code=${code}`), code);
  assert.equal(inviteCodeFrom(`Join me: https://x.io/join.html?code=${code} see you`), code);
  assert.equal(inviteCodeFrom('hello'), '');
  assert.equal(inviteCodeFrom(''), '');
});

test('a league named for its players: "Daniel vs …", then "Daniel vs Tanner"', async () => {
  const { autoLeagueName, leagueTitle } = await import('../js/league-model.js');
  const name = autoLeagueName(' Daniel ');
  assert.equal(name, 'Daniel vs …');
  const one = { name, members: { a: { name: 'Daniel', slot: 0 } } };
  assert.equal(leagueTitle(one), 'Daniel vs …');
  const two = { name, members: { b: { name: 'Tanner', slot: 1 }, a: { name: 'Daniel', slot: 0 } } };
  assert.equal(leagueTitle(two), 'Daniel vs Tanner');
  assert.equal(leagueTitle({ name: 'Office Cup', members: two.members }), 'Office Cup');
});

test('who is left out of a draft: the league\'s choice plus the draft room\'s', async () => {
  const { leftOutKeys, draftList, buildDraftList } = await import('../js/draft-model.js');
  assert.deepEqual([...leftOutKeys({ excluded: ['tadej pogacar'] }, null)], ['tadej pogacar']);
  assert.deepEqual([...leftOutKeys({}, { excluded: ['tadej pogacar'] })], ['tadej pogacar']);
  assert.equal(leftOutKeys({}, {}).size, 0);
  assert.deepEqual(draftList(['remco evenepoel', 'tadej pogacar']), ['tadej pogacar']);
  assert.deepEqual(buildDraftList({ uid: 'u', now: 1, excluded: ['x'] }), { excluded: [], flippedBy: 'u', updatedAt: 1 });
});

test('the Annual League is greyed out until Jan 8 and the Grand Tours until the Giro draft opens; games can only be added', async () => {
  const { gameOffer, addableGames, buildAddGame } = await import('../js/game-offer.js');
  const dec = Date.UTC(2026, 11, 20);
  assert.equal(gameOffer('uci', dec).state, 'open');
  assert.deepEqual(gameOffer('annual', dec), { state: 'soon', note: 'Opens Jan\u00a08' });
  assert.equal(gameOffer('annual', Date.UTC(2027, 0, 8)).state, 'open');
  assert.deepEqual(gameOffer('giro', dec), { state: 'soon', note: 'Opens May\u00a05' });
  assert.equal(gameOffer('vuelta', Date.UTC(2027, 4, 6)).state, 'open');
  assert.equal(gameOffer('giro', Date.UTC(2027, 4, 9)).state, 'closed');
  assert.equal(gameOffer('annual', Date.UTC(2027, 9, 20)).state, 'closed');
  const league = { games: { uci: true, annual: false, giro: false, tour: false, vuelta: false } };
  assert.deepEqual(addableGames(league, dec).map((g) => `${g.game.id}:${g.state}`), ['annual:soon', 'giro:soon', 'tour:soon', 'vuelta:soon']);
  assert.deepEqual(buildAddGame({ games: { annual: false, giro: false, tour: false, vuelta: false } }, 'uci').games.uci, true);
});
