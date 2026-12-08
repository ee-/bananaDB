import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { measureSizes } from "./size.js";
import { machineSnapshot, type MachineSnapshot } from "./machine.js";
import type { SizeInfo } from "./core/types.js";

// Reproducible five-process gate for ticket #15.
// Each round is a fresh OS process. The unchanged spec gate trace updates one
// current top-50 row per iteration and validates delivered snapshots against
// full re-execution and an independent array model outside the timed interval.
// A separate random-target/arbitrary-amount write trace exercises index splices
// outside the top-row tail.

const root = fileURLToPath(new URL("..", import.meta.url));
const scratch = join(root, "bench/.tmp-top50");
const outDirectory = join(root, "bench/results");
const roundsRequested = Number(process.env.BANANADB_TOP50_ROUNDS ?? "5");
if (!Number.isInteger(roundsRequested) || roundsRequested < 1) {
  throw new Error("BANANADB_TOP50_ROUNDS must be a positive integer");
}

interface LoopResult {
  readonly updates: number;
  readonly warmup: number;
  readonly subscribers: number;
  readonly latenciesMs: number[];
  readonly p50Ms: number;
  readonly p99Ms: number;
  readonly minMs: number;
  readonly maxMs: number;
  readonly throughputPerSec: number;
  readonly validated: number;
  readonly modelValidated: number;
}

