import { test } from "node:test";
import assert from "node:assert/strict";
import { createDb, type Key, type Scalar } from "../../src/index.js";
import {
  RangeIndex,
  rangeIndexStats,
  resetRangeIndexStats,
  setRangeIndexEnabled,
} from "../../src/range-index.js";
import {
  RANGE_SEEDS,
  RANGE_STEPS,
  runRangeDifferential,
} from "../scenario/range.js";

type Row = { readonly id: Key; [field: string]: Scalar };

function ids(rows: readonly Row[]): Key[] {
  return rows.map((row) => row.id);
}

function keysAt(index: RangeIndex, positions: Iterable<number>): Key[] {
  return [...positions].map((position) => index.keyAt(position));
}

function windowKeys(index: RangeIndex, start: number, end: number): Key[] {
  const keys: Key[] = [];
  for (let position = start; position < end; position += 1) keys.push(index.keyAt(position));
  return keys;
}

test("seeded range differential matches the independent model and full scan", () => {
  for (const seed of RANGE_SEEDS) {
    const result = runRangeDifferential(seed);
    assert.equal(result.seed, seed);
    assert.equal(result.steps, RANGE_STEPS);
    assert.equal(result.builds, 8);
    assert.ok(result.indexedQueries > 0, `seed ${seed}: indexed path did not run`);
    assert.ok(result.fullScanQueries > 0, `seed ${seed}: full-scan path did not run`);
    assert.ok(result.batches > 0, `seed ${seed}: no batches ran`);
    assert.ok(result.aborts > 0, `seed ${seed}: no batches aborted`);
  }
});

test("indexed range results stay exact across update, delete, reinsert, and batches", () => {
  resetRangeIndexStats();
  setRangeIndexEnabled(true);
  try {
    const db = createDb();
    const orders = db.createCollection<Row>("orders");
    const stock = db.createCollection<Row>("stock");
    orders.insert({ id: "a", amount: 1 });
    orders.insert({ id: "b", amount: 5 });
    orders.insert({ id: "c", amount: 5 });
    orders.insert({ id: "d", amount: 9 });
    orders.insert({ id: "e" });
    orders.insert({ id: "f", amount: null });

    const top = () =>
      ids(orders.range("amount", { gte: 2 }).orderBy("amount", "asc").exec());
    assert.deepEqual(top(), ["b", "c", "d"]);
    assert.equal(rangeIndexStats.builds, 1);
    assert.ok(rangeIndexStats.indexedQueries > 0);

    assert.equal(orders.update("b", { amount: 8 }), true);
    assert.deepEqual(top(), ["c", "b", "d"]);

    assert.equal(orders.delete("c"), true);
    assert.deepEqual(top(), ["b", "d"]);

    assert.equal(orders.delete("c"), false);
    assert.equal(orders.insert({ id: "c", amount: 5 }), undefined);
    assert.deepEqual(top(), ["c", "b", "d"]);

    const version = db.version;
    db.batch((tx) => {
      const target = tx.collection<Row>("orders");
      target.update("d", { amount: 0 });
      target.insert({ id: "g", amount: 3 });
    });
    assert.equal(db.version, version + 1);
    assert.deepEqual(top(), ["g", "c", "b"]);

    const abortedVersion = db.version;
    assert.throws(() =>
      db.batch((tx) => {
        tx.collection<Row>("orders").update("d", { amount: 100 });
        throw new Error("abort");
      }),
    );
    assert.equal(db.version, abortedVersion);
    assert.deepEqual(top(), ["g", "c", "b"]);
    assert.equal(rangeIndexStats.builds, 1);

    stock.insert({ id: "z1", amount: 4 });
    stock.insert({ id: "z2", amount: 2 });
    stock.insert({ id: "z3" });
    assert.deepEqual(
      ids(stock.range("amount", { gte: 2 }).orderBy("amount", "asc").exec()),
      ["z2", "z1"],
    );
    assert.equal(rangeIndexStats.builds, 2);
    assert.deepEqual(top(), ["g", "c", "b"]);

    const fullScansBefore = rangeIndexStats.fullScanQueries;
    assert.deepEqual(ids(orders.range("amount", { gte: 2 }).exec()), ["b", "c", "g"]);
    assert.equal(rangeIndexStats.fullScanQueries, fullScansBefore + 1);
    assert.equal(rangeIndexStats.builds, 2);

    const indexedBefore = rangeIndexStats.indexedQueries;
    const scanBefore = rangeIndexStats.fullScanQueries;
    assert.deepEqual(
      ids(
        orders
          .where({ id: "b" })
          .range("amount", { gte: 1 })
          .range("amount", { lt: 100 })
          .orderBy("amount", "asc")
          .exec(),
      ),
      ["b"],
    );
    assert.equal(rangeIndexStats.indexedQueries, indexedBefore + 1);
    assert.equal(rangeIndexStats.fullScanQueries, scanBefore);
    assert.deepEqual(
      ids(
        orders
          .range("amount", { gte: 1 })
          .range("id", { gte: "b" })
          .orderBy("amount", "asc")
          .exec(),
      ),
      ["g", "c", "b"],
    );
    assert.equal(rangeIndexStats.indexedQueries, indexedBefore + 2);
    assert.equal(rangeIndexStats.fullScanQueries, scanBefore);
    assert.deepEqual(
      ids(orders.range("amount", { gte: 2 }).orderBy("id", "asc").exec()),
      ["b", "c", "g"],
    );
    assert.equal(rangeIndexStats.indexedQueries, indexedBefore + 2);
    assert.equal(rangeIndexStats.fullScanQueries, scanBefore + 1);

    setRangeIndexEnabled(false);
    assert.deepEqual(top(), ["g", "c", "b"]);
    assert.equal(rangeIndexStats.fullScanQueries, fullScansBefore + 3);
    assert.equal(rangeIndexStats.builds, 2);
    setRangeIndexEnabled(true);

    assert.deepEqual(
      ids(orders.range("amount", { gte: 2 }).orderBy("id", "asc").exec()),
      ["b", "c", "g"],
    );
    assert.equal(rangeIndexStats.builds, 2);
  } finally {
    setRangeIndexEnabled(true);
  }
});

