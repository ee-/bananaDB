import { createDb, type Collection } from "../../src/index.js";
import Loki from "lokijs";
import { compareKeys, projectRecord } from "./reference.js";
import type {
  BenchImplementation,
  BenchKey,
  BenchPatch,
  BenchRecord,
  BenchStore,
} from "./types.js";

export const LOKIJS_VERSION = "1.5.12";

class NativeStore implements BenchStore {
  readonly #rows = new Map<BenchKey, BenchRecord>();

  insert(record: BenchRecord): void {
    this.#rows.set(record.id, record);
  }

  get(id: BenchKey): BenchRecord | undefined {
    return this.#rows.get(id);
  }

  update(id: BenchKey, patch: BenchPatch): boolean {
    const current = this.#rows.get(id);
    if (current === undefined) return false;
    this.#rows.set(id, { ...current, ...patch });
    return true;
  }

  all(): BenchRecord[] {
    return [...this.#rows.values()];
  }

  top50Pending(): BenchRecord[] {
    return [...this.#rows.values()]
      .filter((record) => record.status === "pending")
      .sort((a, b) => {
        if (a.amount !== b.amount) return b.amount - a.amount;
        return compareKeys(a.id, b.id);
      })
      .slice(0, 50);
  }
}

export class BananaStore implements BenchStore {
  readonly #collection: Collection<BenchRecord>;

  constructor() {
    this.#collection = createDb().createCollection<BenchRecord>("orders");
  }

  insert(record: BenchRecord): void {
    this.#collection.insert(record);
  }

  get(id: BenchKey): BenchRecord | undefined {
    return this.#collection.get(id);
  }

  update(id: BenchKey, patch: BenchPatch): boolean {
    return this.#collection.update(id, patch);
  }

  all(): BenchRecord[] {
    return this.#collection.where({}).exec();
  }

  top50Pending(): BenchRecord[] {
    return this.#collection
      .where({ status: "pending" })
      .orderBy("amount", "desc")
      .limit(50)
      .exec();
  }
}

class LokiStore implements BenchStore {
  readonly #collection: Loki.Collection<BenchRecord>;

  constructor() {
    const db = new Loki("bananadb-bench.db");
    this.#collection = db.addCollection<BenchRecord>("orders", {
      indices: ["id"],
      clone: true,
      disableMeta: true,
    });
  }

  insert(record: BenchRecord): void {
    this.#collection.insert({ ...record });
  }

  get(id: BenchKey): BenchRecord | undefined {
    const record = this.#collection.by("id", id);
    return record === undefined ? undefined : projectRecord(record);
  }

  update(id: BenchKey, patch: BenchPatch): boolean {
    const record = this.#collection.by("id", id);
    if (record === undefined) return false;
    this.#collection.update({ ...record, ...patch });
    return true;
  }

  all(): BenchRecord[] {
    return this.#collection.find().map(projectRecord);
  }

  top50Pending(): BenchRecord[] {
    return this.#collection
      .find({ status: "pending" })
      .map(projectRecord)
      .sort((a, b) => {
        if (a.amount !== b.amount) return b.amount - a.amount;
        return compareKeys(a.id, b.id);
      })
      .slice(0, 50);
  }
}

export const IMPLEMENTATIONS: readonly BenchImplementation[] = [
  { name: "native", create: () => new NativeStore() },
  { name: "bananadb", create: () => new BananaStore() },
  { name: "lokijs", create: () => new LokiStore() },
];
