// The Rules page: the three games, one tab each, in one place anyone can link
// to. Each tab has its own address: rules.html#uci, #annual, #grand-tours.
import { watchUser } from './firebase.js';
import { loadRaceCalendar } from './feed.js';
import { SEASON } from './league-model.js';
import { TIER_POINTS, GT_PICKS, GT_SWAPS_PER_REST_DAY, GT_POINTS, dateRange, shortName } from './season-model.js';
import { ANNUAL_TIER } from './annual-engine.js';
import { JERSEYS } from './gt-engine.js';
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
const guideBands = Object.fromEntries(guide.coverSections().map((node) => [node.id, node]));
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

// The Annual League's 60 races, one column per tier, filled from the calendar.
const PLACES = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th'];
const raceColumns = el('div', { class: 'race-cols' });
function fillRaceColumns(races) {
  render(raceColumns, Object.keys(TIER_POINTS).map((tier) => {
    const list = races.filter((r) => r.tier === tier).sort((a, b) => a.start.localeCompare(b.start));
    const pts = ANNUAL_TIER[tier];
    // On a phone the three columns stack, so Tier 2 and 3 start folded.
    const folded = tier !== 'Tier 1' && matchMedia('(max-width: 860px)').matches;
    return el('details', { class: 'race-col', open: !folded },
      el('summary', { class: 'race-col__head' },
        el('h3', { class: 'race-col__tier' }, tier),
        el('span', { class: 'race-col__count' }, `${list.length} races`)),
      el('div', { class: 'race-col__pts' },
        el('p', { class: 'race-col__pts-label' }, 'Points by place'),
        el('ol', { class: 'pts-strip' }, Object.values(pts).map((p, i) => el('li', { class: 'pts-strip__cell' },
          el('span', { class: 'pts-strip__place' }, PLACES[i]),
          el('span', { class: 'pts-strip__pts' }, String(p)))))),
      el('ol', { class: 'race-col__list' }, list.map((r) => el('li', { class: 'race-col__race' },
        el('span', { class: 'race-col__name' }, shortName(r)),
        el('span', { class: 'race-col__when' }, `${dateRange(r.start, r.end)}${r.kind === 'stage' ? ' · stages' : ''}`)))));
  }));
}
const annualRaces = el('section', { id: 'annual-races', class: 'home-band home-band--card' },
  el('div', { class: 'home-wrap' },
    el('div', { class: 'home-head' },
      el('h2', { class: 'home-h2' }, 'The 60 races'),
      el('span', { class: 'home-head__aside' }, 'Every stage and one-day result counts')),
    el('p', { class: 'home-text' }, 'In a stage race every stage is scored on its own, at the race’s tier: a Tour de France stage win is worth 30, the same as winning Paris-Roubaix. There are no extra points for the final GC or jerseys in the Annual League.'),
    raceColumns));

// Grand Tour scoring in full: every scoring place for stages, GC and jerseys.
const pointsTable = (title, aside, list) => el('div', { class: 'home-card' },
  el('div', { class: 'home-card__head' },
    el('h3', { class: 'home-card__label' }, title),
    el('span', { class: 'home-card__aside' }, aside)),
  el('table', { class: 'pts-table' },
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Place'), el('th', { scope: 'col', class: 'tier-table__num' }, 'Points'))),
    el('tbody', {}, list.map((p, i) => el('tr', {}, el('th', { scope: 'row' }, PLACES[i]), el('td', { class: 'tier-table__num' }, String(p)))))));
const gtScoring = el('section', { id: 'gt-points', class: 'home-band home-band--card' },
  el('div', { class: 'home-wrap' },
    el('div', { class: 'home-head' },
      el('h2', { class: 'home-h2' }, 'Grand Tour scoring in full'),
      el('span', { class: 'home-head__aside' }, 'The same for the Giro, Tour and Vuelta')),
    el('ol', { class: 'uci-rules' },
      rule('Stage results add up', `The top ${GT_POINTS.stage.length} of every stage score, from ${GT_POINTS.stage[0]} points for a win down to ${GT_POINTS.stage[GT_POINTS.stage.length - 1]} for ${PLACES[GT_POINTS.stage.length - 1]}. Every stage, flat or mountain or time trial, is worth the same, and a rider's stage points keep adding up all race.`),
      rule('GC counts where they stand', `The top ${GT_POINTS.gc.length} on the general classification score ${GT_POINTS.gc[0]} down to ${GT_POINTS.gc[GT_POINTS.gc.length - 1]}. It is a snapshot, not a running total: after each stage your GC points are what the current standings are worth, so at the end it is the final GC that counts.`),
      rule('Three jerseys, the same way', `The top ${GT_POINTS.jersey.length} in each of the ${JERSEYS.map((j) => j.label.toLowerCase()).join(', ')} classifications score ${GT_POINTS.jersey.join(', ')}, also as a snapshot of the current standings. A rider can score in several at once.`),
      rule('Your score', 'Stage points so far, plus the GC and jersey points your riders hold right now. The most a single rider can have from one day: a stage win, the GC lead and all three jerseys.'),
      rule('Swaps', `On each rest day you can make up to ${GT_SWAPS_PER_REST_DAY} swaps, whoever is behind goes first. A rider you swap in scores from the next stage and takes the dropped rider's draft slot; the dropped rider keeps what he scored for you. Injury swaps need your friend's OK.`)),
    el('div', { class: 'pts-tables' },
      pointsTable('Stage', `Top ${GT_POINTS.stage.length}, every stage`, GT_POINTS.stage),
      pointsTable('GC', `Top ${GT_POINTS.gc.length}, current standings`, GT_POINTS.gc),
      pointsTable('Each jersey', JERSEYS.map((j) => j.short).join(' · '), GT_POINTS.jersey))));

const panels = {
  uci: uciCover({ rules: true }),
  annual: [annualRules, annualRaces],
  'grand-tours': [gtRules, gtScoring, guideBands['grand-tours']],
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

loadRaceCalendar().then((calendar) => {
  if (!calendar) return;
  guide.fill(calendar.races);
  fillRaceColumns(calendar.races);
}, (error) => console.error(error));

watchUser((user) => {
  showUser(user);
  setNav({ segments: [], matchup: null, tabs: mainTabs('rules', { signedIn: !!user }) });
  setHeaderAction(user
    ? el('a', { class: 'btn btn--primary btn--small', href: 'create.html', 'aria-label': 'Challenge a friend' }, el('span', { class: 'wide-only' }, 'Challenge a friend'), el('span', { class: 'narrow-only', 'aria-hidden': 'true' }, 'Challenge'))
    : signInButton({ label: 'Sign in', kind: 'btn--primary btn--small', onError: (m) => render(problems, notice(m)) }));
});
