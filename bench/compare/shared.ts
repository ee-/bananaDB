export interface BenchRow {
  readonly id: string;
  readonly status: "pending" | "done";
  readonly amount: number;
}

export interface TopEntry {
  readonly id: string;
  readonly amount: number;
}

export interface CompareAdapter {
  readonly name: string;
  readonly label: string;
  readonly model: "sync in-memory" | "async doc DB";
  readonly version: string;
  setup(rows: readonly BenchRow[], onDelivery: (top: readonly TopEntry[]) => void): Promise<void> | void;
  update(id: string, amount: number): Promise<void> | void;
  teardown?(): Promise<void> | void;
}

export const ROWS = Number(process.env.BANANADB_COMPARE_ROWS ?? "100000");
export const LIMIT = 50;
export const WARMUP = Number(process.env.BANANADB_COMPARE_WARMUP ?? "50");
export const UPDATES = Number(process.env.BANANADB_COMPARE_UPDATES ?? "200");

export function makeRows(count: number): BenchRow[] {
  const rows: BenchRow[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    rows[i] = {
      id: `o${String(i).padStart(6, "0")}`,
      status: i % 2 === 0 ? "pending" : "done",
      amount: (i * 2_654_435_761) % 1_000,
    };
  }
  return rows;
}

export function compareEntries(a: TopEntry, b: TopEntry): number {
  if (a.amount !== b.amount) return b.amount - a.amount;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function modelTop(model: ReadonlyMap<string, BenchRow>): TopEntry[] {
  const pending: TopEntry[] = [];
  for (const row of model.values()) {
    if (row.status === "pending") {
      pending.push({ id: row.id, amount: row.amount });
    }
  }
  pending.sort(compareEntries);
  return pending.slice(0, LIMIT);
}

export function verifyTop(
  actual: readonly TopEntry[],
  expected: readonly TopEntry[],
  model: ReadonlyMap<string, BenchRow>,
  strictTieOrder: boolean,
): void {
  if (actual.length !== expected.length) {
    throw new Error(`top-K length mismatch: got ${actual.length}, expected ${expected.length}`);
  }
  const seen = new Set<string>();
  for (let i = 0; i < actual.length; i += 1) {
    const a = actual[i]!;
    const e = expected[i]!;
    if (a.amount !== e.amount) {
      throw new Error(`amount mismatch at rank ${i}: got ${a.id}=${a.amount}, expected ${e.id}=${e.amount}`);
    }
    if (strictTieOrder && a.id !== e.id) {
      throw new Error(`id tie-order mismatch at rank ${i}: got ${a.id}, expected ${e.id}`);
    }
    const row = model.get(a.id);
    if (row === undefined || row.status !== "pending" || row.amount !== a.amount) {
      throw new Error(`invalid row at rank ${i}: ${a.id}=${a.amount}`);
    }
    if (seen.has(a.id)) {
      throw new Error(`duplicate id in top-K: ${a.id}`);
    }
    seen.add(a.id);
  }
}
