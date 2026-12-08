# Support, limits, and error handling

## Release owner

**@ee-** is the release owner for bananaDB. The owner approves
the release gates, assigns the version, and makes the tag and npm publication
decision. Security reports go through [GitHub Private Vulnerability Reporting](https://github.com/ee-/bananaDB/security/advisories/new)
as described in [`SECURITY.md`](../SECURITY.md).

## Support matrix

bananaDB has two modes. The in-memory core is synchronous and dependency-free.
The optional `@ee-/bananadb/offline` entry is a durable single-writer browser database
and is supported only in the environments below.

| Surface | Status | Tested environment | Evidence |
| --- | --- | --- | --- |
| In-memory core, Node | Supported | Node 20 and Node 22 in CI. `package.json` requires `node >=20`; Node 18 is EOL and unsupported. | `.github/workflows/ci.yml`, `npm test` |
| In-memory core, browser | Supported | Bundled Playwright Chromium 1255 (Chrome for Testing 159.0.8154.6) on `ubuntu-latest`; local Chromium and Chrome Stable runs. | `npm run test:browser`, `npm run test:pack` |
| Offline durable mode | Supported on tested desktop Chromium only | **Google Chrome Stable 158.0.8127.108**, macOS 26.5.2 (Darwin 25.5.0), arm64, Apple M5 Max (18 physical/logical cores, about 36 GiB RAM). Tested with Playwright persistent profiles through `channel: "chrome"` on 2026-12-04; the 2026-12-02 and 2026-12-03 runs used Chrome Stable 158.0.8127.89. | `bench/REFERENCE.md`, `npm run test:chrome:required`, `npm run test:rehearsal` |
| Offline durable mode, CI | Supported as a Chromium check | Bundled Playwright Chromium 1255 (Chrome for Testing 159.0.8154.6) on `ubuntu-latest`, Node 20/22. | `npm run test:offline`, `npm run test:pack` |
| Offline durable mode, service workers and Web Workers | Not supported (window-only) | Offline mode requires a browser window/document context and the persistent-storage APIs of that context. Worker globals are outside the supported and tested matrix. Use the in-memory core with `db.snapshot()` and `db.importSnapshot()` in workers and service workers. | [recipes](https://github.com/ee-/bananaDB/blob/main/docs/recipes.md) |
| Offline durable mode, Office add-ins on Mac | Not supported | Office on Mac runs add-ins in Safari/WKWebView (WebKit), outside the tested desktop-Chromium matrix. The in-memory core can run in the add-in, but offline mode has no durability promise there. Office on Windows uses Edge WebView2, which is also outside the tested offline matrix. | [Microsoft webview table](https://learn.microsoft.com/en-us/office/dev/add-ins/concepts/browsers-used-by-office-web-add-ins), `docs/offline.md` |
| Offline durable mode, Firefox/Safari/WebKit/mobile | Not supported in 1.0 | No capability matrix has been run. In-memory use may still work, but it is not a durable-data promise. | — |
| Node file persistence | Not provided | The offline entry is browser-only; a Node context reports `capability`. | `src/offline`, `npm run test:pack` |
| Server sync, multi-device replication, online multi-writer | Not provided | Out of scope for 1.0. | `ROADMAP.md` |

A secure context is required for offline mode: HTTPS, or a loopback origin such
as `http://127.0.0.1` during development. Offline mode is window-only: the
supported context is a browser window (document) on the tested desktop
Chromium matrix. Service workers, dedicated and shared workers, and Office
add-in webviews are not supported for offline mode. Use the in-memory core with
snapshots there; see [the worker recipes](https://github.com/ee-/bananaDB/blob/main/docs/recipes.md).
`probeOfflineSupport()` reports
IndexedDB, Web Locks, the Persistent Storage API, persistent status, strict
IndexedDB durability, and Web Crypto checksum capability. `createOfflineDb` and `openOfflineDb` request persistent
storage and require strict durability; if the browser denies either, they fail
with `permission` or `capability` and do not create a database.

## Known limits

- **Power loss and hardware failure are outside the durability promise.** The
  supported durability claim is recovery after a page unload or browser-process
  exit on the tested matrix. A machine power loss, operating-system crash,
  filesystem failure, or device damage is not covered. The `"strict"` IndexedDB
  durability hint is a browser-level mechanism, not a hardware guarantee.
- **Storage eviction can still remove data.** Persistent storage is requested
  before a database is created, but browsers and operating systems can evict
  site data under storage pressure or policy. Keep an export outside the site
  for any data that matters.
- **Clearing site data or losing the profile loses the only on-device copy.**
  There is no server copy. The saved backup JSON is the recovery path.
- **One writer per database.** A database-level exclusive Web Lock is held until
  `close()` or document destruction. Other tabs receive `busy`. A lock is never
  stolen on a timeout; the new owner must wait for the previous owner to exit.
- **Quota failures are explicit and preserve committed data.** A quota-rejected
  batch changes nothing and does not notify subscribers. Free space or export a
  backup; retrying after a failed batch is safe.
- **Browser support is narrow in 1.0.** Other engines must pass the same
  capability and fault matrix before they can be advertised. Do not enable
  offline mode based only on IndexedDB availability.
- **The backup checksum is integrity, not authenticity.** It detects accidental
  or malicious modification of the backup content. It is not a signature, and
  it does not prove who created the file. Backups and stored records are not
  encrypted; same-origin code, browser extensions, and profile access can read
  them.
- **Backup size is proportional to the database.** There is no incremental
  export. Restore needs enough free space for a second full copy until the old
  database is deleted, and it requires an unused destination name.
- **A hard kill during restore can leave an empty destination.** It has the
  v2 stores but no metadata, so a same-name retry reports `already_exists`. Remove that record-free database with browser site-data or
  IndexedDB tooling, then retry. Ordinary validation, quota, and transaction
  failures are cleaned up by `restoreBackup` itself.
- **The current database format is v2; v1 is read-only upgrade input.** A real
  `1.0.0-rc.1` fixture and frozen client are rehearsed: opening v1 in the
  current client migrates it atomically to v2, and a v1 client refuses the v2
  database or backup as `format_too_new`. See [`MIGRATION.md`](../MIGRATION.md).
- **Migration needs space for a full v1 recovery copy.** `openOfflineDb` writes
  a standard v1 backup to `koidb-recovery:${name}` before rewriting records and
  removes it only after the v2 snapshot verifies. A quota failure or interruption
  leaves the v1 database intact and a restorable copy; `readMigrationRecovery`
  and `restoreBackup` are the documented recovery path.
- **The ordered top-50 gate passes.** Five quiet rounds over 100,000 orders
  recorded per-round p99 **0.0848–0.0920 ms** and pooled p99 **0.0882 ms**
  against the <16 ms gate and the 1 ms stretch, at a median **16,354
  updates/s** (pooled p50 0.0618 ms). The same run measured the core at
  **8.6 KiB (8,847 B) gzip** of the 10,240 B budget and **34.9 MiB** retained
  heap after subscription, including the validation model. Node v22 on an
  Apple M5 Max; see `bench/TOP50.md` and `bench/results/top50.json`.

## Error handling guide

Offline errors extend `OfflineError` and expose a stable `code`. In-memory
operations throw ordinary `TypeError`, `RangeError`, or `Error` values during
validation, before any mutation. Application code should branch on `code` for
offline failures and show a message that matches the actual state.

| Code | Meaning | Recommended handling |
| --- | --- | --- |
| `capability` | The context lacks IndexedDB, Web Locks, the Persistent Storage API, strict durability, or Web Crypto for checksums. | Do not enable offline mode. Use the in-memory database or ask the user to use a supported desktop Chromium in a secure context. |
| `permission` | Persistent storage was denied, or a storage operation was not permitted. No database was created or changed. | Do not claim the data is protected. Explain the browser requirement and offer in-memory operation; retry only after the user changes the browser/profile state. |
| `busy` | Another document holds the database-level writer lock. | Keep the current tab read-only or waiting. Show the busy state and retry after the owner closes. Never force a takeover. |
| `not_found` | `openOfflineDb` found no database or no metadata under that name. | Do not create it automatically if the user expected existing data. Offer restore from a backup or an explicit create. |
| `already_exists` | `createOfflineDb` or `restoreBackup` found an existing database under the destination name. | Open the existing database instead, or choose a new name. Never overwrite. |
| `format_too_new` | The database schema or backup version is newer than this client supports. | Update the application. Do not write, overwrite, or recreate. Keep the data for a newer client. |
| `corruption` | Metadata, record structure, ordering, counters, or a backup checksum failed validation. | Keep the source, avoid automatic repair, and restore the last verified backup. |
| `quota` | The browser refused storage because the quota was exhausted. The failed batch changed nothing. | Free space, export a backup, or reduce the data. Retry the batch after space is available. |
| `conflict` | A commit observed a database version/identity change and was refused. | Reopen the database, re-read the committed state, and reapply the intended change. Do not assume the batch committed. |
| Unknown error | An unexpected browser, IndexedDB, or application error. | Treat the save as failed. Do not show “saved”. Preserve the pending edits and report the error. |

**Show “saved” only after the promise resolves.** A durable batch is
acknowledged only when `await db.batch(...)` resolves after the strict
transaction completes. Showing “saved” before that point can tell a user data is
safe when it is not. If the promise is lost because the tab or browser process
died, reopen the database and compare the committed `version` and business keys
to decide what was acknowledged.
