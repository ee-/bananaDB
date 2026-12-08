import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDb } from "../../src/index.js";
import type { Collection, Database, Key, Query, Scalar } from "../../src/index.js";
import { setRangeIndexEnabled } from "../../src/range-index.js";
import { resetTopKStats, topKStats } from "../../src/top-k.js";

interface Order {
  readonly id: string | number;
  status?: string;
  amount?: number | null;
  note?: string | null;
}

interface TestDb {
  readonly db: Database;
  readonly orders: Collection<Order>;
}

function setup(): TestDb {
  const db = createDb();
  const orders = db.createCollection<Order>("orders");
  orders.insert({ id: "b", status: "pending", amount: 10 });
  orders.insert({ id: 1, status: "pending", amount: 10 });
  orders.insert({ id: "a", status: "pending", amount: 10 });
  orders.insert({ id: "c", status: "pending", amount: 5 });
  orders.insert({ id: "d", status: "pending", amount: 1 });
  orders.insert({ id: "paid", status: "done", amount: 99 });
  return { db, orders };
}

function ids(rows: ReadonlyArray<{ readonly id: Key }>): Key[] {
  return rows.map((row) => row.id);
}

function watch<T>(query: Query<T>): { rows: T[][]; unsubscribe: () => void } {
  const rows: T[][] = [];
  const unsubscribe = query.subscribe((delivered) => rows.push(delivered));
  return { rows, unsubscribe };
}

function latest<T>(query: Query<T>, rows: T[][]): void {
  assert.deepEqual(rows.at(-1), query.exec());
}

