import { test } from "node:test";
import assert from "node:assert/strict";
import { createDb, type Key, type Scalar } from "../../src/index.js";

type Row = { readonly id: Key; [field: string]: Scalar };

test("rejects invalid collection names and duplicate collections", () => {
  const db = createDb();
  db.createCollection("orders");

  assert.throws(() => db.createCollection(""), /non-empty/);
  assert.throws(() => db.createCollection(42 as unknown as string), /non-empty/);
  assert.throws(() => db.createCollection("orders"), /already exists/);

  const other = createDb();
  assert.doesNotThrow(() => other.createCollection("orders"));
});

test("isolates databases and collections", () => {
  const dbA = createDb();
  const dbB = createDb();
  const orders = dbA.createCollection<Row>("orders");
  const returns = dbA.createCollection<Row>("returns");
  const foreign = dbB.createCollection<Row>("orders");

  orders.insert({ id: "shared", status: "a" });
  returns.insert({ id: "shared", status: "b" });

  assert.equal(orders.get("shared")?.status, "a");
  assert.equal(returns.get("shared")?.status, "b");
  assert.equal(foreign.get("shared"), undefined);
});

test("inserts and reads by string or numeric key", () => {
  const rows = createDb().createCollection<Row>("rows");
  rows.insert({ id: "1", kind: "string" });
  rows.insert({ id: 1, kind: "number" });
  rows.insert({ id: 0, kind: "zero" });
  rows.insert({ id: Number.MAX_SAFE_INTEGER, kind: "max" });

  assert.equal(rows.get("1")?.kind, "string");
  assert.equal(rows.get(1)?.kind, "number");
  assert.equal(rows.get(0)?.kind, "zero");
  assert.equal(rows.get(Number.MAX_SAFE_INTEGER)?.kind, "max");
  assert.equal(rows.get("missing"), undefined);
});

test("rejects duplicate keys without replacing the stored record", () => {
  const db = createDb();
  const rows = db.createCollection<Row>("rows");
  rows.insert({ id: "dup", status: "first" });
  rows.insert({ id: 1, status: "number" });
  const version = db.version;

  assert.throws(
    () => rows.insert({ id: "dup", status: "second" }),
    /already has a record/,
  );
  assert.throws(
    () => rows.insert({ id: 1, status: "second" }),
    /already has a record/,
  );

  assert.equal(db.version, version);
  assert.deepEqual(rows.get("dup"), { id: "dup", status: "first" });
  assert.deepEqual(rows.get(1), { id: 1, status: "number" });
  assert.deepEqual(
    rows.where({}).exec().map((row) => row.id).sort(),
    [1, "dup"].sort(),
  );
});

test("rejects invalid read keys", () => {
  const rows = createDb().createCollection<Row>("rows");
  const invalidKeys: unknown[] = [
    "",
    -1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
    true,
    false,
    null,
    undefined,
    {},
    [],
    Symbol("key"),
    1n,
  ];

  for (const key of invalidKeys) {
    assert.throws(() => rows.get(key as Key), /Key must be/, String(key));
  }
});

test("rejects invalid records", () => {
  class RowClass {
    readonly id = "class";
    readonly status = "open";
  }
  const accessor = { status: "open" };
  Object.defineProperty(accessor, "id", { enumerable: true, get: () => "accessor" });
  const nonEnumerable = { id: "hidden" };
  Object.defineProperty(nonEnumerable, "secret", { value: 1, enumerable: false });
  const inherited = Object.create({ status: "inherited" }) as Record<string, unknown>;
  inherited.id = "inherited";

  const invalidRecords: Array<[string, unknown]> = [
    ["null", null],
    ["undefined", undefined],
    ["array", ["array"]],
    ["class instance", new RowClass()],
    ["date", new Date()],
    ["inherited prototype", inherited],
    ["nested object", { id: "nested", meta: { source: "web" } }],
    ["nested array", { id: "tags", tags: ["a"] }],
    ["undefined value", { id: "undefined", value: undefined }],
    ["function value", { id: "function", value: () => 1 }],
    ["symbol value", { id: "symbol", value: Symbol("value") }],
    ["bigint value", { id: "bigint", value: 1n }],
    ["NaN value", { id: "nan", value: Number.NaN }],
    ["infinite value", { id: "infinite", value: Number.POSITIVE_INFINITY }],
    ["accessor", accessor],
    ["non-enumerable", nonEnumerable],
    ["symbol key", { id: "symbol-key", [Symbol("extra")]: 1 }],
    ["missing id", { status: "open" }],
    ["empty string id", { id: "" }],
    ["fractional id", { id: 1.5 }],
    ["unsafe integer id", { id: Number.MAX_SAFE_INTEGER + 1 }],
    ["NaN id", { id: Number.NaN }],
    ["boolean id", { id: true }],
    ["null id", { id: null }],
    ["object id", { id: {} }],
  ];

  const db = createDb();
  const rows = db.createCollection<Row>("rows");
  rows.insert({ id: "kept", status: "intact" });

  for (const [label, record] of invalidRecords) {
    assert.throws(() => rows.insert(record as Row), Error, label);
  }

  assert.deepEqual(rows.get("kept"), { id: "kept", status: "intact" });
  assert.equal(rows.get("nested"), undefined);
  assert.equal(rows.get("accessor"), undefined);

  assert.throws(
    () => rows.insert({ id: "kept", nested: { value: 1 } } as unknown as Row),
    /plain object|must be a string|must be an/,
  );
  assert.deepEqual(rows.get("kept"), { id: "kept", status: "intact" });
});

