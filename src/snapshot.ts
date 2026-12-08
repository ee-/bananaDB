import type { RowMap } from "./internal.js";
import type { Key, Row, Snapshot } from "./types.js";
import {
  duplicateKeyError,
  isPlainRecord,
  snapshotRecord,
} from "./validate.js";

export const SNAPSHOT_FORMAT = "bananadb-snapshot";
export const SNAPSHOT_FORMAT_VERSION = 1;

// Compile-time guard: the constant and the public literal cannot drift.
const format: Snapshot["format"] = SNAPSHOT_FORMAT;

const SNAPSHOT_KEYS = ["format", "formatVersion", "collections"] as const;
const SNAPSHOT_COLLECTION_KEYS = ["name", "records"] as const;

function assertKnownFields(
  record: Record<string, unknown>,
  allowed: readonly string[],
  label: string,
): void {
  for (const key of Reflect.ownKeys(record)) {
    if (typeof key !== "string") invalid(`unknown ${label} field (symbol)`);
    else if (!allowed.includes(key)) invalid(`unknown ${label} field "${key}"`);
  }
}

function invalid(message: string): never {
  throw new Error(`Invalid snapshot: ${message}`);
}

/**
 * Validates a snapshot and returns its collections keyed by name, with records
 * in snapshot order. Inputs and duplicates are rejected before any caller state
 * changes, so a failed import cannot leave partial data behind.
 */
export function readSnapshot(value: unknown): Map<string, RowMap> {
  if (!isPlainRecord(value)) invalid("expected a plain object");
  if (value.format !== SNAPSHOT_FORMAT) {
    invalid(`expected format "${SNAPSHOT_FORMAT}"`);
  }
  const version = value.formatVersion;
  if (
    typeof version !== "number" ||
    !Number.isSafeInteger(version) ||
    version < 1
  ) {
    invalid("formatVersion must be a positive integer");
  }
  if (version > SNAPSHOT_FORMAT_VERSION) {
    throw new Error(
      `Snapshot format version ${version} is newer than supported version ${SNAPSHOT_FORMAT_VERSION}`,
    );
  }
  // A newer version may legitimately add envelope fields, so this check runs
  // only for versions this reader understands.
  assertKnownFields(value, SNAPSHOT_KEYS, "snapshot");
  if (!Array.isArray(value.collections)) {
    invalid('"collections" must be an array');
  }

  const collections = new Map<string, RowMap>();
  for (const entry of value.collections) {
    if (!isPlainRecord(entry)) {
      invalid("each collection must be a plain object");
    }
    assertKnownFields(entry, SNAPSHOT_COLLECTION_KEYS, "collection");
    const name = entry.name;
    if (typeof name !== "string" || name.length === 0) {
      invalid("collection name must be a non-empty string");
    }
    if (collections.has(name)) {
      invalid(`collection "${name}" is duplicated`);
    }
    if (!Array.isArray(entry.records)) {
      invalid(`collection "${name}" must have a records array`);
    }
    const rows: RowMap = new Map();
    for (const record of entry.records) {
      let row: Row & { id: Key };
      try {
        row = snapshotRecord(record);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        invalid(`collection "${name}": ${message}`);
      }
      if (rows.has(row.id)) throw duplicateKeyError(name, row.id);
      rows.set(row.id, row);
    }
    collections.set(name, rows);
  }
  return collections;
}
