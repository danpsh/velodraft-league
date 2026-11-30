// The shared results feed and rider pool: the same for every league.
import { ANNUAL_FEED, RIDER_POOL_URL } from './config.js';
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
    poolPromise = fetch(RIDER_POOL_URL, { cache: 'no-cache' }).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${RIDER_POOL_URL}`);
      return response.json();
    });
    poolPromise.catch(() => { poolPromise = null; });
  }
  return poolPromise;
}
