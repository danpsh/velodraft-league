// League home: the invite link while the second spot is open, then the
// league's Grand Tours (dates, draft openings, countdown), your next step,
// the score, the latest chat, and the season-long league if it plays one.
import { draftWindowState } from './gt-model.js';
import { watchUser } from './firebase.js';
import { getLeague, deleteLeague, getDraft, getTransfers, watchMessages, watchLeague, watchDraft, addGame } from './data.js';
import { addableGames } from './game-offer.js';
import { loadRaceCalendar } from './feed.js';
import { describeLeague, inviteUrl, excludedSummary, SEASON } from './league-model.js';
import { leagueGlance, gtGlance, currentGrandTour } from './glance-model.js';
import { loadRaceResults } from './league-results.js';
import { seasonMoment, shortName, dateRange, leagueGrandTours, GRAND_TOURS } from './season-model.js';
import { deadlineCard } from './pitch.js';
import { describeDraft } from './draft-model.js';
import { loadUciRanking } from './feed.js';
import { scoreUci, fmtPoints } from './uci-engine.js';
import {
  el, render, loading, notice, friendlyError, mountShell, showUser, signInCard, leagueNav,
  statusBadge, copyText, managerTag, setYourMove,
} from './ui.js';

const app = document.getElementById('app');
const params = new URLSearchParams(location.search);
const leagueId = params.get('id');
mountShell();

function inviteCard(league) {
  const link = inviteUrl(league.inviteCode, location.href);
  const field = el('input', {
    class: 'input input--mono', type: 'text', readonly: true, value: link,
    'aria-label': 'Invite link',
  });
  field.addEventListener('focus', () => field.select());
  const message = `${league.members?.[league.ownerId]?.name || 'I'} challenged you to a VeloDraft league: draft 30 riders each, every 2027 UCI point counts. Join here: ${link}`;
  // On a phone "Send the link" opens the share sheet (Messages, WhatsApp…);
  // elsewhere it copies the link.
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const send = el('button', { class: 'btn btn--primary', type: 'button' }, canShare ? 'Send the link' : 'Copy link');
  send.addEventListener('click', async () => {
    if (!canShare) { copyText(link, send); return; }
    try {
      await navigator.share({ title: 'VeloDraft League', text: message, url: link });
    } catch (error) {
      if (error && error.name !== 'AbortError') copyText(link, send);
    }
  });
  const copy = canShare ? el('button', { class: 'btn', type: 'button' }, 'Copy link') : null;
  if (copy) copy.addEventListener('click', () => copyText(link, copy));

  const problems = el('div');
  const remove = el('button', { class: 'btn btn--quiet btn--small', type: 'button' }, 'Delete this league');
  let armed = false;
  remove.addEventListener('click', async () => {
    if (!armed) {
      armed = true;
      remove.textContent = 'Click again to delete for good';
      setTimeout(() => { armed = false; remove.textContent = 'Delete this league'; }, 5000);
      return;
    }
    remove.disabled = true;
    try {
      await deleteLeague(league);
      location.assign('index.html');
    } catch (error) {
      render(problems, notice(friendlyError(error) || 'Could not delete the league.'));
      remove.disabled = false;
    }
  });

  return el('section', { class: 'card' },
    problems,
    el('p', { class: 'card__label' }, 'Invite your friend'),
    el('p', { class: 'card__text' },
      'Send this link to the one person you want to play. Whoever opens it and joins first takes the spot, so share it privately.'),
    el('div', { class: 'copy-row' }, field),
    el('div', { class: 'form-actions invite-actions' }, send, copy),
    el('p', { class: 'card__text invite-next' },
      el('strong', {}, 'What happens next: '),
      'once your friend joins, the draft room opens here. You don’t need to wait on this page: the league is under ',
      el('a', { href: 'index.html' }, 'Your leagues'), '.'),
    el('p', { class: 'field__hint' }, remove));
}

