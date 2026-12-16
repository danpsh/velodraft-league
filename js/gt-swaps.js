// Grand Tour swaps (gt-swaps.html?league=ID&game=vuelta).
//   Rest days: up to 3 swaps each, for riders on the start list nobody holds.
//     The player with fewer points goes first, then one swap each in turn.
//   While the race is on (not on a rest day): ask to swap out an injured
//     rider. Your friend approves or declines; one request at a time.
// A rider swapped in scores from the next stage, in the dropped rider's slot.
import { watchUser } from './firebase.js';
import {
  getLeague, getDraft, watchTransfers, makeRestSwap, finishRestSwaps, askInjurySwap, clearInjurySwap, approveInjurySwap,
} from './data.js';
import { loadGtFeed } from './feed.js';
import { describeLeague } from './league-model.js';
import { leftOutKeys, riderKey } from './draft-model.js';
import { computeGrandTour, gtRiderPoints } from './gt-engine.js';
import { rosterState, swapsUsed } from './transfer-model.js';
import { GT_SWAPS_PER_REST_DAY, dateRange } from './season-model.js';
import {
  gtCalendar, isGrandTour, openRestDay, nextRestDay, racePhase, latestStage, gtMoves, restFirst, restTurn,
  injuryStillValid, outOfRace, injuryEffectiveStage, leftRace,
} from './gt-model.js';
import {
  el, render, loading, notice, friendlyError, mountShell, showUser, signInCard, managerTag,
  riderRow, riderListHead, leagueNav,
} from './ui.js';

const params = new URLSearchParams(location.search);
const GAME = isGrandTour(params.get('game')) ? params.get('game') : 'giro';
const CAL = gtCalendar(GAME);
const app = document.getElementById('app');
const leagueId = params.get('league');
const id = encodeURIComponent(leagueId || '');
const draftHref = `draft.html?league=${id}&game=${GAME}`;
mountShell();

const state = {
  user: null,
  league: null,
  players: {},
  draft: null,
  transfers: undefined, // undefined = not loaded yet, null = no swaps yet
  feed: null,
  riders: [],           // the start list, best so far first
  points: new Map(),    // rider key -> points in this race so far
  totals: null,         // uid -> league points now, to see who swaps first
  out: null,
  search: '',
  armed: null,
  busy: false,
};
let stopWatching = null;
let ui = null;

const nameOf = (uid) => (state.players[uid] ? state.players[uid].name : 'Player');
const friendOf = (uid) => Object.values(state.players).find((p) => p.uid !== uid);
const when = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function say(message, good = false) {
  render(ui.problems, message ? notice(message, { good }) : null);
}

const readable = (error, fallback) => (error && error.code === 'draft/not-allowed' ? error.message : (friendlyError(error) || fallback));

async function act(run, success, fallback) {
  if (state.busy) return;
  state.busy = true; state.armed = null; paint();
  try {
    await run();
    if (success) say(success, true);
  } catch (error) {
    say(readable(error, fallback));
  } finally {
    state.busy = false; paint();
  }
}

// Everything the page needs to know about right now.
function view() {
  const now = Date.now();
  const rest = openRestDay(GAME, now);
  const phase = racePhase(GAME, now);
  const latest = latestStage(state.feed ? state.feed.stages : []);
  const roster = rosterState(state.draft, state.transfers);
  const memberIds = state.league.memberIds;
  const me = state.user.uid;
  const first = rest && state.totals ? restFirst({ transfers: state.transfers, rest, totals: state.totals, draft: state.draft, memberIds }) : null;
  const turn = rest && first ? restTurn({ transfers: state.transfers, windowId: rest.id, first, memberIds }) : null;
  const used = rest ? swapsUsed(state.transfers, me, rest.id) : 0;
  const injury = (state.transfers && state.transfers.injury) || null;
  // On a rest day you swap in turn; otherwise, while the race is on and
  // after stage 1, you can ask for an injury swap.
  const mode = rest ? 'rest' : (phase === 'on' && latest >= 1 && !injury ? 'injury' : null);
  return {
    rest, phase, latest, first, turn, used, injury, mode,
    myTurn: !!turn && turn.turn === me,
    left: rest ? Math.max(0, GT_SWAPS_PER_REST_DAY - used) : 0,
    canSwap: mode === 'rest' ? (!!turn && turn.turn === me && used < GT_SWAPS_PER_REST_DAY) : mode === 'injury',
    holders: roster.holders,
    rosters: roster.rosters,
  };
}

