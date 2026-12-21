// Draft room for the Annual League (draft.html?league=ID) and the Grand
// Tours (draft.html?league=ID&game=giro). Both players see the same draft,
// live. A pick can be made whenever it is your turn, so the draft works with
// both players online together or spread over a few days. A Grand Tour draft
// is made from the race's start list, in the three days before stage 1.
import { watchUser } from './firebase.js';
import {
  getLeague, watchDraft, saveDraftSetup, startDraft, makePick, requestUndo, clearUndo, approveUndo,
} from './data.js';
import { loadRiderPool, loadGtFeed } from './feed.js';
import { uciPool, loadRiderStatus, statusFor } from './uci-pool.js';
import { loadUciHistory, riderHistory } from './uci-history.js';
import { gtCalendar, draftWindowState, isGrandTour } from './gt-model.js';
import { dateRange, annualDraftOpen } from './season-model.js';
import { describeLeague, SEASON } from './league-model.js';
import {
  describeDraft, riderKey, pickerFor, PICKS_EACH, closeRiders, boardRounds, moveUp, DRAFT_LEAVE_OUT, leftOutKeys,
  DRAFT_ORDERS, DEFAULT_ORDER,
} from './draft-model.js';
import { nudgeMessage, smsHref } from './nudge-model.js';
import {
  el, render, loading, notice, friendlyError, mountShell, showUser, signInCard, managerTag,
  riderRow, riderListHead, leagueNav, setTabBadge, setYourMove, setNav, mainTabs,
} from './ui.js';

// Whole numbers with thousands separators: 63,775.
const num = (n) => Math.round(n || 0).toLocaleString('en-US');
const params = new URLSearchParams(location.search);
// The mock draft (mock.html): this same draft room against a bot, with no
// account. That page swaps the data layer for one that lives in the browser.
const MOCK = document.body.dataset.mock === '1';
const GAME = MOCK ? 'uci' : isGrandTour(params.get('game')) || params.get('game') === 'uci' ? params.get('game') : 'annual';
const IS_UCI = GAME === 'uci';
const IS_GT = !IS_UCI && GAME !== 'annual';
const CAL = IS_GT ? gtCalendar(GAME) : null;
const GAME_NAME = IS_GT ? CAL.name : (IS_UCI ? 'UCI Points League' : 'Annual League');
const app = document.getElementById('app');
const leagueId = MOCK ? 'mock' : params.get('league');
const leagueHref = MOCK ? 'index.html' : `league.html?id=${encodeURIComponent(leagueId || '')}`;
const dashboardHref = IS_GT
  ? `gt.html?league=${encodeURIComponent(leagueId || '')}&game=${GAME}`
  : `${IS_UCI ? 'uci' : 'annual'}.html?league=${encodeURIComponent(leagueId || '')}`;
mountShell();

const state = {
  user: null,
  league: null,
  players: {},      // uid -> { uid, name, slot }
  draft: undefined, // undefined = not loaded yet, null = no setup sent yet
  pool: [],
  poolError: false,
  poolLoaded: false,
  window: 'open',     // Grand Tours: 'soon', 'open' or 'closed' (see gt-model)
  search: '',
  tab: 'riders',
  armed: null,      // key of the rider whose Draft button was tapped once
  busy: false,
  showAll: false,
  ptsByKey: new Map(), // rider key -> last season's points
  poolYear: '',        // the season those points are from, e.g. '2026'
  infoFor: null,       // key of the rider whose UCI-by-season card is open
  history: null,       // recent seasons' UCI rankings, loaded on the first tap
  statusInView: true,  // whether the big pick banner is on screen
  copiedUntil: 0,      // the nudge button says "Copied" until then
  team: '',            // team filter: '' = all teams
  onlyShortlist: false,
  queue: [],          // rider keys you starred, in the order you want them (this browser only)
  big: false,          // the board fills the screen
  forceTyped: false,   // the player chose to draft a typed name despite close matches
  // The setup being chosen before it is first sent: who picks first, the
  // pick order and who is left out. Once sent, the draft holds it.
  setup: { firstUid: MOCK ? 'you' : null, order: DEFAULT_ORDER, excluded: [] },
  // The mock draft opens on one "Draft now" button; the setup choices show
  // only if the player asks to change them.
  mockSetupOpen: false,
};

