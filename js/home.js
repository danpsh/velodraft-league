// Home page: the head-to-head pitch for visitors, "Your leagues" for
// signed-in players. The look follows the 2027 kickoff deck and design A:
// big type on ink, the gradient stripe, the three tiers and the big dates.
import { watchUser } from './firebase.js';
import { listMyLeagues, getDraft, getTransfers } from './data.js';
import { loadAnnualFeed, loadRaceCalendar } from './feed.js';
import { describeLeague, inviteUrl, SEASON } from './league-model.js';
import { leagueGlance } from './glance-model.js';
import { entriesWithTransfers } from './transfer-model.js';
import { computeAnnual } from './annual-engine.js';
import {
  seasonMoment, bigDates, tierCounts, shortName, dateRange, TIER_POINTS,
  GT_POINTS, GT_PICKS, GT_SWAPS_PER_REST_DAY, nextGrandTour,
} from './season-model.js';
import { GT_IMAGERY, HOME_PHOTO_CREDITS } from './gt-imagery.js';
import { deadlineCard, howSteps } from './pitch.js';
import {
  el, render, loading, notice, friendlyError, mountShell, showUser, signInButton,
  matchup, gameChips, statusBadge, copyText, setNav, setHeaderAction,
} from './ui.js';

const app = document.getElementById('app');
mountShell();

const stripe = () => el('div', { class: 'stripe', 'aria-hidden': 'true' });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Loads something once for the whole page; a failure gives null.
function once(load) {
  let promise = null;
  return () => {
    if (!promise) promise = load().catch((error) => { console.error(error); return null; });
    return promise;
  };
}
const calendarOnce = once(loadRaceCalendar);
const feedOnce = once(loadAnnualFeed);

// "Giro d’Italia starts May 8", for the tab row.
function gtNote(races) {
  return nextGrandTour(races).title;
}

// ----- Signed out: the pitch -----

// Grand Tour scoring in one small table, styled like the tier table.
function gtScoringTable() {
  const row = (name, who, when, pts) => el('tr', {},
    el('th', { scope: 'row', class: 'tier-table__tier' }, name),
    el('td', { class: 'tier-table__count' }, who),
    el('td', { class: 'tier-table__about' }, when),
    el('td', { class: 'tier-table__num tier-table__win' }, String(pts[0])),
    el('td', { class: 'tier-table__num tier-table__last' }, String(pts[pts.length - 1])));
  return el('table', { class: 'tier-table' },
    el('caption', { class: 'visually-hidden' }, 'Grand Tour points: first place and last scoring place'),
    el('thead', {}, el('tr', {},
      el('th', { scope: 'col' }, 'Result'), el('th', { scope: 'col' }, 'Who scores'), el('th', { scope: 'col' }, 'Counts'),
      el('th', { scope: 'col', class: 'tier-table__num' }, '1st'), el('th', { scope: 'col', class: 'tier-table__num' }, 'Last'))),
    el('tbody', {},
      row('Stage', `Top ${GT_POINTS.stage.length}`, 'Every stage, added up', GT_POINTS.stage),
      row('GC', `Top ${GT_POINTS.gc.length}`, 'Latest standings', GT_POINTS.gc),
      row('Jerseys', `Top ${GT_POINTS.jersey.length} in each`, 'Points, mountains, youth', GT_POINTS.jersey)));
}

