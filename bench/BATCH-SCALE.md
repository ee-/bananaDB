# P0-1 batch scaling

**P0-1 status.** The 160k two-row transaction passes both latency targets
(P50 < 0.15 ms and P95 < 0.30 ms) on the synthetic fixture. Cold hydration
still exceeds both 20 MB and 60 ms. Work stopped at P0-1 after the diagnostic
run. Candidate D was discarded. Real Worker acceptance remains unverified.

## Before and after

Node 26.13.1 with explicit GC. Each cell is the median of three fresh
processes. The five synthetic collections have 1/8/3/2/2 rows per entity,
with numeric keys and five scalar fields per row. The input stays live during
measurement. Heap is retained heap after GC in decimal MB, excluding input.
Hydration covers one cold batch. Small batches update one existing key and
insert one new key into the largest collection. Each process measures 200
commits after 50 warmups. CPU and heap profiles were collected separately.

| Rows | Implementation | Hydration ms | Heap MB | Batch P50 ms | Batch P95 ms |
| ---: | --- | ---: | ---: | ---: | ---: |
| 16,000 | v1.0.0 | 11.32 | 5.13 | 0.259 | 0.356 |
| 16,000 | Delta staging | 12.03 | 5.15 | 0.0034 | 0.0057 |
| 16,000 | Delta staging and compact snapshots | 10.06 | 2.20 | 0.0035 | 0.0057 |
| 160,000 | v1.0.0 | 91.48 | 51.84 | 3.136 | 3.991 |
| 160,000 | Delta staging | 100.78 | 51.86 | 0.0037 | 0.0066 |
| 160,000 | Delta staging and compact snapshots | 84.61 | 22.42 | 0.0035 | 0.0048 |

The Map control retains references to the input. Single cold runs used
0.58 MB / 2.78 ms and 6.97 MB / 6.58 ms, respectively. The database retains
validated independent copies. At 160k rows the final heap ratio is 3.22×.
The 20 MB and 60 ms hydration gates remain open after two rounds.

The 160k heap snapshot difference has 160,002 additional Object nodes
(8.96 MB self size), 160,011 additional V8 PropertyArray nodes (6.40 MB),
and ten additional unnamed internal array nodes (6.88 MB net self size).
The CPU profile at 100 microsecond intervals recorded 258 self samples
in snapshotFlatProperties, 201 in GC and 67 in #applyCommit. These counts
cover the process, including explicit GC, and are not hydration-only
percentages. Validation and snapshot creation remain the hottest JavaScript
frame. Map copying on the measured small-commit path has been removed.

## Heap attribution

In the post-hydration snapshot, following the storage root through
`DatabaseImpl.#collections`, each collection’s Map backing table, the row,
and its internal `properties` edge reaches 10,000 / 80,000 / 30,000 /
20,000 / 20,000 distinct PropertyArray nodes. Across collections these are
160,000 unique nodes at 40 bytes each, or 6.40 MB directly owned by stored
rows. The extra 11 nodes in the process-wide difference are outside that
count. Reaching 20 MB requires a net saving of about 15.1 bytes per row.
Moving fields into a larger row object can offset savings in its backing
array, so the acceptance metric is total retained heap.

## A/B/C hydration breakdown

Each group ran in six independent cold processes per size, rotating group
order. A uses the current P0-1 implementation. B applies the field and key
checks and stages the input reference. C borrows known-valid input and skips
record validation. All three use the same duplicate checks, delta staging and
commit path. Only A provides production snapshot semantics.

Values are medians (minimum–maximum), in milliseconds. The first interval
starts immediately before calling batch and ends at the end of its callback.
The commit interval ends when batch returns. Total time is measured per run.

| Rows | Group | Callback interval | Commit interval | Total |
| ---: | --- | ---: | ---: | ---: |
| 16,000 | A | 7.24 (6.97–12.93) | 2.35 (2.06–3.00) | 9.48 (9.29–15.92) |
| 16,000 | B | 6.57 (6.45–6.79) | 2.18 (2.11–2.32) | 8.82 (8.60–9.06) |
| 16,000 | C | 2.27 (2.18–2.35) | 2.57 (2.43–2.81) | 4.82 (4.66–5.16) |
| 160,000 | A | 58.85 (54.10–65.40) | 16.82 (13.30–19.77) | 75.36 (67.40–85.18) |
| 160,000 | B | 46.34 (44.60–51.25) | 13.61 (13.41–19.40) | 59.87 (58.10–70.66) |
| 160,000 | C | 16.23 (14.41–19.54) | 18.60 (16.39–25.25) | 34.83 (30.81–44.79) |