function restSwap(rider) {
  const out = state.out;
  return act(async () => {
    await makeRestSwap(state.league, GAME, state.user, out, rider, view().first);
    state.out = null; state.search = ''; ui.search.value = '';
  }, `${rider.name} is in for ${out.name}, from stage ${view().rest.afterStage + 1}.`, 'Could not make that swap.');
}

function injurySwap(rider) {
  const out = state.out;
  const v = view();
  const friend = friendOf(state.user.uid);
  return act(async () => {
    await askInjurySwap(state.league, GAME, state.user, out, rider, v.latest);
    state.out = null; state.search = ''; ui.search.value = '';
  }, `Asked ${friend ? friend.name : 'your friend'} to approve: ${out.name} out, ${rider.name} in from stage ${v.latest + 1}.`, 'Could not ask for that swap.');
}

// Your riders ProCyclingStats lists as out of the race.
function myOut(v) {
  const gone = leftRace(state.feed.stages);
  return (v.rosters[state.user.uid] || []).filter((r) => gone.has(r.key));
}

// ----- Top of the page: where things stand -----

function paintStatus(v) {
  let label; let title; let text;
  const next = nextRestDay(GAME);
  if (v.rest) {
    label = `Rest day ${v.rest.number}`;
    title = `Swaps open until ${when(v.rest.closes)}`;
    text = `Up to ${GT_SWAPS_PER_REST_DAY} swaps each for riders nobody holds. They score from stage ${v.rest.afterStage + 1}. You have used ${v.used} of ${GT_SWAPS_PER_REST_DAY}.`;
  } else if (v.phase === 'before') {
    label = 'Swaps';
    title = `The ${CAL.short} starts ${dateRange(CAL.start)}`;
    text = next ? `The first rest-day swaps are on ${dateRange(next.day)}, after stage ${next.afterStage}. Once the race is on, you can also ask to swap out an injured rider.` : '';
  } else if (v.phase === 'on') {
    label = 'Swaps';
    title = next ? `Next rest day: ${dateRange(next.day)}` : 'No rest days left';
    text = `${next ? `Up to ${GT_SWAPS_PER_REST_DAY} swaps each on the rest day after stage ${next.afterStage}. ` : ''}Between rest days, swap out an injured rider if your friend approves.`;
  } else {
    label = 'Swaps'; title = 'The race is over'; text = 'No more swaps in this Grand Tour.';
  }
  render(ui.status, el('section', { class: 'hero hero--compact' },
    el('p', { class: 'hero__label' }, label),
    el('p', { class: 'draft-status__pick' }, title),
    el('p', { class: 'hero__note' }, text)),
  v.injury ? injuryCard(v) : null,
  v.rest ? turnCard(v) : null,
  v.mode === 'injury' ? el('section', { class: 'card' + (myOut(v).length ? ' turn-card turn-card--mine' : '') },
    el('p', { class: 'card__label' }, myOut(v).length ? `${myOut(v).map((r) => r.name).join(', ')} left the race` : 'Injury swap'),
    el('p', { class: 'card__text' }, myOut(v).length
      ? `ProCyclingStats lists him as out. Tap Injured next to him, then choose a rider to bring in: he scores from stage ${v.latest + 1} if ${(friendOf(state.user.uid) || { name: 'your friend' }).name} approves.`
      : `Is one of your riders out of the race? Choose him below and a rider to bring in. He scores from stage ${v.latest + 1} if ${(friendOf(state.user.uid) || { name: 'your friend' }).name} approves.`)) : null);
}

