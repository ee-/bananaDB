# Migration and compatibility

bananaDB 1.0 offline storage uses **database format v2** and **backup format v2**.
The real `1.0.0-rc.1` candidate wrote database/backup format v1. Current clients
read v1 for upgrade, write only v2, and refuse newer formats.

## Project rename

The bananaDB package uses the scoped name `@ee-/bananadb`. Update imports from
`koidb` and `koidb/offline` to `@ee-/bananadb` and `@ee-/bananadb/offline`.
Existing offline databases keep their IndexedDB names, writer locks, and
recovery database names. Existing `koidb-backup` files remain readable.
The `koidb` names on this page are historical: they identify the pre-rename
package, stored databases, and backup format, and stay for compatibility.

## From 0.1.0 to 1.0.0

### Data

0.1.0 had no durable format. There is no stored database to migrate. The only
0.1.0 data lived in application memory and disappeared when the process or page
ended.

### In-memory API

`createDb()`, `createCollection()`, `get`, `insert`, `update`, `delete`,
`where`, `orderBy`, `limit`, and `exec` keep their 0.1.0 behavior, including
numeric and string key separation, boundary copies, and validation. 1.0.0 adds:

| Addition | Meaning |
| --- | --- |
| `db.version` | Monotonic data-changing commit count. No-ops and aborts do not change it. |
| `db.batch(fn)` | Groups writes across collections into one commit; a throw aborts all writes. The callback must be synchronous. |
| `query.range(field, bounds)` | Typed `gt`/`gte`/`lt`/`lte` predicates with the v0.1 scalar ordering. |
| `query.subscribe(listener, onError?)` | Initial ordered snapshot, then at most one delivery per relevant commit. |
| `@ee-/bananadb/offline` | Optional IndexedDB-backed single-writer database. |

Direct writes stay synchronous. Inside `db.batch`, direct collection writes,
nested batches, `createCollection`, subscriptions, and thenable callback results
are errors and abort the batch even if the callback catches the error. Use the
transaction handle for all batch writes.

### Package

1.0.x is still ESM-only, still has zero runtime dependencies, and still ships
declarations. It requires Node.js >=20; CI tests Node 20 and 22, and Node 18 is
EOL and unsupported. `package.json` now declares `./offline` in `exports`, and the
tarball includes `LICENSE`, `SECURITY.md`, `CHANGELOG.md`, `MIGRATION.md`, and
`docs/SUPPORT.md`.

## Supported formats

| Artifact | Read | Write | Handling |
| --- | --- | --- | --- |
| Offline database v1 | yes | no | Opens and migrates in place to v2 |
| Offline database v2 | yes | yes | Current format |
| Offline database v3+ | refused | no | `format_too_new`, no rewrite |
| Backup v1 | yes | no | Validated; restored as v2 |
| Backup v2 | yes | yes | Current format |
| Backup v3+ | refused | no | `format_too_new` |

The v1 layout is the sequence-key layout in ADR 0002: IndexedDB stores `meta`
and `records`, key `[collection, sequence, id]`, record value equal to the
validated row, and metadata `formatVersion: 1`. The older
`[collection, id]` layout never shipped in a candidate and is not supported.

The v2 layout keeps the same stores and key but wraps each record value as
`{ row, checksum }`, where `checksum` is lowercase SHA-256 over canonical
`{collection, sequence, id, value}`. Metadata is `formatVersion: 2`.

## Opening and upgrading

`openOfflineDb({ name })` detects the format:

1. A v2 database is validated, read, and returned.
2. A v1 database is validated, and a standard v1 recovery backup is written to
   IndexedDB database `koidb-recovery:${name}` (store `backup`, key `"backup"`).
  This namespace is disjoint from user databases, which always start with
  `koidb:`; a user database named `recovery:orders` remains untouched.
3. All records are rewritten as v2 envelopes and metadata is written as
   `formatVersion: 2` in one strict (`durability: "strict"`) transaction.
4. The v2 database is re-read and its content fingerprint compared.
5. Only after verification is the recovery copy deleted.

