// The UCI Points League dashboard, shared by tracked leagues (lrcp.html) and
// players' own leagues (uci.html?league=ID): the score, the gap week by week,
// both rosters with each rider's points, and the top scorers.
import { el } from './ui.js';
import { scoreUci, fmtPoints, UCI_PICKS_EACH } from './uci-engine.js';

const dot = (p) => el('span', { class: `dot dot--${p.slot === 1 ? 1 : 0}`, 'aria-hidden': 'true' });
const day = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function scoreboard(s, players, { you = null } = {}) {
  const [a, b] = players;
  const name = (p) => (p.uid === you ? `${p.name} (you)` : p.name);
  const leader = players.find((p) => p.uid === s.leader);
  const started = players.some((p) => s.totals[p.uid] > 0);
  const line = leader
      ? `${leader.uid === you ? 'You lead' : `${leader.name} leads`} by ${fmtPoints(Math.round(s.lead))} UCI points`
      : 'Level on points';
  const side = (p) => el('div', { class: 'score__side' },
    el('div', { class: 'score__name' }, dot(p), name(p)),
    el('div', { class: 'score__pts' }, fmtPoints(Math.round(s.totals[p.uid]))),
    started ? el('div', { class: 'score__stats' }, `${s.rosters[p.uid].filter((r) => r.points > 0).length}/${s.rosters[p.uid].length} scoring`) : null);
  const total = s.totals[a.uid] + s.totals[b.uid];
  return el('section', { class: `hero score score--uci${started ? '' : ' score--empty'}` },
    el('p', { class: 'hero__label' }, '2027 UCI points'),
    el('div', { class: 'score__row' }, side(a), el('span', { class: 'vs' }, 'vs'), side(b)),
    total ? el('div', { class: 'share', role: 'img', 'aria-label': 'Share of the points' },
      el('div', { class: 'share__bar' }, players.map((p) => el('span', { class: `share__part share__part--${p.slot === 1 ? 1 : 0}`, style: `flex-grow: ${s.totals[p.uid]}` }))),
      el('div', { class: 'share__labels', 'aria-hidden': 'true' },
        players.map((p) => el('span', {}, `${p.name} ${Math.round((s.totals[p.uid] / total) * 100)}%`)))) : null,
    started ? el('p', { class: 'hero__note' }, line, s.updated ? el('span', { class: 'nowrap' }, ` · updated ${day(s.updated.slice(0, 10))}`) : null) : null,
    gapChart(s, players));
}

// The gap at each weekly refresh: above the line the first player is ahead.
function gapChart(s, players) {
  const [a, b] = players;
  const points = s.weeks.map((w, i) => ({ i, date: w.date, gap: Math.round((w.totals[a.uid] - w.totals[b.uid]) * 10) / 10 }));
  if (points.length < 2) return null;
  const W = 1000; const H = 160;
  const max = Math.max(10, ...points.map((p) => Math.abs(p.gap)));
  const x = (i) => (i / (points.length - 1)) * W;
  const y = (g) => H / 2 - (g / max) * (H / 2 - 6);
  const line = points.map((p) => `${p.i ? 'L' : 'M'}${x(p.i).toFixed(1)} ${y(p.gap).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  const area = `${line} L${W} ${H / 2} L0 ${H / 2} Z`;
  const plot = el('div', { class: 'gap__plot' });
  plot.innerHTML = `<svg class="gap__svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <defs><clipPath id="uci-gap-top"><rect x="0" y="0" width="${W}" height="${H / 2}"/></clipPath>
    <clipPath id="uci-gap-bottom"><rect x="0" y="${H / 2}" width="${W}" height="${H / 2}"/></clipPath></defs>
    <path class="gap__area gap__area--0" d="${area}" clip-path="url(#uci-gap-top)"/>
    <path class="gap__area gap__area--1" d="${area}" clip-path="url(#uci-gap-bottom)"/>
    <line class="gap__zero" x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" vector-effect="non-scaling-stroke"/>
    <path class="gap__line" d="${line}" vector-effect="non-scaling-stroke"/>
  </svg>`;
  plot.append(
    el('span', { class: 'gap__side gap__side--top' }, `${a.name} ahead`),
    el('span', { class: 'gap__side gap__side--bottom' }, `${b.name} ahead`),
    el('span', { class: `gap__end gap__end--${last.gap >= 0 ? 0 : 1}`, style: `left:100%;top:${(y(last.gap) / H) * 100}%` },
      last.gap === 0 ? 'Level' : `+${fmtPoints(Math.round(Math.abs(last.gap)))}`));
  // First and last dates, and up to two between them, a third of the way apart.
  const n = points.length - 1;
  const at = [...new Set([0, Math.round(n / 3), Math.round((2 * n) / 3), n])].filter((i) => i === 0 || i === n || (i >= 2 && n - i >= 2));
  const ticks = at.map((i) => el('span', { class: 'gap__tick', style: `left:${(x(i) / W) * 100}%` }, day(points[i].date)));
  return el('figure', { class: 'gap' },
    el('figcaption', { class: 'gap__label' }, 'The gap, week by week'),
    plot,
    el('div', { class: 'gap__ticks', 'aria-hidden': 'true' }, ticks));
}

// Before the season, each rider's line shows last season's UCI points. Each
// row shows the draft round (two picks a round, one each) and the overall pick.
// The name a rider is shown under: the UCI ranking's (ProCyclingStats') form
// when he is linked, so "Isaac del Toro Romero" reads "Isaac Del Toro".
const shownName = (r, names) => r.as || (names && names.get(r.pick)) || r.name;

function roster(p, s, { you = null, last = null, names = null } = {}) {
  const riders = s.rosters[p.uid];
  const started = !!s.updated;
  return el('section', { class: 'card' },
    el('div', { class: 'roster__head' },
      el('span', { class: 'roster__who' }, dot(p), p.uid === you ? `${p.name} (you)` : p.name),
      started ? el('span', { class: 'roster__count' }, `${fmtPoints(Math.round(s.totals[p.uid]))} pts`) : null),
    el('ol', { class: 'uci-roster' }, riders.map((r) => el('li', { class: 'uci-roster__row' + (r.points ? '' : ' uci-roster__row--zero') },
      el('span', { class: 'uci-roster__pick', title: `Round ${Math.ceil(r.pick / 2)}, pick ${r.pick} overall` },
        el('span', { class: 'uci-roster__round' }, `Rd ${Math.ceil(r.pick / 2)}`),
        el('span', { class: 'uci-roster__overall' }, `#${r.pick}`)),
      el('span', { class: 'uci-roster__main' },
        el('span', { class: 'uci-roster__name', title: r.name }, shownName(r, names)),
        el('span', { class: 'uci-roster__team' }, started
          ? (r.linked ? (r.team || '') : 'No UCI points yet')
          : (last && last.get(r.pick) != null ? `${last.season}: ${fmtPoints(Math.round(last.get(r.pick)))} pts` : ''))),
      started ? el('span', { class: 'uci-roster__pts', title: fmtPoints(r.points) }, fmtPoints(Math.round(r.points))) : null))));
}

