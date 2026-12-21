// Annual League transfers. Before each Grand Tour there is a window in which
// each player can swap up to three riders for riders nobody holds.
import { watchUser } from './firebase.js';
import { getLeague, getDraft, watchTransfers, makeSwap, finishSwaps } from './data.js';
import { loadRaceResults } from './league-results.js';
import { loadRiderPool, loadAnnualFeed, loadRaceCalendar } from './feed.js';
import { scheduleFromCalendar } from './dashboard-model.js';
import { describeLeague, SEASON } from './league-model.js';
import { leftOutKeys, riderKey } from './draft-model.js';
import { scoreResults, riderTotals } from './annual-engine.js';
import {
  SWAPS_PER_WINDOW, openWindow, nextWindow, swapsUsed, rosterState, transferLog, firstInWindow, windowTurn,
} from './transfer-model.js';
import {
  el, render, loading, notice, friendlyError, mountShell, showUser, signInCard, managerTag,
  riderRow, riderListHead, leagueNav,
} from './ui.js';

const GAME = 'annual';
const app = document.getElementById('app');
const leagueId = new URLSearchParams(location.search).get('league');
const draftHref = `draft.html?league=${encodeURIComponent(leagueId || '')}`;
mountShell();

const state = {
  user: null,
  league: null,
  players: {},
  draft: null,
  transfers: undefined, // undefined = not loaded yet, null = no swaps yet
  riders: [],           // everyone who could be brought in, best first
  points: {},           // key -> points this season
  out: null,            // the rider chosen to swap out
  search: '',
  armed: null,
  busy: false,
  totals: null,         // uid -> league points now, to see who swaps first
};
let stopWatching = null;
let ui = null;

const nameOf = (uid) => (state.players[uid] ? state.players[uid].name : 'Player');
const when = (ms) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function say(message, good = false) {
  render(ui.problems, message ? notice(message, { good }) : null);
}

async function swap(incoming) {
  if (state.busy || !state.out) return;
  const out = state.out;
  state.busy = true; state.armed = null; paint();
  try {
    await makeSwap(state.league, GAME, state.user, out, incoming, view().first);
    state.out = null;
    state.search = '';
    ui.search.value = '';
    say(`${incoming.name} is in for ${out.name}. The swap takes effect when the race starts.`, true);
  } catch (error) {
    say(error && error.code === 'draft/not-allowed' ? error.message : (friendlyError(error) || 'Could not make that swap.'));
  } finally {
    state.busy = false; paint();
  }
}

async function done() {
  if (state.busy) return;
  state.busy = true; paint();
  try {
    await finishSwaps(state.league, GAME, state.user, view().first);
    say('Done for this window. Your friend can carry on swapping.', true);
  } catch (error) {
    say(error && error.code === 'draft/not-allowed' ? error.message : (friendlyError(error) || 'Could not save that.'));
  } finally {
    state.busy = false; paint();
  }
}

function swapInButton(rider) {
  const key = riderKey(rider.name);
  const armed = state.armed === key;
  const button = el('button', {
    class: 'btn btn--small' + (armed ? ' btn--primary' : ''), type: 'button', disabled: state.busy,
  }, armed ? 'Confirm' : 'Swap in');
  button.addEventListener('click', () => {
    if (state.armed === key) { swap(rider); return; }
    state.armed = key;
    paintIncoming(view());
  });
  return button;
}

// Everything the page needs to know about right now.
function view() {
  const now = Date.now();
  const open = openWindow(now);
  const upcoming = nextWindow(now);
  const used = open ? swapsUsed(state.transfers, state.user.uid, open.id) : 0;
  const roster = rosterState(state.draft, state.transfers);
  const memberIds = state.league.memberIds;
  const first = open ? firstInWindow({ transfers: state.transfers, windowId: open.id, totals: state.totals, draft: state.draft, memberIds }) : null;
  const turn = open ? windowTurn({ transfers: state.transfers, windowId: open.id, first, memberIds }) : null;
  return {
    open, upcoming, used, first, turn,
    myTurn: !!turn && turn.turn === state.user.uid,
    left: open ? Math.max(0, SWAPS_PER_WINDOW - used) : 0,
    canSwap: !!open && used < SWAPS_PER_WINDOW && !!turn && turn.turn === state.user.uid && state.totals !== null,
    holders: roster.holders,
    rosters: roster.rosters,
  };
}

