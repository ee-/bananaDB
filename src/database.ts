import { CollectionImpl } from "./collection.js";
import {
  EqualityIndexSet,
  equalityIndexStats,
  isEqualityIndexEnabled,
} from "./equality-index.js";
import {
  applyPatch,
  rowsEqual,
  type CommitChanges,
  type CommitDelta,
  type RowMap,
} from "./internal.js";
import { RangeIndex, type RangeIndexAccess } from "./range-index.js";
import {
  SubscriptionStore,
  type IncrementalSubscription,
  type QuerySubscriptionHost,
} from "./subscription.js";
import { consumeThenable, isThenable } from "./thenable.js";
import { TransactionImpl } from "./transaction.js";
import { readSnapshot, SNAPSHOT_FORMAT, SNAPSHOT_FORMAT_VERSION } from "./snapshot.js";
import type {
  Collection,
  CollectionDelta,
  CollectionInspection,
  CollectionRecord,
  CommitEvent,
  Database,
  DatabaseInspection,
  EqualityIndexInspection,
  Key,
  RangeIndexInspection,
  Row,
  Snapshot,
  SnapshotCollection,
  SubscriptionInspection,
  Transaction,
  TransactionCollection,
} from "./types.js";
import {
  copyRecord,
  duplicateKeyError,
  snapshotPatch,
  snapshotRecord,
  validateKey,
} from "./validate.js";

// Evidence: bench/BATCH-INDEX.md and bench/results/batch-index.json. The
// earliest rebuild/splice crossover at a 1.25x tolerance is 512 changed rows;
// this threshold is one doubling above it, where a rebuild is already about
// 2.5x faster at 10,000 and 50,000 rows, while at 256 a rebuild is ~1.6x
// slower. Smaller indexes cannot change 1,024 rows in one commit.
const RANGE_INDEX_REBUILD_THRESHOLD = 1024;

interface CommitListener {
  active: boolean;
  readonly listener: (commit: CommitEvent) => void;
}

function snapshotCommit(version: number, changes: CommitChanges): CommitEvent {
  const collections = new Map<string, CollectionDelta>();
  for (const [name, deltas] of changes) {
    const inserted: Key[] = [];
    const updated: Key[] = [];
    const deleted: Key[] = [];
    for (const [key, delta] of deltas) {
      if (delta.before === undefined) {
        if (delta.after !== undefined) inserted.push(key);
      } else if (delta.after === undefined) {
        deleted.push(key);
      } else {
        updated.push(key);
      }
    }
    if (inserted.length > 0 || updated.length > 0 || deleted.length > 0) {
      collections.set(name, { inserted, updated, deleted });
    }
  }
  return { version, collections };
}

export class DatabaseImpl implements Database, QuerySubscriptionHost {
  #collections = new Map<string, RowMap>();
  #rangeIndexes = new Map<string, Map<string, RangeIndex>>();
  #equalityIndexes = new Map<string, EqualityIndexSet>();
  readonly #commitListeners = new Set<CommitListener>();
  #version = 0;
  #batchActive = false;
  #activeTransaction: TransactionImpl | undefined;
  #notifying = false;
  readonly #pendingCommits: Array<() => void> = [];
  readonly #pendingRows = new Map<string, RowMap>();
  readonly #subscriptions = new SubscriptionStore();
  readonly supportsIncrementalTopK = true;

  get version(): number {
    return this.#version;
  }

