// LRCP Draft League (lrcp.html): Patrick vs Benji's 2027 draft from the LRCP
// stream, followed on the site without them signing in. Their picks are in
// data/tracked/lrcp-2027.json; the points come from the UCI season ranking.
import { watchUser } from './firebase.js';
import { loadTracked, loadUciRanking, loadUciLastSeason } from './feed.js';
import { uciDashboard } from './uci-view.js';
import { el, render, loading, notice, mountShell, showUser, setNav, mainTabs, signInButton } from './ui.js';

const app = document.getElementById('app');
mountShell();
setNav({ tabs: mainTabs('lrcp'), segments: [], matchup: null });

async function show(user) {
  render(app, loading('Loading the tracker'));
  try {
    const [league, ranking, lastSeason] = await Promise.all([loadTracked('lrcp'), loadUciRanking().catch(() => null), loadUciLastSeason().catch(() => null)]);
    const [a, b] = league.players;
    const picks = league.picks.map((p) => ({ ...p, key: p.name }));
    const problems = el('div');
    render(app,
      el('div', { class: 'page-head' },
        el('div', {},
          el('p', { class: 'eyebrow' }, `Fan tracker · ${league.season} · UCI points`),
          el('h1', { class: 'title' }, `${a.name} vs ${b.name}`),
          el('p', { class: 'lede' }, league.about),
          el('p', { class: 'lrcp-unofficial' }, 'Unofficial: made by a fan of the show, not by Lanterne Rouge. The scores are VeloDraft’s own count.'))),
      uciDashboard({ players: league.players, picks, ranking, lastSeason }),
      el('section', { class: 'card lrcp-play' },
        el('p', { class: 'card__label' }, 'Play it yourself'),
        el('p', { class: 'card__text' }, user
          ? 'Draft your own 30 riders against a friend, the same way: no add/drops, every UCI point counts.'
          : 'Draft your own 30 riders the same way. The mock draft needs no account; a league with a friend uses Google sign-in.'),
        problems,
        el('div', { class: 'form-actions' },
          ...(user
            ? [el('a', { class: 'btn btn--primary', href: 'create.html' }, 'Challenge a friend'), el('a', { class: 'btn', href: 'mock.html' }, 'Try a mock draft')]
            : [el('a', { class: 'btn btn--primary', href: 'mock.html' }, 'Try a mock draft'),
              signInButton({ label: 'Challenge a friend', kind: '', next: 'create.html', onError: (m) => render(problems, notice(m)) })]))));
  } catch (error) {
    console.error(error);
    render(app, notice('The tracker could not be loaded right now. Reload to try again.'));
  }
}

watchUser((user) => {
  showUser(user);
  setNav({ tabs: mainTabs('lrcp', { signedIn: !!user }) });
  show(user);
});