interface RoundReport {
  readonly round: number;
  readonly environment: {
    readonly node: string;
    readonly os: string;
    readonly arch: string;
    readonly cpu: string;
  };
  readonly runtime: {
    readonly node: string;
    readonly v8: string;
    readonly platform: string;
    readonly release: string;
    readonly arch: string;
  };
  readonly machine: {
    readonly start: MachineSnapshot;
    readonly end: MachineSnapshot;
  };
  readonly seed: number;
  readonly rows: number;
  readonly limit: number;
  readonly fillMs: number;
  readonly coldStartMs: number;
  readonly retainedBaseBytes: number | null;
  readonly retainedSubscribedBytes: number | null;
  readonly gate: LoopResult;
  readonly fullReexec: LoopResult;
  readonly multipleSubscribers: LoopResult;
  readonly randomWrites: LoopResult;
  readonly randomWriteDeliveries: number;
  readonly randomWriteRebuilds: number;
  readonly matchRates: ReadonlyArray<{ readonly rate: number; readonly result: LoopResult }>;
  readonly unorderedLimitEarlyStop: {
    readonly iterations: number;
    readonly p50Ms: number;
    readonly p99Ms: number;
    readonly meanMs: number;
  };
  readonly topKStats: {
    readonly plans: number;
    readonly updates: number;
    readonly rebuilds: number;
    readonly fallbacks: number;
  };
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${args.join(" ")} exited ${code}`)),
    );
  });
}

function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.max(0, Math.ceil(fraction * sorted.length) - 1);
  return sorted[index]!;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

interface ScenarioSummary {
  readonly perRound: ReadonlyArray<{
    readonly round: number;
    readonly p50Ms: number;
    readonly p99Ms: number;
    readonly throughputPerSec: number;
  }>;
  readonly aggregateP50Ms: number;
  readonly aggregateP99Ms: number;
  readonly medianP99Ms: number;
  readonly minP99Ms: number;
  readonly maxP99Ms: number;
  readonly medianThroughputPerSec: number;
}

function summarizeScenario(
  rounds: readonly RoundReport[],
  select: (round: RoundReport) => LoopResult,
): ScenarioSummary {
  const pooled: number[] = [];
  const perRound = rounds.map((round) => {
    const result = select(round);
    pooled.push(...result.latenciesMs);
    return {
      round: round.round,
      p50Ms: result.p50Ms,
      p99Ms: result.p99Ms,
      throughputPerSec: result.throughputPerSec,
    };
  });
  const sorted = [...pooled].sort((a, b) => a - b);
  return {
    perRound,
    aggregateP50Ms: percentile(sorted, 0.5),
    aggregateP99Ms: percentile(sorted, 0.99),
    medianP99Ms: median(perRound.map((entry) => entry.p99Ms)),
    minP99Ms: Math.min(...perRound.map((entry) => entry.p99Ms)),
    maxP99Ms: Math.max(...perRound.map((entry) => entry.p99Ms)),
    medianThroughputPerSec: median(perRound.map((entry) => entry.throughputPerSec)),
  };
}

function formatMs(value: number): string {
  return value.toFixed(4);
}

function formatBytes(value: number | null): string {
  return value === null ? "unavailable" : `${Math.round(value / 1024 / 1024 * 10) / 10} MiB`;
}

await rm(scratch, { recursive: true, force: true });
await mkdir(scratch, { recursive: true });
await mkdir(outDirectory, { recursive: true });

const packed = JSON.parse(execFileSync(
  "npm", ["pack", "--json", "--pack-destination", scratch],
  { cwd: root, encoding: "utf8" },
)) as Array<{ filename: string }>;
const archive = join(scratch, packed[0]!.filename);
const tarballSha256 = createHash("sha256").update(await readFile(archive)).digest("hex");
execFileSync("tar", ["-xzf", archive, "-C", scratch]);
const packageDirectory = join(scratch, "package");
const manifest = JSON.parse(await readFile(join(packageDirectory, "package.json"), "utf8")) as {
  exports: { ".": { import: string } };
};
const packedEntry = join(packageDirectory, manifest.exports["."].import);

const preflight = machineSnapshot([process.pid]);
const preflightHeavy = preflight.heavy.filter((process) => process.kind !== "other");
if (preflightHeavy.length > 0) {
  throw new Error(
    `quiet preflight found other node/chrome/playwright work: ${JSON.stringify(preflightHeavy)}`,
  );
}

const monitorSamples: MachineSnapshot[] = [];
const monitor = setInterval(() => {
  try {
    monitorSamples.push(machineSnapshot([process.pid]));
  } catch {
    // A transient ps failure does not invalidate the gate; per-round evidence remains.
  }
}, 2_000);

const rounds: RoundReport[] = [];
try {
  for (let round = 1; round <= roundsRequested; round += 1) {
    const file = join(scratch, `round-${round}.json`);
    const env: NodeJS.ProcessEnv = { ...process.env, BANANADB_TOP50_OUT: file, BANANADB_TOP50_ENTRY: packedEntry };
    env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ""} --expose-gc`.trim();
    await run("npx", ["tsx", "bench/top50-round.ts", String(round)], env);
    rounds.push(JSON.parse(await readFile(file, "utf8")) as RoundReport);
    const roundHeavy = monitorSamples
      .flatMap((sample) => sample.heavy)
      .filter((process) => process.kind !== "other");
    if (roundHeavy.length > 0) {
      throw new Error(
        `quiet gate saw other node/chrome/playwright work: ${JSON.stringify(roundHeavy)}`,
      );
    }
  }
} finally {
  clearInterval(monitor);
}

const postflight = machineSnapshot([process.pid]);
const postflightHeavy = postflight.heavy.filter((process) => process.kind !== "other");
if (postflightHeavy.length > 0) {
  throw new Error(
    `quiet postflight found other node/chrome/playwright work: ${JSON.stringify(postflightHeavy)}`,
  );
}

const monitoredHeavy = monitorSamples
  .flatMap((sample) => sample.heavy)
  .filter((process) => process.kind !== "other");
const quiet = {
  preflight,
  postflight,
  monitor: {
    intervalMs: 2_000,
    samples: monitorSamples.length,
    heavy: monitoredHeavy,
  },
};

