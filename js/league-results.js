// A league's Annual race results, for pages other than the dashboard (the
// chat's result posts). Same scoring as the dashboard: the draft, any swaps,
// the results feed and the race calendar.
import { getDraft, getTransfers } from './data.js';
import { loadAnnualFeed, loadRaceCalendar } from './feed.js';
import { entriesWithTransfers } from './transfer-model.js';
import { computeAnnual } from './annual-engine.js';
import { raceResults, scheduleFromCalendar } from './dashboard-model.js';

// Returns { results, races, score, draft, transfers }: results as raceResults()
// rows (empty before the draft is done or before any race scores), races from
// the calendar, score from computeAnnual (totals, leader, lead, races).
export async function loadRaceResults(league, players) {
  const empty = { results: [], races: [], score: null, draft: null, transfers: null };
  if (!league.memberIds || league.memberIds.length !== 2) return empty;
  const draft = await getDraft(league.id, 'annual');
  if (!draft || draft.status !== 'done') return { ...empty, draft };
  let transfers = null;
  try {
    transfers = await getTransfers(league.id, 'annual');
  } catch (error) {
    console.error(error);
  }
  const [feed, calendar] = await Promise.all([
    loadAnnualFeed(),
    loadRaceCalendar().catch(() => null),
  ]);
  const races = calendar ? calendar.races : [];
  const owners = players.map((p) => p.uid);
  const data = computeAnnual({
    owners,
    entries: entriesWithTransfers(draft, transfers),
    schedule: feed.schedule && feed.schedule.length ? feed.schedule : scheduleFromCalendar(races),
    results: feed.results,
    defaultYear: feed.year,
  });
  return { results: raceResults(data.history, owners), races, score: data, draft, transfers };
}