// Both rosters side by side; on a phone, one at a time with a switch, so
// the page isn't 60 rows long.
function rosterPair(players, s, opts) {
  const wrap = el('div', { class: 'roster-pair', 'data-show': '0' });
  const tabs = el('div', { class: 'roster-switch', role: 'tablist', 'aria-label': 'Whose roster' },
    players.map((p, i) => {
      const b = el('button', { class: 'roster-switch__btn', type: 'button', role: 'tab', 'aria-selected': String(i === 0) }, dot(p), p.uid === opts.you ? `${p.name} (you)` : p.name);
      b.addEventListener('click', () => {
        wrap.dataset.show = String(i);
        tabs.querySelectorAll('button').forEach((x, j) => x.setAttribute('aria-selected', String(j === i)));
      });
      return b;
    }));
  wrap.append(tabs, el('div', { class: 'dash-grid roster-pair__grid' }, players.map((p) => roster(p, s, opts))));
  return wrap;
}

function topScorers(s, players) {
  if (!s.top.length) return null;
  const byUid = Object.fromEntries(players.map((p) => [p.uid, p]));
  return el('section', { class: 'card' },
    el('p', { class: 'card__label' }, 'Top scorers'),
    el('ol', { class: 'uci-roster' }, s.top.map((r, i) => el('li', { class: 'uci-roster__row' },
      el('span', { class: 'uci-roster__pick' }, String(i + 1)),
      el('span', { class: 'uci-roster__main' },
        el('span', { class: 'uci-roster__name' }, dot(byUid[r.uid]), shownName(r)),
        el('span', { class: 'uci-roster__team' }, `${byUid[r.uid].name} · Rd ${Math.ceil(r.pick / 2)} · #${r.pick}`)),
      el('span', { class: 'uci-roster__pts', title: fmtPoints(r.points) }, fmtPoints(Math.round(r.points)))))));
}

// The whole dashboard. `ranking` may be null before the first refresh.
export function uciDashboard({ players, picks, ranking, you = null, lastSeason = null }) {
  const s = scoreUci({ players, picks, ranking });
  // Last season's points by pick number, shown until this season's start.
  let last = null;
  let names = null;
  if (lastSeason && !s.updated) {
    const old = scoreUci({ players, picks, ranking: { ...lastSeason, dates: [] } });
    const linked = Object.values(old.rosters).flat().filter((r) => r.linked);
    last = new Map(linked.map((r) => [r.pick, r.points]));
    last.season = lastSeason.season;
    names = new Map(linked.filter((r) => r.as).map((r) => [r.pick, r.as]));
  }
  const how = el('section', { class: 'card uci-how' },
    el('p', { class: 'card__label' }, 'How it scores'),
    el('p', { class: 'card__text' }, `${UCI_PICKS_EACH} riders each, no add/drops. Every UCI point a rider earns in 2027 counts, in any race, as on the UCI season ranking (refreshed weekly from ProCyclingStats).`));
  const top = topScorers(s, players);
  // The two rosters side by side (stacked on a phone); below them, the top
  // scorers and how it scores side by side, or how it scores alone before
  // anyone has scored.
  return el('div', { class: 'stack uci-dash' },
    scoreboard(s, players, { you }),
    rosterPair(players, s, { you, last, names }),
    top ? el('div', { class: 'dash-grid' }, top, how) : how);
}
