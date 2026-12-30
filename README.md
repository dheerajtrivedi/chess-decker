# Chess Ԁecker ♟️

A modern chess puzzle trainer inspired by the **Woodpecker Method**, designed to improve pattern recognition through deliberate repetition and performance tracking.

### 🚀 Live Demo

**Play now:** https://chess-decker.onrender.com/

---

## Features

### ⚡ Puzzle Rush

Solve as many puzzles as you can while they get harder, starting around 800. A 3-2-1 countdown starts the run, and three mistakes end it.

* **3 min** and **5 min**: race against the clock
* **Survival**: no time limit

Each run picks puzzles you have not seen before, for as long as there are any. There are no hints and no second tries, but any checkmate counts. Afterwards you can review the puzzles you missed. Rush puzzles are included in your statistics and don't change your rating. A run you leave early is not saved.

---
### Puzzle Database

Chess Ԁecker uses puzzles sourced from the official Lichess puzzle database. (https://www.kaggle.com/datasets/lichess/chess-puzzles)

The database contains hundreds of thousands of real tactical positions extracted from master and amateur games, covering a wide range of themes and rating levels, including:

- Tactical motifs (forks, pins, skewers, discovered attacks, etc.)
- Checkmate patterns
- Endgames
- Middlegame tactics
- Defensive resources
- Strategic combinations

The server picks puzzles from `server/lichess-puzzles.db`, so the browser never has to download the database.

---

### 🪵 Woodpecker Method Training

Chess Ԁecker includes dedicated support for the famous **Woodpecker Method**, a training system popularized by Grandmasters Axel Smith and Hans Tikkanen.

Instead of solving new puzzles every day, you repeatedly solve the **same puzzle set** under increasingly strict time constraints.

#### Training Cycles

| Cycle   | Time Limit |
| ------- | ---------- |
| Cycle 1 | 4 Weeks    |
| Cycle 2 | 2 Weeks    |
| Cycle 3 | 1 Week     |
| Cycle 4 | 3 Days     |
| Cycle 5 | 1 Day      |

The goal is not merely to solve puzzles correctly, but to develop automatic pattern recognition through repetition.

---

### Your Progress

Puzzle sets, attempts, Puzzle Rush scores and your rating are saved to a [Turso](https://turso.tech) database, so they follow you across browsers and devices. Nothing is kept in the browser.

If the connection drops while you are solving, keep the tab open: unsaved progress is sent once the connection is back.

---

## Why Chess Ԁecker?

Most chess trainers focus on solving more puzzles.

Chess Ԁecker focuses on solving the **right puzzles repeatedly** until tactical patterns become instinctive.

Whether you're racing through Puzzle Rush or following a structured Woodpecker cycle, Chess Ԁecker helps transform tactical knowledge into tactical intuition.

---
## Running and Deploying

`npm run dev` starts Vite for development, without a login. It needs the two `TURSO_` variables below in `.env`, and reads and writes that database.

`npm run build && npm start` runs the real server, which serves the site only to logged-in users. It needs these environment variables (a local `.env` file works; never commit it):

* `AUTH_USERNAME`
* `AUTH_PASSWORD`
* `SESSION_SECRET`: a long random string, e.g. from `openssl rand -hex 32`
* `TURSO_DATABASE_URL`
* `TURSO_AUTH_TOKEN`

To create the database and get its two values:

```sh
turso auth login
turso db create chess-trainer
turso db show chess-trainer --url
turso db tokens create chess-trainer
```

The server creates the tables itself. To develop without touching your real progress, set `TURSO_DATABASE_URL=file:dev.local` instead; it needs no token.

For local use, also set `NODE_ENV=development` so the login cookie works over plain HTTP.

To deploy, create a Blueprint on Render from this repository. `render.yaml` holds the settings.

---
## Acknowledgements

Chess Ԁecker uses the excellent **SimpleChessBoard** library by 0Dexz0 for chessboard rendering and interaction.

- SimpleChessBoard: https://github.com/0Dexz0/SimpleChessBoard

Many thanks to the author for making the project open source.

---

## License

Personal project for chess training and improvement.
