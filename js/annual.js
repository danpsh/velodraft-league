// Annual League dashboard for one league: the score and the gap over the
// season on top, then three tabs: race by race, rosters, and the calendar.
import { watchUser } from './firebase.js';
import { getLeague, getDraft, getTransfers } from './data.js';
import { loadAnnualFeed, loadRaceCalendar } from './feed.js';
import { describeLeague, SEASON } from './league-model.js';
import { entriesWithTransfers, transferLog } from './transfer-model.js';
import { computeAnnual, formatDay, TIER_GROUP_SIZE } from './annual-engine.js';
import {
  raceResults, racesWon, gapSeries, calendarRows, scheduleFromCalendar, raceLabel, isoDay, boardPlace,
  pickPairs, racesThisWeek, finishGroups,
} from './dashboard-model.js';
import {
  el, render, loading, notice, friendlyError, mountShell, showUser, signInCard, managerTag, leagueNav, setNav,
} from './ui.js';

const GAME = 'annual';
const app = document.getElementById('app');
const leagueId = new URLSearchParams(location.search).get('league');
// annual.html?example: the example league, open to anyone (see openExample).
const EXAMPLE = new URLSearchParams(location.search).has('example');
const EXAMPLE_URL = 'data/example-league.json';
const draftHref = `draft.html?league=${encodeURIComponent(leagueId || '')}`;
mountShell();