// The season guide: Grand Tours, scoring, the season-long league, the big
// dates and how it works.
// The cover shows it all, one section after another; signed in, each section
// is one of the homepage's tabs.
function seasonGuide() {
  const tiers = el('div', { class: 'tiers' });
  const grandTours = el('div', { class: 'gt-cards' });
  const dates = el('ol', { class: 'big-dates' });
  const tierAbout = {
    'Tier 1': 'Grand Tours, Monuments, Worlds',
    'Tier 2': 'Paris-Nice, Strade Bianche, Amstel, Québec',
    'Tier 3': 'Tour Down Under, UAE Tour, Poland, Milano-Torino',
  };
  const fillTiers = (counts) => render(tiers, el('table', { class: 'tier-table' },
    el('caption', { class: 'visually-hidden' }, 'Points for a win in each tier'),
    el('thead', {}, el('tr', {},
      el('th', { scope: 'col' }, 'Tier'), el('th', { scope: 'col' }, 'Races'), el('th', { scope: 'col' }, 'For example'),
      el('th', { scope: 'col', class: 'tier-table__num' }, 'Win'), el('th', { scope: 'col', class: 'tier-table__num' }, '10th'))),
    el('tbody', {}, Object.keys(TIER_POINTS).map((tier) => el('tr', {},
      el('th', { scope: 'row', class: 'tier-table__tier' }, tier),
      el('td', { class: 'tier-table__count' }, counts ? `${counts[tier]} races` : ''),
      el('td', { class: 'tier-table__about' }, tierAbout[tier]),
      el('td', { class: 'tier-table__num tier-table__win' }, String(TIER_POINTS[tier])),
      el('td', { class: 'tier-table__num tier-table__last' }, String(TIER_POINTS[tier] / 10)))))));
  fillTiers(null);

  const routes = {
    'giro-d-italia': { name: 'Giro d’Italia', route: 'Trieste to Rome', tone: 'pink' },
    'tour-de-france': { name: 'Tour de France', route: 'Edinburgh to Paris', tone: 'yellow' },
    'vuelta-a-espana': { name: 'La Vuelta', route: 'Santiago de Compostela to Madrid', tone: 'red' },
  };

  const steps = howSteps();
  const gtScoring = gtScoringTable();

  // The guide's parts: heading, intro and content of each section. The
  // signed-in homepage shows one part per tab; the cover builds its sections
  // from them. Use one or the other: a part's content can only be in one place.
  const parts = {
    'grand-tours': {
      eyebrow: `${SEASON} Grand Tours`, title: 'Three races. Three drafts.', body: grandTours,
      text: `Same friend, a fresh draft for each race. Once a start list is out, you each draft ${GT_PICKS} riders. Stage results, the GC and the jerseys all score.`,
    },
    scoring: {
      eyebrow: 'Grand Tour scoring', title: 'Every stage counts', body: gtScoring,
      text: `Stage points add up over 21 days; the GC and jerseys count where your riders stand. ${GT_SWAPS_PER_REST_DAY} swaps on each rest day, no penalty.`,
    },
    season: {
      eyebrow: 'Also: the season-long league', title: 'Three tiers. Top 10 scores.', body: tiers,
      text: 'Draft 30 riders in January and score in 60 races, Tour Down Under to Lombardia. Optional: tick it when you start a league.',
    },
    dates: { eyebrow: `${SEASON} · Circle these dates`, title: 'The big ten', body: dates },
    how: {
      eyebrow: 'How it works', title: 'Challenge, draft, score', body: steps,
      link: { label: 'See an example league', href: 'annual.html?example' },
    },
  };

  // The cover: how it works, the Grand Tours, their scoring, then the
  // season-long league and its first races.
  const firstRaces = el('ol', { class: 'race-strip' });
  // Each homepage section is a full-width band in its own colour.
  const band = (id, tone, ...children) => el('section', { id, class: `home-band home-band--${tone}` }, children);
  const coverSections = () => [
    band('how', 'ink', el('div', { class: 'home-wrap' },
      el('h2', { class: 'visually-hidden' }, 'How it works'), steps)),
    band('grand-tours', 'stone', el('div', { class: 'home-wrap' },
      el('div', { class: 'home-head' },
        el('h2', { class: 'home-h2' }, parts['grand-tours'].title),
        el('span', { class: 'home-head__aside' }, `${GT_PICKS} riders each, every race`)),
      el('p', { class: 'home-text' }, parts['grand-tours'].text),
      grandTours)),
    band('format', 'card', el('div', { class: 'home-wrap home-split' },
      el('div', { class: 'home-card' },
        el('div', { class: 'home-card__head' },
          el('h2', { class: 'home-card__label' }, 'Grand Tour scoring'),
          el('span', { class: 'home-card__aside' }, 'Same for all three')),
        gtScoring,
        el('p', { class: 'home-card__note' }, `Stage points add up; the GC and jerseys count where your riders stand now. ${GT_SWAPS_PER_REST_DAY} swaps on each rest day, and a rider you swap in scores from the day he joins.`)),
      el('div', { class: 'home-card' },
        el('h2', { class: 'home-card__label' }, 'Fair by design'),
        el('ul', { class: 'fair-list' },
          el('li', {}, 'Both players draft from the same start list'),
          el('li', {}, 'Coin flip for first pick, then a snake draft'),
          el('li', {}, 'Undo a pick only if your friend agrees'),
          el('li', {}, `${GT_SWAPS_PER_REST_DAY} swaps on each rest day`),
          el('li', {}, 'Only the two of you can see your league'))))),
    band('season', 'sage', el('div', { class: 'home-wrap' },
      el('div', { class: 'home-head' },
        el('h2', { class: 'home-h2' }, 'Also: a season-long league'),
        el('a', { class: 'home-head__aside', href: 'annual.html?example#calendar' }, 'All 60 dates →')),
      el('p', { class: 'home-text' }, parts.season.text),
      el('div', { class: 'home-card home-card--flat' }, tiers),
      el('h3', { class: 'home-h3' }, 'First races'),
      el('div', { class: 'race-road', 'aria-hidden': 'true' }),
      firstRaces,
      el('p', { class: 'photo-credit' }, 'Photos on Unsplash: ',
        HOME_PHOTO_CREDITS
          .flatMap((c, i) => [i ? ', ' : '', el('a', { href: c.url, target: '_blank', rel: 'noopener' }, `${c.what} by ${c.by}`)]),
        '.'))),
  ];

  function fill(races) {
    fillTiers(tierCounts(races));
    render(grandTours, Object.entries(routes).map(([slug, gt]) => {
      const race = races.find((r) => r.slug === slug);
      const art = GT_IMAGERY[slug];
      return el('div', { class: `gt-card gt-card--${gt.tone}` },
        art ? el('div', { class: 'gt-card__map' },
          el('img', { src: art.map, alt: art.mapAlt, loading: 'lazy', decoding: 'async', width: 360, height: 300 }),
          el('img', { class: 'gt-card__jersey', src: art.jersey, alt: art.jerseyName, title: art.jerseyName, width: 72, height: 72 })) : null,
        el('div', { class: 'gt-card__body' },
          el('span', { class: 'gt-card__when' }, race ? dateRange(race.start, race.end) : ''),
          el('span', { class: 'gt-card__name' }, gt.name),
          el('span', { class: 'gt-card__route' }, gt.route),
          art ? el('ul', { class: 'gt-card__facts' }, art.facts.map((f) => el('li', {}, f))) : null));
    }));
    const ordered = [...races].sort((x, y) => x.start.localeCompare(y.start));
    render(firstRaces, ordered.slice(0, 6).map((r) => el('li', { class: 'race-strip__race' },
      el('span', { class: 'race-strip__when' }, dateRange(r.start, r.end)),
      el('span', { class: 'race-strip__name' }, shortName(r)),
      el('span', { class: 'race-strip__tier' }, r.tier))));
    render(dates, bigDates(races).map((d) => el('li', {},
      el('span', { class: 'big-dates__when' }, d.when),
      el('span', { class: 'big-dates__name' }, d.name))));
  }
  return { parts, coverSections, fill };
}