function paintWindow(v) {
  let label; let title; let text;
  if (v.open) {
    label = 'Transfer window open';
    title = `Before the ${v.open.race}`;
    text = `Closes when the ${v.open.race} starts: ${when(v.open.closes)} your time. You have used ${v.used} of ${SWAPS_PER_WINDOW} swaps. Swaps take effect when the race starts.`;
  } else if (v.upcoming) {
    label = 'Next transfer window';
    title = `Before the ${v.upcoming.race}`;
    text = `Opens ${when(v.upcoming.opens)} your time, four days before the ${v.upcoming.race}, and closes when the race starts (${when(v.upcoming.closes)}). ${SWAPS_PER_WINDOW} swaps each.`;
  } else {
    label = 'Transfers';
    title = 'All windows have closed';
    text = 'There are no more transfer windows this season.';
  }
  render(ui.window, el('section', { class: 'hero hero--compact' },
    el('p', { class: 'hero__label' }, label),
    el('p', { class: 'draft-status__pick' }, title),
    el('p', { class: 'hero__note' }, text)),
  v.open ? turnCard(v) : null);
}

// Whose turn it is: one swap each in turn, fewer points first.
function turnCard(v) {
  if (state.totals === null) return el('section', { class: 'card' }, el('p', { class: 'card__text' }, 'Working out who swaps first…'));
  const me = state.user.uid;
  const firstName = v.first === me ? 'You' : nameOf(v.first);
  const [a, b] = state.league.memberIds;
  const level = (state.totals[a] || 0) === (state.totals[b] || 0);
  const why = `${firstName} ${v.first === me ? 'go' : 'goes'} first: ${level ? 'level on points, so whoever picked second in the draft' : 'fewer points when the window opened'}. Then you take turns, one swap each.`;
  let label; let text; let action = null; let tone = '';
  if (!v.turn.turn) {
    label = 'Window finished'; text = 'You are both done swapping in this window.';
  } else if (v.myTurn) {
    tone = ' turn-card--mine';
    label = 'Your turn';
    text = `Make one swap, or say you are done for this window. ${v.left} of ${SWAPS_PER_WINDOW} left.`;
    action = el('button', { class: 'btn btn--small', type: 'button', disabled: state.busy, onclick: done }, 'I’m done swapping');
  } else if (v.turn.done[me]) {
    label = `${nameOf(v.turn.turn)}'s turn`; text = `You are done for this window. ${nameOf(v.turn.turn)} can keep swapping until they are done too.`;
  } else {
    label = `${nameOf(v.turn.turn)}'s turn`; text = `Waiting for ${nameOf(v.turn.turn)} to make a swap or say they are done.`;
  }
  return el('section', { class: `card turn-card${tone}` },
    el('p', { class: 'card__label' }, label),
    el('p', { class: 'card__text' }, text),
    el('p', { class: 'field__hint' }, why),
    action);
}

function rosterList(player, v, mine) {
  const riders = (v.rosters[player.uid] || []).slice().sort((a, b) => (state.points[b.key] || 0) - (state.points[a.key] || 0) || a.name.localeCompare(b.name));
  return el('section', { class: 'card' },
    el('div', { class: 'roster__head' }, managerTag(player), el('span', { class: 'roster__count' }, `${riders.length} riders`)),
    el('ul', { class: 'swap-list' }, riders.map((rider) => {
      const chosen = state.out && state.out.key === rider.key;
      return el('li', { class: chosen ? 'swap-list__chosen' : null },
        el('span', { class: 'swap-list__name' }, rider.name),
        el('span', { class: 'roster__pts' }, String(state.points[rider.key] || 0)),
        mine && v.canSwap
          ? el('button', {
            class: 'btn btn--small' + (chosen ? ' btn--dark' : ''), type: 'button', disabled: state.busy,
            onclick: () => {
              state.out = chosen ? null : rider;
              state.armed = null;
              paint();
              // The list of riders to bring in sits above the roster.
              if (state.out) ui.incoming.scrollIntoView({ block: 'start', behavior: 'smooth' });
            },
          }, chosen ? 'Cancel' : 'Swap out')
          : null);
    })));
}

