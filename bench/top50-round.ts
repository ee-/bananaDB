import { writeFile } from "node:fs/promises";
import { arch, cpus, platform, release } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";
import type { Collection, Key, Query } from "../src/index.js";
import { machineSnapshot, type MachineSnapshot } from "./machine.js";

// One fresh OS process per round. Invoked by bench/top50.ts.
// All timings cover one in-memory update through synchronous delivery.
// Validation runs outside the timed interval.

type Row = {
  readonly id: Key;
  status: string;
  amount: number;
  m25: boolean;
  m50: boolean;
  m75: boolean;
};

const ROWS = 100_000;
const LIMIT = 50;
const GATE_WARMUP = 100;
const GATE_UPDATES = 1_000;
const COMPARE_WARMUP = 50;
const FULL_UPDATES = 300;
const MULTI_UPDATES = 300;
const RATE_UPDATES = 300;
const RANDOM_UPDATES = 300;
const VALIDATE_EVERY = 10;
const MODEL_EVERY = 50;

const round = Number(process.argv[2] ?? "1");
const out = process.env.BANANADB_TOP50_OUT;
if (out === undefined) throw new Error("BANANADB_TOP50_OUT is required");

const entryPath = process.env.BANANADB_TOP50_ENTRY;
if (entryPath === undefined) throw new Error("BANANADB_TOP50_ENTRY is required");
const entry = pathToFileURL(entryPath);
const { createDb }: typeof import("../src/index.js") = await import(entry.href);
const { setRangeIndexEnabled }: typeof import("../src/range-index.js") =
  await import(new URL("./range-index.js", entry).href);
const { topKStats }: typeof import("../src/top-k.js") =
  await import(new URL("./top-k.js", entry).href);

const machineStart = machineSnapshot([process.pid]);

interface Capture {
  latest: Row[] | undefined;
  deliveries: number;
  lastAt: number;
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

function makeRow(index: number): Row {
  return {
    id: `o${index}`,
    status: index % 2 === 0 ? "pending" : "done",
    amount: (index * 2_654_435_761) % 1_000,
    m25: index % 4 === 0,
    m50: index % 2 === 0,
    m75: index % 4 !== 0,
  };
}

function deepEqual(a: unknown, b: unknown): boolean {
  return isDeepStrictEqual(a, b);
}

function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.max(0, Math.ceil(fraction * sorted.length) - 1);
  return sorted[index]!;
}

function summarize(
  latencies: number[],
  updates: number,
  warmup: number,
  subscribers: number,
  validated: number,
  modelValidated: number,
): LoopResult {
  const sorted = [...latencies].sort((a, b) => a - b);
  const total = latencies.reduce((sum, value) => sum + value, 0);
  return {
    updates,
    warmup,
    subscribers,
    latenciesMs: latencies,
    p50Ms: percentile(sorted, 0.5),
    p99Ms: percentile(sorted, 0.99),
    minMs: sorted[0] ?? 0,
    maxMs: sorted.at(-1) ?? 0,
    throughputPerSec: total > 0 ? updates / (total / 1_000) : 0,
    validated,
    modelValidated,
  };
}

function compareRows(a: Row, b: Row): number {
  if (a.amount !== b.amount) return b.amount - a.amount;
  const left = String(a.id);
  const right = String(b.id);
  return left < right ? -1 : left > right ? 1 : 0;
}

function modelTop(
  model: ReadonlyMap<Key, Row>,
  predicate: (row: Row) => boolean,
): Row[] {
  const rows: Row[] = [];
  for (const row of model.values()) {
    if (predicate(row)) rows.push({ ...row });
  }
  rows.sort(compareRows);
  return rows.slice(0, LIMIT);
}

function buildQuery(
  orders: Collection<Row>,
  predicate: "status" | "m25" | "m50" | "m75",
): Query<Row> {
  const conditions = (
    predicate === "status" ? { status: "pending" } : { [predicate]: true }
  ) as Partial<Row>;
  return orders.where(conditions).orderBy("amount", "desc").limit(LIMIT);
}

