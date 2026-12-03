// Builds the example league shown at annual.html?example: two made-up players
// ("You" and "Rival") with a made-up draft, scored on a finished season's
// real results. Nothing in it comes from a real league.
//
//   node tools/build-example.mjs <config.xlsx> <results.xlsx> <races.json> <season> > data/example-league.json
//
// The draft follows the real pick order (one pick, then two, then alternate,
// 30 each, Pogačar left out as in a default league). Each pick is drawn from
// the best few riders still available, by last season's points, with a fixed
// seed so the file is the same every time it is built.
import { readFileSync } from 'node:fs';
import { readSheets, readFirstSheet, rowsToObjects } from '../js/xlsx.js';
import { scoreResults, riderTotals } from '../js/annual-engine.js';
import { riderKey } from '../js/draft-model.js';

const [configPath, resultsPath, racesPath, season] = process.argv.slice(2);
const buffer = (path) => { const b = readFileSync(path); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const sheets = await readSheets(buffer(configPath));
const schedule = rowsToObjects(sheets.Schedule || []);
const results = rowsToObjects(await readFirstSheet(buffer(resultsPath)));
const { races } = JSON.parse(readFileSync(racesPath, 'utf8'));
const pool = riderTotals(scoreResults(schedule, results, Number(season)))
  .filter((row) => row.pts > 0 && riderKey(row.rider) !== 'tadej pogacar')
  .map((row) => row.rider);

let seed = 20270119;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const players = [{ uid: 'you', name: 'You', slot: 0 }, { uid: 'rival', name: 'Rival', slot: 1 }];
const picks = [];
for (let n = 0; n < 60; n += 1) {
  const uid = n === 0 || (n >= 3 && n % 2 === 1) ? 'you' : 'rival';
  // Mostly one of the best three left, sometimes a reach further down.
  const reach = random() < 0.8 ? 3 : 12;
  const index = Math.floor(random() * Math.min(reach, pool.length));
  const [name] = pool.splice(index, 1);
  picks.push({ key: riderKey(name), name, uid });
}

const keep = (row) => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== '' && v != null));
process.stdout.write(JSON.stringify({
  about: `Example league: two made-up players and a made-up draft, scored on the real ${season} race results.`,
  season: Number(season),
  players,
  picks,
  schedule: schedule.map(keep),
  results: results.map(keep),
  races,
}) + '\n');