test("accepts null-prototype records and scalar values", () => {
  const rows = createDb().createCollection<Row>("rows");
  const bare = Object.create(null) as Record<string, Scalar>;
  bare.id = "bare";
  bare.text = "text";
  bare.count = 1;
  bare.flag = true;
  bare.empty = null;

  rows.insert(bare as Row);

  assert.deepEqual(rows.get("bare"), {
    id: "bare",
    text: "text",
    count: 1,
    flag: true,
    empty: null,
  });
});

test("copies insert input and get output", () => {
  const rows = createDb().createCollection<Row>("rows");
  const input = { id: "copy", status: "open", rank: 1 };
  rows.insert(input);

  input.status = "closed";
  const mutated: Record<string, unknown> = input;
  mutated.extra = "leaked";
  assert.deepEqual(rows.get("copy"), { id: "copy", status: "open", rank: 1 });

  const first = rows.get("copy")!;
  assert.deepEqual(Object.keys(first), ["id", "status", "rank"]);
  first.status = "changed";
  first.extra = "leaked";
  const second = rows.get("copy")!;
  assert.deepEqual(Object.keys(second), ["id", "status", "rank"]);
  assert.deepEqual(second, { id: "copy", status: "open", rank: 1 });
  assert.notEqual(first, second);
});

test("delivers independent record copies to subscribers", () => {
  const rows = createDb().createCollection<Row>("rows");
  rows.insert({ id: "a", status: "open", rank: 1 });
  const seen: Row[][] = [];

  const unsubscribe = rows.where({}).subscribe((result) => {
    seen.push(result);
    result[0]!.status = "mutated";
  });

  assert.deepEqual(Object.keys(seen[0]![0]!), ["id", "status", "rank"]);
  assert.deepEqual(rows.get("a"), { id: "a", status: "open", rank: 1 });

  rows.insert({ id: "b", status: "open", rank: 2 });
  assert.equal(seen.length, 2);
  assert.notEqual(seen[0]![0], seen[1]![0]);
  assert.deepEqual(
    rows.where({}).exec().map((row) => row.status),
    ["open", "open"],
  );

  unsubscribe();
});

test("insert is visible only after a successful write", () => {
  const rows = createDb().createCollection<Row>("rows");
  assert.equal(rows.get("later"), undefined);

  rows.insert({ id: "later", status: "stored" });
  assert.deepEqual(rows.get("later"), { id: "later", status: "stored" });
});

test("keeps an own __proto__ field as ordinary data", () => {
  const rows = createDb().createCollection<Row>("rows");
  rows.insert(JSON.parse('{"id":"proto","__proto__":"data","status":"open"}') as Row);
  rows.insert({ id: "noProto" });

  const stored = rows.get("proto")!;
  assert.equal(Object.getPrototypeOf(stored), Object.prototype);
  assert.equal(Object.getOwnPropertyDescriptor(stored, "__proto__")?.value, "data");
  assert.deepEqual(stored, {
    id: "proto",
    ["__proto__"]: "data",
    status: "open",
  });
  assert.deepEqual(
    rows.where({ ["__proto__"]: "data" }).exec().map((row) => row.id),
    ["proto"],
  );

  assert.equal(rows.update("proto", JSON.parse('{"__proto__":"next"}') as Row), true);
  assert.deepEqual(rows.get("proto"), {
    id: "proto",
    ["__proto__"]: "next",
    status: "open",
  });
  assert.deepEqual(
    rows.where({ ["__proto__"]: "data" }).exec(),
    [],
  );

  assert.equal(({} as Record<string, unknown>).data, undefined);
  assert.equal(Object.getPrototypeOf({}), Object.prototype);
});

test("update and where use each validated descriptor value once", () => {
  const collection = createDb().createCollection<Row>("snapshots");

  function descriptorOnly<T extends object>(input: T): T {
    const reads = new Set<PropertyKey>();
    return new Proxy(input, {
      get() {
        assert.fail("input value must come from its property descriptor");
      },
      getOwnPropertyDescriptor(target, field) {
        assert.equal(reads.has(field), false, String(field));
        reads.add(field);
        return Reflect.getOwnPropertyDescriptor(target, field);
      },
    });
  }

  collection.insert({ id: "a", amount: 1 });
  assert.equal(collection.update("a", descriptorOnly({ amount: 2 })), true);
  const result = collection.where(descriptorOnly({ amount: 2 })).exec();
  assert.deepEqual(result, [{ id: "a", amount: 2 }]);
  result[0]!.amount = 3;
  assert.equal(collection.get("a")?.amount, 2);
});

