// The statistics page. Everything is worked out from the stored attempts and
// sets, except themes, which the server looks up by puzzle id.

import { RUSH_MODES } from "./rush.js";
import { getAttempts, getPuzzleThemes, getRating, getRushRuns, getSets } from "./store.js";

const START_RATING = 1400;
const DAY_MS = 86_400_000;
const CYCLE_DAYS = [28, 14, 7, 3, 1];
const CALENDAR_WEEKS = 26;
const ACCURACY_WINDOW = 100; // attempts behind each point of the accuracy chart
const MIN_THEME_TRIES = 10; // fewer say little about how weak a theme is
const LIST_LENGTH = 10;
const TABLE_LENGTH = 8;
const CHART_HEIGHT = 270;

const RESULTS = { c: "✓ Correct", w: "✕ Wrong", s: "− Skipped" };
const OPTIONS = {
  range: { label: "Time range", values: { 30: "30 days", 90: "90 days", all: "All time" } },
  measure: { label: "Chart measure", values: { rating: "Rating", accuracy: "Accuracy" } },
  order: { label: "Theme order", values: { weak: "Weakest", most: "Most seen" } },
  filter: { label: "Filter attempts", values: { all: "All", w: "Wrong", s: "Skipped" } },
};

// Kept while the app is open, so the page comes back as it was left
const state = { range: "90", measure: "rating", order: "weak", filter: "all" };

let screen;
let themeLabels; // Map of theme id to label, in order of preference
let onBack;
let themes = {}; // puzzle id -> theme ids
let themeStatus = "loading"; // or "ready" or "failed"
let chart;

// ---- Helpers ----

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
const number = (value) => value.toLocaleString("en-GB");
const plural = (count, word) => `${number(count)} ${word}${count === 1 ? "" : "s"}`;
const percent = (part, whole) => (whole ? Math.round((100 * part) / whole) : 0);
const countStatus = (list, status) => list.filter((a) => a.status === status).length;
const accuracyOf = (list) => percent(countStatus(list, "c"), list.length);

const formatDate = (time) => {
  const date = new Date(time);
  const options = { day: "numeric", month: "short" };
  if (date.getFullYear() !== new Date().getFullYear()) options.year = "numeric";
  return date.toLocaleDateString("en-GB", options);
};
const formatTime = (time) =>
  new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** Local midnight of a day, moved by a number of days. Safe across clock changes. */
const dayStart = (time, offset = 0) => {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset).getTime();
};
const daysBetween = (from, to) => Math.round((dayStart(to) - dayStart(from)) / DAY_MS);

// Old sets may lack these arrays or hold them as JSON text
const toArray = (value) => {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(value) ? value : [];
};

// ---- Numbers ----

/** Adds the rating after each attempt, and its day */
function readAttempts() {
  let running = START_RATING;
  return getAttempts().map((attempt) => {
    const change = attempt.ratingChange || 0;
    running = (attempt.currentRating ?? running) + change;
    return {
      ...attempt,
      change,
      after: running,
      day: attempt.timestamp ? dayStart(attempt.timestamp) : null,
    };
  });
}

/** One point per day with attempts: the rating and recent accuracy when it ended */
function dailyPoints(attempts, from) {
  const points = [];
  attempts.forEach(({ day, after }, i) => {
    if (day === null || day < from || attempts[i + 1]?.day === day) return;
    const recent = attempts.slice(Math.max(0, i + 1 - ACCURACY_WINDOW), i + 1);
    points.push({ day, rating: after, accuracy: accuracyOf(recent) });
  });
  return points;
}

function getRecords(attempts, perDay) {
  let peak = attempts[0];
  let hardest = null;
  let run = 0;
  let bestRun = { length: 0, end: null };
  for (const attempt of attempts) {
    if (attempt.after > peak.after) peak = attempt;
    if (attempt.status !== "c") {
      run = 0;
      continue;
    }
    run++;
    if (run > bestRun.length) bestRun = { length: run, end: attempt.timestamp };
    if (attempt.rating && (!hardest || attempt.rating > hardest.rating)) hardest = attempt;
  }

  let streak = 0;
  let previous = null;
  let bestStreak = { length: 0, end: null };
  let busiest = null;
  for (const [day, count] of perDay) {
    streak = previous !== null && dayStart(previous, 1) === day ? streak + 1 : 1;
    previous = day;
    if (streak > bestStreak.length) bestStreak = { length: streak, end: day };
    if (!busiest || count > busiest.count) busiest = { day, count };
  }
  // A streak is still alive until a whole day has passed without puzzles
  const alive = previous !== null && previous >= dayStart(Date.now(), -1);
  return { peak, hardest, bestRun, bestStreak, busiest, currentStreak: alive ? streak : 0 };
}

