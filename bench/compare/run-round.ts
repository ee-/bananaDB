import { writeFile } from "node:fs/promises";
import { arch, cpus, platform, release } from "node:os";
import {
  LIMIT,
  makeRows,
  modelTop,
  ROWS,
  UPDATES,
  verifyTop,
  WARMUP,
  type BenchRow,
  type CompareAdapter,
  type TopEntry,
} from "./shared.js";
import { createBananaAdapter } from "./adapters/bananadb.js";
import { createNativeMapAdapter } from "./adapters/native-map.js";
import { createNativeMapSortedAdapter } from "./adapters/native-map-sorted.js";
import { createTinyBaseAdapter } from "./adapters/tinybase.js";
import { createLokiAdapter } from "./adapters/lokijs.js";
import { createRxDbAdapter } from "./adapters/rxdb.js";

function createAdapter(name: string): CompareAdapter {
  switch (name) {
    case "bananadb":
      return createBananaAdapter();
    case "native-map":
      return createNativeMapAdapter();
    case "native-map-sorted":
      return createNativeMapSortedAdapter();
    case "tinybase":
      return createTinyBaseAdapter();
    case "lokijs":
      return createLokiAdapter();
    case "rxdb":
      return createRxDbAdapter();
    default:
      throw new Error(`Unknown adapter: ${name}`);
  }
}

function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.ceil(fraction * sorted.length) - 1);
  return sorted[idx]!;
}

function heapAfterGc(): number | null {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (typeof gc !== "function") return null;
  gc();
  gc();
  return process.memoryUsage().heapUsed;
}

const adapterName = process.argv[2];
const round = Number(process.argv[3] ?? "1");
const outPath = process.env.BANANADB_COMPARE_OUT;
if (!adapterName || !outPath) {
  throw new Error("Usage: run-round.ts <adapter> <round> with BANANADB_COMPARE_OUT");
}

const adapter = createAdapter(adapterName);
const rows = makeRows(ROWS);
const model = new Map<string, BenchRow>();
for (const row of rows) {
  model.set(row.id, { ...row });
}

let latest: readonly TopEntry[] | undefined;
let deliveries = 0;
let lastAt = 0;

const heapBefore = heapAfterGc();

const coldStartBegin = performance.now();
await adapter.setup(rows, (top) => {
  latest = top;
  deliveries += 1;
  lastAt = performance.now();
});
const coldStartMs = performance.now() - coldStartBegin;

const heapAfter = heapAfterGc();
const retainedHeapBytes =
  heapBefore !== null && heapAfter !== null ? Math.max(0, heapAfter - heapBefore) : null;

if (latest === undefined || latest.length !== Math.min(LIMIT, Math.ceil(ROWS / 2))) {
  throw new Error(`${adapterName}: initial delivery missing or wrong length`);
}

const strictTieOrder = adapterName !== "tinybase";
verifyTop(latest, modelTop(model), model, strictTieOrder);

const latencies: number[] = [];
let verified = 0;
const verifyEvery = Math.max(1, Math.floor(UPDATES / 10));

for (let step = -WARMUP; step < UPDATES; step += 1) {
  const target = latest[(step + WARMUP) % latest.length]!;
  const next = (target.amount + 1 + (Math.abs(step) % 97)) % 1_000_000;
  const prevDeliveries = deliveries;

  const start = performance.now();
  await adapter.update(target.id, next);
  const end = lastAt >= start ? lastAt : performance.now();

  if (deliveries === prevDeliveries) {
    throw new Error(
      `${adapterName}: no subscriber delivery at step ${step} for ${target.id} (${target.amount} -> ${next})`,
    );
  }

  const prevModel = model.get(target.id)!;
  model.set(target.id, { ...prevModel, amount: next });

  if (step < 0) continue;
  latencies.push(end - start);

  const count = step + 1;
  if (count % verifyEvery === 0 || count === UPDATES) {
    verifyTop(latest, modelTop(model), model, strictTieOrder);
    verified += 1;
  }
}

await adapter.teardown?.();

const sorted = [...latencies].sort((a, b) => a - b);
const totalMs = latencies.reduce((sum, v) => sum + v, 0);

const report = {
  adapter: adapter.name,
  label: adapter.label,
  model: adapter.model,
  version: adapter.version,
  round,
  rows: ROWS,
  limit: LIMIT,
  warmup: WARMUP,
  updates: UPDATES,
  coldStartMs,
  retainedHeapBytes,
  p50Ms: percentile(sorted, 0.5),
  p99Ms: percentile(sorted, 0.99),
  minMs: sorted[0] ?? 0,
  maxMs: sorted.at(-1) ?? 0,
  throughputPerSec: totalMs > 0 ? UPDATES / (totalMs / 1_000) : 0,
  verified,
  environment: {
    node: process.version,
    v8: process.versions.v8,
    os: `${platform()} ${release()}`,
    arch: arch(),
    cpu: cpus()[0]?.model ?? "unknown",
  },
};

await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