test("rebuild replaces a built index in one pass without another lazy build", () => {
  const index = new RangeIndex("amount");
  const rows = new Map<Key, Row>([
    ["a", { id: "a", amount: 5 }],
    ["b", { id: "b", amount: 5 }],
    ["c", { id: "c" }],
    ["d", { id: "d", amount: 9 }],
  ]);
  const buildsBefore = rangeIndexStats.builds;
  index.ensureBuilt(rows);
  assert.equal(rangeIndexStats.builds, buildsBefore + 1);
  assert.deepEqual(
    keysAt(index, index.iterate("asc", undefined, undefined)),
    ["a", "b", "d"],
  );

  rows.set("a", { id: "a", amount: 2 });
  rows.delete("b");
  rows.set("e", { id: "e", amount: 4 });
  rows.set("f", { id: "f" });
  index.rebuild(rows);
  assert.equal(rangeIndexStats.builds, buildsBefore + 1);
  assert.deepEqual(
    [...index.iterate("asc", undefined, undefined)].map((position) => [
      index.keyAt(position),
      index.valueAt(position),
    ]),
    [["a", 2], ["e", 4], ["d", 9]],
  );
  assert.deepEqual(
    keysAt(index, index.iterate("desc", undefined, undefined)),
    ["d", "e", "a"],
  );
  const [start, end] = index.select(rows, { value: 4, inclusive: true }, undefined);
  assert.deepEqual(windowKeys(index, start, end), ["e", "d"]);
});