type Predicate = (row: Row) => boolean;

function predicateFor(kind: "status" | "m25" | "m50" | "m75"): Predicate {
  switch (kind) {
    case "status":
      return (row) => row.status === "pending";
    case "m25":
      return (row) => row.m25;
    case "m50":
      return (row) => row.m50;
    case "m75":
      return (row) => row.m75;
  }
}

function subscribe(
  query: Query<Row>,
  subscribers: number,
): { captures: Capture[]; unsubscribe: () => void } {
  const captures: Capture[] = Array.from({ length: subscribers }, () => ({
    latest: undefined,
    deliveries: 0,
    lastAt: 0,
  }));
  const unsubs = captures.map((capture) =>
    query.subscribe((rows) => {
      capture.latest = rows;
      capture.deliveries += 1;
      capture.lastAt = performance.now();
    }),
  );
  if (captures.some((capture) => capture.latest === undefined)) {
    throw new Error("initial subscription delivery missing");
  }
  return {
    captures,
    unsubscribe: () => {
      for (const unsubscribe of unsubs) unsubscribe();
    },
  };
}

function runUpdates(options: {
  readonly orders: Collection<Row>;
  readonly query: Query<Row>;
  readonly captures: readonly Capture[];
  readonly model: Map<Key, Row>;
  readonly predicate: Predicate;
  readonly updates: number;
  readonly warmup: number;
  readonly validateEvery: number;
  readonly modelEvery: number;
  readonly validateWithFullScan?: boolean;
}): LoopResult {
  const {
    orders,
    query,
    captures,
    model,
    predicate,
    updates,
    warmup,
    validateEvery,
    modelEvery,
    validateWithFullScan,
  } = options;
  let latest = captures[0]!.latest;
  if (latest === undefined || latest.length === 0) {
    throw new Error("cannot run updates without a top-K result");
  }

  const latencies: number[] = [];
  let validated = 0;
  let modelValidated = 0;

  for (let step = -warmup; step < updates; step += 1) {
    const target = latest[(step + warmup) % latest.length]!;
    const current = target.amount;
    const next = (current + 1 + (Math.abs(step) % 97)) % 1_000_000;
    const beforeDeliveries = captures.map((capture) => capture.deliveries);
    const start = performance.now();
    const hit = orders.update(target.id, { amount: next });
    const end = Math.max(...captures.map((capture) => capture.lastAt));
    if (!hit) throw new Error(`update missed target ${String(target.id)}`);
    if (!(end >= start)) throw new Error(`no delivery for ${String(target.id)}`);
    for (let index = 0; index < captures.length; index += 1) {
      if (captures[index]!.deliveries !== beforeDeliveries[index]! + 1) {
        throw new Error(
          `subscriber ${index} delivery count changed by more than one`,
        );
      }
    }

    const modelRow = model.get(target.id);
    if (modelRow === undefined) throw new Error("target missing from model");
    model.set(target.id, { ...modelRow, amount: next });
    latest = captures[0]!.latest;
    if (latest === undefined) throw new Error("delivery lost latest rows");

    if (step < 0) continue;
    latencies.push(end - start);
    const count = step + 1;

    if (count % validateEvery === 0 || count === updates) {
      if (validateWithFullScan) setRangeIndexEnabled(false);
      let expected: Row[];
      try {
        expected = query.exec();
      } finally {
        if (validateWithFullScan) setRangeIndexEnabled(true);
      }
      for (let index = 0; index < captures.length; index += 1) {
        if (!deepEqual(captures[index]!.latest, expected)) {
          throw new Error(
            `subscriber ${index} diverged from full re-execution at update ${count}`,
          );
        }
      }
      validated += 1;
    }

    if (count % modelEvery === 0 || count === updates) {
      const expected = modelTop(model, predicate);
      if (!deepEqual(captures[0]!.latest, expected)) {
        throw new Error(`incremental result diverged from model at update ${count}`);
      }
      modelValidated += 1;
    }
  }

  return summarize(
    latencies,
    updates,
    warmup,
    captures.length,
    validated,
    modelValidated,
  );
}

