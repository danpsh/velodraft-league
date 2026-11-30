// Builds the Annual draft's rider pool from a finished season's results:
// every rider who scored, ranked by the points they would have earned.
//
//   node tools/build-rider-pool.mjs <config.xlsx> <results.xlsx> <season> > data/annual-<year>-riders.json
import { readFileSync } from 'node:fs';
import { readSheets, readFirstSheet, rowsToObjects } from '../js/xlsx.js';
import { scoreResults, riderTotals } from '../js/annual-engine.js';

const [configPath, resultsPath, season] = process.argv.slice(2);
const buffer = (path) => { const b = readFileSync(path); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const sheets = await readSheets(buffer(configPath));
const schedule = rowsToObjects(sheets.Schedule || []);
const results = rowsToObjects(await readFirstSheet(buffer(resultsPath)));
const riders = riderTotals(scoreResults(schedule, results, Number(season)))
  .filter((row) => row.pts > 0)
  .map((row) => ({ name: row.rider, pts: row.pts, wins: row.wins }));

process.stdout.write(JSON.stringify({ basedOn: `${season} Annual League results`, riders }, null, 1) + '\n');