test("select and iterate preserve tie order across equal values", () => {
  const index = new RangeIndex("amount");
  const rows = new Map<Key, Row>([
    ["c", { id: "c", amount: 5 }],
    ["a", { id: "a", amount: 5 }],
    ["b", { id: "b", amount: 5 }],
    ["n2", { id: "n2", amount: null }],
    ["n1", { id: "n1", amount: null }],
    ["x", { id: "x" }],
  ]);
  const [start, end] = index.select(rows, undefined, undefined);
  assert.deepEqual(windowKeys(index, start, end), ["n1", "n2", "a", "b", "c"]);
  assert.deepEqual(
    keysAt(index, index.iterate("desc", undefined, undefined)),
    ["a", "b", "c", "n1", "n2"],
  );
  const [lowStart, lowEnd] = index.select(rows, { value: 5, inclusive: true }, undefined);
  assert.deepEqual(windowKeys(index, lowStart, lowEnd), ["a", "b", "c"]);
  assert.deepEqual(
    keysAt(index, index.iterate("desc", { value: 5, inclusive: true }, undefined)),
    ["a", "b", "c"],
  );
  const [upStart, upEnd] = index.select(rows, undefined, { value: 5, inclusive: true });
  assert.deepEqual(windowKeys(index, upStart, upEnd), ["n1", "n2", "a", "b", "c"]);
});

test("rebuild leaves an unbuilt index lazy for the first query", () => {
  const index = new RangeIndex("amount");
  const rows = new Map<Key, Row>([["a", { id: "a", amount: 3 }]]);
  const buildsBefore = rangeIndexStats.builds;
  index.rebuild(rows);
  assert.equal(rangeIndexStats.builds, buildsBefore);
  const [start, end] = index.select(rows, undefined, undefined);
  assert.deepEqual(windowKeys(index, start, end), ["a"]);
  assert.equal(rangeIndexStats.builds, buildsBefore + 1);
});

test("bulk commits keep range subscriptions exact across the rebuild threshold", () => {
  resetRangeIndexStats();
  setRangeIndexEnabled(true);
  try {
    const db = createDb();
    const rows = db.createCollection<Row>("rows");
    const initial = Array.from({ length: 1200 }, (_, index) => ({
      id: index,
      amount: index,
    }));
    db.batch((tx) => {
      const table = tx.collection<Row>("rows");
      for (const row of initial) table.insert(row);
    });

    const seen: Key[][] = [];
    const query = rows.range("amount", { gte: 150 }).orderBy("amount", "asc").limit(5);
    const unsubscribe = query.subscribe((delivered) => {
      seen.push(delivered.map((row) => row.id));
    });

    // One commit changes every indexed row and adds rows above the range.
    db.batch((tx) => {
      const table = tx.collection<Row>("rows");
      for (let index = 0; index < 1200; index += 1) {
        table.update(index, { amount: index * 3 });
      }
      for (let index = 0; index < 100; index += 1) {
        table.insert({ id: 2000 + index, amount: 1000 + index });
      }
    });

    const expected = [50, 51, 52, 53, 54];
    assert.deepEqual(
      query.exec().map((row) => row.id),
      expected,
    );
    assert.deepEqual(seen.at(-1), expected);

    // One commit below the threshold changes a single indexed row.
    rows.update(54, { amount: 149 });
    assert.deepEqual(
      query.exec().map((row) => row.id),
      [50, 51, 52, 53, 55],
    );
    assert.deepEqual(seen.at(-1), [50, 51, 52, 53, 55]);
    unsubscribe();
  } finally {
    setRangeIndexEnabled(true);
  }
});

function cursorKeys(
  index: RangeIndex,
  direction: "asc" | "desc",
  value: Scalar,
  key: Key,
  lower?: { readonly value: Scalar; readonly inclusive: boolean },
  upper?: { readonly value: Scalar; readonly inclusive: boolean },
): Key[] {
  return keysAt(index, index.iterateFrom(direction, value, key, lower, upper));
}