  subscribe(
    evaluate: () => Row[],
    listener: (rows: Row[]) => void,
    onError?: (error: unknown) => void,
    incremental?: IncrementalSubscription,
    description?: SubscriptionInspection,
  ): () => void {
    if (this.#batchActive) {
      const error = new Error("Subscriptions are not allowed inside db.batch");
      this.#activeTransaction?.recordFailure(error);
      throw error;
    }
    return this.#notify(() =>
      this.#subscriptions.subscribe(evaluate, listener, onError, incremental, description),
    );
  }

  onCommit(listener: (commit: CommitEvent) => void): () => void {
    this.#assertNotBatch("onCommit");
    if (typeof listener !== "function") {
      throw new Error("onCommit listener must be a function");
    }
    const record: CommitListener = { active: true, listener };
    this.#commitListeners.add(record);
    return () => {
      if (!record.active) return;
      record.active = false;
      this.#commitListeners.delete(record);
    };
  }

  createCollection<T extends CollectionRecord<T>>(name: string): Collection<T> {
    if (this.#batchActive) {
      const error = new Error("createCollection is not allowed inside db.batch");
      this.#activeTransaction?.recordFailure(error);
      throw error;
    }
    if (typeof name !== "string" || name.length === 0) {
      throw new Error("Collection name must be a non-empty string");
    }
    if (this.#collections.has(name)) {
      throw new Error(`Collection "${name}" already exists`);
    }
    this.#collections.set(name, new Map());
    return new CollectionImpl<T>(this, name);
  }

  collection<T extends CollectionRecord<T>>(name: string): Collection<T> {
    this.assertCollection(name);
    return new CollectionImpl<T>(this, name);
  }

  snapshot(): Snapshot {
    const collections: SnapshotCollection[] = [];
    for (const [name, rows] of this.#collections) {
      const records: Row[] = [];
      for (const row of rows.values()) records.push(copyRecord(row));
      collections.push({ name, records });
    }
    return {
      format: SNAPSHOT_FORMAT,
      formatVersion: SNAPSHOT_FORMAT_VERSION,
      collections,
    };
  }

  importSnapshot(snapshot: Snapshot): void {
    this.#assertNotBatch("importSnapshot");
    if (this.#collections.size > 0) {
      throw new Error("importSnapshot requires an empty database");
    }
    // Validation and cloning finish before the only write below, so a rejected
    // snapshot leaves the database untouched.
    this.#collections = readSnapshot(snapshot);
  }

  inspect(): DatabaseInspection {
    const collections: CollectionInspection[] = [];
    for (const [name, rows] of this.#collections) {
      collections.push({ name, rows: rows.size });
    }

    const rangeIndexes: RangeIndexInspection[] = [];
    for (const [name, fields] of this.#rangeIndexes) {
      for (const [field, index] of fields) {
        rangeIndexes.push({
          collection: name,
          field,
          built: index.built,
          entries: index.built ? index.size : 0,
        });
      }
    }

    const equalityIndexes: EqualityIndexInspection[] = [];
    for (const [name, indexes] of this.#equalityIndexes) {
      for (const fields of indexes.describe()) {
        equalityIndexes.push({ collection: name, fields: [...fields] });
      }
    }

    return {
      collections,
      rangeIndexes,
      equalityIndexes,
      subscriptions: this.#subscriptions.inspect(),
    };
  }

  createIndex(name: string, fields: readonly string[]): void {
    this.#assertNotBatch("createIndex");
    this.assertCollection(name);
    if (!Array.isArray(fields) || fields.length === 0) {
      throw new Error("createIndex requires a non-empty array of field names");
    }
    const seen = new Set<string>();
    for (const field of fields) {
      if (typeof field !== "string" || field.length === 0) {
        throw new Error("Index field must be a non-empty string");
      }
      if (seen.has(field)) {
        throw new Error(`Index field "${field}" is duplicated`);
      }
      seen.add(field);
    }
    let indexes = this.#equalityIndexes.get(name);
    if (indexes === undefined) {
      indexes = new EqualityIndexSet();
      this.#equalityIndexes.set(name, indexes);
    }
    indexes.create(fields, this.rowsOf(name));
  }

  batch<R>(fn: (tx: Transaction) => R): R {
    if (this.#batchActive) {
      const error = new Error("Nested db.batch is not allowed");
      this.#activeTransaction?.recordFailure(error);
      throw error;
    }
    if (typeof fn !== "function") {
      throw new Error("db.batch requires a callback function");
    }

    this.#batchActive = true;
    const transaction = new TransactionImpl(this);
    this.#activeTransaction = transaction;
    // Keep commit, abort, and staging methods off the object user code sees.
    const facade: Transaction = {
      collection<T extends CollectionRecord<T>>(
        name: string,
      ): TransactionCollection<T> {
        return transaction.collection<T>(name);
      },
    };
    let result: R;
    try {
      result = fn(facade);
      if (isThenable(result)) {
        consumeThenable(result, () => {});
        throw new Error("db.batch callback must not return a thenable");
      }
    } catch (error) {
      transaction.abort();
      this.#batchActive = false;
      this.#activeTransaction = undefined;
      throw error;
    }

    if (transaction.hasFailed) {
      transaction.abort();
      this.#batchActive = false;
      this.#activeTransaction = undefined;
      throw transaction.failure;
    }

    // Publish happens outside the batch guard so later notification hooks may
    // issue new direct writes against the committed state.
    this.#batchActive = false;
    this.#activeTransaction = undefined;
    transaction.commit();
    return result;
  }

  assertCollection(name: string): void {
    if (typeof name !== "string" || name.length === 0) {
      throw new Error("Collection name must be a non-empty string");
    }
    if (!this.#collections.has(name)) {
      throw new Error(`Collection "${name}" does not exist`);
    }
  }

  rowsOf(name: string): RowMap {
    const rows = this.#collections.get(name);
    if (rows === undefined) {
      throw new Error(`Collection "${name}" does not exist`);
    }
    return rows;
  }

  rowsForWrite(name: string): RowMap {
    return this.#pendingRows.get(name) ?? this.rowsOf(name);
  }

  rangeAccess(name: string): RangeIndexAccess {
    return {
      name,
      rows: () => this.rowsOf(name),
      index: (field) => this.#rangeIndex(name, field),
      equality: (conditions) => {
        if (!isEqualityIndexEnabled()) return undefined;
        const indexes = this.#equalityIndexes.get(name);
        if (indexes === undefined) return undefined;
        const keys = indexes.select(conditions);
        if (keys !== undefined) equalityIndexStats.indexedQueries += 1;
        return keys;
      },
    };
  }

  #rangeIndex(name: string, field: string): RangeIndex {
    let fields = this.#rangeIndexes.get(name);
    if (fields === undefined) {
      fields = new Map();
      this.#rangeIndexes.set(name, fields);
    }
    let index = fields.get(field);
    if (index === undefined) {
      index = new RangeIndex(field);
      fields.set(field, index);
    }
    return index;
  }

  insertRecord(name: string, record: unknown): void {
    this.#assertDirectWrite();
    const snapshot = snapshotRecord(record);
    const id = snapshot.id;
    const rows = this.rowsForWrite(name);
    if (rows.has(id)) {
      throw duplicateKeyError(name, id);
    }
    this.commitChanges(
      new Map([[name, new Map([[id, { before: undefined, after: snapshot }]])]]),
    );
  }

  updateRecord(name: string, id: unknown, patch: unknown): boolean {
    this.#assertDirectWrite();
    validateKey(id);
    const snapshot = snapshotPatch(patch);
    const rows = this.rowsForWrite(name);
    const stored = rows.get(id);
    if (stored === undefined) return false;
    const updated = applyPatch(stored, snapshot);
    if (rowsEqual(stored, updated)) return true;
    this.commitChanges(
      new Map([[name, new Map([[id, { before: stored, after: updated }]])]]),
    );
    return true;
  }

  deleteRecord(name: string, id: unknown): boolean {
    this.#assertDirectWrite();
    validateKey(id);
    const rows = this.rowsForWrite(name);
    const stored = rows.get(id);
    if (stored === undefined) return false;
    this.commitChanges(
      new Map([[name, new Map([[id, { before: stored, after: undefined }]])]]),
    );
    return true;
  }

  /** Internal publish path shared by direct writes and batches. */
  commitChanges(changes: CommitChanges, staged?: ReadonlyMap<string, RowMap>): CommitDelta {
    if (!this.#notifying) {
      const version = this.#version + 1;
      this.#applyCommit(changes, staged);
      return { version, changes };
    }

    // Keep synchronous write validation and batch reads in request order while
    // public reads continue to see the commit being delivered.
    const pending = new Map<string, RowMap>();
    for (const [name, deltas] of changes) {
      const stagedRows = staged?.get(name);
      const rows = stagedRows ?? new Map(this.rowsForWrite(name));
      if (stagedRows === undefined) {
        for (const [id, delta] of deltas) {
          if (delta.after === undefined) rows.delete(id);
          else rows.set(id, delta.after);
        }
      }
      pending.set(name, rows);
      this.#pendingRows.set(name, rows);
    }
    this.#pendingCommits.push(() => this.#applyCommit(changes, pending));
    return { version: this.#version + this.#pendingCommits.length, changes };
  }

  #applyCommit(changes: CommitChanges, staged?: ReadonlyMap<string, RowMap>): void {
    for (const [name, deltas] of changes) {
      const stagedRows = staged?.get(name);
      if (stagedRows !== undefined) {
        this.#collections.set(name, stagedRows);
      } else {
        const rows = this.rowsOf(name);
        for (const [id, delta] of deltas) {
          if (delta.after === undefined) rows.delete(id);
          else rows.set(id, delta.after);
        }
      }
      const indexes = this.#rangeIndexes.get(name);
      if (indexes !== undefined) {
        if (deltas.size > RANGE_INDEX_REBUILD_THRESHOLD) {
          const rows = this.rowsOf(name);
          for (const index of indexes.values()) index.rebuild(rows);
        } else {
          for (const index of indexes.values()) {
            for (const [id, delta] of deltas) {
              index.applyDelta(id, delta.before, delta.after);
            }
          }
        }
      }
      const equality = this.#equalityIndexes.get(name);
      if (equality !== undefined) {
        let moved = false;
        for (const delta of deltas.values()) {
          if (delta.moved === true) {
            moved = true;
            break;
          }
        }
        equality.apply(deltas, this.rowsOf(name), moved);
      }
    }
    this.#version += 1;
    this.#notify(() => {
      this.#subscriptions.publish(changes);
      this.#publishCommit(changes);
    });
  }

  #notify<R>(deliver: () => R): R {
    if (this.#notifying) return deliver();
    this.#notifying = true;
    try {
      return deliver();
    } finally {
      try {
        // Remain in notification mode while draining. Each commit may add more work.
        while (this.#pendingCommits.length > 0) {
          const commit = this.#pendingCommits.shift()!;
          if (this.#pendingCommits.length === 0) this.#pendingRows.clear();
          commit();
        }
      } finally {
        this.#notifying = false;
      }
    }
  }

  #publishCommit(changes: CommitChanges): void {
    if (this.#commitListeners.size === 0) return;
    const event = snapshotCommit(this.#version, changes);
    for (const record of [...this.#commitListeners]) {
      if (!record.active) continue;
      try {
        const returned: unknown = record.listener(event);
        if (isThenable(returned)) consumeThenable(returned, () => {});
      } catch {
        // A listener failure never affects the commit or other listeners.
      }
    }
  }

  #assertNotBatch(action: string): void {
    if (!this.#batchActive) return;
    const error = new Error(`${action} is not allowed inside db.batch`);
    this.#activeTransaction?.recordFailure(error);
    throw error;
  }

  #assertDirectWrite(): void {
    if (this.#batchActive) {
      const error = new Error(
        "Direct collection writes are not allowed inside db.batch; use the transaction",
      );
      this.#activeTransaction?.recordFailure(error);
      throw error;
    }
  }
}