function injuryCard(v) {
  const i = v.injury;
  const me = state.user.uid;
  const mine = i.by === me;
  const valid = injuryStillValid({ draft: state.draft, transfers: state.transfers, league: state.league });
  const what = `${i.outName} out, ${i.inName} in, from stage ${injuryEffectiveStage(state.transfers) + 1}`;
  // What ProCyclingStats says about the rider going out, to help the answer.
  const left = leftRace(state.feed.stages).get(riderKey(i.outName));
  const evidence = left
    ? `ProCyclingStats lists ${i.outName} as ${left.status} on stage ${left.stage}.`
    : `ProCyclingStats doesn’t list ${i.outName} as out of the race (yet).`;
  if (mine) {
    return el('section', { class: 'card turn-card' },
      el('p', { class: 'card__label' }, 'Injury swap waiting'),
      el('p', { class: 'card__text' }, `You asked: ${what}. Waiting for ${nameOf(friendOf(me).uid)} to approve.`),
      el('button', { class: 'btn btn--small', type: 'button', disabled: state.busy,
        onclick: () => act(() => clearInjurySwap(state.league, GAME), 'Request cancelled.', 'Could not cancel it.') }, 'Cancel request'));
  }
  return el('section', { class: 'card turn-card turn-card--mine' },
    el('p', { class: 'card__label' }, `${nameOf(i.by)} asks for an injury swap`),
    el('p', { class: 'card__text' }, what + '.'),
    el('p', { class: 'field__hint' }, evidence),
    valid ? null : el('p', { class: 'field__hint' }, 'One of these riders has changed hands since, so it can’t be approved. Decline it and it can be asked again.'),
    el('div', { class: 'form-actions' },
      el('button', { class: 'btn btn--small btn--primary', type: 'button', disabled: state.busy || !valid,
        onclick: () => act(() => approveInjurySwap(state.league, GAME, state.user), `Approved: ${i.inName} is in for ${i.outName}.`, 'Could not approve it.') }, 'Approve'),
      el('button', { class: 'btn btn--small', type: 'button', disabled: state.busy,
        onclick: () => act(() => clearInjurySwap(state.league, GAME), 'Declined.', 'Could not decline it.') }, 'Decline')));
}

// Whose turn it is on a rest day: one swap each in turn, fewer points first.
function turnCard(v) {
  if (!v.turn) return el('section', { class: 'card' }, el('p', { class: 'card__text' }, 'Working out who swaps first…'));
  const me = state.user.uid;
  const firstName = v.first === me ? 'You' : nameOf(v.first);
  const [a, b] = state.league.memberIds;
  const level = (state.totals[a] || 0) === (state.totals[b] || 0);
  const why = `${firstName} ${v.first === me ? 'go' : 'goes'} first: ${level ? 'level on points, so whoever picked second in the draft' : 'fewer points after stage ' + v.rest.afterStage}. Then you take turns, one swap each.`;
  let label; let text; let action = null; let tone = '';
  if (!v.turn.turn) {
    label = 'Swaps finished'; text = 'You are both done swapping on this rest day.';
  } else if (v.myTurn) {
    tone = ' turn-card--mine';
    label = 'Your turn';
    text = `Make one swap, or say you are done for this rest day. ${v.left} of ${GT_SWAPS_PER_REST_DAY} left.`;
    action = el('button', { class: 'btn btn--small', type: 'button', disabled: state.busy,
      onclick: () => act(() => finishRestSwaps(state.league, GAME, state.user, v.first), 'Done for this rest day. Your friend can carry on swapping.', 'Could not save that.') }, 'I’m done swapping');
  } else if (v.turn.done[me]) {
    label = `${nameOf(v.turn.turn)}'s turn`; text = `You are done for this rest day. ${nameOf(v.turn.turn)} can keep swapping until they are done too.`;
  } else {
    label = `${nameOf(v.turn.turn)}'s turn`; text = `Waiting for ${nameOf(v.turn.turn)} to make a swap or say they are done.`;
  }
  return el('section', { class: `card turn-card${tone}` },
    el('p', { class: 'card__label' }, label),
    el('p', { class: 'card__text' }, text),
    el('p', { class: 'field__hint' }, why),
    action);
}

// ----- Rosters and the riders to bring in -----

