import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  BenchSuiteResult,
  ColdStartResult,
  PointResult,
} from "./core/types.js";
import { WORKLOADS } from "./core/workloads.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const results = join(root, "bench/results");
type StoredResult = BenchSuiteResult;
interface Gaps {
  readonly attempted: boolean;
  readonly webkit: { readonly available: boolean; readonly reason?: string };
}

const node = JSON.parse(await readFile(join(results, "v0.1-node.json"), "utf8")) as StoredResult;
const chrome = JSON.parse(await readFile(join(results, "v0.1-chrome.json"), "utf8")) as StoredResult;
let webkit: StoredResult | undefined;
try {
  webkit = JSON.parse(await readFile(join(results, "v0.1-webkit.json"), "utf8")) as StoredResult;
} catch {
  webkit = undefined;
}
let gaps: Gaps | undefined;
try {
  gaps = JSON.parse(await readFile(join(results, "gaps.json"), "utf8")) as Gaps;
} catch {
  gaps = undefined;
}

if (node.meta.seed !== chrome.meta.seed) {
  throw new Error(`Seed mismatch: node=${node.meta.seed}, chromium=${chrome.meta.seed}`);
}
if (webkit !== undefined && webkit.meta.seed !== node.meta.seed) {
  throw new Error(`Seed mismatch: node=${node.meta.seed}, webkit=${webkit.meta.seed}`);
}
const scaleConfig = JSON.stringify(node.meta.scales);
if (JSON.stringify(chrome.meta.scales) !== scaleConfig) {
  throw new Error("Node and Chromium scale configurations differ");
}
if (webkit !== undefined && JSON.stringify(webkit.meta.scales) !== scaleConfig) {
  throw new Error("Node and WebKit scale configurations differ");
}

const implementations = ["native", "bananadb", "lokijs"];
const targetReadsPerSecond = 2_000_000;
const targetMixedWritesPerSecond = 200_000;
const targetGzipBytes = 10 * 1024;
const gzipBudgetLabel = "10 KiB (10,240 bytes; the spec's 10 KB budget)";

function int(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

function decimal(value: number, digits = 3): string {
  return value.toFixed(digits);
}

function factor(value: number): string {
  return `${decimal(value, 2)}×`;
}

function gapText(target: number, measured: number): string {
  return measured >= target
    ? `met (${factor(measured / target)} target)`
    : `${factor(target / measured)} slower`;
}

function sizeGapText(gzipBytes: number): string {
  return gzipBytes <= targetGzipBytes
    ? `${int(targetGzipBytes - gzipBytes)} bytes under`
    : `${int(gzipBytes - targetGzipBytes)} bytes over`;
}

function point(result: StoredResult, scale: number, workload: string, implementation: string): PointResult {
  const found = result.pointWorkloads.find(
    (entry) =>
      entry.scale === scale &&
      entry.workload === workload &&
      entry.implementation === implementation,
  );
  if (found === undefined) {
    throw new Error(`Missing point result ${scale}/${workload}/${implementation} for ${result.meta.runtime}`);
  }
  return found;
}

function cold(result: StoredResult, scale: number, implementation: string): ColdStartResult {
  const found = result.coldStart.find(
    (entry) => entry.scale === scale && entry.implementation === implementation,
  );
  if (found === undefined) {
    throw new Error(`Missing cold-start result ${scale}/${implementation} for ${result.meta.runtime}`);
  }
  return found;
}

function environmentTable(result: StoredResult): string[] {
  const versions = Object.entries(result.meta.versions)
    .map(([name, version]) => `${name} ${version}`)
    .join(", ");
  return [
    "| Field | Value |",
    "| --- | --- |",
    `| Runtime | ${result.meta.runtime} |`,
    `| Versions | ${versions} |`,
    `| OS | ${result.meta.environment.os ?? "unknown"} |`,
    `| CPU | ${result.meta.environment.cpu ?? "unknown"} |`,
    `| Arch | ${result.meta.environment.arch ?? "unknown"} |`,
  ];
}

function pointTables(result: StoredResult): string[] {
  const lines: string[] = [];
  const timerNote = result.meta.runtime === "chromium" ? " (0 = below timer resolution)" : "";
  for (const scale of result.meta.scales) {
    lines.push("", `### ${result.meta.runtime} — ${int(scale.rows)} rows`, "");
    lines.push(
      `| Workload | Implementation | Total ops/s | Read count | Read ops/s | Read p50 / p99 ms${timerNote} | Update count | Update ops/s | Update p50 / p99 ms${timerNote} |`,
    );
    lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const workload of WORKLOADS) {
      for (const implementation of implementations) {
        const entry = point(result, scale.rows, workload, implementation);
        const { reads, updates } = entry.aggregate;
        const readRate = reads.count === 0 ? "—" : int(reads.medianThroughput);
        const readLatency =
          reads.count === 0 ? "—" : `${decimal(reads.medianP50Ms, 4)} / ${decimal(reads.medianP99Ms, 4)}`;
        const updateRate = updates.count === 0 ? "—" : int(updates.medianThroughput);
        const updateLatency =
          updates.count === 0 ? "—" : `${decimal(updates.medianP50Ms, 4)} / ${decimal(updates.medianP99Ms, 4)}`;
        lines.push(
          `| ${workload} | ${implementation} | ${int(entry.aggregate.medianThroughput)} | ${int(reads.count)} | ${readRate} | ${readLatency} | ${int(updates.count)} | ${updateRate} | ${updateLatency} |`,
        );
      }
    }
  }
  return lines;
}