const getThemes = (puzzleId) =>
  (themes[puzzleId] ?? []).filter((theme) => themeLabels.has(theme));

/** The most telling theme of a puzzle */
function mainTheme(puzzleId) {
  const own = getThemes(puzzleId);
  for (const [id, label] of themeLabels) if (own.includes(id)) return label;
  return themeStatus === "loading" ? "…" : "Other";
}

function themeRows(attempts) {
  const byTheme = new Map();
  for (const { puzzleId, status } of attempts) {
    for (const theme of getThemes(puzzleId)) {
      const row = byTheme.get(theme) ?? { label: themeLabels.get(theme), tries: 0, correct: 0 };
      row.tries++;
      if (status === "c") row.correct++;
      byTheme.set(theme, row);
    }
  }
  const all = [...byTheme.values()].map((row) => ({
    ...row,
    accuracy: percent(row.correct, row.tries),
  }));
  const enough = all.filter((row) => row.tries >= MIN_THEME_TRIES);
  const byAccuracy = (a, b) => a.accuracy - b.accuracy || b.tries - a.tries;
  return {
    weakest: enough.sort(byAccuracy),
    mostSeen: all.sort((a, b) => b.tries - a.tries),
  };
}

// ---- Templates ----

const buttons = (key) => `
  <div class="stats-segment" role="group" aria-label="${OPTIONS[key].label}">
    ${Object.entries(OPTIONS[key].values)
      .map(
        ([value, label]) =>
          `<button type="button" data-key="${key}" data-value="${value}" aria-pressed="${state[key] === value}">${label}</button>`
      )
      .join("")}
  </div>`;

const figure = (label, value, note = "") => `
  <div class="stats-figure">
    <div class="stats-label">${label}</div>
    <div class="stats-number">${value}</div>
    <div class="stats-note">${note}</div>
  </div>`;

function ratingCard(rating, attempts, points) {
  const start = attempts[0].after - attempts[0].change;
  const change = rating - start;
  const period = state.range === "all" ? "since you started" : `in ${state.range} days`;
  const trend = change ? `${change > 0 ? "Up" : "Down"} ${Math.abs(change)}` : "No change";
  return `
    <section class="stats-card stats-rating">
      <div class="stats-rating-now">
        <div>
          <h2>Puzzle rating</h2>
          <div class="stats-hero">${number(rating)}</div>
          <div class="stats-trend">${trend} ${period}</div>
        </div>
        ${buttons("measure")}
      </div>
      <div class="stats-chart">${points.length ? chartTemplate(points) : ""}</div>
    </section>`;
}

