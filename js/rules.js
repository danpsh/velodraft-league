// The Rules page: how the UCI Points League works, in one place anyone can
// link to. (The Grand Tour and Annual rules, guide.js, are hidden for now.)
import { watchUser } from './firebase.js';
import { SEASON } from './league-model.js';
import { uciCover } from './uci-pitch.js';
import { el, render, mountShell, showUser, setNav, setHeaderAction, mainTabs, signInButton, notice } from './ui.js';

const app = document.getElementById('app');
mountShell();
app.classList.add('page--bleed');

const problems = el('div', { class: 'home-wrap' });
render(app,
  problems,
  el('section', { class: 'home-band home-band--paper rules-head' },
    el('div', { class: 'home-wrap' },
      el('p', { class: 'home-eyebrow' }, `${SEASON} · the rules`),
      el('h1', { class: 'title' }, 'How VeloDraft works'),
      el('p', { class: 'home-lede' }, 'Two players, one league. Draft 30 riders each and score every UCI point they earn in 2027.'),
      el('nav', { class: 'rules-jump', 'aria-label': 'On this page' },
        [['#how', 'How it works'], ['#rules', 'The rules'], ['#lrcp', 'LRCP'], ['#format', 'Top scorers']]
          .map(([href, label]) => el('a', { href }, label))))),
  ...uciCover({ rules: true }));

watchUser((user) => {
  showUser(user);
  setNav({ segments: [], matchup: null, tabs: mainTabs('rules', { signedIn: !!user }) });
  setHeaderAction(user
    ? el('a', { class: 'btn btn--primary btn--small', href: 'create.html', 'aria-label': 'Challenge a friend' }, el('span', { class: 'wide-only' }, 'Challenge a friend'), el('span', { class: 'narrow-only', 'aria-hidden': 'true' }, 'Challenge'))
    : signInButton({ label: 'Sign in', kind: 'btn--primary btn--small', onError: (m) => render(problems, notice(m)) }));
});
