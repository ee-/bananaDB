# Library Comparison: Live Top-50 over 100,000 Rows

Generated 2026-12-08T15:25:57.571Z by `npm run bench:compare`.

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
| **bananaDB** | 1.1.0 | sync in-memory | **0.008 ms** | 0.035 ms | 57.3 ms | 11.4 MiB | **8.6 KiB** |
| Plain `Map` + full sort | v22.23.2 | sync in-memory | 5.52 ms | 20.8 ms | 17.7 ms | 9.7 MiB | 0 KiB |
| Plain `Map` + sorted array | v22.23.2 | sync in-memory | 0.092 ms | 0.105 ms | 13.3 ms | 12.7 MiB | 0 KiB |
| TinyBase | 10.1.0 | sync in-memory | 6.60 ms | 19.9 ms | 248 ms | 34.6 MiB | 15.4 KiB |
| LokiJS | 1.5.12 | sync in-memory | 5.67 ms | 10.0 ms | 533 ms | 13.5 MiB | 20.3 KiB |
| RxDB (memory, async) | 17.6.0 | async doc DB | 0.033 ms | 7.89 ms | 157 ms | 75.6 MiB | 45.2 KiB |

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
| 1 | 0.008 ms | 0.031 ms | 60.1 ms | 11.4 MiB | 100439 |
| 2 | 0.009 ms | 0.053 ms | 61.8 ms | 11.4 MiB | 87413 |
| 3 | 0.008 ms | 0.038 ms | 57.3 ms | 11.4 MiB | 99598 |
| 4 | 0.008 ms | 0.035 ms | 56.4 ms | 11.4 MiB | 98853 |
| 5 | 0.008 ms | 0.028 ms | 56.3 ms | 11.4 MiB | 100720 |

### Plain `Map` + full sort (v22.23.2)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 5.52 ms | 20.2 ms | 17.5 ms | 9.7 MiB | 168 |
| 2 | 5.68 ms | 20.8 ms | 17.7 ms | 9.7 MiB | 162 |
| 3 | 5.62 ms | 21.1 ms | 18.8 ms | 9.7 MiB | 164 |
| 4 | 5.44 ms | 20.6 ms | 16.9 ms | 9.7 MiB | 169 |
| 5 | 5.44 ms | 20.9 ms | 17.8 ms | 9.7 MiB | 173 |

### Plain `Map` + sorted array (v22.23.2)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.091 ms | 0.105 ms | 13.3 ms | 12.7 MiB | 10960 |
| 2 | 0.091 ms | 0.103 ms | 12.9 ms | 12.7 MiB | 10980 |
| 3 | 0.092 ms | 0.103 ms | 13.4 ms | 12.7 MiB | 10847 |
| 4 | 0.094 ms | 0.107 ms | 13.3 ms | 12.7 MiB | 10679 |
| 5 | 0.094 ms | 0.110 ms | 13.2 ms | 12.7 MiB | 10594 |

### TinyBase (10.1.0)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 6.56 ms | 17.3 ms | 255 ms | 34.6 MiB | 146 |
| 2 | 6.71 ms | 21.2 ms | 249 ms | 34.6 MiB | 141 |
| 3 | 6.69 ms | 18.8 ms | 248 ms | 34.6 MiB | 143 |
| 4 | 6.60 ms | 19.9 ms | 246 ms | 34.6 MiB | 145 |
| 5 | 6.44 ms | 20.1 ms | 238 ms | 34.6 MiB | 148 |

### LokiJS (1.5.12)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 5.66 ms | 10.0 ms | 524 ms | 13.5 MiB | 165 |
| 2 | 5.88 ms | 9.58 ms | 533 ms | 13.5 MiB | 164 |
| 3 | 5.67 ms | 8.76 ms | 562 ms | 13.5 MiB | 172 |
| 4 | 5.62 ms | 12.1 ms | 564 ms | 13.5 MiB | 163 |
| 5 | 6.96 ms | 18.9 ms | 513 ms | 13.5 MiB | 116 |

### RxDB (memory, async) (17.6.0)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.034 ms | 8.24 ms | 162 ms | 75.6 MiB | 4716 |
| 2 | 0.032 ms | 7.52 ms | 157 ms | 75.6 MiB | 5216 |
| 3 | 0.033 ms | 7.89 ms | 156 ms | 75.9 MiB | 4884 |
| 4 | 0.035 ms | 8.23 ms | 157 ms | 75.6 MiB | 4610 |
| 5 | 0.033 ms | 7.13 ms | 157 ms | 75.8 MiB | 5369 |

## Reproduce

```sh
npm run bench:compare
```

Raw JSON: [bench/results/compare.json](results/compare.json).