// What to say and offer for one competition on the league page.
function gameRow(game, league, view, annualDraft) {
  let state = 'Draft not open yet';
  let note = game.draft;
  let action = null;
  if (game.id === 'annual') {
    const draftHref = `draft.html?league=${encodeURIComponent(league.id)}`;
    const dashboardHref = `annual.html?league=${encodeURIComponent(league.id)}`;
    if (view.isPending) {
      state = 'Waiting for your friend';
      note = 'The draft room opens once your friend has joined.';
    } else if (!annualDraft) {
      state = 'Ready to draft';
      note = 'Agree who picks first and the pick order, then draft 30 riders each. Pick whenever it is your turn.';
      action = el('a', { class: 'btn btn--primary btn--small', href: draftHref }, 'Draft room');
    } else if (annualDraft.status === 'lobby') {
      state = 'Setup sent';
      note = 'First pick is decided. The draft starts when the other player confirms.';
      action = el('a', { class: 'btn btn--primary btn--small', href: draftHref }, 'Draft room');
    } else if (annualDraft.status === 'live') {
      state = `Drafting · ${annualDraft.picks.length} of ${annualDraft.total}`;
      note = 'The draft is under way.';
      action = el('a', { class: 'btn btn--primary btn--small', href: draftHref }, 'Draft room');
    } else {
      state = 'Drafted';
      note = 'Rosters are set. Scores update as race results come in.';
      action = el('span', { class: 'game-list__actions' },
        el('a', { class: 'btn btn--primary btn--small', href: dashboardHref }, 'Dashboard'),
        el('a', { class: 'btn btn--small', href: `transfers.html?league=${encodeURIComponent(league.id)}` }, 'Transfers'),
        el('a', { class: 'btn btn--small', href: draftHref }, 'Draft recap'));
    }
  }
  return el('li', {},
    el('span', { class: 'game-list__name' }, game.name),
    el('span', { class: 'game-list__state' }, state),
    el('span', { class: 'game-list__note' }, note),
    action ? el('span', { class: 'game-list__action' }, action) : null);
}

const TARGET_PAGES = {
  draft: { page: 'draft.html', label: 'Go to the draft room', hint: '30 riders each for the season: one pick, then two, then you alternate.' },
  transfers: { page: 'transfers.html', label: 'Make a swap', hint: 'Swap a rider for one nobody holds. A rider you bring in scores from the day he joins.' },
  dashboard: { page: 'annual.html', label: 'Open the dashboard', hint: 'Every race, every top-10 finish, and who leads.' },
};

// "Your move": one slim strip with the same status as the home page and a
// button. Returns null when there is nothing to do yet (the Grand Tours card
// already says when each draft opens).
function nextStepCard(league, view, glance) {
  const id = encodeURIComponent(league.id);
  let text;
  let tone;
  let action = null;
  let hint = null;
  if (view.isPending) {
    if (view.isOwner) return null; // the invite card above already says it
    text = 'Waiting for your friend to join.';
    tone = 'wait';
  } else if (glance && glance.tone !== 'info') {
    const target = TARGET_PAGES[glance.target];
    text = glance.text;
    tone = glance.tone;
    action = el('a', { class: `btn btn--small ${tone === 'mine' ? 'btn--dark' : ''}`, href: `${target.page}?league=${id}` }, target.label);
    hint = target.hint;
  } else {
    return null;
  }
  const label = tone === 'mine' ? 'Your move' : 'Waiting on your friend';
  return el('section', { class: `next-step next-step--${tone}` },
    el('div', { class: 'next-step__body' },
      el('p', { class: 'next-step__label' }, label),
      el('p', { class: 'next-step__text' }, text),
      hint ? el('p', { class: 'next-step__hint' }, hint) : null),
    action);
}

