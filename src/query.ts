import { compareField, compareKeys, hasField } from "./order.js";
import { rowMatches } from "./predicate.js";
import {
  isRangeIndexEnabled,
  rangeIndexStats,
  snapshotRange,
  type RangeIndexAccess,
  type RangePredicate,
} from "./range-index.js";
import type { QuerySubscriptionHost } from "./subscription.js";
import { TopKSubscription } from "./top-k.js";
import type { Key, Query, Range, Row, Scalar } from "./types.js";
import { copyRecord, snapshotConditions } from "./validate.js";

type RecordSource = () => Iterable<readonly [Key, Row]>;

interface QueryOrder {
  readonly field: string;
  readonly direction: "asc" | "desc";
}

export class QueryImpl<T extends { readonly id: Key }> implements Query<T> {
  readonly #source: RecordSource;
  readonly #host: QuerySubscriptionHost | undefined;
  readonly #conditions: ReadonlyArray<readonly [string, Scalar]>;
  readonly #order: QueryOrder | undefined;
  readonly #limit: number | undefined;
  readonly #ranges: ReadonlyArray<RangePredicate>;
  readonly #indexAccess: RangeIndexAccess | undefined;

  constructor(
    source: RecordSource,
    host?: QuerySubscriptionHost,
    conditions: ReadonlyArray<readonly [string, Scalar]> = [],
    order?: QueryOrder,
    limit?: number,
    ranges: ReadonlyArray<RangePredicate> = [],
    indexAccess?: RangeIndexAccess,
  ) {
    this.#source = source;
    this.#host = host;
    this.#conditions = conditions;
    this.#order = order;
    this.#limit = limit;
    this.#ranges = ranges;
    this.#indexAccess = indexAccess;
  }

  where(conditions: Partial<T>): Query<T> {
    const snapshot = snapshotConditions(conditions);
    return new QueryImpl<T>(
      this.#source,
      this.#host,
      [...this.#conditions, ...Object.entries(snapshot)],
      this.#order,
      this.#limit,
      this.#ranges,
      this.#indexAccess,
    );
  }

  range<K extends keyof T>(field: K, bounds: Range<Exclude<T[K], undefined>>): Query<T> {
    const predicate = snapshotRange(String(field), bounds);
    return new QueryImpl<T>(
      this.#source,
      this.#host,
      this.#conditions,
      this.#order,
      this.#limit,
      [...this.#ranges, predicate],
      this.#indexAccess,
    );
  }

  orderBy(field: keyof T, direction: "asc" | "desc"): Query<T> {
    if (direction !== "asc" && direction !== "desc") {
      throw new Error('Query direction must be "asc" or "desc"');
    }
    return new QueryImpl<T>(
      this.#source,
      this.#host,
      this.#conditions,
      { field: String(field), direction },
      this.#limit,
      this.#ranges,
      this.#indexAccess,
    );
  }

  limit(n: number): Query<T> {
    if (!Number.isSafeInteger(n) || n < 0) {
      throw new Error("Query limit must be a non-negative safe integer");
    }
    return new QueryImpl<T>(
      this.#source,
      this.#host,
      this.#conditions,
      this.#order,
      n,
      this.#ranges,
      this.#indexAccess,
    );
  }

  subscribe(
    listener: (rows: T[]) => void,
    onError?: (error: unknown) => void,
  ): () => void {
    if (typeof listener !== "function") {
      throw new Error("Subscription listener must be a function");
    }
    if (onError !== undefined && typeof onError !== "function") {
      throw new Error("Subscription onError must be a function");
    }
    const host = this.#host;
    if (host === undefined) {
      throw new Error("This query cannot be subscribed to");
    }
    let incremental: TopKSubscription | undefined;
    if (host.supportsIncrementalTopK === true) {
      try {
        incremental = this.#createIncrementalSubscription();
      } catch {
        incremental = undefined;
      }
    }
    return host.subscribe(
      () => this.exec() as unknown as Row[],
      (rows) => listener(rows as unknown as T[]),
      onError,
      incremental,
    );
  }

  #createIncrementalSubscription(): TopKSubscription | undefined {
    const order = this.#order;
    const limit = this.#limit;
    const access = this.#indexAccess;
    if (
      order === undefined ||
      limit === undefined ||
      limit < 1 ||
      access === undefined ||
      !isRangeIndexEnabled()
    ) {
      return undefined;
    }
    const rows = access.rows();
    for (const row of rows.values()) {
      if (!hasField(row, order.field)) return undefined;
    }
    return new TopKSubscription({
      name: access.name,
      rows: access.rows,
      index: access.index(order.field),
      field: order.field,
      direction: order.direction,
      limit,
      conditions: this.#conditions,
      ranges: this.#ranges,
    });
  }

  count(): number {
    const limit = this.#limit;
    if (limit === 0) return 0;
    let count = 0;
    this.#visitMatches(() => {
      count += 1;
      return limit === undefined || count < limit;
    });
    return count;
  }

  exists(): boolean {
    if (this.#limit === 0) return false;
    let found = false;
    this.#visitMatches(() => {
      found = true;
      return false;
    });
    return found;
  }

  exec(): T[] {
    const rows: Array<readonly [Key, Row]> = [];
    const indexed = this.#visitMatches((key, row) => {
      rows.push([key, row]);
      return true;
    });

    const order = this.#order;
    if (order !== undefined && (!indexed || order.direction === "desc")) {
      rows.sort((a, b) => {
        const primary = compareField(a[1], b[1], order.field);
        if (primary !== 0) {
          return order.direction === "asc" ? primary : -primary;
        }
        return compareKeys(a[0], b[0]);
      });
    }

    const limit = this.#limit;
    const visible = limit === undefined || limit >= rows.length
      ? rows
      : rows.slice(0, limit);
    // Source rows were validated on write; restore the public generic at the result boundary.
    return visible.map(([, row]) => copyRecord(row) as T);
  }

  /**
   * Walks matching entries in execution order, stopping when `visit` returns
   * false. Returns whether the range index already supplied ascending order.
   */
  #visitMatches(visit: (key: Key, row: Row) => boolean): boolean {
    const ranges = this.#ranges;
    const order = this.#order;

    const equality = this.#indexAccess?.equality;
    if (this.#conditions.length > 0 && equality !== undefined) {
      const keys = equality(this.#conditions);
      if (keys !== undefined) {
        const rowsOf = this.#indexAccess!.rows();
        for (const key of keys) {
          const row = rowsOf.get(key);
          if (row !== undefined && rowMatches(row, this.#conditions, ranges)) {
            if (!visit(key, row)) return false;
          }
        }
        return false;
      }
    }

    if (ranges.length > 0 && order !== undefined) {
      const access = this.#indexAccess;
      if (access !== undefined && isRangeIndexEnabled()) {
        const narrow = ranges.find((range) => range.field === order.field);
        if (narrow !== undefined) {
          const rowsOf = access.rows();
          const index = access.index(order.field);
          const [start, end] = index.select(rowsOf, narrow.lower, narrow.upper);
          rangeIndexStats.indexedQueries += 1;
          for (let position = start; position < end; position += 1) {
            const key = index.keyAt(position);
            const row = rowsOf.get(key);
            if (row !== undefined && rowMatches(row, this.#conditions, ranges)) {
              if (!visit(key, row)) return true;
            }
          }
          return true;
        }
      }
    }

    if (ranges.length > 0) rangeIndexStats.fullScanQueries += 1;
    for (const entry of this.#source()) {
      if (rowMatches(entry[1], this.#conditions, ranges)) {
        if (!visit(entry[0], entry[1])) return false;
      }
    }
    return false;
  }
}
