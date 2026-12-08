# Library Comparison: Live Top-50 over 100,000 Rows

Generated 2026-12-08T16:37:40.211Z by `npm run bench:compare`.

## Environment

| Field | Value |
| --- | --- |
| Node | v22.23.2 (V8 12.4.254.21-node.56) |
| OS / arch | darwin 25.5.0 / arm64 |
| CPU | Apple M5 Max |
| Dataset | 100,000 rows (50% `status: "pending"`, 1,000 duplicated amounts) |
| Query | `status = "pending"`, ordered by `amount desc`, `limit 50` |
| Rounds | 5 fresh OS processes per library (50 warmup + 200 timed updates each) |

## Summary (median of 5 rounds)

| Library | Version | Model | Update p50 | Update p99 | Cold start | Retained heap | Bundle (gzip) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| **bananaDB** | 1.1.0 | sync in-memory | **0.009 ms** | 0.048 ms | 59.1 ms | 11.4 MiB | **8.6 KiB** |
| Plain `Map` + full sort | v22.23.2 | sync in-memory | 5.65 ms | 19.5 ms | 17.8 ms | 9.7 MiB | 0 KiB |
| Plain `Map` + sorted array | v22.23.2 | sync in-memory | 0.095 ms | 0.106 ms | 13.3 ms | 12.7 MiB | 0 KiB |
| TinyBase | 10.1.0 | sync in-memory | 7.03 ms | 18.7 ms | 270 ms | 34.6 MiB | 15.4 KiB |
| LokiJS | 1.5.12 | sync in-memory | 6.97 ms | 9.49 ms | 558 ms | 13.5 MiB | 20.3 KiB |
| RxDB (memory, async) | 17.6.0 | async doc DB | 0.037 ms | 7.91 ms | 170 ms | 75.6 MiB | 45.2 KiB |

## Adapter notes

- **bananaDB**: built ESM entry (`dist/index.js`), bulk loaded in `db.batch`, subscribed via `where({ status: "pending" }).orderBy("amount", "desc").limit(50).subscribe()`.
- **Plain `Map` + full sort**: zero-dependency baseline storing rows in a `Map` and running `filter + sort + slice(0, 50)` on each update.
- **Plain `Map` + sorted array**: the same `Map` store with pending rows kept in an `amount desc, id asc` array, so each update removes and re-inserts one entry with binary search and a splice instead of re-sorting.
- **TinyBase**: `createStore()` loaded in `store.transaction()`, `createQueries(store)` with `where("status", "pending")`, subscribed via `addResultTableListener` reading `getResultSortedRowIds("top50", "amount", true, 0, 50)`.
- **LokiJS**: `addCollection` with `indices: ["id", "amount"]`, `clone: false`, `disableMeta: true`, plus persistent `DynamicView` (`applyFind` + `applySortCriteria([["amount", true], ["id", false]])`).
- **RxDB**: `getRxStorageMemory()` with compound index `["status", "amount", "id"]`, `bulkInsert` in 5,000-row chunks, subscribed via `collection.find(...).$` Observable. RxDB is asynchronous and includes JSON schema validation and replication primitives that bananaDB does not offer.
- **Dexie** is omitted because it targets IndexedDB persistence rather than synchronous in-memory queries.

Every adapter runs in its own fresh Node process with `--expose-gc`. Outside the timed interval, delivered top-50 snapshots are verified against an independent reference model. Bundle sizes are measured with `esbuild --bundle --minify --format=esm --platform=browser --target=es2022` and `gzip -9`.

## Per-round results

### bananaDB (1.1.0)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.009 ms | 0.040 ms | 61.2 ms | 11.4 MiB | 94293 |
| 2 | 0.009 ms | 0.036 ms | 59.1 ms | 11.4 MiB | 95879 |
| 3 | 0.009 ms | 0.048 ms | 59.1 ms | 11.4 MiB | 86423 |
| 4 | 0.009 ms | 0.050 ms | 59.0 ms | 11.4 MiB | 89080 |
| 5 | 0.009 ms | 0.048 ms | 58.9 ms | 11.4 MiB | 95300 |

### Plain `Map` + full sort (v22.23.2)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 5.47 ms | 20.0 ms | 17.8 ms | 9.7 MiB | 172 |
| 2 | 5.65 ms | 19.3 ms | 17.9 ms | 9.7 MiB | 168 |
| 3 | 5.60 ms | 18.4 ms | 17.8 ms | 9.7 MiB | 169 |
| 4 | 5.70 ms | 19.5 ms | 17.8 ms | 9.7 MiB | 165 |
| 5 | 5.73 ms | 19.7 ms | 17.8 ms | 9.7 MiB | 164 |

### Plain `Map` + sorted array (v22.23.2)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.095 ms | 0.107 ms | 13.4 ms | 12.7 MiB | 10480 |
| 2 | 0.091 ms | 0.102 ms | 13.3 ms | 12.7 MiB | 10838 |
| 3 | 0.095 ms | 0.106 ms | 13.2 ms | 12.7 MiB | 10443 |
| 4 | 0.095 ms | 0.105 ms | 13.5 ms | 12.7 MiB | 10415 |
| 5 | 0.095 ms | 0.108 ms | 13.0 ms | 12.7 MiB | 10419 |

### TinyBase (10.1.0)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 6.77 ms | 18.6 ms | 256 ms | 34.6 MiB | 141 |
| 2 | 7.01 ms | 21.4 ms | 270 ms | 34.6 MiB | 136 |
| 3 | 7.03 ms | 18.6 ms | 272 ms | 34.6 MiB | 136 |
| 4 | 7.06 ms | 20.0 ms | 267 ms | 34.6 MiB | 135 |
| 5 | 7.07 ms | 18.7 ms | 274 ms | 34.6 MiB | 135 |

### LokiJS (1.5.12)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 6.97 ms | 9.71 ms | 548 ms | 13.5 MiB | 140 |
| 2 | 6.95 ms | 8.86 ms | 558 ms | 13.5 MiB | 140 |
| 3 | 7.15 ms | 11.1 ms | 554 ms | 13.5 MiB | 135 |
| 4 | 7.06 ms | 9.05 ms | 582 ms | 13.5 MiB | 140 |
| 5 | 6.78 ms | 9.49 ms | 573 ms | 13.5 MiB | 144 |

### RxDB (memory, async) (17.6.0)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.039 ms | 7.91 ms | 172 ms | 75.6 MiB | 4635 |
| 2 | 0.035 ms | 8.89 ms | 166 ms | 75.7 MiB | 4631 |
| 3 | 0.036 ms | 8.04 ms | 169 ms | 75.6 MiB | 4596 |
| 4 | 0.038 ms | 7.07 ms | 170 ms | 75.6 MiB | 4453 |
| 5 | 0.037 ms | 7.54 ms | 171 ms | 75.6 MiB | 4739 |

## Reproduce

```sh
npm run bench:compare
```

Raw JSON: [bench/results/compare.json](results/compare.json).
