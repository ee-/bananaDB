import type { DatabaseImpl } from "./database.js";
import {
  applyPatch,
  rowMapsEqual,
  rowsEqual,
  type RowDelta,
  type RowMap,
} from "./internal.js";
import { QueryImpl } from "./query.js";
import type {
  CollectionRecord,
  Key,
  Query,
  Range,
  Row,
  Scalar,
  Transaction,
  TransactionCollection,
} from "./types.js";
import {
  copyRecord,
  duplicateKeyError,
  snapshotConditions,
  snapshotPatch,
  snapshotRecord,
  validateKey,
} from "./validate.js";

interface TrackedDelta {
  readonly before: Row | undefined;
  after: Row | undefined;
  moved: boolean;
}

export class TransactionImpl implements Transaction {
  readonly #database: DatabaseImpl;
  readonly #staged = new Map<string, RowMap>();
  readonly #deltas = new Map<string, Map<Key, TrackedDelta>>();
  #active = true;
  #failure: { readonly error: unknown } | undefined;

  constructor(database: DatabaseImpl) {
    this.#database = database;
  }

  get hasFailed(): boolean {
    return this.#failure !== undefined;
  }

  get failure(): unknown {
    return this.#failure?.error;
  }

  collection<T extends CollectionRecord<T>>(name: string): TransactionCollection<T> {
    this.#assertUsable();
    try {
      this.#database.assertCollection(name);
      return new TransactionCollectionImpl<T>(this, name);
    } catch (error) {
      this.#fail(error);
      throw error;
    }
  }

  abort(): void {
    this.#active = false;
    this.#staged.clear();
    this.#deltas.clear();
  }

  commit(): void {
    this.#assertUsable();
    this.#active = false;

    const changes = new Map<string, Map<Key, RowDelta>>();
    for (const [name, tracked] of this.#deltas) {
      const staged = this.#staged.get(name);
      if (staged && rowMapsEqual(this.#database.rowsForWrite(name), staged)) continue;
      for (const [id, delta] of tracked) {
        if (!delta.moved && rowsEqual(delta.before, delta.after)) tracked.delete(id);
      }
      if (tracked.size > 0) changes.set(name, tracked);
    }

    if (changes.size === 0) {
      this.#staged.clear();
      this.#deltas.clear();
      return;
    }

    this.#database.commitChanges(changes, this.#staged);
    this.#staged.clear();
    this.#deltas.clear();
  }

  read<T extends CollectionRecord<T>>(name: string, id: unknown): T | undefined {
    this.#assertUsable();
    try {
      validateKey(id);
      const stored = this.#current(name, id);
      return stored === undefined ? undefined : (copyRecord(stored) as T);
    } catch (error) {
      this.#fail(error);
      throw error;
    }
  }

  query<T extends CollectionRecord<T>>(name: string, conditions: unknown): Query<T> {
    this.#assertUsable();
    try {
      const snapshot = snapshotConditions(conditions);
      const source = () => this.#deltas.has(name) ? this.#stage(name) : this.#database.rowsForWrite(name);
      return new TransactionQuery<T>(
        this,
        new QueryImpl<T>(source, undefined, Object.entries(snapshot)),
      );
    } catch (error) {
      this.#fail(error);
      throw error;
    }
  }

  assertUsable(): void {
    this.#assertUsable();
  }

  recordFailure(error: unknown): void {
    this.#fail(error);
  }

  insert(name: string, record: unknown): void {
    this.#assertUsable();
    try {
      const snapshot = snapshotRecord(record);
      const id = snapshot.id;
      if (this.#current(name, id) !== undefined) {
        throw duplicateKeyError(name, id);
      }
      // Reinsertions must appear at the end in the exact operation order.
      if (this.#deltas.get(name)?.has(id)) this.#stage(name);
      const before = this.#database.rowsForWrite(name).get(id);
      this.#track(name, id, before, snapshot, before !== undefined);
      // A no-op while the collection is unstaged: #track recorded the write, and
      // #current/#commit read the delta. Materializing here would undo O(changed keys) staging.
      this.#staged.get(name)?.set(id, snapshot);
    } catch (error) {
      this.#fail(error);
      throw error;
    }
  }

  update(name: string, id: unknown, patch: unknown): boolean {
    this.#assertUsable();
    try {
      validateKey(id);
      const snapshot = snapshotPatch(patch);
      const current = this.#current(name, id);
      if (current === undefined) return false;
      const updated = applyPatch(current, snapshot);
      if (rowsEqual(current, updated)) return true;
      this.#staged.get(name)?.set(id, updated);
      this.#track(name, id, this.#database.rowsForWrite(name).get(id), updated, false);
      return true;
    } catch (error) {
      this.#fail(error);
      throw error;
    }
  }

  delete(name: string, id: unknown): boolean {
    this.#assertUsable();
    try {
      validateKey(id);
      const current = this.#current(name, id);
      if (current === undefined) return false;
      this.#staged.get(name)?.delete(id);
      this.#track(name, id, this.#database.rowsForWrite(name).get(id), undefined, false);
      return true;
    } catch (error) {
      this.#fail(error);
      throw error;
    }
  }

  #assertUsable(): void {
    if (!this.#active) {
      throw new Error("Transaction is no longer active");
    }
    if (this.#failure !== undefined) {
      throw new Error("Transaction has failed and cannot continue");
    }
  }

  #fail(error: unknown): void {
    if (this.#failure === undefined) {
      this.#failure = { error };
    }
  }

  // Collections are staged lazily: pending writes live in #deltas, and #current
  // is the only read path that sees them. #stage materializes #staged by
  // replaying the deltas, and #commit publishes #deltas.
  #current(name: string, id: Key): Row | undefined {
    const delta = this.#deltas.get(name)?.get(id);
    return delta === undefined ? this.#database.rowsForWrite(name).get(id) : delta.after;
  }

