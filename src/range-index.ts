import type { RowMap } from "./internal.js";
import { compareKeys, compareScalars, hasField } from "./order.js";
import type { Key, Row, Scalar } from "./types.js";
import { snapshotBounds } from "./validate.js";

export interface RangeBound {
  readonly value: Scalar;
  readonly inclusive: boolean;
}

/** One ANDed range condition, snapshotted at query construction. */
export interface RangePredicate {
  readonly field: string;
  readonly lower?: RangeBound;
  readonly upper?: RangeBound;
}

/** Read access to the committed collection state used by indexed queries. */
export interface RangeIndexAccess {
  readonly name: string;
  readonly rows: () => RowMap;
  readonly index: (field: string) => RangeIndex;
  readonly equality?: (
    conditions: readonly (readonly [string, Scalar])[],
  ) => readonly Key[] | undefined;
}

export interface RangeEntry {
  readonly key: Key;
  readonly value: Scalar;
}

export const rangeIndexStats = {
  builds: 0,
  indexedQueries: 0,
  fullScanQueries: 0,
};

export function resetRangeIndexStats(): void {
  rangeIndexStats.builds = 0;
  rangeIndexStats.indexedQueries = 0;
  rangeIndexStats.fullScanQueries = 0;
}

let rangeIndexEnabled = true;

export function setRangeIndexEnabled(enabled: boolean): void {
  if (typeof enabled !== "boolean") {
    throw new Error("Range index switch must be a boolean");
  }
  rangeIndexEnabled = enabled;
}

export function isRangeIndexEnabled(): boolean {
  return rangeIndexEnabled;
}

export function snapshotRange(field: string, bounds: unknown): RangePredicate {
  const snapshot = snapshotBounds(bounds);
  const predicate: { field: string; lower?: RangeBound; upper?: RangeBound } = { field };
  if (hasField(snapshot, "gte")) {
    predicate.lower = { value: snapshot.gte, inclusive: true };
  } else if (hasField(snapshot, "gt")) {
    predicate.lower = { value: snapshot.gt, inclusive: false };
  }
  if (hasField(snapshot, "lte")) {
    predicate.upper = { value: snapshot.lte, inclusive: true };
  } else if (hasField(snapshot, "lt")) {
    predicate.upper = { value: snapshot.lt, inclusive: false };
  }
  return predicate;
}

function compareEntry(entry: RangeEntry, value: Scalar, key: Key): number {
  const primary = compareScalars(entry.value, value);
  return primary !== 0 ? primary : compareKeys(entry.key, key);
}

/**
 * A lazily built sorted array for one collection field. Rows without the field
 * are absent because a range never matches a missing field. Entries use the
 * v0.1 field order and break ties by key ascending, matching `orderBy`.
 *
 * shortcut: sorted-array insert/delete is O(n); upgrade to a tree if indexed
 * field updates dominate a workload.
 */
export class RangeIndex {
  readonly #field: string;
  #entries: RangeEntry[] = [];
  #built = false;

  constructor(field: string) {
    this.#field = field;
  }

  ensureBuilt(rows: RowMap): void {
    if (this.#built) return;
    this.#build(rows);
    this.#built = true;
    rangeIndexStats.builds += 1;
  }

  /** Replaces a built index with one pass over the committed rows. */
  rebuild(rows: RowMap): void {
    if (!this.#built) return;
    this.#build(rows);
  }

  /** Returns how many rows carry the field, building the index if needed. */
  entryCount(rows: RowMap): number {
    this.ensureBuilt(rows);
    return this.#entries.length;
  }

  #build(rows: RowMap): void {
    const entries: RangeEntry[] = [];
    for (const [key, row] of rows) {
      if (hasField(row, this.#field)) {
        entries.push({ key, value: row[this.#field] });
      }
    }
    entries.sort((a, b) => {
      const primary = compareScalars(a.value, b.value);
      return primary !== 0 ? primary : compareKeys(a.key, b.key);
    });
    this.#entries = entries;
  }

  /** Entries whose value satisfies both bounds, in ascending field order. */
  select(
    rows: RowMap,
    lower: RangeBound | undefined,
    upper: RangeBound | undefined,
  ): readonly RangeEntry[] {
    this.ensureBuilt(rows);
    const entries = this.#entries;
    const start = lower === undefined ? 0 : this.#lowerBound(lower);
    const end = upper === undefined ? entries.length : this.#upperBound(upper);
    return start >= end ? [] : entries.slice(start, end);
  }

  /**
   * Lazily walks entries in query order within both bounds.
   * Ascending is value then key; descending is value descending with key
   * ascending inside each equal-value group.
   */
  *iterate(
    direction: "asc" | "desc",
    lower: RangeBound | undefined,
    upper: RangeBound | undefined,
  ): IterableIterator<RangeEntry> {
    const entries = this.#entries;
    const start = lower === undefined ? 0 : this.#lowerBound(lower);
    const end = upper === undefined ? entries.length : this.#upperBound(upper);
    if (start >= end) return;
    if (direction === "asc") {
      for (let index = start; index < end; index += 1) {
        yield entries[index]!;
      }
      return;
    }
    let index = end;
    while (index > start) {
      const value = entries[index - 1]!.value;
      let groupStart = index - 1;
      while (
        groupStart > start &&
        compareScalars(entries[groupStart - 1]!.value, value) === 0
      ) {
        groupStart -= 1;
      }
      for (let entryIndex = groupStart; entryIndex < index; entryIndex += 1) {
        yield entries[entryIndex]!;
      }
      index = groupStart;
    }
  }

  /** Keeps a built index exact after one committed insert, update, or delete. */
  applyDelta(id: Key, before: Row | undefined, after: Row | undefined): void {
    if (!this.#built) return;
    const beforeHas = before !== undefined && hasField(before, this.#field);
    const afterHas = after !== undefined && hasField(after, this.#field);
    if (beforeHas && afterHas && before[this.#field] === after[this.#field]) {
      return;
    }
    if (beforeHas) this.#remove(before[this.#field], id);
    if (afterHas) this.#insert(after[this.#field], id);
  }

  #lowerBound(bound: RangeBound): number {
    const entries = this.#entries;
    let low = 0;
    let high = entries.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const order = compareScalars(entries[middle]!.value, bound.value);
      if (order > 0 || (order === 0 && bound.inclusive)) high = middle;
      else low = middle + 1;
    }
    return low;
  }

  #upperBound(bound: RangeBound): number {
    const entries = this.#entries;
    let low = 0;
    let high = entries.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const order = compareScalars(entries[middle]!.value, bound.value);
      if (order > 0 || (order === 0 && !bound.inclusive)) high = middle;
      else low = middle + 1;
    }
    return low;
  }

  #entryPosition(value: Scalar, key: Key): number {
    const entries = this.#entries;
    let low = 0;
    let high = entries.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (compareEntry(entries[middle]!, value, key) < 0) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  #insert(value: Scalar, key: Key): void {
    const position = this.#entryPosition(value, key);
    this.#entries.splice(position, 0, { key, value });
  }

  #remove(value: Scalar, key: Key): void {
    const position = this.#entryPosition(value, key);
    const entry = this.#entries[position];
    if (entry !== undefined && entry.key === key && compareScalars(entry.value, value) === 0) {
      this.#entries.splice(position, 1);
    }
  }
}
