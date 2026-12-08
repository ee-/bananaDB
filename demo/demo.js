import { BANANADB_VERSION, createDb } from "./bananadb.js";

const SAMPLE_WINDOW = 200;
const CONTENDER_CHANCE = 0.2;
const MAX_SCORE = 1_000_000;
const formatter = new Intl.NumberFormat();

const rowsSelect = document.querySelector("#rows");
const rateInput = document.querySelector("#rate");
const rateValue = document.querySelector("#rate-value");
const limitSelect = document.querySelector("#limit");
const toggleButton = document.querySelector("#toggle");
const statusLine = document.querySelector("#status");
const lastUpdate = document.querySelector("#last-update");
const rollingP50 = document.querySelector("#p50");
const samples = document.querySelector("#samples");
const updates = document.querySelector("#updates");
const version = document.querySelector("#version");
const settingsRows = document.querySelector("#settings-rows");
const settingsRate = document.querySelector("#settings-rate");
const settingsLimit = document.querySelector("#settings-limit");
const userAgent = document.querySelector("#user-agent");
const timerResolutionLabel = document.querySelector("#timer-resolution");
const boardBody = document.querySelector("#leaderboard tbody");
const boardCaption = document.querySelector("#leaderboard-caption");

const state = {
  players: null,
  unsubscribe: null,
  delivered: [],
  timings: [],
  updates: 0,
  rowCount: Number(rowsSelect.value),
  limit: Number(limitSelect.value),
  running: false,
  busy: true,
  frame: 0,
  accumulator: 0,
  lastFrame: 0,
  dirty: false,
  loadToken: 0,
};

version.textContent = `bananaDB ${BANANADB_VERSION}`;
userAgent.textContent = navigator.userAgent;
timerResolutionLabel.textContent = measureTimerResolution();
boardCaption.textContent = `Current top ${state.limit} by score`;

function formatCount(value) {
  return formatter.format(value);
}

function formatMs(value) {
  return `${value.toFixed(3)} ms`;
}

function measureTimerResolution() {
  let previous = performance.now();
  for (let index = 0; index < 1_000_000; index += 1) {
    const current = performance.now();
    const delta = current - previous;
    if (delta > 0) return formatMs(delta);
    previous = current;
  }
  return "unknown";
}

function setState(name, message, kind) {
  document.body.dataset.demoState = name;
  statusLine.textContent = message;
  if (kind === undefined) {
    statusLine.removeAttribute("data-kind");
  } else {
    statusLine.dataset.kind = kind;
  }
}

function setBusy(busy) {
  state.busy = busy;
  rowsSelect.disabled = busy;
  limitSelect.disabled = busy;
  rateInput.disabled = busy;
  toggleButton.disabled = busy;
}

function nextPaint() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  });
}

function stopFrames() {
  state.running = false;
  if (state.frame !== 0) {
    cancelAnimationFrame(state.frame);
    state.frame = 0;
  }
}

function renderMetrics() {
  updates.textContent = formatCount(state.updates);
  if (state.timings.length === 0) {
    lastUpdate.textContent = "not measured";
    rollingP50.textContent = "not measured";
    samples.textContent = "0 samples";
    return;
  }

  lastUpdate.textContent = formatMs(state.timings[state.timings.length - 1]);
  const sorted = state.timings.slice().sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? sorted[middle]
      : (sorted[middle - 1] + sorted[middle]) / 2;
  rollingP50.textContent = formatMs(median);
  samples.textContent = `${formatCount(state.timings.length)} ${
    state.timings.length === 1 ? "sample" : "samples"
  }`;
}

let renderedRows = 0;

function renderBoard() {
  const rows = state.delivered;
  if (rows.length !== renderedRows) {
    boardBody.replaceChildren();
    renderedRows = rows.length;

    if (rows.length === 0) {
      const emptyRow = document.createElement("tr");
      const cell = document.createElement("td");
      cell.className = "empty-row";
      cell.colSpan = 3;
      cell.textContent = "No rows match the current query.";
      emptyRow.append(cell);
      boardBody.append(emptyRow);
    } else {
      for (let index = 0; index < rows.length; index += 1) {
        const row = document.createElement("tr");
        row.dataset.rank = String(index + 1);
        const rank = document.createElement("td");
        rank.className = "rank";
        const player = document.createElement("td");
        const score = document.createElement("td");
        score.className = "num";
        row.append(rank, player, score);
        boardBody.append(row);
      }
    }
  }

  if (rows.length === 0) return;
  const rowElements = boardBody.rows;
  for (let index = 0; index < rows.length; index += 1) {
    const player = rows[index];
    const row = rowElements[index];
    row.dataset.rank = String(index + 1);
    row.children[0].textContent = String(index + 1);
    row.children[1].textContent = `Player ${player.id}`;
    row.children[2].textContent = formatCount(player.score);
  }
}

