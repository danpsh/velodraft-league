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
  seasonMoment, bigDates, tierCounts, shortName, dateRange, TIER_POINTS, nextDeadline,
} from './season-model.js';
import { TRANSFER_WINDOWS, SWAPS_PER_WINDOW } from './transfer-model.js';
import { GT_IMAGERY, HOME_PHOTO_CREDITS } from './gt-imagery.js';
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

  const step = (n, title, text) => el('li', { class: 'how-step' },
    el('span', { class: 'how-step__num', 'aria-hidden': 'true' }, n),
    el('h3', { class: 'how-step__title' }, title),
    el('p', { class: 'how-step__text' }, text));

  const steps = el('ol', { class: 'how-steps' },
    step('1', 'Challenge a friend', 'Start a league and send the link. One rival, no strangers, no twelve-team waiver wars.'),
    step('2', 'Draft 30 riders', 'Flip a coin for first pick, then take turns in the live draft room: one pick, then two, then alternate.'),
    step('3', 'Score every stage', 'Top-10 finishes score all season. The dashboard shows who won each race and who leads.'));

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

  // The cover: how it works, scoring, the Grand Tours and the first races.
  const firstRaces = el('ol', { class: 'race-strip' });
  // Each homepage section is a full-width band in its own colour.
  const band = (id, tone, ...children) => el('section', { id, class: `home-band home-band--${tone}` }, children);
  const coverSections = () => [
    band('how', 'ink', el('div', { class: 'home-wrap' },
      el('h2', { class: 'visually-hidden' }, 'How it works'), steps)),
    band('format', 'card', el('div', { class: 'home-wrap home-split' },
      el('div', { class: 'home-card' },
        el('div', { class: 'home-card__head' },
          el('h2', { class: 'home-card__label' }, 'Scoring'),
          el('span', { class: 'home-card__aside' }, 'Points for 1st … 10th')),
        tiers,
        el('p', { class: 'home-card__note' }, 'Every stage of a stage race scores, and so do the final standings. A rider you swap in scores from the day he joins.')),
      el('div', { class: 'home-card' },
        el('h2', { class: 'home-card__label' }, 'Fair by design'),
        el('ul', { class: 'fair-list' },
          el('li', {}, 'Both players draft from the same list'),
          el('li', {}, 'Coin flip for first pick, then 1-2-2'),
          el('li', {}, 'Undo a pick only if your rival agrees'),
          el('li', {}, `${SWAPS_PER_WINDOW} swaps before each Grand Tour`),
          el('li', {}, 'Only the two of you can see your league'))))),
    band('grand-tours', 'blue', el('div', { class: 'home-wrap' },
      el('div', { class: 'home-head' },
        el('h2', { class: 'home-h2' }, 'Plus three Grand Tours'),
        el('span', { class: 'home-head__aside' }, 'Separate drafts of 20 riders')),
      el('p', { class: 'home-text' }, parts['grand-tours'].text),
      grandTours)),
    band('dates', 'yellow', el('div', { class: 'home-wrap' },
      el('div', { class: 'home-head' },
        el('h2', { class: 'home-h2' }, 'First races'),
        el('a', { class: 'home-head__aside', href: 'annual.html?example#calendar' }, 'All 60 dates →')),
      el('div', { class: 'race-road', 'aria-hidden': 'true' }),
      firstRaces,
      el('p', { class: 'photo-credit' }, 'Photos on Unsplash: ',
        [...HOME_PHOTO_CREDITS, ...Object.values(GT_IMAGERY).map((g) => ({ what: g.place, by: g.credit.by, url: g.credit.url }))]
          .flatMap((c, i) => [i ? ', ' : '', el('a', { href: c.url, target: '_blank', rel: 'noopener' }, `${c.what} by ${c.by}`)]),
        '.'))),
  ];

  function fill(races) {
    fillTiers(tierCounts(races));
    render(grandTours, Object.entries(routes).map(([slug, gt]) => {
      const race = races.find((r) => r.slug === slug);
      const art = GT_IMAGERY[slug];
      return el('div', { class: `gt-card gt-card--${gt.tone}` },
        art ? el('div', { class: 'gt-card__photo' },
          el('img', {
            src: art.photoSmall, srcset: `${art.photoSmall} 600w, ${art.photo} 1200w`,
            sizes: '(max-width: 720px) 100vw, 400px', alt: art.place, loading: 'lazy', decoding: 'async',
          }),
          el('span', { class: 'gt-card__place' }, art.place),
          el('img', { class: 'gt-card__jersey', src: art.jersey, alt: art.jerseyName, title: art.jerseyName, width: 64, height: 64 })) : null,
        el('div', { class: 'gt-card__body' },
          el('span', { class: 'gt-card__when' }, race ? dateRange(race.start, race.end) : ''),
          el('span', { class: 'gt-card__name' }, gt.name),
          el('span', { class: 'gt-card__route' }, gt.route)));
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
    { label: 'Scoring', href: '#format' },
    { label: 'Grand Tours', href: '#grand-tours' },
    { label: 'Dates', href: '#dates' },
    { label: 'Example league', href: 'annual.html?example' },
  ];
}

// The "next deadline" card: the Annual draft first, then races and transfer windows.
function deadlineCard() {
  const card = el('aside', { class: 'deadline', 'aria-labelledby': 'deadline-title' });
  const paint = (races) => {
    const d = nextDeadline(races, TRANSFER_WINDOWS);
    render(card,
      el('p', { class: 'deadline__label' }, 'Next deadline'),
      el('h2', { class: 'deadline__title', id: 'deadline-title' }, d.title),
      d.tiles.length ? el('div', { class: 'deadline__tiles' }, d.tiles.map((t) => el('div', { class: 'deadline__tile' },
        el('span', { class: 'deadline__num' }, String(t.num)),
        el('span', { class: 'deadline__unit' }, t.label)))) : null,
      d.rows.length ? el('dl', { class: 'deadline__rows' }, d.rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])) : null);
  };
  render(card, el('p', { class: 'deadline__label' }, 'Next deadline'), el('p', { class: 'loading' }, 'Loading the calendar…'));
  return { card, paint };
}

function welcome() {
  const problems = el('div', { class: 'home-wrap' });
  const onError = (message) => render(problems, notice(message));
  const guide = seasonGuide();
  const deadline = deadlineCard();

  calendarOnce().then((calendar) => {
    if (!calendar) {
      render(deadline.card, el('p', { class: 'deadline__label' }, 'Next deadline'),
        el('h2', { class: 'deadline__title' }, 'Annual drafts: Jan 8 – 17'));
      return;
    }
    const races = calendar.races;
    deadline.paint(races);
    guide.fill(races);
    setNav({ note: countdownNote(seasonMoment(races)) });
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
    el('section', { id: 'top', class: 'home-band home-band--paper home-band--hero' },
    el('div', { class: 'home-wrap home-hero' },
      el('div', { class: 'home-hero__pitch' },
        el('p', { class: 'home-eyebrow' }, `${SEASON} season · head-to-head fantasy cycling`),
        el('h1', { class: 'home-title' },
          el('span', {}, 'Draft riders.'), ' ', el('span', {}, 'Beat your friend.'), ' ',
          el('span', { class: 'home-title__mark' }, 'Every stage counts.')),
        el('p', { class: 'home-lede' }, 'Pick a rival, draft your team, and follow 60 races together. Head to head, all season.'),
        el('div', { class: 'home-actions' },
          signInButton({ label: 'Challenge a rival', kind: 'btn--primary btn--big', onError }),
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
