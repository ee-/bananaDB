# In-Memory API Reference

This document specifies the synchronous in-memory API exported from `@ee-/bananadb`.

## Database lifecycle

| Method / Property | Description |
| --- | --- |
| `createDb(): Database` | Creates an independent database. Collection names are unique within one database; separate databases are isolated. |
| `db.version` | Monotonic count of data-changing commits. No-op writes and aborted batches do not increment it. |
| `db.createCollection<T>(name)` | Creates a named collection. `name` must be a non-empty string. A duplicate name in the same database throws. |
| `db.collection<T>(name)` | Returns a handle to an existing collection. An unknown name throws. |

## Snapshots

`db.snapshot()` returns the versioned plain-data state of every collection as a boundary copy; mutating the result never changes the database. It contains only strings, finite numbers, booleans, `null`, arrays, and plain objects, so it survives `JSON.stringify`/`JSON.parse`, `structuredClone`, and `postMessage`.

```ts
{
  format: "bananadb-snapshot",
  formatVersion: 1,
  collections: [
    { name: "orders", records: [{ id: "a", amount: 1 }, { id: 2, amount: 7 }] }
  ]
}
```

`db.importSnapshot(snapshot)` restores snapshot data into a database with no collections. It validates the whole input before installing anything: the format name and version, collection names, plain-data shape, and every record with the same rules as `insert`, including key type and duplicate-key checks. A failure throws and leaves the database empty.

- Collection and record order are preserved. String and numeric keys stay distinct.
- `formatVersion` greater than the supported version throws `Snapshot format version N is newer than supported version 1`. Unknown format names and malformed snapshots also throw.
- Import is initialization, not a commit: `db.version` stays `0`, and no commit event or subscription delivery runs.
- `importSnapshot` is not allowed inside `db.batch`.
- Index declarations are derived data and are not serialized. Call `collection.createIndex(fields)` again after import when needed; a duplicate declaration is a no-op.

## Inspection

`db.inspect()` returns a plain-data description of committed state: row counts per collection, range and equality index state, and every active subscription's delivery mode. It is a read-only snapshot: it never builds a lazy range index, changes rows, or interrupts subscription delivery. The result contains only strings, numbers, booleans, `null`, arrays, and plain objects.

```ts
{
  collections: [{ name: "orders", rows: 2 }],
  rangeIndexes: [{ collection: "orders", field: "amount", built: true, entries: 2 }],
  equalityIndexes: [{ collection: "orders", fields: ["status"] }],
  subscriptions: [{
    collection: "orders",
    mode: "incremental",
    reason: null,
    orderBy: { field: "amount", direction: "asc" },
    limit: 2
  }]
}
```

- `collections` lists every collection with its current row count.
- `rangeIndexes` lists each materialized ordered-field index. `built` is `false` until first use, and `entries` only counts rows carrying the field in a built index, so inspecting cannot force a build.
- `equalityIndexes` lists the field tuples passed to `createIndex`.
- `subscriptions` lists only active subscriptions; unsubscribing removes the entry. `collection` is `null` when the query is not bound to a collection, `orderBy` is `null` when the query has no ordering, and `limit` is `null` when none is set.
- `mode` is `"incremental"` only while the subscription is maintaining its result from the shared index. A top-K subscription that permanently falls back to full re-execution reports `"full"` and the reason.

| `reason` | Meaning |
| --- | --- |
| `"no orderBy"` | The query has no ordered top-K shape. |
| `"no limit"` | The query has no `limit`, or its limit is `0`. |
| `"no index access"` | The query is not bound to a collection. |
| `"cursor query"` | The query uses an `after` cursor. |
| `"range index disabled"` | The ordered-field index is switched off. |
| `"missing sort field"` | A row lacked the `orderBy` field at subscribe time, or a later write introduced one, so the subscription permanently falls back. |
| `"incremental top-K not supported"` | The database host does not offer incremental delivery. |
| `"subscription setup failed"` | Building the incremental state threw; delivery continues by full re-execution. |

## Records, keys, and boundary copies

