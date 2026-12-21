// Home page: the head-to-head pitch for visitors, "Your leagues" for
// signed-in players. The rules live on their own page (rules.html).
import { watchUser } from './firebase.js';
import { listMyLeagues, getDraft, getTransfers, watchDraft, watchLeague } from './data.js';
import { loadAnnualFeed, loadRaceCalendar } from './feed.js';
import { describeLeague, inviteUrl, SEASON, isShownLeague, SHOW_OLD_FORMATS } from './league-model.js';
import { leagueGlance, gtGlance, currentGrandTour } from './glance-model.js';
import { entriesWithTransfers } from './transfer-model.js';
import { computeAnnual } from './annual-engine.js';
import { scheduleFromCalendar } from './dashboard-model.js';
import { seasonMoment, shortName, dateRange } from './season-model.js';
import { uciCover } from './uci-pitch.js';
import { gameOffer } from './game-offer.js';
import { describeDraft } from './draft-model.js';
import {
  el, render, loading, notice, friendlyError, mountShell, showUser, signInButton,
  matchup, gameChips, statusBadge, copyText, setNav, setHeaderAction, mainTabs, setYourMove,
} from './ui.js';

const app = document.getElementById('app');
mountShell();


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

// ----- The pitch: signed out, or signed in on the Home tab (index.html?home) -----

function welcome(user = null) {
  const problems = el('div', { class: 'home-wrap' });
  const onError = (message) => render(problems, notice(message));

  app.classList.add('page--bleed');
  setNav({
    segments: [],
    tabs: mainTabs('home', { signedIn: !!user }),
    matchup: null,
  });
  setHeaderAction(user ? null : signInButton({ label: 'Sign in', kind: 'btn--primary btn--small', onError }));

  return [
    problems,
    el('section', { id: 'top', class: 'home-band home-band--paper home-band--hero' },
    el('div', { class: 'home-wrap home-hero' },
      el('div', { class: 'home-hero__pitch' },
        el('p', { class: 'home-eyebrow' }, `${SEASON} season · head-to-head fantasy cycling`),
        el('h1', { class: 'home-title' },
          el('span', {}, 'Draft riders.'), ' ', el('span', {}, 'Bank points.'), ' ',
          el('span', { class: 'home-title__mark' }, 'Win the season.')),
        el('p', { class: 'home-lede' }, 'Pick a friend, draft 30 riders each, and score every UCI point they earn in 2027. No add/drops, no stage-by-stage homework: just your riders against theirs, all season long.'),
        // Signed out, the mock draft comes first: it needs no account and no
        // friend, so it's the easiest way in.
        user
          ? el('div', { class: 'home-actions' },
            el('a', { class: 'btn btn--primary btn--big', href: 'create.html' }, 'Challenge a friend'),
            el('a', { class: 'btn btn--big', href: 'index.html' }, 'Your leagues'))
          : el('div', { class: 'home-actions' },
            el('a', { class: 'btn btn--primary btn--big', href: 'mock.html' }, 'Try a mock draft'),
            signInButton({ label: 'Challenge a friend', kind: 'btn--big', onError, next: 'create.html' })),
        user
          ? el('p', { class: 'home-note' }, el('a', { href: 'mock.html' }, 'Try a mock draft.'), ' ', el('a', { href: 'join.html' }, 'Have an invite code?'), ' ', el('a', { href: 'rules.html' }, 'Read the rules.'))
          : el('p', { class: 'home-note' }, 'The mock draft needs no account. Challenging a friend uses Google sign-in. ', el('a', { href: 'join.html' }, 'Have an invite code?'), ' ', el('a', { href: 'rules.html' }, 'Read the rules.')))),
    el('div', { class: 'hero-photo', 'aria-hidden': 'true' },
      el('img', {
        src: 'assets/photos/dolomites-2000.jpg',
        srcset: 'assets/photos/dolomites-1000.jpg 1000w, assets/photos/dolomites-2000.jpg 2000w',
        sizes: '100vw', alt: '', loading: 'eager', decoding: 'async',
      }))),
    pickYourGame(),
    ...uciCover(),
  ];
}

