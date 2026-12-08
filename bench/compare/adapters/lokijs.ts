import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Loki from "lokijs";
import { LIMIT, type BenchRow, type CompareAdapter, type TopEntry } from "../shared.js";

const pkg = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../node_modules/lokijs/package.json", import.meta.url)),
    "utf8",
  ),
) as { version: string };

export function createLokiAdapter(): CompareAdapter {
  let collection: Loki.Collection<BenchRow> | undefined;
  let dv: Loki.DynamicView<BenchRow> | undefined;
  let deliver: ((top: readonly TopEntry[]) => void) | undefined;

  function readTop(): TopEntry[] {
    const data = dv!.data();
    const n = Math.min(LIMIT, data.length);
    const out: TopEntry[] = new Array(n);
    for (let i = 0; i < n; i += 1) {
      const row = data[i]!;
      out[i] = { id: row.id, amount: row.amount };
    }
    return out;
  }

  return {
    name: "lokijs",
    label: "LokiJS",
    model: "sync in-memory",
    version: pkg.version,
    setup(rows, onDelivery) {
      deliver = onDelivery;
      const db = new Loki("bananadb-compare.db");
      collection = db.addCollection<BenchRow>("orders", {
        indices: ["id", "amount"],
        clone: false,
        disableMeta: true,
      });
      for (const row of rows) {
        collection.insert({ ...row });
      }
      dv = collection.addDynamicView("top50", { persistent: true });
      dv.applyFind({ status: "pending" });
      dv.applySortCriteria([
        ["amount", true],
        ["id", false],
      ]);
      deliver(readTop());
    },
    update(id, amount) {
      const doc = collection!.by("id", id);
      if (doc === undefined) throw new Error(`LokiJS update missed ${id}`);
      (doc as { amount: number }).amount = amount;
      collection!.update(doc);
      deliver!(readTop());
    },
  };
}