test("iterateFrom starts after the cursor in query order", () => {
  const index = new RangeIndex("amount");
  const rows = new Map<Key, Row>([
    ["c", { id: "c", amount: 5 }],
    ["a", { id: "a", amount: 5 }],
    ["b", { id: "b", amount: 5 }],
    ["n2", { id: "n2", amount: null }],
    ["n1", { id: "n1", amount: null }],
    ["m", { id: "m", amount: 2 }],
    ["x", { id: "x" }],
  ]);
  index.ensureBuilt(rows);
  assert.deepEqual(keysAt(index, index.iterate("asc", undefined, undefined)), [
    "n1", "n2", "m", "a", "b", "c",
  ]);
  assert.deepEqual(keysAt(index, index.iterate("desc", undefined, undefined)), [
    "a", "b", "c", "m", "n1", "n2",
  ]);

  assert.deepEqual(cursorKeys(index, "asc", 2, "m"), ["a", "b", "c"]);
  assert.deepEqual(cursorKeys(index, "asc", 4, 0), ["a", "b", "c"]);
  assert.deepEqual(cursorKeys(index, "asc", 5, "a"), ["b", "c"]);
  assert.deepEqual(cursorKeys(index, "asc", 5, "c"), []);
  assert.deepEqual(cursorKeys(index, "asc", 5, "x"), []);
  assert.deepEqual(cursorKeys(index, "asc", null, "n1"), ["n2", "m", "a", "b", "c"]);
  assert.deepEqual(cursorKeys(index, "asc", null, "n2"), ["m", "a", "b", "c"]);

  assert.deepEqual(cursorKeys(index, "desc", 5, "a"), ["b", "c", "m", "n1", "n2"]);
  assert.deepEqual(cursorKeys(index, "desc", 5, "b"), ["c", "m", "n1", "n2"]);
  assert.deepEqual(cursorKeys(index, "desc", 5, "c"), ["m", "n1", "n2"]);
  assert.deepEqual(cursorKeys(index, "desc", 5, "x"), ["m", "n1", "n2"]);
  assert.deepEqual(cursorKeys(index, "desc", 2, "m"), ["n1", "n2"]);
  assert.deepEqual(cursorKeys(index, "desc", 2, "a"), ["m", "n1", "n2"]);
  assert.deepEqual(cursorKeys(index, "desc", 1, 0), ["n1", "n2"]);
  assert.deepEqual(cursorKeys(index, "desc", null, "n1"), ["n2"]);
  assert.deepEqual(cursorKeys(index, "desc", null, "n2"), []);
  assert.deepEqual(cursorKeys(index, "desc", 9, "z"), ["a", "b", "c", "m", "n1", "n2"]);
});

test("iterateFrom respects range bounds around the cursor", () => {
  const index = new RangeIndex("amount");
  const rows = new Map<Key, Row>([
    ["c", { id: "c", amount: 5 }],
    ["a", { id: "a", amount: 5 }],
    ["b", { id: "b", amount: 5 }],
    ["n2", { id: "n2", amount: null }],
    ["n1", { id: "n1", amount: null }],
    ["m", { id: "m", amount: 2 }],
  ]);
  index.ensureBuilt(rows);

  assert.deepEqual(
    cursorKeys(index, "asc", 2, "m", { value: 2, inclusive: true }, undefined),
    ["a", "b", "c"],
  );
  assert.deepEqual(
    cursorKeys(index, "asc", null, "n1", undefined, { value: 5, inclusive: false }),
    ["n2", "m"],
  );
  assert.deepEqual(
    cursorKeys(index, "asc", null, "n1", { value: 2, inclusive: true }, undefined),
    ["m", "a", "b", "c"],
  );
  assert.deepEqual(
    cursorKeys(index, "asc", 5, "a", undefined, { value: 5, inclusive: false }),
    [],
  );
  assert.deepEqual(
    cursorKeys(index, "desc", 5, "a", { value: 2, inclusive: true }, undefined),
    ["b", "c", "m"],
  );
  assert.deepEqual(
    cursorKeys(index, "desc", 5, "c", undefined, { value: 2, inclusive: false }),
    ["n1", "n2"],
  );
  assert.deepEqual(
    cursorKeys(index, "desc", 9, "z", { value: 2, inclusive: true }, { value: 5, inclusive: true }),
    ["a", "b", "c", "m"],
  );
});

test("iterateFrom on an empty or unbuilt index yields nothing", () => {
  const index = new RangeIndex("amount");
  assert.deepEqual(cursorKeys(index, "asc", 1, "a"), []);
  index.ensureBuilt(new Map<Key, Row>());
  assert.deepEqual(cursorKeys(index, "desc", 1, "a"), []);
});
