// Puzzle Rush: the mode picker, the clock, strikes and results. The board and
// the moves stay in main.js, which reports each finished puzzle to answerRush().

import { getRating, getRushRuns, pickRushPuzzles, saveRush } from "./store.js";

export const RUSH_MODES = {
  "3min": { label: "3 min", icon: "timer_3_alt_1", seconds: 180 },
  "5min": { label: "5 min", icon: "timer_5", seconds: 300 },
  survival: { label: "Survival", icon: "all_inclusive", seconds: null },
};
const MAX_STRIKES = 3;
const COUNTDOWN = [3, 2, 1];
const LAST_MOVE_MS = 700; // how long the losing move stays visible

let options; // { screen, modalRoot, clock, strikes, countdown, onReady, onStart, onExit }
let run = null; // the run on screen, finished or not
let ticking = null;
let nextPuzzles = null;
const shown = []; // ids of the puzzles shown since the page loaded, even in runs that were not saved

const formatClock = (seconds) =>
  `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

const bestScore = (mode) =>
  Math.max(0, ...getRushRuns().filter((r) => r.mode === mode).map((r) => r.score));

/** Fetches the puzzles of the next run ahead of time, so that it starts at once */
function preparePuzzles() {
  nextPuzzles ??= pickRushPuzzles(shown);
  const pending = nextPuzzles;
  pending.catch(() => {
    if (nextPuzzles === pending) nextPuzzles = null; // try again next time
  });
  return pending;
}

const modeButtons = () =>
  Object.entries(RUSH_MODES)
    .map(
      ([mode, { label, icon }]) => `
      <button type="button" class="rush-mode" data-mode="${mode}">
        <span class="material-symbols-outlined" aria-hidden="true">${icon}</span>
        <strong>${label}</strong>
        <span class="rush-note">Best ${bestScore(mode)}</span>
      </button>`
    )
    .join("");

export function initRush(settings) {
  options = settings;
}

export function openRushPicker() {
  const { modalRoot } = options;
  modalRoot.innerHTML = `
    <div class="modal-overlay">
      <div class="create-set-card" role="dialog" aria-modal="true" aria-labelledby="rushTitle">
        <div class="modal-header">
          <h2 id="rushTitle">PUZZLE RUSH</h2>
          <button type="button" id="closeRush" class="small-flat-btn" aria-label="Close">
            <span class="material-symbols-outlined small-size">close</span>
          </button>
        </div>
        <p class="rush-note">Solve as many puzzles as you can while they get harder. Three mistakes end the run.</p>
        <div class="rush-modes">${modeButtons()}</div>
      </div>
    </div>`;
  document.getElementById("closeRush").addEventListener("click", () => (modalRoot.innerHTML = ""));
  modalRoot.querySelectorAll(".rush-mode").forEach((button) => {
    button.addEventListener("click", () => startRush(button.dataset.mode, button));
  });
  preparePuzzles();
}

/** Starts a run. The button that asked for it cancels the start by leaving the page. */
async function startRush(mode, button) {
  const buttons = button.parentElement.querySelectorAll("button");
  buttons.forEach((b) => (b.disabled = true));
  let puzzles;
  try {
    puzzles = await preparePuzzles();
  } catch (error) {
    console.error(error);
    if (!button.isConnected) return;
    buttons.forEach((b) => (b.disabled = false));
    alert("Couldn't load puzzles. Try again.");
    return;
  }
  if (!button.isConnected) return;
  nextPuzzles = null;
  options.modalRoot.innerHTML = "";
  options.screen.innerHTML = "";

  const { seconds } = RUSH_MODES[mode];
  const started = { mode, puzzles, answers: [], startedAt: null, endsAt: null, over: false };
  run = started;
  clearInterval(ticking);
  showStrikes();
  options.clock.textContent = formatClock(seconds ?? 0);
  options.clock.classList.remove("rush-hurry");
  options.onReady();
  await countDown(started);
  if (run !== started) return; // left during the countdown

  started.startedAt = Date.now();
  started.endsAt = seconds && started.startedAt + seconds * 1000;
  ticking = setInterval(tick, 100);
  options.onStart(puzzles);
}

/** Shows 3, 2, 1 over the board. Stops early if the run is left. */
async function countDown(started) {
  const { countdown } = options;
  countdown.hidden = false;
  for (const count of COUNTDOWN) {
    countdown.innerHTML = `<span>${count}</span>`;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (run !== started) return;
  }
  countdown.hidden = true;
}

/** Updates the clock, and ends the run when time is up */
function tick() {
  const now = Date.now();
  const { startedAt, endsAt } = run;
  const seconds = endsAt
    ? Math.max(0, Math.ceil((endsAt - now) / 1000))
    : Math.floor((now - startedAt) / 1000);
  options.clock.textContent = formatClock(seconds);
  options.clock.classList.toggle("rush-hurry", Boolean(endsAt) && seconds <= 10);
  if (endsAt && now >= endsAt) finishRush();
}

function showStrikes() {
  const count = run.answers.filter((a) => !a.correct).length;
  options.strikes.setAttribute("aria-label", `${count} of ${MAX_STRIKES} strikes`);
  options.strikes.innerHTML = Array.from(
    { length: MAX_STRIKES },
    (_, i) => `<span class="${i < count ? "used" : ""}">✕</span>`
  ).join("");
}

/** The run being played, or null. Compare it later to see if that run is still going. */
export const activeRush = () => (run && !run.over ? run : null);

export const rushScore = () => run.answers.filter((a) => a.correct).length;

/** Records a finished puzzle. Returns false if it came too late to count. */
export function answerRush(puzzle, correct) {
  tick(); // the time may have run out since the last tick
  if (run.over) return false;
  run.answers.push({ puzzle, correct, timestamp: Date.now() });
  showStrikes();
  if (run.answers.filter((a) => !a.correct).length >= MAX_STRIKES) finishRush(LAST_MOVE_MS);
  return true;
}

/** Remembers which puzzles the run showed, including one left unanswered */
function rememberShown({ puzzles, answers, startedAt }) {
  if (startedAt) shown.push(...puzzles.slice(0, answers.length + 1).map((p) => p.PuzzleId));
}

/** Ends the run, saves it and shows the results */
export function finishRush(delay = 0) {
  if (!activeRush()) return;
  const finished = run;
  finished.over = true;
  rememberShown(finished);
  clearInterval(ticking);

  const { mode, answers, startedAt, endsAt } = finished;
  const timestamp = Date.now();
  let streak = 0;
  let bestStreak = 0;
  for (const { correct } of answers) {
    streak = correct ? streak + 1 : 0;
    bestStreak = Math.max(bestStreak, streak);
  }
  const solved = answers.filter((a) => a.correct);
  const result = {
    mode,
    score: solved.length,
    mistakes: answers.length - solved.length,
    streak: bestStreak,
    hardest: solved.length ? Math.max(...solved.map((a) => a.puzzle.Rating)) : null,
    seconds: Math.round((Math.min(timestamp, endsAt || timestamp) - startedAt) / 1000),
    timestamp,
  };
  const previousBest = bestScore(mode);
  if (answers.length) {
    // Rush puzzles count in the statistics but leave the rating alone
    const rating = getRating();
    saveRush(
      result,
      answers.map(({ puzzle, correct, timestamp }) => ({
        puzzleId: puzzle.PuzzleId,
        rating: puzzle.Rating,
        currentRating: rating,
        status: correct ? "c" : "w",
        ratingChange: 0,
        timestamp,
      }))
    );
  }
  preparePuzzles();
  setTimeout(() => {
    if (run === finished) showResults(result, previousBest, answers.filter((a) => !a.correct));
  }, delay);
}

/** Leaves the run. One that has not ended yet is not saved. */
export function leaveRush() {
  clearInterval(ticking);
  options.countdown.hidden = true;
  if (activeRush()) rememberShown(run);
  run = null;
}

function showResults(result, previousBest, missed) {
  const { screen, onExit } = options;
  const stat = (label, value) => `
    <div class="stat-item"><span class="label">${label}</span><span class="value">${value}</span></div>`;
  screen.innerHTML = `
    <div class="summary-app">
      <div class="summary-screen">
        <div class="summary-header">
          <h1>PUZZLE RUSH, ${RUSH_MODES[result.mode].label.toUpperCase()}</h1>
          <button type="button" id="exitRush" class="small-flat-btn" aria-label="Back to dashboard">
            <span class="material-symbols-outlined small-size">close</span>
          </button>
        </div>
        <div class="rush-score">${result.score}</div>
        <div class="rush-best">${result.score > previousBest ? "New best!" : `Best ${previousBest}`}</div>
        <div class="card-stats rush-results">
          ${stat("Time", formatClock(result.seconds))}
          ${stat("Hardest solved", result.hardest ?? "–")}
          ${stat("Longest streak", result.streak)}
        </div>
        ${
          missed.length
            ? `<div class="rush-missed">
                <span class="rush-note">Review your mistakes</span>
                ${missed
                  .map(
                    ({ puzzle }) =>
                      `<a href="/puzzle.html?puzzleId=${encodeURIComponent(puzzle.PuzzleId)}" target="_blank" rel="noopener">✕ ${puzzle.Rating}</a>`
                  )
                  .join("")}
              </div>`
            : ""
        }
        <div class="summary-action-buttons">
          <button type="button" id="rushAgain" class="round-btn" title="Play again" aria-label="Play again">
            <span class="material-symbols-outlined">refresh</span>
          </button>
        </div>
      </div>
    </div>`;
  document.getElementById("exitRush").addEventListener("click", () => {
    screen.innerHTML = "";
    onExit();
  });
  const again = document.getElementById("rushAgain");
  again.addEventListener("click", () => startRush(result.mode, again));
  screen.classList.add("active");
}