Pairing callback times within each rotation gives the marginal cost of
validation (B−C) and independent snapshots (A−B). Differences include
allocation, GC and JIT effects. C measures the remaining loop and staging
work. The medians of the components can differ from the median total.

| Rows | Validation ms | Snapshot ms | Loop and staging ms | A commit ms |
| ---: | ---: | ---: | ---: | ---: |
| 16,000 | 4.34 (4.14–4.61) | 0.64 (0.46–6.22) | 2.27 (2.18–2.35) | 2.35 (2.06–3.00) |
| 160,000 | 30.15 (28.46–31.92) | 11.76 (9.50–17.13) | 16.23 (14.41–19.54) | 16.82 (13.30–19.77) |

## Candidate D

At 160k, B had 0.13 ms of median headroom and crossed 60 ms across runs.
One temporary candidate kept the validation loop and created a fresh ordinary
object for each row. It defined an own data property for names inherited from
the prototype. Focused checks covered independence from input and returned
copies, special property names, invalid records, accessor rejection without
invoking getters, and rollback.

The candidate ran interleaved with A and a plain Map control, again in six
fresh processes per group and size. Latencies below summarize per-process
percentiles of 200 measured commits after 50 warmups.

| Rows | Same-run A hydration ms | D hydration ms | D retained MB | D batch P50 ms | D batch P95 ms |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 16,000 | 9.34 (9.18–13.64) | 9.93 (9.74–10.37) | 2.205 (2.204–2.205) | 0.00331 (0.00329–0.00337) | 0.00527 (0.00475–0.00579) |
| 160,000 | 74.55 (69.90–97.27) | 78.13 (76.23–80.68) | 22.423 (22.422–22.424) | 0.00350 (0.00342–0.00358) | 0.00554 (0.00487–0.00579) |

At 160k the same-run Map median was 6.976 MB, making D 3.21× Map. D missed
both hydration gates in every run. The two-row transaction passed both
latency gates in every run. The experiment rules out this layout on this
fixture; feasibility for other implementations remains open.

Local diagnostic artifacts live under `.scratch/batch-scale/`: the before
and after snapshots are `r2-before.heapsnapshot` and `r2-after.heapsnapshot`,
the CPU profile is `round2.cpuprofile`, and the per-process measurements are
`abc/ABC.jsonl` and `abc/ADM.jsonl`.

## Real Worker fixture comparison

- **Runtime and fixture.** Replay the same captured five collections at both
  entity counts. Record fixture revision, collection counts, insertion order,
  key types, field widths, optional fields and string reuse. Record package
  build, Worker engine/version, process bitness, hardware and GC controls.
  Keep Node 26 results and target WebView2 Worker results separately labeled.
- **Cold hydration.** Create empty collections and materialize input inside
  the Worker before timing. In a fresh Worker, time one synchronous batch
  from immediately before the call until it returns. Keep decoding, message
  transfer, fixture creation, explicit GC and profiling outside that interval.
  Record any active indexes or subscribers. Measure host-to-Worker latency
  separately if the application includes it in its budget.
- **Heap and Map control.** Keep the fixture and database reachable. Subtract
  used JS heap after GC immediately before hydration from used JS heap after
  GC following commit, before small writes. Report decimal MB. Run the Map
  control with the same input lifetime, keys and five maps in a fresh Worker.
  Record peak memory separately. If forced GC or per-Worker heap measurement
  is unavailable, mark the retained-heap gate unverified in that environment.
- **Two-row workload.** Match the touched collections, key distribution, row
  shape and operation order of the real trace. For a direct comparison with
  this synthetic series, update one existing key and insert one fresh key in
  the largest collection per batch. Warm up 50 times, then time 200 individual
  commits. Report per-run P50/P95 and their across-run medians and ranges.
