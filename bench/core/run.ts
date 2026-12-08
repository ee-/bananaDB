import {
  BENCH_SEED,
  BULK_LOAD_REPETITIONS,
  COLD_START_SAMPLES,
  ORDER_REPETITIONS,
  ORDER_ROUNDS,
  SCALES,
  SERIAL_INSERT_BATCHES,
  SERIAL_INSERT_COUNT,
  SERIAL_INSERT_REPETITIONS,
  makeRows,
  makeSerialRecords,
} from "./dataset.js";
import { IMPLEMENTATIONS, LOKIJS_VERSION } from "./implementations.js";
import {
  ReferenceStore,
  canonicalRecord,
  stateDigest,
} from "./reference.js";
import type {
  BenchImplementation,
  BenchKey,
  BenchMeta,
  BenchRecord,
  BenchRun,
  BenchStore,
  BenchSuiteResult,
  BulkLoadResult,
  BulkLoadRun,
  ColdStartResult,
  OrderBackfillResult,
  OrderRun,
  OpKindAggregate,
  PointOp,
  PointResult,
  PointRun,
  ScaleConfig,
  SerialInsertResult,
} from "./types.js";
import {
  WORKLOADS,
  makePointOps,
  type WorkloadName,
} from "./workloads.js";

export interface BenchSuiteOptions {
  readonly runtime: string;
  readonly versions: Record<string, string>;
  readonly environment?: Record<string, string>;
  // Defaults to the committed SCALES; release smoke runs pass reduced scales.
  readonly scales?: readonly ScaleConfig[];
}

const benchGlobal = globalThis as typeof globalThis & {
  __bananaBenchSink?: number;
  __bananaBenchStores?: readonly BenchStore[];
};

const POINT_THROUGHPUT_REPLAYS = 4;

interface Counter {
  checks: number;
}

interface ScaleData {
  readonly config: ScaleConfig;
  readonly rows: BenchRecord[];
  readonly pointOps: Map<WorkloadName, readonly PointOp[]>;
  readonly serial: BenchRecord[];
  readonly orderPlan: OrderPlan;
}

interface OrderPlan {
  readonly before: BenchKey[][];
  readonly updateIds: BenchKey[];
  readonly after: BenchKey[][];
  readonly finalDigest: string;
}

interface ReferencePointRun {
  readonly reads: string[];
  readonly updates: boolean[];
  readonly digest: string;
}

function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const rank = Math.max(0, Math.ceil(fraction * sorted.length) - 1);
  return sorted[Math.min(rank, sorted.length - 1)]!;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle]!;
  return (sorted[middle - 1]! + sorted[middle]!) / 2;
}

const TIMER_CALIBRATION_WARMUP = 1_000;
const TIMER_CALIBRATION_SAMPLES = 10_000;

function calibrateTimerOverhead(): number {
  for (let index = 0; index < TIMER_CALIBRATION_WARMUP; index += 1) {
    const start = performance.now();
    const end = performance.now();
    void (end - start);
  }
  const samples = new Array<number>(TIMER_CALIBRATION_SAMPLES);
  for (let index = 0; index < samples.length; index += 1) {
    const start = performance.now();
    const end = performance.now();
    samples[index] = end - start;
  }
  return median(samples);
}

// Smallest positive delta between 10,000 consecutive performance.now() pairs.
// Zero means every observed pair was quantized to 0 ms in this runtime.
function measureClockResolution(): number {
  let smallest = Number.POSITIVE_INFINITY;
  for (let index = 0; index < TIMER_CALIBRATION_SAMPLES; index += 1) {
    const start = performance.now();
    const end = performance.now();
    const delta = end - start;
    if (delta > 0 && delta < smallest) smallest = delta;
  }
  return Number.isFinite(smallest) ? smallest : 0;
}