// The cover's header tabs: each scrolls to its section.
function guideTabs(first) {
  return [
    { label: first, href: '#top', active: true },
    { label: 'How it works', href: '#how' },
    { label: 'Grand Tours', href: '#grand-tours' },
    { label: 'Scoring', href: '#format' },
    { label: 'Season-long', href: '#season' },
    { label: 'Example league', href: 'annual.html?example' },
  ];
}

function welcome() {
  const problems = el('div', { class: 'home-wrap' });
  const onError = (message) => render(problems, notice(message));
  const guide = seasonGuide();
  const deadline = deadlineCard({ label: 'Next Grand Tour' });

  calendarOnce().then((calendar) => {
    if (!calendar) {
      deadline.fallback();
      return;
    }
    const races = calendar.races;
    deadline.paint(races);
    guide.fill(races);
    setNav({ note: gtNote(races) });
  });

  app.classList.add('page--bleed');
  setNav({
    segments: [],
    tabs: guideTabs('Overview'),
    matchup: { players: [{ name: 'You', slot: 0 }, { name: 'Your friend', slot: 1 }] },
  });
  setHeaderAction(signInButton({ label: 'Sign in', kind: 'btn--primary btn--small', onError }));

  return [
    problems,
    el('section', { id: 'top', class: 'home-band home-band--paper home-band--hero' },
    el('div', { class: 'home-wrap home-hero' },
      el('div', { class: 'home-hero__pitch' },
        el('p', { class: 'home-eyebrow' }, `${SEASON} Grand Tours · head-to-head fantasy cycling`),
        el('h1', { class: 'home-title' },
          el('span', {}, 'Draft riders.'), ' ', el('span', {}, 'Earn the bragging rights.'), ' ',
          el('span', { class: 'home-title__mark' }, 'Every stage counts.')),
        el('p', { class: 'home-lede' }, 'Pick a friend and draft a team for each Grand Tour: the Giro, the Tour and the Vuelta. 21 stages each, head to head.'),
        el('div', { class: 'home-actions' },
          signInButton({ label: 'Challenge a friend', kind: 'btn--primary btn--big', onError, next: 'create.html' }),
          el('a', { class: 'btn btn--big', href: 'join.html' }, 'Join with a code')),
        el('p', { class: 'home-note' }, 'Sign in with Google. ', el('a', { href: 'annual.html?example' }, 'Or look around an example league first.'))),
      deadline.card),
    el('div', { class: 'hero-photo', 'aria-hidden': 'true' },
      el('img', {
        src: 'assets/photos/dolomites-2000.jpg',
        srcset: 'assets/photos/dolomites-1000.jpg 1000w, assets/photos/dolomites-2000.jpg 2000w',
        sizes: '100vw', alt: '', loading: 'eager', decoding: 'async',
      }))),
    ...guide.coverSections(),
  ];
}

