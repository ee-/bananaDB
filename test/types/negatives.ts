import { createDb, type Key, type Query, type Transaction } from "../../src/index.js";

interface Order {
  readonly id: string;
  readonly status: string;
  readonly amount: number;
  readonly paid: boolean;
  readonly note: string | null;
}

interface Event {
  readonly id: number;
  readonly name: string;
}

const db = createDb();
const orders = db.createCollection<Order>("orders");

// @ts-expect-error amount must be a number
orders.insert({ id: "a", status: "open", amount: "10", paid: false, note: null });

// @ts-expect-error status must be a string
orders.insert({ id: "a", status: 1, amount: 10, paid: false, note: null });

// @ts-expect-error a record must include every field
orders.insert({ id: "a", status: "open", paid: false, note: null });

// @ts-expect-error fields accept scalars only; nested records are rejected
orders.insert({ id: "a", status: "open", amount: 10, paid: false, note: { text: "x" } });

// @ts-expect-error unknown fields are rejected for an explicit record type
orders.insert({ id: "a", status: "open", amount: 10, paid: false, note: null, meta: { source: "web" } });

// @ts-expect-error get expects the order's string key
orders.get(1);

const draft: Order = { id: "a", status: "open", amount: 10, paid: false, note: null };
// @ts-expect-error the record key is readonly
draft.id = "b";

// @ts-expect-error a patch must not include the id
orders.update("a", { id: "b" });

// @ts-expect-error amount must be a number
orders.update("a", { amount: "10" });

// @ts-expect-error status must be a string
orders.update("a", { status: 1 });

// @ts-expect-error unknown patch fields are rejected
orders.update("a", { meta: 1 });

// @ts-expect-error fields accept scalars only; nested patch values are rejected
orders.update("a", { note: { text: "x" } });

// @ts-expect-error optional patch fields reject an explicit undefined
orders.update("a", { note: undefined });

// @ts-expect-error optional patch fields reject an explicit undefined
orders.update("a", { amount: undefined });

// @ts-expect-error update expects the order's string key
orders.update(1, { status: "paid" });

// @ts-expect-error delete expects the order's string key
orders.delete(1);

const query: Query<Order> = orders
  .where({ status: "open" })
  .orderBy("amount", "desc")
  .limit(10);
const queried: Order[] = query.exec();
const queryCount: number = query.count();
const queryExists: boolean = query.exists();
void queryCount;
void queryExists;

// @ts-expect-error count takes no arguments
query.count(1);
const unsubscribe: () => void = query.subscribe(
  (rows: Order[]) => {
    void rows;
  },
  (error: unknown) => {
    void error;
  },
);
unsubscribe();

// @ts-expect-error listener rows must be Order[]
query.subscribe((rows: string[]) => {
  void rows;
});

// @ts-expect-error onError must be a function
query.subscribe(() => undefined, "nope");

// @ts-expect-error unknown condition fields are rejected
orders.where({ missing: 1 });

// @ts-expect-error amount must be a number
orders.where({ amount: "10" });

// @ts-expect-error conditions reject nested values
orders.where({ note: { text: "x" } });

// @ts-expect-error conditions reject an explicit undefined
orders.where({ status: undefined });

// @ts-expect-error paid must be a boolean
orders.where({ paid: "yes" });

// @ts-expect-error orderBy field must exist on the record
orders.orderBy("missing", "asc");

// @ts-expect-error direction must be asc or desc
orders.orderBy("status", "up");

// @ts-expect-error limit requires a number
orders.limit("10");

const paged: Query<Order> = orders
  .where({ status: "open" })
  .orderBy("amount", "asc")
  .after(10, "a")
  .limit(5);
void paged;
orders.where({}).orderBy("amount", "asc").after(null, 1);
orders.where({}).orderBy("amount", "asc").after(true, "a");
orders.where({}).orderBy("amount", "asc").after(undefined, 1);

// @ts-expect-error cursor value must be a scalar
orders.where({}).orderBy("amount", "asc").after({ amount: 1 }, "a");

// @ts-expect-error cursor key must be a string or number
orders.where({}).orderBy("amount", "asc").after(1, { id: 1 });

// @ts-expect-error the cursor needs both a value and a key
orders.where({}).orderBy("amount", "asc").after(1);

const ranged: Query<Order> = orders
  .where({ status: "open" })
  .range("amount", { gte: 1, lt: 10 })
  .range("note", { gt: null })
  .orderBy("amount", "desc")
  .limit(5);
void ranged;
orders.range("status", { gte: "a", lte: "z" });

// @ts-expect-error amount bounds must be numbers
orders.range("amount", { gte: "1" });

