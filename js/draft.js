// Annual draft room. Both players see the same draft, live. A pick can be
// made whenever it is your turn, so the draft works with both players online
// together or spread over a few days.
import { watchUser } from './firebase.js';
import {
  getLeague, watchDraft, flipForFirstPick, startDraft, makePick, requestUndo, clearUndo, approveUndo,
} from './data.js';
import { loadRiderPool } from './feed.js';
import { describeLeague, excludedRiders, SEASON } from './league-model.js';
import { describeDraft, riderKey, pickerFor, PICKS_EACH, closeRiders } from './draft-model.js';
import { nudgeMessage, smsHref } from './nudge-model.js';
import {
  el, render, loading, notice, friendlyError, mountShell, showUser, signInCard, managerTag,
  riderRow, riderListHead, leagueNav, setTabBadge,
} from './ui.js';

const GAME = 'annual';
const GAME_NAME = 'Annual League';
const app = document.getElementById('app');
const leagueId = new URLSearchParams(location.search).get('league');
const leagueHref = `league.html?id=${encodeURIComponent(leagueId || '')}`;
const dashboardHref = `annual.html?league=${encodeURIComponent(leagueId || '')}`;
mountShell();

const state = {
  user: null,
  league: null,
  players: {},      // uid -> { uid, name, slot }
  draft: undefined, // undefined = not loaded yet, null = no coin flip yet
  pool: [],
  poolError: false,
  search: '',
  tab: 'riders',
  armed: null,      // key of the rider whose Draft button was tapped once
  busy: false,
  showAll: false,
  ptsByKey: new Map(), // rider key -> last season's points
  poolYear: '',        // the season those points are from, e.g. '2026'
  statusInView: true,  // whether the big pick banner is on screen
  copiedUntil: 0,      // the nudge button says "Copied" until then
  team: '',            // team filter: '' = all teams
  onlyShortlist: false,
  shortlist: new Set(), // rider keys starred to keep an eye on (this browser only)
  forceTyped: false,   // the player chose to draft a typed name despite close matches
};

// The shortlist lives in this browser only, per league: a light convenience,
// not league data. Storage can be missing or full, so every use is guarded.
const SHORTLIST_KEY = `velodraft-shortlist-${leagueId}`;
function loadShortlist() {
  try {
    const saved = JSON.parse(localStorage.getItem(SHORTLIST_KEY) || '[]');
    return new Set(Array.isArray(saved) ? saved : []);
  } catch (error) {
    return new Set();
  }
}
function saveShortlist() {
  try {
    localStorage.setItem(SHORTLIST_KEY, JSON.stringify([...state.shortlist]));
  } catch (error) {
    // Not saved: it still works until the page is closed.
  }
}
function toggleShortlist(key) {
  if (state.shortlist.has(key)) state.shortlist.delete(key);
  else state.shortlist.add(key);
  saveShortlist();
  paintRiders(view());
}

function starButton(rider) {
  const on = state.shortlist.has(rider.key);
  return el('button', {
    class: 'star' + (on ? ' star--on' : ''),
    type: 'button',
    'aria-pressed': String(on),
    'aria-label': `${on ? 'Remove' : 'Add'} ${rider.name} ${on ? 'from' : 'to'} your shortlist`,
    title: on ? 'On your shortlist' : 'Add to your shortlist',
    onclick: () => toggleShortlist(rider.key),
  }, el('span', { 'aria-hidden': 'true' }, on ? '★' : '☆'));
}
let stopWatching = null;
let ui = null;
const baseTitle = `Draft room · VeloDraft League`;

const nameOf = (uid) => (state.players[uid] ? state.players[uid].name : 'Player');
const otherUid = () => (state.league.memberIds || []).find((id) => id !== state.user.uid);
const view = () => describeDraft(state.draft || null, state.league, state.user.uid);

function say(message, good = false) {
  render(ui.problems, message ? notice(message, { good }) : null);
}

// ----- Actions -----

