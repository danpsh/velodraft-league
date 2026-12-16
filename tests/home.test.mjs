// The home page's status lines and season countdown.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { leagueGlance } from '../js/glance-model.js';
import { seasonMoment, bigDates, tierCounts, dateRange } from '../js/season-model.js';

const league = {
  id: 'L1',
  memberIds: ['dan', 'tan'],
  members: { dan: { name: 'Daniel', slot: 0 }, tan: { name: 'Tanner', slot: 1 } },
  games: { annual: true, giro: false, tour: false, vuelta: false },
  status: 'active',
};
const draftAt = (made, extra = {}) => ({
  status: 'live', firstUid: 'dan', flippedBy: 'tan', total: 60,
  picks: Array.from({ length: made }, (_, i) => ({ key: `r${i}`, name: `Rider ${i}`, uid: i === 0 || i % 2 === 1 && i > 2 ? 'dan' : 'tan' })),
  keys: [], ...extra,
});

const JAN10 = Date.UTC(2027, 0, 10);

test('a league card says whose move it is', () => {
  assert.equal(leagueGlance({ league: { ...league, memberIds: ['dan'] }, uid: 'dan', draft: null, now: JAN10 }), null);
  assert.equal(leagueGlance({ league: { ...league, games: { annual: false, giro: true } }, uid: 'dan', draft: null, now: JAN10 }), null);
  assert.deepEqual(leagueGlance({ league, uid: 'dan', draft: null, now: JAN10 }),
    { tone: 'mine', target: 'draft', text: 'Annual draft: choose who picks first' });
  const lobby = { status: 'lobby', firstUid: 'tan', flippedBy: 'tan', picks: [], keys: [], total: 60 };
  assert.equal(leagueGlance({ league, uid: 'dan', draft: lobby, now: JAN10 }).text, 'Annual draft: Tanner picks first. Your turn to start it');
  assert.equal(leagueGlance({ league, uid: 'tan', draft: lobby, now: JAN10 }).text, 'Annual draft: you pick first. Waiting for Daniel to start');
  // Pick 1 is Daniel's, picks 2 and 3 Tanner's.
  assert.deepEqual(leagueGlance({ league, uid: 'dan', draft: draftAt(0), now: JAN10 }),
    { tone: 'mine', target: 'draft', text: 'Annual draft: your pick (pick 1 of 60)' });
  assert.equal(leagueGlance({ league, uid: 'dan', draft: draftAt(1), now: JAN10 }).text, "Annual draft: Tanner's pick (pick 2 of 60)");
  assert.equal(leagueGlance({ league, uid: 'dan', draft: draftAt(1), now: JAN10 }).tone, 'wait');
  assert.equal(leagueGlance({ league, uid: 'tan', draft: draftAt(2, { undo: { by: 'dan' }, now: JAN10 }) }).text, 'Annual draft: Daniel asked to undo a pick');
});

test('after the draft: transfer window, then the score', () => {
  const done = { ...draftAt(60), status: 'done' };
  const inGiroWindow = Date.UTC(2027, 4, 5, 12);
  const w = leagueGlance({ league, uid: 'dan', draft: done, transfers: { counts: { dan_giro: 1 } }, now: inGiroWindow });
  assert.equal(w.target, 'transfers');
  assert.match(w.text, /^Transfer window open until May \d+: 2 of 3 swaps left$/);
  const before = Date.UTC(2026, 11, 1);
  assert.equal(leagueGlance({ league, uid: 'dan', draft: done, now: before, score: { firstRace: 'Tour Down Under, Jan 19' } }).text,
    'Rosters set. First points: Tour Down Under, Jan 19');
  const score = { races: 9, totals: { dan: 1214, tan: 1127 }, leader: 'dan', lead: 87 };
  assert.equal(leagueGlance({ league, uid: 'dan', draft: done, now: before, score }).text, 'You lead by 87 (1214–1127)');
  assert.equal(leagueGlance({ league, uid: 'tan', draft: done, now: before, score }).text, 'Daniel leads by 87 (1214–1127)');
  assert.equal(leagueGlance({ league, uid: 'tan', draft: done, now: before, score: { ...score, leader: null, totals: { dan: 50, tan: 50 } } }).text, 'Level at 50 points');
});

test('season countdown, big dates and tiers from the calendar', () => {
  const races = JSON.parse(readFileSync('data/annual-2027-races.json', 'utf8')).races;
  const before = seasonMoment(races, Date.UTC(2026, 11, 1, 18));
  assert.equal(before.phase, 'before');
  assert.equal(before.race.slug, 'tour-down-under');
  assert.equal(before.days, 49);
  const on = seasonMoment(races, Date.UTC(2027, 0, 20, 9));
  assert.equal(on.phase, 'on');
  assert.deepEqual(on.races.map((r) => r.slug), ['tour-down-under']);
  assert.equal(seasonMoment(races, Date.UTC(2027, 11, 1)).phase, 'after');
  assert.equal(bigDates(races).length, 10);
  assert.deepEqual(tierCounts(races), { 'Tier 1': 10, 'Tier 2': 20, 'Tier 3': 30 });
  assert.equal(dateRange('2027-05-08', '2027-05-30'), 'May\u00a08 – 30');
  assert.equal(dateRange('2027-08-24', '2027-09-05'), 'Aug\u00a024 – Sep\u00a05');
  assert.equal(dateRange('2027-03-20', '2027-03-20'), 'Mar\u00a020');
});

