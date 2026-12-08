export type Key = string | number;

export type Scalar = string | number | boolean | null;

export type Row = Record<string, Scalar>;

type LowerRange<T> =
  | { readonly gt: T; readonly gte?: never }
  | { readonly gte: T; readonly gt?: never };

type UpperRange<T> =
  | { readonly lt: T; readonly lte?: never }
  | { readonly lte: T; readonly lt?: never };

/** At least one lower or upper bound; conflicting bounds are unrepresentable. */
export type Range<T> = LowerRange<T> | UpperRange<T> | (LowerRange<T> & UpperRange<T>);

export interface Query<T> {
  where(conditions: Partial<T>): Query<T>;
  range<K extends keyof T>(field: K, bounds: Range<Exclude<T[K], undefined>>): Query<T>;
  orderBy(field: keyof T, direction: "asc" | "desc"): Query<T>;
  limit(n: number): Query<T>;
  after(value: Scalar | undefined, key: Key): Query<T>;
  exec(): T[];
  count(): number;
  exists(): boolean;
  subscribe(
    listener: (rows: T[]) => void,
    onError?: (error: unknown) => void,
  ): () => void;
}

export type CollectionRecord<T> = { readonly id: Key } & {
  [Field in keyof T]: Field extends symbol ? never : Scalar;
};

export interface Collection<T extends CollectionRecord<T>> {
  insert(record: T): void;
  get(id: T["id"]): T | undefined;
  update(id: T["id"], patch: Partial<Omit<T, "id">>): boolean;
  delete(id: T["id"]): boolean;
  where(conditions: Partial<T>): Query<T>;
  range<K extends keyof T>(field: K, bounds: Range<Exclude<T[K], undefined>>): Query<T>;
  createIndex(fields: readonly (keyof T & string)[]): void;
}

/**
 * Batch reads and writes expose the same surface as a collection. Schema
 * changes are rejected at runtime.
 */
export type TransactionCollection<T extends CollectionRecord<T>> = Collection<T>;

export interface Transaction {
  collection<T extends CollectionRecord<T>>(name: string): TransactionCollection<T>;
}

export interface CollectionDelta {
  readonly inserted: readonly Key[];
  readonly updated: readonly Key[];
  readonly deleted: readonly Key[];
}

export interface CommitEvent {
  readonly version: number;
  readonly collections: ReadonlyMap<string, CollectionDelta>;
}

/** One collection's plain-data records, in insertion order. */
export interface SnapshotCollection {
  readonly name: string;
  readonly records: readonly Row[];
}

/**
 * Versioned plain-data state of every collection, safe for JSON,
 * `structuredClone`, and `postMessage`.
 */
export interface Snapshot {
  readonly format: "bananadb-snapshot";
  readonly formatVersion: number;
  readonly collections: readonly SnapshotCollection[];
}

export interface CollectionInspection {
  readonly name: string;
  readonly rows: number;
}

export interface RangeIndexInspection {
  readonly collection: string;
  readonly field: string;
  readonly built: boolean;
  readonly entries: number;
}

export interface EqualityIndexInspection {
  readonly collection: string;
  readonly fields: readonly string[];
}

export interface SubscriptionInspection {
  readonly collection: string | null;
  readonly mode: "incremental" | "full";
  readonly reason: string | null;
  readonly orderBy: {
    readonly field: string;
    readonly direction: "asc" | "desc";
  } | null;
  readonly limit: number | null;
}

/** Plain-data description of committed state, indexes, and subscriptions. */
export interface DatabaseInspection {
  readonly collections: readonly CollectionInspection[];
  readonly rangeIndexes: readonly RangeIndexInspection[];
  readonly equalityIndexes: readonly EqualityIndexInspection[];
  readonly subscriptions: readonly SubscriptionInspection[];
}

export interface Database {
  createCollection<T extends CollectionRecord<T>>(name: string): Collection<T>;
  collection<T extends CollectionRecord<T>>(name: string): Collection<T>;
  readonly version: number;
  snapshot(): Snapshot;
  importSnapshot(snapshot: Snapshot): void;
  inspect(): DatabaseInspection;
  batch<R>(fn: (tx: Transaction) => R): R;
  onCommit(listener: (commit: CommitEvent) => void): () => void;
}