async function flip() {
  if (state.busy) return;
  state.busy = true; paint();
  try {
    await flipForFirstPick(state.league, GAME, state.user);
    say(null);
  } catch (error) {
    say(friendlyError(error) || 'Could not flip the coin.');
  } finally {
    state.busy = false; paint();
  }
}

async function start() {
  if (state.busy) return;
  state.busy = true; paint();
  try {
    await startDraft(state.league.id, GAME);
    say(null);
  } catch (error) {
    say(friendlyError(error) || 'Could not start the draft.');
  } finally {
    state.busy = false; paint();
  }
}

async function draftRider(rider) {
  if (state.busy) return;
  state.busy = true; state.armed = null; paint();
  try {
    await makePick(state.league, GAME, state.user, rider);
    state.search = '';
    ui.search.value = '';
    say(null);
  } catch (error) {
    say(error && error.code === 'draft/not-allowed' ? error.message : (friendlyError(error) || 'Could not make that pick.'));
  } finally {
    state.busy = false; paint();
  }
}

// Runs one of the undo actions and reports any problem.
async function undoAction(action, fallback) {
  if (state.busy) return;
  state.busy = true; paint();
  try {
    await action();
    say(null);
  } catch (error) {
    say(error && error.code === 'draft/not-allowed' ? error.message : (friendlyError(error) || fallback));
  } finally {
    state.busy = false; paint();
  }
}
const askUndo = () => undoAction(() => requestUndo(state.league.id, GAME, state.user), 'Could not ask for an undo.');
const cancelUndo = () => undoAction(() => clearUndo(state.league.id, GAME), 'Could not update the undo request.');
const acceptUndo = () => undoAction(() => approveUndo(state.league.id, GAME, state.user), 'Could not undo the pick.');

// First tap arms the button ("Confirm"), second tap drafts. Stops mis-taps.
function draftButton(rider, v) {
  const key = riderKey(rider.name);
  const armed = state.armed === key;
  const button = el('button', {
    class: 'btn btn--small' + (armed ? ' btn--primary' : ''),
    type: 'button',
    disabled: !v.canPick || state.busy,
  }, armed ? 'Confirm' : 'Draft');
  button.addEventListener('click', () => {
    if (state.armed === key) { draftRider(rider); return; }
    state.armed = key;
    paintRiders(view());
  });
  return button;
}

// ----- Painting -----

// "#9 You · #10 Tanner · #11 You": who picks after the current pick.
function nextTurns(v, count = 3) {
  const out = [];
  for (let n = v.made + 1; n < v.total && out.length < count; n += 1) {
    const uid = pickerFor(n, v.firstUid, state.league.memberIds);
    out.push(`#${n + 1} ${uid === state.user.uid ? 'You' : nameOf(uid)}`);
  }
  return out.join(' · ');
}

// "Nudge Tanner": on a phone it opens the messages app with a note and the
// draft link; on a computer it copies the note to paste wherever you talk.
const onPhone = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const draftUrl = () => `${location.origin}${location.pathname}?league=${encodeURIComponent(leagueId)}`;

function nudgeButton(kind, v) {
  const rival = nameOf(otherUid());
  const label = `Nudge ${rival}`;
  const body = nudgeMessage({
    kind, rival, me: nameOf(state.user.uid), pick: v.made + 1, total: v.total, url: draftUrl(),
  });
  if (onPhone()) {
    return el('a', { class: 'btn btn--small nudge', href: smsHref(body), title: `Text ${rival} a link to the draft` }, label);
  }
  // The page repaints on every change, so "Copied" is kept in state.
  const copied = Date.now() < state.copiedUntil;
  const button = el('button', { class: 'btn btn--small nudge', type: 'button', title: `Copies a message for ${rival} with the draft link` },
    copied ? `Copied: send it to ${rival}` : label);
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(body);
    } catch (error) {
      say(`Send this to ${rival}: ${body}`);
      return;
    }
    state.copiedUntil = Date.now() + 5000;
    paint();
    setTimeout(() => { if (Date.now() >= state.copiedUntil) paint(); }, 5100);
  });
  return button;
}

function turnText(v) {
  if (v.undo) return 'Paused · undo requested';
  return v.myTurn ? 'Your pick' : `Waiting for ${nameOf(v.onClock)}`;
}

