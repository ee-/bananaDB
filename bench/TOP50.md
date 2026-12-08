# Incremental ordered top-K report (ticket #15)

Generated 2026-12-08T15:29:23.319Z by `npm run bench:top50`.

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

Preflight load: 2.61 / 2.89 / 3.15; postflight load: 2.80 / 2.94 / 3.13.

| Round | Load start | Load end | Node/Chrome/Playwright start | Node/Chrome/Playwright end | Other active start→end | Heavy start→end |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 2.61 / 2.89 / 3.15 | 2.75 / 2.88 / 3.14 | 10/0/0 | 10/0/0 | 0→0 | 0→0 |
| 2 | 2.75 / 2.88 / 3.14 | 3.78 / 3.13 / 3.22 | 9/0/0 | 9/0/0 | 0→0 | 0→0 |
| 3 | 3.78 / 3.13 / 3.22 | 3.07 / 3.02 / 3.17 | 9/0/0 | 9/0/0 | 0→0 | 0→0 |
| 4 | 3.07 / 3.02 / 3.17 | 3.07 / 3.01 / 3.16 | 9/0/0 | 9/0/0 | 0→0 | 0→0 |
| 5 | 3.07 / 3.01 / 3.16 | 2.80 / 2.94 / 3.13 | 9/0/0 | 9/0/0 | 0→0 | 0→0 |

Quiet monitor: 95 samples at 2000 ms; other node/chrome/playwright heavy: 0. Preflight/postflight heavy outside the benchmark tree: 0/0.

Process counts include idle development helpers; `active` and `heavy` exclude the benchmark process tree. The gate aborts if another node/chrome/playwright process reaches the heavy threshold.

## Method

- Packed public ESM entry. Tarball SHA-256: `274d6ca64c7797f951317876ca321590c712e624e3776a061d3260d981117888`.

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
| 1 | 0.0666 | 0.1067 | 14808 |
| 2 | 0.0713 | 0.1059 | 13866 |
| 3 | 0.0614 | 0.0918 | 16110 |
| 4 | 0.0606 | 0.1129 | 15444 |
| 5 | 0.0631 | 0.1007 | 15592 |

- Pooled p50: **0.0650 ms**; pooled p99: **0.1052 ms**
- Per-round p99 median: 0.1059 ms (min 0.0918, max 0.1129)
- Median throughput: 15444 updates/s
- Target p99 < 16 ms every round and pooled: **PASS**
- 1 ms stretch every round and pooled: **PASS**

## Comparisons

| Mode | p50 median of round medians | p99 median of round p99s | aggregate p99 | median updates/s |
| --- | ---: | ---: | ---: | ---: |
| Incremental ordered top-K | 0.0631 ms | 0.1059 ms | 0.1052 ms | 15444 |
| Full re-execution | 17.0920 ms | 23.2984 ms | 24.1264 ms | 58 |
| Five subscribers | 0.0239 ms | 0.0977 ms | 0.1049 ms | 30409 |
| Incremental, 25% match | 0.0096 ms | 0.0591 ms | 0.0673 ms | 72897 |
| Incremental, 50% match | 0.0062 ms | 0.0572 ms | 0.0583 ms | 100364 |
| Incremental, 75% match | 0.0062 ms | 0.0461 ms | 0.0563 ms | 104926 |

Unordered limit early-stop cost reference: p50 0.0012 ms, p99 0.0018 ms over 1000 scans. Hand-rolled model scan, not a shipped library path; not order-preserving and not used for delivery.

## Random-target write trace (middle/head splices)

| Round | p50 ms | p99 ms | writes/s | deliveries | rebuilds |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.1190 | 0.2174 | 8586 | 0 | 0 |
| 2 | 0.1144 | 0.2017 | 8839 | 0 | 0 |
| 3 | 0.1176 | 0.2195 | 8503 | 0 | 0 |
| 4 | 0.1161 | 0.2133 | 8676 | 0 | 0 |
| 5 | 0.1185 | 0.2259 | 8292 | 0 | 0 |

- Pooled p50: **0.1168 ms**; pooled p99: **0.2195 ms**
- Per-round p99 median: 0.2174 ms (min 0.2017, max 0.2259)
- Median throughput: 8586 writes/s; median timed deliveries: 0; median cache rebuilds: 0
- This trace updates a random row to an arbitrary 0–999 amount, so the shared sorted array splices at arbitrary middle/head positions. The spec gate above instead updates current top rows near the index tail and is kept unchanged.

## Memory, cold start, size

| Measurement | Median |
| --- | ---: |
| Dataset fill | 74.0755 ms |
| Cold start (create + fill + subscribe/index build) | 104.7639 ms |
| Heap after fill + model | 33.3 MiB |
| Heap after subscription | 34.9 MiB |
| Subscription/index delta | 1.6 MiB |
| Core gzip | 8775 B of 10240 B (within budget) |
| Optional bananadb-offline gzip | 13652 B |
| Optional lokijs gzip | 20837 B |

Heap figures include the independent array model used for validation, so they are not a pure production-memory measurement. Core includes the top-K path; the offline entry is reported separately.

## Reproduce

```sh
npm ci
npm run bench:top50
```

Raw per-round JSON: `bench/results/top50.json`. This command was run 5 times in separate OS processes.
