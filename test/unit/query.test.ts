import { test } from "node:test";
import assert from "node:assert/strict";
import { createDb, type Key, type Query, type Scalar } from "../../src/index.js";
import { QueryImpl } from "../../src/query.js";
import {
  RangeIndex,
  rangeIndexStats,
  resetRangeIndexStats,
  setRangeIndexEnabled,
  type RangeIndexAccess,
} from "../../src/range-index.js";
import { SubscriptionStore } from "../../src/subscription.js";

type Row = { readonly id: Key; [field: string]: Scalar };

function newRows() {
  return createDb().createCollection<Row>("rows");
}

function keys(rows: Row[]): Key[] {
  return rows.map((row) => row.id);
}

test("ANDs multi-field and repeated conditions", () => {
  const rows = newRows();
  rows.insert({ id: "a", status: "open", amount: 1 });
  rows.insert({ id: "b", status: "open", amount: 2 });
  rows.insert({ id: "c", status: "paid", amount: 2 });

  assert.deepEqual(keys(rows.where({ status: "open", amount: 2 }).exec()), ["b"]);
  assert.deepEqual(keys(rows.where({ status: "open" }).where({ amount: 1 }).exec()), ["a"]);
  assert.deepEqual(
    keys(rows.where({ status: "open" }).where({ status: "open" }).exec()),
    ["a", "b"],
  );
  assert.deepEqual(
    keys(rows.where({ status: "open" }).where({ status: "paid" }).exec()),
    [],
  );
  assert.deepEqual(keys(rows.where({}).exec()), ["a", "b", "c"]);
});

test("snapshots conditions at where call time", () => {
  const rows = newRows();
  rows.insert({ id: "a", status: "open" });
  rows.insert({ id: "b", status: "paid" });

  const conditions = { status: "open" };
  const query = rows.where(conditions);
  conditions.status = "paid";

  assert.deepEqual(keys(query.exec()), ["a"]);
});

test("supports id conditions and separates string from numeric keys", () => {
  const rows = newRows();
  rows.insert({ id: 1, value: "number" });
  rows.insert({ id: "1", value: "string" });
  rows.insert({ id: "other", value: "other" });

  assert.deepEqual(keys(rows.where({ id: 1 }).exec()), [1]);
  assert.deepEqual(keys(rows.where({ id: "1" }).exec()), ["1"]);
  assert.deepEqual(keys(rows.where({ id: "other" }).exec()), ["other"]);
});

test("distinguishes missing fields from null", () => {
  const rows = newRows();
  rows.insert({ id: 1, note: null });
  rows.insert({ id: 2 });
  rows.insert({ id: 3, note: "x" });

  assert.deepEqual(keys(rows.where({ note: null }).exec()), [1]);
  assert.deepEqual(keys(rows.where({ note: "x" }).exec()), [3]);
  assert.deepEqual(keys(rows.where({ note: "missing" }).exec()), []);
  assert.deepEqual(keys(rows.where({ missing: null }).exec()), []);
});

test("orders mixed scalar ranks ascending and descending", () => {
  const rows = newRows();
  rows.insert({ id: "missing" });
  rows.insert({ id: "null", value: null });
  rows.insert({ id: "false", value: false });
  rows.insert({ id: "true", value: true });
  rows.insert({ id: "ten", value: 10 });
  rows.insert({ id: "two", value: 2 });
  rows.insert({ id: "upper", value: "B" });
  rows.insert({ id: "lower", value: "a" });

  assert.deepEqual(
    keys(rows.where({}).orderBy("value", "asc").exec()),
    ["missing", "null", "false", "true", "two", "ten", "upper", "lower"],
  );
  assert.deepEqual(
    keys(rows.where({}).orderBy("value", "desc").exec()),
    ["lower", "upper", "ten", "two", "true", "false", "null", "missing"],
  );
});

