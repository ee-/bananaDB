# bananaDB v0.1 benchmarks

Reproducible Node and Chromium comparison at 10,000 and 100,000 orders. The
benchmark core in `bench/core/` is pure TypeScript with no Node built-ins and is
bundled for the browser; the runners only add environment capture and file I/O.

## Commands

```sh
npm install
npm run bench:node
npm run bench:browser
npm run bench:report
# or all three:
npm run bench

# Range-index read/write/memory report (ticket #14):
npm run bench:range

# Incremental ordered top-K gate (ticket #15), five fresh OS processes:
npm run bench:top50

# Batch commit cost and the range-index rebuild threshold (ticket #70):
npm run bench:batch-index

# Batch scaling at 16,000 or 160,000 synthetic rows, main thread:
npm run bench:batch-scale -- 10000

# Equality-index scale, 16,000 or 160,000 synthetic rows:
npm run bench:index -- 10000 indexed --gate
npm run bench:index -- 10000 commit --gate

# Five independent rounds per runtime, release summary:
npm run bench:release
```

`bench:browser` uses Playwright Chromium (required) and tries WebKit. If WebKit
is unavailable, the run records a measurement gap in `bench/results/gaps.json`
and the report; it is not a failure. Commands are run from the repository root.

## What is measured

- Fixed seed `20261202`; deterministic rows with scalar business fields and
  48–95 character payload strings.
- Scales: 10,000 rows × 30,000 YCSB ops and 100,000 rows × 15,000 YCSB ops per
  workload; 3,000/1,500 warmup ops; three timed repetitions. A discarded
  warmup run precedes point, bulk, serial, and order cases; cold-start samples
  are fresh by design.
- YCSB-derived workloads A (50/50 read/update), B (95/5), C (100% read), with
  80% of key choices from the hot 20% of rows.
- Cold-start first write, bulk load, serial inserts after load (8 prebuilt
  fresh stores × 50 batches × 50 inserts = 20,000 inserts in the throughput
  pass; the latency pass is one 2,500-insert store), and five
  order-backfill rounds (mark a top-50 order done and re-query the amount-desc
  top 50 with the next order backfilling). Each timed backfill round includes
  only the update and the post-update top-50 re-query; the pre-update top-50
  fetch/validation and the post-timing assertions run outside the timer.
- Implementations: raw `Map`/array baseline (no validation or read copies),
  bananaDB through its public API, and LokiJS 1.5.12 with
  `indices: ["id"]`, `clone: true`, `disableMeta: true`.
- Correctness runs before timing on separate instances: read values, update
  hit flags, top-50 key arrays, and sorted state digests are compared with an
  independent reference. Timed runs start from fresh instances and discard
  warmups.
- Throughput and latency are measured in separate passes for point,
  bulk-load, and serial-insert workloads. Each timed repetition times the
  full operation loop between one `performance.now()` pair for throughput,
  then replays the same operations on a second fresh store with per-operation
  timers for p50/p99. Throughput never includes per-operation timers, and the
  latency pass's elapsed time is not used for throughput. Throughput loops
  consume read/update results into a numeric sink and keep timed stores
  reachable on `globalThis` so JIT dead-code elimination cannot remove
  operations; sink and retention overhead is included in throughput. Latency
  passes consume results outside the timed region. Serial-insert
  throughput prebuilds 8 dataset-loaded fresh stores outside the timer and
  times one loop that inserts all 2,500 serial records into each (20,000
  inserts); the latency pass is one 2,500-insert store.
- Clock resolution is the smallest positive delta across 10,000 consecutive
  `performance.now()` pairs and is recorded as `clockResolutionMs`; 0 means the
  runtime quantized every observed pair to 0 ms.
- Timer-pair overhead is calibrated before timing (warmup plus empty
  `performance.now()` pairs, median) and recorded as `timerOverheadMs` in the
  JSON metadata.
- Point workloads record read and update statistics separately: count,
  wall-clock throughput, p50, and p99. Throughput repeats each workload four
  times on the same fresh store; counts remain one replay, while rates use
  four times the count over the single elapsed time. Overall totals are
  retained, aggregates are medians across repetitions, and YCSB C has zero
  updates, which the report renders as `—`.
