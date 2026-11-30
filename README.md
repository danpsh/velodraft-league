# VeloDraft League

Head-to-head fantasy cycling for the 2027 season. Every league is one player against one opponent, across the Annual League and the three Grand Tours.

Live site: https://danpsh.github.io/velodraft-league/

This is the multi-user version of VeloDraft. The original Daniel vs Tanner site lives in `danpsh/2026-Fantasy-Cycling` and is separate.

## What works today

- Sign in with Google.
- Create a league: name it, choose your competitions, get an invite link.
- Join a league from an invite link. A league closes once two players are in.
- Annual League draft room: coin flip for first pick, then 30 riders each. Both players see picks live, and you can pick whenever it is your turn. The last pick can be undone if the other player approves.
- Each league chooses at creation whether to leave Tadej Pogačar out of its drafts (left out by default).
- Annual League transfers: a window before each Grand Tour, three swaps per player, taking effect when the race starts.
- Annual League dashboard: score, rosters, latest results, best undrafted riders and the race calendar.

Next up: results scraped from ProCyclingStats, then the Grand Tour drafts.

## How it is put together

Plain HTML, CSS and JavaScript. There is no build step: GitHub Pages serves the files on `main` as they are.

| Path | What it is |
| --- | --- |
| `index.html`, `create.html`, `join.html`, `league.html`, `draft.html`, `annual.html`, `transfers.html` | The pages |
| `css/velodraft.css` | All styling |
| `js/config.js` | Firebase project settings (public identifiers) |
| `js/firebase.js` | Loads the Firebase SDK; sign-in and sign-out |
| `js/league-model.js` | League and invite data shapes, competition list |
| `js/draft-model.js` | Draft order and draft data shapes |
| `js/transfer-model.js` | Transfer windows, limits and swap data shapes |
| `js/annual-engine.js` | Annual League scoring (same rules as the original site) |
| `js/xlsx.js` | Reads the schedule and results spreadsheets in the browser |
| `js/feed.js` | Loads the shared results feed and the rider list |
| `js/data.js` | Database reads and writes |
| `js/ui.js` | Header, footer and shared page pieces |
| `js/home.js`, `create.js`, `join.js`, `league.js`, `draft.js`, `annual.js`, `transfers.js` | One script per page |
| `data/annual-2027-riders.json` | The riders offered in the Annual draft |
| `firestore.rules` | Who can read and write what in the database |
| `tests/` | Automated tests, run by GitHub on every pull request |

Sign-in and data are handled by the Firebase project `velodraft-league` (Google sign-in, Firestore).

## Publishing the database rules

GitHub does not publish `firestore.rules` for you. Whenever a pull request changes that file:

1. Open the Firebase console, then Firestore, then the **Rules** tab.
2. Replace everything in the editor with the contents of `firestore.rules`.
3. Click **Publish**.

Until the rules are published the first time, the database refuses every read and write, so sign-in works but leagues cannot be created.

## Race results and the rider list

Every league is scored from one shared feed: the schedule and results spreadsheets of the original VeloDraft site (`annual-config.xlsx` and `annual-results.xlsx` in `danpsh/2026-Fantasy-Cycling`). Both sites live on the same web address, so results are entered once and both update. The paths are in `js/config.js`.

The Annual draft's rider list is `data/annual-2027-riders.json`: every rider who scored last season, best first. It is built by `tools/build-rider-pool.mjs`. Players can also draft a rider who is not listed by typing the name.

## Transfer windows

Each window opens four days before a Grand Tour and closes when its first day begins (00:00 UTC). For 2027: Giro May 3 to May 7, Tour June 29 to July 3, Vuelta August 17 to August 21. The dates live in two places that must match: `js/transfer-model.js` and `firestore.rules`. A test checks that they agree with each other and with the race schedule.

## Access rules in short

- Only a league's two players can read it, its drafts included.
- Creating a league makes you its owner and only member.
- A second player can add themselves, and only themselves, by presenting the league's invite code. Nobody can join a league that already has two players.
- The owner can delete a league while nobody has joined it.
- In a draft, a player can add one pick at a time, only as themselves, only on their turn, and never a rider already taken or one the league left out. The player who flipped the coin cannot also start the draft.
- Undoing the last pick needs both players: one asks, the other approves. Picks are paused while a request is open.
- Transfers: a player can swap out only a rider they hold, for a rider nobody holds, three times per window, and only while that window is open (by the server's clock).
- An invite link shows the league name, the inviter's name and the competitions to whoever holds the link. Invites cannot be listed or guessed.
- Everything else is denied.

## Tests

- `npm test` checks the data helpers, the draft order, and Annual scoring against the full 2026 season.
- `npm run test:rules` runs `firestore.rules` against the Firestore emulator.

Both run automatically in GitHub Actions (`.github/workflows/tests.yml`).
