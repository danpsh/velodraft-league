// Which games a league can take up right now: on the Challenge a friend page
// and in "Add a game" on the league page. No Firebase imports, so the tests
// check exactly what the pages show.
//
// - UCI Points League: always.
// - Annual League: locked (greyed out) until Jan 8, then until its drafts
//   close after the last race.
// - Grand Tours: locked (greyed out) until the Giro draft opens, then each one
//   until its own stage 1 starts.
import { GAMES } from './league-model.js';
import { gtCalendar, draftWindowState } from './gt-model.js';
import { annualDraftOpen, dateRange, ANNUAL_DRAFT } from './season-model.js';

const GT_IDS = ['giro', 'tour', 'vuelta'];
const day = (ms) => dateRange(new Date(ms).toISOString().slice(0, 10));

// When the Grand Tours unlock: the moment the Giro draft opens.
export function grandToursOpen() {
  return gtCalendar('giro').draftOpens;
}

// { state: 'open' | 'soon' | 'closed', note } for one game at `now`.
export function gameOffer(id, now = Date.now()) {
  if (id === 'uci') return { state: 'open', note: '' };
  if (id === 'annual') {
    const opens = Date.parse(`${ANNUAL_DRAFT.opens}T00:00:00Z`);
    if (now < opens) return { state: 'soon', note: `Opens ${day(opens)}` };
    return annualDraftOpen(now) ? { state: 'open', note: '' } : { state: 'closed', note: 'Draft closed for 2027' };
  }
  if (GT_IDS.includes(id)) {
    if (now < grandToursOpen()) return { state: 'soon', note: `Opens ${day(grandToursOpen())}` };
    if (draftWindowState(id, now) === 'closed') return { state: 'closed', note: 'Draft closed for 2027' };
    return { state: 'open', note: '' };
  }
  return { state: 'closed', note: '' };
}

// The games a league doesn't play yet, with whether each can be added now.
export function addableGames(league, now = Date.now()) {
  const on = (league && league.games) || {};
  return ['uci', 'annual', ...GT_IDS]
    .filter((id) => !on[id])
    .map((id) => ({ game: GAMES.find((g) => g.id === id), ...gameOffer(id, now) }))
    .filter((g) => g.game && g.state !== 'closed');
}

// The update that turns one game on (firestore.rules: games only go on).
export function buildAddGame(league, id) {
  const games = { annual: false, giro: false, tour: false, vuelta: false, uci: false, ...(league.games || {}) };
  games[id] = true;
  return { games };
}
