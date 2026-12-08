import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { runBrowserBundle } from "./support/chromium.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const temporary = await mkdtemp(join(tmpdir(), "bananadb-pack-"));

async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(path)));
    } else if (entry.isFile()) {
      files.push(path);
    }
  }
  return files;
}

try {
  const rootManifest = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
  };
  if (Object.keys(rootManifest.dependencies ?? {}).length > 0) {
    throw new Error("package.json must not declare runtime dependencies");
  }

  const packDirectory = join(temporary, "pack");
  const consumer = join(temporary, "consumer");
  await mkdir(packDirectory, { recursive: true });
  const packOutput = execFileSync(
    "npm",
    ["pack", "--json", "--pack-destination", packDirectory],
    { cwd: root, encoding: "utf8" },
  );
  const packed = JSON.parse(packOutput) as Array<{
    filename: string;
    files: Array<{ path: string }>;
  }>;
  const manifest = packed[0];
  if (manifest === undefined) throw new Error("npm pack produced no artifact");
  const packedPaths = new Set(manifest.files.map((file) => file.path));
  for (const required of [
    "package.json",
    "dist/index.js",
    "dist/index.d.ts",
    "dist/offline/index.js",
    "dist/offline/index.d.ts",
    "dist/react.js",
    "dist/react.d.ts",
  ]) {
    if (!packedPaths.has(required)) {
      throw new Error(`Tarball is missing ${required}`);
    }
  }
  console.log(`pack: tarball ${manifest.filename} contains dist declarations and runtime`);

  const tarball = join(packDirectory, manifest.filename);
  await mkdir(consumer, { recursive: true });
  await writeFile(
    join(consumer, "package.json"),
    JSON.stringify({ name: "bananadb-consumer", private: true, version: "0.0.0", type: "module" }, null, 2),
  );
  await writeFile(
    join(consumer, "consumer.mjs"),
    `import { createDb } from "@ee-/bananadb";
import {
  BACKUP_FORMAT_VERSION,
  FORMAT_VERSION,
  LEGACY_FORMAT_VERSION,
  OFFLINE_ERROR_CODES,
  OfflineCapabilityError,
  clearMigrationRecovery,
  createOfflineDb,
  probeOfflineSupport,
  readMigrationRecovery,
  restoreBackup,
} from "@ee-/bananadb/offline";

const db = createDb();
const orders = db.createCollection("orders");
orders.insert({ id: "1", status: "open", amount: 10 });
orders.insert({ id: 1, status: "numeric", amount: 20 });
if (orders.get("1")?.status !== "open") throw new Error("string key read failed");
if (orders.get(1)?.status !== "numeric") throw new Error("numeric key read failed");
if (orders.get("missing") !== undefined) throw new Error("missing key must return undefined");
const copy = orders.get("1");
copy.status = "mutated";
if (orders.get("1")?.status !== "open") throw new Error("result copy leaked");
let duplicate = false;
try {
  orders.insert({ id: "1", status: "duplicate" });
} catch {
  duplicate = true;
}
if (!duplicate) throw new Error("duplicate key was accepted");
let invalidKey = false;
try {
  orders.get("");
} catch {
  invalidKey = true;
}
if (!invalidKey) throw new Error("invalid key was accepted");
if (orders.update("1", { status: "paid" }) !== true) throw new Error("update hit false");
if (orders.get("1")?.status !== "paid") throw new Error("update not visible");
if (orders.update(1, { status: "numeric-updated" }) !== true) throw new Error("numeric update hit false");
if (orders.get("1")?.status !== "paid" || orders.get(1)?.status !== "numeric-updated") {
  throw new Error("update crossed key types");
}
let invalidUpdate = false;
try {
  orders.update("1", { nested: { value: 1 } });
} catch {
  invalidUpdate = true;
}
if (!invalidUpdate) throw new Error("invalid update patch was accepted");
if (orders.get("1")?.status !== "paid") throw new Error("failed update changed state");
let idPatch = false;
try {
  orders.update("1", { id: "other" });
} catch {
  idPatch = true;
}
if (!idPatch) throw new Error("id patch was accepted");
if (orders.get("1")?.id !== "1") throw new Error("id patch changed the id");
if (orders.update("missing", { status: "paid" }) !== false) throw new Error("missing update hit");
if (orders.get("missing") !== undefined) throw new Error("missing update inserted a record");
let missingInvalid = false;
try {
  orders.update("missing", { nested: { value: 1 } });
} catch {
  missingInvalid = true;
}
if (!missingInvalid) throw new Error("invalid patch on a missing key was accepted");
if (orders.delete("1") !== true) throw new Error("delete hit false");
if (orders.get("1") !== undefined) throw new Error("delete not visible");
if (orders.delete("1") !== false) throw new Error("second delete hit");
if (orders.get(1)?.status !== "numeric-updated") throw new Error("delete crossed key types");
orders.insert({ id: "1", status: "reinserted" });
if (orders.get("1")?.status !== "reinserted") throw new Error("reinsert after delete failed");
orders.insert({ id: "q-a", status: "queued", amount: 2 });
orders.insert({ id: "q-b", status: "queued", amount: 9 });
const queued = orders.where({ status: "queued" }).orderBy("amount", "desc");
if (queued.exec().map((record) => record.id).join(",") !== "q-b,q-a") {
  throw new Error("query order failed");
}
if (queued.limit(1).exec().length !== 1) throw new Error("query limit failed");
if (queued.limit(0).exec().length !== 0) throw new Error("query zero limit failed");
orders.insert({ id: "q-c", status: "queued", amount: 5 });
const reread = queued.exec();
if (reread.length !== 3 || reread[1].id !== "q-c") throw new Error("query re-exec failed");
const queryCopy = reread[0];
queryCopy.amount = -1;
if (queued.exec()[0].amount !== 9) throw new Error("query result copy leaked");
orders.update("q-b", { amount: 1 });
if (queued.exec()[2].id !== "q-b") throw new Error("query update not seen");
const snapshots = [];
const unsubscribe = queued.subscribe((rows) => {
  snapshots.push(rows.map((record) => record.id).join(","));
});
if (snapshots.length !== 1 || snapshots[0] !== "q-c,q-a,q-b") {
  throw new Error("subscription initial snapshot failed: " + snapshots.join("|"));
}
orders.insert({ id: "q-d", status: "queued", amount: 3 });
if (snapshots.length !== 2 || snapshots[1] !== "q-c,q-d,q-a,q-b") {
  throw new Error("subscription change failed: " + snapshots.join("|"));
}
orders.update("q-d", { amount: 3 });
if (snapshots.length !== 2) throw new Error("unchanged subscription notified");
unsubscribe();
unsubscribe();
orders.update("q-d", { amount: 0 });
if (snapshots.length !== 2) throw new Error("unsubscribe did not stop notifications");
const ranged = orders
  .range("amount", { gte: 2, lte: 9 })
  .orderBy("amount", "asc")
  .exec();
if (ranged.map((record) => record.id).join(",") !== "q-a,q-c") {
  throw new Error("typed range query failed");
}
const rangeCopy = ranged[0];
rangeCopy.amount = -1;
if (orders.range("amount", { gte: 2, lte: 9 }).orderBy("amount", "asc").exec()[0].amount !== 2) {
  throw new Error("range result copy leaked");
}
const topIds = [];
const stopTop = orders.where({ status: "queued" }).orderBy("amount", "desc").limit(2).subscribe((rows) => {
  topIds.push(rows.map((record) => record.id).join(","));
});
if (topIds.length !== 1 || topIds[0] !== "q-c,q-a") {
  throw new Error("top-K initial snapshot failed: " + topIds.join("|"));
}
orders.update("q-c", { amount: 0 });
if (topIds.length !== 2 || topIds[1] !== "q-a,q-b") {
  throw new Error("top-K backfill failed: " + topIds.join("|"));
}
stopTop();
orders.update("q-c", { amount: 5 });
if (topIds.length !== 2) throw new Error("top-K unsubscribe did not stop notifications");
const stock = db.createCollection("stock");
stock.insert({ id: "s1", quantity: 10 });
const versionBeforeBatch = db.version;
db.batch((tx) => {
  tx.collection("orders").insert({ id: "batch-o", status: "open", amount: 3 });
  tx.collection("stock").update("s1", { quantity: 4 });
});
if (db.version !== versionBeforeBatch + 1) {
  throw new Error("batch version was not incremented once");
}
if (orders.get("batch-o")?.status !== "open") throw new Error("batch insert missing");
if (stock.get("s1")?.quantity !== 4) throw new Error("batch update missing");
let abortedBatch = false;
try {
  db.batch((tx) => {
    tx.collection("orders").insert({ id: "rollback-o", status: "open" });
    tx.collection("stock").update("s1", { quantity: 0 });
    throw new Error("rollback");
  });
} catch {
  abortedBatch = true;
}
if (!abortedBatch) throw new Error("aborting batch did not throw");
if (orders.get("rollback-o") !== undefined) throw new Error("aborted batch leaked a record");
if (stock.get("s1")?.quantity !== 4) throw new Error("aborted batch changed stock");
if (db.version !== versionBeforeBatch + 1) throw new Error("aborted batch changed version");

const support = await probeOfflineSupport();
if (
  typeof support.indexedDB !== "boolean" ||
  typeof support.locks !== "boolean" ||
  typeof support.persistApi !== "boolean" ||
  typeof support.strictDurability !== "boolean"
) {
  throw new Error("offline support probe returned malformed flags");
}
if (typeof OfflineCapabilityError !== "function") {
  throw new Error("offline error class was not exported");
}
if (typeof restoreBackup !== "function") {
  throw new Error("offline restoreBackup was not exported");
}
if (typeof readMigrationRecovery !== "function" || typeof clearMigrationRecovery !== "function") {
  throw new Error("offline migration recovery APIs were not exported");
}
if (FORMAT_VERSION !== 2 || LEGACY_FORMAT_VERSION !== 1 || BACKUP_FORMAT_VERSION !== 2) {
  throw new Error("offline format constants are not frozen");
}
if (!Array.isArray(OFFLINE_ERROR_CODES) || OFFLINE_ERROR_CODES.length !== 9) {
  throw new Error("offline error code set is not frozen");
}
if (typeof indexedDB === "undefined") {
  let capability = false;
  try {
    await createOfflineDb({ name: "pack-node" });
  } catch (error) {
    capability = error?.code === "capability";
  }
  if (!capability) {
    throw new Error("offline create outside a browser did not report capability");
  }
}
globalThis.__bananadbConsumer = {
  ok: true,
  stringKey: orders.get("1").status,
  numberKey: orders.get(1).status,
};
console.log("pack-consumer-node: ok");
`,
  );
  await writeFile(
    join(consumer, "consumer.ts"),
    `import {
  createDb,
  type Collection,
  type Key,
  type Query,
  type Range,
  type Transaction,
} from "@ee-/bananadb";
import {
  BACKUP_FORMAT_VERSION,
  FORMAT_VERSION,
  LEGACY_FORMAT_VERSION,
  OFFLINE_ERROR_CODES,
  clearMigrationRecovery,
  readMigrationRecovery,
  restoreBackup,
} from "@ee-/bananadb/offline";
import type {
  OfflineBackup,
  OfflineDatabase,
  OfflineSupport,
} from "@ee-/bananadb/offline";

interface Order {
  readonly id: string;
  readonly status: string;
  readonly amount: number;
}

const db = createDb();
const orders: Collection<Order> = db.createCollection<Order>("orders");
orders.insert({ id: "1", status: "open", amount: 10 });
const found: Order | undefined = orders.get("1");
const key: Key = found?.id ?? "none";
const updated: boolean = orders.update("1", { status: "paid" });
const deleted: boolean = orders.delete("1");
// @ts-expect-error optional patch fields reject an explicit undefined
orders.update("1", { status: undefined });
const query: Query<Order> = orders
  .where({ status: "open" })
  .orderBy("amount", "desc")
  .limit(2);
const queried: Order[] = query.exec();
const stop: () => void = query.subscribe(
  (rows: Order[]) => {
    void rows;
  },
  (error: unknown) => {
    void error;
  },
);
stop();
const stopTop: () => void = query.limit(2).subscribe((rows: Order[]) => {
  void rows;
});
stopTop();
const bounds: Range<number> = { gte: 1, lt: 10 };
const ranged: Query<Order> = orders
  .range("amount", bounds)
  .orderBy("amount", "desc")
  .limit(2);
const rangedRows: Order[] = ranged.exec();
// @ts-expect-error amount bounds must be numbers
orders.range("amount", { gte: "1" });
const version: number = db.version;
const batched: boolean = db.batch((tx: Transaction) => {
  const txOrders = tx.collection<Order>("orders");
  txOrders.insert({ id: "o-batch", status: "open", amount: 1 });
  return txOrders.get("o-batch") !== undefined;
});
if (found && found.amount < 0) throw new Error(String(key));
if (updated && deleted) throw new Error("unexpected hit state");
if (queried.length > 0 && queried[0].amount < 0) throw new Error("unexpected query result");
if (rangedRows.length > 0 && rangedRows[0]!.amount < 0) throw new Error("unexpected range result");
if (version < 0 || batched !== true) throw new Error("unexpected batch declaration result");
export function checkOfflineTypes(
  support: OfflineSupport,
  database: OfflineDatabase,
): boolean {
  const collection = database.collection<Order>("orders");
  const offlineQuery: Query<Order> = collection.range("amount", { gte: 1, lt: 10 });
  const offlineRows: Order[] = offlineQuery.exec();
  const staged = database.batch((tx) =>
    tx.collection<Order>("orders").range("amount", { lte: 10 }).exec().length,
  );
  void offlineRows;
  void staged;
  return support.indexedDB && database.formatVersion >= 1;
}
export function checkBackupTypes(
  backup: OfflineBackup,
  database: OfflineDatabase,
): boolean {
  return (
    typeof restoreBackup === "function" &&
    typeof readMigrationRecovery === "function" &&
    typeof clearMigrationRecovery === "function" &&
    FORMAT_VERSION === 2 &&
    LEGACY_FORMAT_VERSION === 1 &&
    BACKUP_FORMAT_VERSION === 2 &&
    OFFLINE_ERROR_CODES.includes("format_too_new") &&
    backup.format === "koidb-backup" &&
    backup.database.version === database.version
  );
}
export {};
`,
  );
  await writeFile(
    join(consumer, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          exactOptionalPropertyTypes: true,
          types: [],
        },
        include: ["consumer.ts"],
      },
      null,
      2,
    ),
  );

  execFileSync("npm", ["install", "--no-audit", "--no-fund", tarball], {
    cwd: consumer,
    encoding: "utf8",
  });

  const installedDirectory = join(consumer, "node_modules/@ee-/bananadb");
  const installedManifest = JSON.parse(
    await readFile(join(installedDirectory, "package.json"), "utf8"),
  ) as {
    dependencies?: Record<string, string>;
    exports?: Record<string, unknown>;
    types?: string;
  };
  if (Object.keys(installedManifest.dependencies ?? {}).length > 0) {
    throw new Error("Published package declares runtime dependencies");
  }
  if (installedManifest.types !== "./dist/index.d.ts" || installedManifest.exports === undefined) {
    throw new Error("Published package does not expose declarations");
  }
  if (!("./offline" in installedManifest.exports)) {
    throw new Error("Published package does not expose the offline entry");
  }
  console.log("pack: zero runtime dependencies");

  const distFiles = await listFiles(join(installedDirectory, "dist"));
  for (const file of distFiles) {
    if (!file.endsWith(".js") && !file.endsWith(".d.ts")) continue;
    const text = await readFile(file, "utf8");
    const patterns: Array<[RegExp, string]> = [
      [/\bnode:/, "Node builtin import"],
      [/\brequire\s*\(/, "CommonJS require"],
      [/\beval\s*\(/, "eval"],
      [/\bnew\s+Function\b/, "new Function"],
    ];
    for (const [pattern, label] of patterns) {
      if (pattern.test(text)) {
        throw new Error(`${relative(installedDirectory, file)} contains ${label}`);
      }
    }
    for (const match of text.matchAll(/\bfrom\s+["']([^"']+)["']/g)) {
      const specifier = match[1];
      const optionalReactEntry = relative(installedDirectory, file) === "dist/react.js";
      if (!specifier.startsWith(".") && !(optionalReactEntry && specifier === "react")) {
        throw new Error(`${relative(installedDirectory, file)} has bare import ${specifier}`);
      }
    }
  }
  console.log(`pack: dist ${distFiles.length} files free of Node, require, eval, new Function`);

  const nodeOutput = execFileSync(process.execPath, ["consumer.mjs"], {
    cwd: consumer,
    encoding: "utf8",
  });
  if (!nodeOutput.includes("pack-consumer-node: ok")) {
    throw new Error(`Unexpected Node consumer output: ${nodeOutput}`);
  }
  console.log("pack: Node ESM consumer import ok");

  execFileSync(
    join(root, "node_modules/.bin/tsc"),
    ["-p", join(consumer, "tsconfig.json")],
    { cwd: consumer, encoding: "utf8" },
  );
  console.log("pack: consumer TypeScript resolved declarations");

  await runBrowserBundle({
    entryPoint: join(consumer, "consumer.mjs"),
    resultKey: "__bananadbConsumer",
    label: "Packaged consumer",
    validate(value) {
      if (
        typeof value !== "object" ||
        value === null ||
        !("ok" in value) ||
        value.ok !== true
      ) {
        throw new Error("Packaged consumer failed in Chromium");
      }
      return value;
    },
  });
  console.log("pack: Chromium consumer bundle ok");

  const packedOfflineEntry = join(installedDirectory, "dist/offline/index.js");
  const offlineRun = spawnSync(
    join(root, "node_modules/.bin/tsx"),
    [
      join(root, "scripts/browser/offline.ts"),
      "--entry",
      packedOfflineEntry,
      "--label",
      "packed @ee-/bananadb/offline",
    ],
    { cwd: root, encoding: "utf8", timeout: 10 * 60 * 1000 },
  );
  if (offlineRun.stdout !== undefined) process.stdout.write(offlineRun.stdout);
  if (offlineRun.stderr !== undefined) process.stderr.write(offlineRun.stderr);
  if (offlineRun.error !== undefined) {
    throw new Error(`Packed offline suite failed: ${offlineRun.error.message}`);
  }
  if (offlineRun.status !== 0) {
    throw new Error(
      `Packed offline suite failed with status ${String(offlineRun.status)}`,
    );
  }
  console.log("pack: packed offline suite ok");
} finally {
  if (process.env.KEEP_PACK_TEMP === "1") {
    console.log(`pack: kept ${temporary}`);
  } else {
    await rm(temporary, { recursive: true, force: true });
  }
}