// Three ways to play, UCI Points League first. Each card opens its rules tab.
function pickYourGame() {
  // The Grand Tours are greyed out until their drafts open (May 5).
  const gtOffer = gameOffer('giro');
  const annualOffer = gameOffer('annual');
  const card = (id, tag, name, line, lead = false, soon = false) => el('a', { class: `game-pick__card${lead ? ' game-pick__card--lead' : ''}${soon ? ' game-pick__card--soon' : ''}`, href: `rules.html#${id}` },
    el('span', { class: 'game-pick__tag' }, tag),
    el('span', { class: 'game-pick__name' }, name),
    el('span', { class: 'game-pick__line' }, line),
    el('span', { class: 'game-pick__go' }, 'The rules →'));
  return el('section', { id: 'games', class: 'home-band home-band--paper' },
    el('div', { class: 'home-wrap' },
      el('div', { class: 'home-head' },
        el('h2', { class: 'home-h2' }, 'Pick your game'),
        el('span', { class: 'home-head__aside' }, 'Play one, or all three')),
      el('div', { class: 'game-pick' },
        card('uci', 'LRCP’s format', 'UCI Points', 'Every UCI point your 30 riders earn in 2027. No add/drops. Draft any time.', true),
        card('annual', annualOffer.state === 'soon' ? `${annualOffer.note} · The original` : 'The original', 'Annual League', 'Every top 10 of every stage and one-day race, 60 races. Three swaps before each Grand Tour.', false, annualOffer.state === 'soon'),
        card('grand-tours', gtOffer.state === 'soon' ? `${gtOffer.note} · Giro · Tour · Vuelta` : 'Giro · Tour · Vuelta', 'Grand Tours', 'A fresh draft of 20 riders for each Grand Tour. Stages, GC and jerseys score.', false, gtOffer.state === 'soon'))));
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
  uci: (id) => `uci.html?league=${encodeURIComponent(id)}`,
  'uci-draft': (id) => `draft.html?league=${encodeURIComponent(id)}&game=uci`,
  'gt-draft': (id, g) => `draft.html?league=${encodeURIComponent(id)}&game=${g.game}`,
  'gt-swaps': (id, g) => `gt-swaps.html?league=${encodeURIComponent(id)}&game=${g.game}`,
  gt: (id, g) => `gt.html?league=${encodeURIComponent(id)}&game=${g.game}`,
};
const glanceHref = (id, glance) => TARGETS[glance.target](id, glance);

// The line for the Grand Tour that is on now (its draft or its race), if the
// league plays it.
async function gtLine(league, uid) {
  const game = currentGrandTour();
  if (!game || !league.games || !league.games[game] || league.memberIds.length < 2) return null;
  const draft = await getDraft(league.id, game);
  const transfers = draft && draft.status === 'done' ? await getTransfers(league.id, game).catch(() => null) : null;
  return gtGlance({ league, uid, game, draft, transfers });
}

// Fills in a league card's one-line status. Anything that cannot be read just
// leaves the line empty: the card still works without it.
async function fillGlance(league, uid, slot, onGlance = () => {}) {
  if (league.memberIds.length < 2 || !league.games) return;
  const lines = [];
  const show = (glance) => {
    onGlance(league, glance);
    lines.push(el('a', { class: `glance glance--${glance.tone}`, href: glanceHref(league.id, glance) },
      glance.tone === 'mine' ? el('span', { class: 'glance__dot', 'aria-hidden': 'true' }) : null,
      glance.text));
    render(slot, lines);
  };
  if (league.games.uci) {
    try {
      const draft = await getDraft(league.id, 'uci');
      const d = describeDraft(draft, league, uid);
      const glance = !draft ? { tone: 'mine', target: 'uci-draft', text: 'Draft your 30 riders: open the draft room' }
        : draft.status === 'lobby' ? (draft.flippedBy === uid
          ? { tone: 'wait', target: 'uci-draft', text: 'Waiting for your friend to start the draft' }
          : { tone: 'mine', target: 'uci-draft', text: 'Start the draft to agree the setup' })
          : draft.status === 'live' ? (d.onClock === uid
            ? { tone: 'mine', target: 'uci-draft', text: `You're on the clock: pick ${draft.picks.length + 1} of ${draft.total}` }
            : { tone: 'wait', target: 'uci-draft', text: `Drafting · ${draft.picks.length} of ${draft.total}` })
            : { tone: 'info', target: 'uci', text: 'Drafted: see the UCI points' };
      show(glance);
    } catch (error) {
      console.error(error);
    }
  }
  if (!SHOW_OLD_FORMATS) return;
  try {
    const gt = await gtLine(league, uid);
    if (gt) show(gt);
  } catch (error) {
    console.error(error);
  }
  if (!league.games.annual) return;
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
          schedule: feed.schedule && feed.schedule.length ? feed.schedule : scheduleFromCalendar(calendar ? calendar.races : []),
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
    if (glance) show(glance);
  } catch (error) {
    console.error(error);
  }
}

// Live updates on "Your leagues": stopped and restarted on each refresh.
let stops = [];

