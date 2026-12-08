import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CORE_GZIP_BUDGET_BYTES,
  assertBaselineRounds,
  formatReleaseMarkdown,
  median,
  spread,
  summarizeRelease,
  validateRound,
  type ReleaseRound,
} from "../../bench/release-aggregate.js";
import type { BenchSuiteResult } from "../../bench/core/types.js";
import { BENCH_SEED, SCALES as CANONICAL_SCALES } from "../../bench/core/dataset.js";
import { IMPLEMENTATIONS } from "../../bench/core/implementations.js";
import { WORKLOADS } from "../../bench/core/workloads.js";

const SCALES = CANONICAL_SCALES.map((config) => config.rows);

// Every metric in a round is `round * 100`, so two rounds give medians of 150 and spreads 100..200.
function fakeRound(
  round: number,
  options: {
    dropPointThroughput?: boolean;
    retainedScales?: number[];
    runtime?: string;
    browserVersion?: string;
  } = {},
): ReleaseRound {
  const v = round * 100;
  const pointAggregate = {
    medianThroughput: v,
    medianP50Ms: v / 1000,
    medianP99Ms: v / 500,
    reads: { count: 500, medianThroughput: v, medianP50Ms: v / 1000, medianP99Ms: v / 500 },
    updates: { count: 0, medianThroughput: 0, medianP50Ms: 0, medianP99Ms: 0 },
  };
  if (options.dropPointThroughput) delete (pointAggregate as { medianThroughput?: number }).medianThroughput;
  const runtime = options.runtime ?? "node";
  const result = {
    meta: {
      runtime,
      environment: options.browserVersion === undefined ? {} : { browser: options.browserVersion },
      seed: BENCH_SEED,
      validation: { ok: true, checks: 1, method: "x" },
      timerOverheadMs: v / 10_000,
      clockResolutionMs: v / 100_000,
      scales: CANONICAL_SCALES.map((config) => ({ ...config })),
    },
    pointWorkloads: CANONICAL_SCALES.flatMap((config) =>
      WORKLOADS.flatMap((workload) =>
        IMPLEMENTATIONS.map((implementation) => ({
          scale: config.rows,
          workload,
          implementation: implementation.name,
          runs: [],
          aggregate: pointAggregate,
        })),
      ),
    ),
    coldStart: CANONICAL_SCALES.flatMap((config) =>
      IMPLEMENTATIONS.map((implementation) => ({
        scale: config.rows,
        implementation: implementation.name,
        samples: 3,
        meanMs: v,
        p50Ms: v,
        p99Ms: v,
        minMs: v,
        maxMs: v,
      })),
    ),
    bulkLoad: CANONICAL_SCALES.flatMap((config) =>
      IMPLEMENTATIONS.map((implementation) => ({
        scale: config.rows,
        implementation: implementation.name,
        runs: [],
        aggregate: { medianThroughput: v, medianP50Ms: v, medianP99Ms: v },
      })),
    ),
    serialInsert: CANONICAL_SCALES.flatMap((config) =>
      IMPLEMENTATIONS.map((implementation) => ({
        scale: config.rows,
        implementation: implementation.name,
        inserts: config.rows,
        batches: 1,
        runs: [],
        aggregate: { medianThroughput: v, medianP50Ms: v, medianP99Ms: v },
      })),
    ),
    orderBackfill: CANONICAL_SCALES.flatMap((config) =>
      IMPLEMENTATIONS.map((implementation) => ({
        scale: config.rows,
        implementation: implementation.name,
        rounds: 1,
        runs: [],
        aggregate: { medianElapsedMs: v, medianP50RoundMs: v, medianP99RoundMs: v },
      })),
    ),
  } as unknown as BenchSuiteResult;
  const retainedScales = options.retainedScales ?? SCALES;
  const retained = retainedScales.map((scale) => ({
    scale,
    baselineBytes: 0,
    loadedBytes: v,
    retainedBytes: v,
    method: "node-heapUsed-forced-gc" as const,
  }));
  return { round, result, retained };
}

const sizes = {
  core: { implementation: "bananadb", minifiedBytes: 1, gzipBytes: 1_000 },
  optional: [],
};

test("release aggregator rejects empty, incomplete, or extra rounds", () => {
  const withResult = (patch: Partial<BenchSuiteResult>) => {
    const round = fakeRound(1);
    return { ...round, result: { ...round.result, ...patch } };
  };
  assert.throws(() => validateRound(withResult({ pointWorkloads: [] })), /no point workloads/);
  const missingPoint = withResult({});
  missingPoint.result.pointWorkloads = missingPoint.result.pointWorkloads.filter(
    (point) => !(point.scale === 10_000 && point.workload === "ycsb-a" && point.implementation === "native"),
  );
  assert.throws(() => validateRound(missingPoint), /missing point case 10000\|ycsb-a\|native/);
  const extraPoint = withResult({});
  extraPoint.result.pointWorkloads = [
    ...extraPoint.result.pointWorkloads,
    { ...extraPoint.result.pointWorkloads[0]!, workload: "ycsb-z" },
  ];
  assert.throws(() => validateRound(extraPoint), /unexpected point case 10000\|ycsb-z/);
  assert.throws(() => validateRound(withResult({ bulkLoad: [] })), /no bulk load/);
  assert.throws(() => summarizeRelease("node", [], undefined), /no rounds/);
});

