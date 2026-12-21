// The Transfers page's points come from the live results feed, which has no
// schedule: the race tiers must come from the calendar, or everyone scores 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scoreResults, riderTotals } from '../js/annual-engine.js';
import { scheduleFromCalendar } from '../js/dashboard-model.js';

const calendar = JSON.parse(readFileSync(new URL('../data/annual-2027-races.json', import.meta.url)));

test('calendar tiers give riders their points', () => {
  const results = [{ Date: '2027-01-24', 'Race Name': calendar.races[0].race, Stage: 'Stage 5', '1st': 'Rider One', '2nd': 'Rider Two' }];
  const totals = riderTotals(scoreResults(scheduleFromCalendar(calendar.races), results, 2027));
  assert.equal(totals[0].rider, 'Rider One');
  assert.ok(totals[0].pts > totals[1].pts && totals[1].pts > 0);
});