function paintRosters(v) {
  const me = state.players[state.user.uid];
  const other = Object.values(state.players).find((p) => p.uid !== state.user.uid);
  render(ui.mine, rosterList(me, v, true));
  render(ui.theirs, other ? rosterList(other, v, false) : null);
}

function paintIncoming(v) {
  if (!state.out || !v.canSwap) { ui.incoming.hidden = true; return; }
  ui.incoming.hidden = false;
  render(ui.incomingTitle, `Bring in for ${state.out.name}`);
  const leftOut = leftOutKeys(state.league, state.draft);
  const query = riderKey(state.search);
  const free = state.riders.filter((r) => !v.holders.has(r.key) && !leftOut.has(r.key));
  // A search finds riders by name, or a whole team by its name.
  const matches = query ? free.filter((r) => r.key.includes(query) || (r.teamKey && r.teamKey.includes(query))) : free;
  const lastYear = state.lastYear || 'last season';
  const rows = matches.slice(0, query ? matches.length : 40).map((rider) => riderRow({
    name: rider.name, team: rider.team, pts: rider.season,
    note: rider.last ? `${rider.last} in ${lastYear}` : '',
    action: swapInButton(rider),
  }));
  const extras = [];
  const typed = state.search.replace(/\s+/g, ' ').trim();
  if (leftOut.has(query)) {
    extras.push(el('p', { class: 'field__hint' }, 'That rider is left out of this league.'));
  } else if (v.holders.has(query)) {
    extras.push(el('p', { class: 'field__hint' }, `${v.holders.get(query).name} is already on a roster.`));
  } else if (typed.length >= 3 && !state.riders.some((r) => r.key === query || (r.teamKey && r.teamKey.includes(query)))) {
    extras.push(el('div', { class: 'rider-row rider-row--custom' },
      el('span', { class: 'rider-row__main' },
        el('span', { class: 'rider-row__name' }, typed),
        el('span', { class: 'rider-row__meta' }, 'Not on the list. Spell the name as it appears in race results, or their points will not count.')),
      swapInButton({ name: typed })));
  }
  if (!rows.length && !extras.length) extras.push(el('p', { class: 'field__hint' }, 'No riders match that search.'));
  render(ui.incomingList,
    rows.length ? riderListHead(`${state.league.season || SEASON} pts`) : null,
    el('ol', { class: 'rider-list' }, rows),
    extras.length ? el('div', { class: 'rider-extras' }, extras) : null);
}

function paintLog() {
  const log = transferLog(state.transfers);
  render(ui.log, el('section', { class: 'card' },
    el('p', { class: 'card__label' }, 'Transfers so far'),
    log.length
      ? el('ul', { class: 'pick-log' }, log.map((move) => el('li', {},
        el('span', { class: 'pick-log__num' }, `#${move.number}`),
        el('span', { class: `dot dot--${state.players[move.uid] && state.players[move.uid].slot === 1 ? 1 : 0}`, 'aria-hidden': 'true' }),
        el('span', { class: 'pick-log__name' }, `${move.inName} in, ${move.outName} out`),
        el('span', { class: 'pick-log__who' }, move.race.split(' ')[0]))))
      : el('p', { class: 'field__hint' }, 'No swaps yet.')));
}

function paint() {
  if (!ui || state.transfers === undefined) return;
  const v = view();
  if (state.out && (!v.holders.has(state.out.key) || v.holders.get(state.out.key).uid !== state.user.uid)) state.out = null;
  paintWindow(v);
  paintRosters(v);
  paintIncoming(v);
  paintLog();
}

function build() {
  const problems = el('div');
  const windowHost = el('div');
  const mine = el('div');
  const theirs = el('div');
  const log = el('div');
  const search = el('input', { class: 'input', type: 'search', placeholder: 'Search a rider or team', 'aria-label': 'Search riders', autocomplete: 'off' });
  search.addEventListener('input', () => { state.search = search.value; state.armed = null; paintIncoming(view()); });
  const incomingTitle = el('p', { class: 'card__label' });
  const incomingList = el('div');
  const incoming = el('section', { class: 'card swap-incoming', hidden: true }, incomingTitle, search, incomingList);
  ui = { problems, window: windowHost, mine, theirs, log, search, incoming, incomingTitle, incomingList };
  render(app,
    problems,
    el('div', { class: 'page-head' },
      el('div', {},
        el('p', { class: 'eyebrow' }, `${state.league.season || SEASON} Annual League · ${state.league.name}`),
        el('h1', { class: 'title' }, 'Transfers'))),
    windowHost,
    el('div', { class: 'dash-grid' },
      el('div', { class: 'stack' }, incoming, mine),
      el('div', { class: 'stack' }, theirs, log)));
}