- **Decision.** Interleave builds and controls across six fresh runs per size.
  Report cold hydration, retained heap and the paired Map ratio for the same
  build and fixture. At 160k check ≤60 ms, ≤20 MB and ≤3× Map together, plus
  two-row P50 <0.15 ms and P95 <0.30 ms. Show any threshold crossings in
  individual runs. Run rollback, version and read-your-writes checks outside
  the timed region.

## Reproduce

Build with npm run build. Run each invocation in a fresh process.

```sh
node --expose-gc bench/batch-scale.mjs 1000
node --expose-gc bench/batch-scale.mjs 10000 --gate
node --expose-gc bench/batch-scale.mjs 10000 map
node --expose-gc --cpu-prof --cpu-prof-interval=100 bench/batch-scale.mjs 10000
BATCH_HEAP_PREFIX=/tmp/batch-scale node --expose-gc bench/batch-scale.mjs 10000
```

The gate command exits unsuccessfully on the outstanding hydration targets.
Profile runs perturb timing. Compare unprofiled processes for the gates.

## Re-test 2026-12-04: release vs P0-1 (synthetic)

Node 26 main-thread on the synthetic fixture. This series re-measures the
released 1.0.0 build and the current P0-1 worktree with one harness, in one
interleaved run set. This measurement series attempted no implementation: no
row layout or storage change was made here, candidate D remains discarded, and
WebView2 Worker behavior remains unverified. The later record-copy change is
measured separately in `P0-2 — 2026-12-04: record-copy shape`.

**Environment.** Apple M5 Max, 36 GiB, macOS 26.5.2 (build 25F84), arm64,
Darwin 25.5.0. Node 26.13.1, npm 11.20.0. No other workload ran during the
series. One series; the values below are not a cross-machine comparison.

**Build identity.** Both `dist/index.js` files hash
`f5586249…897a`. That equality is a property of the build layout, not a
measurement result: the file is a four-line barrel that imports
`./database.js` and re-exports `createDb`, so it is invariant to changes in the
modules it imports and cannot discriminate the builds. The emitted modules that
differ are `database.js` (`3853c734…` / `d71b99da…`), `transaction.js`
(`38462259…` / `0734c502…`) and `validate.js` (`1015e55d…` / `76228ebb…`), in
release/worktree order. The discriminating identity is the sha256 over the
sorted per-file `sha256sum` listing of all 25 `dist/**/*.js` files: release
`da389e6e…`, worktree `eb5a2033…`; the `npm test` rebuild reproduced the
worktree value. Harness `bench/batch-scale.mjs` is `56e6703e…`. The `v1.0.0`
annotated tag object `07bda5a8…` resolves to commit `7f3c43b7…`, equal to HEAD,
package `@ee-/bananadb@1.0.0`, and `git diff v1.0.0 -- package-lock.json` is
empty.

**Provenance and protocol.** The five synthetic collections keep row factors
1/8/3/2/2, giving 1,000/8,000/3,000/2,000/2,000 rows (16,000) and
10,000/80,000/30,000/20,000/20,000 (160,000), with numeric keys, five scalar
fields per row and insertion order equal to input-array order in one batch.
Groups are R (v1.0.0 build), W (P0-1 worktree build) and M (plain `Map`
control retaining the input). Six fresh `node --expose-gc` processes ran per
size and group; each block ran both sizes in alternating order, and the six
blocks used the six rotated `RWM` permutations, so every group took every
position exactly twice per size. Heap is the retained delta after explicit GC,
with the input fixture kept reachable and excluded. Latency is 200 timed
commits after 50 warmups, updating one existing key and inserting one new key
in the largest collection. The workload is generated in-process from the
factor array; no real fixture and no Worker host exist in the workspace or its
history.

Values are medians (minimum–maximum) of six cold processes per cell.

