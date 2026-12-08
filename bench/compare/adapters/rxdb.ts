import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRxDatabase, type RxCollection, type RxDatabase } from "rxdb";
import { getRxStorageMemory } from "rxdb/plugins/storage-memory";
import type { Subscription } from "rxjs";
import { LIMIT, type BenchRow, type CompareAdapter, type TopEntry } from "../shared.js";

const pkg = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../node_modules/rxdb/package.json", import.meta.url)),
    "utf8",
  ),
) as { version: string };

export function createRxDbAdapter(): CompareAdapter {
  let db: RxDatabase | undefined;
  let collection: RxCollection<BenchRow> | undefined;
  let subscription: Subscription | undefined;
  let pendingResolve: (() => void) | undefined;

  return {
    name: "rxdb",
    label: "RxDB (memory, async)",
    model: "async doc DB",
    version: pkg.version,
    async setup(rows, onDelivery) {
      db = await createRxDatabase({
        name: `compare_${Date.now()}_${Math.floor(Math.random() * 1e6)}`,
        storage: getRxStorageMemory(),
        closeDuplicates: true,
      });
      const cols = await db.addCollections({
        orders: {
          schema: {
            version: 0,
            primaryKey: "id",
            type: "object",
            properties: {
              id: { type: "string", maxLength: 32 },
              status: { type: "string", maxLength: 16 },
              amount: { type: "number", multipleOf: 1, minimum: 0, maximum: 1_000_000 },
            },
            required: ["id", "status", "amount"],
            indexes: [["status", "amount", "id"]],
          },
        },
      });
      collection = cols.orders as RxCollection<BenchRow>;

      const CHUNK = 5_000;
      for (let i = 0; i < rows.length; i += CHUNK) {
        const res = await collection.bulkInsert(rows.slice(i, i + CHUNK));
        if (res.error.length > 0) {
          throw new Error(`RxDB bulkInsert failed: ${JSON.stringify(res.error[0])}`);
        }
      }

      const query = collection.find({
        selector: { status: "pending" },
        sort: [{ amount: "desc" }, { id: "asc" }],
        limit: LIMIT,
      });

      await new Promise<void>((resolve) => {
        let initial = true;
        subscription = query.$.subscribe((docs) => {
          const out: TopEntry[] = docs.map((d) => ({ id: d.id, amount: d.amount }));
          onDelivery(out);
          if (initial) {
            initial = false;
            resolve();
            return;
          }
          if (pendingResolve !== undefined) {
            const done = pendingResolve;
            pendingResolve = undefined;
            done();
          }
        });
      });
    },
    async update(id, amount) {
      const doc = await collection!.findOne(id).exec();
      if (doc === null) throw new Error(`RxDB update missed ${id}`);
      const delivered = new Promise<void>((resolve) => {
        pendingResolve = resolve;
      });
      await doc.patch({ amount });
      await delivered;
    },
    async teardown() {
      subscription?.unsubscribe();
      await db?.close();
    },
  };
}