- Records are plain objects with own enumerable string keys and scalar values: `string`, finite `number`, `boolean`, or `null`.
- The required `id` field must be a non-empty `string` or a safe integer `number`.
- String and numeric keys are distinct: `"1"` and `1` address different records, including for `update` and `delete`.
- Insert input, update patches, and read results are boundary copies. Mutating them does not change stored state.
- Runtime validation rejects arrays, class instances, nested values, `undefined`, accessors, non-enumerable properties, symbol keys, and invalid ids.

## Point writes and reads

| Method | Behavior |
| --- | --- |
| `collection.insert(record)` | Validates and copies a record. Duplicate keys throw. |
| `collection.get(id)` | Returns a fresh copy of the record, or `undefined` when the key is missing. Invalid keys throw. |
| `collection.update(id, patch)` | Validates the key and the whole patch before any lookup, then merges scalar fields into a fresh internal copy. Returns `true` when the key exists and `false` otherwise. Patches may not contain `id`, even unchanged; invalid patches throw without changing state. |
| `collection.delete(id)` | Validates the key, then returns `true` when the record existed and `false` otherwise. |

`collection.insert`, `update`, and `delete` are each one-write commits.

## Atomic batches (`db.batch`)

`db.batch(fn)` runs `fn` with a `Transaction` and publishes every write made through it as one commit:

- A normal return commits all staged writes; a throw aborts and keeps the previous records, order, and `db.version`.
- Nested `db.batch`, `createCollection` inside a batch, direct collection writes inside a batch, and thenable callback results throw.
- Nested `db.batch`, `createCollection` inside a batch, direct collection writes, and failed transaction operations poison the outer batch and abort it even if the caller catches the error.
- Transaction, transaction-collection, and batch-created query handles are invalid after the batch finishes.
- Transaction reads and queries see staged writes; reads outside the batch only see the last commit.
- Async callbacks are rejected as thenables, and the returned promise is neutralised so the rejection cannot surface as an unhandled rejection.
- A batch stages point writes by changed key. Querying a modified collection inside the batch, reinserting a deleted key, or queuing a commit during subscription delivery can require a collection-sized copy.

## Queries

The `Query<T>` interface is exported for annotating reusable queries and `Range<T>` for reusable bounds.

### Filtering (`where`, `range`)

- `collection.where(conditions)` starts an immutable query. Conditions are flat scalar equality tests, combined with AND, including repeated `where` calls.
- `collection.range(field, bounds)` and `query.range(field, bounds)` add a typed range condition.
  - `bounds` is a flat plain object with enumerable data properties and at least one of `gt`, `gte`, `lt`, or `lte`; each bound is one scalar.
  - `gt` with `gte`, `lt` with `lte`, empty bounds, unknown keys, accessors, and non-scalar values throw at the call boundary.
  - Contradictory bounds such as `{ gt: 10, lt: 2 }` are valid and match nothing.
  - Bounds are snapshotted when `range` is called.
  - A record whose field is missing never matches a range. `null` is a value, so it does match.
  - Values rank in order: `missing < null < false < true < numbers < strings`. Bounds compare in that same order, so `{ gte: null }` includes `null` and every present value, while `{ gt: null, lte: false }` matches only `false`.
  - Open (`gt`, `lt`) and closed (`gte`, `lte`) bounds are strict and inclusive respectively. Repeated `range` or `where` calls are ANDed.

### Ordering, limiting, and execution (`orderBy`, `limit`, `exec`)

- `query.orderBy(field, direction)` orders one field.
  - Ascending ranks `missing`, `null`, booleans (`false` first), numbers, then strings by UTF-16 code unit.
  - Descending reverses only that primary order; ties always use the key ascending, with numeric keys before string keys.
  - Without `orderBy`, a range query keeps insertion order.
  - An ordered range is served by a lazy per-collection field index when `orderBy` names the same field; any other shape falls back to a full scan. Both paths return the same ordered result.
- `query.limit(n)` keeps at most a non-negative safe integer count after filtering and ordering.
- `query.exec()` reads current collection state and returns fresh record copies. Queries can be reused and derived.

