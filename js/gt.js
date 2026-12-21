// Grand Tour dashboard.
//   gt.html?league=ID&game=giro   a league's Grand Tour: its draft and swaps
//                                 from the database, scored on the shared
//                                 results feed, live
//   gt.html (or ?example)         the example league: two made-up players and
//                                 a made-up draft, scored on the real 2026
//                                 Vuelta (built by tools/build-gt-example.mjs)
import { watchUser } from './firebase.js';
import { getLeague, watchDraft, watchTransfers } from './data.js';
import { loadGtFeed } from './feed.js';
import { describeLeague } from './league-model.js';
import { riderKey } from './draft-model.js';
import {
  gtCalendar, isGrandTour, gtMoves, openRestDay, nextRestDay, racePhase, latestStage, draftWindowState, leftRace,
} from './gt-model.js';
import { rosterState } from './transfer-model.js';
import { computeGrandTour, JERSEYS, GT_TIER_SIZE } from './gt-engine.js';
import { pickPairs } from './dashboard-model.js';
import { dateRange } from './season-model.js';
import {
  el, render, loading, notice, mountShell, showUser, managerTag, setNav, mainTabs, leagueNav, signInCard, friendlyError,
} from './ui.js';

const app = document.getElementById('app');
const EXAMPLE_URL = 'data/example-vuelta.json';
mountShell();

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
function ordinal(n) {
  const teens = n % 100;
  if (teens >= 11 && teens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
}
const dot = (player) => el('span', { class: `dot dot--${player && player.slot === 1 ? 1 : 0}`, 'aria-hidden': 'true' });
const day = (iso) => dateRange(iso);

// ----- Score panel -----

function scoreboard(data, players, race) {
  const [a, b] = players;
  const leader = players.find((p) => p.uid === data.leader);
  const done = data.latest === race.stages;
  // "You win", "Friend wins": the example's first player is called You.
  const verb = (name) => (name === 'You' || /\(you\)$/.test(name) ? (done ? 'win' : 'lead') : (done ? 'wins' : 'leads'));
  const line = !data.stagesDone
    ? 'No stages raced yet.'
    : leader
      ? `${/\(you\)$/.test(leader.name) ? 'You' : leader.name} ${verb(leader.name)} by ${data.lead} · after stage ${data.latest} of ${race.stages}`
      : `Level after stage ${data.latest} of ${race.stages}`;
  const side = (p) => {
    const parts = data.parts[p.uid];
    return el('div', { class: 'score__side' },
      el('div', { class: 'score__name' }, dot(p), p.name),
      el('div', { class: 'score__pts' }, String(data.totals[p.uid] || 0)),
      el('div', { class: 'score__stats' },
        `${plural(data.stats[p.uid].wins, 'stage win')} · ${plural(data.stats[p.uid].daysWon, 'day')} won`),
      el('div', { class: 'score__stats gt-parts' },
        `Stages ${parts.stage} · GC ${parts.gc} · Jerseys ${parts.jersey}`));
  };
  return el('section', { class: 'hero score' },
    el('p', { class: 'hero__label' }, done ? 'Final score' : 'Score'),
    el('div', { class: 'score__row' }, side(a), el('span', { class: 'vs' }, 'vs'), side(b)),
    shareBar(data, players),
    el('p', { class: 'hero__note' }, line),
    gapChart(data, players));
}

function shareBar(data, players) {
  const pts = players.map((p) => data.totals[p.uid] || 0);
  const total = pts[0] + pts[1];
  if (!total) return null;
  const pct = pts.map((n) => Math.round((n / total) * 100));
  return el('div', { class: 'share', role: 'img', 'aria-label': players.map((p, i) => `${p.name} ${pct[i]}%`).join(', ') + ' of the points' },
    el('div', { class: 'share__bar' },
      players.map((p, i) => el('span', { class: `share__part share__part--${p.slot === 1 ? 1 : 0}`, style: `flex-grow: ${pts[i]}` }))),
    el('div', { class: 'share__labels', 'aria-hidden': 'true' },
      players.map((p, i) => el('span', {}, `${p.name} ${pct[i]}%`))));
}

// The gap after each stage: above the middle line the first player is ahead.
function gapChart(data, players) {
  const [a, b] = players;
  const points = data.days.map((d) => ({ stage: d.stage, gap: d.standing[a.uid] - d.standing[b.uid] }));
  if (points.length < 2) return null;
  const W = 1000;
  const H = 160;
  const first = points[0].stage;
  const lastStage = points[points.length - 1].stage;
  const max = Math.max(10, ...points.map((p) => Math.abs(p.gap)));
  const x = (s) => ((s - first) / Math.max(1, lastStage - first)) * W;
  const y = (g) => H / 2 - (g / max) * (H / 2 - 6);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.stage).toFixed(1)} ${y(p.gap).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  const area = `${line} L${x(last.stage).toFixed(1)} ${H / 2} L${x(first).toFixed(1)} ${H / 2} Z`;
  const plot = el('div', { class: 'gap__plot' });
  plot.innerHTML = `<svg class="gap__svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <defs><clipPath id="gt-gap-top"><rect x="0" y="0" width="${W}" height="${H / 2}"/></clipPath>
    <clipPath id="gt-gap-bottom"><rect x="0" y="${H / 2}" width="${W}" height="${H / 2}"/></clipPath></defs>
    <path class="gap__area gap__area--0" d="${area}" clip-path="url(#gt-gap-top)"/>
    <path class="gap__area gap__area--1" d="${area}" clip-path="url(#gt-gap-bottom)"/>
    <line class="gap__zero" x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" vector-effect="non-scaling-stroke"/>
    <path class="gap__line" d="${line}" vector-effect="non-scaling-stroke"/>
  </svg>`;
  plot.append(
    el('span', { class: 'gap__side gap__side--top' }, `${a.name} ahead`),
    el('span', { class: 'gap__side gap__side--bottom' }, `${b.name} ahead`),
    el('span', { class: `gap__end gap__end--${last.gap >= 0 ? 0 : 1}${x(last.stage) < W * 0.55 ? ' gap__end--early' : ''}`, style: `left:${(x(last.stage) / W) * 100}%;top:${(y(last.gap) / H) * 100}%` },
      last.gap === 0 ? 'Level' : `+${Math.abs(last.gap)}`));
  const ticks = points.filter((p) => p.stage === first || p.stage % 5 === 0 || p.stage === lastStage)
    // Labels closer than 8% of the width would overlap on a phone: keep the
    // last one and drop the one before it.
    .filter((p, i, list) => i === list.length - 1 || (x(list[list.length - 1].stage) - x(p.stage)) / W > 0.08)
    .map((p) => el('span', { class: 'gap__tick', style: `left:${(x(p.stage) / W) * 100}%` }, `S${p.stage}`));
  let changes = 0;
  let prev = 0;
  for (const p of points) {
    const side = Math.sign(p.gap);
    if (side && prev && side !== prev) changes += 1;
    if (side) prev = side;
  }
  const big = points.reduce((m, p) => (Math.abs(p.gap) > Math.abs(m.gap) ? p : m), points[0]);
  const facts = [
    changes ? `The lead changed hands ${plural(changes, 'time')}` : 'The lead never changed hands',
    big.gap ? `biggest lead: ${players[big.gap > 0 ? 0 : 1].name} by ${Math.abs(big.gap)} after stage ${big.stage}` : null,
  ].filter(Boolean).join(' · ');
  return el('figure', { class: 'gap' },
    el('figcaption', { class: 'gap__label' }, 'The gap, stage by stage'),
    plot,
    el('div', { class: 'gap__ticks', 'aria-hidden': 'true' }, ticks),
    el('p', { class: 'gap__facts' }, facts));
}