test("breaks ties by numeric then string key ascending", () => {
  const rows = newRows();
  for (const id of ["b", 10, "a", 2, "aa", "Z", "B"] as Key[]) {
    rows.insert({ id, value: 1 });
  }

  const expected: Key[] = [2, 10, "B", "Z", "a", "aa", "b"];
  assert.deepEqual(keys(rows.where({}).orderBy("value", "asc").exec()), expected);
  assert.deepEqual(keys(rows.where({}).orderBy("value", "desc").exec()), expected);
});

test("compares strings by UTF-16 code units", () => {
  const rows = newRows();
  rows.insert({ id: "emoji", value: "\u{1F600}" });
  rows.insert({ id: "max", value: "\uFFFF" });
  rows.insert({ id: "ascii", value: "z" });

  assert.deepEqual(
    keys(rows.where({}).orderBy("value", "asc").exec()),
    ["ascii", "emoji", "max"],
  );
  assert.deepEqual(
    keys(rows.where({}).orderBy("value", "desc").exec()),
    ["max", "emoji", "ascii"],
  );
});

test("keeps insertion order without orderBy across update and reinsert", () => {
  const rows = newRows();
  rows.insert({ id: "a", status: "open" });
  rows.insert({ id: "b", status: "open" });
  rows.insert({ id: "c", status: "open" });
  const query = rows.where({});

  assert.deepEqual(keys(query.exec()), ["a", "b", "c"]);
  rows.update("b", { status: "paid" });
  assert.deepEqual(keys(query.exec()), ["a", "b", "c"]);
  rows.delete("b");
  assert.deepEqual(keys(query.exec()), ["a", "c"]);
  rows.insert({ id: "b", status: "open" });
  assert.deepEqual(keys(query.exec()), ["a", "c", "b"]);
});

test("derives immutable queries and re-executes live state", () => {
  const rows = newRows();
  rows.insert({ id: "a", status: "open", amount: 1 });
  rows.insert({ id: "b", status: "open", amount: 2 });
  rows.insert({ id: "c", status: "paid", amount: 3 });

  const base: Query<Row> = rows.where({ status: "open" });
  const ordered = base.orderBy("amount", "desc");
  const limited = base.limit(1);
  const narrowed = base.where({ amount: 2 });

  assert.deepEqual(keys(narrowed.exec()), ["b"]);
  assert.deepEqual(keys(base.exec()), ["a", "b"]);
  assert.deepEqual(keys(ordered.exec()), ["b", "a"]);
  assert.deepEqual(keys(limited.exec()), ["a"]);
  assert.deepEqual(keys(base.exec()), ["a", "b"]);

  rows.insert({ id: "d", status: "open", amount: 4 });
  assert.deepEqual(keys(base.exec()), ["a", "b", "d"]);
  rows.update("a", { status: "paid" });
  assert.deepEqual(keys(base.exec()), ["b", "d"]);
  rows.delete("b");
  assert.deepEqual(keys(base.exec()), ["d"]);

  assert.deepEqual(
    keys(rows.where({}).orderBy("amount", "asc").orderBy("id", "desc").exec()),
    ["d", "c", "a"],
  );
});

test("applies the last limit after filtering and sorting", () => {
  const rows = newRows();
  rows.insert({ id: "a", status: "open", amount: 1 });
  rows.insert({ id: "b", status: "paid", amount: 4 });
  rows.insert({ id: "c", status: "open", amount: 3 });
  rows.insert({ id: "d", status: "open", amount: 2 });

  const query = rows.where({ status: "open" }).orderBy("amount", "desc");
  assert.deepEqual(keys(query.limit(2).exec()), ["c", "d"]);
  assert.deepEqual(keys(query.exec()), ["c", "d", "a"]);
  assert.deepEqual(keys(query.limit(3).limit(1).exec()), ["c"]);

  const zeroA = query.limit(0).exec();
  const zeroB = query.limit(0).exec();
  assert.deepEqual(zeroA, []);
  assert.deepEqual(zeroB, []);
  assert.notEqual(zeroA, zeroB);

  for (const invalid of [
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
    "2" as unknown as number,
  ]) {
    assert.throws(() => query.limit(invalid), /limit/);
  }
});

