# Chess Ԁecker

Single-user chess puzzle trainer built around the Woodpecker Method: solve the same puzzle set repeatedly under shrinking time limits. Live at https://chess-decker.onrender.com/. See `README.md` for the user-facing description and Turso setup.

Stack: vanilla JS (ES modules, no framework or TypeScript), Vite, Express 5, Turso/libSQL. Node >= 22.9. There are no tests and no linter.

## Commands

`.env` normally points at the real Turso database, so **creating, solving or deleting anything while testing changes real progress**. Shell variables override `.env`; use a throwaway database:

```sh
# Dev server with /api and no login. Restarts itself when server/api.js changes.
TURSO_DATABASE_URL=file:dev.local npm run dev

# Real server with login, serving dist/. NODE_ENV=development lets the cookie work over HTTP.
npm run build
NODE_ENV=development TURSO_DATABASE_URL=file:dev.local npm start   # port 3000, or PORT
```

`npm start` also needs `AUTH_USERNAME`, `AUTH_PASSWORD` and `SESSION_SECRET`. `*.local` is gitignored. Never print or commit `.env`.

To verify a change, run `npm run build`, then exercise the affected screen in a browser.

## Layout

| Path | Role |
| --- | --- |
| `index.html` + `src/main.js` | The main app: all screens except statistics, modals, puzzle logic and timer |
| `puzzle.html` + `src/puzzle.js` | Standalone viewer for one puzzle, `puzzle.html?puzzleId=...`; opened from table rows, records nothing |
| `src/rush.js` | Puzzle Rush: mode picker, clock, strikes and results |
| `src/statistics.js` | The statistics page, worked out from stored attempts, sets and Rush runs |
| `src/store.js` | The only client code that calls `/api`; in-memory cache plus save queue |
| `src/css/` | One file per screen, plus `global.css` |
| `server/index.js` | Production server: login, session cookie, headers, static `dist/` |
| `server/api.js` | `/api`: sets, attempts, Rush runs and rating in Turso. Creates its own tables |
| `server/puzzles.js` | `/api/puzzles`: read-only queries on the Lichess database |
| `server/lichess-puzzles.db` | 89 MB SQLite file committed to git; about 481k puzzles, ratings 638–2870 |
| `vite.config.js` | Two HTML entry points; mounts `/api` in the dev server |
| `render.yaml` | Render Blueprint for deployment |

Unused leftovers: `main_copy.js`, `src/counter.js`, `src/style.css`, `src/assets/`, and the `chess.js` dependency. Don't edit these expecting an effect.

## How it works

**Screens.** `index.html` has one empty `div.screen` per screen. `main.js` fills them with `innerHTML` templates and shows them by toggling `.active`; there is no router. Pause, summary, set statistics and Rush results are overlays that add `.active` without hiding the screen beneath. The "Made by DT" sign on the dashboard opens the statistics page (`#personalStatScreen`), a full screen. Chart.js is a global from a CDN, not an npm import.

**Saving.** Reads from `store.js` are synchronous and return copies, so mutating the result does nothing until `saveSet(set)`. Writes update memory, then queue to the server in order. Network, 5xx, 401, 408 and 429 failures retry; other 4xx are dropped with a banner. `initStore()` must finish before anything else uses the set or attempt functions.

**Set data.** `puzzle_sets.data` is the whole set object as JSON, so new fields need no migration, but older sets will lack them. `puzzle_sets.puzzles` holds full copies of the puzzle rows and loads on demand. `SetId` is the user-typed name and the unique key: creating a set with an existing name replaces it and resets its progress.

**Puzzles.** Rows keep Lichess column names (`PuzzleId`, `FEN`, `Moves`, `Rating`, `Themes`...).
- `Moves` is space-separated UCI. The first move is the opponent's and is played automatically, so the user plays odd indexes and is the side *not* to move in `FEN`.
- `Themes` is a JSON array stored as a string.
- Only the exact stored move is accepted, even if another move also mates. Puzzle Rush is the exception.

**Results.** Any mistake makes a puzzle wrong; a hint with no mistakes counts as skipped. Trackers use `correct`/`wrong`/`skipped`, while stored attempts use `c`/`w`/`s`. The personal rating starts at 1400 and is custom bracket maths, not Elo (`updatePersonalStatistics`).

**Puzzle Rush** runs on the puzzle screen, which gets the class `rushing`. `rush.js` owns the run; `main.js` owns the board and reports finished puzzles from `playRushMove`. One mistake ends a puzzle, and any checkmate is accepted. The run and its attempts are saved together when it ends, with `ratingChange` 0; leaving early saves nothing. The modes are listed in both `rush.js` and `isRushRun` in `server/api.js`.

**Standard sets** (`pecker: 0`) can no longer be created, but existing ones can still be played and deleted.

**Woodpecker sets** have `pecker: 1`, `cycle` and `cycle_start_date`. Cycles 1–5 allow 28, 14, 7, 3 and 1 days; above 5 shows MASTERY. Finishing a run always advances the cycle, even if overdue.

**In-progress runs.** `isPaused` is set as soon as a run starts, not just on pause. `pausedAt`, `pausedTime` and `pausedSolveTracker` are saved after every puzzle, so a run can resume on another device.

**Auth.** One account, from environment variables. In `server/index.js`, everything after the login check needs a session. `createApi` and `createPuzzleApi` have no check of their own, so keep them mounted below it.

## When changing things

- `CHESS_THEMES`, the board setup and the move logic are duplicated in `main.js` and `puzzle.js`. Apply fixes to both.
- `/api/puzzles/random` returns at most 2000 puzzles, matching the largest slider value. Raise both together.
- Set names go into `innerHTML` unescaped. Escape them in any template you touch.
- Set `ignoreMoveEvents` around moves made by code, or `move:end` treats them as the user's.
- A new HTML page needs an entry in `vite.config.js`.