- All measured workloads run single-threaded on the main thread/event loop;
  no workers are used.
- Node and Chromium replay the same seed, deterministic dataset, and operation
  sequence from the shared `bench/core` code. Chromium's `performance.now()`
  resolution still quantizes throughput; four throughput replays span more
  ticks, but the report does not present those rates as exact. Sub-resolution
  latency values are shown as `0` and labeled.

The whole suite is intentionally bounded (roughly 6M measured point operations
from four throughput replays plus one latency replay, plus setup and validation)
to target under ~10 minutes per runtime. Correctness checks are not reduced.

## Output

- `bench/results/v0.1-node.json` — per-run aggregates, timer calibration,
  and environment.
- `bench/results/v0.1-chrome.json` — same in Chromium.
- `bench/results/v0.1-webkit.json` — only when WebKit runs.
- `bench/results/gaps.json` — optional-runtime measurement gaps.
- `bench/results/top50.json` and `bench/TOP50.md` — incremental top-K spec gate,
  a random-target arbitrary-amount write trace, per-round latencies, aggregate
  p50/p99, throughput, memory, cold start, comparison modes, and core/optional
  gzip sizes.
- `bench/results/batch-index.json` and `bench/BATCH-INDEX.md` — batch commit
  cost by changed-row count and the evidence for the 1,024-row range-index
  rebuild threshold.
- `bench/REBUILD-SKIP.md` — random-target write trace before and after the
  top-K rebuild skip (ticket #69).
- `bench/results/release/baseline.json` and `baseline.md` — five-round release
  aggregate, per-round raw data, spreads, retained memory, core size, and
  browser versions. `BANANADB_RELEASE_SMOKE=1` writes `smoke.json` and `smoke.md`
  instead and never claims a baseline. `BANANADB_RELEASE_ROUNDS` sets rounds per
  runtime; the default browser channel is Google Chrome Stable.
- `batch-scale` writes no file: `node --expose-gc bench/batch-scale.mjs
  <1000|10000> [map]` prints one JSON line with hydration ms, retained heap MB,
  and batch p50/p95 (the `map` argument measures the plain-`Map` control
  instead). It runs a single process on the main thread only, over five
  synthetic collections with row factors 1/8/3/2/2. Unlike the other runners it
  performs no file I/O and captures no environment; that deliberate difference
  means its line is only comparable when the environment is recorded
  separately.
- `index-scale` writes no file: `bench/index-scale.mjs <1000|10000>
  [scan|indexed|commit] [--gate]` prints hydration with index backfill,
  retained heap, three equality-query percentiles, two-row batch p50/p95, and
  the paired `onCommit` overhead. `scan` is the no-index baseline; `indexed`
  declares four indexes; `commit` measures the same batch with and without one
  listener. Use a fresh `node --expose-gc` process per line.
- `bench/REPORT.md` — generated only from the JSON by `bench/report.ts`;
  rerunning the report after new results replaces it.

`bench/REFERENCE.md` records the pre-registered release host, commands,
measurement definitions, and baseline status. The release runner validates that
every round uses the canonical seed, scales, and workload/implementation matrix,
and that browser rounds all report the same version.

The differential scenario tests are separate from the benchmark suite:
`npm run test:seeds` replays the default seeds in Node, and `BANANADB_SEEDS` can
override the seed list for both `test:seeds` and `test:browser`.

The candidate targets used in the report are 2,000,000 point reads/s,
200,000 updates/s measured against YCSB A's update throughput (YCSB A is a
50/50 read/update mix, so its reads are excluded from that gap), and a 10 KiB
(10,240-byte) gzip budget for the core, matching the spec's 10 KB target. Bundle sizes are measured with esbuild minification and gzip level 9.

The committed run's 10k read verdicts and all mixed-write verdicts are clear
passes. The 100k read verdicts are provisional: they come from a single
full-suite run with three timed repetitions per point case, the observed
full-run Chromium native 100k spread reached ~36%, and the bananaDB 100k YCSB C
median moved across benchmark revisions. Treat 100k read margins below ~1.5×
as noise, not proof of target attainment.
