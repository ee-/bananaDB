# Changelog

All notable changes to bananaDB are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

### Added

- `db.snapshot()` exports versioned plain data for every collection, and
  `db.importSnapshot(snapshot)` restores it with full validation before any
  state changes. `db.collection(name)` returns a handle to an existing
  collection after an import.
- `query.count()` and `query.exists()` read the same result as `exec()` without
  sorting or allocating record copies.
- `db.inspect()` reports row counts, range and equality index state, and each
  active subscription's delivery mode and fallback reason as plain data, and
  never builds a lazy index.
- `query.after(value, key)` provides keyset pagination for ordered queries.
  Pass `undefined` as `value` when the cursor row lacks the sort field; a
  missing field ranks first ascending and last descending.
- `@ee-/bananadb/react` exports `useLiveQuery`, a `useSyncExternalStore`
  wrapper over the same query handle; React stays a peer dependency and the
  core entry does not import it.

### Changed

- Records are copied with object spread on write and read boundaries instead
  of an entries round trip, lowering retained heap without changing stored or
  returned values.
- Large batch commits rebuild a built range index in one pass instead of
  splicing per changed row above the 1,024-row threshold. See
  `bench/BATCH-INDEX.md`.
- Range index queries walk parallel key and value arrays, avoiding a per-entry
  object on every read.
- Top-K subscriptions seed from the shared sort index and skip cache rebuilds
  when a commit cannot change the visible result. See `bench/REBUILD-SKIP.md`.
- Cross-library benchmarks use fair baselines (a plain `Map` with a sorted
  array, and a LokiJS persistent view), and the README, support doc, and top-50
  report agree on one number set.
- A static leaderboard demo ships in `demo/`, with `build:demo` and `test:demo`
  commands.

## 1.1.0 — 2026-12-05

### Added

- `collection.createIndex(fields)` declares explicit single-column or composite
  equality indexes. Declaration works on an empty collection or backfills
  existing rows. The most specific complete index serves `where(...)`, exact or
  by legal prefix, and results keep full-scan insertion order and tie-break.
  Indexes maintain through insert, update, delete, batch commit, and rollback;
  no field is indexed implicitly. A prefix whose trailing fields are missing
  from some rows falls back to a shorter complete index or a scan.
- `db.onCommit(listener)` delivers one net `CommitEvent` after each
  data-changing commit, with the committed `db.version` and per-collection
  inserted / updated / deleted keys. Aborted, failed, and no-op commits emit
  nothing; listener errors are isolated; unsubscribe is idempotent.
- Root exports `CollectionDelta` and `CommitEvent`.

### Notes

- `TransactionCollection` keeps its existing structural type; `createIndex`
  on a transaction collection is rejected at runtime and poisons the batch,
  matching the no-schema-change rule inside `db.batch`.
- At 160,000 synthetic rows with four indexes: 27.48 MB retained heap,
  103.82 ms cold hydration including backfill, query P95 0.0049 /
  0.0010 / 0.0084 ms, two-row batch P95 0.0075 ms, core 7,164 B gzip. See
  `bench/BATCH-SCALE.md`.

## 1.0.1 — 2026-12-04

### Changed

- Batch staging is per changed key rather than per collection: a batch that only
  writes points no longer copies whole collections; querying a modified
  collection, reinserting a deleted key, or committing during notification still
  materializes a collection-sized copy.
- Validated rows are copied with object spread. At 160,000 synthetic rows,
  retained heap falls from 51.85 MB in 1.0.0 to 17.33 MB, and the plain-Map
  ratio from 7.43x to 2.48x; a two-row batch latency is unchanged. Conforming
  records (plain object, own enumerable data properties, scalar values) are
  stored and returned identically.

### Notes

- `insert` reads each value twice: once through its own-property descriptor and
  once through the spread's `[[Get]]`. For a Proxy whose two reads disagree, a
  non-scalar second read is rejected and stores nothing, while a divergent
  scalar is stored as read. A stateful Proxy can also add an enumerable symbol
  key during the copy; that key is unreadable through the public API (queries,
  predicates and `get()` copies use string names) and only a later update
  carries it forward.
- Retained size now depends on the caller's record shape: a five-key literal or
  `JSON.parse` row costs 64 B/row, while a record built by five keyed stores or
  restored offline costs 96 B/row. Mixed shapes within one collection are
  possible.

## 1.0.0 — 2026-12-04

