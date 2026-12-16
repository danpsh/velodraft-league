// The season at a glance for the home page: the countdown, the big dates and
// the tiers. No Firebase imports, so the tests can check it directly.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = 86400000;

// Short names for the races people call something shorter.
const SHORT_NAMES = {
  'tour-down-under': 'Tour Down Under',
  'ronde-van-vlaanderen': 'Tour of Flanders',
  'vuelta-a-espana': 'La Vuelta',
  'world-championship': 'Worlds road race',
  'world-championship-itt': 'Worlds time trial',
  'great-ocean-race': 'Cadel Evans Road Race',
  'volta-ao-algarve': 'Volta ao Algarve',
  'kuurne-brussel-kuurne': 'Kuurne-Brussel-Kuurne',
  'volta-a-catalunya': 'Volta a Catalunya',
  'gent-wevelgem': 'Gent-Wevelgem',
  'dauphine': 'Tour Auvergne-Rhône-Alpes',
  'san-sebastian': 'Clásica San Sebastián',
  'bretagne-classic': 'Bretagne Classic',
  'tour-of-britain': 'Tour of Britain',
  'coppa-sabatini': 'Coppa Sabatini',
  'gp-quebec': 'GP Québec',
  'gp-montreal': 'GP Montréal',
  'uec-road-european-championships-me': 'Europeans',
  'deutschland-tour': 'Deutschland Tour',
  'sparkassen-munsterland-giro': 'Münsterland Giro',
  'cyclassics-hamburg': 'Hamburg Cyclassics',
  'brabantse-pijl': 'Brabantse Pijl',
  'paris-tours': 'Paris-Tours',
};

export const TIER_POINTS = { 'Tier 1': 30, 'Tier 2': 20, 'Tier 3': 10 };