describe("top-K: incremental ordered results", () => {
  it("maintains descending ties, key changes, deletes, and inserts", () => {
    resetTopKStats();
    setRangeIndexEnabled(true);
    const { db, orders } = setup();
    const query = orders
      .where({ status: "pending" })
      .orderBy("amount", "desc")
      .limit(3);
    const seen = watch(query);

    assert.deepEqual(ids(seen.rows[0]!), [1, "a", "b"]);
    assert.equal(topKStats.plans, 1);
    assert.deepEqual(seen.rows[0], query.exec());

    orders.update("b", { amount: 0 });
    assert.deepEqual(ids(seen.rows.at(-1)!), [1, "a", "c"]);
    latest(query, seen.rows);

    orders.delete(1);
    assert.deepEqual(ids(seen.rows.at(-1)!), ["a", "c", "d"]);
    latest(query, seen.rows);

    orders.insert({ id: "e", status: "pending", amount: 10 });
    assert.deepEqual(ids(seen.rows.at(-1)!), ["a", "e", "c"]);
    latest(query, seen.rows);

    orders.update("c", { amount: 20 });
    assert.deepEqual(ids(seen.rows.at(-1)!), ["c", "a", "e"]);
    latest(query, seen.rows);

    assert.ok(topKStats.rebuilds > 0);
    assert.equal(db.version, 10);
    seen.unsubscribe();
  });

  it("skips rebuilds for writes that cannot enter the visible top K", () => {
    resetTopKStats();
    setRangeIndexEnabled(true);
    const { orders } = setup();
    const query = orders
      .where({ status: "pending" })
      .orderBy("amount", "desc")
      .limit(3);
    const seen = watch(query);
    assert.deepEqual(ids(seen.rows[0]!), [1, "a", "b"]);

    const skip = (write: () => void): void => {
      const rebuilds = topKStats.rebuilds;
      const deliveries = seen.rows.length;
      write();
      assert.equal(topKStats.rebuilds, rebuilds);
      assert.equal(seen.rows.length, deliveries);
      latest(query, seen.rows);
    };
    const reload = (write: () => void, expected: Key[]): void => {
      const rebuilds = topKStats.rebuilds;
      const deliveries = seen.rows.length;
      write();
      assert.equal(topKStats.rebuilds, rebuilds + 1);
      assert.equal(seen.rows.length, deliveries + 1);
      assert.deepEqual(ids(seen.rows.at(-1)!), expected);
      latest(query, seen.rows);
    };

    // A non-cached row whose new value ranks below the K-th row.
    skip(() => orders.update("c", { amount: 4 }));
    // Equal value with a larger key ranks after the K-th row.
    skip(() => orders.update("c", { amount: 10 }));
    // Equal value with a smaller key enters at rank K.
    reload(
      () => orders.insert({ id: "0", status: "pending", amount: 10 }),
      [1, "0", "a"],
    );
    // A cached row leaving the top K.
    reload(() => orders.update("a", { amount: 4 }), [1, "0", "b"]);
    // A cached row reordering inside the top K.
    reload(() => orders.update("0", { amount: 11 }), ["0", 1, "b"]);
    // A non-cached row above the K-th value enters.
    reload(() => orders.update("c", { amount: 11 }), ["0", "c", 1]);
    // Equal value with a larger key than the numeric boundary stays out.
    skip(() => orders.update("d", { amount: 10 }));
    // A cached row leaving after a non-cached write was skipped.
    reload(() => orders.delete(1), ["0", "c", "b"]);

    seen.unsubscribe();
  });

  it("maintains ascending limits and ignores non-matching or identical writes", () => {
    const { orders } = setup();
    const query = orders
      .where({ status: "pending" })
      .orderBy("amount", "asc")
      .limit(2);
    const seen = watch(query);

    assert.deepEqual(ids(seen.rows[0]!), ["d", "c"]);

    orders.update("paid", { amount: 0 });
    assert.equal(seen.rows.length, 1);

    orders.update("d", { amount: 6 });
    assert.deepEqual(ids(seen.rows.at(-1)!), ["c", "d"]);
    latest(query, seen.rows);

    orders.update("d", { amount: 6 });
    assert.equal(seen.rows.length, 2);

    orders.update("d", { amount: 7 });
    assert.equal(seen.rows.length, 3);
    latest(query, seen.rows);

    orders.delete("missing");
    assert.equal(seen.rows.length, 3);

    seen.unsubscribe();
  });

  it("applies filters and range bounds to the incremental candidate scan", () => {
    const { orders } = setup();
    const query = orders
      .where({ status: "pending" })
      .range("amount", { gte: 5, lte: 10 })
      .orderBy("amount", "asc")
      .limit(2);
    const seen = watch(query);

    assert.deepEqual(ids(seen.rows[0]!), ["c", 1]);

    orders.update("d", { amount: 100 });
    assert.equal(seen.rows.length, 1);

    orders.update("d", { amount: 7 });
    assert.deepEqual(ids(seen.rows.at(-1)!), ["c", "d"]);
    latest(query, seen.rows);

    orders.delete("c");
    assert.deepEqual(ids(seen.rows.at(-1)!), ["d", 1]);
    latest(query, seen.rows);

    orders.update("b", { amount: 6 });
    assert.deepEqual(ids(seen.rows.at(-1)!), ["b", "d"]);
    latest(query, seen.rows);

    seen.unsubscribe();
  });

  it("handles batch cancellation, multi-write commits, and aborts", () => {
    resetTopKStats();
    const { db, orders } = setup();
    const query = orders
      .where({ status: "pending" })
      .orderBy("amount", "desc")
      .limit(3);
    const seen = watch(query);
    const initialVersion = db.version;
    const initialCount = seen.rows.length;

    db.batch((tx) => {
      tx.collection<Order>("orders").insert({ id: "tmp", status: "pending", amount: 99 });
      tx.collection<Order>("orders").delete("tmp");
    });
    assert.equal(db.version, initialVersion);
    assert.equal(seen.rows.length, initialCount);

    db.batch((tx) => {
      tx.collection<Order>("orders").update("b", { amount: 20 });
      tx.collection<Order>("orders").insert({ id: "x", status: "pending", amount: 11 });
    });
    assert.equal(db.version, initialVersion + 1);
    assert.equal(seen.rows.length, initialCount + 1);
    latest(query, seen.rows);

    db.batch((tx) => {
      tx.collection<Order>("orders").delete("a");
      tx.collection<Order>("orders").insert({ id: "a", status: "pending", amount: 30 });
    });
    assert.equal(seen.rows.length, initialCount + 2);
    latest(query, seen.rows);

    const beforeAbort = seen.rows.length;
    const abortVersion = db.version;
    assert.throws(
      () =>
        db.batch((tx) => {
          tx.collection<Order>("orders").update("b", { amount: 100 });
          throw new Error("abort");
        }),
      /abort/,
    );
    assert.equal(db.version, abortVersion);
    assert.equal(seen.rows.length, beforeAbort);
    latest(query, seen.rows);

    assert.ok(topKStats.rebuilds > 0);
    seen.unsubscribe();
  });

  it("keeps independent incremental caches for multiple subscribers", () => {
    const { orders } = setup();
    const pending = orders
      .where({ status: "pending" })
      .orderBy("amount", "desc")
      .limit(3);
    const all = orders.where({}).orderBy("amount", "desc").limit(2);
    const pendingSeen = watch(pending);
    const allSeen = watch(all);

    orders.update("c", { amount: 20 });
    assert.deepEqual(ids(pendingSeen.rows.at(-1)!), ["c", 1, "a"]);
    assert.deepEqual(ids(allSeen.rows.at(-1)!), ["paid", "c"]);
    latest(pending, pendingSeen.rows);
    latest(all, allSeen.rows);

    orders.update("paid", { amount: 0 });
    assert.equal(pendingSeen.rows.length, 2);
    assert.equal(allSeen.rows.length, 3);
    latest(pending, pendingSeen.rows);
    latest(all, allSeen.rows);

    pendingSeen.unsubscribe();
    allSeen.unsubscribe();
  });

  it("falls back to full re-execution when the range index is disabled", () => {
    resetTopKStats();
    const { orders } = setup();
    const query = orders
      .where({ status: "pending" })
      .orderBy("amount", "desc")
      .limit(3);
    const seen = watch(query);
    assert.equal(topKStats.plans, 1);

    setRangeIndexEnabled(false);
    try {
      orders.update("c", { amount: 30 });
      latest(query, seen.rows);
      assert.ok(topKStats.fallbacks > 0);

      orders.update("b", { amount: 40 });
      latest(query, seen.rows);
    } finally {
      setRangeIndexEnabled(true);
    }

    seen.unsubscribe();
  });

  it("detects a missing sort field that arrives while the index is disabled", () => {
    resetTopKStats();
    setRangeIndexEnabled(true);
    const db = createDb();
    const orders = db.createCollection<Order>("orders");
    orders.insert({ id: "a", status: "pending", amount: 5 });
    orders.insert({ id: "b", status: "pending", amount: 4 });

    const query = orders
      .where({ status: "pending" })
      .orderBy("amount", "asc")
      .limit(2);
    const seen = watch(query);
    assert.equal(topKStats.plans, 1);
    assert.deepEqual(ids(seen.rows[0]!), ["b", "a"]);

    setRangeIndexEnabled(false);
    try {
      orders.insert({ id: "missing", status: "pending" });
      assert.deepEqual(ids(seen.rows.at(-1)!), ["missing", "b"]);
      latest(query, seen.rows);

      orders.update("missing", { note: "still missing" });
      latest(query, seen.rows);
    } finally {
      setRangeIndexEnabled(true);
    }

    orders.update("a", { amount: 0 });
    assert.deepEqual(ids(seen.rows.at(-1)!), ["missing", "a"]);
    latest(query, seen.rows);
    assert.ok(topKStats.fallbacks > 0);

    seen.unsubscribe();
  });

  it("falls back when any row lacks the sort field", () => {
    resetTopKStats();
    const { orders } = setup();
    const query = orders
      .where({ status: "pending" })
      .orderBy("amount", "asc")
      .limit(2);
    const seen = watch(query);
    assert.equal(topKStats.plans, 1);
    assert.deepEqual(ids(seen.rows[0]!), ["d", "c"]);

    orders.insert({ id: "missing", status: "pending" });
    assert.ok(topKStats.fallbacks > 0);
    assert.deepEqual(ids(seen.rows.at(-1)!), ["missing", "d"]);
    latest(query, seen.rows);

    orders.update("missing", { amount: 0 });
    latest(query, seen.rows);

    seen.unsubscribe();
  });

  it("does not build a plan when the initial rows already miss the sort field", () => {
    resetTopKStats();
    const db = createDb();
    const orders = db.createCollection<Order>("orders");
    orders.insert({ id: "missing", status: "pending" });
    orders.insert({ id: "a", status: "pending", amount: 5 });

    const query = orders
      .where({ status: "pending" })
      .orderBy("amount", "asc")
      .limit(2);
    const seen = watch(query);
    assert.equal(topKStats.plans, 0);
    assert.deepEqual(ids(seen.rows[0]!), ["missing", "a"]);

    orders.update("missing", { amount: 10 });
    assert.deepEqual(ids(seen.rows.at(-1)!), ["a", "missing"]);
    latest(query, seen.rows);

    seen.unsubscribe();
  });

  it("maintains mixed scalar ordering and ties without missing fields", () => {
    resetTopKStats();
    const db = createDb();
    const rows = db.createCollection<{ readonly id: Key; value?: Scalar }>("rows");
    rows.insert({ id: "s2", value: "B" });
    rows.insert({ id: "n", value: null });
    rows.insert({ id: 10, value: true });
    rows.insert({ id: 2, value: false });
    rows.insert({ id: "n5", value: 5 });
    rows.insert({ id: "n2", value: 2 });
    rows.insert({ id: "s1", value: "a" });

    const query = rows.where({}).orderBy("value", "desc").limit(4);
    const seen = watch(query);
    assert.equal(topKStats.plans, 1);
    latest(query, seen.rows);

    rows.update("n5", { value: "z" });
    latest(query, seen.rows);

    rows.update("s2", { value: -1 });
    latest(query, seen.rows);

    const top = query.exec();
    rows.delete(top[0]!.id);
    latest(query, seen.rows);

    assert.ok(topKStats.rebuilds > 0);
    seen.unsubscribe();
  });

  it("delivers fresh copies from the incremental cache", () => {
    const { orders } = setup();
    const query = orders
      .where({ status: "pending" })
      .orderBy("amount", "desc")
      .limit(3);
    const seen = watch(query);

    const first = seen.rows[0]!;
    first[0]!.amount = -1;
    first.pop();
    assert.deepEqual(ids(query.exec()), [1, "a", "b"]);
    assert.equal(orders.get(1)?.amount, 10);

    orders.update("b", { amount: 8 });
    assert.deepEqual(ids(query.exec()), [1, "a", "b"]);
    latest(query, seen.rows);
    assert.notEqual(seen.rows[0], seen.rows[1]);

    seen.unsubscribe();
  });

  it("seeds the initial delivery from the sorted index with ties and duplicates", () => {
    resetTopKStats();
    setRangeIndexEnabled(true);
    const db = createDb();
    const orders = db.createCollection<Order>("orders");
    orders.insert({ id: "a", status: "pending", amount: 10 });
    orders.insert({ id: "b", status: "pending", amount: 10 });
    orders.insert({ id: 1, status: "pending", amount: 10 });
    orders.insert({ id: "c", status: "pending", amount: 5 });
    orders.insert({ id: "d", status: "pending", amount: 5 });
    orders.insert({ id: "e", status: "done", amount: 7 });

    const queries = [
      orders.where({ status: "pending" }).orderBy("amount", "asc").limit(4),
      orders.where({ status: "pending" }).orderBy("amount", "desc").limit(4),
      orders
        .where({ status: "pending" })
        .range("amount", { gte: 5, lte: 10 })
        .orderBy("amount", "desc")
        .limit(3),
      orders.where({ status: "done" }).orderBy("amount", "asc").limit(2),
    ];

    for (const query of queries) {
      const seen = watch(query);
      assert.deepEqual(seen.rows[0], query.exec());
      seen.unsubscribe();
    }
    assert.ok(topKStats.plans >= queries.length);
  });

  it("seeds an empty initial delivery from the index", () => {
    resetTopKStats();
    const db = createDb();
    const orders = db.createCollection<Order>("orders");
    const query = orders.where({}).orderBy("amount", "asc").limit(5);
    const seen = watch(query);

    assert.equal(topKStats.plans, 1);
    assert.deepEqual(seen.rows[0], []);
    assert.deepEqual(seen.rows[0], query.exec());
    seen.unsubscribe();
  });
});