function ordinal(n) {
  const teens = n % 100;
  if (teens >= 11 && teens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
}

function heading(league) {
  return el('div', { class: 'page-head' },
    el('div', {},
      el('p', { class: 'eyebrow' }, `${league.season || SEASON} Annual League · ${league.name}`),
      el('h1', { class: 'title' }, 'Dashboard')));
}

function dot(player) {
  return el('span', { class: `dot dot--${player.slot === 1 ? 1 : 0}`, 'aria-hidden': 'true' });
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ----- Score panel and the season's gap chart -----

function scoreboard(data, players, extra) {
  const [a, b] = players;
  const leader = players.find((p) => p.uid === data.leader);
  let line;
  if (!data.races) line = 'No races scored yet. Points appear here after the first result of the season.';
  else if (!leader) line = `Level after ${plural(data.races, 'race')} · results through ${data.lastDate}`;
  else line = `${leader.name} leads by ${data.lead} · ${plural(data.races, 'race')} scored · results through ${data.lastDate}`;
  const side = (player) => el('div', { class: 'score__side' },
    el('div', { class: 'score__name' }, dot(player), player.name),
    el('div', { class: 'score__pts' }, String(data.totals[player.uid] || 0)),
    el('div', { class: 'score__stats' },
      `${plural(extra.won[player.uid] || 0, 'race')} won · ${plural(data.stats[player.uid].wins, 'win')} · ${plural(data.stats[player.uid].podiums, 'podium')}`));
  return el('section', { class: 'hero score' },
    el('p', { class: 'hero__label' }, 'Score'),
    el('div', { class: 'score__row' }, side(a), el('span', { class: 'vs' }, 'vs'), side(b)),
    shareBar(data, players),
    el('p', { class: 'hero__note' }, line),
    gapChart(extra.gap, players, extra.range),
    weekStrip(extra.week));
}

// Each player's share of all the points scored so far, as one split bar.
function shareBar(data, players) {
  const pts = players.map((p) => data.totals[p.uid] || 0);
  const total = pts[0] + pts[1];
  if (!total) return null;
  const pct = players.map((p, i) => Math.round((pts[i] / total) * 100));
  return el('div', { class: 'share', role: 'img', 'aria-label': players.map((p, i) => `${p.name} ${pct[i]}%`).join(', ') + ' of the points so far' },
    el('div', { class: 'share__bar' },
      players.map((p, i) => el('span', { class: `share__part share__part--${p.slot === 1 ? 1 : 0}`, style: `flex-grow: ${pts[i]}` }))),
    el('div', { class: 'share__labels', 'aria-hidden': 'true' },
      players.map((p, i) => el('span', {}, `${p.name} ${pct[i]}%`))));
}

// The races on now and in the coming week (before the season, the first few).
function weekStrip(week) {
  if (!week || !week.length) return null;
  const live = week.some((r) => r.live);
  return el('div', { class: 'week' },
    el('p', { class: 'week__label' }, live ? 'This week' : 'Coming up'),
    el('ul', { class: 'week__list' }, week.map((r) => el('li', { class: 'week__race' + (r.live ? ' week__race--live' : '') },
      el('span', { class: 'week__name' }, r.name),
      el('span', { class: 'week__when' }, r.live ? `Racing now · ${r.when}` : r.when)))));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// The gap between the two players over the season: above the middle line the
// first player is ahead, below it the second.
function gapChart(gap, players, range) {
  const points = gap.points;
  if (points.length < 2) return null;
  const [a, b] = players;
  const W = 1000;
  const H = 160;
  const last = points[points.length - 1];
  const from = range && range.from <= points[0].date + 86400000 && range.to >= last.date ? range.from : points[0].date;
  const to = range && range.from <= points[0].date + 86400000 && range.to >= last.date ? range.to : last.date;
  const max = Math.max(10, ...points.map((p) => Math.abs(p.gap)));
  const x = (d) => ((d - from) / Math.max(1, to - from)) * W;
  const y = (g) => H / 2 - (g / max) * (H / 2 - 6);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)} ${y(p.gap).toFixed(1)}`).join(' ');
  const area = `${line} L${x(last.date).toFixed(1)} ${H / 2} L${x(points[0].date).toFixed(1)} ${H / 2} Z`;
  const svg = `<svg class="gap__svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <defs><clipPath id="gap-top"><rect x="0" y="0" width="${W}" height="${H / 2}"/></clipPath>
    <clipPath id="gap-bottom"><rect x="0" y="${H / 2}" width="${W}" height="${H / 2}"/></clipPath></defs>
    <path class="gap__area gap__area--0" d="${area}" clip-path="url(#gap-top)"/>
    <path class="gap__area gap__area--1" d="${area}" clip-path="url(#gap-bottom)"/>
    <line class="gap__zero" x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" vector-effect="non-scaling-stroke"/>
    <path class="gap__line" d="${line}" vector-effect="non-scaling-stroke"/>
  </svg>`;
  const plot = el('div', { class: 'gap__plot' });
  plot.innerHTML = svg;
  const endTop = (y(last.gap) / H) * 100;
  plot.append(
    el('span', { class: 'gap__side gap__side--top' }, `${a.name} ahead`),
    el('span', { class: 'gap__side gap__side--bottom' }, `${b.name} ahead`),
    el('span', {
      class: `gap__end gap__end--${last.gap >= 0 ? 0 : 1}`,
      style: `left:${(x(last.date) / W) * 100}%;top:${endTop}%`,
    }, last.gap === 0 ? 'Level' : `+${Math.abs(last.gap)}`));

  // Month marks along the bottom.
  const ticks = [];
  const start = new Date(from);
  for (let m = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1); m <= to; m = Date.UTC(new Date(m).getUTCFullYear(), new Date(m).getUTCMonth() + 1, 1)) {
    ticks.push(el('span', { class: 'gap__tick', style: `left:${(x(m) / W) * 100}%` }, MONTHS[new Date(m).getUTCMonth()]));
  }
  const ahead = (g) => players[g > 0 ? 0 : 1].name;
  const facts = [
    gap.leadChanges ? `The lead has changed hands ${plural(gap.leadChanges, 'time')}` : 'The lead has not changed hands',
    gap.biggest && gap.biggest.gap ? `biggest lead: ${ahead(gap.biggest.gap)} by ${Math.abs(gap.biggest.gap)} (${formatDay(gap.biggest.date)})` : null,
  ].filter(Boolean).join(' · ');
  return el('figure', { class: 'gap' },
    el('figcaption', { class: 'gap__label' }, 'The gap, race by race'),
    plot,
    el('div', { class: 'gap__ticks', 'aria-hidden': 'true' }, ticks),
    el('p', { class: 'gap__facts' }, facts));
}

// ----- Races tab: every scored race and who won the day -----

function racePts(result, player, winner) {
  return el('span', { class: 'race-row__pts' + (winner === player.uid ? ' race-row__pts--won' : '') },
    dot(player), `+${result.pts[player.uid] || 0}`);
}

function racesPanel(results, players, races, me) {
  if (!results.length) {
    return el('section', { class: 'card' },
      el('p', { class: 'card__label' }, 'Race by race'),
      el('p', { class: 'field__hint' }, 'Nothing yet. After each race you will see who won the day, and every top-10 finish behind it.'));
  }
  const [a, b] = players;
  const nameOf = Object.fromEntries(players.map((p) => [p.uid, p.name]));
  const playerOf = Object.fromEntries(players.map((p) => [p.uid, p]));
  const mine = players.some((p) => p.uid === me) ? me : null;
  const list = el('ul', { class: 'race-list' });
  const empty = el('p', { class: 'field__hint race-empty', hidden: true }, 'None of your riders has a scoring finish yet.');

  const row = (r, only) => {
    const when = r.first === r.last ? formatDay(r.last) : `${formatDay(r.first)} – ${formatDay(r.last)}`;
    const verdict = r.winner ? `${nameOf[r.winner]} by ${r.margin}` : 'Level';
    const groups = finishGroups(r.finishes, only);
    const staged = groups.some((g) => g.stage);
    return el('li', { class: `race-row race-row--${r.winner ? (r.winner === a.uid ? 0 : 1) : 'level'}` },
      el('details', {},
        el('summary', { class: 'race-row__sum' },
          el('span', { class: 'race-row__when' }, when),
          el('span', { class: 'race-row__main' },
            el('span', { class: 'race-row__name' }, raceLabel(r.race, races)),
            el('span', { class: 'race-row__verdict' }, verdict)),
          el('span', { class: 'chip race-row__tier' }, r.tier || ''),
          racePts(r, a, r.winner),
          racePts(r, b, r.winner)),
        el('div', { class: 'finish-groups' }, groups.map((g) => el('div', { class: 'finish-group' },
          staged || groups.length > 1
            ? el('p', { class: 'finish-group__head' }, g.stage ? `${g.stage} · ${formatDay(g.date)}` : formatDay(g.date))
            : null,
          el('ul', { class: 'finish-list' }, g.finishes.map((f) => el('li', {},
            el('span', { class: 'finish-list__rider' }, dot(playerOf[f.owner] || a), f.rider,
              f.place === 1 ? el('span', { class: 'win-tag' }, g.stage ? 'Stage win' : 'Win') : null),
            el('span', { class: 'finish-list__place' }, ordinal(f.place)),
            el('span', { class: 'finish-list__pts' }, `+${f.pts}`)))))))));
  };

  function fill(only) {
    const shown = only ? results.filter((r) => r.finishes.some((f) => f.owner === only)) : results;
    render(list, shown.map((r) => row(r, only)));
    empty.hidden = shown.length > 0;
  }

  let filter = null;
  if (mine) {
    const buttons = [['all', 'All riders'], ['mine', 'My riders']].map(([id, label]) => {
      const button = el('button', { class: 'filter-chip', type: 'button', 'aria-pressed': String(id === 'all') }, label);
      button.addEventListener('click', () => {
        buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === button)));
        fill(id === 'mine' ? mine : null);
      });
      return button;
    });
    filter = el('div', { class: 'filter-chips', role: 'group', 'aria-label': 'Show finishes for' }, buttons);
  }
  fill(null);
  return el('section', { class: 'card' },
    el('div', { class: 'race-head' },
      el('p', { class: 'card__label' }, 'Race by race'),
      filter,
      el('p', { class: 'race-head__hint' }, 'Tap a race for the finishes, newest first')),
    list, empty);
}

// ----- Pick vs pick tab: first pick against first pick, and so on -----

function picksPanel(data, players) {
  const { rows, won } = pickPairs(data.rosters, players.map((p) => p.uid));
  if (!rows.length) return el('section', { class: 'card' }, el('p', { class: 'field__hint' }, 'No picks yet.'));
  const [a, b] = players;
  const side = (s, player, wins) => el('span', { class: `pvp__side pvp__side--${player.slot === 1 ? 1 : 0}` + (wins ? ' pvp__side--won' : '') },
    el('span', { class: 'pvp__rider' }, s ? s.rider : '—', s && s.swapped ? el('span', { class: 'pvp__swap', title: 'Swapped into this pick' }, 'swap') : null),
    el('span', { class: 'pvp__pts' }, String(s ? s.pts : 0)));
  const summary = won[0] === won[1]
    ? `Level on picks won, ${won[0]}–${won[1]}`
    : `${players[won[0] > won[1] ? 0 : 1].name} wins more picks, ${Math.max(...won)}–${Math.min(...won)}`;
  return el('section', { class: 'card' },
    el('div', { class: 'race-head' },
      el('p', { class: 'card__label' }, 'Pick vs pick'),
      el('p', { class: 'race-head__hint' }, summary)),
    el('p', { class: 'field__hint' }, 'Each pick against the other player’s pick in the same order. Points include any rider swapped in.'),
    el('div', { class: 'pvp__head', 'aria-hidden': 'true' },
      el('span', {}, dot(a), a.name), el('span', {}, 'Pick'), el('span', {}, b.name, dot(b))),
    el('ol', { class: 'pvp' }, rows.map((r) => el('li', { class: 'pvp__row' },
      side(r.sides[0], a, r.winner === 0),
      el('span', { class: 'pvp__slot' }, String(r.slot)),
      side(r.sides[1], b, r.winner === 1)))));
}

// ----- Rosters tab -----

function rosterCard(data, player) {
  const rows = data.rosters[player.uid] || [];
  const items = [];
  rows.forEach((row) => {
    if (!row.isSub && row.slot % TIER_GROUP_SIZE === 1) {
      const tier = data.tiers[(row.slot - 1) / TIER_GROUP_SIZE];
      items.push(el('li', { class: 'roster__tier' },
        el('span', {}, tier.label), el('span', {}, `${tier.pts[player.uid] || 0} pts`)));
    }
    items.push(el('li', { class: 'roster__row' + (row.isSub ? ' roster__row--sub' : '') + (row.dropped ? ' roster__row--dropped' : '') },
      el('span', { class: 'roster__slot' }, row.isSub ? '↳' : String(row.slot)),
      el('span', { class: 'roster__rider' }, row.rider),
      el('span', { class: 'roster__pts' }, String(row.pts))));
  });
  return el('section', { class: 'card' },
    el('div', { class: 'roster__head' }, managerTag(player), el('span', { class: 'roster__count' }, `${data.totals[player.uid] || 0} pts`)),
    rows.length ? el('ul', { class: 'roster__table' }, items) : el('p', { class: 'field__hint' }, 'No riders yet.'));
}

function freeAgentsCard(data) {
  const top = data.freeAgents.slice(0, 10);
  return el('section', { class: 'card' },
    el('p', { class: 'card__label' }, 'Best riders nobody drafted'),
    top.length
      ? el('ol', { class: 'plain-list' }, top.map((r) => el('li', {},
        el('span', { class: 'roster__slot' }, String(r.rank)),
        el('span', { class: 'roster__rider' }, r.rider),
        el('span', { class: 'roster__pts' }, String(r.pts)))))
      : el('p', { class: 'field__hint' }, 'This fills in once races have been scored.'));
}

function transfersCard(transfers, playerOf) {
  const log = transferLog(transfers);
  if (!log.length) return null;
  return el('section', { class: 'card' },
    el('p', { class: 'card__label' }, 'Transfers'),
    el('ul', { class: 'result-list' }, log.map((move) => el('li', {},
      el('span', { class: 'result-list__date' }, move.race.split(' ')[0]),
      el('span', { class: 'result-list__main' },
        el('span', { class: 'result-list__rider' }, dot(playerOf[move.uid] || { slot: 0 }), `${move.inName} in`),
        el('span', { class: 'result-list__race' }, `${move.outName} out · before the ${move.race}`)),
      el('span', { class: 'result-list__pts' }, '')))));
}

// ----- Calendar tab -----

const STATE_LABEL = { live: 'Racing now', next: 'Next up', later: '' };
const STAR = '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><path d="M12 2l2.9 6.5 7.1.7-5.4 4.8 1.6 7L12 17.3 5.8 21l1.6-7L2 9.2l7.1-.7z" fill="currentColor"/></svg>';

// The season as a board: one square per race in date order, snaking left to
// right then back. A scored square takes the colour of whoever won the race.
function calendarPanel(rows, players) {
  if (!rows.length) {
    return el('section', { class: 'card' },
      el('p', { class: 'card__label' }, 'Race calendar'),
      el('p', { class: 'field__hint' }, 'The calendar is not available right now.'));
  }
  const [a, b] = players;
  const nameOf = Object.fromEntries(players.map((p) => [p.uid, p.name]));
  const square = (row, i) => {
    const r = row.result;
    const won = r ? (r.winner ? (r.winner === a.uid ? 'won-0' : 'won-1') : 'level') : null;
    const wide = boardPlace(i, 10);
    const mid = boardPlace(i, 5);
    const mark = row.tier === 'Tier 1' ? el('span', { class: 'board-sq__star', title: 'Tier 1' }) : el('span', { class: 'board-sq__tier' }, row.tier.replace('Tier ', 'T'));
    if (row.tier === 'Tier 1') mark.innerHTML = STAR;
    const said = r
      ? `${nameOf[a.uid]} ${r.pts[a.uid] || 0}, ${nameOf[b.uid]} ${r.pts[b.uid] || 0}${r.winner ? `, won by ${nameOf[r.winner]}` : ', level'}`
      : STATE_LABEL[row.state] || 'still to come';
    return el('li', {
      class: ['board-sq', `board-sq--${row.state}`, row.tier === 'Tier 1' ? 'board-sq--t1' : '', won ? `board-sq--${won}` : ''].filter(Boolean).join(' '),
      style: `--r10:${wide.row};--c10:${wide.col};--r5:${mid.row};--c5:${mid.col}`,
      'aria-label': `Race ${i + 1}: ${row.name}, ${row.when}, ${row.tier}. ${said}.`,
      id: row.state === 'next' || row.state === 'live' ? 'cal-now' : null,
    },
    el('span', { class: 'board-sq__top', 'aria-hidden': 'true' }, el('span', { class: 'board-sq__num' }, String(i + 1)), mark),
    el('span', { class: 'board-sq__name', 'aria-hidden': 'true' }, row.name),
    el('span', { class: 'board-sq__when', 'aria-hidden': 'true' }, row.when),
    r
      ? el('span', { class: 'board-sq__pts', 'aria-hidden': 'true' },
        el('span', { class: 'board-sq__p0' + (r.winner === a.uid ? ' board-sq__p--won' : '') }, `+${r.pts[a.uid] || 0}`),
        el('span', { class: 'board-sq__p1' + (r.winner === b.uid ? ' board-sq__p--won' : '') }, `+${r.pts[b.uid] || 0}`))
      : (STATE_LABEL[row.state] ? el('span', { class: 'board-sq__state', 'aria-hidden': 'true' }, STATE_LABEL[row.state]) : null));
  };
  const key = (cls, label) => el('span', { class: 'board-key__item' }, el('span', { class: `board-key__swatch ${cls}` }), label);
  const starKey = el('span', { class: 'board-key__item' }, el('span', { class: 'board-sq__star' }), 'Tier 1');
  starKey.firstChild.innerHTML = STAR;
  const scored = rows.filter((r) => r.result).length;
  return el('section', { class: 'card' },
    el('div', { class: 'race-head' },
      el('p', { class: 'card__label' }, `The season board · ${rows.length} races`),
      el('p', { class: 'race-head__hint' }, scored ? `${scored} scored, ${rows.length - scored} to go` : 'Read left to right, then back')),
    el('div', { class: 'board-key' },
      key('board-key__swatch--0', `${a.name} won`), key('board-key__swatch--1', `${b.name} won`),
      key('board-key__swatch--level', 'Level'), key('board-key__swatch--next', 'Next up'), starKey),
    el('ol', { class: 'board' }, rows.map(square)));
}

// ----- Tabs -----

const TABS = [
  { id: 'races', label: 'Race by race' },
  { id: 'picks', label: 'Pick vs pick' },
  { id: 'rosters', label: 'Rosters' },
  { id: 'calendar', label: 'Calendar' },
];

function tabbed(panels) {
  const wanted = (location.hash || '').slice(1);
  let current = TABS.some((t) => t.id === wanted) ? wanted : 'races';
  const buttons = {};
  const bar = el('div', { class: 'dash-tabs', role: 'tablist', 'aria-label': 'Dashboard views' },
    TABS.map((t) => {
      buttons[t.id] = el('button', {
        class: 'dash-tabs__tab', type: 'button', role: 'tab', id: `tab-${t.id}`, 'aria-controls': `panel-${t.id}`,
      }, t.label);
      buttons[t.id].addEventListener('click', () => show(t.id, true));
      return buttons[t.id];
    }));
  const wrapped = TABS.map((t) => el('div', { class: 'dash-panel', role: 'tabpanel', id: `panel-${t.id}`, 'aria-labelledby': `tab-${t.id}` }, panels[t.id]));
  function show(id, fromClick) {
    current = id;
    TABS.forEach((t, i) => {
      buttons[t.id].setAttribute('aria-selected', String(t.id === id));
      wrapped[i].hidden = t.id !== id;
    });
    if (fromClick && history.replaceState) history.replaceState(null, '', `#${id}`);
  }
  show(current, false);
  return [bar, ...wrapped];
}