Published to npm on 2026-12-04T11:01:58Z as `@ee-/bananadb@1.0.0`. The
annotated tag `v1.0.0` is at commit `7f3c43b`; the tarball
`ee--bananadb-1.0.0.tgz` is 52,436 bytes with SHA-256
`718adc22ce48a85cf97d95855168587330b3593c59542fe34f6b455c60aa47f6`. The gate
record is
[`docs/RELEASE-GATES.md`](https://github.com/ee-/bananaDB/blob/v1.0.0/docs/RELEASE-GATES.md).

### Added

- Atomic `db.batch(fn)` across named collections. A normal return publishes one
  commit; a throw, failed operation, duplicate key, or thenable callback aborts
  the whole batch. `db.version` increments once per data-changing commit.
- `query.subscribe(listener, onError?)` with a synchronous initial snapshot, at
  most one delivery per relevant commit in commit order, full re-execution
  semantics, isolated listener errors, and idempotent unsubscribe.
- Typed range predicates through `collection.range` and `query.range`, with an
  optional lazy per-collection secondary index for `range(...).orderBy(same
  field)` queries. Indexed and full-scan paths return identical results.
- Incremental ordered top-K maintenance for ordered `limit` queries and
  subscriptions, using the shared range index and bounded array maintenance.
  Every result is checked against full re-execution and an independent model.
- `@ee-/bananadb/offline`: an optional durable browser database with explicit
  `createOfflineDb` and `openOfflineDb`, IndexedDB storage, strict-durability
  readwrite commits, persistent-storage probing, and a single exclusive writer
  per database through Web Locks.
- Durable commit visibility: an offline batch resolves only after the strict
  IndexedDB transaction completes; committed-visible subscriptions notify after
  commit and never for failed, aborted, no-op, or conflicting writes.
- Safe takeover: a second writer receives `busy`; the lock is never stolen on a
  timeout, and a new owner can open after the previous owner exits.
- `exportBackup()` at one committed point and `restoreBackup()` into a new,
  unused database name. Backups carry a canonical SHA-256 checksum; restore
  validates the complete backup before writing and never overwrites or modifies
  the source.
- Stable offline error categories: `capability`, `permission`, `busy`,
  `not_found`, `already_exists`, `format_too_new`, `corruption`, `quota`, and
  `conflict`.
- Database format v2 with a per-record SHA-256 integrity envelope. A real
  `1.0.0-rc.1` database migrates atomically to v2 with a retained v1 recovery
  backup; a v1 client refuses the v2 database as `format_too_new`.
- Backup format v2, including per-record checksums and
  `database.formatVersion`. Legacy v1 backups are validated and restored as v2.
- `readMigrationRecovery` / `clearMigrationRecovery`, frozen
  `FORMAT_VERSION` / `LEGACY_FORMAT_VERSION` / `BACKUP_FORMAT_VERSION` /
  `OFFLINE_ERROR_CODES` exports, and browser upgrade/interruption/recovery
  evidence against the checked-in rc.1 fixture.
- Package verification and an offline application rehearsal under `rehearsal/`,
  both driven from the packed tarball rather than `src/`.

### Changed

- The package now exposes `@ee-/bananadb/offline` in addition to `@ee-/bananadb`, and includes
  TypeScript declarations for both entries.
- Persisted insertion order is explicit (`[collection, sequence, id]`) and no
  longer depends on id ordering.
- A data-changing batch costs O(total rows in the touched collections); direct
  one-write operations remain O(1).
- The core ESM gzip entry is **5,305 B** in the top-K source measurement and
  **5,319 B** from the packed tarball, within the 10,240-byte budget, after
  range queries, subscriptions, and incremental top-K. `@ee-/bananadb/offline` is
  reported separately at 12,223 B source / 12,220 B packed.

### Compatibility

- The 0.1.0 in-memory API remains available. The 1.0.0 core adds `db.version`,
  `db.batch`, `query.range`, `query.subscribe`, and the related types.
- 0.1.0 had no durable browser format. The 1.0.0 offline format and backup format
  are the first released formats; see [`MIGRATION.md`](MIGRATION.md).
- No runtime dependencies, Node built-ins in the browser entries, `eval`, or
  `new Function`.
- Node.js `>=20` is declared by `engines`; CI exercises Node 20 and 22. Node
  18 is EOL and unsupported. See [`docs/SUPPORT.md`](docs/SUPPORT.md) for the
  tested matrix and limits.

## 1.0.0-rc.2 (candidate)

- Offline database format v2: per-record SHA-256 integrity over validated rows.
- Automatic v1 (rc.1) to v2 upgrade with a retained v1 recovery backup and
  strict atomic rewrite; downgrade is refused as `format_too_new`.
- Backup format v2 with per-record checksums and `database.formatVersion`;
  legacy v1 backups are validated and restored as v2.
- New `readMigrationRecovery` / `clearMigrationRecovery` APIs and frozen
  `FORMAT_VERSION`, `LEGACY_FORMAT_VERSION`, `BACKUP_FORMAT_VERSION`, and
  `OFFLINE_ERROR_CODES` exports.
- Real rc.1 fixture and browser upgrade/recovery suite covering interruption,
  quota, cleanup, backup restore, and real v1 client downgrade refusal.
- Migration and backup recovery documented in `MIGRATION.md` and ADR 0002/0003.

## 1.0.0-rc.1 (candidate)

- Strict durable offline commits, typed errors, exclusive Web Locks, portable
  backups, committed-visible subscriptions, backup restore, and fault-path
  evidence. This is the frozen older-candidate input used by the upgrade suite.

## 0.1.0

- Initial in-memory library: typed collections, primary-key CRUD, equality
  queries, ordering, limits, boundary copies, strict validation, ESM output, and
  TypeScript declarations. Zero runtime dependencies.
