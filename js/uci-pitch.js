// The homepage cover for the UCI Points League (Dec 2026 on): how it works,
// LRCP's league, and what scores. The Annual and Grand Tour leagues are
// hidden for now, so their sections (guide.js) are not shown.
import { el, render } from './ui.js';
import { loadTracked, loadUciLastSeason, loadRaceCalendar } from './feed.js';
import { shortName, dateRange } from './season-model.js';
import { fmtPoints, linkRiders } from './uci-engine.js';
import { norm } from './annual-engine.js';
import { HOME_PHOTO_CREDITS } from './gt-imagery.js';

const band = (id, tone, ...children) => el('section', { id, class: `home-band home-band--${tone}` }, children);

export function uciSteps({ first = null } = {}) {
  const step = (n, title, text) => el('li', { class: 'how-step' },
    el('span', { class: 'how-step__num', 'aria-hidden': 'true' }, n),
    el('h3', { class: 'how-step__title' }, title),
    el('p', { class: 'how-step__text' }, text));
  return el('ol', { class: 'how-steps' },
    first ? step('1', first.title, first.text)
      : step('1', 'Challenge a friend', 'Start a league and send the link. One friend, head to head, nobody else.'),
    step('2', 'Draft 30 riders', 'Take turns picking until you each have 30. No add/drops: these are your riders for the whole season.'),
    step('3', 'Every UCI point counts', 'Whatever race, whatever result: every UCI point your riders earn in 2027 goes on your score.'));
}

// The aside in the hero: LRCP's league, with a link to follow it.
export function lrcpTeaser() {
  const card = el('aside', { class: 'deadline lrcp-teaser', 'aria-labelledby': 'lrcp-teaser-title' },
    el('p', { class: 'deadline__label' }, 'Now following'),
    el('h2', { class: 'deadline__title', id: 'lrcp-teaser-title' }, 'LRCP Draft League'));
  Promise.all([loadTracked('lrcp'), loadUciLastSeason().catch(() => null)]).then(([league, last]) => {
    const [a, b] = league.players;
    // Their first two picks, in the ranking's shorter spelling when there is one.
    const linked = last ? linkRiders(league.picks.map((p) => p.match || p.name), last.riders) : new Map();
    const short = (p) => (linked.get(norm(p.match || p.name)) || p).name;
    const firsts = (uid) => league.picks.filter((p) => p.uid === uid).slice(0, 2).map(short);
    render(card,
      el('p', { class: 'deadline__label' }, 'Now following'),
      el('h2', { class: 'deadline__title', id: 'lrcp-teaser-title' }, `${a.name} vs ${b.name}`),
      el('dl', { class: 'deadline__rows' },
        el('dt', {}, 'League'), el('dd', {}, 'LRCP Draft League'),
        el('dt', {}, a.name), el('dd', {}, firsts(a.uid).join(', ') + '…'),
        el('dt', {}, b.name), el('dd', {}, firsts(b.uid).join(', ') + '…'),
        el('dt', {}, 'Scoring'), el('dd', {}, 'Every 2027 UCI point')),
      el('a', { class: 'btn btn--dark lrcp-teaser__go', href: 'lrcp.html' }, 'Follow the league →'));
  }).catch(() => {});
  return card;
}

// The full rules, for the Rules page.
function rulesBand() {
  const rule = (title, text) => el('li', { class: 'uci-rule' },
    el('h3', { class: 'uci-rule__title' }, title),
    el('p', { class: 'uci-rule__text' }, text));
  return band('rules', 'paper', el('div', { class: 'home-wrap' },
    el('div', { class: 'home-head' },
      el('h2', { class: 'home-h2' }, 'The rules'),
      el('span', { class: 'home-head__aside' }, 'UCI Points League · 2027')),
    el('ol', { class: 'uci-rules' },
      rule('Two players', 'Each league is you and one friend. Start it, send the invite link, and whoever opens it first takes the other spot.'),
      rule('30 riders each', 'You draft from the same list, sorted by last season’s UCI points. You agree who picks first and the order: snake, alternating, or one pick then two. A rider can only be on one team.'),
      rule('No add/drops', 'Your 30 are your team for the whole season: no transfers, no injury swaps. Choose depth as well as stars.'),
      rule('Every UCI point counts', 'Your score is the UCI points your riders earn in 2027, from every race: one-day results, stages, final GC and jerseys. It follows the UCI season ranking on ProCyclingStats.'),
      rule('Updated weekly', 'Points are refreshed once a week, starting the day after the Tour Down Under begins on Jan 19, until the season ends.'),
      rule('Join any time', 'Every 2027 point counts whenever you draft, so a league started in June still scores from January.'),
      rule('Undo, only together', 'A pick is final once confirmed. Undo the last pick only if your friend agrees.'),
      rule('Private', 'Only the two of you can see your league. LRCP’s league is the one public league on the site.'))));
}