const parse = (iso) => {
  const [y, m, d] = String(iso).split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

// Display names use a typographic apostrophe: "Giro d’Italia".
export function shortName(race) {
  return (SHORT_NAMES[race.slug] || race.race).replace(/'/g, '’');
}

// "Mar 20", "May 8 – 30", "Aug 30 – Sep 5" (a no-break space keeps a month with its day)
export function dateRange(start, end) {
  const a = new Date(parse(start));
  const b = new Date(parse(end || start));
  const first = `${MONTHS[a.getUTCMonth()]}\u00a0${a.getUTCDate()}`;
  if (+a === +b) return first;
  return a.getUTCMonth() === b.getUTCMonth()
    ? `${first} – ${b.getUTCDate()}`
    : `${first} – ${MONTHS[b.getUTCMonth()]}\u00a0${b.getUTCDate()}`;
}

// Where the season stands on `now` (a time in ms; days are counted in UTC).
//   before:  { phase, race (the first), days (until it starts) }
//   on:      { phase, races (racing today), next (the next race to start) }
//   between: { phase, race (the next to start), days }
//   after:   { phase }
export function seasonMoment(races, now = Date.now()) {
  const list = [...(races || [])].sort((x, y) => parse(x.start) - parse(y.start));
  if (!list.length) return { phase: 'after' };
  const today = Math.floor(now / DAY) * DAY;
  const daysTo = (race) => Math.round((parse(race.start) - today) / DAY);
  if (today < parse(list[0].start)) return { phase: 'before', race: list[0], days: daysTo(list[0]) };
  const racing = list.filter((r) => parse(r.start) <= today && today <= parse(r.end || r.start));
  const next = list.find((r) => parse(r.start) > today) || null;
  if (racing.length) return { phase: 'on', races: racing, next, days: next ? daysTo(next) : null };
  if (next) return { phase: 'between', race: next, days: daysTo(next) };
  return { phase: 'after' };
}

// The Tier 1 races in date order, with short names and date ranges.
export function bigDates(races) {
  return (races || [])
    .filter((r) => r.tier === 'Tier 1')
    .sort((x, y) => parse(x.start) - parse(y.start))
    .map((r) => ({ name: shortName(r), when: dateRange(r.start, r.end), slug: r.slug }));
}

// { 'Tier 1': 10, 'Tier 2': 20, 'Tier 3': 30 }
export function tierCounts(races) {
  const counts = { 'Tier 1': 0, 'Tier 2': 0, 'Tier 3': 0 };
  for (const r of races || []) if (counts[r.tier] != null) counts[r.tier] += 1;
  return counts;
}

// The 2027 Grand Tours, in race order. Each league drafts its own 20 riders
// per race in the three days before stage 1, once the start list is out;
// the draft window closes when stage 1 starts (`draftWhen`).
export const GRAND_TOURS = [
  { game: 'giro', slug: 'giro-d-italia', name: 'Giro d’Italia', short: 'Giro', draftWhen: 'May 5 – 8', start: '2027-05-08', end: '2027-05-30' },
  { game: 'tour', slug: 'tour-de-france', name: 'Tour de France', short: 'Tour', draftWhen: 'Jun 29 – Jul 2', start: '2027-07-02', end: '2027-07-25' },
  { game: 'vuelta', slug: 'vuelta-a-espana', name: 'La Vuelta', short: 'Vuelta', draftWhen: 'Sep 1 – 4', start: '2027-09-04', end: '2027-09-26' },
];

// Grand Tour scoring, the same for all three races (confirmed for 2027).
// Stage points add up; GC and jerseys count only the latest standing.
export const GT_POINTS = {
  stage: [12, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1],
  gc: [40, 35, 30, 25, 20, 18, 16, 14, 12, 10],
  jersey: [12, 8, 4],
};
export const GT_PICKS = 20;
export const GT_SWAPS_PER_REST_DAY = 3;

// The homepage's Grand Tour card for `now`: the next (or current) Grand Tour,
// with the same shape as nextDeadline. Grand Tours missing from `races` are
// skipped. The season-long draft shows as a row until it closes.
export function nextGrandTour(races, now = Date.now()) {
  const today = Math.floor(now / DAY) * DAY;
  const days = (ms) => Math.max(0, Math.round((ms - today) / DAY));
  const tours = GRAND_TOURS
    .map((gt) => ({ ...gt, race: (races || []).find((r) => r.slug === gt.slug) }))
    .filter((gt) => gt.race);
  const ahead = tours.filter((gt) => parse(gt.race.end || gt.race.start) >= today);
  if (!ahead.length) return { title: `The ${SEASON_YEAR} Grand Tours are complete`, tiles: [], rows: [] };
  const [current, ...later] = ahead;
  const start = parse(current.race.start);
  const end = parse(current.race.end || current.race.start);
  const when = (gt) => dateRange(gt.race.start, gt.race.end);
  const annualRow = today <= parse(ANNUAL_DRAFT.closes)
    ? ['Season-long league', `Draft ${dateRange(ANNUAL_DRAFT.opens, ANNUAL_DRAFT.closes)}`] : null;
  if (today < start) {
    return {
      title: `${current.name} starts ${dateRange(current.race.start)}`,
      tiles: [{ num: days(start), label: `days to the ${current.short}` }, { num: ahead.length, label: ahead.length === 1 ? 'Grand Tour to go' : 'Grand Tours to go' }],
      rows: [
        [`${current.short} draft`, current.draftWhen],
        ...later.map((gt) => [gt.name, when(gt)]),
        annualRow,
      ].filter(Boolean),
    };
  }
  const next = later[0] || null;
  return {
    title: `The ${current.short} is on`,
    tiles: [{ num: days(end), label: days(end) === 1 ? 'day to go' : 'days to go' }, next ? { num: days(parse(next.race.start)), label: `days to the ${next.short}` } : null].filter(Boolean),
    rows: [
      [current.name, when(current)],
      next ? [`${next.short} draft`, next.draftWhen] : null,
      ...later.map((gt) => [gt.name, when(gt)]),
    ].filter(Boolean),
  };
}

const SEASON_YEAR = 2027;

// A league's Grand Tours for its home page, in race order: name, dates, when
// the draft opens and where things stand on `now` ('next', 'later', 'on',
// 'done'), with days until the start.
export function leagueGrandTours(games, now = Date.now()) {
  const today = Math.floor(now / DAY) * DAY;
  let nextFound = false;
  return GRAND_TOURS.filter((gt) => games && games[gt.game]).map((gt) => {
    const start = parse(gt.start);
    const end = parse(gt.end);
    let state = 'later';
    if (today > end) state = 'done';
    else if (today >= start) state = 'on';
    else if (!nextFound) state = 'next';
    if (state === 'next' || state === 'on') nextFound = true;
    return { ...gt, when: dateRange(gt.start, gt.end), state, days: Math.max(0, Math.round((start - today) / DAY)) };
  });
}

// The Annual League draft window (also described in league-model's GAMES).
export const ANNUAL_DRAFT = { opens: '2027-01-08', closes: '2027-01-17' };

// Annual drafts lock at the end of Jan 17 (00:00 UTC Jan 18), before the Tour
// Down Under. firestore.rules has the same date (annualDraftCloses). A league
// that hasn't finished its draft by then sits out the Annual League.
export const ANNUAL_DRAFT_CLOSES = Date.UTC(2027, 0, 18);
export function annualDraftOpen(now = Date.now()) {
  return now < ANNUAL_DRAFT_CLOSES;
}

// The homepage's "next deadline" card for `now`: a title, up to two big
// countdown tiles, and a few key dates.
//   windows: transfer windows ({ race, opens, closes } in ms), in date order
// Returns { title, tiles: [{ num, label }], rows: [[label, value]] }.
export function nextDeadline(races, windows = [], now = Date.now()) {
  const today = Math.floor(now / DAY) * DAY;
  const days = (ms) => Math.max(0, Math.round((ms - today) / DAY));
  const sorted = [...(races || [])].sort((x, y) => parse(x.start) - parse(y.start));
  const first = sorted[0] || null;
  const moment = seasonMoment(races, now);
  const opens = parse(ANNUAL_DRAFT.opens);
  const closes = parse(ANNUAL_DRAFT.closes);
  const day = (ms) => dateRange(new Date(ms).toISOString().slice(0, 10));
  const nextWin = windows.find((w) => today < w.closes) || null;
  const winRow = nextWin ? [`${nextWin.race.replace(/'/g, '’').replace(/ d’Italia| de France| a España/, '')} transfers`, `${day(nextWin.opens)} – ${new Date(nextWin.closes).getUTCDate()}`] : null;
  const firstTile = first && today < parse(first.start) ? { num: days(parse(first.start)), label: 'days to first race' } : null;
  const firstRow = first ? ['First race', `${shortName(first)}, ${dateRange(first.start, first.end)}`] : null;
  const draftRow = ['Draft window', `${day(opens)} – ${new Date(closes).getUTCDate()}`];

  if (today < opens) {
    return { title: `Annual drafts open ${day(opens)}`, tiles: [{ num: days(opens), label: 'days to draft' }, firstTile].filter(Boolean), rows: [draftRow, firstRow, winRow].filter(Boolean) };
  }
  if (today <= closes) {
    return { title: `Annual drafts close ${day(closes)}`, tiles: [{ num: days(closes), label: days(closes) === 1 ? 'day left to draft' : 'days left to draft' }, firstTile].filter(Boolean), rows: [draftRow, firstRow, winRow].filter(Boolean) };
  }
  if (moment.phase === 'after') {
    return { title: `The ${new Date(opens).getUTCFullYear()} season is complete`, tiles: [], rows: [] };
  }
  const left = sorted.filter((r) => parse(r.end || r.start) >= today).length;
  const nextRace = moment.phase === 'on' ? moment.next : moment.race;
  const tiles = [];
  if (moment.phase === 'on') tiles.push({ num: moment.races.length, label: moment.races.length === 1 ? 'race on now' : 'races on now' });
  else tiles.push({ num: moment.days, label: `days to ${shortName(moment.race)}` });
  tiles.push({ num: left, label: left === 1 ? 'race to go' : 'races to go' });
  const title = nextWin && today < nextWin.opens
    ? `${winRow[0].replace(' transfers', '')} transfers open ${day(nextWin.opens)}`
    : nextWin ? `${winRow[0].replace(' transfers', '')} transfers close ${day(nextWin.closes)}` : 'The season is on';
  return {
    title,
    tiles,
    rows: [
      moment.phase === 'on' ? ['Racing now', moment.races.map(shortName).join(', ')] : null,
      nextRace ? ['Next race', `${shortName(nextRace)}, ${dateRange(nextRace.start, nextRace.end)}`] : null,
      winRow,
    ].filter(Boolean),
  };
}