/**
 * Arbitrary-amount, random-target write trace. Unlike the spec gate trace,
 * which updates current top rows at the descending index tail, this trace
 * updates random rows to arbitrary amounts, exercising sorted-array splices
 * in the middle and head. Latency covers the synchronous update/commit and any
 * notification; it is write-cost evidence, not an ordered top-K comparison.
 */
function runRandomWrites(options: {
  readonly orders: Collection<Row>;
  readonly query: Query<Row>;
  readonly model: Map<Key, Row>;
  readonly ids: readonly Key[];
  readonly updates: number;
  readonly warmup: number;
}): { readonly result: LoopResult; readonly deliveries: number } {
  const { orders, query, model, ids, updates, warmup } = options;
  const subscription = subscribe(query, 1);
  const capture = subscription.captures[0]!;
  const latencies: number[] = [];
  let deliveries = 0;

  let state = (0x9e3779b9 ^ (round * 0x85ebca6b)) >>> 0;
  const random = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };

  for (let step = -warmup; step < updates; step += 1) {
    const id = ids[Math.floor(random() * ids.length)]!;
    const current = model.get(id);
    if (current === undefined) throw new Error(`random target ${String(id)} missing`);
    let next = Math.floor(random() * 1_000);
    if (next === current.amount) next = (next + 1) % 1_000;
    const beforeDeliveries = capture.deliveries;
    const start = performance.now();
    const hit = orders.update(id, { amount: next });
    const end = performance.now();
    if (!hit) throw new Error(`random update missed target ${String(id)}`);
    model.set(id, { ...current, amount: next });
    if (step >= 0) {
      latencies.push(end - start);
      deliveries += capture.deliveries - beforeDeliveries;
    }
  }

  const expected = query.exec();
  if (!deepEqual(capture.latest, expected)) {
    throw new Error("random-target write trace diverged from full re-execution");
  }
  subscription.unsubscribe();

  return {
    result: summarize(latencies, updates, warmup, 1, 0, 0),
    deliveries,
  };
}

function gcHeapBytes(): number | null {
  const collect = (globalThis as { gc?: () => void }).gc;
  if (typeof collect !== "function") return null;
  collect();
  collect();
  return process.memoryUsage().heapUsed;
}

const fillStart = performance.now();
const db = createDb();
const orders = db.createCollection<Row>("orders");
const model = new Map<Key, Row>();
for (let index = 0; index < ROWS; index += 1) {
  const row = makeRow(index);
  orders.insert(row);
  model.set(row.id, row);
}
const fillMs = performance.now() - fillStart;

const retainedBaseBytes = gcHeapBytes();

const gateQuery = buildQuery(orders, "status");
const gateSubscription = subscribe(gateQuery, 1);
const coldStartMs = performance.now() - fillStart;
const retainedSubscribedBytes = gcHeapBytes();

const gate = runUpdates({
  orders,
  query: gateQuery,
  captures: gateSubscription.captures,
  model,
  predicate: predicateFor("status"),
  updates: GATE_UPDATES,
  warmup: GATE_WARMUP,
  validateEvery: 1,
  modelEvery: 1,
  validateWithFullScan: true,
});
gateSubscription.unsubscribe();

setRangeIndexEnabled(false);
const fullQuery = buildQuery(orders, "status");
const fullSubscription = subscribe(fullQuery, 1);
const fullReexec = runUpdates({
  orders,
  query: fullQuery,
  captures: fullSubscription.captures,
  model,
  predicate: predicateFor("status"),
  updates: FULL_UPDATES,
  warmup: COMPARE_WARMUP,
  validateEvery: 50,
  modelEvery: 100,
});
fullSubscription.unsubscribe();
setRangeIndexEnabled(true);

