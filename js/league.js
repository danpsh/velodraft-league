// League page: who is playing, the invite link while the second spot is
// open, and each competition with a way into its draft room or dashboard.
import { watchUser } from './firebase.js';
import { getLeague, deleteLeague, getDraft } from './data.js';
import { describeLeague, inviteUrl, excludedSummary, SEASON } from './league-model.js';
import {
  el, render, loading, notice, friendlyError, mountShell, showUser, signInCard, leagueNav,
  matchup, statusBadge, copyText,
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
  const copy = el('button', { class: 'btn btn--primary', type: 'button' }, 'Copy link');
  copy.addEventListener('click', () => copyText(link, copy));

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
    el('p', { class: 'card__label' }, 'Invite your opponent'),
    el('p', { class: 'card__text' },
      'Send this link to the one person you want to play. Whoever opens it and joins first takes the spot, so share it privately.'),
    el('div', { class: 'copy-row' }, field, copy),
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
      state = 'Waiting for opponent';
      note = 'The draft room opens once your opponent has joined.';
    } else if (!annualDraft) {
      state = 'Ready to draft';
      note = 'Flip a coin for first pick, then draft 30 riders each. Pick whenever it is your turn.';
      action = el('a', { class: 'btn btn--primary btn--small', href: draftHref }, 'Draft room');
    } else if (annualDraft.status === 'lobby') {
      state = 'Coin flipped';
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

function show(league, user, annualDraft) {
  const view = describeLeague(league, user.uid);
  document.title = `${league.name} · VeloDraft League`;
  leagueNav(league, user.uid, 'league');

  const banners = [];
  if (params.get('created')) banners.push(notice('League created. Send the invite link below to your opponent.', { good: true }));
  if (params.get('joined')) banners.push(notice('You are in. The league is ready for its first draft.', { good: true }));

  render(app,
    banners,
    el('div', { class: 'page-head' },
      el('div', {},
        el('p', { class: 'eyebrow' }, `${league.season || SEASON} season · 1-on-1 league`),
        el('h1', { class: 'title' }, league.name)),
      statusBadge(view.isPending)),
    el('div', { class: 'stack' },
      view.isPending && view.isOwner ? inviteCard(league) : null,
      el('section', { class: 'card' },
        el('p', { class: 'card__label' }, 'Matchup'),
        matchup(view.players, { large: true })),
      el('section', { class: 'card' },
        el('p', { class: 'card__label' }, 'Competitions'),
        el('ul', { class: 'game-list' }, view.games.map((game) => gameRow(game, league, view, annualDraft))),
        el('p', { class: 'field__hint' },
          excludedSummary(league) || 'Every rider can be drafted in this league.'))),
    el('p', { class: 'field__hint' }, el('a', { href: 'index.html' }, 'Back to your leagues')));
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