function pageThrough(query: Query<Row>, size: number): Key[] {
  const collected: Key[] = [];
  let cursor: { readonly value: Scalar | undefined; readonly key: Key } | undefined;
  for (;;) {
    const paged = cursor === undefined
      ? query.limit(size)
      : query.limit(size).after(cursor.value, cursor.key);
    const rows = paged.exec();
    if (rows.length === 0) return collected;
    for (const row of rows) collected.push(row.id);
    const last = rows[rows.length - 1]!;
    cursor = { value: last.value, key: last.id };
    if (rows.length < size) return collected;
  }
}

test("pages an ordered query exactly like one exec", () => {
  const rows = newRows();
  rows.insert({ id: "a", value: 2 });
  rows.insert({ id: "b", value: 1 });
  rows.insert({ id: "c", value: 2 });
  rows.insert({ id: 1, value: 1 });
  rows.insert({ id: 2, value: 3 });
  rows.insert({ id: "d", value: 1 });

  for (const direction of ["asc", "desc"] as const) {
    const query = rows.where({}).orderBy("value", direction);
    const expected = keys(query.exec());
    for (const size of [1, 2, 4, 7]) {
      const paged = pageThrough(query, size);
      assert.deepEqual(paged, expected, `${direction} page size ${size}`);
      assert.equal(new Set(paged).size, expected.length);
    }
  }
});

test("pages ties on the sort value by key ascending", () => {
  const rows = newRows();
  for (const id of [10, 2, "b", "a", "aa"] as Key[]) rows.insert({ id, value: 5 });

  for (const direction of ["asc", "desc"] as const) {
    const query = rows.where({}).orderBy("value", direction);
    const expected: Key[] = [2, 10, "a", "aa", "b"];
    assert.deepEqual(keys(query.exec()), expected);
    for (const size of [1, 2, 3]) {
      assert.deepEqual(pageThrough(query, size), expected, `${direction} size ${size}`);
    }
  }
});

test("cursor pages on an ordered range use the index", () => {
  resetRangeIndexStats();
  setRangeIndexEnabled(true);
  try {
    const rows = newRows();
    rows.insert({ id: 1, value: 4 });
    rows.insert({ id: 2, value: 1 });
    rows.insert({ id: 3, value: 3 });
    rows.insert({ id: 4, value: 3 });
    rows.insert({ id: 5, value: 2 });
    rows.insert({ id: 6, value: 9 });

    for (const direction of ["asc", "desc"] as const) {
      const query = rows.range("value", { gte: 2, lt: 9 }).orderBy("value", direction);
      const expected = keys(query.exec());
      assert.deepEqual(pageThrough(query, 2), expected);

      const first = query.limit(2).exec();
      const last = first[first.length - 1]!;
      const indexedBefore = rangeIndexStats.indexedQueries;
      const scansBefore = rangeIndexStats.fullScanQueries;
      const next = query.after(last.value!, last.id).limit(2);
      assert.deepEqual(keys(next.exec()), expected.slice(2, 4));
      assert.equal(next.count(), expected.length - 2);
      assert.ok(rangeIndexStats.indexedQueries > indexedBefore);
      assert.equal(rangeIndexStats.fullScanQueries, scansBefore);
    }

    const words = newRows();
    words.insert({ id: "m", value: "mango" });
    words.insert({ id: "a", value: "apple" });
    words.insert({ id: "k", value: "kiwi" });
    words.insert({ id: "b", value: "banana" });
    for (const direction of ["asc", "desc"] as const) {
      const query = words.range("value", { gte: "b" }).orderBy("value", direction);
      assert.deepEqual(pageThrough(query, 1), keys(query.exec()));
    }
  } finally {
    setRangeIndexEnabled(true);
  }
});

