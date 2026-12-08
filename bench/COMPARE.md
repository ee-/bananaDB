# Library Comparison: Live Top-50 over 100,000 Rows

Generated 2026-12-08T13:29:57.860Z by `npm run bench:compare`.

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
| **bananaDB** | 1.1.0 | sync in-memory | **0.016 ms** | 0.060 ms | 79.3 ms | 16.1 MiB | **7.0 KiB** |
| Plain `Map` + sort | v22.23.2 | sync in-memory | 5.44 ms | 10.7 ms | 12.3 ms | 3.6 MiB | 0 KiB |
| TinyBase | 10.1.0 | sync in-memory | 6.62 ms | 20.0 ms | 263 ms | 34.6 MiB | 15.4 KiB |
| LokiJS | 1.5.12 | sync in-memory | 8.25 ms | 12.3 ms | 538 ms | 13.5 MiB | 20.3 KiB |
| RxDB (memory, async) | 17.6.0 | async doc DB | 0.032 ms | 8.93 ms | 161 ms | 75.6 MiB | 45.2 KiB |

## Adapter notes

- **bananaDB**: built ESM entry (`dist/index.js`), bulk loaded in `db.batch`, subscribed via `where({ status: "pending" }).orderBy("amount", "desc").limit(50).subscribe()`.
- **Plain `Map` + sort**: zero-dependency baseline storing rows in a `Map` and running `filter + sort + slice(0, 50)` on each update.
- **TinyBase**: `createStore()` loaded in `store.transaction()`, `createQueries(store)` with `where("status", "pending")`, subscribed via `addResultTableListener` reading `getResultSortedRowIds("top50", "amount", true, 0, 50)`.
- **LokiJS**: `addCollection` with `indices: ["id", "amount"]`, `clone: false`, `disableMeta: true`, plus persistent `DynamicView` (`applyFind` + `applySortCriteria([["amount", true], ["id", false]])`).
- **RxDB**: `getRxStorageMemory()` with compound index `["status", "amount", "id"]`, `bulkInsert` in 5,000-row chunks, subscribed via `collection.find(...).$` Observable. RxDB is asynchronous and includes JSON schema validation and replication primitives that bananaDB does not offer.
- **Dexie** is omitted because it targets IndexedDB persistence rather than synchronous in-memory queries.

Every adapter runs in its own fresh Node process with `--expose-gc`. Outside the timed interval, delivered top-50 snapshots are verified against an independent reference model. Bundle sizes are measured with `esbuild --bundle --minify --format=esm --platform=browser --target=es2022` and `gzip -9`.

## Per-round results

### bananaDB (1.1.0)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.016 ms | 0.056 ms | 79.3 ms | 16.1 MiB | 55350 |
| 2 | 0.016 ms | 0.063 ms | 80.1 ms | 16.1 MiB | 55580 |
| 3 | 0.016 ms | 0.060 ms | 80.8 ms | 16.1 MiB | 45072 |
| 4 | 0.016 ms | 0.068 ms | 79.1 ms | 16.1 MiB | 44586 |
| 5 | 0.016 ms | 0.055 ms | 79.1 ms | 16.1 MiB | 46323 |

### Plain `Map` + sort (v22.23.2)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 5.31 ms | 10.8 ms | 12.3 ms | 3.6 MiB | 161 |
| 2 | 5.48 ms | 11.0 ms | 12.7 ms | 3.6 MiB | 157 |
| 3 | 5.41 ms | 10.7 ms | 12.1 ms | 3.6 MiB | 159 |
| 4 | 5.44 ms | 9.95 ms | 12.3 ms | 3.6 MiB | 158 |
| 5 | 5.47 ms | 10.6 ms | 12.0 ms | 3.6 MiB | 157 |

### TinyBase (10.1.0)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 6.68 ms | 18.2 ms | 266 ms | 34.6 MiB | 143 |
| 2 | 6.57 ms | 20.7 ms | 247 ms | 34.6 MiB | 144 |
| 3 | 6.79 ms | 19.9 ms | 257 ms | 34.6 MiB | 139 |
| 4 | 6.62 ms | 20.0 ms | 263 ms | 34.6 MiB | 145 |
| 5 | 6.58 ms | 21.0 ms | 268 ms | 34.6 MiB | 145 |

### LokiJS (1.5.12)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 8.25 ms | 15.0 ms | 559 ms | 13.5 MiB | 117 |
| 2 | 8.95 ms | 12.3 ms | 538 ms | 13.5 MiB | 112 |
| 3 | 7.07 ms | 11.0 ms | 528 ms | 13.5 MiB | 133 |
| 4 | 8.99 ms | 15.8 ms | 542 ms | 13.5 MiB | 109 |
| 5 | 7.65 ms | 10.8 ms | 537 ms | 13.5 MiB | 130 |

### RxDB (memory, async) (17.6.0)

| Round | p50 | p99 | Cold start | Retained heap | Updates/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.032 ms | 8.90 ms | 161 ms | 75.6 MiB | 4367 |
| 2 | 0.032 ms | 9.36 ms | 162 ms | 75.6 MiB | 4329 |
| 3 | 0.032 ms | 9.14 ms | 161 ms | 75.6 MiB | 4281 |
| 4 | 0.032 ms | 8.93 ms | 160 ms | 75.8 MiB | 4351 |
| 5 | 0.032 ms | 8.65 ms | 162 ms | 75.6 MiB | 4431 |

## Reproduce

```sh
npm run bench:compare
```

Raw JSON: [bench/results/compare.json](results/compare.json).