// The Grand Tour that's on (its draft or its race), as a "Your move" card on
// the overview: the draft, rest-day swaps, an injury swap to answer.
const GT_TARGETS = {
  'gt-draft': { page: 'draft.html', label: 'Open the draft room' },
  'gt-swaps': { page: 'gt-swaps.html', label: 'Open swaps' },
  gt: { page: 'gt.html', label: 'Open the dashboard' },
};
async function gtStepCard(league, uid) {
  const game = currentGrandTour();
  if (!game || !league.games || !league.games[game] || league.memberIds.length < 2) return null;
  const draft = await getDraft(league.id, game);
  const transfers = draft && draft.status === 'done' ? await getTransfers(league.id, game).catch(() => null) : null;
  const glance = gtGlance({ league, uid, game, draft, transfers });
  if (!glance) return null;
  const target = GT_TARGETS[glance.target];
  const tone = glance.tone === 'info' ? 'info' : glance.tone;
  const label = tone === 'mine' ? 'Your move' : tone === 'wait' ? 'Waiting on your friend' : 'Now';
  return el('section', { class: `next-step next-step--${tone}` },
    el('div', { class: 'next-step__body' },
      el('p', { class: 'next-step__label' }, label),
      el('p', { class: 'next-step__text' }, glance.text)),
    el('a', { class: `btn btn--small ${tone === 'mine' ? 'btn--dark' : ''}`, href: `${target.page}?league=${encodeURIComponent(league.id)}&game=${game}` }, target.label));
}

// The league's Grand Tours: dates, when each draft opens, and a countdown to
// the next one.
function grandToursCard(league) {
  const tours = leagueGrandTours(league.games);
  if (!tours.length) return null;
  const stateText = (gt) => ({
    next: draftWindowState(gt.game) === 'open' ? 'Draft open now, closes at stage 1' : `Draft ${gt.draftWhen}, closes at stage 1`,
    later: `Draft ${gt.draftWhen}`,
    on: 'Racing now',
    done: 'Finished',
  })[gt.state];
  const id = encodeURIComponent(league.id);
  const pending = !league.memberIds || league.memberIds.length < 2;
  // While a draft window is open the row says so and goes to the draft room.
  const draftOpen = (gt) => draftWindowState(gt.game) === 'open';
  const href = (gt) => (draftOpen(gt) ? `draft.html?league=${id}&game=${gt.game}` : `gt.html?league=${id}&game=${gt.game}`);
  return el('section', { class: 'card gt-league' },
    el('p', { class: 'card__label' }, 'Grand Tours'),
    el('ul', { class: 'gt-league__list' }, tours.map((gt) => el('li', { class: `gt-league__row gt-league__row--${gt.state} gt-league__row--${gt.game}` },
      pending
        ? el('span', { class: 'gt-league__name' }, gt.name)
        : el('a', { class: 'gt-league__name', href: href(gt) }, gt.name, draftOpen(gt) ? el('span', { class: 'gt-league__open' }, ' · Draft open') : null),
      el('span', { class: 'gt-league__when' }, gt.when),
      el('span', { class: 'gt-league__state' }, stateText(gt)),
      gt.state === 'next'
        ? el('span', { class: 'gt-league__count' }, el('strong', {}, String(gt.days)), gt.days === 1 ? ' day' : ' days')
        : el('span', { class: 'gt-league__count' })))),
    el('p', { class: 'field__hint' }, 'Each draft is 20 riders a side, from the start list. ', el('a', { href: 'rules.html#format' }, 'How scoring works')));
}

