# Chess Ԁecker ♟️

A modern chess puzzle trainer inspired by the **Woodpecker Method**, designed to improve pattern recognition through deliberate repetition and performance tracking.

### 🚀 Live Demo

**Play now:** https://chess-decker.onrender.com/

---

## Features

### 🎯 Standard Puzzle Sets

Create custom puzzle sets by selecting:

* Number of puzzles
* Rating range
* Themes (optional)

For every training session, Chess Ԁecker tracks:

* Accuracy
* Solve time
* Best solve time
* Last solve date
* Historical performance across attempts

This allows you to monitor improvement over time and identify strengths and weaknesses.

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

All puzzle generation happens locally in your browser, allowing fast set creation without requiring an internet connection after the application has been loaded.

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

### Important

⚠️ **All progress is stored locally.**

If you:

* Clear browser data
* Clear site storage
* Use private/incognito mode
* Switch browsers or devices

your puzzle sets and progress will be permanently lost.

Consider periodically exporting or backing up your data if long-term tracking is important.

---

## Why Chess Ԁecker?

Most chess trainers focus on solving more puzzles.

Chess Ԁecker focuses on solving the **right puzzles repeatedly** until tactical patterns become instinctive.

Whether you're building custom tactical sets or following a structured Woodpecker cycle, Chess Ԁecker helps transform tactical knowledge into tactical intuition.

---
## Running and Deploying

`npm run dev` starts Vite for development, without a login.

`npm run build && npm start` runs the real server, which serves the site only to logged-in users. It needs these environment variables (a local `.env` file works; never commit it):

* `AUTH_USERNAME`
* `AUTH_PASSWORD`
* `SESSION_SECRET`: a long random string, e.g. from `openssl rand -hex 32`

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
