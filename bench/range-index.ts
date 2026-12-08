import { mkdir, writeFile } from "node:fs/promises";
import { arch, cpus, platform, release } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDb, type Collection, type Key, type Scalar } from "../src/index.js";
import {
  rangeIndexStats,
  resetRangeIndexStats,
  setRangeIndexEnabled,
} from "../src/range-index.js";
import { measureSizes } from "./size.js";

// Reproducible range-index measurement:
//   npx tsx --expose-gc bench/range-index.ts
// Prints JSON and a short markdown table. Read numbers are per query including
// query construction, filtering, ordering, limit, and result copies. Write
// numbers are per committed mutation and include validation and copying.

type Row = { readonly id: Key; [field: string]: Scalar };

const ROWS = 50_000;
const QUERY_ITERATIONS = 400;
const WRITE_ITERATIONS = 2_000;
const MEMORY_ROWS = 20_000;
const MEMORY_FIELDS = ["m0", "m1", "m2", "m3", "m4", "m5", "m6", "m7"] as const;
const LIMIT = 50;

interface Store {
  readonly collection: Collection<Row>;
}

function makeMemoryRows(count: number): Row[] {
  const rows: Row[] = [];
  for (let index = 0; index < count; index += 1) {
    const row: Row = { id: `m${index}` };
    for (let field = 0; field < MEMORY_FIELDS.length; field += 1) {
      row[MEMORY_FIELDS[field]!] = (index * (37 + field * 2)) % 100_000;
    }
    rows.push(row);
  }
  return rows;
}

function makeRows(count: number, withIndexedField: boolean): Row[] {
  const rows: Row[] = [];
  for (let index = 0; index < count; index += 1) {
    const amount = withIndexedField ? (index * 2_654_435_761) % 100_000 : 0;
    rows.push({
      id: `o${index}`,
      amount,
      note: `n${index % 17}`,
      status: index % 2 === 0 ? "pending" : "done",
      mixed: index % 5 === 0 ? null : index % 7 === 0 ? true : `s${index % 11}`,
    });
  }
  return rows;
}

function fill(rows: readonly Row[]): Store {
  const collection = createDb().createCollection<Row>("rows");
  for (const row of rows) collection.insert(row);
  return { collection };
}

function buildIndex(store: Store, field = "amount"): void {
  store.collection
    .range(field, { gte: 0, lt: 1 })
    .orderBy(field, "asc")
    .limit(1)
    .exec();
}

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

interface QueryMeasurement {
  readonly relativeMs: number;
  readonly nsPerQuery: number;
  readonly queriesPerSecond: number;
  readonly orderedResultChecksum: number;
  readonly indexedQueries: number;
}

function measureQueries(store: Store, indexed: boolean, warmup: number): QueryMeasurement {
  setRangeIndexEnabled(indexed);
  const runOne = (random: () => number): number => {
    const lower = Math.floor(random() * 98_000);
    const rows = store.collection
      .range("amount", { gte: lower, lt: lower + 1_000 })
      .orderBy("amount", "asc")
      .limit(LIMIT)
      .exec();
    let checksum = 2_166_136_261;
    for (const row of rows) {
      const text = `${JSON.stringify(row.id)}:${String(row.amount)};`;
      for (let index = 0; index < text.length; index += 1) {
        checksum = Math.imul(checksum ^ text.charCodeAt(index), 16_777_619);
      }
    }
    return checksum >>> 0;
  };
  const warmupRandom = lcg(20261203);
  for (let index = 0; index < warmup; index += 1) runOne(warmupRandom);
  resetRangeIndexStats();
  const random = lcg(20261203);
  let checksum = 0;
  const start = performance.now();
  for (let index = 0; index < QUERY_ITERATIONS; index += 1) {
    checksum = (checksum + runOne(random)) % 1_000_000_007;
  }
  const elapsed = performance.now() - start;
  const result = {
    relativeMs: elapsed,
    nsPerQuery: (elapsed * 1_000_000) / QUERY_ITERATIONS,
    queriesPerSecond: (QUERY_ITERATIONS * 1_000) / elapsed,
    orderedResultChecksum: checksum,
    indexedQueries: rangeIndexStats.indexedQueries,
  };
  setRangeIndexEnabled(true);
  return result;
}

type WritePhase = "updateIndexed" | "updateOther" | "insertIndexed" | "deleteIndexed";

interface WriteRun {
  readonly indexedNsPerOp: number;
  readonly plainNsPerOp: number;
  readonly indexedHits: number;
  readonly plainHits: number;
  readonly indexedFinalRowStateChecksum: number;
  readonly plainFinalRowStateChecksum: number;
}

interface WriteMeasurement {
  readonly phase: WritePhase;
  readonly indexedNsPerOp: number;
  readonly plainNsPerOp: number;
  readonly ratio: number;
  readonly operations: number;
  readonly repetitions: number;
  readonly runs: readonly WriteRun[];
}