// ----- Signed in: your leagues -----

function leagueCard(league, uid) {
  const view = describeLeague(league, uid);
  const href = `league.html?id=${encodeURIComponent(league.id)}`;
  const actions = el('div', { class: 'league-card__actions' });
  if (view.isPending && view.isOwner) {
    const copy = el('button', { class: 'btn btn--small', type: 'button' }, 'Copy invite link');
    copy.addEventListener('click', () => copyText(inviteUrl(league.inviteCode, location.href), copy));
    actions.append(copy);
  }
  actions.append(el('a', { class: 'btn btn--small btn--dark', href }, 'Open'));
  const glance = el('div', { class: 'league-card__glance' });
  const card = el('article', { class: 'league-card' },
    el('div', {},
      el('a', { class: 'league-card__name', href }, league.name),
      el('div', { class: 'league-card__meta' },
        statusBadge(view.isPending),
        matchup(view.players),
        gameChips(view.games)),
      glance),
    actions);
  return { card, glance };
}

const TARGETS = {
  draft: (id) => `draft.html?league=${encodeURIComponent(id)}`,
  transfers: (id) => `transfers.html?league=${encodeURIComponent(id)}`,
  dashboard: (id) => `annual.html?league=${encodeURIComponent(id)}`,
};

// Fills in a league card's one-line status. Anything that cannot be read just
// leaves the line empty: the card still works without it.
async function fillGlance(league, uid, slot, onGlance = () => {}) {
  if (league.memberIds.length < 2 || !league.games || !league.games.annual) return;
  try {
    const draft = await getDraft(league.id, 'annual');
    let transfers = null;
    let score = null;
    if (draft && draft.status === 'done') {
      transfers = await getTransfers(league.id, 'annual').catch(() => null);
      const [feed, calendar] = await Promise.all([feedOnce(), calendarOnce()]);
      if (feed) {
        score = computeAnnual({
          owners: league.memberIds,
          entries: entriesWithTransfers(draft, transfers),
          schedule: feed.schedule,
          results: feed.results,
          defaultYear: feed.year,
        });
      }
      const moment = calendar ? seasonMoment(calendar.races) : null;
      if (moment && moment.phase === 'before') {
        score = { ...(score || {}), firstRace: `${shortName(moment.race)}, ${dateRange(moment.race.start)}` };
      }
    }
    const glance = leagueGlance({ league, uid, draft, transfers, score });
    if (!glance) return;
    onGlance(league, glance);
    render(slot, el('a', { class: `glance glance--${glance.tone}`, href: TARGETS[glance.target](league.id) },
      glance.tone === 'mine' ? el('span', { class: 'glance__dot', 'aria-hidden': 'true' }) : null,
      glance.text));
  } catch (error) {
    console.error(error);
  }
}

// Signed in, the header tabs switch views instead of scrolling: your leagues,
// or one section of the season guide at a time. The address keeps the view
// (#scoring, #dates…), so back and forward work and a link can open a tab.
const HOME_VIEWS = [
  { id: 'leagues', label: 'Your leagues' },
  { id: 'grand-tours', label: 'Grand Tours' },
  { id: 'scoring', label: 'Scoring' },
  { id: 'season', label: 'Season-long' },
  { id: 'dates', label: 'Big dates' },
  { id: 'how', label: 'How it works' },
];
let homeViewListener = null;

function homeTabs(current) {
  return [
    ...HOME_VIEWS.map((v) => ({ label: v.label, href: `#${v.id}`, active: v.id === current })),
    { label: 'Challenge a friend', href: 'create.html' },
  ];
}