// The score panel and the three tabs, worked out from a league's draft,
// transfers and the results. Shared by real leagues and the example league.
function dashboardView({ players, draft, transfers, feed, races, me = null }) {
  const owners = players.map((p) => p.uid);
  const data = computeAnnual({
    owners,
    entries: entriesWithTransfers(draft, transfers),
    // Tiers come from the results spreadsheet's schedule; the race calendar
    // has the same races and tiers, and is used if the sheet has none.
    schedule: feed.schedule && feed.schedule.length ? feed.schedule : scheduleFromCalendar(races),
    results: feed.results,
    defaultYear: feed.year,
  });
  const results = raceResults(data.history, owners);
  const range = races.length
    ? { from: Math.min(...races.map((r) => isoDay(r.start))) - 86400000, to: Math.max(...races.map((r) => isoDay(r.end))) }
    : null;
  const extra = { won: racesWon(results, owners), gap: gapSeries(data.timeline, owners), range, week: racesThisWeek(races) };
  const playerOf = Object.fromEntries(players.map((p) => [p.uid, p]));

  const view = [
    scoreboard(data, players, extra),
    ...tabbed({
      races: racesPanel(results, players, races, me),
      picks: picksPanel(data, players),
      rosters: [
        el('div', { class: 'dash-grid' }, players.map((p) => rosterCard(data, p))),
        el('div', { class: 'dash-grid' }, freeAgentsCard(data), transfersCard(transfers, playerOf)),
      ],
      calendar: calendarPanel(calendarRows(races, results), players),
    }),
  ];
  return { data, view };
}