const multipleQuery = buildQuery(orders, "status");
const multipleSubscription = subscribe(multipleQuery, 5);
const multipleSubscribers = runUpdates({
  orders,
  query: multipleQuery,
  captures: multipleSubscription.captures,
  model,
  predicate: predicateFor("status"),
  updates: MULTI_UPDATES,
  warmup: COMPARE_WARMUP,
  validateEvery: VALIDATE_EVERY,
  modelEvery: MODEL_EVERY,
});
multipleSubscription.unsubscribe();

const matchRates = [
  { rate: 25, kind: "m25" as const },
  { rate: 50, kind: "m50" as const },
  { rate: 75, kind: "m75" as const },
].map(({ rate, kind }) => {
  const query = buildQuery(orders, kind);
  const subscription = subscribe(query, 1);
  const result = runUpdates({
    orders,
    query,
    captures: subscription.captures,
    model,
    predicate: predicateFor(kind),
    updates: RATE_UPDATES,
    warmup: COMPARE_WARMUP,
    validateEvery: VALIDATE_EVERY,
    modelEvery: MODEL_EVERY,
  });
  subscription.unsubscribe();
  return { rate, result };
});

const randomWriteRebuildsBefore = topKStats.rebuilds;
const randomWrites = runRandomWrites({
  orders,
  query: buildQuery(orders, "status"),
  model,
  ids: [...model.keys()],
  updates: RANDOM_UPDATES,
  warmup: COMPARE_WARMUP,
});
const randomWriteRebuilds = topKStats.rebuilds - randomWriteRebuildsBefore;

const unorderedIterations = 1_000;
const unorderedLatencies: number[] = [];
for (let iteration = 0; iteration < unorderedIterations; iteration += 1) {
  const start = performance.now();
  let matched = 0;
  for (const row of model.values()) {
    if (row.status === "pending") {
      matched += 1;
      if (matched === LIMIT) break;
    }
  }
  if (matched !== LIMIT) throw new Error("unordered early-stop scan found too few rows");
  unorderedLatencies.push(performance.now() - start);
}
const unorderedSorted = [...unorderedLatencies].sort((a, b) => a - b);
const unorderedLimitEarlyStop = {
  iterations: unorderedIterations,
  p50Ms: percentile(unorderedSorted, 0.5),
  p99Ms: percentile(unorderedSorted, 0.99),
  meanMs:
    unorderedLatencies.reduce((sum, value) => sum + value, 0) /
    unorderedIterations,
};

const machineEnd = machineSnapshot([process.pid]);
const report: RoundReport = {
  round,
  environment: {
    node: process.version,
    os: `${platform()} ${release()}`,
    arch: arch(),
    cpu: cpus()[0]?.model ?? "unknown",
  },
  runtime: {
    node: process.versions.node,
    v8: process.versions.v8,
    platform: platform(),
    release: release(),
    arch: arch(),
  },
  machine: {
    start: machineStart,
    end: machineEnd,
  },
  seed: 20261202,
  rows: ROWS,
  limit: LIMIT,
  fillMs,
  coldStartMs,
  retainedBaseBytes,
  retainedSubscribedBytes,
  gate,
  fullReexec,
  multipleSubscribers,
  randomWrites: randomWrites.result,
  randomWriteDeliveries: randomWrites.deliveries,
  randomWriteRebuilds,
  matchRates,
  unorderedLimitEarlyStop,
  topKStats: {
    plans: topKStats.plans,
    updates: topKStats.updates,
    rebuilds: topKStats.rebuilds,
    fallbacks: topKStats.fallbacks,
  },
};

await writeFile(out, `${JSON.stringify(report, null, 2)}\n`);