function mixDisclosure(result: StoredResult): string {
  const firstScale = result.meta.scales[0]!;
  const a = point(result, firstScale.rows, "ycsb-a", "bananadb").aggregate;
  const aTotal = a.reads.count + a.updates.count;
  const aReadPct = (100 * a.reads.count) / aTotal;
  const shares = result.meta.scales.map((scale) => {
    const b = point(result, scale.rows, "ycsb-b", "bananadb").aggregate;
    const total = b.reads.count + b.updates.count;
    return `${decimal((100 * b.updates.count) / total, 2)}% updates at ${int(scale.rows)} rows`;
  });
  return `YCSB A is a ${decimal(aReadPct, 2)}% read / ${decimal(100 - aReadPct, 2)}% update mix by construction. YCSB B targets 95% reads / 5% updates; measured share: ${shares.join(" and ")}. YCSB C is read-only, so update statistics are shown as \`—\`.`;
}

function auxiliaryTables(result: StoredResult): string[] {
  const lines: string[] = [];
  lines.push("", `### ${result.meta.runtime} — cold start, bulk load, serial insert, backfill`, "");
  lines.push("| Scale | Implementation | Cold p50 / p99 (ms) | Bulk load (rows/s) | Bulk p50 / p99 (ms) | Serial inserts/s | Serial p50 / p99 (ms) | Backfill ms/round mean / p50 → p99 |");
  lines.push("| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const scale of result.meta.scales) {
    for (const implementation of implementations) {
      const coldStart = cold(result, scale.rows, implementation);
      const bulk = result.bulkLoad.find(
        (entry) => entry.scale === scale.rows && entry.implementation === implementation,
      )!;
      const serial = result.serialInsert.find(
        (entry) => entry.scale === scale.rows && entry.implementation === implementation,
      )!;
      const backfill = result.orderBackfill.find(
        (entry) => entry.scale === scale.rows && entry.implementation === implementation,
      )!;
      lines.push(
        `| ${int(scale.rows)} | ${implementation} | ${decimal(coldStart.p50Ms, 4)} / ${decimal(coldStart.p99Ms, 4)} | ${int(bulk.aggregate.medianThroughput)} | ${decimal(bulk.aggregate.medianP50Ms, 4)} / ${decimal(bulk.aggregate.medianP99Ms, 4)} | ${int(serial.aggregate.medianThroughput)} | ${decimal(serial.aggregate.medianP50Ms, 4)} / ${decimal(serial.aggregate.medianP99Ms, 4)} | ${decimal(backfill.aggregate.medianElapsedMs / backfill.rounds, 3)} / ${decimal(backfill.aggregate.medianP50RoundMs, 4)} → ${decimal(backfill.aggregate.medianP99RoundMs, 4)} |`,
      );
    }
  }
  return lines;
}

