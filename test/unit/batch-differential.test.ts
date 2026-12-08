import { test } from "node:test";
import assert from "node:assert/strict";
import { createDb, type Key, type Scalar } from "../../src/index.js";
import {
  RangeIndex,
  rangeIndexStats,
  resetRangeIndexStats,
  setRangeIndexEnabled,
} from "../../src/range-index.js";
import { runBatchDifferential } from "../scenario/batch.js";

const BATCH_SEEDS = [7, 20261203];

test("seeded batch scenarios match the independent array model", () => {
  for (const seed of BATCH_SEEDS) {
    const result = runBatchDifferential(seed);
    assert.equal(result.seed, seed);
    assert.equal(result.steps, 148);
    assert.ok(result.batches > 90, `expected many batches, got ${result.batches}`);
    assert.ok(result.aborts > 0, "expected aborted batches");
    assert.ok(result.crossCollectionBatches > 0, "expected cross-collection commits");
    assert.ok(result.noopBatches > 0, "expected no-op batches");
  }
});

type BulkRow = { readonly id: Key; amount?: Scalar };

test("bulk commits below and above the rebuild threshold match the scanned range", () => {
  resetRangeIndexStats();
  setRangeIndexEnabled(true);
  const originalRebuild = RangeIndex.prototype.rebuild;
  let rebuilds = 0;
  try {
    const db = createDb();
    const orders = db.createCollection<BulkRow>("orders");
    const initial: BulkRow[] = [];
    for (let index = 0; index < 1200; index += 1) {
      initial.push({ id: `o${index}`, amount: (index * 37) % 600 });
    }
    db.batch((tx) => {
      const table = tx.collection<BulkRow>("orders");
      for (const row of initial) table.insert(row);
    });

    const query = () =>
      orders
        .range("amount", { gte: 100, lt: 500 })
        .orderBy("amount", "asc")
        .exec()
        .map((row) => row.id);
    assert.ok(query().length > 0);
    const builds = rangeIndexStats.builds;
    RangeIndex.prototype.rebuild = function (rows) {
      rebuilds += 1;
      originalRebuild.call(this, rows);
    };

    // Below the threshold: one changed indexed row and one added row.
    db.batch((tx) => {
      const table = tx.collection<BulkRow>("orders");
      assert.equal(table.update("o0", { amount: 300 }), true);
      table.insert({ id: "small", amount: 450 });
    });
    assert.equal(rebuilds, 0);

    // Above the threshold: every indexed row changes and 200 rows are added.
    db.batch((tx) => {
      const table = tx.collection<BulkRow>("orders");
      for (let index = 0; index < 1200; index += 1) {
        table.update(`o${index}`, { amount: (index * 101) % 600 });
      }
      for (let index = 0; index < 200; index += 1) {
        table.insert({ id: `n${index}`, amount: 600 + index });
      }
    });
    assert.equal(rebuilds, 1);
    assert.equal(rangeIndexStats.builds, builds);

    const rows: BulkRow[] = [];
    for (let index = 0; index < 1200; index += 1) {
      rows.push({ id: `o${index}`, amount: (index * 101) % 600 });
    }
    rows.push({ id: "small", amount: 450 });
    for (let index = 0; index < 200; index += 1) {
      rows.push({ id: `n${index}`, amount: 600 + index });
    }
    const expected = rows
      .filter((row) => typeof row.amount === "number" && row.amount >= 100 && row.amount < 500)
      .sort((a, b) => {
        const order = (a.amount as number) - (b.amount as number);
        if (order !== 0) return order;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      })
      .map((row) => row.id);

    setRangeIndexEnabled(false);
    const scanned = query();
    setRangeIndexEnabled(true);

    assert.deepEqual(query(), expected);
    assert.deepEqual(scanned, expected);
  } finally {
    RangeIndex.prototype.rebuild = originalRebuild;
    setRangeIndexEnabled(true);
  }
});