// @ts-expect-error range fields must exist on the record
orders.range("missing", { gte: 1 });

// @ts-expect-error unknown bound keys are rejected
orders.range("amount", { eq: 1 });

// @ts-expect-error explicit undefined is rejected by exact optional bounds
orders.range("amount", { gte: undefined });

// @ts-expect-error at least one bound is required
orders.range("amount", {});

// @ts-expect-error gt and gte cannot be combined
orders.range("amount", { gt: 1, gte: 2 });

// @ts-expect-error lt and lte cannot be combined
orders.range("amount", { lt: 1, lte: 2 });

// @ts-expect-error direction must be asc or desc after a range
orders.range("amount", { gte: 1 }).orderBy("amount", "up");

// @ts-expect-error string-keyed ids reject numeric id bounds
orders.range("id", { gte: 1 });

const events = db.createCollection<Event>("events");
events.get(1);
events.update(1, { name: "renamed" });
events.delete(1);

// @ts-expect-error numeric-id collections require a number key
events.get("1");

// @ts-expect-error an id must be a string or number
db.createCollection<{ readonly id: boolean }>("bad");

const widenedKey: Key = Math.random() > 0.5 ? "a" : 1;
// @ts-expect-error a widened Key does not fit a string-keyed collection
orders.get(widenedKey);

interface OptionalScalarRow {
  readonly id: string;
  count?: number;
  note?: string | null;
}

const version: number = db.version;
const inspection = db.inspect();
const inspectedCollectionCount: number = inspection.collections.length;
const inspectedMode: "incremental" | "full" = inspection.subscriptions[0]!.mode;
const inspectedReason: string | null = inspection.subscriptions[0]!.reason;
const inspectedLimit: number | null = inspection.subscriptions[0]!.limit;
void version;
void inspectedCollectionCount;
void inspectedMode;
void inspectedReason;
void inspectedLimit;

// @ts-expect-error inspection collections are read-only
inspection.collections.push({ name: "extra", rows: 0 });

// @ts-expect-error subscription mode is a closed union
const partialMode: "partial" = inspection.subscriptions[0]!.mode;
void partialMode;

const runBatch = (tx: Transaction): number =>
  tx.collection<Order>("orders").where({ status: "open" }).count();
const batched: number = db.batch(runBatch);
db.batch((tx) => {
  const txOrders = tx.collection<Order>("orders");
  txOrders.insert({ id: "a", status: "open", amount: 1, paid: false, note: null });
  // @ts-expect-error amount must be a number inside a transaction
  txOrders.insert({ id: "b", status: "open", amount: "1", paid: false, note: null });
  // @ts-expect-error a transaction patch must not include the id
  txOrders.update("a", { id: "b" });
  // @ts-expect-error a transaction get expects the order's string key
  txOrders.get(1);
  return true;
});
void version;
void batched;

const optionalScalars = db.createCollection<OptionalScalarRow>("optional-scalars");
optionalScalars.insert({ id: "minimal" });
optionalScalars.insert({ id: "full", count: 1, note: null });
optionalScalars.where({ note: null });
optionalScalars.range("count", { gte: 1 });
optionalScalars.range("note", { lt: "z" });

const optionalBounds = { gte: undefined };
// @ts-expect-error optional-field bound variables cannot smuggle undefined
optionalScalars.range("count", optionalBounds);

const emptyOptionalBounds: { gte?: number } = {};
// @ts-expect-error bound variables still need at least one bound
optionalScalars.range("count", emptyOptionalBounds);

// @ts-expect-error missing optional fields are valid, explicit undefined is invalid
optionalScalars.insert({ id: "undefined", count: undefined });

// @ts-expect-error declared fields must be scalars
db.createCollection<{ id: string; nested: { text: string } }>("nested");

// @ts-expect-error optional declared fields must also be scalars
db.createCollection<{ id: string; tags?: string[] }>("tags");

// @ts-expect-error required fields cannot include undefined
db.createCollection<{ id: string; count: number | undefined }>("undefined");

orders.createIndex(["status", "amount"]);

// @ts-expect-error index fields must name a declared record field
orders.createIndex(["meta"]);

// @ts-expect-error index fields must be strings
orders.createIndex([1]);

db.batch((tx) => {
  // Structurally available, rejected at runtime like createCollection.
  tx.collection<Order>("orders").createIndex(["status"]);
});

const stopCommits: () => void = db.onCommit((event) => {
  const version: number = event.version;
  const inserted: readonly Key[] | undefined =
    event.collections.get("orders")?.inserted;
  void version;
  void inserted;
});
void stopCommits;