/** Draws the chart, and remembers its points for the hover */
function chartTemplate(points) {
  const isRating = state.measure === "rating";
  const values = points.map((point) => point[state.measure]);
  const spread = Math.max(...values) - Math.min(...values);
  const step = !isRating ? (spread > 50 ? 20 : 10) : [10, 20, 50, 100, 200, 500].find((s) => spread / s <= 4) ?? 1000;
  let low = Math.floor(Math.min(...values) / step) * step;
  let high = Math.ceil(Math.max(...values) / step) * step;
  if (low === high) {
    if (isRating || low >= step) low -= step;
    if (isRating || high < 100) high += step;
  }

  const first = points[0].day;
  const span = points.at(-1).day - first;
  const placed = points.map((point, i) => ({
    x: span ? (point.day - first) / span : 1,
    y: 1 - (values[i] - low) / (high - low),
    text: `${formatDate(point.day)}, ${
      isRating
        ? `rating ${number(point.rating)}`
        : `${point.accuracy}% correct over the last ${ACCURACY_WINDOW} attempts`
    }`,
  }));
  chart = placed;

  const line = placed
    .map(({ x, y }, i) => `${i ? "L" : "M"}${(x * 1000).toFixed(1)} ${(y * CHART_HEIGHT).toFixed(1)}`)
    .join("");
  const ticks = [];
  for (let value = low; value <= high; value += step) {
    const top = 100 * (1 - (value - low) / (high - low));
    ticks.push(`
      <div class="stats-gridline" style="top: ${top}%"></div>
      <div class="stats-tick" style="top: ${top}%">${isRating ? number(value) : `${value}%`}</div>`);
  }
  const dates = span
    ? [...new Set([0, 1, 2, 3].map((i) => formatDate(first + (span * i) / 3)))]
    : ["", formatDate(first)];
  const last = placed.at(-1);

  return `
    <div class="stats-readout" id="statsReadout">${last.text}</div>
    <div class="stats-plot" id="statsPlot">
      ${ticks.join("")}
      <svg role="img" aria-label="${isRating ? "Rating" : "Accuracy"} over time. ${last.text}" viewBox="0 0 1000 ${CHART_HEIGHT}" preserveAspectRatio="none">
        ${span ? `<path class="stats-area" d="${line}L1000 ${CHART_HEIGHT}L0 ${CHART_HEIGHT}Z"/><path class="stats-line" d="${line}"/>` : ""}
      </svg>
      <div class="stats-crosshair" id="statsCrosshair" hidden></div>
      <div class="stats-dot" id="statsDot" style="left: ${last.x * 100}%; top: ${last.y * 100}%"></div>
    </div>
    <div class="stats-dates">${dates.map((date) => `<span>${date}</span>`).join("")}</div>`;
}

function totalsCard(attempts, activeDays) {
  const [correct, skipped, wrong] = ["c", "s", "w"].map((status) => countStatus(attempts, status));
  const unique = new Set(attempts.map((a) => a.puzzleId)).size;
  const parts = [
    ["correct", "Correct", correct],
    ["skipped", "Skipped or hinted", skipped],
    ["wrong", "Wrong", wrong],
  ];
  const perDay = activeDays ? `${number(Math.round(attempts.length / activeDays))} per active day` : "";
  return `
    <section class="stats-card" aria-label="Totals">
      <div class="stats-figures">
        ${figure("Accuracy", `${accuracyOf(attempts)}%`, "Correct on first try")}
        ${figure("Attempts", number(attempts.length), perDay)}
        ${figure("Unique puzzles", number(unique), plural(attempts.length - unique, "repeat"))}
        ${parts.map(([, label, count]) => figure(label, number(count))).join("")}
      </div>
      <div class="stats-split" aria-hidden="true">
        ${parts.map(([name, , count]) => (count ? `<div class="${name}" style="flex-grow: ${count}"></div>` : "")).join("")}
      </div>
      <div class="stats-legend">
        ${parts.map(([name, label]) => `<span><i class="${name}"></i>${label}</span>`).join("")}
      </div>
    </section>`;
}

// 1-33, 34-66, 67-99 and 100+ puzzles
const activityLevel = (count) => (count ? Math.min(4, Math.floor((count * 3) / 100) + 1) : 0);

function activityCard(perDay, activeDays, rangeDays, currentStreak) {
  // Weeks run Monday to Sunday; the last column is the current week
  const now = Date.now();
  const today = (CALENDAR_WEEKS - 1) * 7 + ((new Date(now).getDay() + 6) % 7);
  const squares = [];
  const months = [];
  for (let i = 0; i < CALENDAR_WEEKS * 7; i++) {
    const day = dayStart(now, i - today);
    const date = new Date(day);
    // The last columns have no room for a label
    if (date.getDate() === 1 && i < (CALENDAR_WEEKS - 2) * 7) {
      const label = date.toLocaleDateString("en-GB", { month: "short" });
      months.push(`<span style="grid-column: ${Math.floor(i / 7) + 1}">${label}</span>`);
    }
    if (i > today) {
      squares.push("<div></div>");
      continue;
    }
    const count = perDay.get(day) ?? 0;
    const text = `${formatDate(day)}: ${count ? plural(count, "puzzle") : "no puzzles"}`;
    squares.push(`<div class="level-${activityLevel(count)}" data-day="${text}"></div>`);
  }
  return `
    <section class="stats-card stats-wide">
      <h2>Activity</h2>
      <p>Active on ${number(activeDays)} of ${plural(rangeDays, "day")}. Current streak: ${plural(currentStreak, "day")}.</p>
      <div class="stats-calendar-scroll">
        <div class="stats-calendar-box">
          <div class="stats-months">${months.join("")}</div>
          <div class="stats-calendar" id="statsCalendar" role="img" aria-label="Puzzles attempted per day over the last ${CALENDAR_WEEKS} weeks">${squares.join("")}</div>
        </div>
      </div>
      <div class="stats-calendar-foot">
        <span id="statsDay">Point at a square to see that day</span>
        <span class="stats-ramp">0 ${[0, 1, 2, 3, 4].map((level) => `<i class="level-${level}"></i>`).join("")} 100+ a day</span>
      </div>
    </section>`;
}

