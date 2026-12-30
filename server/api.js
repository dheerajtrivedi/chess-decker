// JSON API that keeps puzzle sets, attempts, Puzzle Rush runs and the rating in Turso.
// It has no login check of its own: mount it behind one.

import { createClient } from "@libsql/client";
import express from "express";
import { createPuzzleApi } from "./puzzles.js";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS puzzle_sets (
    id INTEGER PRIMARY KEY,
    set_id TEXT NOT NULL UNIQUE,
    data TEXT NOT NULL,
    puzzles TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS attempts (
    id TEXT PRIMARY KEY,
    puzzle_id TEXT NOT NULL,
    rating INTEGER,
    current_rating INTEGER,
    status TEXT NOT NULL,
    rating_change INTEGER,
    timestamp INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS rush_runs (
    id TEXT PRIMARY KEY,
    mode TEXT NOT NULL,
    score INTEGER NOT NULL,
    mistakes INTEGER NOT NULL,
    streak INTEGER NOT NULL,
    hardest INTEGER,
    seconds INTEGER NOT NULL,
    timestamp INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
];

// Ids come from the browser, so a retried request cannot add an attempt twice.
const INSERT_ATTEMPTS = `
  INSERT OR IGNORE INTO attempts
    (id, puzzle_id, rating, current_rating, status, rating_change, timestamp)
  SELECT value ->> 'id', value ->> 'puzzleId', value ->> 'rating',
    value ->> 'currentRating', value ->> 'status', value ->> 'ratingChange',
    value ->> 'timestamp'
  FROM json_each(?)`;

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isAttempt = (value) =>
  isObject(value) &&
  typeof value.id === "string" &&
  value.puzzleId != null &&
  ["c", "w", "s"].includes(value.status);

const isRushRun = (value) =>
  isObject(value) &&
  typeof value.id === "string" &&
  ["3min", "5min", "survival"].includes(value.mode) &&
  ["score", "mistakes", "streak", "seconds", "timestamp"].every((key) => Number.isInteger(value[key])) &&
  (value.hardest === null || Number.isInteger(value.hardest));

export function createApi({ TURSO_DATABASE_URL, TURSO_AUTH_TOKEN }) {
  if (!TURSO_DATABASE_URL || (!TURSO_AUTH_TOKEN && !TURSO_DATABASE_URL.startsWith("file:"))) {
    throw new Error("TURSO_DATABASE_URL and TURSO_AUTH_TOKEN must both be set.");
  }
  const db = createClient({ url: TURSO_DATABASE_URL, authToken: TURSO_AUTH_TOKEN });

  let schemaReady;
  function ensureSchema() {
    schemaReady ??= db.batch(SCHEMA, "write").catch((error) => {
      schemaReady = undefined; // try again on the next request
      throw error;
    });
    return schemaReady;
  }

  const api = express();
  api.disable("x-powered-by");
  api.use(express.json({ limit: "10mb" }));
  api.use("/puzzles", createPuzzleApi()); // needs no Turso, so comes before the schema check
  api.use(async (req, res, next) => {
    await ensureSchema();
    next();
  });

  // Everything except the puzzles of each set, which are large and load on demand
  api.get("/data", async (req, res) => {
    const [sets, attempts, rating, rushRuns] = await db.batch(
      [
        "SELECT data FROM puzzle_sets ORDER BY id",
        `SELECT puzzle_id AS puzzleId, rating, current_rating AS currentRating, status,
          rating_change AS ratingChange, timestamp
        FROM attempts ORDER BY timestamp, rowid`,
        "SELECT value FROM settings WHERE key = 'personalRating'",
        "SELECT mode, score, mistakes, streak, hardest, seconds, timestamp FROM rush_runs ORDER BY timestamp",
      ],
      "read"
    );
    res.json({
      sets: sets.rows.map((row) => JSON.parse(row.data)),
      attempts: attempts.rows,
      rushRuns: rushRuns.rows,
      rating: rating.rows.length ? Number(rating.rows[0].value) : null,
    });
  });

  // Set names are free text, so they travel in the query string: a set called
  // ".." would not survive as part of a path.
  api.use("/sets", (req, res, next) => {
    if (typeof req.query.id === "string" && req.query.id) return next();
    res.status(400).json({ error: "Missing set id" });
  });

  api.get("/sets/puzzles", async (req, res) => {
    const { rows } = await db.execute({
      sql: "SELECT puzzles FROM puzzle_sets WHERE set_id = ?",
      args: [req.query.id],
    });
    if (!rows.length) return res.status(404).json({ error: "Set not found" });
    res.type("json").send(rows[0].puzzles);
  });

  api.put("/sets", async (req, res) => {
    const { set, puzzles } = req.body ?? {};
    if (!isObject(set) || set.SetId !== req.query.id || !Array.isArray(puzzles)) {
      return res.status(400).json({ error: "Invalid set" });
    }
    await db.execute({
      sql: `INSERT INTO puzzle_sets (set_id, data, puzzles) VALUES (?, ?, ?)
        ON CONFLICT (set_id) DO UPDATE SET data = excluded.data, puzzles = excluded.puzzles`,
      args: [req.query.id, JSON.stringify(set), JSON.stringify(puzzles)],
    });
    res.sendStatus(204);
  });

  // Progress only: leaves the puzzles alone
  api.patch("/sets", async (req, res) => {
    const { set } = req.body ?? {};
    if (!isObject(set) || set.SetId !== req.query.id) {
      return res.status(400).json({ error: "Invalid set" });
    }
    const { rowsAffected } = await db.execute({
      sql: "UPDATE puzzle_sets SET data = ? WHERE set_id = ?",
      args: [JSON.stringify(set), req.query.id],
    });
    if (!rowsAffected) return res.status(404).json({ error: "Set not found" });
    res.sendStatus(204);
  });

  api.delete("/sets", async (req, res) => {
    await db.execute({ sql: "DELETE FROM puzzle_sets WHERE set_id = ?", args: [req.query.id] });
    res.sendStatus(204);
  });

  api.post("/attempts", async (req, res) => {
    const { attempts, rating } = req.body ?? {};
    if (!Array.isArray(attempts) || !attempts.every(isAttempt) || !Number.isInteger(rating)) {
      return res.status(400).json({ error: "Invalid attempts" });
    }
    await db.batch(
      [
        { sql: INSERT_ATTEMPTS, args: [JSON.stringify(attempts)] },
        {
          sql: `INSERT INTO settings (key, value) VALUES ('personalRating', ?)
            ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
          args: [String(rating)],
        },
      ],
      "write"
    );
    res.sendStatus(204);
  });

  // A finished Puzzle Rush run with its attempts, which don't change the rating
  api.post("/rush", async (req, res) => {
    const { run, attempts } = req.body ?? {};
    if (!isRushRun(run) || !Array.isArray(attempts) || !attempts.every(isAttempt)) {
      return res.status(400).json({ error: "Invalid run" });
    }
    await db.batch(
      [
        {
          sql: `INSERT OR IGNORE INTO rush_runs
              (id, mode, score, mistakes, streak, hardest, seconds, timestamp)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [run.id, run.mode, run.score, run.mistakes, run.streak, run.hardest, run.seconds, run.timestamp],
        },
        { sql: INSERT_ATTEMPTS, args: [JSON.stringify(attempts)] },
      ],
      "write"
    );
    res.sendStatus(204);
  });

  api.use((req, res) => res.status(404).json({ error: "Not found" }));

  api.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status ?? 500;
    if (status >= 500) console.error("API error:", error);
    res.status(status).json({ error: status >= 500 ? "Database error" : "Bad request" });
  });

  return api;
}