// ----- Stage by stage -----

function stagesPanel(data, players, me) {
  const [a, b] = players;
  const playerOf = Object.fromEntries(players.map((p) => [p.uid, p]));
  const list = el('ul', { class: 'race-list' });
  const pts = (d, p) => el('span', { class: 'race-row__pts' + (d.winner === p.uid ? ' race-row__pts--won' : '') }, dot(p), `+${d.pts[p.uid] || 0}`);
  const row = (d, only) => {
    if (!d.ran) {
      return el('li', { class: 'race-row race-row--level' },
        el('div', { class: 'race-row__sum race-row__sum--flat' },
          el('span', { class: 'race-row__when' }, day(d.date)),
          el('span', { class: 'race-row__main' },
            el('span', { class: 'race-row__name' }, `Stage ${d.stage}`),
            el('span', { class: 'race-row__verdict' }, 'Neutralised: no result, no points')),
          el('span', { class: 'chip race-row__tier' }, ''), pts(d, a), pts(d, b)));
    }
    const holder = d.winnerOwner ? playerOf[d.winnerOwner] : null;
    const verdict = d.winner ? `${playerOf[d.winner].name} by ${d.margin}` : 'Level';
    const finishes = d.finishes.filter((f) => !only || f.owner === only).sort((x, y) => x.place - y.place);
    return el('li', { class: `race-row race-row--${d.winner ? (d.winner === a.uid ? 0 : 1) : 'level'}` },
      el('details', {},
        el('summary', { class: 'race-row__sum' },
          el('span', { class: 'race-row__when' }, day(d.date)),
          el('span', { class: 'race-row__main' },
            el('span', { class: 'race-row__name' }, `Stage ${d.stage}`),
            el('span', { class: 'race-row__verdict' }, verdict,
              el('span', { class: 'race-row__winner' }, ` · won by ${d.winnerRider}`))),
          el('span', { class: 'chip race-row__tier', title: 'Stage winner' }, holder ? dot(holder) : null, d.winnerRider),
          pts(d, a), pts(d, b)),
        el('div', { class: 'finish-groups' },
          el('div', { class: 'finish-group' },
            finishes.length
              ? el('ul', { class: 'finish-list' }, finishes.map((f) => el('li', {},
                el('span', { class: 'finish-list__rider' }, dot(playerOf[f.owner]), f.rider,
                  f.place === 1 ? el('span', { class: 'win-tag' }, 'Stage win') : null),
                el('span', { class: 'finish-list__place' }, ordinal(f.place)),
                el('span', { class: 'finish-list__pts' }, `+${f.pts}`))))
              : el('p', { class: 'field__hint' }, 'No drafted rider in the top 12.'),
            el('p', { class: 'finish-group__head gt-after' },
              `After stage ${d.stage}: ${a.name} ${d.standing[a.uid]} – ${d.standing[b.uid]} ${b.name}, GC and jerseys included`)))));
  };
  const shownDays = [...data.days].reverse();
  const empty = el('p', { class: 'field__hint race-empty', hidden: true }, 'None of your riders has scored yet.');
  const fill = (only) => {
    const shown = only ? shownDays.filter((d) => d.finishes.some((f) => f.owner === only)) : shownDays;
    render(list, shown.map((d) => row(d, only)));
    empty.hidden = shown.length > 0;
  };
  const buttons = [['all', 'All riders'], ['mine', 'My riders']].map(([id, label]) => {
    const button = el('button', { class: 'filter-chip', type: 'button', 'aria-pressed': String(id === 'all') }, label);
    button.addEventListener('click', () => {
      buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === button)));
      fill(id === 'mine' ? me : null);
    });
    return button;
  });
  fill(null);
  return el('section', { class: 'card' },
    el('div', { class: 'race-head' },
      el('p', { class: 'card__label' }, 'Stage by stage'),
      el('div', { class: 'filter-chips', role: 'group', 'aria-label': 'Show finishes for' }, buttons),
      el('p', { class: 'race-head__hint' }, 'Tap a stage for your riders’ finishes, newest first')),
    el('p', { class: 'field__hint' }, 'The top 12 of every stage score 12, 10, 9 … 1. Each row shows the stage points; the GC and jerseys are counted in the score as they stand.'),
    list, empty);
}