// Your queue lives in this browser only, per league: a light convenience,
// not league data, and private to you. Storage can be missing or full, so
// every use is guarded. (Saved under the old "shortlist" key, so stars made
// before the queue had an order are kept.)
const QUEUE_KEY = `velodraft-shortlist-${leagueId}`;
function loadQueue() {
  try {
    const saved = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    return Array.isArray(saved) ? [...new Set(saved.filter((k) => typeof k === 'string'))] : [];
  } catch (error) {
    return [];
  }
}
function saveQueue() {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(state.queue));
  } catch (error) {
    // Not saved: it still works until the page is closed.
  }
}
const queued = (key) => state.queue.includes(key);
function toggleQueue(key) {
  state.queue = queued(key) ? state.queue.filter((k) => k !== key) : [...state.queue, key];
  saveQueue();
  paintRiders(view());
}
function raiseInQueue(key) {
  state.queue = moveUp(state.queue, key);
  saveQueue();
  paintRiders(view());
}
// Riders drafted by anyone drop off your queue.
function pruneQueue(v) {
  const left = state.queue.filter((k) => !v.taken.has(k));
  if (left.length !== state.queue.length) { state.queue = left; saveQueue(); }
}

function starButton(rider) {
  const on = queued(rider.key);
  return el('button', {
    class: 'star' + (on ? ' star--on' : ''),
    type: 'button',
    'aria-pressed': String(on),
    'aria-label': `${on ? 'Remove' : 'Add'} ${rider.name} ${on ? 'from' : 'to'} your queue`,
    title: on ? 'In your queue' : 'Add to your queue',
    onclick: () => toggleQueue(rider.key),
  }, el('span', { 'aria-hidden': 'true' }, on ? '★' : '☆'));
}
let stopWatching = null;
let ui = null;
const baseTitle = MOCK ? `Mock draft · VeloDraft League` : `Draft room · VeloDraft League`;

const nameOf = (uid) => (state.players[uid] ? state.players[uid].name : 'Player');
const otherUid = () => (state.league.memberIds || []).find((id) => id !== state.user.uid);
const view = () => describeDraft(state.draft || null, state.league, state.user.uid);

function say(message, good = false) {
  render(ui.problems, message ? notice(message, { good }) : null);
}

// ----- Actions -----

// The setup on screen: the draft's once it has been sent, else the one being
// chosen here.
function currentSetup() {
  const d = state.draft;
  if (d && d.status === 'lobby') return { firstUid: d.firstUid, order: d.order || 'one-two', excluded: d.excluded || [] };
  return state.setup;
}

// Before it is sent a change stays on this screen; in the lobby it is saved
// at once and makes you the one who proposed it.
async function changeSetup(change) {
  const next = { ...currentSetup(), ...change };
  if (!state.draft || state.draft.status !== 'lobby') { state.setup = next; paint(); return; }
  await sendSetup(next);
}

async function sendSetup(setup = currentSetup()) {
  if (state.busy) return;
  if (!setup.firstUid) { say('Choose who picks first.'); return; }
  state.busy = true; paint();
  try {
    await saveDraftSetup(state.league, GAME, state.user, setup);
    say(null);
  } catch (error) {
    say(friendlyError(error) || 'Could not save the draft setup.');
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
  // A typed name can't bring back a retired rider: he would never score.
  if (IS_UCI) {
    const gone = statusFor((await loadRiderStatus()).retired, rider.name);
    if (gone) { state.armed = null; say(`${gone.name} can't be drafted: ${gone.note.toLowerCase().replace(/\.$/, '')}, so he won't score any 2027 points.`); paint(); return; }
  }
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
    const uid = pickerFor(n, v.firstUid, state.league.memberIds, v.order);
    out.push(`#${n + 1} ${uid === state.user.uid ? 'You' : nameOf(uid)}`);
  }
  return out.join(' · ');
}

