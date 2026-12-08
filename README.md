<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ee-/bananaDB/main/docs/assets/logo-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/ee-/bananaDB/main/docs/assets/logo-light.svg" />
  <img alt="bananaDB" src="https://raw.githubusercontent.com/ee-/bananaDB/main/docs/assets/logo-light.svg" width="210" height="44" />
</picture>

**bananaDB** is a 7.0 KiB, zero-dependency JavaScript database with live queries, atomic multi-collection batches, boundary copies, and optional IndexedDB persistence. A live top-50 query over 100,000 rows takes 0.016 ms per update.

Each `createDb()` returns an isolated, disposable in-memory store: synchronous, no global state, no `eval`, no Node built-ins. Runs in browsers (including MV3 extensions and webviews) and Node.js 20+.

[![npm](https://img.shields.io/npm/v/@ee-/bananadb?color=f5d90a&labelColor=222)](https://www.npmjs.com/package/@ee-/bananadb)
[![gzip size](https://img.shields.io/badge/gzip-7.0%20KiB-f5d90a?labelColor=222)](https://github.com/ee-/bananaDB/blob/main/bench/COMPARE.md)
[![dependencies](https://img.shields.io/badge/dependencies-0-f5d90a?labelColor=222)](package.json)

```sh
npm install @ee-/bananadb
```

## A live leaderboard in ten lines

```ts
import { createDb } from "@ee-/bananadb";

const db = createDb();
const players = db.createCollection<{ id: string; score: number }>("players");

players.where({}).orderBy("score", "desc").limit(3).subscribe(console.log);

players.insert({ id: "ada", score: 120 });
players.insert({ id: "grace", score: 150 });
players.update("ada", { score: 300 }); // ada jumps to first; listener receives the new top 3
```

The listener runs synchronously with the current result, then only when the top three change. Writes across collections are atomic via `db.batch`: if anything throws, nothing lands.

## Fast where it counts

Live top-50 query over 100,000 rows, one update at a time (Node, 5 fresh processes):

| Library | Update (p50) | Cold start | Gzip |
| --- | ---: | ---: | ---: |
| **bananaDB** | **0.016 ms** | 79.3 ms | **7.0 KiB** |
| Plain `Map` + sort | 5.44 ms | 12.3 ms | 0 KiB |
| TinyBase | 6.62 ms | 263 ms | 15.4 KiB |
| LokiJS | 8.25 ms | 538 ms | 20.3 KiB |
| RxDB (memory, async) | 0.032 ms | 161 ms | 45.2 KiB |

Same dataset and verified top-50 output across all rows (RxDB is async with schema and replication primitives; Dexie is IndexedDB-only). Full report (p99, heap, versions): [bench/COMPARE.md](https://github.com/ee-/bananaDB/blob/main/bench/COMPARE.md). Reproduce: `npm run bench:compare`.

## Use with React

```ts
// Define once (or memoize) so the subscription stays stable across renders
const top3Query = players.where({}).orderBy("score", "desc").limit(3);

function Leaderboard() {
  const top3 = useLiveQuery(top3Query);
  return top3.map((p) => `${p.id}: ${p.score}`).join(", ");
}
```

The hook is a thin `useSyncExternalStore` wrapper over `query.exec()` and `query.subscribe()`:

<details>
<summary>Show the hook</summary>

```ts
import { useMemo, useSyncExternalStore } from "react";
import type { Query } from "@ee-/bananadb";

function useLiveQuery<T>(query: Query<T>): T[] {
  const store = useMemo(() => {
    let snapshot = query.exec();
    return {
      getSnapshot: () => snapshot,
      subscribe: (onChange: () => void) => {
        let initial = true;
        return query.subscribe((rows) => {
          snapshot = rows;
          if (initial) {
            initial = false;
            return;
          }
          onChange();
        });
      },
    };
  }, [query]);

  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
```

</details>

## Keep data across restarts

`@ee-/bananadb/offline` adds IndexedDB persistence with strict durability, a single-writer Web Lock (a second tab receives `busy`), and SHA-256 checksummed JSON backups. Desktop Chromium over HTTPS or localhost only; offline queries use full re-execution, not the incremental top-K path.

```ts
import { createOfflineDb } from "@ee-/bananadb/offline";

const db = await createOfflineDb({ name: "app", collections: ["tasks"] });
await db.batch((tx) => {
  tx.collection<{ id: string; done: boolean }>("tasks").insert({ id: "ship-it", done: false });
});
```

See [offline mode](https://github.com/ee-/bananaDB/blob/main/docs/offline.md) and [browser support](docs/SUPPORT.md).

## Where it fits

Games and simulations, Office.js add-ins, MV3 browser extensions, high-frequency live dashboards, and local-first single-user tools.

Records are flat objects of strings, finite numbers, booleans, and `null`. If you need SQL, joins, nested documents, multi-tab writes, or server sync, reach for a heavier engine.

## Go deeper

[API reference](https://github.com/ee-/bananaDB/blob/main/docs/api.md) ·
[Offline mode](https://github.com/ee-/bananaDB/blob/main/docs/offline.md) ·
[Browser support](docs/SUPPORT.md) ·
[Migration](MIGRATION.md) ·
[Changelog](CHANGELOG.md) ·
[Contributing](https://github.com/ee-/bananaDB/blob/main/CONTRIBUTING.md)

[MIT](LICENSE)