test("count and exists respect the cursor", () => {
  const rows = newRows();
  rows.insert({ id: "a", value: 2 });
  rows.insert({ id: "b", value: 1 });
  rows.insert({ id: "c", value: 2 });
  rows.insert({ id: 1, value: 1 });

  for (const direction of ["asc", "desc"] as const) {
    const query = rows.where({}).orderBy("value", direction);
    const all = query.exec();
    for (let index = 0; index < all.length; index += 1) {
      const at = all[index]!;
      const paged = query.after(at.value!, at.id);
      const rest = all.slice(index + 1);
      assert.deepEqual(keys(paged.exec()), keys(rest));
      assert.equal(paged.count(), rest.length);
      assert.equal(paged.exists(), rest.length > 0);
      assert.equal(paged.limit(1).count(), rest.length > 0 ? 1 : 0);
    }
  }
});

test("after requires orderBy and validates the cursor", () => {
  const rows = newRows();
  rows.insert({ id: "a", value: 1 });

  assert.throws(() => rows.where({}).after(1, "a"), /orderBy/);
  assert.throws(() => rows.where({}).limit(1).after(1, "a"), /orderBy/);

  const ordered = rows.where({}).orderBy("value", "asc");
  assert.throws(() => ordered.after({} as unknown as Scalar, "a"), /cursor value/);
  assert.throws(() => ordered.after(Number.NaN, "a"), /cursor value/);
  assert.throws(() => ordered.after(1, 1.5), /cursor key/);
  assert.throws(() => ordered.after(1, ""), /cursor key/);
});

test("handles empty results and cursors past the end", () => {
  const rows = newRows();
  rows.insert({ id: "a", value: 1 });
  rows.insert({ id: "b", value: 2 });

  const empty = newRows();
  assert.deepEqual(empty.where({}).orderBy("value", "asc").after(1, "a").exec(), []);
  assert.deepEqual(empty.where({}).orderBy("value", "asc").after(1, "a").count(), 0);
  assert.equal(empty.where({}).orderBy("value", "asc").after(1, "a").exists(), false);

  const asc = rows.where({}).orderBy("value", "asc");
  assert.deepEqual(keys(asc.after(2, "b").exec()), []);
  assert.deepEqual(keys(asc.after(2, "a").exec()), ["b"]);
  assert.deepEqual(keys(asc.after(1.5, "m").exec()), ["b"]);

  const desc = rows.where({}).orderBy("value", "desc");
  assert.deepEqual(keys(desc.after(1, "a").exec()), []);
  assert.deepEqual(keys(desc.after(2, "b").exec()), ["a"]);
  assert.deepEqual(keys(desc.limit(0).after(1, "a").exec()), []);
});

test("a cursor keeps paging after its row is deleted", () => {
  const rows = newRows();
  rows.insert({ id: "a", value: 1 });
  rows.insert({ id: "b", value: 2 });
  rows.insert({ id: "c", value: 3 });
  const query = rows.where({}).orderBy("value", "asc");

  const first = query.limit(1).exec();
  const cursor = first[0]!;
  rows.delete("a");
  assert.deepEqual(keys(query.after(cursor.value!, cursor.id).limit(1).exec()), ["b"]);
});