function recordsCard({ peak, hardest, bestRun, bestStreak, busiest }) {
  const date = (time, prefix = "") => (time ? prefix + formatDate(time) : "");
  const streakAlive = bestStreak.end !== null && bestStreak.end >= dayStart(Date.now(), -1);
  const rows = [
    ["Peak rating", number(peak.after), date(peak.timestamp)],
    ["Hardest solved", hardest ? number(hardest.rating) : "–", hardest ? date(hardest.timestamp) : ""],
    ["Correct in a row", number(bestRun.length), date(bestRun.end, "Ended ")],
    ["Longest daily streak", plural(bestStreak.length, "day"), streakAlive ? "Still going" : date(bestStreak.end, "Ended ")],
    ["Most in one day", busiest ? number(busiest.count) : "–", busiest ? date(busiest.day) : ""],
  ];
  return `
    <section class="stats-card stats-narrow">
      <h2>Records</h2>
      <p>All time, whatever range is selected.</p>
      <div class="stats-records">
        ${rows
          .map(
            ([label, value, note]) => `
          <div>
            <div><strong>${label}</strong><div class="stats-note">${note}</div></div>
            <span>${value}</span>
          </div>`
          )
          .join("")}
      </div>
    </section>`;
}

/** Six bands around the current rating */
function bandsCard(attempts, rating) {
  const middle = Math.floor(rating / 200) * 200;
  const bands = [-600, -400, -200, 0, 200, 400].map((offset, i) => {
    const from = middle + offset;
    const list = attempts.filter(
      (a) => a.rating !== null && (i === 0 || a.rating >= from) && (i === 5 || a.rating < from + 200)
    );
    const label = i === 0 ? `Below ${from + 200}` : i === 5 ? `${from} and up` : `${from}–<wbr>${from + 199}`;
    return { label, tries: list.length, accuracy: accuracyOf(list) };
  });
  return `
    <section class="stats-card stats-half stats-bands-card">
      <h2>Accuracy by puzzle rating</h2>
      <p>Your rating is ${number(rating)}. Accuracy should drop as puzzles get harder than that.</p>
      <div class="stats-bands">
        ${bands
          .map(
            ({ label, tries, accuracy }) => `
          <div>
            <div class="stats-column">
              <strong>${tries ? `${accuracy}%` : "–"}</strong>
              <i style="height: ${accuracy * 0.85}%"></i>
            </div>
            <div class="stats-band-label">${label}</div>
            <div class="stats-note">${number(tries)}</div>
          </div>`
          )
          .join("")}
      </div>
      <div class="stats-note">Lower number: attempts in that band</div>
    </section>`;
}

function themesCard(attempts) {
  let note = "";
  let body;
  if (themeStatus === "loading") {
    body = '<p class="stats-empty">Looking up themes…</p>';
  } else if (themeStatus === "failed") {
    body = `<div class="stats-empty"><p>Couldn't load the themes.</p>
      <button type="button" class="stats-retry" id="statsRetry">Try again</button></div>`;
  } else {
    const { weakest, mostSeen } = themeRows(attempts);
    const rows = (state.order === "weak" ? weakest : mostSeen).slice(0, LIST_LENGTH);
    if (weakest.length) note = `${weakest[0].label} is the weakest, at ${weakest[0].accuracy}%.`;
    body = rows.length
      ? `<div class="stats-themes">
          ${rows
            .map(
              ({ label, tries, accuracy }) => `
            <div>
              <span>${label}</span>
              <span class="stats-bar"><i style="width: ${accuracy}%"></i></span>
              <strong>${accuracy}%</strong>
              <span class="stats-note">${number(tries)} ${tries === 1 ? "try" : "tries"}</span>
            </div>`
            )
            .join("")}
        </div>`
      : `<p class="stats-empty">A theme appears here after ${MIN_THEME_TRIES} attempts.</p>`;
  }
  return `
    <section class="stats-card stats-half">
      <div class="stats-card-head">
        <div><h2>Themes</h2><p>${note}</p></div>
        ${buttons("order")}
      </div>
      ${body}
    </section>`;
}