| Rows | Build | Hydration ms | Heap MB | P50 ms | P95 ms |
| ---: | --- | ---: | ---: | ---: | ---: |
| 16,000 | R (v1.0.0) | 11.096 (10.630–14.830) | 5.138 (5.138–5.138) | 0.248 (0.242–0.258) | 0.328 (0.317–0.391) |
| 16,000 | W (P0-1 worktree) | 9.486 (9.334–9.824) | 2.203 (2.203–2.203) | 0.003 (0.003–0.004) | 0.005 (0.005–0.006) |
| 16,000 | M (Map control) | 0.742 (0.687–0.933) | 0.587 (0.587–0.587) | 0.000 (0.000–0.000) | 0.000 (0.000–0.000) |
| 160,000 | R (v1.0.0) | 84.586 (81.652–85.306) | 51.847 (51.846–51.847) | 3.079 (3.030–3.096) | 3.771 (3.514–4.021) |
| 160,000 | W (P0-1 worktree) | 70.716 (68.396–81.564) | 22.422 (22.422–22.424) | 0.003 (0.003–0.003) | 0.005 (0.005–0.006) |
| 160,000 | M (Map control) | 6.318 (6.137–7.743) | 6.976 (6.976–6.976) | 0.000 (0.000–0.000) | 0.001 (0.001–0.002) |

From R to W the medians move −14.5% hydration, −57.1% heap, −98.6% P50 and
−98.4% P95 at 16,000 rows; −16.4%, −56.8%, −99.9% and −99.9% at 160,000. W
reproduces the published `Delta staging and compact snapshots` heap and both
latency columns (2.20 MB / 0.0035 / 0.0057 and 22.42 MB / 0.0035 / 0.0048).
Hydration reads lower for both builds than in the earlier sessions (9.49 vs
10.06 ms and 70.72 vs 84.61 ms for that row), so this section uses the
same-run release column as its only baseline.

**Paired Map ratios.** Ratios are formed per block before taking the median,
so they need not divide the table medians. Heap: 16,000 W/M 3.756
(3.751–3.756), R/M 8.759 (8.748–8.759); 160,000 W/M 3.214 (3.214–3.215), R/M
7.433 (7.433–7.433). Hydration: 16,000 W/M 13.038 (10.206–13.707), R/M 14.802
(12.395–19.804); 160,000 W/M 11.193 (9.032–13.262), R/M 13.324
(10.698–13.870). At 160,000 rows W retains about 140 bytes per row against
43.6 for the Map control.

**160,000-row gates, per run.** Thresholds: hydration ≤60 ms, heap ≤20 MB,
heap/Map ≤3, P50 <0.15 ms, P95 <0.30 ms.

| Build | Run | Hydration ms | Heap MB | Heap/Map | P50 ms | P95 ms | Crossed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| R | 0 | 81.65 | 51.85 | 7.43 | 3.0829 | 3.9047 | hydration, heap, heap/Map, P50, P95 |
| R | 1 | 84.56 | 51.85 | 7.43 | 3.0962 | 4.0208 | hydration, heap, heap/Map, P50, P95 |
| R | 2 | 85.31 | 51.85 | 7.43 | 3.0767 | 3.7459 | hydration, heap, heap/Map, P50, P95 |
| R | 3 | 84.61 | 51.85 | 7.43 | 3.0818 | 3.7959 | hydration, heap, heap/Map, P50, P95 |
| R | 4 | 85.07 | 51.85 | 7.43 | 3.0744 | 3.6363 | hydration, heap, heap/Map, P50, P95 |
| R | 5 | 82.84 | 51.85 | 7.43 | 3.0298 | 3.5141 | hydration, heap, heap/Map, P50, P95 |
| W | 0 | 73.28 | 22.42 | 3.21 | 0.0034 | 0.0052 | hydration, heap, heap/Map |
| W | 1 | 70.74 | 22.42 | 3.21 | 0.0034 | 0.0052 | hydration, heap, heap/Map |
| W | 2 | 81.56 | 22.42 | 3.21 | 0.0035 | 0.0046 | hydration, heap, heap/Map |
| W | 3 | 68.40 | 22.42 | 3.21 | 0.0034 | 0.0045 | hydration, heap, heap/Map |
| W | 4 | 70.69 | 22.42 | 3.21 | 0.0035 | 0.0058 | hydration, heap, heap/Map |
| W | 5 | 69.93 | 22.42 | 3.21 | 0.0035 | 0.0055 | hydration, heap, heap/Map |

