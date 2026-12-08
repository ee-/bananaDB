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

/**
 * A lazily built sorted view of one collection field, stored as parallel key
 * and value arrays so an indexed row costs two array slots instead of an
 * entry object. Rows without the field are absent because a range never
 * matches a missing field. Entries use the v0.1 field order and break ties by
 * key ascending, matching `orderBy`.
 *
 * Positions are indexes into the parallel arrays; `select` returns a half-open
 * window and `iterate` yields positions so reads do not allocate per entry.
 *
 * shortcut: sorted-array insert/delete is O(n); upgrade to a tree if indexed
 * field updates dominate a workload.
 */
export class RangeIndex {
  readonly #field: string;
  #keys: Key[] = [];
  #values: Scalar[] = [];
  #built = false;

  constructor(field: string) {
    this.#field = field;
  }

  /** Whether the index has been built; inspection never forces a build. */
  get built(): boolean {
    return this.#built;
  }

  /** Entry count of a built index; zero until the first build. */
  get size(): number {
    return this.#keys.length;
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
    return this.#keys.length;
  }

  #build(rows: RowMap): void {
    const keys: Key[] = [];
    const values: Scalar[] = [];
    for (const [key, row] of rows) {
      if (hasField(row, this.#field)) {
        keys.push(key);
        values.push(row[this.#field]);
      }
    }
    const order = new Uint32Array(keys.length);
    for (let index = 0; index < order.length; index += 1) order[index] = index;
    order.sort((a, b) => {
      const primary = compareScalars(values[a]!, values[b]!);
      return primary !== 0 ? primary : compareKeys(keys[a]!, keys[b]!);
    });
    const sortedKeys: Key[] = new Array(keys.length);
    const sortedValues: Scalar[] = new Array(values.length);
    for (let index = 0; index < order.length; index += 1) {
      const position = order[index]!;
      sortedKeys[index] = keys[position]!;
      sortedValues[index] = values[position]!;
    }
    this.#keys = sortedKeys;
    this.#values = sortedValues;
  }

  keyAt(position: number): Key {
    return this.#keys[position]!;
  }

  valueAt(position: number): Scalar {
    return this.#values[position]!;
  }

  /**
   * Half-open `[start, end)` window of positions whose value satisfies both
   * bounds, in ascending field order.
   */
  select(
    rows: RowMap,
    lower: RangeBound | undefined,
    upper: RangeBound | undefined,
  ): readonly [number, number] {
    this.ensureBuilt(rows);
    const start = lower === undefined ? 0 : this.#lowerBound(lower);
    const end = upper === undefined ? this.#keys.length : this.#upperBound(upper);
    return start >= end ? [start, start] : [start, end];
  }

  /**
   * Lazily walks positions in query order within both bounds.
   * Ascending is value then key; descending is value descending with key
   * ascending inside each equal-value group.
   */
  *iterate(
    direction: "asc" | "desc",
    lower: RangeBound | undefined,
    upper: RangeBound | undefined,
  ): IterableIterator<number> {
    const start = lower === undefined ? 0 : this.#lowerBound(lower);
    const end = upper === undefined ? this.#keys.length : this.#upperBound(upper);
    if (start >= end) return;
    if (direction === "asc") {
      for (let position = start; position < end; position += 1) {
        yield position;
      }
      return;
    }
    yield* this.#descending(start, end);
  }

  /**
   * Lazily walks positions in query order after the `(cursorValue, cursorKey)`
   * row, within both bounds. Ascending keeps values above the cursor value, or
   * an equal value with a greater key. Descending keeps values below the cursor
   * value, or an equal value with a greater key; ties stay key ascending.
   */
  *iterateFrom(
    direction: "asc" | "desc",
    cursorValue: Scalar,
    cursorKey: Key,
    lower: RangeBound | undefined,
    upper: RangeBound | undefined,
  ): IterableIterator<number> {
    const start = lower === undefined ? 0 : this.#lowerBound(lower);
    const end = upper === undefined ? this.#keys.length : this.#upperBound(upper);
    if (start >= end) return;
    const after = this.#cursorBound(cursorValue, cursorKey);
    if (direction === "asc") {
      for (let position = Math.max(start, after); position < end; position += 1) {
        yield position;
      }
      return;
    }
    // Descending: rows of the cursor's value group after its key come first,
    // then every lower-value group in descending order.
    const groupStart = this.#lowerBound({ value: cursorValue, inclusive: true });
    const groupEnd = Math.min(
      end,
      this.#upperBound({ value: cursorValue, inclusive: true }),
    );
    for (let position = Math.max(start, after); position < groupEnd; position += 1) {
      yield position;
    }
    yield* this.#descending(start, Math.min(end, groupStart));
  }

  /** Yields `[start, end)` in descending query order, ties key ascending. */
  *#descending(start: number, end: number): IterableIterator<number> {
    const values = this.#values;
    let position = end;
    while (position > start) {
      const value = values[position - 1]!;
      let groupStart = position - 1;
      while (groupStart > start && compareScalars(values[groupStart - 1]!, value) === 0) {
        groupStart -= 1;
      }
      for (let groupPosition = groupStart; groupPosition < position; groupPosition += 1) {
        yield groupPosition;
      }
      position = groupStart;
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
    const values = this.#values;
    let low = 0;
    let high = values.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const order = compareScalars(values[middle]!, bound.value);
      if (order > 0 || (order === 0 && bound.inclusive)) high = middle;
      else low = middle + 1;
    }
    return low;
  }

  #upperBound(bound: RangeBound): number {
    const values = this.#values;
    let low = 0;
    let high = values.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const order = compareScalars(values[middle]!, bound.value);
      if (order > 0 || (order === 0 && !bound.inclusive)) high = middle;
      else low = middle + 1;
    }
    return low;
  }

  /** First position whose `(value, key)` sorts strictly after the cursor row. */
  #cursorBound(value: Scalar, key: Key): number {
    const keys = this.#keys;
    const values = this.#values;
    let low = 0;
    let high = keys.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const primary = compareScalars(values[middle]!, value);
      const order = primary !== 0 ? primary : compareKeys(keys[middle]!, key);
      if (order <= 0) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  #entryPosition(value: Scalar, key: Key): number {
    const keys = this.#keys;
    const values = this.#values;
    let low = 0;
    let high = keys.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const primary = compareScalars(values[middle]!, value);
      const order = primary !== 0 ? primary : compareKeys(keys[middle]!, key);
      if (order < 0) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  #insert(value: Scalar, key: Key): void {
    const position = this.#entryPosition(value, key);
    this.#keys.splice(position, 0, key);
    this.#values.splice(position, 0, value);
  }

  #remove(value: Scalar, key: Key): void {
    const position = this.#entryPosition(value, key);
    if (
      this.#keys[position] === key &&
      compareScalars(this.#values[position]!, value) === 0
    ) {
      this.#keys.splice(position, 1);
      this.#values.splice(position, 1);
    }
  }
}