// Riders who can be brought in: last season's list plus anyone who has scored
// this season, ranked by this season's points, then last season's.
async function loadRiders() {
  const byKey = new Map();
  try {
    const pool = await loadRiderPool();
    state.lastYear = ((pool.basedOn || '').match(/\d{4}/) || [''])[0];
    for (const r of pool.riders) {
      byKey.set(riderKey(r.name), { name: r.name, key: riderKey(r.name), team: r.team || '', teamKey: riderKey(r.team || ''), season: 0, last: r.pts });
    }
  } catch (error) { console.error(error); }
  try {
    const [feed, calendar] = await Promise.all([loadAnnualFeed(), loadRaceCalendar().catch(() => null)]);
    // The feed carries no schedule: the race tiers come from the calendar.
    // Without them every rider would score 0.
    const schedule = feed.schedule && feed.schedule.length ? feed.schedule : scheduleFromCalendar(calendar ? calendar.races : []);
    for (const row of riderTotals(scoreResults(schedule, feed.results, feed.year))) {
      state.points[row.match] = row.pts;
      const known = byKey.get(row.match);
      if (known) known.season = row.pts;
      else byKey.set(row.match, { name: row.rider, key: row.match, team: '', teamKey: '', season: row.pts, last: 0 });
    }
  } catch (error) { console.error(error); }
  state.riders = [...byKey.values()].sort((a, b) => b.season - a.season || b.last - a.last);
  paint();
}

async function open(user) {
  render(app, loading('Loading transfers'));
  try {
    const league = await getLeague(leagueId);
    if (!league) {
      render(app,
        notice('This league does not exist, or you are not one of its two players.'),
        el('a', { class: 'btn', href: 'index.html' }, 'Your leagues'));
      return;
    }
    const draft = league.memberIds.length === 2 ? await getDraft(league.id, GAME) : null;
    if (!draft || draft.status !== 'done') {
      render(app,
        el('div', { class: 'page-head' }, el('div', {},
          el('p', { class: 'eyebrow' }, `${league.season || SEASON} Annual League · ${league.name}`),
          el('h1', { class: 'title' }, 'Transfers'))),
        el('section', { class: 'card' },
          el('p', { class: 'card__label' }, 'Draft first'),
          el('p', { class: 'card__text' }, 'Transfers open once the Annual draft is complete.'),
          el('a', { class: 'btn btn--primary', href: draftHref }, 'Go to the draft room')));
      return;
    }
    state.user = user;
    state.league = league;
    leagueNav(league, user.uid, 'transfers');
    state.players = Object.fromEntries(describeLeague(league, user.uid).players.map((p) => [p.uid, p]));
    state.draft = draft;
    state.transfers = undefined;
    build();
    loadRiders();
    // League points now, to see who swaps first in an open window.
    state.totals = null;
    loadRaceResults(league, Object.values(state.players))
      .then((r) => { state.totals = (r.score && r.score.totals) || {}; paint(); })
      .catch((error) => { console.error(error); state.totals = {}; paint(); });
    if (stopWatching) stopWatching();
    stopWatching = watchTransfers(league.id, GAME,
      (transfers) => { state.transfers = transfers; paint(); },
      (error) => say(friendlyError(error) || 'Lost the connection. Reload the page.'));
  } catch (error) {
    render(app, notice(friendlyError(error) || 'Could not load transfers.',
      { action: el('button', { class: 'btn btn--small', type: 'button', onclick: () => open(user) }, 'Retry') }));
  }
}

watchUser((user) => {
  showUser(user);
  if (stopWatching) { stopWatching(); stopWatching = null; }
  ui = null;
  if (!leagueId) {
    render(app, notice('That link is missing its league.'), el('a', { class: 'btn', href: 'index.html' }, 'Home'));
  } else if (user) {
    open(user);
  } else {
    render(app, signInCard('Sign in to see transfers.'));
  }
});
