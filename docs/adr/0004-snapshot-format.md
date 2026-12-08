# ADR 0004: In-memory snapshot format

- Status: Accepted.
- Date: 2026-12-08

## Context

The in-memory core keeps its state in JavaScript maps. An MV3 service worker,
a reloaded page, or a worker boundary loses that state, and the offline format
is window-only. The core needs a plain-data state export that can cross those
boundaries without depending on IndexedDB, Web Crypto, or a checksum.

## Format

`db.snapshot()` returns:

```ts
{
  format: "bananadb-snapshot",
  formatVersion: 1,
  collections: [
    {
      name: "orders",
      records: [
        { id: "a", amount: 1 },
        { id: 2, amount: 7 }
      ]
    }
  ]
}
```

- `collections` is an array so collection creation order is preserved.
- `records` is an array so insertion order is preserved; updates keep a
  record's position, and delete plus reinsert appends.
- Records stay whole objects inside an array, so a numeric key such as `1`
  and a string key such as `"1"` stay distinct. Object keys would coerce them.
- Every value is a string, finite number, boolean, `null`, array, or plain
  object. The result survives `JSON.stringify`/`JSON.parse`,
  `structuredClone`, and `postMessage` without a custom serializer.
- The snapshot carries no metadata, sequences, checksums, or `db.version`.
  The in-memory core has no sequences, and `db.version` counts commits made
  through one instance rather than data state.

## Versioning policy

- `format` names the format; a reader rejects any other name.
- `formatVersion` is a positive safe integer. Version 1 is current.
- The reader accepts every version up to `SNAPSHOT_FORMAT_VERSION`. A newer
  version throws `Snapshot format version N is newer than supported version 1`
  before any state changes, so an old client never half-reads a newer file.
- Any change to the shape or meaning of a field increments the version. New
  optional data may be added only with a version increment; readers do not
  guess at unknown fields within a known version.
- Older versions stay readable for as long as this ADR is current. A future
  breaking change moves the old version to a documented input-only path, as
  the offline format does for its legacy v1.

## Validation and atomic import

`db.importSnapshot(snapshot)` validates the entire input before touching the
database:

- the envelope is a plain object with `format`, `formatVersion`, and a
  `collections` array;
- each collection is a plain object with a non-empty unique `name` and a
  `records` array;
- each record goes through the same validator as `insert`, including plain
  shape, scalar fields, a valid `id`, and a `string` or safe-integer key;
- duplicate ids within a collection are rejected with the insert error.

Reader validation builds a complete collection map first. Only after it
succeeds does the database install that map, so a rejected snapshot leaves the
database empty. Import requires a database with no collections, which keeps
the target deterministic and avoids replacing live data; a second import is
rejected until the caller creates a fresh database.

Import is initialization, not a commit: `db.version` stays `0`, and no commit
event or subscription delivery runs. Query handles are then obtained with
`db.collection(name)`. Import inside `db.batch` is rejected like other schema
changes.

## Indexes and derived state

Equality-index declarations are an optimization with no observable query
result, and range indexes are built lazily from live rows. Neither is
serialized. After import the caller may declare indexes again with
`collection.createIndex(fields)`; redeclaring the same fields is already a
no-op.

## Size

Measured with the release method (esbuild bundle, minify, ESM, browser,
ES2022, then gzip level 9 of `dist/index.js`) on the ticket base before this
change: 7,189 B. After: 7,673 B. Delta: **+484 B** gzip, against the
10,240 B core budget.

## Consequences

- Snapshots are plain data with no integrity value. Unlike an offline backup,
  a modified snapshot is not detected; treat exported snapshots as trusted
  local data.
- Export copies every record, so its memory cost is proportional to the
  database.
- A snapshot is a point-in-time copy. Writes after `snapshot()` do not appear
  in it, and importing it does not mutate the source database.