function rushCard() {
  const runs = getRushRuns();
  if (!runs.length) return "";
  const figures = Object.entries(RUSH_MODES).map(([mode, { label }]) => {
    const scores = runs.filter((run) => run.mode === mode).map((run) => run.score);
    if (!scores.length) return figure(label, "–", "No runs yet");
    const average = Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length);
    return figure(label, number(Math.max(...scores)), `${plural(scores.length, "run")}, average ${average}`);
  });
  return `
    <section class="stats-card stats-rush">
      <h2>Puzzle Rush</h2>
      <p>Best scores of all time. Rush puzzles count everywhere on this page, but don't change your rating.</p>
      <div class="stats-figures">${figures.join("")}</div>
    </section>`;
}

/** What to show for each cycle of a Woodpecker set: finished, in progress, or still to come */
function getCycles(set) {
  const size = set.NumberPuzzle || 0;
  const accuracies = toArray(set.accuracyArray);
  const times = toArray(set.solveTimeArray);
  const durations = toArray(set.cycleTimeArray);
  // Durations were added later, so the earliest cycles of an old set can lack one
  const missing = accuracies.length - durations.length;

  const cycles = accuracies.map((accuracy, i) => {
    const value = Math.round(Number(accuracy) * 100) || 0;
    const duration = durations[i - missing];
    const known = duration && duration !== "ERROR";
    return {
      label: `Cycle ${i + 1}`,
      value: `${value}%`,
      width: value,
      pace: times[i] && size ? `${Math.round(times[i] / size)}s per puzzle` : "Time unknown",
      time: known ? `Took ${duration}${CYCLE_DAYS[i] ? ` of ${plural(CYCLE_DAYS[i], "day")}` : ""}` : "",
    };
  });

  if (set.isPaused || set.cycle_start_date) {
    const i = cycles.length;
    const solved = toArray(set.pausedSolveTracker);
    const correct = solved.filter((item) => item.status === "correct").length;
    const day = set.cycle_start_date ? daysBetween(set.cycle_start_date, Date.now()) + 1 : null;
    const overdue =
      day !== null && CYCLE_DAYS[i] && Date.now() - new Date(set.cycle_start_date) > CYCLE_DAYS[i] * DAY_MS;
    cycles.push({
      state: "live",
      label: `Cycle ${i + 1}, in progress`,
      value: solved.length ? `${percent(correct, solved.length)}%` : "–",
      width: percent(solved.length, size),
      pace: `${number(solved.length)} of ${number(size)} puzzles done`,
      time:
        day === null ? "" : overdue ? `Overdue, ${plural(CYCLE_DAYS[i], "day")} allowed`
        : CYCLE_DAYS[i] ? `${plural(CYCLE_DAYS[i], "day")} allowed, started ${formatDate(set.cycle_start_date)}`
        : `Started ${formatDate(set.cycle_start_date)}`,
    });
  }
  for (let i = cycles.length; i < CYCLE_DAYS.length; i++) {
    cycles.push({
      state: "waiting",
      label: `Cycle ${i + 1}`,
      value: "–",
      width: 0,
      pace: "Not started",
      time: `${plural(CYCLE_DAYS[i], "day")} allowed`,
    });
  }
  return { cycles, finished: accuracies.length };
}