function applyWrite(store: Store, phase: WritePhase, index: number): number {
  switch (phase) {
    case "updateIndexed":
      return store.collection.update(`o${(index * 7919) % ROWS}`, {
        amount: (index * 104_729) % 100_000,
      })
        ? 1
        : 0;
    case "updateOther":
      return store.collection.update(`o${(index * 7919) % ROWS}`, {
        note: `u${index % 23}`,
      })
        ? 1
        : 0;
    case "insertIndexed":
      store.collection.insert({
        id: `i${index}`,
        amount: (index * 104_729) % 100_000,
        note: "inserted",
      });
      return 1;
    case "deleteIndexed":
      return store.collection.delete(`o${(index * 7919) % ROWS}`) ? 1 : 0;
  }
}

function timeWrites(
  store: Store,
  phase: WritePhase,
  warmup: number,
): { readonly nsPerOp: number; readonly hits: number } {
  let checksum = 0;
  for (let index = 0; index < warmup; index += 1) {
    checksum += applyWrite(store, phase, WRITE_ITERATIONS + index);
  }
  const start = performance.now();
  for (let index = 0; index < WRITE_ITERATIONS; index += 1) {
    checksum += applyWrite(store, phase, index);
  }
  const elapsed = performance.now() - start;
  return { nsPerOp: (elapsed * 1_000_000) / WRITE_ITERATIONS, hits: checksum };
}

function finalRowStateChecksum(store: Store): number {
  let hash = 2_166_136_261;
  for (const row of store.collection.where({}).exec()) {
    for (const field of Object.keys(row).sort()) {
      const text = `${field}:${JSON.stringify(row[field])};`;
      for (let index = 0; index < text.length; index += 1) {
        hash = Math.imul(hash ^ text.charCodeAt(index), 16_777_619);
      }
    }
    hash = Math.imul(hash ^ 0x1f, 16_777_619);
  }
  return hash >>> 0;
}