test("release aggregator pins seed and canonical scales", () => {
  const wrongSeed = fakeRound(1);
  (wrongSeed.result.meta as { seed: number }).seed = BENCH_SEED + 1;
  assert.throws(() => validateRound(wrongSeed), /seed .* expected/);
  const wrongScale = fakeRound(1);
  (wrongScale.result.meta as { scales: typeof CANONICAL_SCALES }).scales = [
    { ...CANONICAL_SCALES[0]!, opCount: 1 },
    ...CANONICAL_SCALES.slice(1),
  ];
  assert.throws(() => validateRound(wrongScale), /scales do not match/);
});

test("release aggregator rejects a round with zero validation checks", () => {
  const round = fakeRound(1);
  const result = {
    ...round.result,
    meta: {
      ...round.result.meta,
      validation: { ...round.result.meta.validation, checks: 0 },
    },
  };
  assert.throws(() => validateRound({ ...round, result }), /validation checks must be a positive integer/);
});

test("missing retained scale is rejected", () => {
  assert.throws(
    () => validateRound(fakeRound(1, { retainedScales: [10_000] })),
    /missing retained case 100000/,
  );
});

test("missing aggregate metric is rejected, not averaged", () => {
  const rounds = [fakeRound(1), fakeRound(2, { dropPointThroughput: true })];
  assert.throws(() => summarizeRelease("node", rounds, sizes), /metric throughput missing or not finite/);
});

test("aggregate medians, ranges, and spreads come from the per-round aggregates", () => {
  const summary = summarizeRelease("node", [fakeRound(1), fakeRound(2)], sizes);
  const point = summary.aggregate.point.find((c) => c.key === "10000|ycsb-a|native");
  assert.ok(point);
  assert.deepEqual(point.metrics.throughput, {
    median: 150,
    min: 100,
    max: 200,
    range: 100,
    relative: 100 / 150,
  });
  const retained = summary.aggregate.retained.find((c) => c.key === "100000");
  assert.ok(retained);
  assert.equal(retained.metrics.retainedBytes?.median, 150);
  assert.equal(summary.aggregate.timerOverheadMs.median, 0.015);
  assert.equal(summary.aggregate.clockResolutionMs.median, 0.0015);
  assert.deepEqual(summary.browserVersions, []);
});

test("relative spread is null, not zero, when the median is zero with a range", () => {
  assert.deepEqual(spread([0, 0, 0]), { median: 0, min: 0, max: 0, range: 0, relative: 0 });
  assert.deepEqual(spread([0, 0, 2]), { median: 0, min: 0, max: 2, range: 2, relative: null });
  assert.deepEqual(spread([1, 3]), { median: 2, min: 1, max: 3, range: 2, relative: 1 });
});

test("browser rounds reject mixed versions and keep a uniform version", () => {
  const same = summarizeRelease(
    "browser",
    [fakeRound(1, { runtime: "browser", browserVersion: "chrome 1" }), fakeRound(2, { runtime: "browser", browserVersion: "chrome 1" })],
    sizes,
  );
  assert.deepEqual(same.browserVersions, ["chrome 1", "chrome 1"]);
  assert.throws(
    () =>
      summarizeRelease(
        "browser",
        [fakeRound(1, { runtime: "browser", browserVersion: "chrome 1" }), fakeRound(2, { runtime: "browser", browserVersion: "chrome 2" })],
        sizes,
      ),
    /browser versions differ/,
  );
});

test("summary keeps raw rounds and flags the core budget", () => {
  const rounds = [fakeRound(1), fakeRound(2)];
  const summary = summarizeRelease("node", rounds, {
    core: { implementation: "bananadb", minifiedBytes: 1, gzipBytes: CORE_GZIP_BUDGET_BYTES + 1 },
    optional: [],
  });
  assert.equal(summary.rounds, 2);
  assert.equal(summary.raw.length, 2);
  assert.equal(summary.coreWithinBudget, false);
  assert.deepEqual(summary.timerOverheadMs, [0.01, 0.02]);
  assert.deepEqual(summary.clockResolutionMs, [0.001, 0.002]);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
});

test("baseline requires five rounds; smoke allows one", () => {
  assert.throws(() => assertBaselineRounds(4, false), /need at least 5/);
  assert.doesNotThrow(() => assertBaselineRounds(5, false));
  assert.doesNotThrow(() => assertBaselineRounds(1, true));
});

test("markdown emits core size, browser version, timer-pair overhead, point and retained sections", () => {
  const markdown = formatReleaseMarkdown(summarizeRelease("node", [fakeRound(1), fakeRound(2)], sizes));
  assert.match(markdown, /### Point workloads/);
  assert.match(markdown, /\| 10000\\\|ycsb-a\\\|native \| throughput \|/);
  assert.match(markdown, /### Retained memory/);
  assert.match(markdown, /\| 100000 \| retainedBytes \|/);
  assert.match(markdown, /core gzip: 1000 B of 10240 B/);
  assert.match(markdown, /browser: n\/a/);
  assert.match(markdown, /timer-pair overhead ms:/);
  assert.match(markdown, /clock resolution ms:/);
});
