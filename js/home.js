// Home page: the head-to-head pitch for visitors, "Your rivalries" for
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
} from './season-model.js';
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

// "First points in 49 days", for the tab row and the countdowns.
function countdownNote(moment) {
  if (moment.phase === 'before') return `First points in ${plural(moment.days, 'day')}`;
  if (moment.phase === 'between') return `${shortName(moment.race)} in ${plural(moment.days, 'day')}`;
  if (moment.phase === 'on') return `Racing now: ${moment.races.map(shortName).join(', ')}`;
  return `The ${SEASON} season is complete`;
}

function stat(label, value, num) {
  return el('div', { class: 'hype-stat' },
    num != null ? el('span', { class: 'hype-stat__num' }, String(num)) : null,
    el('span', { class: 'hype-stat__text' },
      el('span', { class: 'hype-stat__label' }, label),
      el('span', { class: 'hype-stat__value' }, value)));
}

// ----- Signed out: the pitch -----

// The season guide: scoring, Grand Tours, the big dates and how it works.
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
  const fillTiers = (counts) => render(tiers, Object.keys(TIER_POINTS).map((tier, i) => el('div', { class: `tier tier--${i + 1}` },
    el('p', { class: 'tier__label' }, `${tier}${counts ? ` · ${counts[tier]} races` : ''}`),
    el('p', { class: 'tier__num' }, String(TIER_POINTS[tier])),
    el('p', { class: 'tier__scale' }, `points for a win, down to ${TIER_POINTS[tier] / 10} for 10th`),
    el('p', { class: 'tier__about' }, tierAbout[tier]))));
  fillTiers(null);

  const routes = {
    'giro-d-italia': { name: 'Giro d’Italia', route: 'Trieste to Rome', tone: 'pink' },
    'tour-de-france': { name: 'Tour de France', route: 'Edinburgh to Paris', tone: 'yellow' },
    'vuelta-a-espana': { name: 'La Vuelta', route: 'Santiago de Compostela to Madrid', tone: 'red' },
  };

  const step = (n, tone, title, text) => el('div', { class: `how-step how-step--${tone}` },
    el('span', { class: 'how-step__num' }, n),
    el('h3', { class: 'how-step__title' }, title),
    el('p', { class: 'how-step__text' }, text));

  const steps = el('div', { class: 'how-steps' },
    step('01', 'orange', 'Challenge a rival', 'Pick the Annual League and any Grand Tours. One invite link goes to one rival, and the league is full.'),
    step('02', 'pink', 'Draft 30 riders', 'Flip a coin for first pick, then take turns. Draft live together or a pick at a time over a few days.'),
    step('03', 'red', 'Score all season', 'Every result moves the gap between you two. Three swaps before each Grand Tour keep a roster fresh.'));

  // The guide's parts: heading, intro and content of each section. The
  // signed-in homepage shows one part per tab; the cover builds its sections
  // from them. Use one or the other: a part's content can only be in one place.
  const parts = {
    scoring: {
      eyebrow: 'The format', title: 'Three tiers. Top 10 scores.', body: tiers,
      text: 'Every stage of a stage race pays out. Three swaps before each Grand Tour keep a roster alive.',
    },
    'grand-tours': {
      eyebrow: 'Grand Tours', title: 'Three more head-to-heads', body: grandTours,
      text: 'Same rival, separate drafts. Once a start list is out, you each draft 20 riders. Stage results, GC and the jerseys all score.',
    },
    dates: { eyebrow: `${SEASON} · Circle these dates`, title: 'The big ten', body: dates },
    how: {
      eyebrow: 'How it works', title: 'Challenge, draft, score', body: steps,
      link: { label: 'See an example league', href: 'annual.html?example' },
    },
  };

  const coverSections = () => [
    el('section', { id: 'format', class: 'hype-wrap hype-section' },
      el('p', { class: 'hype-eyebrow' }, parts.scoring.eyebrow),
      el('h2', { class: 'hype-h2' }, parts.scoring.title),
      tiers,
      el('p', { class: 'hype-text hype-text--small' }, parts.scoring.text)),
    el('section', { id: 'grand-tours', class: 'hype-band' },
      el('div', { class: 'hype-wrap hype-section' },
        el('p', { class: 'hype-eyebrow' }, parts['grand-tours'].eyebrow),
        el('h2', { class: 'hype-h2' }, parts['grand-tours'].title),
        el('p', { class: 'hype-text hype-text--small' }, parts['grand-tours'].text),
        grandTours)),
    el('section', { id: 'dates', class: 'hype-light' },
      el('div', { class: 'hype-wrap hype-section' },
        el('p', { class: 'hype-eyebrow hype-eyebrow--rust' }, parts.dates.eyebrow),
        el('h2', { class: 'hype-h2' }, parts.dates.title),
        dates)),
    el('section', { id: 'how', class: 'hype-wrap hype-section' }, steps),
  ];

  function fill(races) {
    fillTiers(tierCounts(races));
    render(grandTours, Object.entries(routes).map(([slug, gt]) => {
      const race = races.find((r) => r.slug === slug);
      return el('div', { class: `gt-card gt-card--${gt.tone}` },
        el('span', { class: 'gt-card__when' }, race ? dateRange(race.start, race.end) : ''),
        el('span', { class: 'gt-card__name' }, gt.name),
        el('span', { class: 'gt-card__route' }, gt.route));
    }));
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
    { label: 'Scoring', href: '#format' },
    { label: 'Big dates', href: '#dates' },
    { label: 'Grand Tours', href: '#grand-tours' },
    { label: 'How it works', href: '#how' },
  ];
}

