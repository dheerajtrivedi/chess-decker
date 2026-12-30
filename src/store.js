// Puzzle sets, attempts, Puzzle Rush runs and the rating. They live in Turso, behind /api; this
// keeps a copy in memory so the UI can read synchronously, and sends every
// change to the server in order.

const DEFAULT_RATING = 1400;
const MAX_RETRY_MS = 30_000;

let sets = [];
let attempts = [];
let rushRuns = [];
let rating = DEFAULT_RATING;
const puzzlesBySet = new Map();

// Callers change what they get before saving it, so give them a copy
const copy = (value) => JSON.parse(JSON.stringify(value));

async function request(method, path, body) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    const error = new Error(`${method} ${path} failed with status ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response;
}

const setPath = (setId) => `/sets?id=${encodeURIComponent(setId)}`;

// ---- Status banner ----

let banner;
function showBanner(text) {
  if (!banner) {
    banner = document.createElement("div");
    banner.className = "save-banner";
    banner.setAttribute("role", "status");
    document.body.append(banner);
  }
  banner.textContent = text;
  banner.hidden = !text;
}

// ---- Saving ----

const queue = [];
let sending = false;
let changes = 0;

function enqueue(change) {
  changes++;
  // Only the newest progress of a set matters, so replace one still waiting
  if (change.method === "PATCH") {
    const index = queue.findLastIndex((queued) => queued.path === change.path);
    const inFlight = sending && index === 0;
    if (index >= 0 && queue[index].method === "PATCH" && !inFlight) {
      queue[index] = change;
      return;
    }
  }
  queue.push(change);
  if (!sending) sendQueue();
}

async function sendQueue() {
  sending = true;
  let delay = 1000;
  let rejected = false;
  while (queue.length) {
    const { method, path, body } = queue[0];
    try {
      await request(method, path, body);
    } catch (error) {
      console.error(error);
      const { status } = error;
      const permanent = status >= 400 && status < 500 && ![401, 408, 429].includes(status);
      if (!permanent) {
        showBanner(
          status === 401
            ? "Your login has expired. Log in again in another tab, and keep this one open so your progress is saved."
            : "Can't save your progress right now. Retrying. Keep this tab open."
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay = Math.min(delay * 2, MAX_RETRY_MS);
        continue;
      }
      rejected = true;
    }
    queue.shift();
    delay = 1000;
    showBanner(rejected ? "A change could not be saved. Reload to see what is stored." : "");
  }
  sending = false;
}

window.addEventListener("beforeunload", (event) => {
  if (queue.length) event.preventDefault();
});

// ---- Loading ----

async function load() {
  const data = await (await request("GET", "/data")).json();
  return () => {
    sets = data.sets;
    attempts = data.attempts;
    rushRuns = data.rushRuns;
    rating = data.rating ?? DEFAULT_RATING;
    puzzlesBySet.clear();
  };
}

/** Loads everything; call once before using the rest of this module */
export async function initStore() {
  try {
    (await load())();
  } catch (error) {
    if (error.status === 401) location.assign("/login");
    else showBanner("Couldn't load your progress from the database. Reload to try again.");
    throw error;
  }
}

/** Picks up changes made on other devices. Returns whether it did. */
export async function refreshStore() {
  if (queue.length) return false;
  const changesBefore = changes;
  try {
    const apply = await load();
    if (changes !== changesBefore) return false;
    apply();
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

// ---- Puzzle sets ----

export const getSets = () => copy(sets);

/** Returns the puzzles of a set */
export async function getPuzzles(setId) {
  if (!puzzlesBySet.has(setId)) {
    const response = await request("GET", `/sets/puzzles?id=${encodeURIComponent(setId)}`);
    puzzlesBySet.set(setId, await response.json());
  }
  return copy(puzzlesBySet.get(setId));
}

/** Adds a set, or replaces the one with the same SetId */
export function createSet(set, puzzles) {
  const saved = copy(set);
  const index = sets.findIndex((s) => s.SetId === saved.SetId);
  if (index >= 0) sets[index] = saved;
  else sets.push(saved);
  puzzlesBySet.set(saved.SetId, copy(puzzles));
  enqueue({ method: "PUT", path: setPath(saved.SetId), body: JSON.stringify({ set, puzzles }) });
}

/** Saves the progress of an existing set */
export function saveSet(set) {
  const saved = copy(set);
  sets = sets.map((s) => (s.SetId === saved.SetId ? saved : s));
  enqueue({ method: "PATCH", path: setPath(saved.SetId), body: JSON.stringify({ set }) });
}

export function removeSet(setId) {
  sets = sets.filter((s) => s.SetId !== setId);
  puzzlesBySet.delete(setId);
  enqueue({ method: "DELETE", path: setPath(setId) });
}

// ---- Puzzle database ----

let ratingCounts;
/** Returns [rating, number of puzzles] pairs, ordered by rating */
export function getRatingCounts() {
  ratingCounts ??= request("GET", "/puzzles/ratings")
    .then((response) => response.json())
    .catch((error) => {
      ratingCounts = undefined; // try again next time
      throw error;
    });
  return ratingCounts;
}

/** Returns up to count random puzzles within a rating range */
export async function pickPuzzles(minRating, maxRating, count) {
  const query = new URLSearchParams({ min: minRating, max: maxRating, count });
  return (await request("GET", `/puzzles/random?${query}`)).json();
}

/**
 * Returns the puzzles of a Puzzle Rush run, easiest first. Avoids puzzles that
 * were attempted before, and the given ones, for as long as there are others.
 */
export async function pickRushPuzzles(alsoSeen) {
  const seen = [...attempts.map((attempt) => attempt.puzzleId), ...alsoSeen];
  return (await request("POST", "/puzzles/rush", JSON.stringify({ seen }))).json();
}

/** Returns a puzzle, or null if there is none with that id */
export async function getPuzzleById(puzzleId) {
  try {
    return await (await request("GET", `/puzzles/one?id=${encodeURIComponent(puzzleId)}`)).json();
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

const themesByPuzzle = {};
/** Returns the themes of puzzles as { puzzleId: [theme, ...] } */
export async function getPuzzleThemes(puzzleIds) {
  const missing = [...new Set(puzzleIds)].filter((id) => !(id in themesByPuzzle));
  if (missing.length) {
    const response = await request("POST", "/puzzles/themes", JSON.stringify({ ids: missing }));
    const found = await response.json();
    // Puzzles that are not in the database have no themes; don't ask for them again
    for (const id of missing) themesByPuzzle[id] = found[id] ?? [];
  }
  return copy(themesByPuzzle);
}

// ---- Personal statistics ----

export const getAttempts = () => copy(attempts);
export const getRating = () => rating;

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** Stores an attempt and the rating that follows from it */
export function addAttempt(attempt, newRating) {
  attempts.push(attempt);
  rating = newRating;
  enqueue({
    method: "POST",
    path: "/attempts",
    body: JSON.stringify({ attempts: [{ ...attempt, id: newId() }], rating }),
  });
}

export const getRushRuns = () => copy(rushRuns);

/** Stores a finished Puzzle Rush run and its attempts. The rating stays as it is. */
export function saveRush(run, runAttempts) {
  rushRuns.push(run);
  attempts.push(...runAttempts);
  enqueue({
    method: "POST",
    path: "/rush",
    body: JSON.stringify({
      run: { ...run, id: newId() },
      attempts: runAttempts.map((attempt) => ({ ...attempt, id: newId() })),
    }),
  });
}
