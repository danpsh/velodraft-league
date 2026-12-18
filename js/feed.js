// The shared results feed and rider pool: the same for every league.
import { ANNUAL_FEED, RIDER_POOL_URL, RIDER_TEAMS_URL, RACE_CALENDAR_URL, GT_FEED_URL, UCI_RANKING_URL, TRACKED_URL, UCI_LAST_SEASON_URL } from './config.js';
import { stagesSoFar } from './gt-model.js';
import { mergeRiderPool } from './draft-model.js';
import { readSheets, readFirstSheet, rowsToObjects } from './xlsx.js';

async function fetchBuffer(url) {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status} for ${url}`);
    error.status = response.status;
    throw error;
  }
  return response.arrayBuffer();
}

let annualPromise = null;

// The season's race schedule and every result so far.
// A missing or empty results file just means no races have been scored yet.
export function loadAnnualFeed() {
  if (!annualPromise) {
    annualPromise = (async () => {
      const sheets = await readSheets(await fetchBuffer(ANNUAL_FEED.config));
      const schedule = rowsToObjects(sheets.Schedule || sheets.schedule || []);
      let results = [];
      try {
        results = rowsToObjects(await readFirstSheet(await fetchBuffer(ANNUAL_FEED.results)));
      } catch (error) {
        if (error.status !== 404) throw error;
      }
      return { schedule, results, year: ANNUAL_FEED.year };
    })();
    annualPromise.catch(() => { annualPromise = null; });
  }
  return annualPromise;
}

let poolPromise = null;

// The riders offered in the Annual draft, best of last season first:
// [{ name, pts, wins }]. Players can also draft a rider who is not listed.
export function loadRiderPool() {
  if (!poolPromise) {
    const scorers = fetch(RIDER_POOL_URL, { cache: 'no-cache' }).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${RIDER_POOL_URL}`);
      return response.json();
    });
    // The teams file is a bonus: without it the draft still offers last season's scorers.
    const teams = fetch(RIDER_TEAMS_URL, { cache: 'no-cache' })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    poolPromise = Promise.all([scorers, teams]).then(([scored, onTeams]) => ({
      basedOn: scored.basedOn,
      teamsUpdated: onTeams ? onTeams.updated : null,
      riders: mergeRiderPool(scored, onTeams),
    }));
    poolPromise.catch(() => { poolPromise = null; });
  }
  return poolPromise;
}

let calendarPromise = null;

// The season's races: { year, races: [{ race, slug, start, end, tier, type, kind }] }.
export function loadRaceCalendar() {
  if (!calendarPromise) {
    calendarPromise = fetch(RACE_CALENDAR_URL, { cache: 'no-cache' }).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${RACE_CALENDAR_URL}`);
      return response.json();
    });
    calendarPromise.catch(() => { calendarPromise = null; });
  }
  return calendarPromise;
}

const gtPromises = {};

// One Grand Tour's start list and the stages raced so far. Before the start
// list is published there is no file: that is an empty start list, not an
// error. Stages dated today or later are left out until their day is over.
export function loadGtFeed(game) {
  if (!gtPromises[game]) {
    gtPromises[game] = fetch(GT_FEED_URL(game), { cache: 'no-cache' }).then(async (response) => {
      if (response.status === 404) return { startlist: [], stages: [] };
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${GT_FEED_URL(game)}`);
      const feed = await response.json();
      return { ...feed, startlist: feed.startlist || [], stages: stagesSoFar(feed.stages || []) };
    });
    gtPromises[game].catch(() => { delete gtPromises[game]; });
  }
  return gtPromises[game];
}

// The UCI season ranking (null before the scraper's first refresh).
let uciPromise = null;
export function loadUciRanking() {
  if (!uciPromise) {
    uciPromise = fetch(UCI_RANKING_URL, { cache: 'no-cache' }).then((r) => {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${UCI_RANKING_URL}`);
      return r.json();
    }).then((data) => (data && data.riders && data.riders.length ? data : null)); // an empty file = no points yet
    uciPromise.catch(() => { uciPromise = null; });
  }
  return uciPromise;
}

// A tracked league's file: its players and picks.
export async function loadTracked(id) {
  const r = await fetch(TRACKED_URL(id), { cache: 'no-cache' });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${TRACKED_URL(id)}`);
  return r.json();
}

// Last season's UCI season ranking (top 300), for sorting the UCI draft room.
let lastUciPromise = null;
export function loadUciLastSeason() {
  if (!lastUciPromise) {
    lastUciPromise = fetch(UCI_LAST_SEASON_URL, { cache: 'no-cache' }).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${UCI_LAST_SEASON_URL}`);
      return r.json();
    });
    lastUciPromise.catch(() => { lastUciPromise = null; });
  }
  return lastUciPromise;
}
