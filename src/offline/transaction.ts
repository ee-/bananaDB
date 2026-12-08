import { applyPatch, rowsEqual } from "../internal.js";
import { QueryImpl } from "../query.js";
import type { CollectionRecord, Key, Query, Range, Row, Scalar } from "../types.js";
import {
  copyRecord,
  duplicateKeyError,
  snapshotConditions,
  snapshotPatch,
  snapshotRecord,
  validateKey,
} from "../validate.js";
import { OfflineCorruptionError } from "./errors.js";
import type {
  OfflineTransaction,
  OfflineTransactionCollection,
} from "./types.js";

export interface OfflineCollectionState {
  readonly rows: ReadonlyMap<Key, Row>;
  readonly sequences: ReadonlyMap<Key, number>;
  readonly nextSequence: number;
}

export type OfflineState = ReadonlyMap<string, OfflineCollectionState>;

export interface OfflineRecordPut {
  readonly type: "put";
  readonly collection: string;
  readonly sequence: number;
  readonly id: Key;
  readonly value: Row;
}

export interface OfflineRecordDelete {
  readonly type: "delete";
  readonly collection: string;
  readonly sequence: number;
  readonly id: Key;
}

export type OfflineRecordOperation = OfflineRecordPut | OfflineRecordDelete;

export interface OfflineCommitPlan {
  readonly changed: boolean;
  readonly version: number;
  readonly operations: readonly OfflineRecordOperation[];
  readonly collections: OfflineState;
  readonly sequences: Readonly<Record<string, number>>;
}

interface StagedRow {
  readonly row: Row;
  readonly sequence: number | null;
}

function stagedEntries(
  staged: ReadonlyMap<Key, StagedRow>,
): Iterable<readonly [Key, Row]> {
  return {
    *[Symbol.iterator]() {
      for (const [id, entry] of staged) {
        yield [id, entry.row] as const;
      }
    },
  };
}

function stagedMatchesOriginal(
  staged: ReadonlyMap<Key, StagedRow>,
  original: OfflineCollectionState,
): boolean {
  if (staged.size !== original.rows.size) return false;
  const stagedIterator = staged.entries();
  const originalIterator = original.rows.entries();
  while (true) {
    const left = stagedIterator.next();
    const right = originalIterator.next();
    if (left.done || right.done) return left.done === right.done;
    if (left.value[0] !== right.value[0] || !rowsEqual(left.value[1].row, right.value[1])) {
      return false;
    }
  }
}

// This intentionally mirrors core TransactionImpl staging/validation semantics.
// The durable path additionally tracks sequences and plans IDB operations. A
// shared abstraction is future work; keeping the hot core path independent is
// deliberate.
export class OfflineTransactionImpl implements OfflineTransaction {
  readonly #state: OfflineState;
  readonly #staged = new Map<string, Map<Key, StagedRow>>();
  #active = true;
  #failure: { readonly error: unknown } | undefined;

  constructor(state: OfflineState) {
    this.#state = state;
  }

  get hasFailed(): boolean {
    return this.#failure !== undefined;
  }

  get failure(): unknown {
    return this.#failure?.error;
  }

  collection<T extends CollectionRecord<T>>(
    name: string,
  ): OfflineTransactionCollection<T> {
    this.#assertUsable();
    try {
      this.#assertCollection(name);
      return new TransactionCollectionImpl<T>(this, name);
    } catch (error) {
      this.#fail(error);
      throw error;
    }
  }

  abort(): void {
    this.#active = false;
    this.#staged.clear();
  }

  finish(): void {
    this.#active = false;
    this.#staged.clear();
  }

  read<T extends CollectionRecord<T>>(name: string, id: unknown): T | undefined {
    this.#assertUsable();
    try {
      validateKey(id);
      const row = this.#rowOf(name, id);
      return row === undefined ? undefined : (copyRecord(row) as T);
    } catch (error) {
      this.#fail(error);
      throw error;
    }
  }

  query<T extends CollectionRecord<T>>(name: string, conditions: unknown): Query<T> {
    this.#assertUsable();
    try {
      const snapshot = snapshotConditions(conditions);
      return new TransactionQuery<T>(
        this,
        new QueryImpl<T>(
          () => this.#entries(name),
          undefined,
          Object.entries(snapshot),
        ),
      );
    } catch (error) {
      this.#fail(error);
      throw error;
    }
  }

