# Batch commit cost and range-index rebuild threshold (#70)

Generated 2026-12-09 by `npm run bench:batch-index` (raw JSON: `bench/results/batch-index.json`).

## Environment

| Field | Value |
| --- | --- |
| Node | v22.23.2 |
| OS / arch | darwin 25.5.0 / arm64 |
| CPU | Apple M5 Max |
| Dataset sizes | 1,000 / 10,000 / 50,000 rows |
| Changed-row counts | 1 to 8,192, capped at the row count |

## Method

- `maintenance` compares one `applyDelta` splice per changed row against one `RangeIndex.rebuild` pass over the committed rows. The first repetition warms V8 and is discarded; the table reports the median.
- `commit` measures one `db.batch` that updates exactly `changed` rows with a built index present. It runs updates only, so the printed `changed` equals the `deltas.size` the rebuild threshold compares. Inserts are deliberately excluded.
- Both measurements run on the main thread in one process per dataset size; `--expose-gc` runs a collection between sizes.

## Results

| rows | changed | splice ms | rebuild ms | commit ms |
| ---: | ------: | --------: | ---------: | --------: |
| 1000 | 1 | 0.001 | 0.118 | 0.007 |
| 1000 | 4 | 0.003 | 0.066 | 0.016 |
| 1000 | 8 | 0.004 | 0.066 | 0.017 |
| 1000 | 16 | 0.008 | 0.069 | 0.029 |
| 1000 | 32 | 0.015 | 0.066 | 0.053 |
| 1000 | 64 | 0.031 | 0.066 | 0.098 |
| 1000 | 128 | 0.046 | 0.067 | 0.209 |
| 1000 | 256 | 0.096 | 0.068 | 0.417 |
| 1000 | 512 | 0.183 | 0.067 | 0.653 |
| 1000 | 1000 | 0.347 | 0.069 | 1.092 |
| 10000 | 1 | 0.003 | 0.821 | 0.010 |
| 10000 | 4 | 0.009 | 0.806 | 0.025 |
| 10000 | 8 | 0.019 | 0.816 | 0.055 |
| 10000 | 16 | 0.035 | 0.799 | 0.074 |
| 10000 | 32 | 0.071 | 0.809 | 0.161 |
| 10000 | 64 | 0.118 | 0.781 | 0.293 |
| 10000 | 128 | 0.236 | 0.771 | 0.549 |
| 10000 | 256 | 0.482 | 0.758 | 1.050 |
| 10000 | 512 | 0.951 | 0.790 | 1.970 |
| 10000 | 1000 | 1.934 | 0.781 | 3.889 |
| 10000 | 1024 | 1.911 | 0.750 | 3.938 |
| 10000 | 2048 | 3.810 | 0.773 | 2.204 |
| 10000 | 4096 | 8.040 | 0.802 | 3.357 |
| 10000 | 8192 | 15.536 | 0.733 | 4.884 |
| 50000 | 1 | 0.014 | 5.347 | 0.047 |
| 50000 | 4 | 0.048 | 5.317 | 0.069 |
| 50000 | 8 | 0.101 | 5.244 | 0.179 |
| 50000 | 16 | 0.201 | 5.262 | 0.325 |
| 50000 | 32 | 0.390 | 5.248 | 0.620 |
| 50000 | 64 | 0.782 | 4.971 | 1.221 |
| 50000 | 128 | 1.560 | 5.008 | 2.428 |
| 50000 | 256 | 3.144 | 5.051 | 5.006 |
| 50000 | 512 | 6.231 | 5.040 | 9.560 |
| 50000 | 1000 | 12.103 | 4.876 | 18.599 |
| 50000 | 1024 | 12.452 | 4.965 | 19.197 |
| 50000 | 2048 | 24.741 | 4.920 | 7.335 |
| 50000 | 4096 | 49.837 | 4.938 | 8.881 |
| 50000 | 8192 | 99.419 | 4.953 | 11.253 |

## Threshold rationale

The script reports **512 changed rows** as the earliest count where one rebuild is no worse than 1.25x the splice path at every index size large enough to change that many rows. The shipped threshold stays at **1,024**:

- At 256 changed rows a rebuild is still slower than splicing (0.758 ms vs 0.482 ms at 10,000 rows; 5.051 ms vs 3.144 ms at 50,000 rows).
- At 512 the two paths are close (0.790 ms vs 0.951 ms at 10,000 rows; 5.040 ms vs 6.231 ms at 50,000 rows), inside the noise of a single-process median.
- At 1,024 a rebuild is already about 2.5x faster at both larger sizes (0.750 ms vs 1.911 ms; 4.965 ms vs 12.452 ms), so waiting one doubling buys a clear win margin without risking a premature switch.
- Indexes smaller than the threshold cannot change that many rows in one commit, so the threshold only governs the two larger datasets.

`database.ts` cites this artifact. The commit path is correct on both sides of the threshold; `test/unit/range-index.test.ts` exercises 1,200-row bulk commits across it.