function measurePhaseRun(phase: WritePhase, rows: readonly Row[]): WriteRun {
  const indexedStore = fill(rows);
  buildIndex(indexedStore);
  const plainStore = fill(rows);
  setRangeIndexEnabled(true);
  const indexed = timeWrites(indexedStore, phase, 100);
  setRangeIndexEnabled(false);
  const plain = timeWrites(plainStore, phase, 100);
  setRangeIndexEnabled(true);
  return {
    indexedNsPerOp: indexed.nsPerOp,
    plainNsPerOp: plain.nsPerOp,
    indexedHits: indexed.hits,
    plainHits: plain.hits,
    indexedFinalRowStateChecksum: finalRowStateChecksum(indexedStore),
    plainFinalRowStateChecksum: finalRowStateChecksum(plainStore),
  };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function measurePhase(phase: WritePhase, rows: readonly Row[]): WriteMeasurement {
  const runs = [
    measurePhaseRun(phase, rows),
    measurePhaseRun(phase, rows),
    measurePhaseRun(phase, rows),
  ];
  for (const run of runs) {
    if (run.indexedFinalRowStateChecksum !== run.plainFinalRowStateChecksum) {
      throw new Error(`final row-state checksums differ for ${phase}`);
    }
  }
  const indexedNsPerOp = median(runs.map((run) => run.indexedNsPerOp));
  const plainNsPerOp = median(runs.map((run) => run.plainNsPerOp));
  return {
    phase,
    indexedNsPerOp,
    plainNsPerOp,
    ratio: indexedNsPerOp / plainNsPerOp,
    operations: WRITE_ITERATIONS,
    repetitions: runs.length,
    runs,
  };
}

function forceGc(): void {
  // Node exposes gc only under --expose-gc; the benchmark requires that flag.
  const collect: (() => void) | undefined = (
    globalThis as typeof globalThis & { gc?: () => void }
  ).gc;
  if (collect === undefined) {
    throw new Error("run this benchmark with --expose-gc");
  }
  collect();
  collect();
}

interface MemoryMeasurement {
  readonly rows: number;
  readonly samples: readonly number[];
  readonly medianBytes: number;
  readonly bytesPerField: number;
  readonly bytesPerRow: number;
}

function measureMemory(rows: readonly Row[]): MemoryMeasurement {
  const store = fill(rows);
  forceGc();
  const samples: number[] = [];
  for (const field of MEMORY_FIELDS) {
    const before = process.memoryUsage().heapUsed;
    buildIndex(store, field);
    forceGc();
    const after = process.memoryUsage().heapUsed;
    const delta = after - before;
    if (delta <= 0) {
      throw new Error(
        `index memory measurement for ${field} was not positive (${delta} B); rerun the benchmark`,
      );
    }
    samples.push(delta);
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  return {
    rows: rows.length,
    samples,
    medianBytes: median,
    bytesPerField: median / rows.length,
    bytesPerRow: median / rows.length,
  };
}

interface BenchReport {
  readonly generatedAt: string;
  readonly runtime: { node: string; os: string; arch: string; cpu: string };
  readonly rows: number;
  readonly read: {
    readonly iterations: number;
    readonly limit: number;
    readonly indexed: QueryMeasurement;
    readonly fullScan: QueryMeasurement;
    readonly speedup: number;
    readonly indexedRuns: readonly QueryMeasurement[];
    readonly fullScanRuns: readonly QueryMeasurement[];
  };
  readonly write: readonly WriteMeasurement[];
  readonly memory: MemoryMeasurement;
  readonly core: {
    readonly gzipBytes: number;
    readonly budgetBytes: number;
    readonly withinBudget: boolean;
  };
}

function percent(value: number): string {
  return `${value.toFixed(2)}x`;
}

function medianQuery(runs: readonly QueryMeasurement[]): QueryMeasurement {
  return [...runs].sort((a, b) => a.nsPerQuery - b.nsPerQuery)[Math.floor(runs.length / 2)]!;
}

const rows = makeRows(ROWS, true);
const readStore = fill(rows);
buildIndex(readStore);
const indexedRuns = [
  measureQueries(readStore, true, 50),
  measureQueries(readStore, true, 20),
  measureQueries(readStore, true, 20),
];
const fullScanRuns = [
  measureQueries(readStore, false, 50),
  measureQueries(readStore, false, 20),
  measureQueries(readStore, false, 20),
];
const indexedRead = medianQuery(indexedRuns);
const fullScanRead = medianQuery(fullScanRuns);
for (const run of [...indexedRuns, ...fullScanRuns]) {
  if (run.orderedResultChecksum !== indexedRead.orderedResultChecksum) {
    throw new Error("indexed and full-scan ordered result checksums differ");
  }
}
for (const run of indexedRuns) {
  if (run.indexedQueries !== QUERY_ITERATIONS) {
    throw new Error(`indexed path ran ${run.indexedQueries} of ${QUERY_ITERATIONS} queries`);
  }
}
for (const run of fullScanRuns) {
  if (run.indexedQueries !== 0) throw new Error("full-scan run used the index");
}

const writes = (["updateIndexed", "updateOther", "insertIndexed", "deleteIndexed"] as const).map(
  (phase) => measurePhase(phase, rows),
);

const memory = measureMemory(makeMemoryRows(MEMORY_ROWS));
const sizes = await measureSizes();
const core = sizes.find((entry) => entry.implementation === "bananadb");
if (core === undefined) throw new Error("core size missing");
const coreBudgetBytes = 10_240;

const report: BenchReport = {
  generatedAt: new Date().toISOString(),
  runtime: {
    node: process.version,
    os: `${platform()} ${release()}`,
    arch: arch(),
    cpu: cpus()[0]?.model ?? "unknown",
  },
  rows: ROWS,
  read: {
    iterations: QUERY_ITERATIONS,
    limit: LIMIT,
    indexed: indexedRead,
    fullScan: fullScanRead,
    speedup: fullScanRead.nsPerQuery / indexedRead.nsPerQuery,
    indexedRuns,
    fullScanRuns,
  },
  write: writes,
  memory,
  core: {
    gzipBytes: core.gzipBytes,
    budgetBytes: coreBudgetBytes,
    withinBudget: core.gzipBytes <= coreBudgetBytes,
  },
};

const resultsDirectory = fileURLToPath(new URL("results", import.meta.url));
await mkdir(resultsDirectory, { recursive: true });
await writeFile(
  join(resultsDirectory, "range-index.json"),
  `${JSON.stringify(report, null, 2)}\n`,
);
console.log(JSON.stringify(report, null, 2));
console.log("\n| Measurement | Value |");
console.log("| --- | ---: |");
console.log(
  `| indexed range, ${ROWS} rows, limit ${LIMIT} | ` +
    `${indexedRead.nsPerQuery.toFixed(0)} ns/query ` +
    `(${percent(report.read.speedup)} faster) |`,
);
console.log(
  `| full scan, ${ROWS} rows, limit ${LIMIT} | ${fullScanRead.nsPerQuery.toFixed(0)} ns/query |`,
);
for (const write of writes) {
  console.log(
    `| ${write.phase} | ${write.indexedNsPerOp.toFixed(0)} vs ` +
      `${write.plainNsPerOp.toFixed(0)} ns/op ` +
      `(${percent(write.ratio)}, ${write.repetitions} reps) |`,
  );
}
console.log(
  `| one index, ${MEMORY_ROWS} rows | ${memory.medianBytes} B ` +
    `(${memory.bytesPerField.toFixed(1)} B/row / field) |`,
);
console.log(
  `| core gzip | ${core.gzipBytes} B of ${coreBudgetBytes} B ` +
    `(${report.core.withinBudget ? "within" : "OVER"} budget) |`,
);
