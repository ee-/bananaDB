import { test } from "node:test";
import assert from "node:assert/strict";
import { createDb, type Key, type Scalar } from "../../src/index.js";

// Invalid inputs are cast because the public types forbid them; the runtime
// contract is what is under test.
type Any = any;

type Row = { readonly id: Key; [field: string]: Scalar };

function seeded() {
  const db = createDb();
  const rows = db.createCollection<Row>("rows");
  rows.insert({ id: 1, name: "one", score: 10, active: true });
  rows.insert({ id: "1", name: "string one", score: 20, active: false });
  rows.insert({ id: 2, name: "two", score: null, active: true });
  rows.insert({ id: 3, name: "three", score: 5 });
  rows.delete(2);
  rows.insert({ id: 2, name: "two again", score: 15, active: true });
  const other = db.createCollection<Row>("other");
  other.insert({ id: "a", flag: false });
  return { db, rows, other };
}

test("snapshot exports plain data detached from database state", () => {
  const { db, rows } = seeded();
  const snapshot = db.snapshot();

  assert.equal(snapshot.format, "bananadb-snapshot");
  assert.equal(snapshot.formatVersion, 1);
  assert.deepEqual(
    snapshot.collections.map((collection) => collection.name),
    ["rows", "other"],
  );
  assert.deepEqual(
    snapshot.collections[0]!.records.map((record) => record.id),
    [1, "1", 3, 2],
  );

  (snapshot.collections[0]!.records[0] as Any).name = "mutated";
  assert.equal(rows.get(1)?.name, "one");
});

test("a JSON roundtrip preserves records, key types, order, and queries", () => {
  const source = seeded();
  const encoded = JSON.stringify(source.db.snapshot());
  const target = createDb();
  target.importSnapshot(JSON.parse(encoded));

  assert.deepEqual(target.snapshot(), source.db.snapshot());

  const restored = target.collection<Row>("rows");
  assert.equal(restored.get(1)?.name, "one");
  assert.equal(restored.get("1")?.name, "string one");
  assert.equal(restored.get(2)?.name, "two again");
  assert.deepEqual(
    restored.where({ active: true }).orderBy("score", "asc").exec(),
    source.rows.where({ active: true }).orderBy("score", "asc").exec(),
  );
  assert.deepEqual(
    restored.range("score", { gte: 10 }).orderBy("score", "desc").limit(2).exec(),
    source.rows.range("score", { gte: 10 }).orderBy("score", "desc").limit(2).exec(),
  );
  assert.deepEqual(
    restored.where({}).exec().map((record) => record.id),
    [1, "1", 3, 2],
  );
});

test("a structuredClone snapshot imports unchanged", () => {
  const source = seeded();
  const target = createDb();
  target.importSnapshot(structuredClone(source.db.snapshot()));

  assert.deepEqual(target.snapshot(), source.db.snapshot());
  assert.equal(target.collection<Row>("rows").get("1")?.name, "string one");
});

test("rejects unknown snapshot fields instead of guessing", () => {
  const top = seeded().db.snapshot() as Any;
  top.metadata = {};
  assert.throws(
    () => createDb().importSnapshot(top),
    /unknown snapshot field "metadata"/,
  );

  const nested = seeded().db.snapshot() as Any;
  nested.collections[0].extra = 1;
  assert.throws(
    () => createDb().importSnapshot(nested),
    /unknown collection field "extra"/,
  );

  const symbolic = seeded().db.snapshot() as Any;
  symbolic[Symbol("extra")] = 1;
  assert.throws(
    () => createDb().importSnapshot(symbolic),
    /unknown snapshot field \(symbol\)/,
  );
});

test("a newer version with an extra field reports the version first", () => {
  const snapshot = seeded().db.snapshot() as Any;
  snapshot.formatVersion = 2;
  snapshot.shipped = true;
  const target = createDb();

  assert.throws(
    () => target.importSnapshot(snapshot),
    /format version 2 is newer than supported version 1/,
  );
  assert.deepEqual(target.snapshot().collections, []);
});

test("rejects a newer snapshot format and leaves the database empty", () => {
  const snapshot = seeded().db.snapshot();
  (snapshot as Any).formatVersion = 2;
  const target = createDb();

  assert.throws(
    () => target.importSnapshot(snapshot),
    /format version 2 is newer than supported version 1/,
  );
  assert.equal(target.version, 0);
  assert.deepEqual(target.snapshot().collections, []);

  const later = target.createCollection<Row>("later");
  later.insert({ id: 1 });
  assert.equal(later.get(1)?.id, 1);
});

test("an invalid record aborts the whole import", () => {
  const target = createDb();
  const snapshot = {
    format: "bananadb-snapshot",
    formatVersion: 1,
    collections: [
      { name: "rows", records: [{ id: "a", value: 1 }] },
      { name: "other", records: [{ id: "b", value: { nested: true } }] },
    ],
  };

  assert.throws(
    () => target.importSnapshot(snapshot as Any),
    /string, finite number, boolean, or null/,
  );
  assert.deepEqual(target.snapshot().collections, []);

  const duplicate = {
    format: "bananadb-snapshot",
    formatVersion: 1,
    collections: [{ name: "rows", records: [{ id: 1 }, { id: 1 }] }],
  };
  assert.throws(() => target.importSnapshot(duplicate as Any), /already has a record/);
  assert.deepEqual(target.snapshot().collections, []);
});

test("import requires a fresh database", () => {
  const target = createDb();
  target.createCollection("existing");
  const snapshot = seeded().db.snapshot();

  assert.throws(
    () => target.importSnapshot(snapshot),
    /requires an empty database/,
  );
  assert.deepEqual(
    target.snapshot().collections.map((collection) => collection.name),
    ["existing"],
  );

  const batchTarget = createDb();
  assert.throws(() =>
    batchTarget.batch(() => {
      batchTarget.importSnapshot(snapshot);
    }),
  );
  assert.deepEqual(batchTarget.snapshot().collections, []);
});
