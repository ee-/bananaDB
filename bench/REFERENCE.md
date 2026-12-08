# Release benchmark reference

**Historical record.** The figures below are from the 2026-12-02 five-round
release baseline on Node v26 and are kept as a historical record. They are not
the current published numbers. For the current set, see `README.md` (live
top-50 update, host and workload labelled), `bench/COMPARE.md` (library
comparison), and `bench/TOP50.md` (top-K gate), each with its committed results
JSON.

Pre-registered before any five-round baseline is measured.

## Host

- Machine: Apple M5 Max, 18 physical / 18 logical cores, about 36 GiB RAM (38,654,705,664 bytes)
- OS: macOS 26.5.2 (build 25F84), arm64
- Node: v26.14.0, npm 10.9.8
- Browser: release browser rounds default to **real Google Chrome Stable 158.0.8127.89** via Playwright `channel: "chrome"` (`/Applications/Google Chrome.app`). The recorded version is `meta.environment.browser` (`chrome 158.0.8127.89`). Override with `BANANADB_RELEASE_BROWSER_CHANNEL=chromium` to use the bundled Chromium for Playwright 1.65.2 (`chromium-1255`, Chrome for Testing 159.0.8154.6); CI uses that bundled path because it has no Chrome Stable.
- Date pre-registered: 2026-12-03
- Seed: 20261202 (`BENCH_SEED` in `bench/core/dataset.ts`)
- Benchmarks run alone on the machine: no other builds, tests, or browsers during a round.

## Commands

Full baseline (five rounds per runtime, spec-compliant):

```sh
npm ci
npm run bench:release
```

Reduced smoke (one round, tiny scales; not a baseline, written to `bench/results/release/smoke.json`):

```sh
BANANADB_RELEASE_SMOKE=1 npm run bench:release
```

Overrides: `BANANADB_RELEASE_ROUNDS=<n>` sets rounds per runtime. Output is `bench/results/release/baseline.json`.

Full-run duration: measured at 395 s (6 min 35 s) for five Node plus five browser rounds on 2026-12-02; see Status. The reduced smoke was about 37–40 s on this host.

## Measurement definitions

- Each round is a fresh OS process. Node and browser rounds never share JIT state, heap, or a page.
- Browser rounds run sequentially, never concurrently.
- Point latency p50/p99 come from the per-operation timed pass; percentiles use nearest-rank.
- Throughput comes from separately timed operation loops.
- Retained memory is measured per round after forced GC: Node `heapUsed` after `global.gc()`, browser `Runtime.getHeapUsage().usedSize` after CDP `HeapProfiler.collectGarbage`. The loaded bananaDB store stays reachable through a global across the GC read, then is released.
- Gzip core size: the `bananadb` entry from `src/index.ts`, minified with esbuild and gzipped at level 9. Budget: 10,240 bytes, enforced by `bench/release.ts`. Optional comparison entries (LokiJS) are reported separately and are not budgeted.
- Clock resolution: `clockResolutionMs` per round, the smallest positive delta observed across 10,000 consecutive `performance.now()` pairs. A value of 0 means every observed pair was quantized to 0 ms in that runtime.
- Timer-pair overhead: `timerOverheadMs` per round, the calibrated empty `performance.now()` pair overhead (not a clock resolution measurement).
- Between-round spread: min, max, absolute range, and relative spread around the median across the five rounds.
- Raw per-round results are kept in the summary JSON.

## Status

**Five-round baseline recorded** on 2026-12-02 from 19:36:52 to 19:43:27 UTC (395 s / 6 min 35 s), from the rebased release branch before the evidence commit. Host: Apple M5 Max, macOS 26.5.2 (Darwin 25.5.0), arm64; Node v26.14.0; Google Chrome Stable 158.0.8127.89 for all five browser rounds; LokiJS 1.5.12. Outputs: `bench/results/release/baseline.json` (raw per-round data) and `baseline.md` (full medians/spreads).

Core gzip: **2,939 B** (minified 9,207 B) of the 10,240 B budget — within budget.

Clock resolution: Node **0.000040999999995960934 ms** (all five rounds identical); browser **0.09999990463256836 ms** (all five rounds identical). Timer-pair overhead: Node **0.00004199999999343618 ms**; browser **0** (every observed pair was quantized to 0 ms).

Retained memory (bananaDB), median [min..max], absolute range, and relative spread:

| runtime | rows | retained bytes | min..max | range | relative |
| --- | --- | --- | --- | --- | --- |
| node | 10,000 | 7,554,960 | 7,546,656..7,569,320 | 22,664 | 0.30% |
| node | 100,000 | 74,087,936 | 74,086,792..74,090,096 | 3,304 | 0.00446% |
| browser | 10,000 | 4,628,076 | 4,628,076..4,628,508 | 432 | 0.00933% |
| browser | 100,000 | 45,648,156 | 45,647,508..45,649,128 | 1,620 | 0.00355% |

bananaDB point workloads, throughput median [min..max] (ops/s), relative between-round spread, and p50/p99 medians:

| runtime | case | throughput | relative | p50 ms | p99 ms |
| --- | --- | --- | --- | --- | --- |
| node | 10000\|ycsb-a\|bananadb | 1,446,914 [795,365..1,456,593] | 45.70% | 0.000833 | 0.00175 |
| node | 10000\|ycsb-b\|bananadb | 1,859,282 [1,088,771..1,963,886] | 47.07% | 0.000541 | 0.001667 |
| node | 10000\|ycsb-c\|bananadb | 1,745,240 [857,679..1,864,571] | 57.69% | 0.000541 | 0.000917 |
| node | 100000\|ycsb-a\|bananadb | 842,534 [520,334..1,010,752] | 58.21% | 0.001333 | 0.0025 |
| node | 100000\|ycsb-b\|bananadb | 1,183,588 [502,864..1,199,322] | 58.84% | 0.000875 | 0.002042 |
| node | 100000\|ycsb-c\|bananadb | 1,084,874 [933,276..1,257,386] | 29.88% | 0.000958 | 0.0015 |
| browser | 10000\|ycsb-a\|bananadb | 1,895,735 [1,815,431..1,941,748] | 6.66% | 0 | 0 |
| browser | 10000\|ycsb-b\|bananadb | 2,547,771 [2,453,988..2,575,107] | 4.75% | 0 | 0 |
| browser | 10000\|ycsb-c\|bananadb | 2,404,810 [2,177,858..2,414,487] | 9.84% | 0 | 0 |
| browser | 100000\|ycsb-a\|bananadb | 1,290,323 [1,265,823..1,345,291] | 6.16% | 0 | 0.1 |
| browser | 100000\|ycsb-b\|bananadb | 1,652,893 [1,474,201..1,744,186] | 16.33% | 0 | 0 |
| browser | 100000\|ycsb-c\|bananadb | 1,769,912 [1,376,147..1,807,229] | 24.36% | 0 | 0 |

Between-round spread: Node bananaDB point throughput relative spread is 29.88%–58.84%; Node point p99 relative spread reaches 95.42% (10k YCSB C). Browser bananaDB point throughput relative spread is 4.75%–24.36%; browser p50/p99 are quantized to 0 or 0.1 ms. Retained-memory spread is below 0.3% in every case.

Anomaly: Node round 1 was substantially slower than the later rounds (bananaDB 10k YCSB A 795,365 vs ~1.4M ops/s; native 100k YCSB B 6.24M vs 23–38M ops/s). All five rounds are preserved; the medians and spreads above include that round. No harness assertion failed and the core gzip budget passed.