If the rewrite aborts or the page/browser exits before `complete`, the v1
database remains unchanged. If the process exits during recovery-copy creation,
the v1 database also remains unchanged and opening can be retried. If cleanup
is interrupted, v2 is already verified and a later v2 open removes the stale
copy.

```ts
import {
  clearMigrationRecovery,
  openOfflineDb,
  readMigrationRecovery,
  restoreBackup,
} from "@ee-/bananadb/offline";

try {
  const db = await openOfflineDb({ name: "orders" });
  // v2 handle; migration already completed if needed.
} catch (error) {
  // The v1 database is intact. A recovery copy may exist.
  const recovery = await readMigrationRecovery("orders");
  if (recovery) {
    const recovered = await restoreBackup(recovery, {
      name: "orders-recovered",
    });
    // Compare records, order, sequences and version before switching.
    await recovered.close();
  }
  await clearMigrationRecovery("orders");
  throw error;
}
```

`readMigrationRecovery` returns the retained v1 backup or `null`.
`restoreBackup` validates it and creates a new v2 database; it never overwrites.
Recovery targets must be different names. `clearMigrationRecovery` is also safe
when no copy exists.

## Failure behavior

| Failure point | Persisted database | Recovery copy | Recovery |
| --- | --- | --- | --- |
| Before/during recovery copy write | v1 intact | absent or incomplete | Retry open after fixing storage |
| Quota or abort before meta write | v1 intact | valid v1 backup | Restore copy or retry open |
| Abort after record writes / meta put | v1 intact (transaction rolls back) | valid v1 backup | Restore copy or retry open |
| Page/browser termination before `complete` | v1 intact | valid v1 backup | Restore copy or retry open |
| Interrupted cleanup after v2 commit | v2 committed | may remain | Open v2; stale copy is cleared |
| v1 client opens v2 | v2 unchanged | unaffected | `format_too_new`; use a v2 client |

Quota exhaustion maps to `quota`; malformed/unexpected stored state maps to
`corruption`; an unknown newer format maps to `format_too_new`; missing Web
Crypto maps to `capability`, never `corruption`. `probeOfflineSupport().checksum`
reports the SHA-256 capability. No failure path publishes a partial v2 database
or notifies subscribers.

## Downgrade rules

- A v1 client must refuse a v2 database as `format_too_new` before reads or
  writes. It must not delete, recreate, or downgrade it.
- A v1 client must refuse a v2 backup as `format_too_new`.
- There is no automatic downgrade. To use an older client, restore a v1 backup
  into a separate profile while no v2 client is open.
- Current clients read v1 only to migrate; they never write v1.

## Known limits

- Migration needs space for the full v1 recovery copy plus the v2 database.
- Per-record integrity and backup checksums require Web Crypto
  (`crypto.subtle`), otherwise writes/export/restore report `capability`.
- A migrated v1 database can keep IndexedDB schema version 1; metadata
  `formatVersion` is authoritative. New v2 databases use schema version 2.
- A hard kill during restore can leave a stores-only destination requiring
  manual site-data removal before retrying the same name.
- Backup checksums detect accidental changes to the backup content.
- Early v2 databases acquire a live record count when first opened by this
  version. Their existing per-record checksums verify the surviving rows.
  Missing rows from before that first open cannot be inferred.
- Browser data eviction or device loss still requires a site-outside backup.
- Migration interruption verification uses real page termination at each
  recovery/meta/cleanup boundary plus typed quota/abort failures. The
  whole-browser SIGKILL suite covers the normal save path, not every migration
  boundary.

## Frozen API and error codes

Current offline format constants exported from `@ee-/bananadb/offline`:

- `FORMAT_VERSION` (`2`)
- `LEGACY_FORMAT_VERSION` (`1`)
- `BACKUP_FORMAT_VERSION` (`2`)
- `OFFLINE_ERROR_CODES`

Stable error codes: `capability`, `permission`, `busy`, `not_found`,
`already_exists`, `format_too_new`, `corruption`, `quota`, `conflict`.