test("pages across missing and mixed scalar values", () => {
  const rows = newRows();
  rows.insert({ id: 1 });
  rows.insert({ id: "b" });
  rows.insert({ id: 3 });
  rows.insert({ id: "null", value: null });
  rows.insert({ id: "false", value: false });
  rows.insert({ id: "true", value: true });
  rows.insert({ id: "one", value: 1 });
  rows.insert({ id: "two", value: 2 });
  rows.insert({ id: "apple", value: "apple" });
  rows.insert({ id: "banana", value: "banana" });

  const asc = rows.where({}).orderBy("value", "asc");
  assert.deepEqual(keys(asc.exec()), [
    1, 3, "b", "null", "false", "true", "one", "two", "apple", "banana",
  ]);
  assert.deepEqual(
    keys(asc.after(undefined, 1).exec()),
    [3, "b", "null", "false", "true", "one", "two", "apple", "banana"],
  );
  assert.deepEqual(keys(asc.after(undefined, "b").exec()), [
    "null", "false", "true", "one", "two", "apple", "banana",
  ]);

  const desc = rows.where({}).orderBy("value", "desc");
  assert.deepEqual(keys(desc.exec()), [
    "banana", "apple", "two", "one", "true", "false", "null", 1, 3, "b",
  ]);
  assert.deepEqual(keys(desc.after(undefined, 1).exec()), [3, "b"]);
  assert.deepEqual(keys(desc.after(undefined, "b").exec()), []);
  assert.deepEqual(keys(desc.after(null, "null").exec()), [1, 3, "b"]);

  for (const direction of ["asc", "desc"] as const) {
    const query = rows.where({}).orderBy("value", direction);
    const all = query.exec();
    const expected = keys(all);
    for (const size of [1, 2, 3, 4, 20]) {
      assert.deepEqual(pageThrough(query, size), expected, `${direction} page size ${size}`);
    }
    for (let index = 0; index < all.length; index += 1) {
      const row = all[index]!;
      const paged = query.after(row.value, row.id);
      assert.deepEqual(keys(paged.exec()), expected.slice(index + 1));
      assert.equal(paged.count(), expected.length - index - 1);
      assert.equal(paged.exists(), index < expected.length - 1);
    }
  }
});

test("a missing-field cursor with a range scans instead of using the index", () => {
  resetRangeIndexStats();
  setRangeIndexEnabled(true);
  try {
    const rows = newRows();
    rows.insert({ id: 1 });
    rows.insert({ id: "a", value: 1 });
    rows.insert({ id: "b", value: 2 });
    const query = rows.range("value", { gte: 0 }).orderBy("value", "asc");
    const expected = keys(query.exec());

    const scansBefore = rangeIndexStats.fullScanQueries;
    const paged = query.after(undefined, 1);
    assert.deepEqual(keys(paged.exec()), expected);
    assert.equal(paged.count(), expected.length);
    assert.ok(rangeIndexStats.fullScanQueries > scansBefore);
  } finally {
    setRangeIndexEnabled(true);
  }
});

test("subscriptions on a cursor query deliver the paged rows", () => {
  const rows = newRows();
  rows.insert({ id: "a", value: 1 });
  rows.insert({ id: "b", value: 2 });
  rows.insert({ id: "c", value: 3 });
  const seen: Key[][] = [];
  const query = rows.where({}).orderBy("value", "asc").limit(2).after(1, "a");
  const unsubscribe = query.subscribe((batch) => {
    seen.push(keys(batch));
  });

  assert.deepEqual(seen[0], ["b", "c"]);
  rows.insert({ id: "d", value: 4 });
  assert.deepEqual(seen.at(-1), ["b", "c"]);
  rows.delete("b");
  assert.deepEqual(seen.at(-1), ["c", "d"]);
  unsubscribe();
});

test("orderBy clears a prior after cursor", () => {
  const rows = newRows();
  rows.insert({ id: "a", value: 1 });
  rows.insert({ id: "b", value: 2 });
  rows.insert({ id: "c", value: 3 });

  const paged = rows.where({}).orderBy("value", "asc").after(2, "b");
  assert.deepEqual(keys(paged.exec()), ["c"]);
  assert.deepEqual(keys(paged.orderBy("value", "desc").exec()), ["c", "b", "a"]);
});

test("returns fresh result copies for every execution", () => {
  const rows = newRows();
  rows.insert({ id: "a", status: "open" });
  rows.insert({ id: "b", status: "open" });
  const query = rows.where({ status: "open" });

  const first = query.exec();
  const second = query.exec();
  assert.notEqual(first, second);
  assert.notEqual(first[0], second[0]);

  first[0].status = "mutated";
  assert.equal(query.exec()[0].status, "open");

  const emptyA = query.where({ status: "missing" }).exec();
  const emptyB = query.where({ status: "missing" }).exec();
  assert.deepEqual(emptyA, []);
  assert.deepEqual(emptyB, []);
  assert.notEqual(emptyA, emptyB);
});

