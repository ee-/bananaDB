import { compareEntries, LIMIT, type BenchRow, type CompareAdapter, type TopEntry } from "../shared.js";

function firstAtOrAfter(entries: readonly TopEntry[], target: TopEntry): number {
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (compareEntries(entries[mid]!, target) < 0) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function createNativeMapSortedAdapter(): CompareAdapter {
  const map = new Map<string, BenchRow>();
  const sorted: TopEntry[] = [];
  let deliver: ((top: readonly TopEntry[]) => void) | undefined;

  // Copies on write and on delivery, like the other stores here.
  function readTop(): TopEntry[] {
    const count = Math.min(LIMIT, sorted.length);
    const out: TopEntry[] = new Array(count);
    for (let i = 0; i < count; i += 1) {
      const entry = sorted[i]!;
      out[i] = { id: entry.id, amount: entry.amount };
    }
    return out;
  }

  function insertSorted(entry: TopEntry): void {
    sorted.splice(firstAtOrAfter(sorted, entry), 0, entry);
  }

  return {
    name: "native-map-sorted",
    label: "Plain `Map` + sorted array",
    model: "sync in-memory",
    version: process.version,
    setup(rows, onDelivery) {
      deliver = onDelivery;
      for (const row of rows) {
        map.set(row.id, { ...row });
        if (row.status === "pending") sorted.push({ id: row.id, amount: row.amount });
      }
      sorted.sort(compareEntries);
      deliver(readTop());
    },
    update(id, amount) {
      const prev = map.get(id);
      if (prev === undefined) throw new Error(`Map update missed ${id}`);
      const index = firstAtOrAfter(sorted, { id, amount: prev.amount });
      const entry = sorted[index];
      if (entry === undefined || entry.id !== id) {
        throw new Error(`Map+sorted index missed ${id}`);
      }
      sorted.splice(index, 1);
      map.set(id, { ...prev, amount });
      insertSorted({ id, amount });
      deliver!(readTop());
    },
  };
}
