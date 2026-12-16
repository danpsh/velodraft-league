// The season guide shared by the homepage (signed out) and the Rules page:
// how it works, the Grand Tours, their scoring, the season-long league and
// the big dates, as full-width bands. Fill it with the race calendar.
import { SEASON } from './league-model.js';
import {
  bigDates, tierCounts, shortName, dateRange, TIER_POINTS, GT_POINTS, GT_PICKS, GT_SWAPS_PER_REST_DAY,
} from './season-model.js';
import { GT_IMAGERY, HOME_PHOTO_CREDITS } from './gt-imagery.js';
import { howSteps } from './pitch.js';
import { el, render } from './ui.js';

// Grand Tour scoring in one small table, styled like the tier table.
function gtScoringTable() {
  const row = (name, who, when, pts) => el('tr', {},
    el('th', { scope: 'row', class: 'tier-table__tier' }, name),
    el('td', { class: 'tier-table__count' }, who),
    el('td', { class: 'tier-table__about' }, when),
    el('td', { class: 'tier-table__num tier-table__win' }, String(pts[0])),
    el('td', { class: 'tier-table__num tier-table__last' }, String(pts[pts.length - 1])));
  return el('table', { class: 'tier-table' },
    el('caption', { class: 'visually-hidden' }, 'Grand Tour points: first place and last scoring place'),
    el('thead', {}, el('tr', {},
      el('th', { scope: 'col' }, 'Result'), el('th', { scope: 'col' }, 'Who scores'), el('th', { scope: 'col' }, 'Counts'),
      el('th', { scope: 'col', class: 'tier-table__num' }, '1st'), el('th', { scope: 'col', class: 'tier-table__num' }, 'Last'))),
    el('tbody', {},
      row('Stage', `Top ${GT_POINTS.stage.length}`, 'Every stage, added up', GT_POINTS.stage),
      row('GC', `Top ${GT_POINTS.gc.length}`, 'Latest standings', GT_POINTS.gc),
      row('Jerseys', `Top ${GT_POINTS.jersey.length} in each`, 'Points, mountains, youth', GT_POINTS.jersey)));
}