  #stage(name: string): RowMap {
    let rows = this.#staged.get(name);
    if (rows === undefined) {
      rows = new Map(this.#database.rowsForWrite(name));
      for (const [id, delta] of this.#deltas.get(name) ?? []) {
        if (delta.after === undefined) rows.delete(id);
        else rows.set(id, delta.after);
      }
      this.#staged.set(name, rows);
    }
    return rows;
  }

  #track(
    name: string,
    id: Key,
    before: Row | undefined,
    after: Row | undefined,
    moved: boolean,
  ): void {
    let deltas = this.#deltas.get(name);
    if (deltas === undefined) {
      deltas = new Map();
      this.#deltas.set(name, deltas);
    }
    const previous = deltas.get(id);
    if (previous === undefined) {
      deltas.set(id, { before, after, moved });
      return;
    }
    previous.after = after;
    if (moved) previous.moved = true;
  }
}

class TransactionQuery<T extends CollectionRecord<T>> implements Query<T> {
  readonly #transaction: TransactionImpl;
  readonly #query: Query<T>;

  constructor(transaction: TransactionImpl, query: Query<T>) {
    this.#transaction = transaction;
    this.#query = query;
  }

  where(conditions: Partial<T>): Query<T> {
    return this.#guard(
      () => new TransactionQuery(this.#transaction, this.#query.where(conditions)),
    );
  }

  range<K extends keyof T>(field: K, bounds: Range<Exclude<T[K], undefined>>): Query<T> {
    return this.#guard(
      () => new TransactionQuery(this.#transaction, this.#query.range(field, bounds)),
    );
  }

  orderBy(field: keyof T, direction: "asc" | "desc"): Query<T> {
    return this.#guard(
      () => new TransactionQuery(
        this.#transaction,
        this.#query.orderBy(field, direction),
      ),
    );
  }

  limit(n: number): Query<T> {
    return this.#guard(
      () => new TransactionQuery(this.#transaction, this.#query.limit(n)),
    );
  }

  after(value: Scalar | undefined, key: Key): Query<T> {
    return this.#guard(
      () => new TransactionQuery(this.#transaction, this.#query.after(value, key)),
    );
  }

  exec(): T[] {
    return this.#guard(() => this.#query.exec());
  }

  count(): number {
    return this.#guard(() => this.#query.count());
  }

  exists(): boolean {
    return this.#guard(() => this.#query.exists());
  }

  subscribe(): () => void {
    return this.#guard(() => {
      throw new Error("Cannot subscribe to a query created inside db.batch");
    });
  }

  #guard<R>(fn: () => R): R {
    try {
      this.#transaction.assertUsable();
      return fn();
    } catch (error) {
      this.#transaction.recordFailure(error);
      throw error;
    }
  }
}

class TransactionCollectionImpl<T extends CollectionRecord<T>>
  implements TransactionCollection<T>
{
  readonly #transaction: TransactionImpl;
  readonly #name: string;

  constructor(transaction: TransactionImpl, name: string) {
    this.#transaction = transaction;
    this.#name = name;
  }

  insert(record: T): void {
    this.#transaction.insert(this.#name, record);
  }

  get(id: T["id"]): T | undefined {
    return this.#transaction.read<T>(this.#name, id);
  }

  update(id: T["id"], patch: Partial<Omit<T, "id">>): boolean {
    return this.#transaction.update(this.#name, id, patch);
  }

  createIndex(): void {
    const error = new Error("createIndex is not allowed inside db.batch");
    this.#transaction.recordFailure(error);
    throw error;
  }

  delete(id: T["id"]): boolean {
    return this.#transaction.delete(this.#name, id);
  }

  where(conditions: Partial<T>): Query<T> {
    return this.#transaction.query<T>(this.#name, conditions);
  }

  range<K extends keyof T>(field: K, bounds: Range<Exclude<T[K], undefined>>): Query<T> {
    return this.#transaction.query<T>(this.#name, {}).range(field, bounds);
  }
}