test("insert rejects accessors before reading any property value", () => {
  const rows = createDb().createCollection<Row>("rows");
  rows.insert({ id: "kept", status: "open" });

  let invocations = 0;
  const record: Record<string, unknown> = { id: "accessor" };
  Object.defineProperty(record, "status", {
    enumerable: true,
    get() {
      invocations += 1;
      return "open";
    },
  });

  assert.throws(
    () => rows.insert(record as Row),
    /Record property "status" must not be an accessor/,
  );
  assert.equal(invocations, 0);
  assert.equal(rows.get("accessor"), undefined);
  assert.deepEqual(rows.get("kept"), { id: "kept", status: "open" });
});

test("insert rejects records whose values change after validation", () => {
  const rows = createDb().createCollection<Row>("rows");

  const target = { id: "shifty", status: "open" };
  const shifty = new Proxy(target, {
    get(inner, field, receiver) {
      if (field === "status") return { leaked: true };
      return Reflect.get(inner, field, receiver);
    },
  });
  assert.throws(
    () => rows.insert(shifty as Row),
    /Record property "status" must be a string, finite number, boolean, or null/,
  );
  assert.equal(rows.get("shifty"), undefined);

  // The descriptor exposes a valid id, but the copy's [[Get]] does not.
  const hidden = new Proxy(target, {
    get(inner, field, receiver) {
      if (field === "id") return undefined;
      return Reflect.get(inner, field, receiver);
    },
  });
  assert.throws(
    () => rows.insert(hidden as Row),
    /Record property "id" must be a string, finite number, boolean, or null/,
  );
  assert.deepEqual(rows.where({}).exec(), []);
});

test("ignores enumerable members added to Object.prototype", (t) => {
  const prototype = Object.prototype as unknown as Record<string, unknown>;
  const objectKey = "__tinyDbPollutedObject";
  const scalarKey = "__tinyDbPollutedScalar";
  Object.defineProperty(prototype, objectKey, {
    value: { leaked: true },
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(prototype, scalarKey, {
    value: "global",
    enumerable: true,
    configurable: true,
  });
  t.after(() => {
    Reflect.deleteProperty(prototype, objectKey);
    Reflect.deleteProperty(prototype, scalarKey);
  });

  const rows = createDb().createCollection<Row>("rows");
  const record = { id: "clean", projectId: 1, code: 2, status: "open", amount: 3 };
  rows.insert(record);
  assert.deepEqual(rows.get("clean"), record);

  const stored = rows.get("clean")!;
  assert.equal(Object.hasOwn(stored, objectKey), false);
  assert.equal(Object.hasOwn(stored, scalarKey), false);
});

test("keeps Object.prototype member names as ordinary data keys", () => {
  const rows = createDb().createCollection<Row>("rows");
  rows.insert({
    id: "named",
    constructor: "ctor",
    toString: "text",
    hasOwnProperty: "own",
  });
  rows.insert({ id: "plain" });

  assert.deepEqual(rows.get("named"), {
    id: "named",
    constructor: "ctor",
    toString: "text",
    hasOwnProperty: "own",
  });
  assert.deepEqual(rows.get("plain"), { id: "plain" });

  assert.deepEqual(
    rows.where({ constructor: "ctor" }).exec().map((row) => row.id),
    ["named"],
  );

  assert.equal(rows.update("plain", { toString: "added" }), true);
  assert.deepEqual(rows.get("plain"), { id: "plain", toString: "added" });

  // A field absent from a row must never match the inherited Object.prototype member.
  const plain = rows.get("plain")!;
  assert.equal(Object.hasOwn(plain, "constructor"), false);
  assert.equal(Object.hasOwn(plain, "hasOwnProperty"), false);
  for (const field of ["constructor", "toString", "hasOwnProperty"] as const) {
    assert.deepEqual(rows.where({ [field]: "inherited" }).exec(), [], field);
  }
  assert.deepEqual(
    rows.where({ toString: "added" }).exec().map((row) => row.id),
    ["plain"],
  );
});

test("rejects symbol keys, non-enumerable properties, and non-scalar values", () => {
  const rows = createDb().createCollection<Row>("rows");

  assert.throws(
    () => rows.insert({ id: "symbol", [Symbol("extra")]: 1 } as unknown as Row),
    /Record must not contain symbol keys/,
  );

  const hidden = { id: "hidden" };
  Object.defineProperty(hidden, "secret", { value: 1, enumerable: false });
  assert.throws(
    () => rows.insert(hidden as Row),
    /Record property "secret" must be enumerable/,
  );

  assert.throws(
    () => rows.insert({ id: "nested", meta: { value: 1 } } as unknown as Row),
    /Record property "meta" must be a string, finite number, boolean, or null/,
  );

  assert.throws(
    () => rows.update("missing", { meta: ["a"] } as unknown as Row),
    /Patch property "meta" must be a string, finite number, boolean, or null/,
  );

  assert.throws(
    () => rows.where({ status: Symbol("s") } as unknown as Partial<Row>),
    /Conditions property "status" must be a string, finite number, boolean, or null/,
  );
});
