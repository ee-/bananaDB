import type { CommitChanges, RowMap } from "./internal.js";
import { compareKeys, compareScalars, hasField } from "./order.js";
import { rowMatches } from "./predicate.js";
import {
  isRangeIndexEnabled,
  type RangeBound,
  type RangeIndex,
  type RangePredicate,
} from "./range-index.js";
import type { IncrementalSubscription } from "./subscription.js";
import type { Key, Row, Scalar } from "./types.js";

export const topKStats = {
  plans: 0,
  updates: 0,
  rebuilds: 0,
  fallbacks: 0,
};

export function resetTopKStats(): void {
  topKStats.plans = 0;
  topKStats.updates = 0;
  topKStats.rebuilds = 0;
  topKStats.fallbacks = 0;
}

interface TopKOptions {
  readonly name: string;
  readonly rows: () => RowMap;
  readonly index: RangeIndex;
  readonly field: string;
  readonly direction: "asc" | "desc";
  readonly limit: number;
  readonly conditions: ReadonlyArray<readonly [string, Scalar]>;
  readonly ranges: ReadonlyArray<RangePredicate>;
}

/**
 * Maintains one ordered top-K cache from the shared sorted index.
 * A disabled index falls back for that update. A touched row without the sort
 * field permanently falls back to full re-execution.
 */
export class TopKSubscription implements IncrementalSubscription {
  readonly #name: string;
  readonly #rows: () => RowMap;
  readonly #index: RangeIndex;
  readonly #field: string;
  readonly #direction: "asc" | "desc";
  readonly #limit: number;
  readonly #conditions: ReadonlyArray<readonly [string, Scalar]>;
  readonly #ranges: ReadonlyArray<RangePredicate>;
  readonly #lower: RangeBound | undefined;
  readonly #upper: RangeBound | undefined;
  #keys: Key[] = [];
  #cached = new Set<Key>();
  #boundary: { readonly value: Scalar; readonly key: Key } | undefined;
  #supported = true;

  constructor(options: TopKOptions) {
    this.#name = options.name;
    this.#rows = options.rows;
    this.#index = options.index;
    this.#field = options.field;
    this.#direction = options.direction;
    this.#limit = options.limit;
    this.#conditions = options.conditions;
    this.#ranges = options.ranges;

    const orderRange = options.ranges.find((range) => range.field === options.field);
    this.#lower = orderRange?.lower;
    this.#upper = orderRange?.upper;
    this.#index.ensureBuilt(this.#rows());
    topKStats.plans += 1;
  }

  initial(): Row[] {
    this.#rebuild();
    return this.#currentRows();
  }

  reset(rows: readonly Row[]): void {
    this.#keys = rows.map((row) => row.id as Key);
    this.#cached = new Set(this.#keys);
    this.#refreshBoundary();
  }

  describe(): {
    readonly mode: "incremental" | "full";
    readonly reason: string | null;
  } {
    if (!this.#supported) return { mode: "full", reason: "missing sort field" };
    if (!isRangeIndexEnabled()) return { mode: "full", reason: "range index disabled" };
    return { mode: "incremental", reason: null };
  }

  update(changes: CommitChanges): Row[] | undefined {
    if (!this.#supported) {
      topKStats.fallbacks += 1;
      return undefined;
    }
    const deltas = changes.get(this.#name);
    if (deltas !== undefined) {
      for (const [, delta] of deltas) {
        if (
          (delta.before !== undefined && !hasField(delta.before, this.#field)) ||
          (delta.after !== undefined && !hasField(delta.after, this.#field))
        ) {
          this.#supported = false;
          topKStats.fallbacks += 1;
          return undefined;
        }
      }
    }

    if (!isRangeIndexEnabled()) {
      topKStats.fallbacks += 1;
      return undefined;
    }

    if (deltas === undefined || deltas.size === 0) {
      topKStats.updates += 1;
      return this.#currentRows();
    }

    let rebuild = false;
    for (const [id, delta] of deltas) {
      if (this.#cached.has(id)) {
        rebuild = true;
        continue;
      }
      if (
        delta.after !== undefined &&
        rowMatches(delta.after, this.#conditions, this.#ranges) &&
        this.#canEnter(delta.after)
      ) {
        rebuild = true;
      }
    }

    if (rebuild) {
      this.#rebuild();
      topKStats.rebuilds += 1;
    }
    topKStats.updates += 1;
    return this.#currentRows();
  }

  #rebuild(): void {
    const rows = this.#rows();
    const next: Key[] = [];
    if (this.#limit > 0) {
      for (const position of this.#index.iterate(
        this.#direction,
        this.#lower,
        this.#upper,
      )) {
        const key = this.#index.keyAt(position);
        const row = rows.get(key);
        if (row === undefined) continue;
        if (!rowMatches(row, this.#conditions, this.#ranges)) continue;
        next.push(key);
        if (next.length >= this.#limit) break;
      }
    }
    this.#keys = next;
    this.#cached = new Set(next);
    this.#refreshBoundary();
  }

  /** Ranks a matching row before the current K-th row in query order. */
  #canEnter(row: Row): boolean {
    if (this.#keys.length < this.#limit) return true;
    const boundary = this.#boundary;
    if (boundary === undefined) return true;
    const comparison = compareScalars(row[this.#field], boundary.value);
    if (comparison !== 0) {
      return this.#direction === "asc" ? comparison < 0 : comparison > 0;
    }
    return compareKeys(row.id as Key, boundary.key) < 0;
  }

  #refreshBoundary(): void {
    const key = this.#keys[this.#keys.length - 1];
    if (this.#keys.length < this.#limit || key === undefined) {
      this.#boundary = undefined;
      return;
    }
    const row = this.#rows().get(key);
    this.#boundary =
      row === undefined ? undefined : { value: row[this.#field], key };
  }

  #currentRows(): Row[] {
    const rows = this.#rows();
    const result: Row[] = [];
    for (const key of this.#keys) {
      const row = rows.get(key);
      if (row !== undefined) result.push(row);
    }
    return result;
  }
}