// "Nudge Tanner": on a phone it opens the messages app with a note and the
// draft link; on a computer it copies the note to paste wherever you talk.
const onPhone = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const draftUrl = () => `${location.origin}${location.pathname}?league=${encodeURIComponent(leagueId)}`;

function nudgeButton(kind, v) {
  if (MOCK) return null;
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
        !v.undo && !v.myTurn ? nudgeButton('pick', v) : null,
        // The mock draft can be finished in one go: your starred riders first,
        // then the best left on last season's points.
        MOCK && !v.undo && typeof window.vdMockAutoFinish === 'function'
          ? el('button', {
            class: 'btn btn--small', type: 'button', disabled: state.busy,
            onclick: async () => {
              state.busy = true; paint();
              try { await window.vdMockAutoFinish(state.queue); } finally { state.busy = false; paint(); }
            },
          }, 'Auto-finish') : null),
      el('div', { class: 'draft-status__bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(v.total), 'aria-valuenow': String(v.made) },
        el('span', { style: `width:${(v.made / v.total) * 100}%` })),
      v.made + 1 < v.total ? el('p', { class: 'draft-status__next' }, `Next: ${nextTurns(v)}`) : null));
    return;
  }
  document.title = baseTitle;
  if (v.status === 'done' && MOCK) {
    render(ui.status, el('section', { class: 'draft-status draft-status--mine' },
      el('div', {},
        el('p', { class: 'hero__label' }, 'Mock draft complete'),
        el('p', { class: 'draft-status__pick' }, 'Now do it for real'),
        el('p', { class: 'card__text' }, 'Challenge a friend: same draft room, 30 riders each, and every 2027 UCI point counts.')),
      el('div', { class: 'draft-status__turn' },
        el('a', { class: 'btn btn--primary', href: 'mock-league.html' }, 'See your league'),
        el('a', { class: 'btn', href: 'create.html' }, 'Challenge a friend'),
        el('button', { class: 'btn', type: 'button', onclick: () => location.reload() }, 'Mock again'))));
    return;
  }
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

// The lobby: both players agree how the draft runs before it starts. One
// sets who picks first, the pick order and the draft list and sends it; the
// other starts the draft to agree, or changes it and sends it back.
function setupCard(v) {
  const setup = currentSetup();
  const players = Object.values(state.players).sort((a, b) => a.slot - b.slot);
  const busy = state.busy;
  const radio = (name, value, checked, onChange, ...label) => {
    const input = el('input', { type: 'radio', name, value, checked, disabled: busy });
    input.addEventListener('change', () => { if (input.checked) onChange(value); });
    return el('label', { class: 'choice' }, input, el('span', { class: 'choice__body' }, ...label));
  };
  const byLeague = new Set(state.league.excluded || []);
  const leaveOut = DRAFT_LEAVE_OUT.map((rider) => {
    const fixed = byLeague.has(rider.key);
    const on = fixed || setup.excluded.includes(rider.key);
    const box = el('input', { type: 'checkbox', name: 'leave-out', value: rider.key, checked: on, disabled: fixed || busy });
    box.addEventListener('change', () => {
      const next = new Set(setup.excluded);
      if (box.checked) next.add(rider.key); else next.delete(rider.key);
      changeSetup({ excluded: [...next] });
    });
    return el('label', { class: 'check' }, box,
      el('span', {},
        el('span', { class: 'check__name' }, `Leave out ${rider.name}`),
        el('span', { class: 'check__note' }, fixed
          ? 'Left out of this league when it was created.'
          : 'He scored far more than anyone last season, so whoever has him could start well ahead.')));
  });
  return el('section', { class: 'card draft-setup' },
    el('fieldset', { class: 'fieldset' },
      el('legend', {}, 'Who picks first?'),
      el('div', { class: 'choices choices--two' }, players.map((p) => radio('first', p.uid, setup.firstUid === p.uid,
        (uid) => changeSetup({ firstUid: uid }),
        el('span', { class: 'choice__name' }, p.uid === state.user.uid && !MOCK ? `${p.name} (you)` : p.name))))),
    el('fieldset', { class: 'fieldset' },
      el('legend', {}, 'Pick order'),
      el('div', { class: 'choices' }, DRAFT_ORDERS.map((o) => radio('order', o.id, setup.order === o.id,
        (id) => changeSetup({ order: id }),
        el('span', { class: 'choice__name' }, o.name),
        el('span', { class: 'choice__pattern' }, o.pattern),
        el('span', { class: 'choice__about' }, o.about))))),
    el('fieldset', { class: 'fieldset' },
      el('legend', {}, 'Draft list'),
      el('div', { class: 'checks' }, leaveOut)));
}

