// Annual League dashboard for one league: score, rosters, recent results,
// best undrafted riders and the race calendar.
import { watchUser } from './firebase.js';
import { getLeague, getDraft, getTransfers } from './data.js';
import { loadAnnualFeed } from './feed.js';
import { describeLeague, SEASON } from './league-model.js';
import { entriesWithTransfers, transferLog } from './transfer-model.js';
import { computeAnnual, TIER_GROUP_SIZE } from './annual-engine.js';
import {
  el, render, loading, notice, friendlyError, mountShell, showUser, signInCard, managerTag,
} from './ui.js';

const GAME = 'annual';
const app = document.getElementById('app');
const leagueId = new URLSearchParams(location.search).get('league');
const leagueHref = `league.html?id=${encodeURIComponent(leagueId || '')}`;
const draftHref = `draft.html?league=${encodeURIComponent(leagueId || '')}`;
const transfersHref = `transfers.html?league=${encodeURIComponent(leagueId || '')}`;
mountShell();

function ordinal(n) {
  const teens = n % 100;
  if (teens >= 11 && teens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
}

function heading(league, withTransfers = false) {
  return el('div', { class: 'page-head' },
    el('div', {},
      el('p', { class: 'eyebrow' }, `${league.season || SEASON} Annual League · ${league.name}`),
      el('h1', { class: 'title' }, 'Dashboard')),
    el('div', { class: 'form-actions' },
      withTransfers ? el('a', { class: 'btn btn--small', href: transfersHref }, 'Transfers') : null,
      el('a', { class: 'btn btn--small', href: leagueHref }, 'Back to league')));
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

function dot(player) {
  return el('span', { class: `dot dot--${player.slot === 1 ? 1 : 0}`, 'aria-hidden': 'true' });
}

function scoreboard(data, players) {
  const [a, b] = players;
  const leader = players.find((p) => p.uid === data.leader);
  let line;
  if (!data.races) line = 'No races scored yet. Points appear here after the first result of the season.';
  else if (!leader) line = `Level after ${data.races} ${data.races === 1 ? 'race' : 'races'} · results through ${data.lastDate}`;
  else line = `${leader.name} leads by ${data.lead} · ${data.races} ${data.races === 1 ? 'race' : 'races'} scored · results through ${data.lastDate}`;
  const side = (player) => el('div', { class: 'score__side' },
    el('div', { class: 'score__name' }, dot(player), player.name),
    el('div', { class: 'score__pts' }, String(data.totals[player.uid] || 0)),
    el('div', { class: 'score__stats' },
      `${data.stats[player.uid].wins} wins · ${data.stats[player.uid].podiums} podiums · ${data.stats[player.uid].top10} top 10s`));
  return el('section', { class: 'hero score' },
    el('p', { class: 'hero__label' }, 'Score'),
    el('div', { class: 'score__row' }, side(a), el('span', { class: 'vs' }, 'vs'), side(b)),
    el('p', { class: 'hero__note' }, line));
}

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

function resultsCard(data, playerOf) {
  const recent = data.history.slice(0, 30);
  return el('section', { class: 'card' },
    el('p', { class: 'card__label' }, 'Latest scoring results'),
    recent.length
      ? el('ul', { class: 'result-list' }, recent.map((r) => el('li', {},
        el('span', { class: 'result-list__date' }, r.label),
        el('span', { class: 'result-list__main' },
          el('span', { class: 'result-list__rider' }, dot(playerOf[r.owner]), r.rider),
          el('span', { class: 'result-list__race' }, `${ordinal(r.place)} · ${r.race}${r.stage ? ` · ${r.stage}` : ''}`)),
        el('span', { class: 'result-list__pts' }, `+${r.pts}`))))
      : el('p', { class: 'field__hint' }, 'Nothing yet. Every top-10 finish by one of your riders will show up here.'));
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

function calendarCard(data) {
  return el('section', { class: 'card' },
    el('p', { class: 'card__label' }, 'Race calendar'),
    data.calendar.length
      ? el('ul', { class: 'calendar' }, data.calendar.map((race) => el('li', { class: race.scored ? 'calendar__done' : null },
        el('span', { class: 'calendar__date' }, race.date),
        el('span', { class: 'calendar__race' }, race.race),
        el('span', { class: 'chip' }, race.tier),
        el('span', { class: 'calendar__state' }, race.scored ? 'Scored' : 'Upcoming'))))
      : el('p', { class: 'field__hint' }, 'The calendar is not available yet.'));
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
    try {
      feed = await loadAnnualFeed();
    } catch (error) {
      console.error(error);
      feedProblem = notice('Race results could not be loaded right now, so scores are not shown. Rosters are below.',
        { action: el('button', { class: 'btn btn--small', type: 'button', onclick: () => open(user) }, 'Retry') });
    }

    const data = computeAnnual({
      owners: players.map((p) => p.uid),
      entries: entriesWithTransfers(draft, transfers),
      schedule: feed.schedule,
      results: feed.results,
      defaultYear: feed.year,
    });
    const playerOf = Object.fromEntries(players.map((p) => [p.uid, p]));

    render(app,
      feedProblem,
      heading(league, true),
      scoreboard(data, players),
      el('div', { class: 'dash-grid' }, players.map((p) => rosterCard(data, p))),
      el('div', { class: 'dash-grid' }, resultsCard(data, playerOf),
        el('div', { class: 'stack' }, freeAgentsCard(data), transfersCard(transfers, playerOf))),
      calendarCard(data));
  } catch (error) {
    render(app, notice(friendlyError(error) || 'Could not load the dashboard.',
      { action: el('button', { class: 'btn btn--small', type: 'button', onclick: () => open(user) }, 'Retry') }));
  }
}

watchUser((user) => {
  showUser(user);
  if (!leagueId) {
    render(app, notice('That link is missing its league.'), el('a', { class: 'btn', href: 'index.html' }, 'Home'));
  } else if (user) {
    open(user);
  } else {
    render(app, signInCard('Sign in to see this dashboard.'));
  }
});