function cyclesCard() {
  const sets = getSets().filter((set) => set.pecker);
  if (!sets.length) return "";
  return `
    <section class="stats-card">
      <h2 class="stats-pecker">Woodpecker cycles</h2>
      <p>Accuracy should climb while seconds per puzzle fall. Shown for every cycle, whatever range is selected.</p>
      ${sets
        .map((set) => {
          const { cycles, finished } = getCycles(set);
          const progress =
            finished >= CYCLE_DAYS.length ? `mastery, ${finished} cycles finished` : `${finished} of ${CYCLE_DAYS.length} cycles finished`;
          return `
            <div class="stats-set">
              <div class="stats-set-head">
                <h3>${escapeHtml(set.SetId)}</h3>
                <span>${plural(set.NumberPuzzle || 0, "puzzle")}, ${progress}</span>
              </div>
              <div class="stats-cycles">
                ${cycles
                  .map(
                    (cycle) => `
                  <div class="${cycle.state ?? ""}">
                    <div class="stats-note">${cycle.label}</div>
                    <div class="stats-cycle-value">${cycle.value}</div>
                    <div class="stats-cycle-bar"><i style="width: ${cycle.width}%"></i></div>
                    <div>${cycle.pace}</div>
                    <div class="stats-note">${escapeHtml(cycle.time)}</div>
                  </div>`
                  )
                  .join("")}
              </div>
            </div>`;
        })
        .join("")}
    </section>`;
}

/** A table whose rows open their puzzle. Each row is [puzzle id, ...cells]. */
const puzzleTable = (headings, rows) => `
  <table class="stats-table">
    <thead><tr>${headings.map((heading) => `<th scope="col">${heading}</th>`).join("")}</tr></thead>
    <tbody>
      ${rows
        .map(
          ([puzzleId, first, ...cells]) => `
        <tr>
          <td><a href="/puzzle.html?puzzleId=${encodeURIComponent(puzzleId)}" target="_blank" rel="noopener">${first}</a></td>
          ${cells.map((cell) => `<td>${cell}</td>`).join("")}
        </tr>`
        )
        .join("")}
    </tbody>
  </table>`;

function missedCard(attempts) {
  const byPuzzle = new Map();
  for (const { puzzleId, rating, status, timestamp } of attempts) {
    const row = byPuzzle.get(puzzleId) ?? { puzzleId, tries: 0, misses: 0 };
    row.tries++;
    if (status === "w") row.misses++;
    row.rating = rating;
    row.last = timestamp;
    byPuzzle.set(puzzleId, row);
  }
  const rows = [...byPuzzle.values()]
    .filter((row) => row.misses > 1)
    .sort((a, b) => b.misses - a.misses || b.last - a.last)
    .slice(0, TABLE_LENGTH)
    .map((row) => [
      row.puzzleId,
      mainTheme(row.puzzleId),
      number(row.rating ?? 0),
      `${row.misses} of ${row.tries}`,
      row.last ? formatDate(row.last) : "–",
    ]);
  return `
    <section class="stats-card stats-half">
      <div class="stats-card-head stats-table-head">
        <div><h2>Puzzles that keep beating you</h2><p>Missed at least twice, most misses first.</p></div>
      </div>
      ${
        rows.length
          ? puzzleTable(["Theme", "Rating", "Missed", "Last try"], rows)
          : '<p class="stats-empty">None. You haven\'t missed any puzzle twice in this period.</p>'
      }
    </section>`;
}

function recentCard(attempts) {
  const rows = attempts
    .filter((a) => state.filter === "all" || a.status === state.filter)
    .slice(-TABLE_LENGTH)
    .reverse()
    .map((a) => [
      a.puzzleId,
      a.timestamp ? `${formatDate(a.timestamp)}, ${formatTime(a.timestamp)}` : "Unknown",
      number(a.rating ?? 0),
      RESULTS[a.status],
      a.change > 0 ? `+${a.change}` : String(a.change).replace("-", "−"),
    ]);
  return `
    <section class="stats-card stats-half">
      <div class="stats-card-head stats-table-head">
        <h2>Recent attempts</h2>
        ${buttons("filter")}
      </div>
      ${
        rows.length
          ? puzzleTable(["When", "Rating", "Result", "Change"], rows)
          : '<p class="stats-empty">No attempts like this in this period.</p>'
      }
    </section>`;
}