R crossed all five thresholds in 6 of 6 runs. W crossed hydration, heap and
heap/Map in 6 of 6 runs and passed P50 and P95 in 6 of 6. W's fastest hydration
was 68.396 ms, so even the best run crossed 60 ms, and its heap was
22.422–22.424 MB in every run: both crossings are structural, not noise. The
heap/Map gate misses by 0.214×.

**Verdict and attribution.** The two-row transaction passes both latency gates
by a wide margin at 160,000 rows (median P50 0.0034 ms against 0.15, P95
0.0052 against 0.30). The 20 MB and 60 ms hydration gates remain open, and
heap/Map is 3.214× against ≤3×.

Attribution stays within what this file already records. The 160k snapshot
difference has 160,000–160,002 additional Object nodes and 160,011 additional
PropertyArray nodes at 40 bytes each, or 6.40 MB directly owned by stored rows,
plus ten internal array nodes at 6.88 MB net self size. In the A/B/C breakdown
at 160,000 the validation interval is 30.15 ms and the independent-snapshot
interval 11.76 ms inside a 58.85 ms callback, with 16.82 ms in the A commit
interval. The 100-microsecond CPU profile recorded 258 self samples in
`snapshotFlatProperties`, 201 in GC and 67 in `#applyCommit`. The remaining
distance to 20 MB is about 15.1 bytes per row at 160,000. No new row layout was
attempted in this series, and the synthetic fixture cannot settle whether these
gates hold on a real payload; the later record-copy change is measured
separately below.

**Size.** Same `bench/release-size.ts` yardstick, `src` through esbuild. Core
17,285 B raw / 5,447 B gzip for the release and 17,393 B / 5,498 B for P0-1,
or +108 B raw and +51 B gzip. bananadb-offline 43,255/12,796 → 43,309/12,814. lokijs
is byte-identical at 82,415/20,806 and serves as the yardstick control. Neither
documented circuit breaker tripped: core gzip is 5,498 B against 25 KB, and the
160k P0-1 heap is 22.42 MB against 30 MB.

**Checks run.** `check.mjs` passes on both builds: an independent copy from
`get`, in-batch read-your-writes with the top-25 query seeing both writes,
rollback of `db.version`, the new key and the touched row on a duplicate-key
throw, exactly one version per committing batch with no bump for an empty batch
or an unchanged-value update, and the outside-batch ascending range top 25.
Both builds passing is the expected outcome, because the change under test has
no intended semantic effect: delta staging (`#current`/`#stage`, with per-key
current reads) plus the P0-2 record-copy shape (`{ ...record }` in
`snapshotFlatProperties`, `{ ...record, ...patch }` in `applyPatch`), with
stored rows carrying `Object.prototype` rather than a null prototype. These
checks confirm contract preservation and do not discriminate the builds.
On the P0-1 worktree, `npm run check`, `npm run test:unit` (73/73),
`npm run test:acceptance` (238/238) and `npm test` all pass. `git diff --stat
src/` no longer matches the recorded P0-1 baseline of 3 files changed, 32
insertions(+), 26 deletions(-): the current worktree shows 4 files changed,
69 insertions(+), 32 deletions(-), namely `database.ts` 3/2, `internal.ts` 9/4,
`transaction.ts` 25/23 and `validate.ts` 32/3 (insertions/deletions).

**Missing materials.** Each affects this record and none is available here.

1. A real, sanitized five-collection fixture at both entity counts, with
   provenance (source system, export date, field shape, sanitization method,
   sha256). Affects every hydration, heap and latency number, the Map ratio and
   trace fidelity. Obtain as an application-team JSONL export, or as a
   generator with a recorded seed and shape; default location
   `.scratch/p01-real-fixture/`.
2. A WebView2 Worker host with the recorded runtime version. Affects all
   WebView2 cold-hydration, heap and batch-latency metrics; Node 26 main-thread
   does not substitute. Record host build, OS, machine and the message protocol
   used to transfer the dataset.
