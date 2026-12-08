# Offline Mode Reference (`@ee-/bananadb/offline`)

`@ee-/bananadb/offline` is an optional, separate entry point for a durable single-writer browser database backed by IndexedDB. The in-memory core remains synchronous and dependency-free.

## Requirements and capability probing

Offline mode is window-only. It requires a browser window (document) context and
the persistent-storage APIs of that context. Service workers, dedicated and
shared workers, and Office add-in webviews are not supported. For those
contexts, use the in-memory core and move [snapshots](api.md#snapshots) across
the boundary; see [recipes](recipes.md).

Offline mode requires a secure context (HTTPS or loopback such as `http://127.0.0.1`) and a tested desktop Chromium environment. Other engines must pass the same capability matrix before they are supported. See [SUPPORT.md](SUPPORT.md) for the full browser/Node matrix and known limits.

Creating and opening require IndexedDB, Web Locks, persistent storage permission, strict IndexedDB durability, and Web Crypto (`crypto.subtle`) for SHA-256 checksums:

```ts
import {
  createOfflineDb,
  openOfflineDb,
  probeOfflineSupport,
} from "@ee-/bananadb/offline";

const support = await probeOfflineSupport();
if (
  !support.indexedDB ||
  !support.locks ||
  !support.persistApi ||
  !support.strictDurability ||
  !support.checksum
) {
  // Fall back to the in-memory database.
}

const db = await createOfflineDb({
  name: "orders",
  collections: ["orders", "inventory"],
});
db.dbId;
await db.close();

// Later, in another session:
const reopened = await openOfflineDb({ name: "orders" });
```

- `createOfflineDb` never overwrites an existing database (`already_exists`).
- `openOfflineDb` never creates a missing database (`not_found`).
- One exclusive Web Lock is held per database until `close()`; a second window receives `busy` and can retry after the owner exits.

## Reading, writing, and subscriptions

Reads use `db.collection`; writes exist only inside `db.batch`:

```ts
const orders = reopened.collection<Order>("orders");
orders.get("o-1");
orders.where({ status: "open" }).orderBy("amount", "desc").limit(10).exec();
orders.range("amount", { gte: 10, lt: 100 }).orderBy("amount", "asc").exec();

const { version } = await reopened.batch((tx) => {
  tx.collection<Order>("orders").insert({ id: "o-2", status: "open", amount: 42 });
  tx.collection<Stock>("inventory").update("s-1", { quantity: 7 });
});
await reopened.close();
```

- Offline range queries scan the committed rows, or the batch's staged rows inside `db.batch`; the in-memory secondary index is not used in the durable path.
- A batch callback runs synchronously and stages cross-collection writes.
- Data-changing batches use one `readwrite` IndexedDB transaction with `durability: "strict"` and resolve only after it fires `complete`; rejected batches change nothing.
- No-op batches (including update-same and delete+reinsert that leaves rows and order unchanged) resolve immediately without opening a transaction. `db.version` increments once per data-changing batch.
- After `close()`, collection handles and `batch` reject; open a new session to read again.

### Offline subscriptions

Offline queries support the same `query.subscribe(listener, onError?)` contract as the in-memory database:

- The initial ordered result is delivered synchronously from committed state.
- A data-changing batch notifies each subscription at most once, only after its strict transaction completes and the committed state/version is published, and only when the ordered result changed.
- No-op, rejected, aborted, quota-failed, and conflict-failed batches never notify.
- Subscriber delivery runs inside the IndexedDB `complete` callback and may occur before the batch promise resolves; both observe the committed state.
- Subscribing inside `db.batch` is rejected and poisons the batch.
- `close()` invalidates subscriptions immediately before waiting for an in-flight commit, clears queued notifications, and skips later subscribers in a delivery already in progress. Subscriptions and reads after `close()` reject.

## Error codes

All offline errors extend `OfflineError` and expose a stable `code` listed in `OFFLINE_ERROR_CODES`. See [SUPPORT.md](SUPPORT.md#error-handling-guide) for recommended application handling.

| Code | Cause |
| --- | --- |
| `capability` | Missing IndexedDB, Web Locks, Persistent Storage API, strict durability, or Web Crypto. |
| `permission` | Persistent storage permission denied or storage operation not permitted. |
| `busy` | Another document holds the exclusive Web Lock for the database. |
| `not_found` | `openOfflineDb` found no database or metadata under that name. |
| `already_exists` | `createOfflineDb` or `restoreBackup` found an existing database under the destination name. |
| `format_too_new` | Persisted database or backup version is newer than this client supports. |
| `corruption` | Metadata, record structure, ordering, counters, IDB abort without transaction error, or backup checksum failed validation. |
| `quota` | Browser refused storage because quota was exhausted. |
| `conflict` | Commit observed a database version or identity mismatch. |

## Storage format, upgrade, and recovery

Records are keyed by `[collection, sequence, id]` so persisted insertion order does not depend on ids.

- **Format v2 (current)**: each record value is `{ row, checksum }`, where the lowercase SHA-256 checksum covers canonical `{collection, sequence, id, value}`.
- **Format v1 (legacy)**: uses the same key, stores the row directly, and has no per-record checksum. `openOfflineDb` validates and migrates v1 in place to v2. See [MIGRATION.md](../MIGRATION.md) and [0002-offline-format.md](https://github.com/ee-/bananaDB/blob/main/docs/adr/0002-offline-format.md).
- **Downgrade protection**: a v1 client opening a v2 database reports `OfflineFormatTooNewError` (`format_too_new`) before reads or writes and must not delete, recreate, or downgrade it. Current clients read v1 only to migrate and never write it.
- Exported constants: `FORMAT_VERSION` (`2`), `LEGACY_FORMAT_VERSION` (`1`), `BACKUP_FORMAT_VERSION` (`2`), and `OFFLINE_ERROR_CODES`.

Opening a v1 database writes a complete v1 recovery backup to the separate IndexedDB database `koidb-recovery:${name}` (store `backup`, key `"backup"`), then rewrites records and metadata in one strict transaction and verifies the result. The copy is kept until verification and then deleted. A quota failure, transaction abort, page exit, or browser exit before `complete` leaves the v1 database intact and the copy available. A cleanup interruption after v2 is committed leaves a verified v2 database; the next v2 open clears the stale copy.

```ts
import {
  clearMigrationRecovery,
  readMigrationRecovery,
  restoreBackup,
} from "@ee-/bananadb/offline";

const recovery = await readMigrationRecovery("orders");
if (recovery) {
  const restored = await restoreBackup(recovery, { name: "orders-recovered" });
  // Compare records, order, sequences, and version before switching.
  await restored.close();
}
await clearMigrationRecovery("orders");
```

`readMigrationRecovery` returns a standard v1 backup or `null`; `restoreBackup` accepts it and writes a v2 database under a new name without overwriting an existing database.

## Backup and restore

`exportBackup()` returns one committed point of the database as a plain JSON-compatible object. It reads metadata and records in one readonly IndexedDB transaction, so a concurrent commit is captured either wholly before or wholly after the export. Store the serialized JSON outside the site (for example, a downloaded file or another device):

```ts
const db = await openOfflineDb({ name: "orders" });
const backup = await db.exportBackup();
const json = JSON.stringify(backup);

// Restore to a new database name while the source is still open.
const restored = await restoreBackup(json, { name: "orders-restored" });
await db.close();
const orders = restored.collection<Order>("orders");
```

- **Backup format v2**: contains format name/version, database format version, database id, source name, collection order, per-collection sequence counters, committed version, creation time, every record in persisted order with its per-record SHA-256 checksum, and a top-level SHA-256 checksum over canonical content. It is self-contained and does not reference the source site. Legacy v1 backups are accepted as read-only input and restored as v2; v2 backups are refused by v1 clients as `format_too_new`. See [0003-backup-format.md](https://github.com/ee-/bananaDB/blob/main/docs/adr/0003-backup-format.md).
- **`restoreBackup(backup, { name })`**: validates the entire backup before opening IndexedDB, creates a new database under an unused name, writes metadata and all records in one strict transaction, verifies the result, and returns an opened handle. The restored database keeps the source id, collections, values, order, sequence counters, version, and creation time; only the database name changes.
- **Failure safety**: restore never overwrites an existing database (`already_exists`) and never modifies the source database. Truncated JSON, bad checksums, unknown or too-new backup formats, invalid metadata/records, duplicate ids or sequences, inconsistent version/counter data, and quota failures leave the source untouched and clean up any destination state. Duplicates are rejected as `corruption`; restore never merges or deduplicates records.
- **Kill boundaries**: a process kill during schema creation or the strict write can leave an empty destination database (stores exist without metadata), causing a same-name retry to report `already_exists`; remove that empty database via browser site-data or IndexedDB tooling and retry. A kill after the strict write completes leaves a complete database. Migration interruption tests use real page termination at copy/meta/cleanup boundaries; whole-browser SIGKILL evidence covers the normal save path.