function pageTemplate() {
  const attempts = readAttempts();
  if (!attempts.length) {
    return `
      <section class="stats-card"><h2>No attempts yet</h2>
        <p>Solve some puzzles and your rating, accuracy and themes will show up here.</p></section>
      ${cyclesCard()}`;
  }

  const rating = getRating();
  const perDay = new Map();
  for (const { day } of attempts) if (day !== null) perDay.set(day, (perDay.get(day) ?? 0) + 1);
  const now = Date.now();
  const [firstDay = dayStart(now)] = perDay.keys();
  const from = state.range === "all" ? firstDay : dayStart(now, 1 - Number(state.range));
  const inRange = state.range === "all" ? attempts : attempts.filter((a) => a.day !== null && a.day >= from);
  const activeDays = [...perDay.keys()].filter((day) => day >= from).length;
  const records = getRecords(attempts, perDay);
  const history = `
    <div class="stats-row">
      ${activityCard(perDay, activeDays, daysBetween(from, now) + 1, records.currentStreak)}
      ${recordsCard(records)}
    </div>`;

  if (!inRange.length) {
    return `
      <section class="stats-card"><h2>No puzzles in the last ${state.range} days</h2>
        <p>Your rating is ${number(rating)}. Pick a longer range to see earlier attempts.</p></section>
      ${history}
      ${rushCard()}
      ${cyclesCard()}`;
  }
  return `
    ${ratingCard(rating, inRange, dailyPoints(attempts, from))}
    ${totalsCard(inRange, activeDays)}
    ${history}
    <div class="stats-row">${bandsCard(inRange, rating)}${themesCard(inRange)}</div>
    ${rushCard()}
    ${cyclesCard()}
    <div class="stats-row">${missedCard(inRange)}${recentCard(inRange)}</div>`;
}

// ---- Behaviour ----

function render() {
  const focused = screen.contains(document.activeElement) ? document.activeElement.dataset : {};
  const { scrollTop } = screen;
  chart = null;
  screen.innerHTML = `
    <div class="stats-page">
      <header class="stats-header">
        <button type="button" class="round-btn" id="statsBack" aria-label="Back to dashboard">
          <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
        </button>
        <h1>Statistics</h1>
        ${buttons("range")}
      </header>
      ${pageTemplate()}
    </div>`;
  screen.scrollTop = scrollTop;
  if (focused.key) {
    screen
      .querySelector(`[data-key="${focused.key}"][data-value="${focused.value}"]`)
      ?.focus({ preventScroll: true });
  }
  addChartHover();
  addCalendarHover();
}

function addChartHover() {
  const plot = document.getElementById("statsPlot");
  if (!plot) return;
  const points = chart;
  const crosshair = document.getElementById("statsCrosshair");
  const dot = document.getElementById("statsDot");
  const readout = document.getElementById("statsReadout");
  const show = (point, hovering) => {
    crosshair.hidden = !hovering;
    crosshair.style.left = dot.style.left = `${point.x * 100}%`;
    dot.style.top = `${point.y * 100}%`;
    readout.textContent = point.text;
  };
  plot.addEventListener("pointermove", (event) => {
    const box = plot.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width;
    show(points.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a)), true);
  });
  plot.addEventListener("pointerleave", () => show(points.at(-1), false));
}

function addCalendarHover() {
  const calendar = document.getElementById("statsCalendar");
  if (!calendar) return;
  const text = document.getElementById("statsDay");
  const hint = text.textContent;
  calendar.addEventListener("pointerover", (event) => {
    text.textContent = event.target.dataset.day ?? hint;
  });
  calendar.addEventListener("pointerleave", () => (text.textContent = hint));
}

function handleClick(event) {
  const button = event.target.closest("button");
  if (button?.id === "statsBack") return onBack();
  if (button?.id === "statsRetry") {
    themeStatus = "loading";
    render();
    return loadThemes();
  }
  if (button?.dataset.key) {
    state[button.dataset.key] = button.dataset.value;
    return render();
  }
  // The link in a row covers all of it
  if (!event.target.closest("a")) event.target.closest("tr")?.querySelector("a")?.click();
}

async function loadThemes() {
  try {
    themes = await getPuzzleThemes(getAttempts().map((a) => a.puzzleId));
    themeStatus = "ready";
  } catch (error) {
    console.error(error);
    themeStatus = "failed";
  }
  if (screen.classList.contains("active")) render();
}

/** Fills the statistics screen. Labels are a Map of the themes worth showing. */
export function renderStatistics(options) {
  if (!screen) options.screen.addEventListener("click", handleClick);
  ({ screen, themeLabels, onBack } = options);
  if (themeStatus === "failed") themeStatus = "loading";
  render();
  loadThemes();
}
