import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createDb, type Collection } from "../../../dist/index.js";
import { LIMIT, type BenchRow, type CompareAdapter, type TopEntry } from "../shared.js";

const pkg = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../package.json", import.meta.url)), "utf8"),
) as { version: string };

export function createBananaAdapter(): CompareAdapter {
  let collection: Collection<BenchRow> | undefined;
  let unsubscribe: (() => void) | undefined;

  return {
    name: "bananadb",
    label: "bananaDB",
    model: "sync in-memory",
    version: pkg.version,
    setup(rows, onDelivery) {
      const db = createDb();
      collection = db.createCollection<BenchRow>("orders");
      db.batch((tx) => {
        const txOrders = tx.collection<BenchRow>("orders");
        for (const row of rows) {
          txOrders.insert(row);
        }
      });
      const query = collection
        .where({ status: "pending" })
        .orderBy("amount", "desc")
        .limit(LIMIT);
      unsubscribe = query.subscribe((result) => {
        onDelivery(result.map((r) => ({ id: r.id, amount: r.amount })));
      });
    },
    update(id, amount) {
      if (!collection!.update(id, { amount })) {
        throw new Error(`bananaDB update missed ${id}`);
      }
    },
    teardown() {
      unsubscribe?.();
    },
  };
}