const gate = summarizeScenario(rounds, (round) => round.gate);
const fullReexec = summarizeScenario(rounds, (round) => round.fullReexec);
const multipleSubscribers = summarizeScenario(
  rounds,
  (round) => round.multipleSubscribers,
);
const randomWrites = summarizeScenario(rounds, (round) => round.randomWrites);
const randomWriteDeliveriesMedian = median(
  rounds.map((round) => round.randomWriteDeliveries),
);
const randomWriteRebuildsMedian = median(
  rounds.map((round) => round.randomWriteRebuilds),
);
const matchRates = [25, 50, 75].map((rate) => ({
  rate,
  summary: summarizeScenario(
    rounds,
    (round) => round.matchRates.find((entry) => entry.rate === rate)!.result,
  ),
}));

const unorderedLimitEarlyStop = {
  iterationsMedian: median(
    rounds.map((round) => round.unorderedLimitEarlyStop.iterations),
  ),
  p50MsMedian: median(
    rounds.map((round) => round.unorderedLimitEarlyStop.p50Ms),
  ),
  p99MsMedian: median(
    rounds.map((round) => round.unorderedLimitEarlyStop.p99Ms),
  ),
  meanMsMedian: median(
    rounds.map((round) => round.unorderedLimitEarlyStop.meanMs),
  ),
};

const retainedBaseMedian = median(
  rounds
    .map((round) => round.retainedBaseBytes)
    .filter((value): value is number => value !== null),
);
const retainedSubscribedMedian = median(
  rounds
    .map((round) => round.retainedSubscribedBytes)
    .filter((value): value is number => value !== null),
);
const retainedDeltaMedian =
  rounds.every(
    (round) =>
      round.retainedBaseBytes !== null && round.retainedSubscribedBytes !== null,
  )
    ? median(
        rounds.map(
          (round) =>
            round.retainedSubscribedBytes! - round.retainedBaseBytes!,
        ),
      )
    : null;

const sizes = await measureSizes();
const core = sizes.find((entry) => entry.implementation === "bananadb");
if (core === undefined) throw new Error("core bananadb size missing");
const optional = sizes.filter((entry) => entry.implementation !== "bananadb");
const coreBudgetBytes = 10_240;
const gateTargetMs = 16;
const gateWithinTarget = gate.aggregateP99Ms < gateTargetMs && gate.maxP99Ms < gateTargetMs;
const gateWithinStretch = gate.aggregateP99Ms < 1 && gate.maxP99Ms < 1;

const summary = {
  generatedAt: new Date().toISOString(),
  command: "npm run bench:top50",
  seed: rounds[0]?.seed ?? 0,
  rows: rounds[0]?.rows ?? 0,
  limit: rounds[0]?.limit ?? 0,
  roundsRequested,
  tarballSha256,
  environment: rounds[0]?.environment ?? null,
  runtime: rounds[0]?.runtime ?? null,
  quiet,
  scenarios: {
    gate,
    fullReexec,
    multipleSubscribers,
    randomWrites,
    randomWriteDeliveriesMedian,
    randomWriteRebuildsMedian,
    matchRates,
    unorderedLimitEarlyStop,
  },
  memory: {
    retainedBaseMedianBytes: retainedBaseMedian || null,
    retainedSubscribedMedianBytes: retainedSubscribedMedian || null,
    retainedDeltaMedianBytes: retainedDeltaMedian,
    coldStartMsMedian: median(rounds.map((round) => round.coldStartMs)),
    fillMsMedian: median(rounds.map((round) => round.fillMs)),
  },
  sizes: {
    core,
    optional,
    coreBudgetBytes,
    coreWithinBudget: core.gzipBytes <= coreBudgetBytes,
  },
  target: {
    gateP99Ms: gateTargetMs,
    gateWithinTarget,
    gateWithinStretch,
  },
  topKStats: {
    plansMedian: median(rounds.map((round) => round.topKStats.plans)),
    updatesMedian: median(rounds.map((round) => round.topKStats.updates)),
    rebuildsMedian: median(rounds.map((round) => round.topKStats.rebuilds)),
    fallbacksMedian: median(rounds.map((round) => round.topKStats.fallbacks)),
  },
};