function paintLobby(v) {
  // A draft still going when its window closes can't be finished.
  if (state.window === 'closed' && v.status === 'live') {
    render(ui.lobby, el('section', { class: 'card' },
      el('p', { class: 'card__label' }, 'Draft closed'),
      el('p', { class: 'card__text' }, IS_GT
        ? `Stage 1 has started and the draft was not finished, so this league sits out the ${CAL.short}.`
        : 'Annual drafts closed after the last race of the season and this one was not finished.'),
      el('a', { class: 'btn', href: leagueHref }, 'Back to the league')));
    return;
  }
  if (v.status === 'live' || v.status === 'done') { render(ui.lobby); return; }
  const each = PICKS_EACH[GAME];
  const opponent = Object.values(state.players).find((p) => p.uid !== state.user.uid);
  const friend = opponent ? opponent.name : 'your friend';

  if (state.league.memberIds.length < 2) {
    render(ui.lobby, el('section', { class: 'card' },
      el('p', { class: 'card__label' }, 'Not yet'),
      el('p', { class: 'card__text' }, 'The draft opens once your friend has joined the league.'),
      el('a', { class: 'btn', href: leagueHref }, 'Back to the league')));
    return;
  }

  if (!IS_GT && state.window === 'closed') {
    render(ui.lobby, el('section', { class: 'card' },
      el('p', { class: 'card__label' }, 'Draft closed'),
      el('p', { class: 'card__text' }, 'Annual drafts closed after the last race of the season. The Grand Tours each have their own draft.'),
      el('a', { class: 'btn', href: leagueHref }, 'Back to the league')));
    return;
  }
  if (IS_GT && state.window !== 'open') {
    const when = dateRange(new Date(CAL.draftOpens).toISOString().slice(0, 10));
    render(ui.lobby, el('section', { class: 'card' },
      el('p', { class: 'card__label' }, state.window === 'soon' ? 'Not open yet' : 'Draft closed'),
      el('p', { class: 'card__text' }, state.window === 'soon'
        ? `The ${CAL.short} draft opens ${when}, three days before stage 1, once the start list is out. It closes when stage 1 starts on ${dateRange(CAL.start)}.`
        : `The ${CAL.short} draft closed when stage 1 started, so this league sits out the ${CAL.short}.`),
      el('a', { class: 'btn', href: leagueHref }, 'Back to the league')));
    return;
  }
  if (IS_GT && state.poolLoaded && !state.pool.length) {
    render(ui.lobby, el('section', { class: 'card' },
      el('p', { class: 'card__label' }, 'Waiting for the start list'),
      el('p', { class: 'card__text' }, `The ${CAL.short} draft opens as soon as the start list is published. Check back soon: it closes when stage 1 starts on ${dateRange(CAL.start)}.`),
      el('a', { class: 'btn', href: leagueHref }, 'Back to the league')));
    return;
  }

  // The mock draft starts in one tap: you pick first, snake order, nobody
  // left out. The setup is there for anyone who wants to change it.
  if (v.status === 'none' && MOCK && !state.mockSetupOpen) {
    render(ui.lobby, el('section', { class: 'card draft-agree--mine draft-quick' },
      el('p', { class: 'card__label' }, 'Mock draft'),
      el('h2', { class: 'card__title' }, `You against ${friend}`),
      el('p', { class: 'card__text' }, `${each} riders each, sorted by last season's UCI points. You pick first in a snake draft. Free, no account, nothing saved.`),
      el('div', { class: 'form-actions draft-quick__actions' },
        el('button', { class: 'btn btn--primary btn--big', type: 'button', disabled: state.busy, onclick: () => sendSetup() }, 'Draft now'),
        el('button', { class: 'btn', type: 'button', disabled: state.busy, onclick: () => { state.mockSetupOpen = true; paint(); } }, 'Change the setup'))));
    return;
  }

  let action;
  if (v.status === 'none' && MOCK) {
    action = el('section', { class: 'card draft-agree draft-agree--mine' },
      el('p', { class: 'card__label' }, 'Mock draft'),
      el('p', { class: 'card__text' }, `You against ${friend}, 30 riders each. Choose who picks first and the order, then start. Nothing is saved: reload to start over.`),
      el('button', { class: 'btn btn--primary', type: 'button', disabled: state.busy, onclick: () => sendSetup() }, 'Start the mock draft'));
  } else if (v.status === 'none') {
    action = el('section', { class: 'card draft-agree' },
      el('p', { class: 'card__label' }, 'Agree on the setup'),
      el('p', { class: 'card__text' }, `Choose the setup, then send it to ${friend}. They start the draft to agree, or change it and send it back.`),
      el('button', { class: 'btn btn--primary', type: 'button', disabled: state.busy, onclick: () => sendSetup() }, `Send to ${friend}`));
  } else if (v.canStart) {
    action = el('section', { class: 'card draft-agree draft-agree--mine' },
      el('p', { class: 'card__label' }, `${nameOf(v.flippedBy)} proposed this`),
      el('p', { class: 'card__text' }, `Start the draft to agree. Or change the setup, and it goes back to ${friend} to start.`),
      el('button', { class: 'btn btn--primary', type: 'button', disabled: state.busy, onclick: start }, 'Start the draft'));
  } else {
    action = el('section', { class: 'card draft-agree' },
      el('p', { class: 'card__label' }, 'Sent'),
      el('p', { class: 'card__text' }, `Waiting for ${friend} to start the draft. They can also change the setup and send it back.`),
      el('div', { class: 'form-actions' }, nudgeButton('start', v)));
  }
  render(ui.lobby, el('div', { class: 'draft-lobby' },
    setupCard(v),
    el('div', { class: 'stack' },
      action,
      el('section', { class: 'card' },
        el('p', { class: 'card__label' }, 'How the draft works'),
        el('ul', { class: 'fair-list draft-lobby__rules' },
          el('li', {}, IS_GT
            ? `${each} riders each, from the ${CAL.short} start list. Riders are sorted by last season's points.`
            : IS_UCI
              ? `${each} riders each, sorted by last season's UCI points. No add/drops: these are your riders for the whole season.`
              : `${each} riders each, from the same list. Riders are sorted by last season's points.`),
          IS_GT ? el('li', {}, `The draft closes when stage 1 starts on ${dateRange(CAL.start)}: finish it before then.`) : null,
          el('li', {}, 'Pick whenever it is your turn: you don’t both need to be online. A pick is final once you confirm it.'),
          el('li', {}, 'Star riders to build your queue, so you are ready when you are on the clock.'),
          el('li', {}, 'Undo the last pick only if your friend agrees.')),
        el('p', { class: 'field__hint' }, el('a', { href: IS_GT ? 'rules.html#format' : IS_UCI ? 'rules.html' : 'rules.html#season' }, 'All the rules'))))));
}