// The UCI Points League on the overview: the draft's state and your move,
// then the score once drafted.
async function uciCard(league, view, uid, known) {
  const id = encodeURIComponent(league.id);
  const draftHref = `draft.html?league=${id}&game=uci`;
  const strip = (tone, text, href, label) => el('section', { class: `next-step next-step--${tone}` },
    el('div', { class: 'next-step__body' },
      el('p', { class: 'next-step__label' }, tone === 'mine' ? 'Your move' : tone === 'wait' ? 'Waiting on your friend' : 'UCI Points League'),
      el('p', { class: 'next-step__text' }, text)),
    el('a', { class: `btn btn--small ${tone === 'mine' ? 'btn--dark' : ''}`, href }, label));
  if (view.isPending) return null;
  const draft = known !== undefined ? known : await getDraft(league.id, 'uci').catch(() => null);
  const d = describeDraft(draft, league, uid);
  if (!draft) return strip('mine', 'Set up your draft with your friend.', draftHref, 'Open the draft room');
  if (draft.status === 'lobby') {
    return draft.flippedBy === uid
      ? strip('wait', 'Waiting for your friend to start the draft.', draftHref, 'Open the draft room')
      : strip('mine', 'Your friend proposed a draft setup: start the draft to agree.', draftHref, 'Open the draft room');
  }
  if (draft.status === 'live') {
    return d.onClock === uid
      ? strip('mine', `You're on the clock: pick ${draft.picks.length + 1} of ${draft.total}.`, draftHref, 'Make your pick')
      : strip('wait', `Drafting: ${draft.picks.length} of ${draft.total} picks made. Your friend is on the clock.`, draftHref, 'Open the draft room');
  }
  const ranking = await loadUciRanking().catch(() => null);
  const s = scoreUci({ players: view.players, picks: draft.picks, ranking });
  const [a, b] = view.players;
  const pts = [a, b].map((p) => s.totals[p.uid]);
  const total = pts[0] + pts[1];
  return el('section', { class: 'card league-score' },
    el('div', { class: 'league-score__head' },
      el('p', { class: 'card__label' }, total ? 'UCI Points League' : 'UCI Points League · points start Jan 19'),
      el('a', { class: 'league-score__link', href: `uci.html?league=${id}` }, 'Dashboard \u2192')),
    el('div', { class: 'league-score__row' },
      [a, b].map((p, i) => el('div', { class: `league-score__side league-score__side--${i}` },
        el('span', { class: 'league-score__name' }, managerTag(p)),
        el('span', { class: 'league-score__pts' }, fmtPoints(Math.round(pts[i])))))),
    total ? el('div', { class: 'share__bar league-score__bar', role: 'img', 'aria-label': `${a.name} ${Math.round((pts[0] / total) * 100)}% of the points` },
      el('span', { class: 'share__part share__part--0', style: `flex-grow: ${pts[0]}` }),
      el('span', { class: 'share__part share__part--1', style: `flex-grow: ${pts[1]}` })) : null);
}

// The score so far, with each player's share of the points.
function scoreCard(league, view, score) {
  if (!score || !score.races) return null;
  const [a, b] = view.players;
  const pts = [a, b].map((p) => (score.totals && score.totals[p.uid]) || 0);
  const total = pts[0] + pts[1] || 1;
  return el('section', { class: 'card league-score' },
    el('div', { class: 'league-score__head' },
      el('p', { class: 'card__label' }, `Annual League · after ${score.races} race${score.races === 1 ? '' : 's'}`),
      el('a', { class: 'league-score__link', href: `annual.html?league=${encodeURIComponent(league.id)}` }, 'Dashboard \u2192')),
    el('div', { class: 'league-score__row' },
      [a, b].map((p, i) => el('div', { class: `league-score__side league-score__side--${i}` },
        el('span', { class: 'league-score__name' }, managerTag(p)),
        el('span', { class: 'league-score__pts' }, String(pts[i]))))),
    el('div', { class: 'share__bar league-score__bar', role: 'img', 'aria-label': `${a.name} ${Math.round((pts[0] / total) * 100)}% of the points` },
      el('span', { class: 'share__part share__part--0', style: `flex-grow: ${pts[0]}` }),
      el('span', { class: 'share__part share__part--1', style: `flex-grow: ${pts[1]}` })));
}

// The last few chat messages, live, with a way into the chat.
function chatPreview(league, user, view) {
  const list = el('ul', { class: 'chat-peek__list' });
  const rival = view.players.find((p) => p.uid !== user.uid);
  const nameOf = (uid) => (uid === user.uid ? 'You' : ((view.players.find((p) => p.uid === uid) || {}).name || 'Player'));
  const card = el('section', { class: 'card chat-peek' },
    el('div', { class: 'league-score__head' },
      el('p', { class: 'card__label' }, 'Chat'),
      el('a', { class: 'league-score__link', href: `chat.html?league=${encodeURIComponent(league.id)}` }, 'Open chat \u2192')),
    list);
  render(list, el('li', { class: 'chat-peek__empty' }, 'Loading\u2026'));
  const stop = watchMessages(league.id, (messages) => {
    const last = messages.slice(-3);
    render(list, last.length
      ? last.map((m) => el('li', { class: 'chat-peek__msg' },
        el('span', { class: 'chat-peek__who' }, nameOf(m.uid)),
        el('span', { class: 'chat-peek__text' }, m.text)))
      : el('li', { class: 'chat-peek__empty' }, `No messages yet. Say hello to ${rival ? rival.name : 'your friend'}.`));
  }, () => render(list, el('li', { class: 'chat-peek__empty' }, 'The chat could not be loaded.')));
  return { card, stop };
}