const resultFile = join(outDirectory, "top50.json");
await writeFile(resultFile, `${JSON.stringify({ summary, rounds }, null, 2)}\n`);

const environment = summary.environment;
const markdown: string[] = [
  "# Incremental ordered top-K report (ticket #15)",
  "",
  `Generated ${summary.generatedAt} by \`npm run bench:top50\`.`,
  "",
  "## Environment",
  "",
  "| Field | Value |",
  "| --- | --- |",
  `| Node | ${environment?.node ?? "unknown"} |`,
  `| V8 | ${summary.runtime?.v8 ?? "unknown"} |`,
  `| OS / arch | ${environment?.os ?? "unknown"} / ${environment?.arch ?? "unknown"} |`,
  `| CPU | ${environment?.cpu ?? "unknown"} |`,
  `| Rows | ${summary.rows} |`,
  `| Top-K limit | ${summary.limit} |`,
  `| Rounds (fresh OS processes) | ${summary.roundsRequested} |`,
  `| Seed / spec gate trace | ${summary.seed}, deterministic updates of one current top-${summary.limit} row |`,
  `| Write trace | deterministic random row + arbitrary 0–999 amount |`,
  "",
  "## Quiet-machine evidence",
  "",
  `Preflight load: ${quiet.preflight.loadavg.map((value) => value.toFixed(2)).join(" / ")}; postflight load: ${quiet.postflight.loadavg.map((value) => value.toFixed(2)).join(" / ")}.`,
  "",
  "| Round | Load start | Load end | Node/Chrome/Playwright start | Node/Chrome/Playwright end | Other active start→end | Heavy start→end |",
  "| ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ...rounds.map((round) => {
    const { start, end } = round.machine;
    return `| ${round.round} | ${start.loadavg.map((value) => value.toFixed(2)).join(" / ")} | ${end.loadavg.map((value) => value.toFixed(2)).join(" / ")} | ${start.nodeProcesses}/${start.chromeProcesses}/${start.playwrightProcesses} | ${end.nodeProcesses}/${end.chromeProcesses}/${end.playwrightProcesses} | ${start.active.length}→${end.active.length} | ${start.heavy.length}→${end.heavy.length} |`;
  }),
  "",
  `Quiet monitor: ${quiet.monitor.samples} samples at ${quiet.monitor.intervalMs} ms; other node/chrome/playwright heavy: ${quiet.monitor.heavy.length}. Preflight/postflight heavy outside the benchmark tree: ${quiet.preflight.heavy.filter((process) => process.kind !== "other").length}/${quiet.postflight.heavy.filter((process) => process.kind !== "other").length}.`,
  "",
  "Process counts include idle development helpers; `active` and `heavy` exclude the benchmark process tree. The gate aborts if another node/chrome/playwright process reaches the heavy threshold.",
  "",
  "## Method",
  "",
  `- Packed public ESM entry. Tarball SHA-256: \`${tarballSha256}\`.`,
  "",
  "- Gate dataset: 100,000 rows, 50% `status: pending`, 1,000 duplicated amount values, string ids with key-ascending tie order.",
  "- Each round starts a fresh OS process, captures load/process/runtime evidence at start and end, fills the dataset, builds the subscription and shared amount index, then runs 100 warmup updates followed by 1,000 timed updates.",
  "- A preflight/postflight `ps` snapshot plus a 2 s monitor excludes the benchmark process tree and records other node/chrome/playwright work; the gate aborts if another such process is heavy.",
  "- Each timed interval starts before `orders.update(id, { amount })` and ends in the subscriber callback. Every timed gate delivery is compared with full `query.exec()` with the range index disabled and with an independent array model, outside the timed interval.",
  "- The full re-execution comparison uses the same process after unsubscribing the incremental subscription and disabling the range index; it shares the already-maintained index write cost and runs 300 timed updates after 50 warmups.",
  "- The multiple-subscriber comparison uses five independent subscriptions on the same query; latency ends at the last subscriber callback. Match-rate scenarios use 25%, 50%, and 75% boolean match fields.",
  "- The random-target arbitrary-amount trace updates a random row to a random 0–999 amount. Latency covers `orders.update()` including the synchronous commit, index splice, and any notification. It is write-cost evidence for middle/head splices, not a second ordered top-K comparison.",
  "- Unordered early-stop is a hand-rolled insertion-order model scan that stops after 50 matching rows. It is a model reference, not a library path; bananadb delivers only ordered results.",
  "",
  "## Spec gate: 100k rows, one subscriber",
  "",
  "| Round | p50 ms | p99 ms | updates/s |",
  "| ---: | ---: | ---: | ---: |",
  ...gate.perRound.map(
    (entry) =>
      `| ${entry.round} | ${formatMs(entry.p50Ms)} | ${formatMs(entry.p99Ms)} | ${Math.round(entry.throughputPerSec)} |`,
  ),
  "",
  `- Pooled p50: **${formatMs(gate.aggregateP50Ms)} ms**; pooled p99: **${formatMs(gate.aggregateP99Ms)} ms**`,
  `- Per-round p99 median: ${formatMs(gate.medianP99Ms)} ms (min ${formatMs(gate.minP99Ms)}, max ${formatMs(gate.maxP99Ms)})`,
  `- Median throughput: ${Math.round(gate.medianThroughputPerSec)} updates/s`,
  `- Target p99 < ${gateTargetMs} ms every round and pooled: **${summary.target.gateWithinTarget ? "PASS" : "FAIL"}**`,
  `- 1 ms stretch every round and pooled: **${summary.target.gateWithinStretch ? "PASS" : "FAIL"}**`,
  "",
  "## Comparisons",
  "",
  "| Mode | p50 median of round medians | p99 median of round p99s | aggregate p99 | median updates/s |",
  "| --- | ---: | ---: | ---: | ---: |",
  `| Incremental ordered top-K | ${formatMs(median(gate.perRound.map((entry) => entry.p50Ms)))} ms | ${formatMs(gate.medianP99Ms)} ms | ${formatMs(gate.aggregateP99Ms)} ms | ${Math.round(gate.medianThroughputPerSec)} |`,
  `| Full re-execution | ${formatMs(median(fullReexec.perRound.map((entry) => entry.p50Ms)))} ms | ${formatMs(fullReexec.medianP99Ms)} ms | ${formatMs(fullReexec.aggregateP99Ms)} ms | ${Math.round(fullReexec.medianThroughputPerSec)} |`,
  `| Five subscribers | ${formatMs(median(multipleSubscribers.perRound.map((entry) => entry.p50Ms)))} ms | ${formatMs(multipleSubscribers.medianP99Ms)} ms | ${formatMs(multipleSubscribers.aggregateP99Ms)} ms | ${Math.round(multipleSubscribers.medianThroughputPerSec)} |`,
  ...matchRates.map(
    (entry) =>
      `| Incremental, ${entry.rate}% match | ${formatMs(median(entry.summary.perRound.map((round) => round.p50Ms)))} ms | ${formatMs(entry.summary.medianP99Ms)} ms | ${formatMs(entry.summary.aggregateP99Ms)} ms | ${Math.round(entry.summary.medianThroughputPerSec)} |`,
  ),
  "",
  `Unordered limit early-stop cost reference: p50 ${formatMs(unorderedLimitEarlyStop.p50MsMedian)} ms, p99 ${formatMs(unorderedLimitEarlyStop.p99MsMedian)} ms over ${unorderedLimitEarlyStop.iterationsMedian} scans. Hand-rolled model scan, not a shipped library path; not order-preserving and not used for delivery.`,
  "",
  "## Random-target write trace (middle/head splices)",
  "",
  "| Round | p50 ms | p99 ms | writes/s | deliveries | rebuilds |",
  "| ---: | ---: | ---: | ---: | ---: | ---: |",
  ...randomWrites.perRound.map((entry) => {
    const round = rounds.find((candidate) => candidate.round === entry.round)!;
    return `| ${entry.round} | ${formatMs(entry.p50Ms)} | ${formatMs(entry.p99Ms)} | ${Math.round(entry.throughputPerSec)} | ${round.randomWriteDeliveries} | ${round.randomWriteRebuilds} |`;
  }),
  "",
  `- Pooled p50: **${formatMs(randomWrites.aggregateP50Ms)} ms**; pooled p99: **${formatMs(randomWrites.aggregateP99Ms)} ms**`,
  `- Per-round p99 median: ${formatMs(randomWrites.medianP99Ms)} ms (min ${formatMs(randomWrites.minP99Ms)}, max ${formatMs(randomWrites.maxP99Ms)})`,
  `- Median throughput: ${Math.round(randomWrites.medianThroughputPerSec)} writes/s; median timed deliveries: ${randomWriteDeliveriesMedian}; median cache rebuilds: ${randomWriteRebuildsMedian}`,
  "- This trace updates a random row to an arbitrary 0–999 amount, so the shared sorted array splices at arbitrary middle/head positions. The spec gate above instead updates current top rows near the index tail and is kept unchanged.",
  "",
  "## Memory, cold start, size",
  "",
  "| Measurement | Median |",
  "| --- | ---: |",
  `| Dataset fill | ${formatMs(summary.memory.fillMsMedian)} ms |`,
  `| Cold start (create + fill + subscribe/index build) | ${formatMs(summary.memory.coldStartMsMedian)} ms |`,
  `| Heap after fill + model | ${formatBytes(summary.memory.retainedBaseMedianBytes)} |`,
  `| Heap after subscription | ${formatBytes(summary.memory.retainedSubscribedMedianBytes)} |`,
  `| Subscription/index delta | ${formatBytes(summary.memory.retainedDeltaMedianBytes)} |`,
  `| Core gzip | ${core.gzipBytes} B of ${coreBudgetBytes} B (${summary.sizes.coreWithinBudget ? "within" : "OVER"} budget) |`,
  ...optional.map(
    (entry: SizeInfo) =>
      `| Optional ${entry.implementation} gzip | ${entry.gzipBytes} B |`,
  ),
  "",
  "Heap figures include the independent array model used for validation, so they are not a pure production-memory measurement. Core includes the top-K path; the offline entry is reported separately.",
  "",
  "## Reproduce",
  "",
  "```sh",
  "npm ci",
  "npm run bench:top50",
  "```",
  "",
  `Raw per-round JSON: \`bench/results/top50.json\`. This command was run ${roundsRequested} times in separate OS processes.`,
];