### Keyset pagination (`after`)

- `query.after(value, key)` continues an ordered query with the rows that sort after the row at `(value, key)`. It requires a preceding `orderBy` and throws otherwise; `value` must be a scalar or `undefined`, and `key` the record's key.
- Pass `undefined` as `value` when the cursor row lacks the `orderBy` field. A missing field ranks first ascending and last descending, and the missing group itself stays key ascending, so such pages continue with later missing keys and then the present rows (ascending), or only later missing keys (descending).
- Ascending continues with a greater sort value, or an equal value with a greater key. Descending continues with a smaller sort value, or an equal value with a greater key, so ties stay key ascending like `exec()`.
- `after` composes with `where`, `range`, and `limit`; the limit applies after the cursor. `count()` and `exists()` honour it.
- Paging a static dataset with `limit` and the last row's value and key returns every matching row exactly once in `exec()` order. The cursor row need not still exist.
- With a range on the ordered field, the collection index is binary-searched to the cursor; other shapes scan, filter, and sort.

```js
const page = orders.where({}).orderBy("amount", "asc").limit(2);
const first = page.exec();
const next = page.after(first.at(-1).amount, first.at(-1).id).exec();
```

### Counting and existence (`count`, `exists`)

- `query.count()` returns how many records `exec()` would return for the same query, including `where`, `range`, `orderBy`, and `limit`. It allocates no record copies and does not sort, so ordering has no effect on the result.
- `query.exists()` returns `count() > 0` and stops at the first matching record. With `limit(0)`, `count()` returns `0` and `exists()` returns `false`.

## Subscriptions (`query.subscribe`)

`query.subscribe(listener, onError?)` returns an idempotent unsubscribe function:

- Synchronously delivers the current ordered result as fresh copies, then at most one notification after each data-changing commit when the ordered values or order changed.
- No notification is sent for no-op commits, aborts, or commits that leave the result unchanged.
- Each notification uses the full re-executed result at that commit, including while other listeners are still running.
- Listener errors go to `onError` when provided and are otherwise swallowed; the subscription stays active and other listeners still run.
- Listener and `onError` callbacks are synchronous. A returned thenable is neutralised, listener rejections are routed to `onError` when provided, and `onError` rejections are swallowed.
- Writes made during a notification commit after the current notification and are announced later in commit order.
- Writes made during the initial synchronous delivery are queued after it; for a top-level subscribe in the in-memory database, they are announced before `subscribe()` returns. (Offline batches are asynchronous, so their writes are announced after `subscribe()` returns.)
- The returned unsubscribe function is idempotent, releases the subscription, and suppresses queued notifications.
- Subscribing inside `db.batch` is rejected and poisons the batch; queries created inside a batch also reject subscription.

## Incremental ordered top-K

Subscriptions whose query has both `orderBy` and `limit` use an incremental ordered candidate cache when the collection has a shared index for the sort field and every row has that field.

- Commit deltas identify changed candidates; the cache evicts them and refills from the sorted index, preserving insertion/key-ascending tie ordering and duplicate values.
- Deletes backfill from the index, batch cancellations produce no commit, and multiple subscribers share the index while keeping independent caches.
- Full re-execution remains the correctness reference and the fallback for every unsupported shape: no `orderBy`, no `limit`, a disabled range index, a row without the sort field, transaction-created queries, and offline queries. This optimization adds no public API.
- Reproducible via `npm run bench:top50`; see [TOP50.md](https://github.com/ee-/bananaDB/blob/main/bench/TOP50.md).

## React (`@ee-/bananadb/react`)

The optional `@ee-/bananadb/react` entry exports `useLiveQuery(query)`, a `useSyncExternalStore` subscription over the same query handle. React is a peer dependency (`>=18`); the core entry never imports it.

- The first render reads `query.exec()`, and `getServerSnapshot` uses the same read for server rendering.
- Mounting subscribes with `query.subscribe`; each later delivery replaces the snapshot and re-renders, and unmounting unsubscribes.
- The snapshot is a stable array reference between data changes.
- Define the query once or memoize it: a new query object creates a new subscription.
