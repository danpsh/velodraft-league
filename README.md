# VeloDraft League

Head-to-head fantasy cycling for the 2027 season. Every league is one player against one opponent, across the Annual League and the three Grand Tours.

Live site: https://danpsh.github.io/velodraft-league/

This is the multi-user version of VeloDraft. The original Daniel vs Tanner site lives in `danpsh/2026-Fantasy-Cycling` and is separate.

## What works today

- Sign in with Google.
- Create a league: name it, choose your competitions, get an invite link.
- Join a league from an invite link. A league closes once two players are in.
- See your leagues and each league's matchup.

Next up: the Annual draft room and league dashboard, then transfers.

## How it is put together

Plain HTML, CSS and JavaScript. There is no build step: GitHub Pages serves the files on `main` as they are.

| Path | What it is |
| --- | --- |
| `index.html`, `create.html`, `join.html`, `league.html` | The pages |
| `css/velodraft.css` | All styling |
| `js/config.js` | Firebase project settings (public identifiers) |
| `js/firebase.js` | Loads the Firebase SDK; sign-in and sign-out |
| `js/league-model.js` | League and invite data shapes, competition list |
| `js/data.js` | Database reads and writes |
| `js/ui.js` | Header, footer and shared page pieces |
| `js/home.js`, `create.js`, `join.js`, `league.js` | One script per page |
| `firestore.rules` | Who can read and write what in the database |
| `tests/` | Automated tests, run by GitHub on every pull request |

Sign-in and data are handled by the Firebase project `velodraft-league` (Google sign-in, Firestore).

## Publishing the database rules

GitHub does not publish `firestore.rules` for you. Whenever a pull request changes that file:

1. Open the Firebase console, then Firestore, then the **Rules** tab.
2. Replace everything in the editor with the contents of `firestore.rules`.
3. Click **Publish**.

Until the rules are published the first time, the database refuses every read and write, so sign-in works but leagues cannot be created.

## Access rules in short

- Only a league's two players can read it.
- Creating a league makes you its owner and only member.
- A second player can add themselves, and only themselves, by presenting the league's invite code. Nobody can join a league that already has two players.
- The owner can delete a league while nobody has joined it.
- An invite link shows the league name, the inviter's name and the competitions to whoever holds the link. Invites cannot be listed or guessed.
- Everything else is denied.

## Tests

- `npm test` checks the data helpers.
- `npm run test:rules` runs `firestore.rules` against the Firestore emulator.

Both run automatically in GitHub Actions (`.github/workflows/tests.yml`).