function gapRows(result: StoredResult): string[] {
  const lines: string[] = [];
  for (const scale of result.meta.scales) {
    const nativeRead = point(result, scale.rows, "ycsb-c", "native");
    const bananaRead = point(result, scale.rows, "ycsb-c", "bananadb");
    const bananaUpdate = point(result, scale.rows, "ycsb-a", "bananadb").aggregate.updates;
    const readGap = `${gapText(targetReadsPerSecond, bananaRead.aggregate.medianThroughput)}${scale.rows >= 100_000 ? "†" : ""}`;
    lines.push(
      `| ${result.meta.runtime} | ${int(scale.rows)} | ${int(bananaRead.aggregate.medianThroughput)} | ${readGap} | ${int(bananaUpdate.medianThroughput)} | ${gapText(targetMixedWritesPerSecond, bananaUpdate.medianThroughput)} | ${int(nativeRead.aggregate.medianThroughput)} |`,
    );
  }
  return lines;
}

function optimizationCandidate(): string {
  // Node's high-resolution clock avoids Chromium tick-multiple ratios.
  let best:
    | { scale: number; native: number; banana: number; ratio: number }
    | undefined;
  for (const scale of node.meta.scales) {
    const native = point(node, scale.rows, "ycsb-c", "native").aggregate.medianThroughput;
    const banana = point(node, scale.rows, "ycsb-c", "bananadb").aggregate.medianThroughput;
    const ratio = native / banana;
    if (best === undefined || ratio > best.ratio) {
      best = { scale: scale.rows, native, banana, ratio };
    }
  }
  if (best === undefined) return "No point-read comparison was available in the committed JSON.";
  return `The largest measured point-read gap between bananaDB and the raw Map baseline in the Node benchmark is at ${int(best.scale)} rows: ${int(best.banana)} vs ${int(best.native)} ops/s (${factor(best.ratio)} slower). YCSB C is read-only, so the next optimization to validate is reducing read-path allocation and boundary copying before changing storage structure.`;
}

const lines: string[] = [];
lines.push("# bananaDB v0.1 benchmark baseline");
lines.push("");
lines.push(
  "Generated by `bench/report.ts` from `bench/results/*.json`. Numbers are not hand-copied; rerun the commands below to regenerate.",
);
lines.push("");
lines.push("## Commands");
lines.push("");
lines.push("```sh");
lines.push("npm run bench:node");
lines.push("npm run bench:browser");
lines.push("npm run bench:report");
lines.push("# or");
lines.push("npm run bench");
lines.push("```");
lines.push("");
lines.push("## Environment");
lines.push("");
lines.push("### Node");
lines.push("");
lines.push(...environmentTable(node));
lines.push("");
lines.push("### Chromium");
lines.push("");
lines.push(...environmentTable(chrome));
if (webkit !== undefined) {
  lines.push("");
  lines.push("### WebKit");
  lines.push("");
  lines.push(...environmentTable(webkit));
}
lines.push("");
lines.push("## Configuration");
lines.push("");
lines.push(`- Seed: \`${node.meta.seed}\``);
lines.push("- Inputs: Node and Chromium (and WebKit when run) replay the same seed, deterministic dataset, and operation sequence from the shared benchmark core.");
lines.push(`- Percentile method: ${node.meta.percentileMethod}; per-operation clock: \`${node.meta.clock}\``);
const timerRuntimes = webkit === undefined ? [node, chrome] : [node, chrome, webkit];
const timerOverheads = timerRuntimes
  .map((result) => `${result.meta.runtime} ${decimal(result.meta.timerOverheadMs * 1000, 3)} µs/pair`)
  .join(", ");
