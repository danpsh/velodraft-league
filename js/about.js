// The About page: who made VeloDraft and why. Linked from the footer.
import { watchUser } from './firebase.js';
import { SEASON } from './league-model.js';
import { el, render, mountShell, showUser, setNav, setHeaderAction, mainTabs, signInButton, notice } from './ui.js';

const app = document.getElementById('app');
mountShell();
app.classList.add('page--bleed');

const fact = (title, text) => el('li', { class: 'uci-rule' },
  el('h3', { class: 'uci-rule__title' }, title),
  el('p', { class: 'uci-rule__text' }, text));

const problems = el('div', { class: 'home-wrap' });
render(app,
  problems,
  el('section', { class: 'home-band home-band--paper rules-head' },
    el('div', { class: 'home-wrap' },
      el('p', { class: 'home-eyebrow' }, `${SEASON} · about`),
      el('h1', { class: 'title' }, 'Two friends, one draft'),
      el('p', { class: 'home-lede' }, 'VeloDraft started as a running rivalry between Daniel and Tanner, two friends who have drafted pro cyclists against each other for years. First it was a spreadsheet, then a small site just for the two of them. This is the version anyone can play: you, a friend, and a season of racing to argue about.'))),
  el('section', { class: 'home-band home-band--stone' },
    el('div', { class: 'home-wrap' },
      el('div', { class: 'home-head' },
        el('h2', { class: 'home-h2' }, 'What VeloDraft is'),
        el('span', { class: 'home-head__aside' }, 'And what it isn’t')),
      el('ol', { class: 'uci-rules' },
        fact('Head-to-head', 'Every league is two players. No big public leagues, no strangers: you play someone you know.'),
        fact('Three ways to play', 'The UCI Points League (the format LRCP drafted), the original Annual League on stage results, and a fresh draft for each Grand Tour.'),
        fact('Free, no ads', 'There is nothing to buy and no ads. You sign in with Google so your league stays yours.'),
        fact('Fan-made', 'Built by fans for fun. Not affiliated with the UCI, LRCP or ProCyclingStats. Results and points come from ProCyclingStats.'),
        fact('Private by default', 'Only the two players in a league can see it. LRCP’s league is the one public league on the site.'),
        fact('Still growing', 'New things land through the season. Daniel and Tanner play every game on the site themselves, so it gets tested the hard way.')))),
  el('section', { class: 'home-band home-band--paper' },
    el('div', { class: 'home-wrap' },
      el('div', { class: 'home-actions' },
        el('a', { class: 'btn btn--primary btn--big', href: 'create.html' }, 'Challenge a friend'),
        el('a', { class: 'btn btn--big', href: 'mock.html' }, 'Try a mock draft'),
        el('a', { class: 'btn btn--big', href: 'rules.html' }, 'Read the rules')),
      el('div', { class: 'home-head', id: 'contact', style: 'margin-top: 48px' },
        el('h2', { class: 'home-h2' }, 'Get in touch')),
      el('p', { class: 'home-lede' }, 'Found a bug, a wrong result or a rider who should be on the list? Have an idea? Email ',
        el('a', { href: 'mailto:hello@velodraft.app' }, 'hello@velodraft.app'),
        ' or find VeloDraft on X at ',
        el('a', { href: 'https://x.com/Velo_Draft', rel: 'noopener' }, '@Velo_Draft'),
        '.'))));

watchUser((user) => {
  showUser(user);
  setNav({ segments: [], matchup: null, tabs: mainTabs('about', { signedIn: !!user }) });
  setHeaderAction(user ? null : signInButton({ label: 'Sign in', kind: 'btn--primary btn--small', onError: (m) => render(problems, notice(m)) }));
});