let stopChat = null;
let stopWaiting = null;
let stopDraft = null;

// Games the league doesn't play yet. Either player can add one; Grand Tours
// show greyed out until their drafts open.
function addGameCard(league, user) {
  const offers = addableGames(league);
  if (!offers.length || (league.memberIds || []).length < 2) return null;
  const problem = el('div');
  const names = { uci: 'UCI Points League', annual: 'Annual League', giro: 'Giro', tour: 'Tour', vuelta: 'Vuelta' };
  const lines = { uci: 'Every 2027 UCI point, 30 riders each', annual: 'Stage results, 60 races', giro: 'May 8 – 30', tour: 'Jul 2 – 25', vuelta: 'Sep 4 – 26' };
  return el('section', { class: 'card add-game' },
    el('p', { class: 'card__label' }, 'Add a game'),
    el('p', { class: 'card__text' }, 'Play more than one game with the same friend. Either of you can add one; you each draft for it in its own draft room.'),
    problem,
    el('ul', { class: 'add-game__list' }, offers.map(({ game, state, note }) => el('li', { class: `add-game__item${state === 'soon' ? ' add-game__item--soon' : ''}` },
      el('span', { class: 'add-game__name' }, names[game.id] || game.name),
      el('span', { class: 'add-game__line' }, state === 'soon' ? `${lines[game.id]} · ${note}` : lines[game.id]),
      el('button', {
        class: 'btn btn--small', type: 'button', disabled: state !== 'open',
        onclick: async (event) => {
          event.target.disabled = true;
          try {
            await addGame(league, game.id);
            load(user);
          } catch (error) {
            event.target.disabled = false;
            render(problem, notice(friendlyError(error) || 'Could not add that game.'));
          }
        },
      }, state === 'soon' ? 'Soon' : 'Add')))));
}

