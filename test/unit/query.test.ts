import { test } from "node:test";
import assert from "node:assert/strict";
import { createDb, type Key, type Query, type Scalar } from "../../src/index.js";
import { QueryImpl } from "../../src/query.js";
import { RangeIndex, type RangeIndexAccess } from "../../src/range-index.js";
import { SubscriptionStore } from "../../src/subscription.js";
import { copyStats } from "../../src/validate.js";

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

test("count and exists allocate no record copies", () => {
  const rows = seededRows();
  const queries = queryShapes(rows);

  copyStats.records = 0;
  for (const query of queries) {
    query.count();
    query.exists();
  }
  const readCopies = copyStats.records;

  copyStats.records = 0;
  rows.where({}).exec();
  const execCopies = copyStats.records;

  assert.equal(readCopies, 0);
  assert.ok(execCopies > 0);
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
