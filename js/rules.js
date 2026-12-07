// The Rules page: how VeloDraft works, the Grand Tours and their scoring,
// the season-long league and the big dates, in one place anyone can link to.
import { watchUser } from './firebase.js';
import { loadRaceCalendar } from './feed.js';
import { SEASON } from './league-model.js';
import { nextGrandTour } from './season-model.js';
import { seasonGuide } from './guide.js';
import { el, render, mountShell, showUser, setNav, setHeaderAction, mainTabs, signInButton, notice } from './ui.js';

const app = document.getElementById('app');
mountShell();
app.classList.add('page--bleed');

const problems = el('div', { class: 'home-wrap' });
const guide = seasonGuide();
render(app,
  problems,
  el('section', { class: 'home-band home-band--paper rules-head' },
    el('div', { class: 'home-wrap' },
      el('p', { class: 'home-eyebrow' }, `${SEASON} · the rules`),
      el('h1', { class: 'title' }, 'How VeloDraft works'),
      el('p', { class: 'home-lede' }, 'Two players, one league. A fresh draft for each Grand Tour, and an optional season-long league. Every stage counts.'),
      el('nav', { class: 'rules-jump', 'aria-label': 'On this page' },
        [['#how', 'How it works'], ['#grand-tours', 'Grand Tours'], ['#format', 'Scoring'], ['#season', 'Season-long'], ['#dates', 'Big dates']]
          .map(([href, label]) => el('a', { href }, label))))),
  ...guide.coverSections({ withDates: true }));

loadRaceCalendar().then((calendar) => {
  if (!calendar) return;
  guide.fill(calendar.races);
  setNav({ note: nextGrandTour(calendar.races).title });
}, (error) => console.error(error));

watchUser((user) => {
  showUser(user);
  setNav({ segments: [], matchup: null, tabs: mainTabs('rules', { signedIn: !!user }) });
  setHeaderAction(user
    ? el('a', { class: 'btn btn--primary btn--small', href: 'create.html', 'aria-label': 'Challenge a friend' }, el('span', { class: 'wide-only' }, 'Challenge a friend'), el('span', { class: 'narrow-only', 'aria-hidden': 'true' }, 'Challenge'))
    : signInButton({ label: 'Sign in', kind: 'btn--primary btn--small', onError: (m) => render(problems, notice(m)) }));
});
