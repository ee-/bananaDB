import { compareField, compareKeys, compareScalars, hasField } from "./order.js";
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
import type { Key, Query, Range, Row, Scalar, SubscriptionInspection } from "./types.js";
import { copyRecord, isScalar, snapshotConditions, validateKey } from "./validate.js";

type RecordSource = () => Iterable<readonly [Key, Row]>;

interface QueryOrder {
  readonly field: string;
  readonly direction: "asc" | "desc";
}

interface QueryCursor {
  readonly value: Scalar | undefined;
  readonly key: Key;
}

export class QueryImpl<T extends { readonly id: Key }> implements Query<T> {
  readonly #source: RecordSource;
  readonly #host: QuerySubscriptionHost | undefined;
  readonly #conditions: ReadonlyArray<readonly [string, Scalar]>;
  readonly #order: QueryOrder | undefined;
  readonly #limit: number | undefined;
  readonly #ranges: ReadonlyArray<RangePredicate>;
  readonly #indexAccess: RangeIndexAccess | undefined;
  readonly #cursor: QueryCursor | undefined;

  constructor(
    source: RecordSource,
    host?: QuerySubscriptionHost,
    conditions: ReadonlyArray<readonly [string, Scalar]> = [],
    order?: QueryOrder,
    limit?: number,
    ranges: ReadonlyArray<RangePredicate> = [],
    indexAccess?: RangeIndexAccess,
    cursor?: QueryCursor,
  ) {
    this.#source = source;
    this.#host = host;
    this.#conditions = conditions;
    this.#order = order;
    this.#limit = limit;
    this.#ranges = ranges;
    this.#indexAccess = indexAccess;
    this.#cursor = cursor;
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
      this.#cursor,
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
      this.#cursor,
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
      this.#cursor,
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
      this.#cursor,
    );
  }

  after(value: Scalar | undefined, key: Key): Query<T> {
    if (this.#order === undefined) {
      throw new Error("Query after requires orderBy");
    }
    if (value !== undefined && !isScalar(value)) {
      throw new Error("Query cursor value must be a scalar");
    }
    validateKey(key, "Query cursor key");
    return new QueryImpl<T>(
      this.#source,
      this.#host,
      this.#conditions,
      this.#order,
      this.#limit,
      this.#ranges,
      this.#indexAccess,
      { value, key },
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
    let reason: string | null = null;
    if (host.supportsIncrementalTopK === true) {
      try {
        incremental = this.#createIncrementalSubscription();
      } catch {
        reason = "subscription setup failed";
      }
      if (incremental === undefined && reason === null) {
        reason = this.#incrementalShapeReason() ?? "missing sort field";
      }
    } else {
      reason = "incremental top-K not supported";
    }
    const order = this.#order;
    const description: SubscriptionInspection = {
      collection: this.#indexAccess?.name ?? null,
      mode: incremental === undefined ? "full" : "incremental",
      reason,
      orderBy:
        order === undefined
          ? null
          : { field: order.field, direction: order.direction },
      limit: this.#limit ?? null,
    };
    return host.subscribe(
      () => this.exec() as unknown as Row[],
      (rows) => listener(rows as unknown as T[]),
      onError,
      incremental,
      description,
    );
  }

  /** The query shape reason that blocks incremental delivery, if any. */
  #incrementalShapeReason(): string | undefined {
    if (this.#order === undefined) return "no orderBy";
    const limit = this.#limit;
    if (limit === undefined || limit < 1) return "no limit";
    if (this.#indexAccess === undefined) return "no index access";
    if (this.#cursor !== undefined) return "cursor query";
    if (!isRangeIndexEnabled()) return "range index disabled";
    return undefined;
  }

  #createIncrementalSubscription(): TopKSubscription | undefined {
    if (this.#incrementalShapeReason() !== undefined) return undefined;
    const access = this.#indexAccess!;
    const order = this.#order!;
    const limit = this.#limit!;
    const rows = access.rows();
    const index = access.index(order.field);
    if (index.entryCount(rows) !== rows.size) return undefined;
    return new TopKSubscription({
      name: access.name,
      rows: access.rows,
      index,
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
    const ordered = this.#visitMatches((key, row) => {
      rows.push([key, row]);
      return true;
    });

    const order = this.#order;
    if (order !== undefined && !ordered) {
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
   * false. Returns whether the index already supplied the query order.
   */
  #visitMatches(visit: (key: Key, row: Row) => boolean): boolean {
    const ranges = this.#ranges;
    const order = this.#order;
    const cursor = this.#cursor;

    const equality = this.#indexAccess?.equality;
    if (this.#conditions.length > 0 && equality !== undefined) {
      const keys = equality(this.#conditions);
      if (keys !== undefined) {
        const rowsOf = this.#indexAccess!.rows();
        for (const key of keys) {
          const row = rowsOf.get(key);
          if (
            row !== undefined &&
            rowMatches(row, this.#conditions, ranges) &&
            this.#afterCursor(key, row)
          ) {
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
        const cursorValue = cursor?.value;
        // A cursor on a row without the sort field cannot be located in the
        // index, so that shape scans and filters instead.
        if (narrow !== undefined && (cursor === undefined || cursorValue !== undefined)) {
          const rowsOf = access.rows();
          const index = access.index(order.field);
          index.ensureBuilt(rowsOf);
          rangeIndexStats.indexedQueries += 1;
          const positions = cursorValue === undefined
            ? index.iterate(order.direction, narrow.lower, narrow.upper)
            : index.iterateFrom(
              order.direction,
              cursorValue,
              cursor!.key,
              narrow.lower,
              narrow.upper,
            );
          for (const position of positions) {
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
      if (
        rowMatches(entry[1], this.#conditions, ranges) &&
        this.#afterCursor(entry[0], entry[1])
      ) {
        if (!visit(entry[0], entry[1])) return false;
      }
    }
    return false;
  }

  /** Whether a row sorts after the cursor in query order. */
  #afterCursor(key: Key, row: Row): boolean {
    const cursor = this.#cursor;
    const order = this.#order;
    if (cursor === undefined || order === undefined) return true;
    const ascending = order.direction === "asc";
    const rowHasField = hasField(row, order.field);
    if (cursor.value === undefined) {
      // A missing field ranks first ascending and last descending. Within the
      // missing group, ties stay key ascending in both directions.
      if (rowHasField) return ascending;
      return compareKeys(key, cursor.key) > 0;
    }
    if (!rowHasField) return !ascending;
    const primary = compareScalars(row[order.field], cursor.value);
    if (primary !== 0) {
      return ascending ? primary > 0 : primary < 0;
    }
    return compareKeys(key, cursor.key) > 0;
  }
}
