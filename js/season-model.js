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

// The Annual League draft window (also described in league-model's GAMES).
export const ANNUAL_DRAFT = { opens: '2027-01-08', closes: '2027-01-17' };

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