async function open(user) {
  render(app, loading('Loading the dashboard'));
  try {
    const league = await getLeague(leagueId);
    if (!league) {
      render(app,
        notice('This league does not exist, or you are not one of its two players.'),
        el('a', { class: 'btn', href: 'index.html' }, 'Your leagues'));
      return;
    }
    document.title = `${league.name} · Annual dashboard · VeloDraft League`;
    leagueNav(league, user.uid, 'dashboard');
    const players = describeLeague(league, user.uid).players;
    const draft = league.memberIds.length === 2 ? await getDraft(league.id, GAME) : null;

    if (!draft || draft.status !== 'done') {
      const made = draft ? draft.picks.length : 0;
      render(app, heading(league),
        el('section', { class: 'card' },
          el('p', { class: 'card__label' }, 'Draft first'),
          el('p', { class: 'card__text' }, draft && draft.status === 'live'
            ? `The Annual draft is under way: ${made} of ${draft.total} picks made. The dashboard opens when it is complete.`
            : 'The dashboard opens once the Annual draft is complete.'),
          el('a', { class: 'btn btn--primary', href: draftHref }, 'Go to the draft room')));
      return;
    }

    // Swaps are optional extras: the dashboard still works if they cannot be read.
    let transfers = null;
    try {
      transfers = await getTransfers(league.id, GAME);
    } catch (error) {
      console.error(error);
    }

    let feed = { schedule: [], results: [], year: SEASON };
    let feedProblem = null;
    const [feedResult, calendar] = await Promise.all([
      loadAnnualFeed().then((f) => ({ ok: f }), (error) => ({ error })),
      loadRaceCalendar().catch((error) => { console.error(error); return null; }),
    ]);
    if (feedResult.ok) {
      feed = feedResult.ok;
    } else {
      console.error(feedResult.error);
      feedProblem = notice('Race results could not be loaded right now, so scores are not shown. Rosters are below.',
        { action: el('button', { class: 'btn btn--small', type: 'button', onclick: () => open(user) }, 'Retry') });
    }
    const races = calendar ? calendar.races : [];

    const { data, view } = dashboardView({ players, draft, transfers, feed, races, me: user.uid });
    if (data.races) leagueNav(league, user.uid, 'dashboard', { note: `Results through ${data.lastDate}` });
    render(app, feedProblem, heading(league), view);
  } catch (error) {
    render(app, notice(friendlyError(error) || 'Could not load the dashboard.',
      { action: el('button', { class: 'btn btn--small', type: 'button', onclick: () => open(user) }, 'Retry') }));
  }
}