// The slim bar pinned under the header once the big banner scrolls away, so
// whose turn it is stays in view while browsing the rider list.
function paintTurnbar(v) {
  const live = v.status === 'live';
  ui.turnbar.classList.toggle('turnbar--shown', live && !state.statusInView);
  ui.turnbar.classList.toggle('turnbar--mine', live && v.canPick);
  if (!live) { render(ui.turnbar); return; }
  const next = nextTurns(v, 2);
  render(ui.turnbar, el('div', { class: 'turnbar__row' },
    el('span', { class: 'turnbar__pick' }, `Pick ${v.made + 1}/${v.total}`),
    el('span', { class: 'turnbar__state' }, turnText(v)),
    next ? el('span', { class: 'turnbar__next' }, `Then ${next}`) : null));
}

function paintStatus(v) {
  if (v.status === 'live') {
    const pickNumber = v.made + 1;
    document.title = (v.canPick ? '● Your pick · ' : '') + baseTitle;
    render(ui.status, el('section', { class: 'draft-status' + (v.canPick ? ' draft-status--mine' : '') },
      el('div', {},
        el('p', { class: 'hero__label' }, `${GAME_NAME} draft`),
        el('p', { class: 'draft-status__pick' }, `Pick ${pickNumber} of ${v.total}`)),
      el('div', { class: 'draft-status__turn' },
        v.undo
          ? el('span', { class: 'draft-status__waiting' }, 'Paused · undo requested')
          : (v.myTurn
            ? el('span', { class: 'status status--pending' }, 'Your pick')
            : el('span', { class: 'draft-status__waiting' }, `Waiting for ${nameOf(v.onClock)}`)),
        !v.undo && !v.myTurn ? nudgeButton('pick', v) : null),
      el('div', { class: 'draft-status__bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(v.total), 'aria-valuenow': String(v.made) },
        el('span', { style: `width:${(v.made / v.total) * 100}%` })),
      v.made + 1 < v.total ? el('p', { class: 'draft-status__next' }, `Next: ${nextTurns(v)}`) : null));
    return;
  }
  document.title = baseTitle;
  if (v.status === 'done') {
    render(ui.status, el('section', { class: 'draft-status' },
      el('div', {},
        el('p', { class: 'hero__label' }, `${GAME_NAME} draft`),
        el('p', { class: 'draft-status__pick' }, 'Draft complete')),
      el('div', { class: 'draft-status__turn' },
        el('a', { class: 'btn btn--primary', href: dashboardHref }, 'Open the dashboard'))));
    return;
  }
  render(ui.status);
}

// The banner shown to both players while an undo request is open.
function paintUndo(v) {
  if (!v.undo) { render(ui.undo); return; }
  const pick = v.undo.pick;
  const what = `pick #${pick.overall}, ${pick.name} (${nameOf(pick.uid)})`;
  if (v.undo.mine) {
    render(ui.undo, el('div', { class: 'notice notice--ask', role: 'status' },
      el('span', { class: 'notice__text' }, `You asked to undo ${what}. Waiting for ${nameOf(otherUid())} to answer. No picks can be made until then.`),
      nudgeButton('undo', v),
      el('button', { class: 'btn btn--small', type: 'button', disabled: state.busy, onclick: cancelUndo }, 'Cancel request')));
    return;
  }
  render(ui.undo, el('div', { class: 'notice notice--ask', role: 'alert' },
    el('span', { class: 'notice__text' }, `${nameOf(v.undo.by)} asked to undo ${what}. If you approve, that pick is removed and made again.`),
    el('button', { class: 'btn btn--small btn--primary', type: 'button', disabled: state.busy, onclick: acceptUndo }, 'Approve'),
    el('button', { class: 'btn btn--small', type: 'button', disabled: state.busy, onclick: cancelUndo }, 'Decline')));
}

function paintLobby(v) {
  if (v.status === 'live' || v.status === 'done') { render(ui.lobby); return; }
  const each = PICKS_EACH[GAME];
  const order = el('p', { class: 'card__text' },
    `Whoever picks first takes one rider, the other player takes the next two, then you alternate. ${each} riders each.`);
  const opponent = Object.values(state.players).find((p) => p.uid !== state.user.uid);

  if (state.league.memberIds.length < 2) {
    render(ui.lobby, el('section', { class: 'card' },
      el('p', { class: 'card__label' }, 'Not yet'),
      el('p', { class: 'card__text' }, 'The draft opens once your opponent has joined the league.'),
      el('a', { class: 'btn', href: leagueHref }, 'Back to the league')));
    return;
  }

  if (v.status === 'none') {
    render(ui.lobby, el('section', { class: 'card' },
      el('p', { class: 'card__label' }, 'Who picks first?'),
      order,
      el('p', { class: 'card__text' },
        `Flip a coin to decide. ${opponent ? opponent.name : 'Your opponent'} then starts the draft, or flips again.`),
      el('button', { class: 'btn btn--primary', type: 'button', disabled: state.busy, onclick: flip }, 'Flip a coin')));
    return;
  }

  // In the lobby with a coin-flip result.
  const result = el('p', { class: 'draft-flip' }, managerTag(state.players[v.firstUid], { large: true }),
    el('span', { class: 'draft-flip__text' }, 'picks first'));
  const actions = v.canStart
    ? el('div', { class: 'form-actions' },
      el('button', { class: 'btn btn--primary', type: 'button', disabled: state.busy, onclick: start }, 'Start the draft'),
      el('button', { class: 'btn', type: 'button', disabled: state.busy, onclick: flip }, 'Flip again'))
    : el('div', {},
      el('p', { class: 'card__text' },
        `Waiting for ${opponent ? opponent.name : 'your opponent'} to start the draft. They can also flip again.`),
      el('div', { class: 'form-actions' },
        nudgeButton('start', v),
        el('button', { class: 'btn btn--small', type: 'button', disabled: state.busy, onclick: flip }, 'Flip again')));
  render(ui.lobby, el('section', { class: 'card' },
    el('p', { class: 'card__label' }, `Coin flip by ${nameOf(v.flippedBy)}`),
    result, order, actions));
}

const winsNote = (wins) => (wins ? `${wins} ${wins === 1 ? 'win' : 'wins'}` : '');

function paintRiders(v) {
  if (v.status !== 'live') { render(ui.riders); return; }
  ui.shortToggle.setAttribute('aria-pressed', String(state.onlyShortlist));
  ui.shortToggle.textContent = `★ Shortlist${state.shortlist.size ? ` (${state.shortlist.size})` : ''}`;
  const query = riderKey(state.search);
  const leftOut = new Set(state.league.excluded || []);
  const open = state.pool.filter((r) => !v.taken.has(r.key)
    && (!state.team || r.team === state.team)
    && (!state.onlyShortlist || state.shortlist.has(r.key)));
  // A search finds riders by name, or a whole team by its name.
  const matches = query ? open.filter((r) => r.key.includes(query) || r.teamKey.includes(query)) : open;
  const limit = state.showAll || query ? matches.length : 60;
  const rows = matches.slice(0, limit).map((rider) => riderRow({
    rank: rider.rank, name: rider.name, team: rider.team, pts: rider.pts, note: winsNote(rider.wins),
    action: el('span', { class: 'rider-row__actions' }, starButton(rider), draftButton(rider, v)),
  }));

  const extras = [];
  if (matches.length > limit) {
    extras.push(el('button', { class: 'btn btn--small', type: 'button', onclick: () => { state.showAll = true; paintRiders(view()); } },
      `Show all ${matches.length} riders`));
  }
  // A rider who is not on the list can still be drafted by name.
  const typed = state.search.replace(/\s+/g, ' ').trim();
  const known = state.pool.some((r) => r.key === query);
  const isTeam = Boolean(query) && state.pool.some((r) => r.teamKey && r.teamKey.includes(query));
  if (leftOut.has(query)) {
    extras.push(el('p', { class: 'field__hint' }, `${excludedRiders(state.league).find((r) => r.key === query).name} is left out of this league.`));
  } else if (typed.length >= 3 && !known && !isTeam) {
    // Before offering a name that is not on the list, suggest listed riders
    // it is close to: a misspelt pick would never score.
    const close = matches.length || state.forceTyped ? [] : closeRiders(state.pool, typed);
    if (v.taken.has(query)) {
      extras.push(el('p', { class: 'field__hint' }, `${typed} has already been drafted.`));
    } else if (matches.length && !state.forceTyped) {
      extras.push(el('p', { class: 'field__hint' }, 'Pick from the list above, or type the full name to draft a rider who is not on it.'));
    } else if (close.length) {
      extras.push(el('div', { class: 'did-you-mean' },
        el('p', { class: 'field__hint' }, `No rider called “${typed}” on the list. Did you mean:`),
        el('div', { class: 'did-you-mean__list' }, close.map((r) => el('button', {
          class: 'btn btn--small', type: 'button',
          onclick: () => { state.search = r.name; ui.search.value = r.name; state.armed = null; paintRiders(view()); },
        }, v.taken.has(r.key) ? `${r.name} (drafted)` : r.name))),
        el('button', {
          class: 'link-button', type: 'button',
          onclick: () => { state.forceTyped = true; paintRiders(view()); },
        }, `None of these: draft “${typed}” as typed`)));
    } else {
      extras.push(el('div', { class: 'rider-row rider-row--custom' },
        el('span', { class: 'rider-row__main' },
          el('span', { class: 'rider-row__name' }, typed),
          el('span', { class: 'rider-row__meta' }, 'Not on the list. Spell the name as it appears in race results, or their points will not count.')),
        draftButton({ name: typed }, v)));
    }
  }
  if (!query && leftOut.size) {
    extras.push(el('p', { class: 'field__hint' }, `Left out of this league: ${excludedRiders(state.league).map((r) => r.name).join(', ')}.`));
  }
  if (!matches.length && !extras.length) {
    let empty = query ? 'No riders match that search.' : 'No riders left on the list.';
    if (!query && state.onlyShortlist) empty = state.shortlist.size ? 'Everyone on your shortlist has been drafted.' : 'Your shortlist is empty. Tap ☆ next to a rider to add them.';
    else if (!query && state.team) empty = `No riders left from ${state.team}.`;
    extras.push(el('p', { class: 'field__hint' }, empty));
  }
  if (state.poolError) {
    extras.unshift(el('p', { class: 'field__hint' }, 'The rider list could not be loaded. You can still draft riders by typing their names.'));
  }
  render(ui.riders,
    el('p', { class: 'draft-panel__note' }, v.undo
      ? 'Picks are paused until the undo request is answered.'
      : (v.myTurn ? 'Tap Draft, then Confirm.' : `You can browse while ${nameOf(v.onClock)} picks.`)),
    rows.length ? riderListHead(state.poolYear ? `${state.poolYear} pts` : 'Points') : null,
    el('ol', { class: 'rider-list' }, rows),
    extras.length ? el('div', { class: 'rider-extras' }, extras) : null);
}

function paintRosters(v) {
  if (v.status !== 'live' && v.status !== 'done') { render(ui.rosters); return; }
  const each = PICKS_EACH[GAME];
  // Last season's points, so both players can see how their rosters compare.
  const ptsOf = (pick) => state.ptsByKey.get(riderKey(pick.name)) || 0;
  const year = state.poolYear || 'last season';
  const columns = Object.values(state.players).sort((a, b) => a.slot - b.slot).map((player) => {
    const picks = v.rosters[player.uid] || [];
    const total = picks.reduce((sum, pick) => sum + ptsOf(pick), 0);
    const items = [];
    picks.forEach((pick) => {
      if (pick.slot % 5 === 1) {
        const group = picks.slice(pick.slot - 1, pick.slot + 4);
        items.push(el('li', { class: 'roster__group' },
          el('span', {}, `Picks ${pick.slot}–${pick.slot + 4}`),
          el('span', {}, String(group.reduce((sum, p) => sum + ptsOf(p), 0)))));
      }
      items.push(el('li', {},
        el('span', { class: 'roster__slot' }, String(pick.slot)),
        el('span', { class: 'roster__name' }, pick.name),
        el('span', { class: 'roster__pts' }, ptsOf(pick) ? String(ptsOf(pick)) : '–')));
    });
    return el('div', { class: 'roster' },
      el('div', { class: 'roster__head' }, managerTag(player), el('span', { class: 'roster__count' }, `${picks.length}/${each}`)),
      el('p', { class: 'roster__total' }, el('strong', {}, String(total)), ` pts in ${year}`),
      picks.length
        ? el('ol', { class: 'roster__list' }, items)
        : el('p', { class: 'field__hint' }, 'No picks yet.'));
  });
  render(ui.rosters, el('div', { class: 'roster-grid' }, columns));
}

function paintLog(v) {
  if (v.status !== 'live' && v.status !== 'done') { render(ui.log); return; }
  render(ui.log, v.log.length
    ? el('ol', { class: 'pick-log' }, v.log.map((pick) => el('li', {},
      el('span', { class: 'pick-log__num' }, `#${pick.overall}`),
      el('span', { class: `dot dot--${state.players[pick.uid] && state.players[pick.uid].slot === 1 ? 1 : 0}`, 'aria-hidden': 'true' }),
      el('span', { class: 'pick-log__name' }, pick.name),
      el('span', { class: 'pick-log__who' }, nameOf(pick.uid)))))
    : el('p', { class: 'field__hint' }, 'Picks will appear here.'),
  v.canAskUndo
    ? el('p', { class: 'field__hint' },
      el('button', { class: 'btn btn--quiet btn--small', type: 'button', disabled: state.busy, onclick: askUndo }, 'Ask to undo the last pick'))
    : null);
}

function paint() {
  if (!ui || state.draft === undefined) return;
  const v = view();
  const running = v.status === 'live' || v.status === 'done';
  ui.board.hidden = !running;
  ui.board.dataset.tab = v.status === 'done' && state.tab === 'riders' ? 'rosters' : state.tab;
  ui.board.dataset.status = v.status;
  for (const [tab, button] of Object.entries(ui.tabs)) {
    button.setAttribute('aria-pressed', String(ui.board.dataset.tab === tab));
    button.hidden = tab === 'riders' && v.status === 'done';
  }
  paintStatus(v);
  paintTurnbar(v);
  setTabBadge('draft', v.status === 'live' && (v.canPick || (v.undo && !v.undo.mine)) ? (v.canPick ? 'Your pick' : 'Undo?') : null);
  paintUndo(v);
  paintLobby(v);
  paintRiders(v);
  paintRosters(v);
  paintLog(v);
}

// ----- Setup -----

function build() {
  const problems = el('div');
  const status = el('div');
  const undo = el('div');
  const lobby = el('div');
  const search = el('input', {
    class: 'input', type: 'search', placeholder: 'Search a rider or team',
    'aria-label': 'Search riders', autocomplete: 'off',
  });
  search.addEventListener('input', () => {
    state.search = search.value; state.armed = null; state.forceTyped = false; paintRiders(view());
  });
  // Filters: one team, or just your shortlist.
  const teamFilter = el('select', { class: 'input input--select', 'aria-label': 'Filter by team' },
    el('option', { value: '' }, 'All teams'));
  teamFilter.addEventListener('change', () => { state.team = teamFilter.value; state.armed = null; paintRiders(view()); });
  const shortToggle = el('button', { class: 'btn btn--small filter-toggle', type: 'button', 'aria-pressed': 'false' }, '★ Shortlist');
  shortToggle.addEventListener('click', () => {
    state.onlyShortlist = !state.onlyShortlist;
    state.armed = null;
    paintRiders(view());
  });
  const filters = el('div', { class: 'draft-filters' }, teamFilter, shortToggle);
  const riders = el('div');
  const rosters = el('div');
  const log = el('div');
  const tabs = {};
  const tabBar = el('div', { class: 'draft-tabs', role: 'group', 'aria-label': 'Draft views' },
    [['riders', 'Riders'], ['rosters', 'Rosters'], ['log', 'Picks']].map(([id, label]) => {
      const button = el('button', { class: 'draft-tabs__tab', type: 'button' }, label);
      button.addEventListener('click', () => { state.tab = id; paint(); });
      tabs[id] = button;
      return button;
    }));
  const board = el('div', { class: 'draft-board', hidden: true },
    tabBar,
    el('section', { class: 'card draft-panel draft-panel--riders' },
      el('p', { class: 'card__label' }, 'Available riders'), search, filters, riders),
    el('div', { class: 'draft-side' },
      el('section', { class: 'card draft-panel draft-panel--rosters' },
        el('p', { class: 'card__label' }, 'Rosters'), rosters),
      el('section', { class: 'card draft-panel draft-panel--log' },
        el('p', { class: 'card__label' }, 'Picks so far'), log)));
  const turnbar = el('div', { class: 'turnbar', 'aria-hidden': 'true' });
  ui = { problems, status, undo, lobby, search, teamFilter, shortToggle, riders, rosters, log, board, tabs, turnbar };
  state.shortlist = loadShortlist();

  render(app,
    problems,
    el('div', { class: 'page-head' },
      el('div', {},
        el('p', { class: 'eyebrow' }, `${state.league.season || SEASON} ${GAME_NAME} · ${state.league.name}`),
        el('h1', { class: 'title' }, 'Draft room'))),
    status, undo, lobby, board, turnbar);

  // Show the pinned bar only once the big banner has scrolled out of view.
  if (typeof IntersectionObserver === 'function') {
    const headerHeight = () => parseInt(getComputedStyle(document.documentElement).getPropertyValue('--header-h'), 10) || 60;
    const watcher = new IntersectionObserver(([entry]) => {
      state.statusInView = entry.isIntersecting;
      if (state.draft !== undefined) paintTurnbar(view());
    }, { rootMargin: `-${headerHeight()}px 0px 0px 0px` });
    watcher.observe(status);
  }
}

async function open(user) {
  render(app, loading('Opening the draft room'));
  try {
    const league = await getLeague(leagueId);
    if (!league) {
      render(app,
        notice('This league does not exist, or you are not one of its two players.'),
        el('a', { class: 'btn', href: 'index.html' }, 'Your leagues'));
      return;
    }
    if (!league.games || !league.games[GAME]) {
      render(app, notice(`This league does not play the ${GAME_NAME}.`), el('a', { class: 'btn', href: leagueHref }, 'Back to the league'));
      return;
    }
    state.user = user;
    state.league = league;
    leagueNav(league, user.uid, 'draft');
    state.players = Object.fromEntries(describeLeague(league, user.uid).players.map((p) => [p.uid, p]));
    state.draft = undefined;
    build();

    loadRiderPool()
      .then((pool) => {
        // Riders the league left out are dropped before ranking.
        const leftOut = new Set(league.excluded || []);
        state.pool = pool.riders
          .map((r) => ({ ...r, key: riderKey(r.name), teamKey: riderKey(r.team || '') }))
          .filter((r) => !leftOut.has(r.key))
          .map((r, i) => ({ ...r, rank: i + 1 }));
        state.ptsByKey = new Map(state.pool.map((r) => [r.key, r.pts || 0]));
        state.poolYear = ((pool.basedOn || '').match(/\d{4}/) || [''])[0];
        const teams = [...new Set(state.pool.map((r) => r.team).filter(Boolean))].sort((a, b) => a.localeCompare(b));
        render(ui.teamFilter, el('option', { value: '' }, 'All teams'), teams.map((t) => el('option', { value: t }, t)));
        paint();
      })
      .catch((error) => { console.error(error); state.poolError = true; paint(); });

    if (stopWatching) stopWatching();
    stopWatching = watchDraft(league.id, GAME,
      (draft) => { state.draft = draft; paint(); },
      (error) => say(friendlyError(error) || 'Lost the connection to the draft. Reload the page.'));
  } catch (error) {
    render(app, notice(friendlyError(error) || 'Could not open the draft room.',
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
    render(app, signInCard('Sign in to open the draft room.'));
  }
});