test('the next deadline: the draft, then the draft closing, then races and transfer windows', async () => {
  const { nextDeadline } = await import('../js/season-model.js');
  const races = [
    { race: 'Santos Tour Down Under', slug: 'tour-down-under', start: '2027-01-19', end: '2027-01-24', tier: 'Tier 3' },
    { race: 'Paris-Nice', slug: 'paris-nice', start: '2027-03-07', end: '2027-03-14', tier: 'Tier 2' },
    { race: 'Il Lombardia', slug: 'il-lombardia', start: '2027-10-09', end: '2027-10-09', tier: 'Tier 1' },
  ];
  const windows = [{ race: "Giro d'Italia", opens: Date.UTC(2027, 4, 4), closes: Date.UTC(2027, 4, 8) }];
  const dec7 = nextDeadline(races, windows, Date.UTC(2026, 11, 7, 15));
  assert.equal(dec7.title, 'Annual drafts open Jan 8');
  assert.deepEqual(dec7.tiles, [{ num: 32, label: 'days to draft' }, { num: 43, label: 'days to first race' }]);
  assert.deepEqual(dec7.rows.map((r) => r[0]), ['Draft window', 'First race', 'Giro transfers']);
  assert.equal(dec7.rows[2][1], 'May 4 – 8');
  assert.equal(nextDeadline(races, windows, Date.UTC(2027, 4, 5)).title, 'Giro transfers close May\u00a08');
  const jan16 = nextDeadline(races, windows, Date.UTC(2027, 0, 16, 9));
  assert.equal(jan16.title, 'Annual drafts close Jan 17');
  assert.deepEqual(jan16.tiles[0], { num: 1, label: 'day left to draft' });
  const jan20 = nextDeadline(races, windows, Date.UTC(2027, 0, 20, 9));
  assert.equal(jan20.title, 'Giro transfers open May 4');
  assert.deepEqual(jan20.tiles, [{ num: 1, label: 'race on now' }, { num: 3, label: 'races to go' }]);
  assert.equal(nextDeadline(races, windows, Date.UTC(2027, 2, 1)).tiles[0].label, 'days to Paris-Nice');
  assert.equal(nextDeadline(races, windows, Date.UTC(2027, 11, 1)).tiles.length, 0);
});

test('the next Grand Tour: countdown to the Giro, then each race in turn', async () => {
  const { nextGrandTour, GT_POINTS } = await import('../js/season-model.js');
  const races = [
    { race: 'Santos Tour Down Under', slug: 'tour-down-under', start: '2027-01-19', end: '2027-01-24', tier: 'Tier 3' },
    { race: "Giro d'Italia", slug: 'giro-d-italia', start: '2027-05-08', end: '2027-05-30', tier: 'Tier 1' },
    { race: 'Tour de France', slug: 'tour-de-france', start: '2027-07-02', end: '2027-07-25', tier: 'Tier 1' },
    { race: 'Vuelta a España', slug: 'vuelta-a-espana', start: '2027-09-04', end: '2027-09-26', tier: 'Tier 1' },
  ];
  const dec7 = nextGrandTour(races, Date.UTC(2026, 11, 7, 15));
  assert.equal(dec7.title, 'Giro d’Italia starts May 8');
  assert.deepEqual(dec7.tiles, [{ num: 152, label: 'days to the Giro' }, { num: 3, label: 'Grand Tours to go' }]);
  assert.deepEqual(dec7.rows.map((r) => r[0]), ['Giro draft', 'Tour de France', 'La Vuelta', 'Season-long league']);
  assert.equal(dec7.rows[0][1], 'May 5 – 8');
  const feb = nextGrandTour(races, Date.UTC(2027, 1, 1));
  assert.deepEqual(feb.rows.map((r) => r[0]), ['Giro draft', 'Tour de France', 'La Vuelta']);
  const may20 = nextGrandTour(races, Date.UTC(2027, 4, 20));
  assert.equal(may20.title, 'The Giro is on');
  assert.deepEqual(may20.tiles, [{ num: 10, label: 'days to go' }, { num: 43, label: 'days to the Tour' }]);
  assert.deepEqual(may20.rows.map((r) => r[0]), ["Giro d’Italia", 'Tour draft', 'Tour de France', 'La Vuelta']);
  assert.equal(nextGrandTour(races, Date.UTC(2027, 5, 1)).title, 'Tour de France starts Jul 2');
  assert.equal(nextGrandTour(races, Date.UTC(2027, 9, 1)).title, 'The 2027 Grand Tours are complete');
  assert.equal(GT_POINTS.stage.length, 12);
  assert.equal(GT_POINTS.stage[0] + GT_POINTS.gc[0] + GT_POINTS.jersey[0], 64);
});

test('after the Annual draft locks (Jan 18), an unfinished draft says nothing', () => {
  const league = { memberIds: ['dan', 'tan'], members: { dan: { name: 'Daniel' }, tan: { name: 'Tanner' } }, games: { annual: true } };
  assert.equal(leagueGlance({ league, uid: 'dan', draft: null, now: Date.UTC(2027, 0, 18) }), null);
  assert.equal(leagueGlance({ league, uid: 'dan', draft: null, now: Date.UTC(2027, 0, 17, 23) }).text, 'Annual draft: choose who picks first');
});