// The season guide: Grand Tours, scoring, the season-long league, the big
// dates and how it works.
// The cover shows it all, one section after another; signed in, each section
// is one of the homepage's tabs.
export function seasonGuide() {
  const tiers = el('div', { class: 'tiers' });
  const grandTours = el('div', { class: 'gt-cards' });
  const dates = el('ol', { class: 'big-dates' });
  const tierAbout = {
    'Tier 1': 'Grand Tours, Monuments, Worlds',
    'Tier 2': 'Paris-Nice, Strade Bianche, Amstel, Québec',
    'Tier 3': 'Tour Down Under, UAE Tour, Poland, Milano-Torino',
  };
  const fillTiers = (counts) => render(tiers, el('table', { class: 'tier-table' },
    el('caption', { class: 'visually-hidden' }, 'Points for a win in each tier'),
    el('thead', {}, el('tr', {},
      el('th', { scope: 'col' }, 'Tier'), el('th', { scope: 'col' }, 'Races'), el('th', { scope: 'col' }, 'For example'),
      el('th', { scope: 'col', class: 'tier-table__num' }, 'Win'), el('th', { scope: 'col', class: 'tier-table__num' }, '10th'))),
    el('tbody', {}, Object.keys(TIER_POINTS).map((tier) => el('tr', {},
      el('th', { scope: 'row', class: 'tier-table__tier' }, tier),
      el('td', { class: 'tier-table__count' }, counts ? `${counts[tier]} races` : ''),
      el('td', { class: 'tier-table__about' }, tierAbout[tier]),
      el('td', { class: 'tier-table__num tier-table__win' }, String(TIER_POINTS[tier])),
      el('td', { class: 'tier-table__num tier-table__last' }, String(TIER_POINTS[tier] / 10)))))));
  fillTiers(null);

  const routes = {
    'giro-d-italia': { name: 'Giro d’Italia', route: 'Trieste to Rome', tone: 'pink' },
    'tour-de-france': { name: 'Tour de France', route: 'Edinburgh to Paris', tone: 'yellow' },
    'vuelta-a-espana': { name: 'La Vuelta', route: 'Santiago de Compostela to Madrid', tone: 'red' },
  };

  const steps = howSteps();
  const gtScoring = gtScoringTable();

  const gtText = `Same friend, a fresh draft for each race. In the three days before stage 1, once the start list is out, you each draft ${GT_PICKS} riders. Stage results, the GC and the jerseys all score.`;
  const seasonText = 'Draft 30 riders in January and score in 60 races, Tour Down Under to Lombardia. Optional: tick it when you start a league.';

  // The cover: how it works, the Grand Tours, their scoring, then the
  // season-long league and its first races.
  const firstRaces = el('ol', { class: 'race-strip' });
  // Each homepage section is a full-width band in its own colour.
  const band = (id, tone, ...children) => el('section', { id, class: `home-band home-band--${tone}` }, children);
  // withDates adds the big ten dates (the Rules page shows them).
  const coverSections = ({ withDates = false } = {}) => [
    band('how', 'ink', el('div', { class: 'home-wrap' },
      el('h2', { class: 'visually-hidden' }, 'How it works'), steps)),
    band('grand-tours', 'stone', el('div', { class: 'home-wrap' },
      el('div', { class: 'home-head' },
        el('h2', { class: 'home-h2' }, 'Three races. Three drafts.'),
        el('span', { class: 'home-head__aside' }, `${GT_PICKS} riders each, every race`)),
      el('p', { class: 'home-text' }, gtText),
      grandTours)),
    band('format', 'card', el('div', { class: 'home-wrap home-split' },
      el('div', { class: 'home-card' },
        el('div', { class: 'home-card__head' },
          el('h2', { class: 'home-card__label' }, 'Grand Tour scoring'),
          el('span', { class: 'home-card__aside' }, 'Same for all three')),
        gtScoring,
        el('p', { class: 'home-card__note' }, `Stage points add up; the GC and jerseys count where your riders stand now. ${GT_SWAPS_PER_REST_DAY} swaps on each rest day, trailer first, plus injury swaps your friend approves. A rider you swap in scores from the next stage.`)),
      el('div', { class: 'home-card' },
        el('h2', { class: 'home-card__label' }, 'Fair by design'),
        el('ul', { class: 'fair-list' },
          el('li', {}, 'Both players draft from the same start list'),
          el('li', {}, 'You agree who picks first and the pick order'),
          el('li', {}, 'Undo a pick only if your friend agrees'),
          el('li', {}, `${GT_SWAPS_PER_REST_DAY} swaps on each rest day, whoever is behind goes first`),
          el('li', {}, 'Injury swaps only if your friend approves'),
          el('li', {}, 'Only the two of you can see your league'))))),
    band('season', 'sage', el('div', { class: 'home-wrap' },
      el('div', { class: 'home-head' },
        el('h2', { class: 'home-h2' }, 'Also: a season-long league'),
        el('a', { class: 'home-head__aside', href: 'annual.html?example' }, 'See an example season →')),
      el('p', { class: 'home-text' }, seasonText),
      el('div', { class: 'home-card home-card--flat' }, tiers),
      el('h3', { class: 'home-h3' }, 'First races'),
      el('div', { class: 'race-road', 'aria-hidden': 'true' }),
      firstRaces,
      el('p', { class: 'photo-credit' }, 'Photos on Unsplash: ',
        HOME_PHOTO_CREDITS
          .flatMap((c, i) => [i ? ', ' : '', el('a', { href: c.url, target: '_blank', rel: 'noopener' }, `${c.what} by ${c.by}`)]),
        '.'))),
    withDates ? band('dates', 'card', el('div', { class: 'home-wrap' },
      el('div', { class: 'home-head' },
        el('h2', { class: 'home-h2' }, 'The big ten'),
        el('span', { class: 'home-head__aside' }, `${SEASON} · Tier 1 dates`)),
      dates)) : null,
  ].filter(Boolean);

  function fill(races) {
    fillTiers(tierCounts(races));
    render(grandTours, Object.entries(routes).map(([slug, gt]) => {
      const race = races.find((r) => r.slug === slug);
      const art = GT_IMAGERY[slug];
      return el('div', { class: `gt-card gt-card--${gt.tone}` },
        art ? el('div', { class: 'gt-card__map' },
          el('img', { src: art.map, alt: art.mapAlt, loading: 'lazy', decoding: 'async', width: 360, height: 300 }),
          el('img', { class: 'gt-card__jersey', src: art.jersey, alt: art.jerseyName, title: art.jerseyName, width: 72, height: 72 })) : null,
        el('div', { class: 'gt-card__body' },
          el('span', { class: 'gt-card__when' }, race ? dateRange(race.start, race.end) : ''),
          el('span', { class: 'gt-card__name' }, gt.name),
          el('span', { class: 'gt-card__route' }, gt.route),
          art ? el('ul', { class: 'gt-card__facts' }, art.facts.map((f) => el('li', {}, f))) : null));
    }));
    const ordered = [...races].sort((x, y) => x.start.localeCompare(y.start));
    render(firstRaces, ordered.slice(0, 6).map((r) => el('li', { class: 'race-strip__race' },
      el('span', { class: 'race-strip__when' }, dateRange(r.start, r.end)),
      el('span', { class: 'race-strip__name' }, shortName(r)),
      el('span', { class: 'race-strip__tier' }, r.tier))));
    render(dates, bigDates(races).map((d) => el('li', {},
      el('span', { class: 'big-dates__when' }, d.when),
      el('span', { class: 'big-dates__name' }, d.name))));
  }
  return { coverSections, fill };
}