function rosterList(player, v, mine) {
  const pts = (r) => state.points.get(r.key) || 0;
  const gone = leftRace(state.feed.stages);
  // Riders out of the race first, then by points.
  const riders = (v.rosters[player.uid] || []).slice()
    .sort((x, y) => (gone.has(y.key) ? 1 : 0) - (gone.has(x.key) ? 1 : 0) || pts(y) - pts(x) || x.name.localeCompare(y.name));
  return el('section', { class: 'card' },
    el('div', { class: 'roster__head' }, managerTag(player), el('span', { class: 'roster__count' }, `${riders.length} riders`)),
    el('ul', { class: 'swap-list' }, riders.map((rider) => {
      const chosen = state.out && state.out.key === rider.key;
      const left = gone.get(rider.key);
      return el('li', { class: chosen ? 'swap-list__chosen' : null },
        el('span', { class: 'swap-list__name' }, rider.name,
          left ? el('span', { class: 'swap-list__out' }, ` ${left.status} stage ${left.stage}`) : null),
        el('span', { class: 'roster__pts' }, String(pts(rider))),
        mine && v.canSwap
          ? el('button', {
            class: 'btn btn--small' + (chosen ? ' btn--dark' : ''), type: 'button', disabled: state.busy,
            onclick: () => {
              state.out = chosen ? null : rider;
              state.armed = null;
              paint();
              if (state.out) ui.incoming.scrollIntoView({ block: 'start', behavior: 'smooth' });
            },
          }, chosen ? 'Cancel' : (v.mode === 'injury' ? 'Injured' : 'Swap out'))
          : null);
    })));
}

function inButton(rider, v) {
  const key = riderKey(rider.name);
  const armed = state.armed === key;
  const label = v.mode === 'injury' ? (armed ? 'Send request' : 'Bring in') : (armed ? 'Confirm' : 'Swap in');
  const button = el('button', { class: 'btn btn--small' + (armed ? ' btn--primary' : ''), type: 'button', disabled: state.busy }, label);
  button.addEventListener('click', () => {
    if (state.armed === key) { (v.mode === 'injury' ? injurySwap : restSwap)(rider); return; }
    state.armed = key;
    paintIncoming(view());
  });
  return button;
}

function paintIncoming(v) {
  if (!state.out || !v.canSwap) { ui.incoming.hidden = true; return; }
  ui.incoming.hidden = false;
  render(ui.incomingTitle, v.mode === 'injury' ? `Bring in for ${state.out.name} (injured)` : `Bring in for ${state.out.name}`);
  const leftOut = leftOutKeys(state.league, state.draft);
  const query = riderKey(state.search);
  const injured = outOfRace(state.transfers);
  const gone = leftRace(state.feed.stages);
  const free = state.riders.filter((r) => !v.holders.has(r.key) && !leftOut.has(r.key) && !injured.has(r.key) && !gone.has(r.key));
  const matches = query ? free.filter((r) => r.key.includes(query) || (r.teamKey && r.teamKey.includes(query))) : free;
  const rows = matches.slice(0, query ? matches.length : 40).map((rider) => riderRow({
    name: rider.name, team: rider.team, pts: state.points.get(rider.key) || 0, action: inButton(rider, v),
  }));
  render(ui.incomingList,
    rows.length ? riderListHead(`${CAL.short} pts`) : null,
    rows.length ? el('ol', { class: 'rider-list' }, rows) : el('p', { class: 'field__hint' }, query ? 'No free riders match that search.' : 'No free riders on the start list.'));
}

function paintLog() {
  const moves = ((state.transfers && state.transfers.moves) || []).map((m, i) => ({ ...m, number: i + 1 })).reverse();
  render(ui.log, el('section', { class: 'card' },
    el('p', { class: 'card__label' }, 'Swaps so far'),
    moves.length
      ? el('ul', { class: 'pick-log' }, moves.map((m) => el('li', {},
        el('span', { class: 'pick-log__num' }, `S${m.afterStage}`),
        el('span', { class: `dot dot--${state.players[m.uid] && state.players[m.uid].slot === 1 ? 1 : 0}`, 'aria-hidden': 'true' }),
        el('span', { class: 'pick-log__name' }, `${m.inName} in, ${m.outName} out`),
        el('span', { class: 'pick-log__who' }, m.window === 'injury' ? 'Injury' : `Rest day ${m.window.slice(-1)}`))))
      : el('p', { class: 'field__hint' }, 'No swaps yet.')));
}