function aggregateRuns(runs: readonly BenchRun[]): {
  medianThroughput: number;
  medianP50Ms: number;
  medianP99Ms: number;
} {
  return {
    medianThroughput: median(runs.map((run) => run.throughput)),
    medianP50Ms: median(runs.map((run) => run.p50Ms)),
    medianP99Ms: median(runs.map((run) => run.p99Ms)),
  };
}

function aggregateOpStats(
  runs: readonly PointRun[],
  kind: "reads" | "updates",
): OpKindAggregate {
  const stats = runs.map((run) => run[kind]);
  return {
    count: stats[0]?.count ?? 0,
    medianThroughput: median(stats.map((entry) => entry.throughput)),
    medianP50Ms: median(stats.map((entry) => entry.p50Ms)),
    medianP99Ms: median(stats.map((entry) => entry.p99Ms)),
  };
}

function aggregatePointRuns(runs: readonly PointRun[]): PointResult["aggregate"] {
  return {
    ...aggregateRuns(runs),
    reads: aggregateOpStats(runs, "reads"),
    updates: aggregateOpStats(runs, "updates"),
  };
}

function buildStore(implementation: BenchImplementation, rows: readonly BenchRecord[]): BenchStore {
  const store = implementation.create();
  for (const row of rows) store.insert(row);
  return store;
}

function idsOf(rows: readonly BenchRecord[]): BenchKey[] {
  return rows.map((row) => row.id);
}