  insert(name: string, record: unknown): void {
    this.#assertUsable();
    try {
      const snapshot = snapshotRecord(record);
      const id = snapshot.id;
      if (this.#stagedRowOf(name, id) !== undefined) {
        throw duplicateKeyError(name, id);
      }
      this.#stage(name).set(id, { row: snapshot, sequence: null });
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
      const current = this.#stagedRowOf(name, id);
      if (current === undefined) return false;
      const updated = applyPatch(current.row, snapshot);
      if (rowsEqual(current.row, updated)) return true;
      this.#stage(name).set(id, { row: updated, sequence: current.sequence });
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
      if (this.#stagedRowOf(name, id) === undefined) return false;
      this.#stage(name).delete(id);
      return true;
    } catch (error) {
      this.#fail(error);
      throw error;
    }
  }

  recordFailure(error: unknown): void {
    this.#fail(error);
  }

  assertUsable(): void {
    this.#assertUsable();
  }

  plan(version: number): OfflineCommitPlan {
    this.#assertUsable();

    const operations: OfflineRecordOperation[] = [];
    const collections = new Map(this.#state);
    const sequences = new Map<string, number>();
    for (const [name, state] of this.#state) {
      sequences.set(name, state.nextSequence);
    }

    for (const [name, staged] of this.#staged) {
      const original = this.#state.get(name);
      if (original === undefined) {
        throw new OfflineCorruptionError(`Collection "${name}" is not part of the database`);
      }
      if (stagedMatchesOriginal(staged, original)) continue;

      const operationsBefore = operations.length;
      const nextRows = new Map<Key, Row>();
      const nextSequences = new Map<Key, number>();
      let nextSequence = original.nextSequence;

      for (const [id, entry] of staged) {
        const originalRow = original.rows.get(id);
        const originalSequence = original.sequences.get(id);

        if (entry.sequence === null) {
          const sequence = nextSequence;
          nextSequence += 1;
          if (originalSequence !== undefined) {
            operations.push({
              type: "delete",
              collection: name,
              sequence: originalSequence,
              id,
            });
          }
          operations.push({
            type: "put",
            collection: name,
            sequence,
            id,
            value: entry.row,
          });
          nextRows.set(id, entry.row);
          nextSequences.set(id, sequence);
          continue;
        }

        if (originalSequence === undefined || originalSequence !== entry.sequence) {
          throw new OfflineCorruptionError("Transaction sequence state is invalid");
        }
        nextRows.set(id, entry.row);
        nextSequences.set(id, entry.sequence);
        if (!rowsEqual(originalRow, entry.row)) {
          operations.push({
            type: "put",
            collection: name,
            sequence: entry.sequence,
            id,
            value: entry.row,
          });
        }
      }

      for (const id of original.rows.keys()) {
        if (staged.has(id)) continue;
        const sequence = original.sequences.get(id);
        if (sequence === undefined) {
          throw new OfflineCorruptionError("Database record sequence is missing");
        }
        operations.push({ type: "delete", collection: name, sequence, id });
      }

      if (operations.length > operationsBefore) {
        collections.set(name, {
          rows: nextRows,
          sequences: nextSequences,
          nextSequence,
        });
        sequences.set(name, nextSequence);
      }
    }

    return {
      changed: operations.length > 0,
      version: version + 1,
      operations,
      collections,
      sequences: Object.fromEntries(sequences),
    };
  }

  #assertUsable(): void {
    if (!this.#active) {
      throw new Error("Transaction is no longer active");
    }
    if (this.#failure !== undefined) {
      throw new Error("Transaction has failed and cannot continue");
    }
  }

  #assertCollection(name: string): void {
    if (typeof name !== "string" || name.length === 0) {
      throw new Error("Collection name must be a non-empty string");
    }
    if (!this.#state.has(name)) {
      throw new Error(`Collection "${name}" does not exist`);
    }
  }

  #rowOf(name: string, id: Key): Row | undefined {
    const staged = this.#staged.get(name);
    if (staged !== undefined) return staged.get(id)?.row;
    return this.#state.get(name)?.rows.get(id);
  }

  #stagedRowOf(name: string, id: Key): StagedRow | undefined {
    const staged = this.#staged.get(name);
    if (staged !== undefined) return staged.get(id);
    const original = this.#state.get(name);
    if (original === undefined) return undefined;
    const row = original.rows.get(id);
    if (row === undefined) return undefined;
    const sequence = original.sequences.get(id);
    if (sequence === undefined) {
      throw new OfflineCorruptionError("Database record sequence is missing");
    }
    return { row, sequence };
  }

  #entries(name: string): Iterable<readonly [Key, Row]> {
    const staged = this.#staged.get(name);
    if (staged !== undefined) return stagedEntries(staged);
    const original = this.#state.get(name);
    if (original === undefined) {
      throw new OfflineCorruptionError(`Collection "${name}" is not part of the database`);
    }
    return original.rows.entries();
  }

  #stage(name: string): Map<Key, StagedRow> {
    const existing = this.#staged.get(name);
    if (existing !== undefined) return existing;

    const original = this.#state.get(name);
    if (original === undefined) {
      throw new OfflineCorruptionError(`Collection "${name}" is not part of the database`);
    }
    const staged = new Map<Key, StagedRow>();
    for (const [id, row] of original.rows) {
      const sequence = original.sequences.get(id);
      if (sequence === undefined) {
        throw new OfflineCorruptionError("Database record sequence is missing");
      }
      staged.set(id, { row, sequence });
    }
    this.#staged.set(name, staged);
    return staged;
  }

  #fail(error: unknown): void {
    if (this.#failure === undefined) {
      this.#failure = { error };
    }
  }
}

class TransactionCollectionImpl<T extends CollectionRecord<T>>
  implements OfflineTransactionCollection<T>
{
  readonly #transaction: OfflineTransactionImpl;
  readonly #name: string;

  constructor(transaction: OfflineTransactionImpl, name: string) {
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

  delete(id: T["id"]): boolean {
    return this.#transaction.delete(this.#name, id);
  }

  where(conditions: Partial<T>): Query<T> {
    return this.#transaction.query<T>(this.#name, conditions);
  }

  range<K extends keyof T>(
    field: K,
    bounds: Range<Exclude<T[K], undefined>>,
  ): Query<T> {
    return this.#transaction.query<T>(this.#name, {}).range(field, bounds);
  }
}

class TransactionQuery<T extends CollectionRecord<T>> implements Query<T> {
  readonly #transaction: OfflineTransactionImpl;
  readonly #query: Query<T>;

  constructor(transaction: OfflineTransactionImpl, query: Query<T>) {
    this.#transaction = transaction;
    this.#query = query;
  }

  where(conditions: Partial<T>): Query<T> {
    return this.#guard(
      () => new TransactionQuery(this.#transaction, this.#query.where(conditions)),
    );
  }

  range<K extends keyof T>(
    field: K,
    bounds: Range<Exclude<T[K], undefined>>,
  ): Query<T> {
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