test("validates conditions at where call time", () => {
  class ConditionsClass {
    status = "open";
  }
  const accessor: Record<string, unknown> = {};
  Object.defineProperty(accessor, "status", {
    enumerable: true,
    get: () => "open",
  });
  const nonEnumerable: Record<string, unknown> = {};
  Object.defineProperty(nonEnumerable, "status", {
    enumerable: false,
    value: "open",
  });
  const inherited = Object.create({ status: "open" }) as Record<string, unknown>;

  const invalidConditions: Array<[string, unknown]> = [
    ["null", null],
    ["undefined", undefined],
    ["array", []],
    ["class instance", new ConditionsClass()],
    ["date", new Date()],
    ["inherited prototype", inherited],
    ["nested object", { status: { value: "open" } }],
    ["nested array", { status: ["open"] }],
    ["undefined value", { status: undefined }],
    ["function value", { status: () => 1 }],
    ["symbol value", { status: Symbol("value") }],
    ["bigint value", { status: 1n }],
    ["NaN value", { status: Number.NaN }],
    ["infinite value", { status: Number.POSITIVE_INFINITY }],
    ["accessor", accessor],
    ["non-enumerable", nonEnumerable],
    ["symbol key", { [Symbol("extra")]: 1 }],
  ];

  const rows = newRows();
  for (const [label, conditions] of invalidConditions) {
    assert.throws(() => rows.where(conditions as Partial<Row>), Error, label);
  }
});

test("read own properties for __proto__ and constructor", () => {
  const rows = newRows();
  rows.insert(JSON.parse('{"id":"withProto","__proto__":"z"}') as Row);
  rows.insert(JSON.parse('{"id":"otherProto","__proto__":"a"}') as Row);
  rows.insert({ id: "noProto" });
  rows.insert({ id: "withConstructor", constructor: "z" });
  rows.insert({ id: "noConstructor" });

  assert.deepEqual(
    keys(rows.where({ ["__proto__"]: "z" }).exec()),
    ["withProto"],
  );
  assert.deepEqual(keys(rows.where({ ["__proto__"]: null }).exec()), []);

  assert.deepEqual(
    keys(rows.where({}).orderBy("__proto__", "asc").exec()),
    ["noConstructor", "noProto", "withConstructor", "otherProto", "withProto"],
  );
  assert.deepEqual(
    keys(rows.where({}).orderBy("constructor", "asc").exec()),
    ["noConstructor", "noProto", "otherProto", "withProto", "withConstructor"],
  );
});

function seededRows() {
  const rows = newRows();
  rows.insert({ id: "a", status: "open", amount: 3 });
  rows.insert({ id: "b", status: "open", amount: 3 });
  rows.insert({ id: "c", status: "paid", amount: 1 });
  rows.insert({ id: "d", status: "open", amount: 2 });
  rows.insert({ id: "e", status: "open", amount: 3 });
  rows.insert({ id: "f", amount: 2 });
  rows.createIndex(["status"]);
  return rows;
}

function queryShapes(rows: ReturnType<typeof newRows>): Query<Row>[] {
  return [
    rows.where({}),
    rows.where({ status: "open" }),
    rows.where({ status: "open", amount: 3 }),
    rows.where({ status: "open" }).where({ status: "paid" }),
    rows.where({ status: "missing" }),
    rows.range("amount", { gte: 2 }),
    rows.range("amount", { gt: 1, lt: 3 }),
    rows.range("amount", { gt: 10 }),
    rows.range("amount", { gte: 2 }).orderBy("amount", "asc"),
    rows.where({ status: "open" }).range("amount", { gte: 2 }),
    rows.where({ status: "open" }).orderBy("amount", "desc"),
    rows.where({}).orderBy("amount", "asc"),
    rows.where({}).limit(2),
    rows.where({ status: "open" }).limit(2),
    rows.where({ status: "open" }).orderBy("amount", "asc").limit(2),
    rows.where({ status: "open" }).limit(0),
    rows.where({}).orderBy("amount", "asc").limit(0),
  ];
}

