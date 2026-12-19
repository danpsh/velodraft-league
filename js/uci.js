// A league's UCI Points League dashboard (uci.html?league=ID): the score on
// 2027 UCI points, both rosters, and the gap week by week.
import { watchUser } from './firebase.js';
import { getLeague, getDraft } from './data.js';
import { loadUciRanking, loadUciLastSeason } from './feed.js';
import { describeLeague } from './league-model.js';
import { uciDashboard } from './uci-view.js';
import {
  el, render, loading, notice, friendlyError, mountShell, showUser, signInCard, leagueNav, setNav, mainTabs,
} from './ui.js';

const GAME = 'uci';
const app = document.getElementById('app');
// The mock league (mock-league.html): this dashboard for the mock draft just
// made in this tab, against VeloBot. That page swaps in the mock data layer.
const MOCK = document.body.dataset.mock === '1';
const leagueId = MOCK ? 'mock' : new URLSearchParams(location.search).get('league');
const draftHref = MOCK ? 'mock.html' : `draft.html?league=${encodeURIComponent(leagueId || '')}&game=uci`;
mountShell();

const heading = (league) => el('div', { class: 'page-head' },
  el('div', {},
    el('p', { class: 'eyebrow' }, `${league.season || 2027} season · UCI Points League`),
    el('h1', { class: 'title' }, league.name)));

async function open(user) {
  render(app, loading('Loading the dashboard'));
  try {
    const league = await getLeague(leagueId);
    if (!league) {
      render(app,
        notice('This league does not exist, or you are not one of its two players.'),
        el('a', { class: 'btn', href: 'index.html' }, 'Your leagues'));
      return;
    }
    if (!league.games || !league.games.uci) {
      render(app, notice('This league does not play the UCI Points League.'),
        el('a', { class: 'btn', href: `league.html?id=${encodeURIComponent(league.id)}` }, 'Back to the league'));
      return;
    }
    document.title = MOCK ? 'Mock league · VeloDraft League' : `${league.name} · UCI dashboard · VeloDraft League`;
    if (MOCK) setNav({ segments: [], matchup: null, note: '', tabs: mainTabs('mock') });
    else leagueNav(league, user.uid, 'dashboard', { game: GAME });
    const players = describeLeague(league, user.uid).players;
    const draft = league.memberIds.length === 2 ? await getDraft(league.id, GAME) : null;
    if (!draft || draft.status !== 'done') {
      render(app, heading(league),
        el('section', { class: 'card' },
          el('p', { class: 'card__label' }, MOCK ? 'Mock draft first' : 'Draft first'),
          el('p', { class: 'card__text' }, draft && draft.status === 'live'
            ? `The draft is under way: ${draft.picks.length} of ${draft.total} picks made. The dashboard opens when it is complete.`
            : MOCK ? 'Finish a mock draft against VeloBot and your league page shows up here.' : 'The dashboard opens once your draft is complete.'),
          el('a', { class: 'btn btn--primary', href: draftHref }, MOCK ? 'Start a mock draft' : 'Go to the draft room')));
      return;
    }
    let ranking = null;
    let problem = null;
    try {
      ranking = await loadUciRanking();
    } catch (error) {
      console.error(error);
      problem = notice('UCI points could not be loaded right now, so scores show as 0. Rosters are below.',
        { action: el('button', { class: 'btn btn--small', type: 'button', onclick: () => open(user) }, 'Retry') });
    }
    if (!MOCK && ranking && ranking.dates && ranking.dates.length) {
      leagueNav(league, user.uid, 'dashboard', { game: GAME, note: `UCI points as of ${ranking.dates[ranking.dates.length - 1]}` });
    }
    const lastSeason = ranking ? null : await loadUciLastSeason().catch(() => null);
    const intro = MOCK ? el('section', { class: 'card', style: 'margin-bottom: 22px' },
      el('p', { class: 'card__label' }, 'Your mock league'),
      el('p', { class: 'card__text' }, 'This is what your league page looks like once the draft is done. In a real league the score follows 2027 UCI points, updated every week, and you can chat with your friend.'),
      el('div', { class: 'form-actions' },
        el('a', { class: 'btn btn--primary', href: 'create.html' }, 'Challenge a friend'),
        el('a', { class: 'btn', href: 'mock.html' }, 'Mock again'))) : null;
    render(app, problem, intro, heading(league), uciDashboard({ players, picks: draft.picks, ranking, you: MOCK ? null : user.uid, lastSeason }));
  } catch (error) {
    render(app, notice(friendlyError(error) || 'Could not load the dashboard.',
      { action: el('button', { class: 'btn btn--small', type: 'button', onclick: () => open(user) }, 'Retry') }));
  }
}

watchUser((user) => {
  showUser(MOCK ? null : user);
  if (!leagueId) {
    render(app, notice('That link is missing its league.'), el('a', { class: 'btn', href: 'index.html' }, 'Home'));
  } else if (user) {
    open(user);
  } else {
    render(app, signInCard('Sign in to see this league.'));
  }
});