// Tapping a rider's name opens a card with his UCI points by season; tapping
// again closes it. The seasons load on the first tap.
function toggleInfo(key) {
  state.infoFor = state.infoFor === key ? null : key;
  if (state.infoFor && !state.history) {
    loadUciHistory().then((seasons) => { state.history = seasons; paintRiders(view()); });
  }
  paintRiders(view());
}

function historyCard(rider) {
  if (!state.history) return el('div', { class: 'rider-history' }, el('p', { class: 'rider-history__note' }, 'Loading…'));
  const rows = riderHistory(state.history, rider.name);
  if (!rows.length) return el('div', { class: 'rider-history' }, el('p', { class: 'rider-history__note' }, 'No past seasons on file yet.'));
  return el('div', { class: 'rider-history' },
    el('p', { class: 'rider-history__label' }, 'UCI points by season'),
    el('dl', { class: 'rider-history__list' }, rows.flatMap((r) => [
      el('dt', {}, String(r.season)),
      el('dd', {}, r.points === null
        ? el('span', { class: 'rider-history__none' }, `Outside the top ${r.listed}`)
        : [el('strong', {}, r.points.toLocaleString('en-US')), el('span', { class: 'rider-history__rank' }, ` pts · #${r.rank}`)]),
    ])));
}

function paintRiders(v) {
  if (v.status !== 'live') { render(ui.riders); return; }
  pruneQueue(v);
  ui.shortToggle.setAttribute('aria-pressed', String(state.onlyShortlist));
  ui.shortToggle.textContent = `★ My queue${state.queue.length ? ` (${state.queue.length})` : ''}`;
  const query = riderKey(state.search);
  const leftOut = leftOutKeys(state.league, state.draft);
  // Riders left out in the draft room drop out of the ranking too.
  const ranked = state.draft && (state.draft.excluded || []).length
    ? state.pool.filter((r) => !leftOut.has(r.key)).map((r, i) => ({ ...r, rank: i + 1 }))
    : state.pool;
  const open = ranked.filter((r) => !v.taken.has(r.key)
    && (!state.team || r.team === state.team)
    && (!state.onlyShortlist || queued(r.key)));
  // The queue view lists your riders in your order, numbered 1, 2, 3…
  if (state.onlyShortlist) open.sort((x, y) => state.queue.indexOf(x.key) - state.queue.indexOf(y.key));
  // A search finds riders by name, or a whole team by its name.
  const matches = query ? open.filter((r) => r.key.includes(query) || r.teamKey.includes(query)) : open;
  const limit = state.showAll || query ? matches.length : 60;
  const rows = matches.slice(0, limit).map((rider, i) => riderRow({
    rank: state.onlyShortlist ? i + 1 : rider.rank, name: rider.name, team: rider.team, pts: rider.pts,
    flag: rider.flag,
    onName: () => toggleInfo(rider.key),
    open: state.infoFor === rider.key,
    details: state.infoFor === rider.key ? historyCard(rider) : null,
    // A flagged rider (suspended, or no 2027 team) says why on the first tap.
    warning: rider.flag && state.armed === rider.key ? `${rider.flag.note} Tap Confirm to draft him anyway.` : '',
    action: el('span', { class: 'rider-row__actions' },
      state.onlyShortlist && !query
        ? el('button', {
          class: 'move-up', type: 'button', disabled: i === 0,
          'aria-label': `Move ${rider.name} up your queue`, title: 'Move up',
          onclick: () => raiseInQueue(rider.key),
        }, el('span', { 'aria-hidden': 'true' }, '↑'))
        : null,
      starButton(rider), draftButton(rider, v)),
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
  const retired = IS_UCI && state.riderStatus && typed.length >= 3 && !known ? statusFor(state.riderStatus.retired, typed) : null;
  if (leftOut.has(query)) {
    extras.push(el('p', { class: 'field__hint' }, `${DRAFT_LEAVE_OUT.find((r) => r.key === query).name} is left out of this draft.`));
  } else if (retired) {
    extras.push(el('p', { class: 'field__hint' }, `${retired.name} is not on the list: ${retired.note.charAt(0).toLowerCase()}${retired.note.slice(1).replace(/\.$/, '')}, so he won't score any 2027 points.`));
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
    extras.push(el('p', { class: 'field__hint' }, `Left out of this draft: ${DRAFT_LEAVE_OUT.filter((r) => leftOut.has(r.key)).map((r) => r.name).join(', ')}.`));
  }
  if (!matches.length && !extras.length) {
    let empty = query ? 'No riders match that search.' : 'No riders left on the list.';
    if (!query && state.onlyShortlist) empty = 'Your queue is empty. Tap ☆ next to a rider to add them. Only you can see it.';
    else if (!query && state.team) empty = `No riders left from ${state.team}.`;
    extras.push(el('p', { class: 'field__hint' }, empty));
  }
  if (state.poolError) {
    extras.unshift(el('p', { class: 'field__hint' }, 'The rider list could not be loaded. You can still draft riders by typing their names.'));
  }
  // When it is your turn, the top of your queue is one tap away.
  const top = state.queue.map((k) => state.pool.find((r) => r.key === k)).find((r) => r && !v.taken.has(r.key));
  const nextUp = v.canPick && top
    ? el('div', { class: 'queue-next' },
      el('span', { class: 'queue-next__text' }, 'Top of your queue: ', el('strong', {}, top.name)),
      draftButton(top, v))
    : null;
  render(ui.riders,
    nextUp,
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
          el('span', {}, num(group.reduce((sum, p) => sum + ptsOf(p), 0)))));
      }
      items.push(el('li', {},
        el('span', { class: 'roster__slot' }, String(pick.slot)),
        el('span', { class: 'roster__name' }, pick.name),
        el('span', { class: 'roster__pts' }, ptsOf(pick) ? num(ptsOf(pick)) : '–')));
    });
    return el('div', { class: 'roster' },
      el('div', { class: 'roster__head' }, managerTag(player), el('span', { class: 'roster__count' }, `${picks.length}/${each}`)),
      el('p', { class: 'roster__total' }, el('strong', {}, num(total)), ` pts in ${year}`),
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

// The board: every pick by round, the pick on the clock lit up. "Big
// screen" fills the screen with it, for a draft night around a TV.
function paintBoard(v) {
  if (v.status !== 'live' && v.status !== 'done') { render(ui.boardGrid); return; }
  const rounds = boardRounds(v, state.league.memberIds);
  // Columns in the same order as everywhere else (the league's first player
  // on the left), whoever happened to pick first.
  const slotOf = (c) => (state.players[c.uid] ? state.players[c.uid].slot : 0);
  rounds.forEach((r) => r.cells.sort((x, y) => slotOf(x) - slotOf(y)));
  const seats = rounds.length ? rounds[0].cells.map((c) => state.players[c.uid]) : [];
  const head = v.status === 'live'
    ? `Pick ${v.made + 1} of ${v.total} · ${nameOf(v.onClock)} on the clock`
    : `Draft complete · ${v.total} picks`;
  render(ui.boardHead,
    el('span', { class: 'board__clock' + (v.myTurn ? ' board__clock--you' : '') }, v.myTurn ? `Pick ${v.made + 1} of ${v.total} · Your pick` : head),
    el('span', { class: 'board__legend' }, seats.map((p) => managerTag(p))));
  const cell = (c) => {
    const player = state.players[c.uid];
    return el('div', {
      class: `board__cell board__cell--${player && player.slot === 1 ? 1 : 0}`
        + (c.pick ? ' board__cell--made' : '') + (c.onClock ? ' board__cell--clock' : ''),
      'aria-current': c.onClock ? 'true' : false,
    },
    el('span', { class: 'board__num' }, `#${c.overall}`),
    el('span', { class: 'board__name' }, c.pick ? c.pick.name : (c.onClock ? 'On the clock' : '')));
  };
  render(ui.boardGrid,
    rounds.map((r) => el('div', { class: 'board__row' },
      el('span', { class: 'board__round' }, String(r.round)), r.cells.map(cell))));
  const clock = ui.boardGrid.querySelector('.board__cell--clock');
  if (state.big && clock && clock.scrollIntoView) clock.scrollIntoView({ block: 'nearest' });
}

function setBig(on) {
  state.big = on;
  ui.boardPanel.classList.toggle('draft-panel--big', on);
  document.body.classList.toggle('board-big', on);
  ui.bigButton.textContent = on ? 'Close big screen' : 'Big screen';
  ui.bigButton.setAttribute('aria-pressed', String(on));
  try {
    if (on && ui.boardPanel.requestFullscreen && !document.fullscreenElement) ui.boardPanel.requestFullscreen().catch(() => {});
    if (!on && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  } catch (error) {
    // Full screen is a nice extra; the board still fills the window.
  }
  paintBoard(view());
}

document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && state.big && ui) setBig(false); });
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && state.big && ui) setBig(false); });

