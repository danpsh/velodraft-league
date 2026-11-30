// Home page: a welcome for visitors, "Your leagues" for signed-in players.
import { watchUser } from './firebase.js';
import { listMyLeagues } from './data.js';
import { describeLeague, inviteUrl, SEASON } from './league-model.js';
import {
  el, render, loading, notice, friendlyError, mountShell, showUser, signInButton,
  matchup, gameChips, statusBadge, copyText,
} from './ui.js';

const app = document.getElementById('app');
mountShell();

function welcome() {
  const problems = el('div');
  return [
    problems,
    el('section', { class: 'hero' },
      el('p', { class: 'hero__label' }, `${SEASON} season`),
      el('h1', { class: 'hero__title' }, 'Head-to-head fantasy cycling'),
      el('p', { class: 'hero__text' },
        'Draft a team of pro riders, score points from real race results, and take on one opponent across the whole season and the three Grand Tours.'),
      signInButton({ onError: (message) => render(problems, notice(message)) }),
      el('p', { class: 'hero__note' }, 'You sign in with your Google account. No separate password.')),
    el('section', { class: 'grid-3' },
      step('1', 'Start a league', 'Name it, pick your competitions, and send your opponent the invite link. Every league is one against one.'),
      step('2', 'Draft your riders', 'Take turns picking riders for the Annual League and for the Giro, Tour and Vuelta.'),
      step('3', 'Score all season', 'In the Annual League a win is worth 30, 20 or 10 points by race tier. In Grand Tours, stages, GC and jerseys all count.')),
  ];
}

function step(number, title, text) {
  return el('div', { class: 'card' },
    el('div', { class: 'step__num' }, number),
    el('h2', { class: 'step__title' }, title),
    el('p', { class: 'step__text' }, text));
}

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
  return el('article', { class: 'league-card' },
    el('div', {},
      el('a', { class: 'league-card__name', href }, league.name),
      el('div', { class: 'league-card__meta' },
        statusBadge(view.isPending),
        matchup(view.players),
        gameChips(view.games))),
    actions);
}

async function showLeagues(user) {
  const list = el('div', { class: 'league-list' }, loading('Loading your leagues'));
  render(app,
    el('div', { class: 'page-head' },
      el('div', {},
        el('p', { class: 'eyebrow' }, `${SEASON} season`),
        el('h1', { class: 'title' }, 'Your leagues')),
      el('a', { class: 'btn btn--primary', href: 'create.html' }, 'Create a league')),
    list);
  try {
    const leagues = await listMyLeagues(user.uid);
    if (!leagues.length) {
      render(list, el('div', { class: 'empty' },
        el('p', {}, 'You are not in a league yet. Start one and invite your opponent, or open an invite link someone sent you.'),
        el('a', { class: 'btn btn--primary', href: 'create.html' }, 'Create a league')));
      return;
    }
    render(list, leagues.map((league) => leagueCard(league, user.uid)));
  } catch (error) {
    render(list, notice(friendlyError(error) || 'Could not load your leagues.',
      { action: el('button', { class: 'btn btn--small', type: 'button', onclick: () => showLeagues(user) }, 'Retry') }));
  }
}

watchUser((user) => {
  showUser(user);
  if (user) showLeagues(user);
  else render(app, welcome());
});
