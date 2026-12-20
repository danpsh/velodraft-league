// Firebase web app settings for the "velodraft-league" project.
// These identify the project and are meant to be public. What protects the
// data is firestore.rules and the list of authorized domains in Firebase.
export const firebaseConfig = {
  apiKey: 'AIzaSyD_3SXnlHLdcRs2ZLjKcAhJVQRTpucOdkQ',
  // Sign-in runs on our own domain: the helper pages in __/auth/ are copied
  // from velodraft-league.firebaseapp.com/__/auth/. Phones that keep each
  // site's storage apart (in-app browsers, Chrome tabs) lose the sign-in
  // when it hops to firebaseapp.com.
  authDomain: 'velodraft.app',
  projectId: 'velodraft-league',
  storageBucket: 'velodraft-league.firebasestorage.app',
  messagingSenderId: '495101461741',
  appId: '1:495101461741:web:ab1c0af8deef1deaa2b8e4',
};

// The shared results feed for the Annual League: every top-10 of the season,
// written by the results scraper (scraper/annual_results.py). The race tiers
// come from the race calendar below.
export const ANNUAL_FEED = {
  year: 2027,
  results: 'data/annual-2027-results.json',
};

// The riders offered in the Annual draft (see tools/build-rider-pool.mjs).
export const RIDER_POOL_URL = 'data/annual-2027-riders.json';
// Who rides for each 2027 WorldTeam and ProTeam (from ProCyclingStats).
export const RIDER_TEAMS_URL = 'data/annual-2027-teams.json';
// The season's races with dates and tiers (also what the results scraper reads).
export const RACE_CALENDAR_URL = 'data/annual-2027-races.json';

// Each Grand Tour's start list and stage results, one file per race, written
// by the results scraper (see claude/scraper-notes.md in the project):
//   { race, season, updated, startlist: [{ name, team }],
//     stages: [{ stage, date, results: [12 names], gc: [10], points: [3],
//                mountains: [3], youth: [3] }] }
// A missing file means the start list is not out yet.
export const GT_FEED_URL = (game) => `data/gt-2027-${game}.json`;

// Every rider's UCI points this season (ProCyclingStats' UCI season
// ranking), refreshed weekly by the scraper. Missing until the first refresh.
export const UCI_RANKING_URL = 'data/uci-2027.json';
// Leagues the site follows without their players signing in (rosters only).
export const TRACKED_URL = (id) => `data/tracked/${id}-2027.json`;
// Last season's UCI points (top 300), used to sort the UCI draft room.
export const UCI_LAST_SEASON_URL = 'data/uci-2026.json';
// Recent seasons' UCI points, shown when you tap a rider in the draft room.
// Same format as uci-2026.json; a season whose file is missing is skipped.
export const UCI_HISTORY_URLS = ['data/uci-2026.json', 'data/uci-2025.json', 'data/uci-2024.json'];