function paint() {
  if (!ui || state.draft === undefined) return;
  const v = view();
  if (state.window === 'closed' && v.status === 'live') {
    // Too late to finish: no picking, just say so.
    ui.board.hidden = true;
    ui.turnbar.hidden = true;
    render(ui.status);
    render(ui.undo);
    setTabBadge('draft', null);
    setYourMove(0);
    paintLobby(v);
    return;
  }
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
  setYourMove(v.status === 'live' && (v.canPick || (v.undo && !v.undo.mine)) ? 1 : 0);
  paintUndo(v);
  paintLobby(v);
  paintRiders(v);
  paintRosters(v);
  paintLog(v);
  paintBoard(v);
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
  // Filters: one team, or just your queue.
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
    [['riders', 'Riders'], ['board', 'Board'], ['rosters', 'Rosters'], ['log', 'Picks']].map(([id, label]) => {
      const button = el('button', { class: 'draft-tabs__tab', type: 'button' }, label);
      button.addEventListener('click', () => { state.tab = id; paint(); });
      tabs[id] = button;
      return button;
    }));
  const boardHead = el('div', { class: 'board__head' });
  const boardGrid = el('div', { class: 'board' });
  const bigButton = el('button', { class: 'btn btn--small', type: 'button', 'aria-pressed': 'false' }, 'Big screen');
  bigButton.addEventListener('click', () => setBig(!state.big));
  const boardPanel = el('section', { class: 'card draft-panel draft-panel--board' },
    el('div', { class: 'board__top' }, el('p', { class: 'card__label' }, 'Draft board'), bigButton),
    boardHead, boardGrid);
  const board = el('div', { class: 'draft-board', hidden: true },
    tabBar,
    el('section', { class: 'card draft-panel draft-panel--riders' },
      el('p', { class: 'card__label' }, 'Available riders'), search, filters, riders),
    el('div', { class: 'draft-side' },
      el('section', { class: 'card draft-panel draft-panel--rosters' },
        el('p', { class: 'card__label' }, 'Rosters'), rosters),
      el('section', { class: 'card draft-panel draft-panel--log' },
        el('p', { class: 'card__label' }, 'Picks so far'), log)),
    boardPanel);
  const turnbar = el('div', { class: 'turnbar', 'aria-hidden': 'true' });
  ui = { problems, status, undo, lobby, search, teamFilter, shortToggle, riders, rosters, log, board, tabs, turnbar, boardPanel, boardHead, boardGrid, bigButton };
  state.queue = loadQueue();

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

