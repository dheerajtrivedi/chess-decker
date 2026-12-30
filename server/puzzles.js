// Read-only API over the Lichess puzzle database, which is too large to send to
// the browser. It has no login check of its own: mount it behind one.

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";
import express from "express";

const DB_FILE = path.join(import.meta.dirname, "lichess-puzzles.db");
const MAX_PUZZLES = 2000;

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

  return api;
}