function subscribe() {
  state.unsubscribe?.();
  state.delivered = [];
  renderedRows = -1;
  const query = state.players.where({}).orderBy("score", "desc").limit(state.limit);
  state.unsubscribe = query.subscribe(
    (rows) => {
      state.delivered = rows;
      state.dirty = true;
    },
    (error) => {
      pause();
      toggleButton.disabled = true;
      setState(
        "error",
        `The top-K subscription failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
        "error",
      );
    },
  );
}

async function loadRows(count) {
  const token = (state.loadToken += 1);
  stopFrames();
  state.timings = [];
  state.updates = 0;
  state.delivered = [];
  state.rowCount = count;
  renderedRows = -1;
  toggleButton.textContent = "Start";
  setBusy(true);
  renderMetrics();
  renderBoard();
  setState("loading", `Building ${formatCount(count)} rows.`, "loading");
  await nextPaint();
  if (token !== state.loadToken) return;

  try {
    const db = createDb();
    const players = db.createCollection("players");
    db.batch((transaction) => {
      const target = transaction.collection("players");
      for (let id = 1; id <= count; id += 1) {
        target.insert({ id, score: Math.floor(Math.random() * MAX_SCORE) });
      }
    });
    state.players = players;
    settingsRows.textContent = formatCount(count);
    state.limit = Number(limitSelect.value);
    settingsLimit.textContent = String(state.limit);
    boardCaption.textContent = `Current top ${state.limit} by score`;
    subscribe();
    renderBoard();
    renderMetrics();
    setBusy(false);
    setState(
      "ready",
      `Ready with ${formatCount(count)} rows. Press Start to stream updates.`,
      "ready",
    );
  } catch (error) {
    setBusy(false);
    toggleButton.disabled = true;
    setState(
      "error",
      `Could not build the dataset: ${
        error instanceof Error ? error.message : String(error)
      }`,
      "error",
    );
  }
}

function runUpdate() {
  const id = 1 + Math.floor(Math.random() * state.rowCount);
  const last = state.delivered[state.delivered.length - 1];
  const kth = last === undefined ? 0 : last.score;
  const score =
    Math.random() < CONTENDER_CHANCE
      ? kth + 1 + Math.floor(Math.random() * 10)
      : Math.floor(Math.random() * MAX_SCORE);

  const started = performance.now();
  state.players.update(id, { score });
  const elapsed = performance.now() - started;

  state.updates += 1;
  state.timings.push(elapsed);
  if (state.timings.length > SAMPLE_WINDOW) state.timings.shift();
  state.dirty = true;
}

function tick(now) {
  if (!state.running) return;
  const rate = Number(rateInput.value);
  const elapsed = Math.min(now - state.lastFrame, 1000);
  state.lastFrame = now;
  state.accumulator += (elapsed * rate) / 1000;

  let due = Math.floor(state.accumulator);
  state.accumulator -= due;
  due = Math.min(due, 50);

  try {
    for (let index = 0; index < due; index += 1) runUpdate();
  } catch (error) {
    pause();
    toggleButton.disabled = true;
    setState(
      "error",
      `An update failed: ${error instanceof Error ? error.message : String(error)}`,
      "error",
    );
    return;
  }

  if (state.dirty) {
    state.dirty = false;
    renderMetrics();
    renderBoard();
  }
  state.frame = requestAnimationFrame(tick);
}

function start() {
  if (state.running || state.players === null) return;
  state.running = true;
  state.accumulator = 0;
  state.lastFrame = performance.now();
  toggleButton.textContent = "Pause";
  setState("running", `Running at ${rateInput.value} updates/s.`, "running");
  state.frame = requestAnimationFrame(tick);
}

function pause() {
  if (!state.running) return;
  stopFrames();
  toggleButton.textContent = "Start";
  renderMetrics();
  renderBoard();
  setState("paused", `Paused after ${formatCount(state.updates)} updates.`, "paused");
}

function syncRate() {
  const rate = Number(rateInput.value);
  rateValue.textContent = `${rate} updates/s`;
  settingsRate.textContent = `${rate} updates/s`;
  if (state.running) {
    setState("running", `Running at ${rate} updates/s.`, "running");
  }
}

toggleButton.addEventListener("click", () => {
  if (state.busy) return;
  if (state.running) pause();
  else start();
});

rateInput.addEventListener("input", syncRate);

rowsSelect.addEventListener("change", () => {
  if (state.busy) return;
  loadRows(Number(rowsSelect.value));
});

limitSelect.addEventListener("change", () => {
  if (state.busy) return;
  state.limit = Number(limitSelect.value);
  loadRows(state.rowCount);
});

syncRate();
setBusy(true);
loadRows(Number(rowsSelect.value));