async function showLeagues(user) {
  document.body.classList.remove('home-dark');
  app.classList.add('page--bleed');
  setNav({ segments: [], matchup: null, tabs: homeTabs('leagues') });
  setHeaderAction(null);
  const guide = seasonGuide();

  const countdown = el('div', { class: 'rival-band__count' });
  const band = el('section', { class: 'rival-band' },
    el('div', { class: 'rival-band__row' },
      el('div', {},
        el('p', { class: 'hype-eyebrow' }, `${SEASON} season`),
        el('h1', { class: 'rival-band__title' }, 'Your leagues')),
      countdown),
    stripe());
  const list = el('div', { class: 'league-list' }, loading('Loading your leagues'));
  // "Your move": every league where something is waiting on you, in one place.
  const moveList = el('ul', { class: 'your-move__list' });
  const yourMove = el('section', { class: 'your-move', hidden: true, 'aria-labelledby': 'your-move-title' },
    el('h2', { class: 'your-move__title', id: 'your-move-title' }, 'Your move'), moveList);
  const addMove = (league, glance) => {
    if (glance.tone !== 'mine') return;
    moveList.append(el('li', {},
      el('a', { class: 'your-move__item', href: TARGETS[glance.target](league.id) },
        el('span', { class: 'your-move__league' }, league.name),
        el('span', { class: 'your-move__text' }, glance.text),
        el('span', { class: 'your-move__go', 'aria-hidden': 'true' }, '→'))));
    yourMove.hidden = false;
  };
  const actions = el('div', { class: 'rival-actions' }, el('a', { class: 'btn btn--primary', href: 'create.html' }, 'Challenge a friend'));
  // Every tab has the same shape: a dark band with its title, then content on
  // the paper background, like the rest of the app.
  const pane = (id) => {
    const part = guide.parts[id];
    return el('div', { class: 'hype-wrap home-top home-pane', id: `pane-${id}` },
      el('section', { class: 'rival-band' },
        el('div', {},
          el('p', { class: 'hype-eyebrow' }, part.eyebrow),
          el('h1', { class: 'rival-band__title' }, part.title)),
        part.text ? el('p', { class: 'rival-band__intro' }, part.text) : null,
        stripe()),
      el('div', { class: `home-pane__body home-pane__body--${id}` }, part.body),
      part.link ? el('p', { class: 'home-pane__link' }, el('a', { class: 'btn', href: part.link.href }, part.link.label)) : null);
  };
  const views = {
    leagues: el('div', { class: 'hype-wrap home-top', id: 'pane-leagues' }, band, yourMove, list, actions),
    'grand-tours': pane('grand-tours'),
    scoring: pane('scoring'),
    season: pane('season'),
    dates: pane('dates'),
    how: pane('how'),
  };
  render(app, Object.values(views));
  const showView = () => {
    const wanted = location.hash.slice(1);
    const current = views[wanted] ? wanted : 'leagues';
    Object.entries(views).forEach(([id, node]) => { node.hidden = id !== current; });
    setNav({ tabs: homeTabs(current) });
    window.scrollTo(0, 0);
  };
  if (homeViewListener) window.removeEventListener('hashchange', homeViewListener);
  homeViewListener = showView;
  window.addEventListener('hashchange', showView);
  showView();

  calendarOnce().then((calendar) => {
    if (!calendar) return;
    const gt = nextGrandTour(calendar.races);
    setNav({ note: gt.title });
    if (gt.tiles.length) {
      render(countdown,
        el('span', { class: 'rival-band__num' }, String(gt.tiles[0].num)),
        el('span', { class: 'rival-band__text' },
          el('span', { class: 'hype-stat__label' }, gt.tiles[0].label),
          el('span', { class: 'hype-stat__value' }, gt.title)));
    }
    guide.fill(calendar.races);
  });

  try {
    const leagues = await listMyLeagues(user.uid);
    if (!leagues.length) {
      render(list, el('div', { class: 'empty' },
        el('p', {}, 'You are not in a league yet. Challenge a friend and send them the invite link, or join with the link or code someone sent you.'),
        el('div', { class: 'empty__actions' },
          el('a', { class: 'btn btn--primary', href: 'create.html' }, 'Challenge a friend'),
          el('a', { class: 'btn', href: 'join.html' }, 'Join with a code'))));
      actions.hidden = true;
      return;
    }
    const cards = leagues.map((league) => ({ league, ...leagueCard(league, user.uid) }));
    render(list, cards.map((c) => c.card));
    cards.forEach((c) => fillGlance(c.league, user.uid, c.glance, addMove));
  } catch (error) {
    render(list, notice(friendlyError(error) || 'Could not load your leagues.',
      { action: el('button', { class: 'btn btn--small', type: 'button', onclick: () => showLeagues(user) }, 'Retry') }));
  }
}

watchUser((user) => {
  showUser(user);
  if (homeViewListener) {
    window.removeEventListener('hashchange', homeViewListener);
    homeViewListener = null;
  }
  if (user) showLeagues(user);
  else render(app, welcome());
});