// The example league: two made-up players and a made-up draft, scored on a
// finished season's real results (built by tools/build-example.mjs). Read
// from a file; it never touches the database, and needs no sign-in.
async function openExample() {
  render(app, loading('Loading the example league'));
  try {
    const response = await fetch(EXAMPLE_URL);
    if (!response.ok) throw new Error(`Example league: ${response.status}`);
    const example = await response.json();
    document.title = 'Example league · VeloDraft League';
    const { data, view } = dashboardView({
      players: example.players,
      draft: { picks: example.picks },
      transfers: null,
      feed: { schedule: example.schedule, results: example.results, year: example.season },
      races: example.races,
      me: 'you',
    });
    setNav({
      segments: [],
      tabs: [
        { label: 'Example: Vuelta', href: 'gt.html?example' },
        { label: 'Example: season-long', href: 'annual.html?example', active: true },
        { label: 'Challenge a friend', href: 'create.html' },
      ],
      matchup: { players: example.players },
      note: `Example · real ${example.season} results`,
    });
    render(app,
      el('section', { class: 'example-banner' },
        el('div', {},
          el('p', { class: 'example-banner__title' }, 'This is an example league'),
          el('p', { class: 'example-banner__text' },
            `“You” and “Friend” are made up, and so is their draft. The race results are real, from the ${example.season} season, so you can see how a whole year plays out: ${data.races} races, scored head to head.`)),
        el('a', { class: 'btn btn--primary', href: 'create.html' }, 'Challenge a friend')),
      el('div', { class: 'page-head' },
        el('div', {},
          el('p', { class: 'eyebrow' }, `${example.season} season · Example league`),
          el('h1', { class: 'title' }, 'Dashboard'))),
      view);
  } catch (error) {
    console.error(error);
    render(app, notice('The example league could not be loaded right now.',
      { action: el('button', { class: 'btn btn--small', type: 'button', onclick: openExample }, 'Retry') }));
  }
}

watchUser((user) => {
  showUser(user);
  if (EXAMPLE) {
    if (!app.dataset.example) {
      app.dataset.example = 'shown';
      openExample();
    }
  } else if (!leagueId) {
    render(app, notice('That link is missing its league.'), el('a', { class: 'btn', href: 'index.html' }, 'Home'));
  } else if (user) {
    open(user);
  } else {
    render(app, signInCard('Sign in to see this dashboard.'));
  }
});