function welcome() {
  const problems = el('div', { class: 'hype-wrap' });
  const onError = (message) => render(problems, notice(message));
  const stats = el('div', { class: 'hype-stats' },
    stat('Format', 'One on one · 30 riders each'),
    stat('First points', 'Tour Down Under · Jan 19'),
    stat('Final points', 'Il Lombardia · Oct 9'));
  const guide = seasonGuide();
  const finaleNote = el('span', { class: 'hype-finale__note' }, `${SEASON} season`);

  calendarOnce().then((calendar) => {
    if (!calendar) return;
    const races = calendar.races;
    const moment = seasonMoment(races);
    const sorted = [...races].sort((a, b) => a.start.localeCompare(b.start));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    render(stats,
      moment.phase === 'before'
        ? stat('Days to first points', `${shortName(first)} · ${dateRange(first.start)}`, moment.days)
        : stat('The season', countdownNote(moment)),
      stat('Format', 'One on one · 30 riders each'),
      stat('Final points', `${shortName(last)} · ${dateRange(last.start)}`));
    guide.fill(races);
    render(finaleNote, moment.phase === 'before' ? `First points ${dateRange(first.start)}` : `${SEASON} season`);
    setNav({ note: countdownNote(moment) });
  });

  app.classList.add('page--bleed');
  setNav({
    segments: [],
    tabs: guideTabs('Overview'),
    matchup: { players: [{ name: 'You', slot: 0 }, { name: 'Your rival', slot: 1 }] },
  });
  setHeaderAction(signInButton({ label: 'Sign in', kind: 'btn--primary btn--small', onError }));

  return [
    problems,
    el('section', { id: 'top', class: 'hype-wrap hype-hero' },
      el('p', { class: 'hype-eyebrow' }, `${SEASON} season · Head-to-head fantasy cycling`),
      el('h1', { class: 'hype-title' }, 'One rival.', el('br'), '60 races.', el('br'), el('span', { class: 'hype-accent' }, 'One title.')),
      el('p', { class: 'hype-text' },
        'No standings table, no strangers. You and one rival split the peloton in a draft, then every top-10 finish from January to October swings the lead between you.'),
      el('div', { class: 'hype-actions' },
        signInButton({ label: 'Challenge a rival', kind: 'btn--primary btn--big', onError }),
        el('a', { class: 'btn btn--big', href: 'annual.html?example' }, 'See an example league'),
        el('span', { class: 'hype-note' }, 'Sign in with Google. Strictly one on one.')),
      stats,
      stripe()),
    ...guide.coverSections(),
    el('section', { class: 'hype-finale' },
      el('div', { class: 'hype-wrap hype-section' },
        el('h2', { class: 'hype-finale__title' }, 'Ready when your rival is.'),
        el('div', { class: 'hype-actions' },
          signInButton({ label: 'Challenge a rival', kind: 'btn--primary btn--big', onError }),
          finaleNote))),
  ];
}

// ----- Signed in: your rivalries -----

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
async function fillGlance(league, uid, slot) {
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
  { id: 'scoring', label: 'Scoring' },
  { id: 'dates', label: 'Big dates' },
  { id: 'grand-tours', label: 'Grand Tours' },
  { id: 'how', label: 'How it works' },
];
let homeViewListener = null;

function homeTabs(current) {
  return [
    ...HOME_VIEWS.map((v) => ({ label: v.label, href: `#${v.id}`, active: v.id === current })),
    { label: 'Challenge a rival', href: 'create.html' },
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
        el('h1', { class: 'rival-band__title' }, 'Your rivalries')),
      countdown),
    stripe());
  const list = el('div', { class: 'league-list' }, loading('Loading your leagues'));
  const actions = el('div', { class: 'rival-actions' }, el('a', { class: 'btn btn--primary', href: 'create.html' }, 'Challenge a rival'));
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
    leagues: el('div', { class: 'hype-wrap home-top', id: 'pane-leagues' }, band, list, actions),
    scoring: pane('scoring'),
    dates: pane('dates'),
    'grand-tours': pane('grand-tours'),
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
    const moment = seasonMoment(calendar.races);
    setNav({ note: countdownNote(moment) });
    if (moment.phase === 'before' || moment.phase === 'between') {
      render(countdown,
        el('span', { class: 'rival-band__num' }, String(moment.days)),
        el('span', { class: 'rival-band__text' },
          el('span', { class: 'hype-stat__label' }, moment.phase === 'before' ? 'Days to first points' : 'Days to the next race'),
          el('span', { class: 'hype-stat__value' }, `${shortName(moment.race)} · ${dateRange(moment.race.start)}`)));
    }
    guide.fill(calendar.races);
  });

  try {
    const leagues = await listMyLeagues(user.uid);
    if (!leagues.length) {
      render(list, el('div', { class: 'empty' },
        el('p', {}, 'You are not in a league yet. Challenge a rival and send them the invite link, or open an invite link someone sent you.'),
        el('a', { class: 'btn btn--primary', href: 'create.html' }, 'Challenge a rival')));
      actions.hidden = true;
      return;
    }
    const cards = leagues.map((league) => ({ league, ...leagueCard(league, user.uid) }));
    render(list, cards.map((c) => c.card));
    cards.forEach((c) => fillGlance(c.league, user.uid, c.glance));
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