async function showLeagues(user) {
  stops.forEach((stop) => stop());
  stops = [];
  document.body.classList.remove('home-dark');
  app.classList.remove('page--bleed');
  setNav({ segments: [], matchup: null, tabs: mainTabs('leagues', { signedIn: true }) });
  setHeaderAction(el('a', { class: 'btn btn--primary btn--small', href: 'create.html', 'aria-label': 'Challenge a friend' }, el('span', { class: 'wide-only' }, 'Challenge a friend'), el('span', { class: 'narrow-only', 'aria-hidden': 'true' }, 'Challenge')));

  // A slim title row: "Your leagues".
  const head = el('div', { class: 'leagues-head' },
    el('div', {},
      el('p', { class: 'eyebrow' }, `${SEASON} season`),
      el('h1', { class: 'title' }, 'Your leagues')),
    el('a', { class: 'btn btn--primary leagues-head__challenge narrow-only', href: 'create.html' }, 'Challenge a friend'));
  const list = el('div', { class: 'league-list' }, loading('Loading your leagues'));
  // "Your move": with two or more leagues, everything waiting on you in one
  // place. With one league its card already says so.
  const moveList = el('ul', { class: 'your-move__list' });
  const yourMove = el('section', { class: 'your-move', hidden: true, 'aria-labelledby': 'your-move-title' },
    el('h2', { class: 'your-move__title', id: 'your-move-title' }, 'Your move'), moveList);
  let leagueCount = 0;
  // What is waiting on you, by league; redrawn whenever a league changes.
  const moves = new Map();
  const paintMoves = () => {
    const all = [...moves.values()].flatMap((m) => m.list);
    setYourMove(all.length);
    if (leagueCount < 2) return;
    render(moveList, all.map(({ league, glance }) => el('li', {},
      el('a', { class: 'your-move__item', href: glanceHref(league.id, glance) },
        el('span', { class: 'your-move__league' }, league.name),
        el('span', { class: 'your-move__text' }, glance.text),
        el('span', { class: 'your-move__go', 'aria-hidden': 'true' }, '→')))));
    yourMove.hidden = !all.length;
  };
  const refresh = (c) => {
    const entry = { list: [] };
    moves.set(c.league.id, entry);
    paintMoves();
    fillGlance(c.league, user.uid, c.glance, (league, glance) => {
      if (moves.get(league.id) !== entry || glance.tone !== 'mine') return; // a newer refresh took over
      entry.list.push({ league, glance });
      paintMoves();
    });
  };
  render(app, head, yourMove, list);


  try {
    const leagues = (await listMyLeagues(user.uid)).filter(isShownLeague);
    leagueCount = leagues.length;
    if (!leagues.length) {
      render(list, el('div', { class: 'empty' },
        el('p', {}, 'You are not in a league yet. Challenge a friend and send them the invite link, or join with the link or code someone sent you.'),
        el('div', { class: 'empty__actions' },
          el('a', { class: 'btn btn--primary', href: 'create.html' }, 'Challenge a friend'),
          el('a', { class: 'btn', href: 'join.html' }, 'Join with a code'),
          el('a', { class: 'btn', href: 'lrcp.html' }, 'Follow LRCP'))));
      return;
    }
    const cards = leagues.map((league) => ({ league, ...leagueCard(league, user.uid) }));
    render(list, cards.map((c) => c.card));
    cards.forEach((c) => {
      if (c.league.memberIds.length < 2) {
        // Waiting for the friend: show the league as soon as they join.
        stops.push(watchLeague(c.league.id, (now) => {
          if (now && now.memberIds && now.memberIds.length === 2) showLeagues(user);
        }, () => {}));
        return;
      }
      if (c.league.games && c.league.games.uci) {
        // The first snapshot fills the card; later ones follow the draft.
        stops.push(watchDraft(c.league.id, 'uci', () => refresh(c), () => refresh(c)));
      } else {
        refresh(c);
      }
    });
  } catch (error) {
    render(list, notice(friendlyError(error) || 'Could not load your leagues.',
      { action: el('button', { class: 'btn btn--small', type: 'button', onclick: () => showLeagues(user) }, 'Retry') }));
  }
}

watchUser((user) => {
  showUser(user);
  if (!user) { stops.forEach((stop) => stop()); stops = []; setYourMove(0); }
  // Signed in, the page opens on your leagues; the Home tab (?home) shows the
  // same front page visitors see.
  if (user && !new URLSearchParams(location.search).has('home')) showLeagues(user);
  else {
    document.body.classList.remove('home-dark');
    render(app, welcome(user));
  }
});
