# Contributing & Testing

## Prerequisites

- **Node.js**: 20 or 22 (`node >=20`; Node 18 is EOL and unsupported).
- **Browser tests**: Playwright Chromium (`npx playwright install chromium` if not already installed).

## Development commands

```sh
npm install
```

| Command | Purpose |
| --- | --- |
| `npm run build` | Emit core and offline ESM + declarations to `dist/` |
| `npm run check` | Strict TypeScript checks, including type-negative tests |
| `npm run test:unit` | `node:test` unit suite, including seeded scenarios |
| `npm run test:acceptance` | `node:test` acceptance suite (`tsx`) |
| `npm run test:browser` | `esbuild` + Playwright Chromium run |
| `npm run test:react` | React hook checks in Playwright Chromium |
| `npm run test:demo` | Static leaderboard demo checks in Playwright Chromium |
| `npm run build:demo` | Rebuild the static leaderboard demo bundle |
| `npm run test:offline` | Build + Playwright Chromium offline suite |
| `npm run test:fault` | Seeded interruption, quota, and corruption scenarios only |
| `npm run test:upgrade` | Real v1 fixture migration, recovery, and downgrade checks |
| `npm run test:upgrade:chrome` | Same upgrade suite with Chrome Stable |
| `npm run test:chrome` | Offline suite with installed Chrome Stable (skips if missing) |
| `npm run test:chrome:required` | Same as `test:chrome`, fails if Chrome Stable is missing |
| `npm run test:seeds` | Differential seeds + order backfill in Node |
| `npm run test:pack` | `npm pack` + consumer checks, including packed offline suite |
| `npm test` | Build, check, and all seven test suites |
| `npm run verify:release` | Packed-tarball license, exports, declarations, and size checks |
| `npm run test:rehearsal` | Real offline app: edit, kill, takeover, backup, and restore |
| `npm run bench:release` | Five-round Node and browser release benchmark |
| `npm run bench:top50` | Five-round incremental ordered top-50 benchmark |
| `npm run bench:compare` | Cross-library live top-50 comparison |
| `npm run bench:range` | Range-index read, write, and memory report |
| `npm run bench:batch-index` | Batch commit cost and range-index rebuild threshold evidence |

Targeted differential test runs:

```sh
npx tsx --test test/unit/differential.test.ts
npx tsx --test test/unit/batch-differential.test.ts
npx tsx --test test/unit/subscription-differential.test.ts
```

- Set `BANANADB_REQUIRE_CHROME=1` (or run `npm run test:chrome:required`) when release evidence must fail instead of skipping when Chrome Stable is absent.
- `npm pack` runs `prepack` and rebuilds `dist/` first.

## Fault injection replay

The offline suite runs 17 seeded interruption, quota, and corruption scenarios before it finishes. Each seed starts from the same acknowledged base commit, then either SIGKILLs the real browser at one save boundary, injects a quota or abort failure, or plants corrupt, unknown-newer, permission-denied, or capability-missing state. After a kill, it relaunches the persistent profile and compares persisted version, sequence counters, order, keys, and values with what the caller was told.

Each run replaces `test-results/offline/fault-traces/` and writes a `manifest.json` listing the selected seeds plus Node and OS identity; each trace records the exact browser product. A failing seed keeps its trace prefix and a copy of the profile IndexedDB in `test-results/offline/fault-failures/<seed>-<id>/`. An IDB abort without a transaction error is reported as `corruption`.

| Seed | Scenario |
| --- | --- |
| 1301 | Kill before the first record put |
| 1302 | Kill after one record put, before completion |
| 1303 | Kill after all record puts, before the meta put |
| 1304 | Kill after the IDB complete event, before the app handler |
| 1305 | Kill after the commit notification, before resolve |
| 1306 | Kill after the caller saw success |
| 1307 | Synchronous quota at the meta put |
| 1308 | Asynchronous quota after a record put |
| 1309 | Transaction abort after a record put |
| 1310 | Persisted meta version conflict |
| 1311 | Malformed persisted record |
| 1312 | Malformed persisted metadata |
| 1313 | Newer metadata format |
| 1314 | Newer IDB schema version |
| 1315 | Denied persistent-storage permission |
| 1316 | Missing Web Locks capability |
| 1317 | Missing committed record (incomplete committed snapshot) |

Replay one seed or a comma-separated list by seed number or id:

```sh
BANANADB_FAULT_SEED=1304 npx tsx scripts/browser/offline.ts --fault-only
BANANADB_FAULT_SEED=kill-after-notify-before-resolve npm run test:fault
BANANADB_FAULT_SEED=all npm run test:fault
```

The same seeds run inside `npm run test:offline`, `npm run test:chrome:required`, and the packed-tarball offline suite. `npm run test:upgrade` replays v1 fixture migration, backup restore, recovery failures, and v1-client downgrade refusal.

## Scenario replay

`test/scenario/` holds a pure seeded differential harness, an order-backfill scenario, an atomic-batch harness, and a subscription harness:

- **Query seeds (`1`, `42`, `20261202`)**: 120 deterministic operations each, comparing every result and five ordered probes against an independent array reference model.
- **Batch seeds (`7`, `20261203`)**: 148 deterministic steps across two collections, covering committed batches, aborts, duplicates, staged reads, and version checks.
- **Subscription seeds (`11`, `20261204`)**: 160 steps across two collections and four watched queries, comparing every delivered snapshot to full re-execution and the array model.
- **Backfill scenario**: loads 120 pending orders and checks the top 50 through updates, deletes, and reinserts.

`npm run test:unit` runs all seeds in Node, and `npm run test:browser` replays the same scenarios in Chromium. `npm run test:seeds` runs the differential seeds plus the backfill scenario in Node. Set `BANANADB_SEEDS=1,2,3` to override the three default query seeds in both Node and the browser bundle.

## Benchmarks

`bench/` holds the Node and Chromium comparison suite. `npm run bench:release` runs five independent rounds per runtime and writes `bench/results/release/` plus the summary; `BANANADB_RELEASE_SMOKE=1` runs a one-round smoke instead. See [bench/README.md](https://github.com/ee-/bananaDB/blob/main/bench/README.md), [bench/REFERENCE.md](https://github.com/ee-/bananaDB/blob/main/bench/REFERENCE.md), and [bench/TOP50.md](https://github.com/ee-/bananaDB/blob/main/bench/TOP50.md).

## Release documentation

- [docs/SUPPORT.md](docs/SUPPORT.md): tested browser/Node matrix, known limits, error handling, and release owner.
- [MIGRATION.md](MIGRATION.md): 1.0 API/format, backup and restore, downgrade, and unknown-format rules.
- [CHANGELOG.md](CHANGELOG.md), [SECURITY.md](SECURITY.md), and [LICENSE](LICENSE).
- [rehearsal/](https://github.com/ee-/bananaDB/tree/main/rehearsal): offline application and Playwright driver running from the packed tarball.

## Releasing

1. Update [CHANGELOG.md](CHANGELOG.md) by moving `## Unreleased` entries under the new version heading.
2. Run `npm run release:check` locally (if `src/offline/` changed, also run `npm run test:chrome:required`).
3. Bump the version, tag, and push:

```sh
npm version <patch|minor|major>
git push --follow-tags
```

Pushing a `v*` tag triggers [the release workflow](.github/workflows/release.yml), which verifies `package.json` matches the tag, runs `npm test` and `npm run verify:release` on a clean runner, publishes to npm with `--provenance`, and creates the GitHub Release.