const markdownFile = join(root, "bench/TOP50.md");
await writeFile(markdownFile, `${markdown.join("\n")}\n`);
await rm(scratch, { recursive: true, force: true });

console.log(`bench top50: wrote ${resultFile} and ${markdownFile}`);
console.log(
  `gate pooled p50 ${formatMs(gate.aggregateP50Ms)} ms, p99 ${formatMs(gate.aggregateP99Ms)} ms`,
);
console.log(
  `full re-execution pooled p99 ${formatMs(fullReexec.aggregateP99Ms)} ms; ` +
    `five subscribers pooled p99 ${formatMs(multipleSubscribers.aggregateP99Ms)} ms`,
);
console.log(
  `random-target write trace pooled p99 ${formatMs(randomWrites.aggregateP99Ms)} ms; ` +
    `median timed deliveries ${randomWriteDeliveriesMedian}`,
);
console.log(
  `core gzip ${core.gzipBytes} B of ${coreBudgetBytes} B; ` +
    `optional entries: ${optional.map((entry) => `${entry.implementation} ${entry.gzipBytes} B`).join(", ")}`,
);

if (!summary.target.gateWithinTarget) {
  process.exitCode = 1;
}
if (!summary.sizes.coreWithinBudget) {
  process.exitCode = 1;
}