test("count equals exec length for every query shape", () => {
  const rows = seededRows();
  for (const query of queryShapes(rows)) {
    assert.equal(query.count(), query.exec().length);
  }

  const empty = newRows();
  assert.equal(empty.where({}).count(), 0);
  assert.equal(empty.where({}).orderBy("value", "asc").limit(2).count(), 0);
  assert.equal(empty.where({}).exists(), false);
});

test("exists agrees with count, including an empty limit", () => {
  const rows = seededRows();
  for (const query of queryShapes(rows)) {
    assert.equal(query.exists(), query.count() > 0);
  }
  assert.equal(rows.where({ status: "open" }).limit(0).count(), 0);
  assert.equal(rows.where({ status: "open" }).limit(0).exists(), false);
});

test("exists stops at the first matching record", () => {
  const entries: Array<readonly [Key, Row]> = [
    ["a", { id: "a", status: "paid" }],
    ["b", { id: "b", status: "open" }],
    ["c", { id: "c", status: "open" }],
  ];
  let visited = 0;
  const source = function* (): Iterable<readonly [Key, Row]> {
    for (const entry of entries) {
      visited += 1;
      yield entry;
    }
  };

  const query = new QueryImpl<Row>(source).where({ status: "open" });
  assert.equal(query.exists(), true);
  assert.equal(visited, 2);

  visited = 0;
  assert.equal(query.limit(0).exists(), false);
  assert.equal(visited, 0);

  visited = 0;
  assert.equal(new QueryImpl<Row>(source).where({ status: "missing" }).exists(), false);
  assert.equal(visited, 3);
});

test("creates an incremental top-K plan without scanning rows again", () => {
  class TrackingRows extends Map<Key, Row> {
    scans = 0;
    override values() {
      this.scans += 1;
      return super.values();
    }
  }

  const rows = new TrackingRows();
  rows.set("a", { id: "a", amount: 2 });
  rows.set("b", { id: "b", amount: 1 });
  const index = new RangeIndex("amount");
  const access: RangeIndexAccess = {
    name: "rows",
    rows: () => rows,
    index: () => index,
  };
  const store = new SubscriptionStore();
  const host = {
    supportsIncrementalTopK: true,
    subscribe: store.subscribe.bind(store),
  };
  const query = new QueryImpl<Row>(
    () => rows,
    host,
    [],
    { field: "amount", direction: "asc" },
    1,
    [],
    access,
  );

  let delivered: Row[] | undefined;
  const unsubscribe = query.subscribe((result) => {
    delivered = result;
  });

  assert.deepEqual(delivered, [{ id: "b", amount: 1 }]);
  assert.equal(rows.scans, 0);
  assert.equal(index.entryCount(rows), 2);
  unsubscribe();
});

test("count and exists do not copy matched rows, while exec does", () => {
  // A Proxy observes whether the query reads row properties; a plain object would not reveal copies.
  let ownKeysCalls = 0;
  let getCalls = 0;
  const proxy = new Proxy<Row>(
    { id: "a", status: "open" },
    {
      ownKeys(target) {
        ownKeysCalls += 1;
        return Reflect.ownKeys(target);
      },
      get(target, property, receiver) {
        getCalls += 1;
        return Reflect.get(target, property, receiver);
      },
    },
  );
  const query = new QueryImpl<Row>(function* () {
    yield ["a", proxy] as const;
  });

  assert.equal(query.count(), 1);
  assert.equal(query.exists(), true);
  assert.equal(ownKeysCalls, 0);
  assert.equal(getCalls, 0);

  assert.deepEqual(query.exec(), [{ id: "a", status: "open" }]);
  assert.ok(ownKeysCalls > 0 || getCalls > 0);
});
