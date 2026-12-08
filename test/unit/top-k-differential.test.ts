import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TOP_K_SEEDS,
  TOP_K_STEPS,
  runTopKBoundaryProbe,
  runTopKDifferential,
} from "../scenario/top-k.js";

test("seeded top-K scenarios match full re-execution and the independent model", () => {
  for (const seed of TOP_K_SEEDS) {
    const result = runTopKDifferential(seed);
    assert.equal(result.seed, seed);
    assert.equal(result.steps, TOP_K_STEPS + 1);
    assert.ok(result.notifications > 0, `expected notifications, got ${result.notifications}`);
    assert.ok(result.rebuilds > 0, `expected incremental rebuilds, got ${result.rebuilds}`);
    assert.ok(result.fallbacks > 0, `expected forced fallbacks, got ${result.fallbacks}`);
    assert.ok(result.aborts > 0, `expected aborted steps, got ${result.aborts}`);
  }
});

test("rank-K boundary ties rebuild only when the top K can change", () => {
  const result = runTopKBoundaryProbe(TOP_K_SEEDS[0]!);
  assert.ok(result.skipped > 0, `expected skipped rebuilds, got ${result.skipped}`);
  assert.ok(result.rebuilds > 0, `expected rebuilds, got ${result.rebuilds}`);
  assert.equal(result.rebuilds, result.steps - result.skipped);
});