3. WebView2 per-worker heap measurement, via CDP `HeapProfiler.collectGarbage`
   plus `Runtime.getHeapUsage`, or `measureUserAgentSpecificMemory()` under
   cross-origin isolation. Without it the heap and 3× gates stay unverified
   even with the host.
4. A decision on whether the application transfer budget includes host→Worker
   structured-clone time. If yes, measure the clone separately and add it; if
   unknown, mark it unverified.

A Chromium Worker on macOS is not used as a proxy: it is a different engine
build with a different allocator, GC thresholds and host, and it offers no
reliable per-worker heap reading.

## P0-2 — 2026-12-04: record-copy shape

This is a separate change from the P0-1 series above: it changes how stored
rows are copied, not how a batch is staged.

**Change.** `snapshotFlatProperties` validates every own property through its
descriptor first, rejecting accessors without invoking their getters, then
copies the record with `{ ...record }`; `applyPatch` copies the same way with
`{ ...record, ...patch }`. A post-copy walk over the copied row's own string
keys re-checks that every value is still a scalar. Validation keeps a stored row
an ordinary object with `Object.prototype` (patches, conditions and bounds still
use a null prototype). The rationale is V8's per-key store layout: building a
row with five keyed stores forces a 40 B `PropertyArray` for the fifth field,
while spread defines the properties in one step and keeps a 5-key row at 64 B.
At 160,000 rows retained heap falls from 22.422 MB to 17.335 MB in the six-run
series at load 7.87 (17.302 MB in the feasibility series), moving heap/Map from
3.214× to 2.475–2.480× depending on which Map control is paired.

**Measurement honesty.** The 17.335 MB heap and 2.475× ratio come from the
loaded-machine P0-2 series (load 7.87 before every run, six runs); they are not
from a quiet window. The hydration gate remains **unverified**: 31 load samples
over 15 minutes never fell below 4.46 (peak 21), with heavy processes present
throughout. The 83.4 ms hydration median from that series is explicitly not gate
evidence. The quiet pre-change baseline remains 70.716 ms (68.396–81.564), and no
post-change quiet hydration series exists. A min-of-12 cold-process series at
load 2.64 (the lowest load any window reached) gives 65.704–68.153 ms, min
65.70, median 66.91; contention can only inflate a run, so 65.70 ms is the best
observed bound, but it is still above 60 ms and therefore inconclusive — the
gate is neither confirmed nor refuted on this host.

**Declared trade-offs.** Retained size now depends on the caller's record shape:
a 5-key literal or `JSON.parse` row costs 64 B/row, while a record built by five
keyed stores or restored offline still costs 96 B/row; mixed shapes within one
collection are possible. Subscription snapshots and offline reopen still cost
96 B/row. `insert` reads each value twice — once through the descriptor and once
through spread's `[[Get]]`; a divergent non-scalar read is rejected by the
post-copy re-check, and a divergent scalar read is stored as read (only a Proxy
can diverge). The descriptor pass rejects a source that exposes symbol keys, but
the copy calls `[[OwnPropertyKeys]]` a second time: a stateful Proxy can add an
enumerable symbol then, and the post-copy walk (string keys only) cannot see it.
Such a key is unreadable from every public path — queries, predicates and
`get()` copies use string names — and only an update's spread carries it
forward. Rejecting it would cost ~4.7 ms per 160,000 rows (median of three
micro-benchmark runs), so it is documented, not checked.

**Tests.** 78 unit, 238 acceptance, and `npm test` green (build, check, unit,
acceptance, browser 17, offline 93, pack).

## Equality indexes and commit stream (assignment P0-2 / P0-3, 2026-12-05)

**Fixture and protocol.** Node 26.14.0, arm64/darwin, one fresh
`node --expose-gc` process per line, three lines per mode. The synthetic
fixture is 160,000 rows across five collections: `snapshot` 80,000,
`changes` 30,000, and three tail collections at 20,000 / 20,000 / 10,000.
Rows carry six scalar fields; keys are numbers. `snapshot.projectId` has
10,000 distinct values, `projectId + nodeCode` is unique, and
`changes.reverts` is true on 30 rows. The four declared indexes are
`["projectId"]`, `["projectId", "nodeCode"]`,
`["status", "projectId", "nodeCode"]`, and `["reverts"]`. The no-index
`scan` line is the same-run baseline. Values are medians of three runs;
hydration is one cold batch, with index backfill timed separately. Queries
run 50 warmups and 500 timings; batches run 50 warmups and 200 timings after
one existing-key update plus one insert.