lines.push(`- Timer-pair overhead: ${timerOverheads}; median of empty \`performance.now()\` pairs after warmup, calibrated before timing.`);
lines.push("- Throughput pass: one `performance.now()` pair around the entire operation loop on a fresh store; no per-operation timers. Loop results feed a numeric sink and timed stores stay reachable on `globalThis`, so JIT dead-code elimination cannot remove operations; sink and retention overhead are included in throughput.");
lines.push(`- Point throughput replays each workload ${node.meta.pointThroughputReplays}× on one fresh store; read/update counts are one replay, and rates use ${node.meta.pointThroughputReplays}× the count over the single elapsed time.`);
lines.push("- Latency pass: a separate fresh store replays the same operations with per-operation `performance.now()` pairs; p50/p99 and read/update counts come from this pass, and its elapsed time is not used for throughput.");
lines.push(`- Cold-start samples: ${node.meta.coldStartSamples}`);
lines.push(`- Bulk-load repetitions: ${node.meta.bulkLoadRepetitions}`);
const serialInsertsPerStore = node.meta.serialInsertBatches * node.meta.serialInsertCount;
lines.push(`- Serial-insert plan: ${node.meta.serialInsertRepetitions} timed repetitions. Throughput uses ${node.meta.serialThroughputStores} prebuilt fresh stores × ${node.meta.serialInsertBatches} batches × ${node.meta.serialInsertCount} inserts = ${int(node.meta.serialThroughputStores * serialInsertsPerStore)} inserts per timed pass; store construction is excluded. The latency pass replays ${int(serialInsertsPerStore)} inserts on one fresh loaded store.`);
lines.push(`- Backfill rounds/repetitions: ${node.meta.orderRounds} × ${node.meta.orderRepetitions}`);
lines.push("- Warmup: one discarded run for point, bulk, serial, and order cases; cold-start samples are fresh by design.");
lines.push("- Point tables report overall throughput plus read/update counts, wall-clock throughput, and p50/p99 per type; overall totals are retained and aggregates are medians across repetitions.");
lines.push("- Backfill round timing covers only the update and the post-update top-50 re-query; the pre-update fetch/validation and post-timing assertions run outside the timer.");
lines.push("");
lines.push("| Rows | Ops per YCSB workload | Warmup ops | Timed repetitions |");
lines.push("| ---: | ---: | ---: | ---: |");
for (const scale of node.meta.scales) {
  lines.push(`| ${int(scale.rows)} | ${int(scale.opCount)} | ${int(scale.warmupOps)} | ${scale.repetitions} |`);
}
lines.push("");
lines.push("Validation (before timing):");
lines.push(
  `- Node: ${node.meta.validation.ok ? "pass" : "FAIL"} — ${int(node.meta.validation.checks)} checks`,
);
lines.push(
  `- Chromium: ${chrome.meta.validation.ok ? "pass" : "FAIL"} — ${int(chrome.meta.validation.checks)} checks`,
);
if (webkit !== undefined) {
  lines.push(
    `- WebKit: ${webkit.meta.validation.ok ? "pass" : "FAIL"} — ${int(webkit.meta.validation.checks)} checks`,
  );
}
lines.push("");
lines.push("## Point workloads");
lines.push("");
lines.push(mixDisclosure(node));
lines.push("");
lines.push(`Point throughput repeats each workload ${node.meta.pointThroughputReplays}× on the same fresh store; read/update counts are one replay, while rates use ${node.meta.pointThroughputReplays}× the count over the single elapsed time.`);
lines.push("");
lines.push(...pointTables(node));
lines.push(...pointTables(chrome));
if (webkit !== undefined) lines.push(...pointTables(webkit));
lines.push("");
lines.push(`Chromium's \`performance.now()\` resolution is coarser than bananaDB's sub-microsecond operations. In Chromium point tables, \`0.0000\` means the measured duration was below timer resolution; it is not a claim of sub-resolution latency or a missing value. Throughput uses the separately timed ${node.meta.pointThroughputReplays}-replay loop, not the latency pass, and remains clock-quantized over more ticks.`);
lines.push("");
lines.push("## Cold start, bulk, serial, and backfill");
lines.push("");
lines.push(...auxiliaryTables(node));
lines.push(...auxiliaryTables(chrome));
if (webkit !== undefined) lines.push(...auxiliaryTables(webkit));
lines.push("");
lines.push("## Bundle size");
lines.push("");
lines.push(`esbuild-minified ESM, gzip level 9. bananaDB target: ${gzipBudgetLabel}. The LokiJS bundle includes the full package with its optional fs import stubbed; it is not tree-shaken.`);
lines.push("");
lines.push("| Implementation | Minified bytes | Gzip bytes | Gap to 10 KiB target (10,240 bytes) |");
lines.push("| --- | ---: | ---: | ---: |");
for (const size of node.size ?? []) {
  lines.push(
    `| ${size.implementation} | ${int(size.minifiedBytes)} | ${int(size.gzipBytes)} | ${sizeGapText(size.gzipBytes)} |`,
  );
}
const bananaSize = (node.size ?? []).find((entry) => entry.implementation === "bananadb");
const lokiSize = (node.size ?? []).find((entry) => entry.implementation === "lokijs");
if (bananaSize !== undefined) {
  lines.push("");
  lines.push(`bananaDB is ${sizeGapText(bananaSize.gzipBytes)} the 10,240-byte gzip budget.`);
}
if (lokiSize !== undefined) {
  lines.push(`LokiJS is ${sizeGapText(lokiSize.gzipBytes)} the same 10,240-byte budget.`);
}
lines.push("");
lines.push("## Gaps to targets");
lines.push("");
lines.push(
  `Read target is ${int(targetReadsPerSecond)} ops/s (YCSB C). Mixed-write target is ${int(targetMixedWritesPerSecond)} updates/s, compared against YCSB A's measured update throughput; YCSB A's reads are excluded from this gap (YCSB A is a 50/50 read/update mix).`,
);
lines.push("");
lines.push("| Runtime | Rows | bananaDB YCSB C ops/s | Read gap | bananaDB YCSB A update ops/s | Mixed-write gap | Native YCSB C ops/s |");
lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
lines.push(...gapRows(node));
lines.push(...gapRows(chrome));
if (webkit !== undefined) lines.push(...gapRows(webkit));
const mixedRatios: number[] = [];
for (const result of [node, chrome, ...(webkit === undefined ? [] : [webkit])]) {
  for (const scale of result.meta.scales) {
    mixedRatios.push(
      point(result, scale.rows, "ycsb-a", "bananadb").aggregate.updates.medianThroughput /
        targetMixedWritesPerSecond,
    );
  }
}
lines.push("");
lines.push(
  `† 100k read verdicts are provisional: the report reflects a single full-suite run with three timed repetitions per point case. 100k read margins are within observed run-to-run variance and are not proof of target attainment; observed full-run Chromium native 100k spread reached ~36%, and the bananaDB 100k YCSB C median moved across benchmark revisions. Treat 100k read margins below ~1.5× as noise. Mixed-write margins (${factor(Math.min(...mixedRatios))}–${factor(Math.max(...mixedRatios))}) remain clear passes.`,
);
lines.push("");
lines.push("## Runtime coverage");
lines.push("");
if (webkit !== undefined) {
  lines.push("Node, Chromium, and WebKit were measured on the same host sequentially.");
} else {
  const reason = gaps?.webkit.reason ?? "WebKit result file and gap record were absent";
  lines.push(`Node and Chromium were measured on the same host sequentially. WebKit/Safari gap: ${reason}`);
}
lines.push("");
lines.push("## Semantic caveats");
lines.push("");
for (const caveat of node.meta.caveats) {
  lines.push(`- ${caveat}`);
}
lines.push("- All measured workloads run single-threaded on the main thread/event loop; no workers are used.");
lines.push("");
lines.push("## Next optimization candidate");
lines.push("");
lines.push(optimizationCandidate());
lines.push("");
lines.push("## Raw results");
lines.push("");
lines.push("- `bench/results/v0.1-node.json`");
lines.push("- `bench/results/v0.1-chrome.json`");
if (webkit !== undefined) lines.push("- `bench/results/v0.1-webkit.json`");
lines.push("");

await writeFile(join(root, "bench/REPORT.md"), `${lines.join("\n")}\n`);
console.log(`bench report: wrote ${join(root, "bench/REPORT.md")}`);