// The next few big races, with a link to the full calendar.
function comingUp() {
  const list = el('ol', { class: 'race-strip' });
  loadRaceCalendar().then((calendar) => {
    const today = new Date().toISOString().slice(0, 10);
    const next = [...((calendar && calendar.races) || [])].filter((r) => r.end >= today)
      .sort((a, b) => a.start.localeCompare(b.start)).slice(0, 6);
    render(list, next.map((r) => el('li', { class: 'race-strip__race' },
      el('span', { class: 'race-strip__when' }, dateRange(r.start, r.end)),
      el('span', { class: 'race-strip__name' }, shortName(r)),
      el('span', { class: 'race-strip__tier' }, r.kind === 'oneday' ? 'One-day' : 'Stage race'))));
  }).catch(() => {});
  return band('coming-up', 'sage', el('div', { class: 'home-wrap' },
    el('div', { class: 'home-head' },
      el('h2', { class: 'home-h2' }, 'Coming up'),
      el('a', { class: 'home-head__aside', href: 'calendar.html' }, 'Full race calendar →')),
    el('div', { class: 'race-road', 'aria-hidden': 'true' }),
    list));
}

export function uciCover({ rules = false } = {}) {
  const topList = el('ol', { class: 'uci-top' });
  loadUciLastSeason().then((last) => render(topList, last.riders.slice(0, 8).map((r) => el('li', { class: 'uci-top__row' },
    el('span', { class: 'uci-top__rank' }, String(r.rank)),
    el('span', { class: 'uci-top__name' }, r.name),
    el('span', { class: 'uci-top__pts' }, fmtPoints(Math.round(r.points))))))).catch(() => {});
  return [
    band('how', 'ink', el('div', { class: 'home-wrap' },
      el('h2', { class: 'visually-hidden' }, 'How it works'), uciSteps())),
    rules ? rulesBand() : null,
    comingUp(),
    band('lrcp', 'stone', el('div', { class: 'home-wrap' },
      el('div', { class: 'home-head' },
        el('h2', { class: 'home-h2' }, 'Play along with LRCP'),
        el('a', { class: 'home-head__aside', href: 'lrcp.html' }, 'See their rosters →')),
      el('p', { class: 'home-text' }, 'Patrick and Benji drafted their 2027 teams on the LRCP stream: 30 riders each, every UCI point counts. Follow their league here all season, then draft your own against a friend, the same way.'))),
    band('format', 'card', el('div', { class: 'home-wrap home-split' },
      el('div', { class: 'home-card' },
        el('div', { class: 'home-card__head' },
          el('h2', { class: 'home-card__label' }, 'Last season’s top scorers'),
          el('span', { class: 'home-card__aside' }, '2026 UCI points')),
        topList,
        el('p', { class: 'home-card__note' }, 'UCI points come from every race on the calendar: one-day races, stage results, final GC and the jerseys. Scores follow the UCI season ranking, refreshed every week.')),
      el('div', { class: 'home-card' },
        el('h2', { class: 'home-card__label' }, 'Fair by design'),
        el('ul', { class: 'fair-list' },
          el('li', {}, 'Both players draft from the same list'),
          el('li', {}, 'You agree who picks first and the pick order'),
          el('li', {}, 'Undo a pick only if your friend agrees'),
          el('li', {}, 'No add/drops, so no waiver-wire races'),
          el('li', {}, 'Draft any time: every 2027 point counts, even if you start mid-season'),
          el('li', {}, 'Only the two of you can see your league'))))),
    el('section', { class: 'home-band home-band--card' }, el('div', { class: 'home-wrap' },
      el('p', { class: 'photo-credit' }, 'Photos on Unsplash: ',
        HOME_PHOTO_CREDITS.flatMap((c, i) => [i ? ', ' : '', el('a', { href: c.url, target: '_blank', rel: 'noopener' }, `${c.what} by ${c.by}`)]),
        '.'))),
  ].filter(Boolean);
}
