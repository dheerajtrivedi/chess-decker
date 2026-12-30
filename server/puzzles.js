// Read-only API over the Lichess puzzle database, which is too large to send to
// the browser. It has no login check of its own: mount it behind one.

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";
import express from "express";

const DB_FILE = path.join(import.meta.dirname, "lichess-puzzles.db");
const MAX_PUZZLES = 2000;

// A Puzzle Rush run: a few puzzles from every 100 rating points, then plenty at
// the top. Below 800 there are too few puzzles to start any lower. The easy bands
// are small, so take puzzles not seen before, then those seen longest ago.
const RUSH_PUZZLES = `
  WITH seen AS (SELECT value AS puzzle, MAX(key) AS place FROM json_each(?) GROUP BY value)
  SELECT * FROM puzzles WHERE rowid IN (
    SELECT id FROM (
      SELECT id, band, ROW_NUMBER() OVER (PARTITION BY band ORDER BY seen_place, RANDOM()) AS place
      FROM (
        SELECT puzzles.rowid AS id, MIN((Rating - 800) / 100, 16) AS band,
          COALESCE(seen.place, -1) AS seen_place
        FROM puzzles LEFT JOIN seen ON seen.puzzle = PuzzleId
        WHERE Rating >= 800
      )
    )
    WHERE place <= CASE band WHEN 16 THEN 120 ELSE 5 END
  )
  ORDER BY Rating`;

export function createPuzzleApi() {
  const db = createClient({ url: pathToFileURL(DB_FILE).href });
  const api = express.Router();

  // [rating, number of puzzles] pairs. The file never changes, so count once.
  let ratings;
  api.get("/ratings", async (req, res) => {
    ratings ??= (
      await db.execute("SELECT Rating, COUNT(*) FROM puzzles GROUP BY Rating ORDER BY Rating")
    ).rows.map((row) => [row[0], row[1]]);
    res.json(ratings);
  });

  api.get("/random", async (req, res) => {
    const [min, max, count] = [req.query.min, req.query.max, req.query.count].map(Number);
    if (![min, max, count].every(Number.isInteger) || count < 1 || count > MAX_PUZZLES) {
      return res.status(400).json({ error: "Invalid puzzle search" });
    }
    const { rows } = await db.execute({
      sql: "SELECT * FROM puzzles WHERE Rating BETWEEN ? AND ? ORDER BY RANDOM() LIMIT ?",
      args: [min, max, count],
    });
    res.json(rows);
  });

  // Takes the ids of the puzzles seen before, oldest first. A POST, like /themes.
  api.post("/rush", async (req, res) => {
    const { seen } = req.body ?? {};
    if (!Array.isArray(seen) || !seen.every((id) => typeof id === "string")) {
      return res.status(400).json({ error: "Invalid puzzle ids" });
    }
    res.json((await db.execute({ sql: RUSH_PUZZLES, args: [JSON.stringify(seen)] })).rows);
  });

  api.get("/one", async (req, res) => {
    if (typeof req.query.id !== "string" || !req.query.id) {
      return res.status(400).json({ error: "Missing puzzle id" });
    }
    const { rows } = await db.execute({
      sql: "SELECT * FROM puzzles WHERE PuzzleId = ? LIMIT 1",
      args: [req.query.id],
    });
    if (!rows.length) return res.status(404).json({ error: "Puzzle not found" });
    res.json(rows[0]);
  });

  // A POST because the list of ids can be too long for a URL. Needs a JSON body parser.
  api.post("/themes", async (req, res) => {
    const { ids } = req.body ?? {};
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
      return res.status(400).json({ error: "Invalid puzzle ids" });
    }
    const { rows } = await db.execute({
      sql: "SELECT PuzzleId, Themes FROM puzzles WHERE PuzzleId IN (SELECT value FROM json_each(?))",
      args: [JSON.stringify(ids)],
    });
    res.json(Object.fromEntries(rows.map((row) => [row.PuzzleId, JSON.parse(row.Themes)])));
  });

  return api;
}