| Rows | Mode | Hydration ms | Index build ms | Heap MB | `projectId` P95 ms | `projectId+nodeCode` P95 ms | `reverts` P95 ms | Batch P95 ms |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 16,000 | scan | 9.82 | — | 1.68 | 0.138 | 0.133 | 0.056 | 0.0097 |
| 16,000 | indexed | 9.70 | 3.53 | 2.75 | 0.0069 | 0.0017 | 0.0026 | 0.0105 |
| 160,000 | scan | 70.22 | — | 17.00 | 1.224 | 1.141 | 0.448 | 0.0052 |
| 160,000 | indexed | 75.72 | 28.10 | **27.48** | **0.0049** | **0.0010** | **0.0083** | **0.0075** |

The indexed 160k line passes the assignment targets: heap 27.48 MB against
≤28 MB (the 30 MB circuit is 2.52 MB away), total hydration 103.82 ms against
≤200 ms, query P95 well under 0.10 / 0.05 / 0.05 ms, and batch P95 0.0075 ms
against ≤0.15 ms (0.30 ms circuit). Index storage adds 10.45 MB for four
indexes over the 110,000 indexed rows (80k snapshot + 30k changes), about
95 B per indexed row, or 65 B per all 160k rows. All four rows above were
rerun after the final compatibility edit; the indexed 160k row uses the
three post-change gate runs.

**Post-change gate rerun.** After the final compatibility edit, one run under
load average ~30 (several `rustc` processes) measured 464.86 ms total
hydration (347.51 ms batch + 117.35 ms backfill) and failed the gate; query
P95 rose to 0.019 / 0.0021 / 0.034 ms and batch P95 to 0.032 ms. That is host
contention, not a code-path change: the only edit was a transaction-collection
method. On load ~4.6, three fresh processes passed at 103.82 / 103.93 /
98.34 ms total hydration, heap 27.4485 / 27.4767 / 27.4775 MB, query P95
≤0.0051 / 0.0011 / 0.0087 ms, and batch P95 ≤0.0077 ms. Three `commit` gates
also passed: 91.00 / 95.49 / 90.57 ms total hydration, paired listener P95
delta +0.0003 / -0.0003 / -0.0017 ms, and 250 / 250 events each. The table
above uses the three post-change indexed medians.

**Commit listener.** `commit` mode measures 250 batches without a listener,
registers one `onCommit`, measures 250 more, and unregisters. The three
post-change gates measured paired P95 deltas of +0.0003, -0.0003, and
-0.0017 ms, i.e. within timer noise and far under the 0.02 ms target, with
250 / 250 events. The no-listener path only reads the listener set size. Both
`--gate` forms pass.

**Size.** The same esbuild + gzip level 9 yardstick: core 23,034 B raw /
**7,164 B gzip**, offline 43,606 B / **12,900 B gzip**. Core is below both the
repo's enforced 10,240 B and the assignment's 25 KB circuit.

**Consistency.** `npm run test:unit` (92 tests) includes exact ordered
comparisons for exact, prefix, null, missing, indexed-field update,
delete/reinsert, and rollback cases; the seeded differential declares five
indexes before 120 random writes per seed and matches the independent model
and full scan. `npm test` is green (build, check, unit, acceptance, browser
17, offline 93, pack).

**Limits.** The real 10k-entity fixture is not in the repository; every
number here is synthetic and host-dependent. Heap headroom against the 28 MB
target is only 0.55 MB on this shape, so a wider row or more indexed
cardinality can cross it. A prefix query on an incomplete composite index
falls back to a shorter complete index or a full scan; the benchmark's rows
have complete tuples. Sub-microsecond query times are at the timer's
resolution and should be read as "far below the target", not precise.
Reproduce with `npm run build`, then
`node --expose-gc bench/index-scale.mjs 10000 indexed --gate` and
`node --expose-gc bench/index-scale.mjs 10000 commit --gate`.
