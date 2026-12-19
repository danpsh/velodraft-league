// The Rules page: the three games, one tab each, in one place anyone can link
// to. Each tab has its own address: rules.html#uci, #annual, #grand-tours.
import { watchUser } from './firebase.js';
import { loadRaceCalendar } from './feed.js';
import { SEASON } from './league-model.js';
import { TIER_POINTS, GT_PICKS, GT_SWAPS_PER_REST_DAY } from './season-model.js';
import { SWAPS_PER_WINDOW } from './transfer-model.js';
import { uciCover } from './uci-pitch.js';
import { seasonGuide } from './guide.js';
import { el, render, mountShell, showUser, setNav, setHeaderAction, mainTabs, signInButton, notice } from './ui.js';

const app = document.getElementById('app');
mountShell();
app.classList.add('page--bleed');

export const RULE_TABS = [
  { id: 'uci', label: 'UCI Points', line: 'Every UCI point, all season' },
  { id: 'annual', label: 'Annual', line: 'Stage results, 60 races' },
  { id: 'grand-tours', label: 'Grand Tours', line: 'A fresh draft for each race' },
];

const guide = seasonGuide();
const guideBands = Object.fromEntries(guide.coverSections({ withDates: true }).map((node) => [node.id, node]));
// The guide's section ids would clash with the UCI tab's and the tabs' own.
guideBands['grand-tours'].id = 'gt-races';
guideBands.format.id = 'gt-scoring';

// Styled like the UCI Points League's rules.
const rule = (title, text) => el('li', { class: 'uci-rule' },
  el('h3', { class: 'uci-rule__title' }, title),
  el('p', { class: 'uci-rule__text' }, text));

const annualRules = el('section', { id: 'annual-rules', class: 'home-band home-band--paper' },
  el('div', { class: 'home-wrap' },
    el('div', { class: 'home-head' },
      el('h2', { class: 'home-h2' }, 'The Annual League'),
      el('span', { class: 'home-head__aside' }, 'The original VeloDraft game')),
    el('ol', { class: 'uci-rules' },
      rule('30 riders each', 'You and your friend agree who picks first and the pick order, then draft 30 riders each from the 2027 teams.'),
      rule('Every top 10 scores', `Every stage and one-day race on the calendar: a win is worth ${Object.values(TIER_POINTS).join(', ')} points by race tier, down to a tenth of that for 10th.`),
      rule('Draft any time', 'Drafts are open all season. Your riders score from the day after your draft starts, so a league started in June scores from June.'),
      rule(`${SWAPS_PER_WINDOW} swaps before each Grand Tour`, `A window opens four days before the Giro, the Tour and the Vuelta. ${SWAPS_PER_WINDOW} swaps each, one at a time, whoever is behind goes first.`),
      rule('Points stay put', 'A rider you swap out keeps the points he scored for you; the new rider scores from the race’s first day.'),
      rule('Results every day', 'Results are collected automatically from ProCyclingStats after each race day.'))));

const gtRules = el('section', { id: 'gt-rules', class: 'home-band home-band--paper' },
  el('div', { class: 'home-wrap' },
    el('div', { class: 'home-head' },
      el('h2', { class: 'home-h2' }, 'The Grand Tours'),
      el('span', { class: 'home-head__aside' }, 'Giro · Tour · Vuelta')),
    el('ol', { class: 'uci-rules' },
      rule(`${GT_PICKS} riders each`, 'Draft from the start list in the three days before stage 1. Pick any or all three races when you start a league.'),
      rule('Stages, GC and jerseys', 'Stage results add up; the GC and the jerseys count where your riders stand now.'),
      rule('Rest-day swaps', `${GT_SWAPS_PER_REST_DAY} swaps on each rest day, whoever is behind goes first, plus injury swaps your friend approves. A rider you swap in scores from the next stage.`))));

const panels = {
  uci: uciCover({ rules: true }),
  annual: [annualRules, guideBands.season, guideBands.dates],
  'grand-tours': [gtRules, guideBands['grand-tours'], guideBands.format],
};
const panelNodes = Object.fromEntries(Object.entries(panels).map(([id, nodes]) => [id,
  el('div', { class: 'rules-panel', id: `panel-${id}`, role: 'tabpanel', 'aria-labelledby': `tab-${id}` }, nodes.filter(Boolean))]));

const tabButtons = RULE_TABS.map((t) => el('a', {
  class: 'rules-tab', id: `tab-${t.id}`, href: `#${t.id}`, role: 'tab', 'aria-controls': `panel-${t.id}`,
}, el('span', { class: 'rules-tab__label' }, t.label), el('span', { class: 'rules-tab__line' }, t.line)));

function show(id) {
  const current = panels[id] ? id : 'uci';
  for (const t of RULE_TABS) {
    panelNodes[t.id].hidden = t.id !== current;
    const tab = tabButtons.find((b) => b.id === `tab-${t.id}`);
    tab.setAttribute('aria-selected', String(t.id === current));
    tab.classList.toggle('rules-tab--on', t.id === current);
  }
}

const problems = el('div', { class: 'home-wrap' });
render(app,
  problems,
  el('section', { class: 'home-band home-band--paper rules-head' },
    el('div', { class: 'home-wrap' },
      el('p', { class: 'home-eyebrow' }, `${SEASON} · the rules`),
      el('h1', { class: 'title' }, 'How VeloDraft works'),
      el('p', { class: 'home-lede' }, 'Two players, one league, three ways to play. Pick one or more when you challenge a friend.'),
      el('nav', { class: 'rules-tabs', role: 'tablist', 'aria-label': 'The games' }, tabButtons))),
  Object.values(panelNodes));

show(location.hash.slice(1));
window.addEventListener('hashchange', () => show(location.hash.slice(1)));

loadRaceCalendar().then((calendar) => { if (calendar) guide.fill(calendar.races); }, (error) => console.error(error));

watchUser((user) => {
  showUser(user);
  setNav({ segments: [], matchup: null, tabs: mainTabs('rules', { signedIn: !!user }) });
  setHeaderAction(user
    ? el('a', { class: 'btn btn--primary btn--small', href: 'create.html', 'aria-label': 'Challenge a friend' }, el('span', { class: 'wide-only' }, 'Challenge a friend'), el('span', { class: 'narrow-only', 'aria-hidden': 'true' }, 'Challenge'))
    : signInButton({ label: 'Sign in', kind: 'btn--primary btn--small', onError: (m) => render(problems, notice(m)) }));
});
