// Tests for the plain data helpers. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GAMES, LIMITS, SEASON, cleanName, newInviteCode, normalizeGames, hasAnyGame,
  validateLeagueInput, buildLeague, buildInvite, buildJoin, describeLeague, inviteUrl,
} from '../js/league-model.js';

const ALL = { annual: true, giro: true, tour: true, vuelta: true };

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

test('normalizeGames accepts a list or a map and always returns all four keys', () => {
  assert.deepEqual(normalizeGames(['annual', 'tour']), { annual: true, giro: false, tour: true, vuelta: false });
  assert.deepEqual(normalizeGames({ giro: true, tour: false, bogus: true }), { annual: false, giro: true, tour: false, vuelta: false });
  assert.equal(hasAnyGame(normalizeGames([])), false);
  assert.equal(GAMES.length, 4);
});

test('validateLeagueInput reports the first problem', () => {
  assert.match(validateLeagueInput({ leagueName: ' ', managerName: 'Dan', games: ALL }), /league a name/);
  assert.match(validateLeagueInput({ leagueName: 'A', managerName: '', games: ALL }), /play under/);
  assert.match(validateLeagueInput({ leagueName: 'A', managerName: 'Dan', games: {} }), /at least one/);
  assert.equal(validateLeagueInput({ leagueName: 'A', managerName: 'Dan', games: { giro: true } }), null);
});

test('buildLeague makes a pending league owned by its creator', () => {
  const league = buildLeague({ uid: 'u1', leagueName: ' Dan  vs Tan ', managerName: ' Dan ', games: ALL, inviteCode: 'c'.repeat(24), now: 'NOW' });
  assert.deepEqual(league, {
    name: 'Dan vs Tan', ownerId: 'u1', memberIds: ['u1'],
    members: { u1: { name: 'Dan', slot: 0 } }, games: ALL, season: SEASON,
    status: 'pending', inviteCode: 'c'.repeat(24), createdAt: 'NOW',
  });
});

test('buildInvite carries only the preview, never the member list', () => {
  const invite = buildInvite({ uid: 'u1', leagueId: 'L1', leagueName: 'Dan vs Tan', managerName: 'Dan', games: ALL, now: 'NOW' });
  assert.deepEqual(Object.keys(invite).sort(), ['createdAt', 'createdBy', 'games', 'leagueId', 'leagueName', 'ownerName', 'season']);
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
  assert.deepEqual(view.games.map((g) => g.id), ['annual', 'tour']);
});

test('inviteUrl points at join.html next to whatever page you are on', () => {
  assert.equal(
    inviteUrl('abc', 'https://danpsh.github.io/velodraft-league/league.html?id=1&created=1'),
    'https://danpsh.github.io/velodraft-league/join.html?code=abc');
  assert.equal(
    inviteUrl('abc', 'https://danpsh.github.io/velodraft-league/'),
    'https://danpsh.github.io/velodraft-league/join.html?code=abc');
});