// A Grand Tour's riders: its start list, ranked by last season's points (from
// the Annual rider pool). Riders who scored nothing keep the start list order.
async function gtPool() {
  const [feed, annual] = await Promise.all([loadGtFeed(GAME), loadRiderPool().catch(() => null)]);
  const scored = new Map(((annual && annual.riders) || []).map((r) => [riderKey(r.name), r]));
  const riders = feed.startlist.map((r, i) => {
    const s = scored.get(riderKey(r.name));
    return { name: r.name, team: r.team || (s && s.team) || '', pts: (s && s.pts) || 0, wins: (s && s.wins) || 0, order: i };
  }).sort((a, b) => b.pts - a.pts || a.order - b.order);
  return { basedOn: annual ? annual.basedOn : '', riders };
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
    if (MOCK) setNav({ segments: [], matchup: null, note: '', tabs: mainTabs('mock') });
    else leagueNav(league, user.uid, 'draft', { game: GAME });
    state.window = IS_GT ? draftWindowState(GAME) : (IS_UCI || annualDraftOpen() ? 'open' : 'closed');
    state.players = Object.fromEntries(describeLeague(league, user.uid).players.map((p) => [p.uid, p]));
    state.draft = undefined;
    if (IS_UCI) loadRiderStatus().then((s) => { state.riderStatus = s; if (ui) paint(); });
    build();

    (IS_GT ? gtPool() : IS_UCI ? uciPool() : loadRiderPool())
      .then((pool) => {
        state.poolLoaded = true;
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
      .catch((error) => { console.error(error); state.poolError = true; state.poolLoaded = true; paint(); });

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
  showUser(MOCK ? null : user);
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