function paint() {
  if (!ui || state.transfers === undefined || !state.feed) return;
  // League points now (for who goes first on a rest day) and every rider's
  // points in the race so far.
  const owners = state.league.memberIds;
  const data = computeGrandTour({ owners, picks: state.draft.picks, moves: gtMoves(state.transfers), stages: state.feed.stages });
  state.totals = data.totals;
  state.points = gtRiderPoints(state.feed.stages);
  state.riders.sort((x, y) => (state.points.get(y.key) || 0) - (state.points.get(x.key) || 0) || x.order - y.order);
  const v = view();
  if (state.out && (!v.holders.has(state.out.key) || v.holders.get(state.out.key).uid !== state.user.uid)) state.out = null;
  paintStatus(v);
  const me = state.players[state.user.uid];
  const other = friendOf(state.user.uid);
  render(ui.mine, rosterList(me, v, true));
  render(ui.theirs, other ? rosterList(other, v, false) : null);
  paintIncoming(v);
  paintLog();
}

function head(league) {
  return el('div', { class: 'page-head' },
    el('div', {},
      el('p', { class: 'eyebrow' }, `${league.season || 2027} ${CAL.name} · ${league.name}`),
      el('h1', { class: 'title' }, 'Swaps')));
}

function build() {
  const problems = el('div');
  const status = el('div', { class: 'stack' });
  const mine = el('div');
  const theirs = el('div');
  const log = el('div');
  const search = el('input', { class: 'input', type: 'search', placeholder: 'Search a rider or team', 'aria-label': 'Search riders', autocomplete: 'off' });
  search.addEventListener('input', () => { state.search = search.value; state.armed = null; paintIncoming(view()); });
  const incomingTitle = el('p', { class: 'card__label' });
  const incomingList = el('div');
  const incoming = el('section', { class: 'card swap-incoming', hidden: true }, incomingTitle, search, incomingList);
  ui = { problems, status, mine, theirs, log, search, incoming, incomingTitle, incomingList };
  render(app, problems, head(state.league), status,
    el('div', { class: 'dash-grid' },
      el('div', { class: 'stack' }, incoming, mine),
      el('div', { class: 'stack' }, theirs, log)));
}

async function open(user) {
  render(app, loading('Loading swaps'));
  try {
    const league = await getLeague(leagueId);
    if (!league || !league.games || !league.games[GAME]) {
      render(app, notice('This league does not exist, does not play this race, or you are not one of its two players.'),
        el('a', { class: 'btn', href: 'index.html' }, 'Your leagues'));
      return;
    }
    leagueNav(league, user.uid, 'transfers', { game: GAME });
    const draft = league.memberIds.length === 2 ? await getDraft(league.id, GAME) : null;
    if (!draft || draft.status !== 'done') {
      render(app, head(league), el('section', { class: 'card' },
        el('p', { class: 'card__label' }, 'Draft first'),
        el('p', { class: 'card__text' }, `Swaps open once the ${CAL.short} draft is complete.`),
        el('a', { class: 'btn btn--primary', href: draftHref }, 'Go to the draft room')));
      return;
    }
    Object.assign(state, { user, league, draft, transfers: undefined, feed: null });
    state.players = Object.fromEntries(describeLeague(league, user.uid).players.map((p) => [p.uid, p]));
    build();
    loadGtFeed(GAME).then((feed) => {
      state.feed = feed;
      // The start list, plus anyone in the results it missed (start lists
      // published before the race can be incomplete).
      const listed = feed.startlist.map((r, i) => ({ name: r.name, key: riderKey(r.name), team: r.team || '', teamKey: riderKey(r.team || ''), order: i }));
      const known = new Set(listed.map((r) => r.key));
      for (const st of feed.stages) {
        for (const n of [...(st.results || []), ...(st.gc || [])]) {
          const k = riderKey(n);
          if (n && !known.has(k)) { known.add(k); listed.push({ name: n, key: k, team: '', teamKey: '', order: listed.length }); }
        }
      }
      state.riders = listed;
      paint();
    }, (error) => { console.error(error); say('The start list and results could not be loaded. Reload to try again.'); });
    if (stopWatching) stopWatching();
    stopWatching = watchTransfers(league.id, GAME,
      (transfers) => { state.transfers = transfers; paint(); },
      (error) => say(friendlyError(error) || 'Lost the connection. Reload the page.'));
  } catch (error) {
    render(app, notice(friendlyError(error) || 'Could not load swaps.',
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
    render(app, signInCard('Sign in to see swaps.'));
  }
});