// ----- Standings: the GC and the three jerseys, with who holds each rider -----

function standingsPanel(data, players) {
  const playerOf = Object.fromEntries(players.map((p) => [p.uid, p]));
  const table = (title, rows, note) => el('section', { class: 'card' },
    el('div', { class: 'race-head' }, el('p', { class: 'card__label' }, title), note ? el('p', { class: 'race-head__hint' }, note) : null),
    rows.length
      ? el('ol', { class: 'plain-list gt-standing' }, rows.map((r) => el('li', { class: r.owner ? '' : 'gt-standing--free' },
        el('span', { class: 'roster__slot' }, String(r.place)),
        el('span', { class: 'roster__rider' }, r.owner ? dot(playerOf[r.owner]) : el('span', { class: 'dot dot--none', 'aria-hidden': 'true' }), r.rider,
          r.owner ? null : el('span', { class: 'gt-standing__free' }, 'undrafted')),
        el('span', { class: 'roster__pts' }, `+${r.pts}`))))
      : el('p', { class: 'field__hint' }, 'Not out yet.'));
  return [
    el('p', { class: 'field__hint gt-standing__intro' },
      `As they stand after stage ${data.standings.stage}. These points are not added up stage by stage: they move as riders gain or lose places.`),
    el('div', { class: 'dash-grid' },
      table('General classification', data.standings.gc, '40, 35, 30 … 10'),
      el('div', { class: 'stack' }, JERSEYS.map((j) => table(`${j.label} jersey`, data.standings.jerseys[j.id] || [], '12, 8, 4')))),
  ];
}