function assertKeys(
  actual: readonly BenchKey[],
  expected: readonly BenchKey[],
  counter: Counter,
  label: string,
): void {
  if (actual.length !== expected.length) {
    throw new Error(`${label}: expected ${expected.length} keys, got ${actual.length}`);
  }
  for (let index = 0; index < expected.length; index += 1) {
    if (actual[index] !== expected[index]) {
      throw new Error(
        `${label}: key mismatch at ${index}; expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
      );
    }
  }
  counter.checks += 1;
}

function assertDigest(actual: string, expected: string, counter: Counter, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label}: state digest mismatch; expected ${expected}, got ${actual}`);
  }
  counter.checks += 1;
}

function assertRead(
  actual: BenchRecord | undefined,
  expected: string,
  counter: Counter,
  label: string,
): void {
  const canonical = canonicalRecord(actual);
  if (canonical !== expected) {
    throw new Error(`${label}: read mismatch; expected ${expected}, got ${canonical}`);
  }
  counter.checks += 1;
}

function updatePatch(op: PointOp) {
  if (op.patch === undefined) throw new Error("Generated update is missing a patch");
  return op.patch;
}

function referencePointRun(
  rows: readonly BenchRecord[],
  ops: readonly PointOp[],
): ReferencePointRun {
  const store = new ReferenceStore();
  for (const row of rows) store.insert(row);
  const reads = new Array<string>(ops.length);
  const updates = new Array<boolean>(ops.length);
  for (let index = 0; index < ops.length; index += 1) {
    const op = ops[index]!;
    if (op.kind === "read") {
      reads[index] = canonicalRecord(store.get(op.key));
    } else {
      updates[index] = store.update(op.key, updatePatch(op));
    }
  }
  return { reads, updates, digest: stateDigest(store.all()) };
}

function makeOrderPlan(rows: readonly BenchRecord[]): OrderPlan {
  const reference = new ReferenceStore();
  for (const row of rows) reference.insert(row);
  const before: BenchKey[][] = [];
  const updateIds: BenchKey[] = [];
  const after: BenchKey[][] = [];
  for (let round = 0; round < ORDER_ROUNDS; round += 1) {
    const current = reference.top50Pending();
    if (current.length !== 50) {
      throw new Error(`Order plan needs 50 pending rows, found ${current.length}`);
    }
    before.push(idsOf(current));
    const target = current[(round * 7) % current.length]!;
    updateIds.push(target.id);
    reference.update(target.id, { status: "done" });
    after.push(idsOf(reference.top50Pending()));
  }
  return { before, updateIds, after, finalDigest: stateDigest(reference.all()) };
}

function prepareScale(config: ScaleConfig): ScaleData {
  const rows = makeRows(config.rows);
  const pointOps = new Map<WorkloadName, readonly PointOp[]>();
  for (const workload of WORKLOADS) {
    pointOps.set(workload, makePointOps(rows, workload, config.opCount));
  }
  return {
    config,
    rows,
    pointOps,
    serial: makeSerialRecords(config.rows),
    orderPlan: makeOrderPlan(rows),
  };
}

function validatePointWorkload(
  data: ScaleData,
  workload: WorkloadName,
  implementation: BenchImplementation,
  counter: Counter,
): void {
  const ops = data.pointOps.get(workload)!;
  const reference = referencePointRun(data.rows, ops);
  const store = buildStore(implementation, data.rows);
  for (let index = 0; index < ops.length; index += 1) {
    const op = ops[index]!;
    const label = `${data.config.rows} rows ${workload} ${implementation.name} op ${index}`;
    if (op.kind === "read") {
      assertRead(store.get(op.key), reference.reads[index]!, counter, label);
    } else {
      const hit = store.update(op.key, updatePatch(op));
      if (hit !== reference.updates[index]) {
        throw new Error(`${label}: update result mismatch; expected ${reference.updates[index]}, got ${hit}`);
      }
      counter.checks += 1;
    }
  }
  assertDigest(stateDigest(store.all()), reference.digest, counter, `${data.config.rows} ${workload} ${implementation.name} final`);
}

function validateOrderWorkload(
  data: ScaleData,
  implementation: BenchImplementation,
  counter: Counter,
): void {
  const store = buildStore(implementation, data.rows);
  for (let round = 0; round < ORDER_ROUNDS; round += 1) {
    const label = `${data.config.rows} order ${implementation.name} round ${round}`;
    assertKeys(idsOf(store.top50Pending()), data.orderPlan.before[round]!, counter, `${label} before`);
    const hit = store.update(data.orderPlan.updateIds[round]!, { status: "done" });
    if (hit !== true) throw new Error(`${label}: update miss`);
    counter.checks += 1;
    assertKeys(idsOf(store.top50Pending()), data.orderPlan.after[round]!, counter, `${label} after`);
  }
  assertDigest(stateDigest(store.all()), data.orderPlan.finalDigest, counter, `${data.config.rows} order ${implementation.name} final`);
}

function validateAuxiliary(
  data: ScaleData,
  implementation: BenchImplementation,
  counter: Counter,
): void {
  const first = data.rows[0]!;
  const cold = implementation.create();
  cold.insert(first);
  assertRead(cold.get(first.id), canonicalRecord(first), counter, `${data.config.rows} cold ${implementation.name}`);

  const bulk = buildStore(implementation, data.rows);
  assertDigest(stateDigest(bulk.all()), stateDigest(data.rows), counter, `${data.config.rows} bulk ${implementation.name}`);

  const serial = buildStore(implementation, data.rows);
  for (const record of data.serial) {
    serial.insert(record);
    assertRead(serial.get(record.id), canonicalRecord(record), counter, `${data.config.rows} serial ${implementation.name}`);
  }
  assertDigest(
    stateDigest(serial.all()),
    stateDigest([...data.rows, ...data.serial]),
    counter,
    `${data.config.rows} serial ${implementation.name} final`,
  );
}

function validateScale(data: ScaleData, counter: Counter): void {
  for (const workload of WORKLOADS) {
    for (const implementation of IMPLEMENTATIONS) {
      validatePointWorkload(data, workload, implementation, counter);
    }
  }
  for (const implementation of IMPLEMENTATIONS) {
    validateOrderWorkload(data, implementation, counter);
    validateAuxiliary(data, implementation, counter);
  }
}

function timePointThroughput(store: BenchStore, ops: readonly PointOp[]): number {
  let sink = 0;
  const start = performance.now();
  for (let replay = 0; replay < POINT_THROUGHPUT_REPLAYS; replay += 1) {
    for (let index = 0; index < ops.length; index += 1) {
      const op = ops[index]!;
      if (op.kind === "read") {
        const record = store.get(op.key);
        sink += (record?.amount ?? 0);
      } else {
        const hit = store.update(op.key, updatePatch(op));
        sink += hit ? 1 : 0;
      }
    }
  }
  const elapsedMs = performance.now() - start;
  benchGlobal.__bananaBenchSink = sink;
  return elapsedMs;
}

interface PointLatencies {
  readonly all: number[];
  readonly reads: number[];
  readonly updates: number[];
}

function timePointLatencies(store: BenchStore, ops: readonly PointOp[]): PointLatencies {
  const all = new Array<number>(ops.length);
  const reads: number[] = [];
  const updates: number[] = [];
  let sink = 0;
  for (let index = 0; index < ops.length; index += 1) {
    const op = ops[index]!;
    let record: BenchRecord | undefined;
    let hit = false;
    const start = performance.now();
    if (op.kind === "read") record = store.get(op.key);
    else hit = store.update(op.key, updatePatch(op));
    const latency = performance.now() - start;
    sink += (record?.amount ?? 0);
    sink += hit ? 1 : 0;
    all[index] = latency;
    if (op.kind === "read") reads.push(latency);
    else updates.push(latency);
  }
  benchGlobal.__bananaBenchSink = sink;
  return { all, reads, updates };
}

function timePointRun(
  throughputStore: BenchStore,
  latencyStore: BenchStore,
  ops: readonly PointOp[],
): PointRun {
  const elapsedMs = timePointThroughput(throughputStore, ops);
  const latencies = timePointLatencies(latencyStore, ops);
  benchGlobal.__bananaBenchStores = [throughputStore, latencyStore];
  const seconds = elapsedMs / 1000;
  const throughputOperations = ops.length * POINT_THROUGHPUT_REPLAYS;
  return {
    operations: ops.length,
    elapsedMs,
    throughput: throughputOperations / seconds,
    p50Ms: percentile(latencies.all, 0.5),
    p99Ms: percentile(latencies.all, 0.99),
    reads: {
      count: latencies.reads.length,
      throughput: (latencies.reads.length * POINT_THROUGHPUT_REPLAYS) / seconds,
      p50Ms: percentile(latencies.reads, 0.5),
      p99Ms: percentile(latencies.reads, 0.99),
    },
    updates: {
      count: latencies.updates.length,
      throughput: (latencies.updates.length * POINT_THROUGHPUT_REPLAYS) / seconds,
      p50Ms: percentile(latencies.updates, 0.5),
      p99Ms: percentile(latencies.updates, 0.99),
    },
  };
}

function timePointWorkload(
  data: ScaleData,
  workload: WorkloadName,
): PointResult[] {
  const ops = data.pointOps.get(workload)!;
  const warmupOps = ops.slice(0, Math.min(data.config.warmupOps, ops.length));
  const results: PointResult[] = [];
  for (const implementation of IMPLEMENTATIONS) {
    const warmup = buildStore(implementation, data.rows);
    for (const op of warmupOps) {
      if (op.kind === "read") warmup.get(op.key);
      else warmup.update(op.key, updatePatch(op));
    }
    const runs: PointRun[] = [];
    for (let repetition = 0; repetition < data.config.repetitions; repetition += 1) {
      const throughputStore = buildStore(implementation, data.rows);
      const latencyStore = buildStore(implementation, data.rows);
      runs.push(timePointRun(throughputStore, latencyStore, ops));
    }
    results.push({
      scale: data.config.rows,
      workload,
      implementation: implementation.name,
      runs,
      aggregate: aggregatePointRuns(runs),
    });
  }
  return results;
}

function timeColdStart(data: ScaleData): ColdStartResult[] {
  const first = data.rows[0]!;
  const results: ColdStartResult[] = [];
  for (const implementation of IMPLEMENTATIONS) {
    const samples: number[] = [];
    for (let sample = 0; sample < COLD_START_SAMPLES; sample += 1) {
      const start = performance.now();
      const store = implementation.create();
      store.insert(first);
      store.get(first.id);
      samples.push(performance.now() - start);
    }
    results.push({
      scale: data.config.rows,
      implementation: implementation.name,
      samples: samples.length,
      meanMs: samples.reduce((total, value) => total + value, 0) / samples.length,
      p50Ms: percentile(samples, 0.5),
      p99Ms: percentile(samples, 0.99),
      minMs: Math.min(...samples),
      maxMs: Math.max(...samples),
    });
  }
  return results;
}

function timeBulkLoad(data: ScaleData): BulkLoadResult[] {
  const results: BulkLoadResult[] = [];
  for (const implementation of IMPLEMENTATIONS) {
    buildStore(implementation, data.rows);
    const runs: BulkLoadRun[] = [];
    for (let repetition = 0; repetition < BULK_LOAD_REPETITIONS; repetition += 1) {
      const throughputStore = implementation.create();
      const start = performance.now();
      for (let index = 0; index < data.rows.length; index += 1) throughputStore.insert(data.rows[index]!);
      const elapsedMs = performance.now() - start;

      const latencyStore = implementation.create();
      const latencies = new Array<number>(data.rows.length);
      for (let index = 0; index < data.rows.length; index += 1) {
        const opStart = performance.now();
        latencyStore.insert(data.rows[index]!);
        latencies[index] = performance.now() - opStart;
      }
      benchGlobal.__bananaBenchStores = [throughputStore, latencyStore];
      runs.push({
        rows: data.rows.length,
        elapsedMs,
        throughput: data.rows.length / (elapsedMs / 1000),
        p50Ms: percentile(latencies, 0.5),
        p99Ms: percentile(latencies, 0.99),
      });
    }
    results.push({
      scale: data.config.rows,
      implementation: implementation.name,
      runs,
      aggregate: {
        medianThroughput: median(runs.map((run) => run.throughput)),
        medianP50Ms: median(runs.map((run) => run.p50Ms)),
        medianP99Ms: median(runs.map((run) => run.p99Ms)),
      },
    });
  }
  return results;
}

const SERIAL_THROUGHPUT_STORES = 8;

function timeSerialInserts(data: ScaleData): SerialInsertResult[] {
  const results: SerialInsertResult[] = [];
  for (const implementation of IMPLEMENTATIONS) {
    const warmup = buildStore(implementation, data.rows);
    for (const record of data.serial) warmup.insert(record);
    const runs: BenchRun[] = [];
    for (let repetition = 0; repetition < SERIAL_INSERT_REPETITIONS; repetition += 1) {
      benchGlobal.__bananaBenchStores = [];
      const throughputStores = new Array<BenchStore>(SERIAL_THROUGHPUT_STORES);
      for (let index = 0; index < throughputStores.length; index += 1) {
        throughputStores[index] = buildStore(implementation, data.rows);
      }
      const throughputOperations = SERIAL_THROUGHPUT_STORES * data.serial.length;
      const start = performance.now();
      for (let storeIndex = 0; storeIndex < throughputStores.length; storeIndex += 1) {
        const store = throughputStores[storeIndex]!;
        for (let index = 0; index < data.serial.length; index += 1) {
          store.insert(data.serial[index]!);
        }
      }
      const elapsedMs = performance.now() - start;
      benchGlobal.__bananaBenchStores = throughputStores;

      const latencyStore = buildStore(implementation, data.rows);
      const latencies = new Array<number>(data.serial.length);
      for (let index = 0; index < data.serial.length; index += 1) {
        const opStart = performance.now();
        latencyStore.insert(data.serial[index]!);
        latencies[index] = performance.now() - opStart;
      }
      benchGlobal.__bananaBenchStores = [...throughputStores, latencyStore];
      runs.push({
        operations: throughputOperations,
        elapsedMs,
        throughput: throughputOperations / (elapsedMs / 1000),
        p50Ms: percentile(latencies, 0.5),
        p99Ms: percentile(latencies, 0.99),
      });
    }
    results.push({
      scale: data.config.rows,
      implementation: implementation.name,
      inserts: SERIAL_INSERT_COUNT,
      batches: SERIAL_INSERT_BATCHES,
      runs,
      aggregate: aggregateRuns(runs),
    });
  }
  return results;
}

function timeOrderBackfill(data: ScaleData): OrderBackfillResult[] {
  const results: OrderBackfillResult[] = [];
  for (const implementation of IMPLEMENTATIONS) {
    const warmup = buildStore(implementation, data.rows);
    for (let round = 0; round < ORDER_ROUNDS; round += 1) {
      warmup.top50Pending();
      warmup.update(data.orderPlan.updateIds[round]!, { status: "done" });
    }
    const runs: OrderRun[] = [];
    for (let repetition = 0; repetition < ORDER_REPETITIONS; repetition += 1) {
      const store = buildStore(implementation, data.rows);
      const roundTimes: number[] = [];
      for (let round = 0; round < ORDER_ROUNDS; round += 1) {
        const before = store.top50Pending();
        assertKeys(
          idsOf(before),
          data.orderPlan.before[round]!,
          { checks: 0 },
          `${data.config.rows} order timed ${implementation.name} round ${round} before`,
        );
        const start = performance.now();
        const hit = store.update(data.orderPlan.updateIds[round]!, { status: "done" });
        const after = store.top50Pending();
        const elapsed = performance.now() - start;
        if (hit !== true) {
          throw new Error(`${data.config.rows} order timed ${implementation.name} round ${round}: update miss`);
        }
        assertKeys(
          idsOf(after),
          data.orderPlan.after[round]!,
          { checks: 0 },
          `${data.config.rows} order timed ${implementation.name} round ${round} after`,
        );
        roundTimes.push(elapsed);
      }
      const elapsedMs = roundTimes.reduce((total, value) => total + value, 0);
      runs.push({
        rounds: ORDER_ROUNDS,
        elapsedMs,
        p50RoundMs: percentile(roundTimes, 0.5),
        p99RoundMs: percentile(roundTimes, 0.99),
        validated: true,
      });
    }
    results.push({
      scale: data.config.rows,
      implementation: implementation.name,
      rounds: ORDER_ROUNDS,
      runs,
      aggregate: {
        medianElapsedMs: median(runs.map((run) => run.elapsedMs)),
        medianP50RoundMs: median(runs.map((run) => run.p50RoundMs)),
        medianP99RoundMs: median(runs.map((run) => run.p99RoundMs)),
      },
    });
  }
  return results;
}

export function runBenchSuite(options: BenchSuiteOptions): BenchSuiteResult {
  const counter: Counter = { checks: 0 };
  const pointWorkloads: PointResult[] = [];
  const coldStart: ColdStartResult[] = [];
  const bulkLoad: BulkLoadResult[] = [];
  const serialInsert: SerialInsertResult[] = [];
  const orderBackfill: OrderBackfillResult[] = [];
  const timerOverheadMs = calibrateTimerOverhead();
  const clockResolutionMs = measureClockResolution();

  const scales = options.scales ?? SCALES;
  for (const config of scales) {
    const data = prepareScale(config);
    validateScale(data, counter);

    for (const workload of WORKLOADS) {
      pointWorkloads.push(...timePointWorkload(data, workload));
    }
    coldStart.push(...timeColdStart(data));
    bulkLoad.push(...timeBulkLoad(data));
    serialInsert.push(...timeSerialInserts(data));
    orderBackfill.push(...timeOrderBackfill(data));
  }

  const meta: BenchMeta = {
    suite: "bananadb-v0.1-bench",
    runtime: options.runtime,
    versions: { ...options.versions, lokijs: LOKIJS_VERSION },
    environment: options.environment ?? {},
    seed: BENCH_SEED,
    pointThroughputReplays: POINT_THROUGHPUT_REPLAYS,
    scales: scales.map((scale) => ({ ...scale })),
    coldStartSamples: COLD_START_SAMPLES,
    bulkLoadRepetitions: BULK_LOAD_REPETITIONS,
    serialInsertRepetitions: SERIAL_INSERT_REPETITIONS,
    serialInsertCount: SERIAL_INSERT_COUNT,
    serialInsertBatches: SERIAL_INSERT_BATCHES,
    serialThroughputStores: SERIAL_THROUGHPUT_STORES,
    orderRounds: ORDER_ROUNDS,
    orderRepetitions: ORDER_REPETITIONS,
    percentileMethod: "nearest-rank",
    clock: "performance.now()",
    timerOverheadMs,
    clockResolutionMs,
    validation: {
      ok: true,
      checks: counter.checks,
      method:
        "Whole workload per workload/implementation against an independent Map reference: read values, update hits, top-50 key arrays, and sorted state digests; run before timing.",
    },
    caveats: [
      "Native baseline is a raw Map/array: no validation, reads return stored references, and updates replace records; it is not API-equivalent.",
      "bananaDB uses the public API, including insert/update validation and boundary copies.",
      `LokiJS ${LOKIJS_VERSION} uses in-memory collections with indices [\"id\"], clone:true, and disableMeta:true; reads and top-50 queries clone documents and projected fields exclude $loki.`,
      "Point workloads exclude dataset construction; point, bulk-load, and serial-insert repetitions use separate fresh stores for the throughput and latency passes, both starting from the same initial dataset and replaying the same operations. Every timed repetition discards one warmup run; cold-start samples are fresh by design and have no warmup.",
      "The serial-insert workload inserts 50 records per batch and repeats that batch 50 times per timed run to exceed browser timer resolution; throughput is per insert.",
      "Order-backfill round timings cover only the update and the post-update top-50 re-query; the pre-update top-50 fetch/validation and post-timing assertions run outside the timer, and setup dataset loads are excluded.",
      "80% of point operations select keys from the hot 20% of rows; 20% select cold keys.",
      "Throughput passes wrap the entire operation loop in one performance.now() pair, so throughput contains no per-operation timers. Point throughput replays each workload 4 times on the same fresh store; read/update counts remain one replay, and rates use the replayed count over the single elapsed time. Latency passes replay the operation sequence once with per-operation performance.now() pairs; p50/p99 and per-type counts come from that pass. Aggregates are medians across repetitions.",
      "Throughput loops consume read/update results into a numeric sink and retain timed stores on globalThis so the JIT cannot eliminate operations; sink and retention overhead are included in throughput. Latency passes consume results outside the timed region.",
      "Serial-insert throughput prebuilds 8 dataset-loaded fresh stores outside the timer, then times one loop that inserts the 2,500 serial records into each store (20,000 inserts total). The serial latency pass replays 2,500 inserts on one fresh loaded store.",
      "Timer-pair overhead is calibrated before timing as the median of empty performance.now() pairs after a warmup and reported as timerOverheadMs.",
      "Clock resolution is the smallest positive delta observed across 10,000 consecutive performance.now() pairs and is reported as clockResolutionMs; 0 means every observed pair was quantized to 0 ms.",
      "Chromium's performance.now() resolution can quantize sub-resolution operations to 0 ms; zero p50/p99 entries are measured values, while throughput uses a separately timed operation loop.",
      "Node and Chromium ran sequentially on the same host; absolute values are machine-specific.",
    ],
  };

  return {
    meta,
    pointWorkloads,
    coldStart,
    bulkLoad,
    serialInsert,
    orderBackfill,
  };
}

