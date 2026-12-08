import { DatabaseImpl } from "./database.js";
import type { Database } from "./types.js";

export type {
  Collection,
  CollectionDelta,
  CollectionInspection,
  CommitEvent,
  Database,
  DatabaseInspection,
  EqualityIndexInspection,
  Key,
  Query,
  Range,
  RangeIndexInspection,
  Scalar,
  Snapshot,
  SnapshotCollection,
  SubscriptionInspection,
  Transaction,
  TransactionCollection,
} from "./types.js";
export { SNAPSHOT_FORMAT, SNAPSHOT_FORMAT_VERSION } from "./snapshot.js";

export function createDb(): Database {
  return new DatabaseImpl();
}
