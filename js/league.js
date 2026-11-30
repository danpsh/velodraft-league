// League page: who is playing, which competitions, and the invite link
// while the second spot is open. The draft room and dashboard come next.
import { watchUser } from './firebase.js';
import { getLeague, deleteLeague } from './data.js';
import { describeLeague, inviteUrl, SEASON } from './league-model.js';
import {
  el, render, loading, notice, friendlyError, mountShell, showUser, signInCard,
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

function show(league, user) {
  const view = describeLeague(league, user.uid);
  document.title = `${league.name} · VeloDraft League`;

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
        el('ul', { class: 'game-list' }, view.games.map((game) =>
          el('li', {},
            el('span', { class: 'game-list__name' }, game.name),
            el('span', { class: 'game-list__state' }, 'Draft not open yet'),
            el('span', { class: 'game-list__note' }, game.draft)))))),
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
    show(league, user);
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
