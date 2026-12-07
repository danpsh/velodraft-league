// Builds the example Grand Tour league shown at gt.html?example: two made-up
// players ("You" and "Friend") with a made-up draft, scored on a finished
// race's real results. Nothing in it comes from a real league.
//
//   node tools/build-gt-example.mjs <results.xlsx> <startlist.js> <riders.json> > data/example-vuelta.json
//
//   results.xlsx  one row per stage: Date, Stage, 1st … 12th, GC #1 … #10,
//                 Points #1 … #3, Mountain #1 … #3, Youth #1 … #3
//   startlist.js  the race's start list (window.X = { riders: [{ name, team }] })
//   riders.json   data/annual-2027-riders.json: last season's best riders,
//                 used as the pre-race ranking for the draft
//
// The draft is a full snake, 20 riders each, Pogačar left out as in a default
// league. Each pick is drawn from the best few riders still available, with a
// fixed seed so the file is the same every time. On the first rest day each
// player swaps out their lowest scorer so far for the best rider nobody has
// who is still in the race, judged on the stages raced up to then.
import { readFileSync } from 'node:fs';
import { readFirstSheet, rowsToObjects } from '../js/xlsx.js';
import { riderKey } from '../js/draft-model.js';
import { computeGrandTour, gtSeatForPick } from '../js/gt-engine.js';
import { GT_PICKS } from '../js/season-model.js';

const [resultsPath, startlistPath, ridersPath] = process.argv.slice(2);
const buffer = (path) => { const b = readFileSync(path); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

// Excel stores dates as days since 1899-12-30.
const isoDate = (v) => {
  const n = Number(v);
  if (Number.isFinite(n) && n > 30000) return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10);
  return String(v).slice(0, 10);
};
const ORD = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th'];
const cols = (row, names) => names.map((c) => String(row[c] || '').trim());
const range = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

const rows = rowsToObjects(await readFirstSheet(buffer(resultsPath)));
const stages = rows.filter((r) => Number(r.Stage)).map((r) => ({
  stage: Number(r.Stage),
  date: isoDate(r.Date),
  results: cols(r, ORD),
  gc: cols(r, range('GC #', 10)),
  points: cols(r, range('Points #', 3)),
  mountains: cols(r, range('Mountain #', 3)),
  youth: cols(r, range('Youth #', 3)),
}));

const startText = readFileSync(startlistPath, 'utf8');
const startlist = JSON.parse(startText.slice(startText.indexOf('{'), startText.lastIndexOf('}') + 1));
// Spell start-list names the way the results do (accents), where they match.
const resultName = new Map();
for (const st of stages) for (const n of [...st.results, ...st.gc]) if (n) resultName.set(riderKey(n), n);
const riders = startlist.riders.map((r) => ({ name: resultName.get(riderKey(r.name)) || r.name, team: r.team }));

const ranking = JSON.parse(readFileSync(ridersPath, 'utf8')).riders.map((r) => riderKey(r.name));
const rankOf = (key) => { const i = ranking.indexOf(key); return i === -1 ? 9999 : i; };
const pool = riders
  .filter((r) => riderKey(r.name) !== 'tadej pogacar')
  .sort((x, y) => rankOf(riderKey(x.name)) - rankOf(riderKey(y.name)));

let seed = 20260822;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const players = [{ uid: 'you', name: 'You', slot: 0 }, { uid: 'friend', name: 'Friend', slot: 1 }];
const picks = [];
for (let n = 0; n < GT_PICKS * 2; n += 1) {
  const uid = players[gtSeatForPick(n)].uid;
  const reach = random() < 0.8 ? 3 : 10;
  const index = Math.floor(random() * Math.min(reach, pool.length));
  const [rider] = pool.splice(index, 1);
  picks.push({ key: riderKey(rider.name), name: rider.name, uid });
}

// The first rest day comes after the first stage followed by a day off.
const restAfter = stages.find((st, i) => stages[i + 1] && (Date.parse(stages[i + 1].date) - Date.parse(st.date)) > 86400000).stage;
const sofar = computeGrandTour({ owners: players.map((p) => p.uid), picks, stages: stages.filter((st) => st.stage <= restAfter) });
const moves = [];
// Left out of the league, like the draft; and only riders still in the race.
const taken = new Set([...picks.map((p) => p.key), 'tadej pogacar']);
const racing = new Set(stages.filter((st) => st.stage > restAfter).flatMap((st) => [...st.results, ...st.gc]).filter(Boolean).map(riderKey));
for (const p of players) {
  const worst = [...sofar.rosters[p.uid]].sort((x, y) => x.pts - y.pts || y.slot - x.slot)[0];
  const best = sofar.freeAgents.find((r) => !taken.has(riderKey(r.rider)) && racing.has(riderKey(r.rider)));
  if (!worst || !best) continue;
  taken.add(riderKey(best.rider));
  moves.push({ uid: p.uid, outKey: worst.key, outName: worst.rider, inKey: riderKey(best.rider), inName: best.rider, afterStage: restAfter });
}

const teamOf = Object.fromEntries(riders.map((r) => [riderKey(r.name), r.team]));
process.stdout.write(JSON.stringify({
  about: 'Example Grand Tour league: two made-up players and a made-up draft, scored on the real race results.',
  race: 'Vuelta a España',
  season: 2026,
  route: 'Monaco to Granada',
  players,
  picks: picks.map((p) => ({ ...p, team: teamOf[p.key] || '' })),
  moves,
  stages,
}) + '\n');