function show(league, user, annualDraft) {
  const view = describeLeague(league, user.uid);
  document.title = `${league.name} · VeloDraft League`;
  leagueNav(league, user.uid, 'league');
  if (stopChat) { stopChat(); stopChat = null; }

  const banners = [];
  if (params.get('created')) banners.push(notice('League created. Send the invite link below to your friend.', { good: true }));
  const playsGt = ['giro', 'tour', 'vuelta'].some((g) => league.games && league.games[g]);
  const firstGt = GRAND_TOURS.find((gt) => league.games && league.games[gt.game]);
  if (params.get('joined')) {
    banners.push(notice(league.games && league.games.uci && !playsGt && !league.games.annual
      ? 'You are in. Open the draft room whenever you are both ready: 30 riders each, and every 2027 UCI point counts.'
      : playsGt
      ? `You are in. Each Grand Tour draft opens three days before stage 1, once the start list is out: ${firstGt.draftWhen} for the ${firstGt.short}.`
      : 'You are in. Open the draft room whenever you are both ready: 30 riders each, and they score from the day after your draft starts.', { good: true }));
  }

  const step = el('div', { class: 'league-home__step' }, nextStepCard(league, view, null));
  const uciStep = el('div', { class: 'league-home__step' });
  if (stopDraft) { stopDraft(); stopDraft = null; }
  if (league.games && league.games.uci && !view.isPending) {
    // Live: the card follows the draft as picks are made, and the browser
    // tab's title says "(1)" while it is your move.
    stopDraft = watchDraft(league.id, 'uci', (draft) => {
      uciCard(league, view, user.uid, draft || null).then((card) => {
        render(uciStep, card);
        setYourMove(card && card.classList.contains('next-step--mine') ? 1 : 0);
      }, (error) => console.error(error));
    }, (error) => console.error(error));
  }
  const gtStep = el('div', { class: 'league-home__step' });
  if (!view.isPending) gtStepCard(league, user.uid).then((card) => render(gtStep, card), (error) => console.error(error));
  // Leagues without a Grand Tour keep the season-long countdown card.
  const deadline = playsGt || !(league.games && league.games.annual) ? null : deadlineCard({ label: 'Next deadline', id: 'league-deadline', annual: true });
  const annualGame = view.games.find((g) => g.id === 'annual');
  const score = el('div');
  const chat = view.isPending ? null : chatPreview(league, user, view);
  if (chat) stopChat = chat.stop;

  render(app,
    banners,
    el('div', { class: 'page-head' },
      el('div', {},
        el('p', { class: 'eyebrow' }, `${league.season || SEASON} season · 1-on-1 league`),
        el('h1', { class: 'title' }, league.name)),
      statusBadge(view.isPending)),
    el('div', { class: 'stack league-home' },
      view.isPending && view.isOwner ? inviteCard(league) : null,
      uciStep,
      gtStep,
      step,
      grandToursCard(league),
      deadline ? deadline.card : null,
      score,
      chat ? chat.card : null,
      annualGame ? el('section', { class: 'card' },
        el('p', { class: 'card__label' }, playsGt ? 'Also: the season-long Annual League' : 'Annual League'),
        el('ul', { class: 'game-list' }, gameRow(annualGame, league, view, annualDraft))) : null,
      excludedSummary(league) ? el('p', { class: 'field__hint' }, excludedSummary(league)) : null,
      view.isPending ? null : addGameCard(league, user)),
    el('p', { class: 'field__hint' }, el('a', { class: 'back-link', href: 'index.html' }, 'Back to your leagues')));

  if (deadline) loadRaceCalendar().then((c) => (c ? deadline.paint(c.races) : deadline.fallback()), () => deadline.fallback());

  // The next step and the score need the draft, swaps and results: fill them
  // in once loaded. Anything that cannot be read leaves the simpler version.
  if (!view.isPending && league.games && league.games.annual) {
    (async () => {
      let transfers = null;
      let scoreData = null;
      if (annualDraft && annualDraft.status === 'done') {
        try {
          const loaded = await loadRaceResults(league, view.players);
          transfers = loaded.transfers;
          scoreData = loaded.score;
          const moment = loaded.races.length ? seasonMoment(loaded.races) : null;
          if (moment && moment.phase === 'before') {
            scoreData = { ...(scoreData || {}), firstRace: `${shortName(moment.race)}, ${dateRange(moment.race.start)}` };
          }
        } catch (error) {
          console.error(error);
          transfers = await getTransfers(league.id, 'annual').catch(() => null);
        }
      }
      const glance = leagueGlance({ league, uid: user.uid, draft: annualDraft, transfers, score: scoreData });
      render(step, nextStepCard(league, view, glance));
      render(score, scoreCard(league, view, scoreData));
    })();
  }
}

async function load(user) {
  render(app, loading('Loading league'));
  try {
    const league = await getLeague(leagueId);
    if (!league) {
      render(app,
        notice('This league does not exist, or you are not one of its two players.'),
        el('a', { class: 'btn', href: 'index.html' }, 'Your leagues'));
      return;
    }
    // The league page should still open if the draft cannot be read.
    let annualDraft = null;
    if (league.memberIds.length === 2 && league.games && league.games.annual) {
      try {
        annualDraft = await getDraft(league.id, 'annual');
      } catch (error) {
        console.error(error);
      }
    }
    show(league, user, annualDraft);
    // While waiting for the friend, refresh the page as soon as they join.
    if (stopWaiting) { stopWaiting(); stopWaiting = null; }
    if (league.status === 'pending') {
      stopWaiting = watchLeague(league.id, (now) => {
        if (now && now.memberIds && now.memberIds.length === 2) {
          if (stopWaiting) stopWaiting();
          stopWaiting = null;
          load(user);
        }
      }, () => {});
    }
  } catch (error) {
    render(app, notice(friendlyError(error) || 'Could not load the league.',
      { action: el('button', { class: 'btn btn--small', type: 'button', onclick: () => load(user) }, 'Retry') }));
  }
}

watchUser((user) => {
  showUser(user);
  if (!leagueId) {
    render(app, notice('That link is missing its league.'), el('a', { class: 'btn', href: 'index.html' }, 'Home'));
  } else if (user) {
    load(user);
  } else {
    render(app, signInCard('Sign in to see this league.'));
  }
});
