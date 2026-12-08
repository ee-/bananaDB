# Incremental ordered top-K report (ticket #15)

Generated 2026-12-08T16:44:48.415Z by `npm run bench:top50`.

## Environment

| Field | Value |
| --- | --- |
| Node | v22.23.2 |
| V8 | 12.4.254.21-node.56 |
| OS / arch | darwin 25.5.0 / arm64 |
| CPU | Apple M5 Max |
| Rows | 100000 |
| Top-K limit | 50 |
| Rounds (fresh OS processes) | 5 |
| Seed / spec gate trace | 20261202, deterministic updates of one current top-50 row |
| Write trace | deterministic random row + arbitrary 0–999 amount |

## Quiet-machine evidence

Preflight load: 2.46 / 2.97 / 2.79; postflight load: 2.28 / 2.71 / 2.71.

| Round | Load start | Load end | Node/Chrome/Playwright start | Node/Chrome/Playwright end | Other active start→end | Heavy start→end |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 2.46 / 2.97 / 2.79 | 2.73 / 2.98 / 2.80 | 8/0/0 | 8/0/0 | 0→0 | 0→0 |
| 2 | 2.73 / 2.98 / 2.80 | 2.47 / 2.88 / 2.77 | 8/0/0 | 8/0/0 | 0→0 | 0→0 |
| 3 | 2.47 / 2.88 / 2.77 | 2.61 / 2.86 / 2.76 | 8/0/0 | 8/0/0 | 0→0 | 0→0 |
| 4 | 2.61 / 2.86 / 2.76 | 2.44 / 2.79 / 2.74 | 8/0/0 | 8/0/0 | 0→0 | 0→0 |
| 5 | 2.44 / 2.79 / 2.74 | 2.28 / 2.71 / 2.71 | 8/0/0 | 8/0/0 | 0→0 | 0→0 |

Quiet monitor: 94 samples at 2000 ms; other node/chrome/playwright heavy: 0. Preflight/postflight heavy outside the benchmark tree: 0/0.

Process counts include idle development helpers; `active` and `heavy` exclude the benchmark process tree. The gate aborts if another node/chrome/playwright process reaches the heavy threshold.

## Method

- Packed public ESM entry. Tarball SHA-256: `06fef55a256c0c6a4b2fb8a5688d8e8bd875523aee06f1b235c917018151ff08`.

- Gate dataset: 100,000 rows, 50% `status: pending`, 1,000 duplicated amount values, string ids with key-ascending tie order.
- Each round starts a fresh OS process, captures load/process/runtime evidence at start and end, fills the dataset, builds the subscription and shared amount index, then runs 100 warmup updates followed by 1,000 timed updates.
- A preflight/postflight `ps` snapshot plus a 2 s monitor excludes the benchmark process tree and records other node/chrome/playwright work; the gate aborts if another such process is heavy.
- Each timed interval starts before `orders.update(id, { amount })` and ends in the subscriber callback. Every timed gate delivery is compared with full `query.exec()` with the range index disabled and with an independent array model, outside the timed interval.
- The full re-execution comparison uses the same process after unsubscribing the incremental subscription and disabling the range index; it shares the already-maintained index write cost and runs 300 timed updates after 50 warmups.
- The multiple-subscriber comparison uses five independent subscriptions on the same query; latency ends at the last subscriber callback. Match-rate scenarios use 25%, 50%, and 75% boolean match fields.
- The random-target arbitrary-amount trace updates a random row to a random 0–999 amount. Latency covers `orders.update()` including the synchronous commit, index splice, and any notification. It is write-cost evidence for middle/head splices, not a second ordered top-K comparison.
- Unordered early-stop is a hand-rolled insertion-order model scan that stops after 50 matching rows. It is a model reference, not a library path; bananadb delivers only ordered results.

## Spec gate: 100k rows, one subscriber

| Round | p50 ms | p99 ms | updates/s |
| ---: | ---: | ---: | ---: |
| 1 | 0.0594 | 0.0848 | 16743 |
| 2 | 0.0613 | 0.0872 | 16262 |
| 3 | 0.0683 | 0.0920 | 14653 |
| 4 | 0.0605 | 0.0865 | 16354 |
| 5 | 0.0604 | 0.0867 | 16383 |

- Pooled p50: **0.0618 ms**; pooled p99: **0.0882 ms**
- Per-round p99 median: 0.0867 ms (min 0.0848, max 0.0920)
- Median throughput: 16354 updates/s
- Target p99 < 16 ms every round and pooled: **PASS**
- 1 ms stretch every round and pooled: **PASS**

## Comparisons

| Mode | p50 median of round medians | p99 median of round p99s | aggregate p99 | median updates/s |
| --- | ---: | ---: | ---: | ---: |
| Incremental ordered top-K | 0.0605 ms | 0.0867 ms | 0.0882 ms | 16354 |
| Full re-execution | 17.3426 ms | 24.1693 ms | 24.3811 ms | 57 |
| Five subscribers | 0.0240 ms | 0.0828 ms | 0.0817 ms | 32994 |
| Incremental, 25% match | 0.0097 ms | 0.0638 ms | 0.0657 ms | 70946 |
| Incremental, 50% match | 0.0064 ms | 0.0474 ms | 0.0487 ms | 103431 |
| Incremental, 75% match | 0.0063 ms | 0.0472 ms | 0.0473 ms | 101563 |

Unordered limit early-stop cost reference: p50 0.0013 ms, p99 0.0018 ms over 1000 scans. Hand-rolled model scan, not a shipped library path; not order-preserving and not used for delivery.

## Random-target write trace (middle/head splices)

| Round | p50 ms | p99 ms | writes/s | deliveries | rebuilds |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.1203 | 0.2248 | 8422 | 0 | 0 |
| 2 | 0.1165 | 0.2107 | 8617 | 0 | 0 |
| 3 | 0.1132 | 0.2125 | 8863 | 0 | 0 |
| 4 | 0.1134 | 0.2092 | 8826 | 0 | 0 |
| 5 | 0.1194 | 0.2268 | 8390 | 0 | 0 |

- Pooled p50: **0.1170 ms**; pooled p99: **0.2162 ms**
- Per-round p99 median: 0.2125 ms (min 0.2092, max 0.2268)
- Median throughput: 8617 writes/s; median timed deliveries: 0; median cache rebuilds: 0
- This trace updates a random row to an arbitrary 0–999 amount, so the shared sorted array splices at arbitrary middle/head positions. The spec gate above instead updates current top rows near the index tail and is kept unchanged.

## Memory, cold start, size

| Measurement | Median |
| --- | ---: |
| Dataset fill | 74.8080 ms |
| Cold start (create + fill + subscribe/index build) | 105.5116 ms |
| Heap after fill + model | 33.3 MiB |
| Heap after subscription | 34.9 MiB |
| Subscription/index delta | 1.6 MiB |
| Core gzip | 8847 B of 10240 B (within budget) |
| Optional bananadb-offline gzip | 13647 B |
| Optional lokijs gzip | 20837 B |

Heap figures include the independent array model used for validation, so they are not a pure production-memory measurement. Core includes the top-K path; the offline entry is reported separately.

## Reproduce

```sh
npm ci
npm run bench:top50
```

Raw per-round JSON: `bench/results/top50.json`. This command was run 5 times in separate OS processes.