// ----- Pick vs pick -----

function picksPanel(data, players) {
  const { rows, won } = pickPairs(data.rosters, players.map((p) => p.uid));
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

// ----- Rosters -----

function rosterCard(data, player, teamOf) {
  const items = [];
  for (const row of data.rosters[player.uid] || []) {
    if (!row.isSub && row.slot % GT_TIER_SIZE === 1) {
      const tier = data.tiers[(row.slot - 1) / GT_TIER_SIZE];
      items.push(el('li', { class: 'roster__tier' }, el('span', {}, tier.label), el('span', {}, `${tier.pts[player.uid] || 0} pts`)));
    }
    const split = [row.stage ? `stages ${row.stage}` : null, row.gc ? `GC ${row.gc}` : null, row.jersey ? `jerseys ${row.jersey}` : null].filter(Boolean).join(' · ');
    const when = row.isSub ? `in after stage ${row.from - 1}` : row.dropped ? `out after stage ${row.to}` : '';
    items.push(el('li', { class: 'roster__row' + (row.isSub ? ' roster__row--sub' : '') + (row.dropped ? ' roster__row--dropped' : ''), title: split || 'No points' },
      el('span', { class: 'roster__slot' }, row.isSub ? '↳' : String(row.slot)),
      el('span', { class: 'roster__rider' }, row.rider,
        el('span', { class: 'gt-roster__meta' }, [teamOf[row.key], when].filter(Boolean).join(' · '))),
      el('span', { class: 'roster__pts' }, String(row.pts))));
  }
  return el('section', { class: 'card' },
    el('div', { class: 'roster__head' }, managerTag(player), el('span', { class: 'roster__count' }, `${data.totals[player.uid] || 0} pts`)),
    el('ul', { class: 'roster__table' }, items));
}

function freeAgentsCard(data) {
  const top = data.freeAgents.slice(0, 10);
  return el('section', { class: 'card' },
    el('p', { class: 'card__label' }, 'Best riders nobody drafted'),
    el('ol', { class: 'plain-list' }, top.map((r) => el('li', {},
      el('span', { class: 'roster__slot' }, String(r.rank)),
      el('span', { class: 'roster__rider' }, r.rider),
      el('span', { class: 'roster__pts' }, String(r.pts))))));
}

function swapsCard(moves, players) {
  if (!moves || !moves.length) return null;
  const playerOf = Object.fromEntries(players.map((p) => [p.uid, p]));
  return el('section', { class: 'card' },
    el('p', { class: 'card__label' }, 'Swaps'),
    el('p', { class: 'field__hint' }, 'Up to 3 swaps each on every rest day, plus injury swaps. A rider swapped in scores from the next stage, in full.'),
    el('ul', { class: 'result-list' }, moves.map((m) => el('li', {},
      el('span', { class: 'result-list__date' }, `S${m.afterStage}`),
      el('span', { class: 'result-list__main' },
        el('span', { class: 'result-list__rider' }, dot(playerOf[m.uid]), `${m.inName} in`),
        el('span', { class: 'result-list__race' }, `${m.outName} out · ${m.window === 'injury' ? 'injury swap' : 'rest day'} after stage ${m.afterStage}`)),
      el('span', { class: 'result-list__pts' }, '')))));
}

// ----- Tabs -----

const TABS = [
  { id: 'stages', label: 'Stage by stage' },
  { id: 'standings', label: 'GC & jerseys' },
  { id: 'picks', label: 'Pick vs pick' },
  { id: 'rosters', label: 'Rosters' },
];

function tabbed(panels) {
  const wanted = (location.hash || '').slice(1);
  let current = TABS.some((t) => t.id === wanted) ? wanted : 'stages';
  const buttons = {};
  const bar = el('div', { class: 'dash-tabs', role: 'tablist', 'aria-label': 'Dashboard views' },
    TABS.map((t) => {
      buttons[t.id] = el('button', { class: 'dash-tabs__tab', type: 'button', role: 'tab', id: `tab-${t.id}`, 'aria-controls': `panel-${t.id}` }, t.label);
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

// The score panel and the four tabs for a Grand Tour league.
function gtDashboard({ players, picks, moves, stages, race, me }) {
  const data = computeGrandTour({ owners: players.map((p) => p.uid), picks, moves, stages });
  const teamOf = Object.fromEntries(picks.filter((p) => p.team).map((p) => [p.key, p.team]));
  return {
    data,
    view: [
      scoreboard(data, players, race),
      ...tabbed({
        stages: stagesPanel(data, players, me),
        standings: standingsPanel(data, players),
        picks: picksPanel(data, players),
        rosters: [
          el('div', { class: 'dash-grid' }, players.map((p) => rosterCard(data, p, teamOf))),
          el('div', { class: 'dash-grid' }, freeAgentsCard(data), swapsCard(moves, players)),
        ],
      }),
    ],
  };
}

async function openExample() {
  render(app, loading('Loading the example league'));
  try {
    const response = await fetch(EXAMPLE_URL);
    if (!response.ok) throw new Error(`Example league: ${response.status}`);
    const ex = await response.json();
    const race = { name: ex.race, stages: ex.stages.length };
    const first = ex.stages[0].date;
    const last = ex.stages[ex.stages.length - 1].date;
    document.title = `Example: ${ex.season} ${ex.race} · VeloDraft League`;
    const { view } = gtDashboard({ players: ex.players, picks: ex.picks, moves: ex.moves, stages: ex.stages, race, me: 'you' });
    setNav({ segments: [], matchup: { players: ex.players }, note: `Example · real ${ex.season} results` });
    render(app,
      el('section', { class: 'example-banner' },
        el('div', {},
          el('p', { class: 'example-banner__title' }, 'This is an example Grand Tour league'),
          el('p', { class: 'example-banner__text' },
            `“You” and “Friend” are made up, and so is their draft: 20 riders each, snake order, Pogačar left out. The results are real, from the ${ex.season} ${ex.race}, ${ex.route}, so you can see how three weeks play out stage by stage. `,
            el('a', { href: 'annual.html?example' }, 'See the season-long example too.'))),
        el('a', { class: 'btn btn--primary', href: 'create.html' }, 'Challenge a friend')),
      el('div', { class: 'page-head' },
        el('div', {},
          el('p', { class: 'eyebrow' }, `${ex.season} ${ex.race} · ${dateRange(first, last)} · Example league`),
          el('h1', { class: 'title' }, ex.race))),
      view);
  } catch (error) {
    console.error(error);
    render(app, notice('The example league could not be loaded right now.',
      { action: el('button', { class: 'btn btn--small', type: 'button', onclick: openExample }, 'Retry') }));
  }
}

// ----- A league's Grand Tour -----

const params = new URLSearchParams(location.search);
const leagueId = params.get('league');
const GAME = isGrandTour(params.get('game')) ? params.get('game') : null;
const live = { league: null, user: null, draft: undefined, transfers: undefined, feed: null, stops: [] };

const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);

// What needs doing now, above the score: draft, swaps or an injury request.
function nextUp(cal, me, players) {
  const { draft, transfers } = live;
  const id = encodeURIComponent(leagueId);
  const swapsHref = `gt-swaps.html?league=${id}&game=${GAME}`;
  const friend = players.find((p) => p.uid !== me);
  const injury = transfers && transfers.injury;
  if (injury) {
    const mine = injury.by === me;
    return notice(mine
      ? `Your injury swap (${injury.outName} out, ${injury.inName} in) is waiting for ${friend ? friend.name : 'your friend'} to approve.`
      : `${friend ? friend.name : 'Your friend'} asked for an injury swap: ${injury.outName} out, ${injury.inName} in.`,
    { action: el('a', { class: 'btn btn--small btn--primary', href: swapsHref }, mine ? 'See it' : 'Approve or decline') });
  }
  // One of your riders left the race (per ProCyclingStats): suggest a swap.
  if (draft && draft.status === 'done' && live.feed && racePhase(GAME) === 'on') {
    const gone = leftRace(live.feed.stages);
    const mine = [...rosterState(draft, transfers).holders.values()].filter((r) => r.uid === me && gone.has(r.key));
    if (mine.length && !openRestDay(GAME)) {
      const r = gone.get(mine[0].key);
      return notice(`${mine.map((m) => m.name).join(', ')} left the race (${r.status} on stage ${r.stage}). Ask ${friend ? friend.name : 'your friend'} for an injury swap.`,
        { action: el('a', { class: 'btn btn--small btn--primary', href: swapsHref }, 'Swap him out') });
    }
  }
  const rest = draft && draft.status === 'done' ? openRestDay(GAME) : null;
  if (rest) {
    return notice(`Rest day ${rest.number}: up to 3 swaps each, the player behind goes first.`,
      { good: true, action: el('a', { class: 'btn btn--small btn--primary', href: swapsHref }, 'Make your swaps') });
  }
  return null;
}

function paintLeague() {
  const { league, user, draft, transfers, feed } = live;
  if (draft === undefined || transfers === undefined || !feed) return;
  const cal = gtCalendar(GAME);
  const id = encodeURIComponent(leagueId);
  const view = describeLeague(league, user.uid);
  const players = view.players.map((p) => ({ uid: p.uid, name: p.uid === user.uid ? `${p.name} (you)` : p.name, slot: p.slot }));
  const head = (sub) => el('div', { class: 'page-head' },
    el('div', {},
      el('p', { class: 'eyebrow' }, `${league.season || 2027} ${cal.name} · ${dateRange(cal.start, cal.end)} · ${league.name}`),
      el('h1', { class: 'title' }, cal.name)),
    sub || null);

  if (!draft || draft.status !== 'done') {
    const state = draftWindowState(GAME);
    const text = state === 'soon'
      ? `The ${cal.short} draft opens ${dateRange(ymd(cal.draftOpens))}, three days before stage 1. The dashboard fills in once you have both drafted.`
      : state === 'open'
        ? `The ${cal.short} draft is open until stage 1 starts on ${dateRange(cal.start)}. The dashboard fills in once you have both drafted 20 riders.`
        : `The ${cal.short} draft was not finished before stage 1, so this league sits out the ${cal.short}.`;
    render(app, head(), el('section', { class: 'card' },
      el('p', { class: 'card__label' }, 'Draft first'),
      el('p', { class: 'card__text' }, text),
      state === 'closed' ? null : el('a', { class: 'btn btn--primary', href: `draft.html?league=${id}&game=${GAME}` }, 'Open the draft room')));
    return;
  }

  const teamOf = new Map((feed.startlist || []).map((r) => [riderKey(r.name), r.team]));
  const picks = draft.picks.map((p) => ({ ...p, team: teamOf.get(p.key) || '' }));
  const { view: dash } = gtDashboard({
    players, picks, moves: gtMoves(transfers), stages: feed.stages, race: { name: cal.name, stages: 21 }, me: user.uid,
  });
  const phase = racePhase(GAME);
  const rest = nextRestDay(GAME);
  const latest = latestStage(feed.stages);
  const sub = el('p', { class: 'field__hint' },
    phase === 'before' ? `Stage 1 on ${dateRange(cal.start)}.` : phase === 'after' ? 'The race is over.' : `After stage ${latest} of 21.`,
    rest && phase !== 'after' ? ` Rest day ${rest.number}: ${dateRange(rest.day)}.` : '');
  render(app, head(sub), nextUp(cal, user.uid, players), dash);
}

async function openLeague(user) {
  live.stops.forEach((stop) => stop());
  live.stops = [];
  render(app, loading('Opening the Grand Tour'));
  try {
    const league = await getLeague(leagueId);
    if (!league || !league.games || !league.games[GAME]) {
      render(app, notice('This league does not exist, does not play this race, or you are not one of its two players.'),
        el('a', { class: 'btn', href: 'index.html' }, 'Your leagues'));
      return;
    }
    Object.assign(live, { league, user, draft: undefined, transfers: undefined, feed: null });
    document.title = `${gtCalendar(GAME).name} · ${league.name} · VeloDraft League`;
    leagueNav(league, user.uid, 'dashboard', { game: GAME });
    loadGtFeed(GAME).then((feed) => { live.feed = feed; paintLeague(); },
      (error) => { console.error(error); render(app, notice('The race results could not be loaded right now. Reload to try again.')); });
    live.stops.push(watchDraft(league.id, GAME, (d) => { live.draft = d; paintLeague(); },
      (error) => render(app, notice(friendlyError(error) || 'Lost the connection. Reload the page.'))));
    live.stops.push(watchTransfers(league.id, GAME, (t) => { live.transfers = t; paintLeague(); },
      (error) => render(app, notice(friendlyError(error) || 'Lost the connection. Reload the page.'))));
  } catch (error) {
    render(app, notice(friendlyError(error) || 'Could not open the Grand Tour.'));
  }
}

watchUser((user) => {
  showUser(user);
  if (leagueId && GAME) {
    if (user) openLeague(user);
    else render(app, signInCard('Sign in to see your Grand Tour.'));
    return;
  }
  setNav({ tabs: mainTabs('example', { signedIn: !!user }) });
  if (!app.dataset.example) {
    app.dataset.example = 'shown';
    openExample();
  }
});
