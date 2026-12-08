import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createQueries, createStore, type Queries, type Store } from "tinybase";
import { LIMIT, type CompareAdapter, type TopEntry } from "../shared.js";

const pkg = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../node_modules/tinybase/package.json", import.meta.url)),
    "utf8",
  ),
) as { version: string };

export function createTinyBaseAdapter(): CompareAdapter {
  let store: Store | undefined;
  let queries: Queries | undefined;
  let listenerId: string | undefined;

  function mapIds(ids: readonly string[]): TopEntry[] {
    const result: TopEntry[] = new Array(ids.length);
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i]!;
      result[i] = {
        id,
        amount: queries!.getResultCell("top50", id, "amount") as number,
      };
    }
    return result;
  }

  return {
    name: "tinybase",
    label: "TinyBase",
    model: "sync in-memory",
    version: pkg.version,
    setup(rows, onDelivery) {
      store = createStore();
      store.transaction(() => {
        for (const row of rows) {
          store!.setRow("orders", row.id, {
            status: row.status,
            amount: row.amount,
          });
        }
      });
      queries = createQueries(store);
      queries.setQueryDefinition("top50", "orders", ({ select, where }) => {
        select("amount");
        where("status", "pending");
      });
      listenerId = queries.addResultTableListener("top50", () => {
        onDelivery(
          mapIds(queries!.getResultSortedRowIds("top50", "amount", true, 0, LIMIT)),
        );
      });
      // Initial delivery
      onDelivery(mapIds(queries.getResultSortedRowIds("top50", "amount", true, 0, LIMIT)));
    },
    update(id, amount) {
      store!.setCell("orders", id, "amount", amount);
    },
    teardown() {
      if (queries && listenerId) {
        queries.delListener(listenerId);
      }
    },
  };
}
