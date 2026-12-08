import { BananaStore } from "./implementations.js";
import { makeRows } from "./dataset.js";
import type { BenchRecord } from "./types.js";

// Retained memory of a fully loaded bananaDB store, measured as the change in live heap
// after forced GC. Node: heapUsed after global.gc(). Browser: CDP HeapProfiler.collectGarbage
// + Runtime.getHeapUsage (usedSize), supplied by the browser driver via `measure`.
export interface RetainedScale {
  readonly scale: number;
  readonly baselineBytes: number;
  readonly loadedBytes: number;
  readonly retainedBytes: number;
  readonly method: "node-heapUsed-forced-gc" | "cdp-heapUsage-forced-gc";
}

const retainedGlobal = globalThis as typeof globalThis & {
  __bananadbRetainedStore?: BananaStore;
};

export function retainedNodeScale(rows: number): RetainedScale {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (typeof gc !== "function") throw new Error("retained memory requires node --expose-gc");
  const used = (): number => {
    gc();
    gc();
    return process.memoryUsage().heapUsed;
  };
  const baselineBytes = used();
  const store = new BananaStore();
  // The store is reachable through globalThis until after the loaded GC read; a local
  // reference followed by `void store` is not enough, because V8 may collect the store
  // before the forced GC if it sees no later use. makeRows returns an array, so that
  // temporary dataset is explicitly released before the loaded measurement.
  retainedGlobal.__bananadbRetainedStore = store;
  let records: BenchRecord[] | undefined = makeRows(rows);
  for (const row of records) store.insert(row);
  records = undefined;
  const loadedBytes = used();
  delete retainedGlobal.__bananadbRetainedStore;
  const retainedBytes = loadedBytes - baselineBytes;
  return { scale: rows, baselineBytes, loadedBytes, retainedBytes, method: "node-heapUsed-forced-gc" };
}

// Coarse guard against a regression where the store is collected before measurement:
// a 10k-row store is multiple MB, and 100k rows must retain more than 10k rows.
export function assertRetainedScales(retained: readonly RetainedScale[]): void {
  if (retained.length === 0) return;
  const sorted = [...retained].sort((a, b) => a.scale - b.scale);
  const smallest = sorted[0]!;
  const largest = sorted[sorted.length - 1]!;
  if (largest.retainedBytes < 1_000_000) {
    throw new Error(
      `retained memory at ${largest.scale} rows is ${largest.retainedBytes} bytes, expected over 1 MB; the store was probably collected before measurement`,
    );
  }
  if (sorted.length > 1 && largest.retainedBytes <= smallest.retainedBytes) {
    throw new Error(
      `retained memory did not grow with rows: ${smallest.scale} rows = ${smallest.retainedBytes} bytes, ${largest.scale} rows = ${largest.retainedBytes} bytes`,
    );
  }
}
