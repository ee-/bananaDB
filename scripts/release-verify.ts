import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir, arch, platform, release } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { isRecord } from "./support/is-record.js";
import { requireNode20 } from "./support/node-engine.js";
import { runBrowserBundle } from "./support/chromium.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const CORE_BUDGET_BYTES = 10_240;

interface Check {
  readonly id: string;
  readonly status: "pass" | "fail";
  readonly detail: string;
}

interface SizeFact {
  readonly entry: string;
  readonly minifiedBytes: number;
  readonly gzipBytes: number;
  readonly budgetBytes: number | null;
  readonly withinBudget: boolean | null;
}

interface PackageFact {
  readonly name: string;
  readonly version: string;
  readonly filename: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly files: string[];
}

interface Options {
  readonly out: string;
}

function parseOptions(args: readonly string[]): Options {
  let out: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]!;
    if (argument === "--out") {
      const value = args[index + 1];
      if (value === undefined) throw new Error("--out requires a file path");
      out = value;
      index += 1;
    } else if (argument.startsWith("--out=")) {
      out = argument.slice("--out=".length);
    } else {
      throw new Error(`Unknown release verification option "${argument}"`);
    }
  }
  return {
    out: resolve(out ?? join(root, "test-results/release-verify/report.json")),
  };
}

function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(path)));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

async function bundleSize(entryPoint: string): Promise<{ minifiedBytes: number; gzipBytes: number }> {
  const result = await build({
    entryPoints: [entryPoint],
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    write: false,
    logLevel: "silent",
  });
  const output = result.outputFiles[0];
  if (output === undefined) throw new Error(`esbuild produced no output for ${entryPoint}`);
  const code = output.text;
  return {
    minifiedBytes: Buffer.byteLength(code, "utf8"),
    gzipBytes: gzipSync(Buffer.from(code, "utf8"), { level: 9 }).byteLength,
  };
}

function expectObject(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${label} is not an object`);
  return value;
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const workspace = await mkdtemp(join(tmpdir(), "bananadb-release-verify-"));
  const checks: Check[] = [];
  const sizes: SizeFact[] = [];
  let packageFact: PackageFact | null = null;
  let failure: string | null = null;

  const check = async (id: string, run: () => Promise<string> | string): Promise<boolean> => {
    try {
      const detail = await run();
      checks.push({ id, status: "pass", detail });
      console.log(`verify: pass ${id}`);
      return true;
    } catch (error) {
      checks.push({ id, status: "fail", detail: messageOf(error) });
      console.error(`verify: fail ${id}: ${messageOf(error)}`);
      return false;
    }
  };

  try {
    const packDirectory = join(workspace, "pack");
    const consumer = join(workspace, "consumer");
    await mkdir(packDirectory, { recursive: true });
    await mkdir(consumer, { recursive: true });
    await writeFile(
      join(consumer, "package.json"),
      JSON.stringify(
        { name: "bananadb-release-consumer", private: true, version: "0.0.0", type: "module" },
        null,
        2,
      ),
    );

    const packedOk = await check("pack", async () => {
      const output = execFileSync(
        "npm",
        ["pack", "--json", "--pack-destination", packDirectory],
        { cwd: root, encoding: "utf8" },
      );
      const parsed = JSON.parse(output) as Array<{
        filename: string;
        files: Array<{ path: string }>;
      }>;
      const manifest = parsed[0];
      if (manifest === undefined) throw new Error("npm pack produced no artifact");
      const tarball = join(packDirectory, manifest.filename);
      const bytes = await readFile(tarball);
      const source = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
        name: string;
        version: string;
      };
      packageFact = {
        name: source.name,
        version: source.version,
        filename: manifest.filename,
        sha256: sha256(bytes),
        bytes: bytes.byteLength,
        files: manifest.files.map((file) => file.path).sort(),
      };
      const required = [
        "package.json",
        "dist/index.js",
        "dist/index.d.ts",
        "dist/offline/index.js",
        "dist/offline/index.d.ts",
        "dist/react.js",
        "dist/react.d.ts",
        "LICENSE",
        "README.md",
        "SECURITY.md",
        "CHANGELOG.md",
        "MIGRATION.md",
        "docs/SUPPORT.md",
      ];
      for (const path of required) {
        if (!packageFact.files.includes(path)) {
          throw new Error(`tarball is missing ${path}`);
        }
      }
      for (const forbidden of ["src/", "test/", "scripts/", "bench/", "rehearsal/"]) {
        if (packageFact.files.some((path) => path.startsWith(forbidden))) {
          throw new Error(`tarball contains forbidden ${forbidden}`);
        }
      }
      return `${manifest.filename} ${packageFact.bytes} B, SHA-256 ${packageFact.sha256}`;
    });
    if (!packedOk || packageFact === null) {
      throw new Error("packaging failed");
    }

    const installedOk = await check("install", async () => {
      execFileSync(
        "npm",
        ["install", "--no-audit", "--no-fund", join(packDirectory, packageFact!.filename)],
        { cwd: consumer, encoding: "utf8", stdio: "pipe" },
      );
      return "installed the packed tarball into a clean consumer";
    });
    if (!installedOk) throw new Error("tarball installation failed");

    const installed = join(consumer, "node_modules/@ee-/bananadb");
    const manifest = JSON.parse(await readFile(join(installed, "package.json"), "utf8")) as Record<
      string,
      unknown
    >;

    await check("identity-and-license", async () => {
      assert.equal(manifest.name, "@ee-/bananadb");
      assert.equal(manifest.version, packageFact!.version);
      assert.equal(manifest.license, "MIT");
      assert.equal(manifest.type, "module");
      const license = await readFile(join(installed, "LICENSE"), "utf8");
      if (!license.startsWith("MIT License")) throw new Error("LICENSE is not MIT");
      if (!license.includes("Permission is hereby granted")) {
        throw new Error("LICENSE is missing the MIT grant");
      }
      return `@ee-/bananadb@${String(manifest.version)} MIT license present`;
    });

    await check("zero-runtime-dependencies", async () => {
      const dependencies = expectObject(manifest.dependencies ?? {}, "dependencies");
      assert.equal(Object.keys(dependencies).length, 0);
      const peerDependencies = expectObject(manifest.peerDependencies ?? {}, "peerDependencies");
      assert.deepEqual(peerDependencies, { react: ">=18" });
      const peerMeta = expectObject(manifest.peerDependenciesMeta ?? {}, "peerDependenciesMeta");
      const reactMeta = expectObject(peerMeta.react, "peerDependenciesMeta.react");
      assert.equal(reactMeta.optional, true);
      return "no runtime dependencies; optional react >=18 peer";
    });

    await check("engines", async () => {
      const engines = expectObject(manifest.engines, "engines");
      return `node ${requireNode20(engines)}`;
    });

    await check("node-18-rejected", async () => {
      assert.throws(
        () => requireNode20({ node: ">=18" }),
        /does not declare Node >=20/,
      );
      return "a manifest declaring node >=18 is rejected";
    });

    await check("exports-and-declarations", async () => {
      const exportsMap = expectObject(manifest.exports, "exports");
      const core = expectObject(exportsMap["."], "exports['.']");
      const offline = expectObject(exportsMap["./offline"], "exports['./offline']");
      const react = expectObject(exportsMap["./react"], "exports['./react']");
      assert.equal(core.types, "./dist/index.d.ts");
      assert.equal(core.import, "./dist/index.js");
      assert.equal(offline.types, "./dist/offline/index.d.ts");
      assert.equal(offline.import, "./dist/offline/index.js");
      assert.equal(react.types, "./dist/react.d.ts");
      assert.equal(react.import, "./dist/react.js");
      for (const path of [
        "dist/index.js",
        "dist/index.d.ts",
        "dist/offline/index.js",
        "dist/offline/index.d.ts",
        "dist/react.js",
        "dist/react.d.ts",
      ]) {
        const text = await readFile(join(installed, path), "utf8");
        if (text.length === 0) throw new Error(`${path} is empty`);
      }
      return "core and @ee-/bananadb/offline expose runtime and declarations";
    });

    await check("dist-isolation", async () => {
      const files = await listFiles(join(installed, "dist"));
      const javascript = files.filter((file) => file.endsWith(".js"));
      for (const file of javascript) {
        const text = await readFile(file, "utf8");
        const patterns: Array<[RegExp, string]> = [
          [/\bnode:/, "Node builtin import"],
          [/\brequire\s*\(/, "CommonJS require"],
          [/\beval\s*\(/, "eval"],
          [/\bnew\s+Function\b/, "new Function"],
        ];
        for (const [pattern, label] of patterns) {
          if (pattern.test(text)) {
            throw new Error(`${relative(installed, file)} contains ${label}`);
          }
        }
        for (const match of text.matchAll(/\bfrom\s+["']([^"']+)["']/g)) {
          const specifier = match[1];
          const optionalReactEntry = relative(installed, file) === "dist/react.js";
          if (
            specifier !== undefined &&
            !specifier.startsWith(".") &&
            !(optionalReactEntry && specifier === "react")
          ) {
            throw new Error(`${relative(installed, file)} has bare import ${specifier}`);
          }
        }
      }
      return `${javascript.length} JavaScript files use only relative imports and no Node/eval`;
    });

    await check("documents", async () => {
      for (const path of ["SECURITY.md", "CHANGELOG.md", "MIGRATION.md", "docs/SUPPORT.md"]) {
        const text = await readFile(join(installed, path), "utf8");
        if (text.trim().length < 40) throw new Error(`${path} is not a real document`);
      }
      return "security, changelog, migration, and support documents are packaged";
    });

    await writeFile(
      join(consumer, "consumer.mjs"),
      `import assert from "node:assert/strict";
import { createDb } from "@ee-/bananadb";
import {
  OfflineCapabilityError,
  createOfflineDb,
  probeOfflineSupport,
  restoreBackup,
} from "@ee-/bananadb/offline";

const db = createDb();
const orders = db.createCollection("orders");
orders.insert({ id: "o-1", status: "open", amount: 10 });
orders.insert({ id: "o-2", status: "paid", amount: 30 });
assert.equal(orders.get("o-1").status, "open");
assert.equal(orders.update("o-1", { status: "paid" }), true);
assert.equal(orders.get("o-1").status, "paid");
assert.deepEqual(
  orders.range("amount", { gte: 10 }).orderBy("amount", "desc").limit(2).exec().map((row) => row.id),
  ["o-2", "o-1"],
);
let snapshots = 0;
const stop = orders.where({ status: "paid" }).orderBy("amount", "asc").subscribe(() => {
  snapshots += 1;
});
orders.insert({ id: "o-3", status: "paid", amount: 20 });
assert.equal(snapshots, 2);
stop();
const version = db.version;
const batched = db.batch((tx) => {
  tx.collection("orders").update("o-1", { amount: 11 });
  return tx.collection("orders").get("o-3").amount === 20;
});
assert.equal(batched, true);
assert.equal(db.version, version + 1);
assert.equal(orders.get("o-1").amount, 11);

if (typeof OfflineCapabilityError !== "function" || typeof restoreBackup !== "function") {
  throw new Error("offline entry did not export its public surface");
}
const support = await probeOfflineSupport();
for (const field of ["indexedDB", "locks", "persistApi", "strictDurability"]) {
  if (typeof support[field] !== "boolean") throw new Error("malformed support flag " + field);
}
let capability = false;
try {
  await createOfflineDb({ name: "release-node" });
} catch (error) {
  capability = error?.code === "capability";
}
if (typeof indexedDB === "undefined" && !capability) {
  throw new Error("offline create outside a browser did not report capability");
}
console.log("release-node-consumer: ok");
`,
    );
    await check("node-consumer", async () => {
      const output = execFileSync(process.execPath, ["consumer.mjs"], {
        cwd: consumer,
        encoding: "utf8",
      });
      if (!output.includes("release-node-consumer: ok")) {
        throw new Error(`unexpected Node consumer output: ${output}`);
      }
      return "Node ESM imported @ee-/bananadb and @ee-/bananadb/offline from the tarball";
    });

    await writeFile(
      join(consumer, "consumer.ts"),
      `import {
  createDb,
  type Collection,
  type Key,
  type Query,
  type Range,
} from "@ee-/bananadb";
import {
  restoreBackup,
  type OfflineBackup,
  type OfflineDatabase,
} from "@ee-/bananadb/offline";

interface Order {
  readonly id: string;
  readonly status: string;
  readonly amount: number;
}

const db = createDb();
const orders: Collection<Order> = db.createCollection<Order>("orders");
orders.insert({ id: "o-1", status: "open", amount: 10 });
const found: Order | undefined = orders.get("o-1");
const key: Key = found?.id ?? "none";
const bounds: Range<number> = { gte: 1, lt: 10 };
const query: Query<Order> = orders
  .where({ status: "open" })
  .range("amount", bounds)
  .orderBy("amount", "desc")
  .limit(2);
const rows: Order[] = query.exec();
const stop: () => void = query.subscribe((next: Order[]) => {
  void next;
});
stop();
const batched: boolean = db.batch((tx) => {
  tx.collection<Order>("orders").insert({ id: "o-2", status: "open", amount: 2 });
  return true;
});
// @ts-expect-error amount bounds must be numbers
orders.range("amount", { gte: "1" });
async function restore(
  backup: OfflineBackup,
  offline: OfflineDatabase,
): Promise<OfflineDatabase> {
  void offline.formatVersion;
  return restoreBackup(backup, { name: "restored" });
}
void rows;
void key;
void batched;
void restore;
`,
    );
    await writeFile(
      join(consumer, "tsconfig.json"),
      JSON.stringify(
        {
          compilerOptions: {
            target: "ES2022",
            lib: ["ES2022"],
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
    await check("declarations", async () => {
      execFileSync(join(root, "node_modules/.bin/tsc"), ["-p", join(consumer, "tsconfig.json")], {
        cwd: consumer,
        encoding: "utf8",
      });
      return "TypeScript resolved core and offline declarations from the tarball";
    });

    await writeFile(
      join(consumer, "browser-consumer.mjs"),
      `import { createDb } from "@ee-/bananadb";
import { probeOfflineSupport, restoreBackup } from "@ee-/bananadb/offline";

const db = createDb();
const orders = db.createCollection("orders");
orders.insert({ id: "b-1", status: "open", amount: 5 });
orders.insert({ id: "b-2", status: "paid", amount: 9 });
const ranged = orders.range("amount", { gte: 1 }).orderBy("amount", "desc").exec();
if (ranged.map((row) => row.id).join(",") !== "b-2,b-1") {
  throw new Error("range order failed in the browser consumer");
}
let notifications = 0;
orders.where({ status: "open" }).subscribe(() => {
  notifications += 1;
});
orders.insert({ id: "b-3", status: "open", amount: 7 });
if (notifications !== 2) throw new Error("subscription did not deliver");
if (typeof restoreBackup !== "function") throw new Error("offline restore was not exported");
const support = await probeOfflineSupport();
for (const field of ["indexedDB", "locks", "persistApi", "strictDurability"]) {
  if (typeof support[field] !== "boolean") throw new Error("malformed support flag " + field);
}
window.__bananadbConsumer = {
  ok: true,
  checks: 5,
  indexedDB: support.indexedDB,
  locks: support.locks,
  persistApi: support.persistApi,
  strictDurability: support.strictDurability,
};
`,
    );
    await check("browser-consumer", async () => {
      const value = await runBrowserBundle({
        entryPoint: join(consumer, "browser-consumer.mjs"),
        resultKey: "__bananadbConsumer",
        label: "Release browser consumer",
        validate(result) {
          if (!isRecord(result) || result.ok !== true || result.checks !== 5) {
            throw new Error("browser consumer failed");
          }
          return result;
        },
      });
      return `Chromium imported both entries and ran 5 checks (${JSON.stringify(value)})`;
    });

    await check("core-size", async () => {
      const size = await bundleSize(join(installed, "dist/index.js"));
      const within = size.gzipBytes <= CORE_BUDGET_BYTES;
      sizes.push({
        entry: "@ee-/bananadb",
        minifiedBytes: size.minifiedBytes,
        gzipBytes: size.gzipBytes,
        budgetBytes: CORE_BUDGET_BYTES,
        withinBudget: within,
      });
      if (!within) {
        throw new Error(
          `core ESM gzip ${size.gzipBytes} B exceeds ${CORE_BUDGET_BYTES} B`,
        );
      }
      return `${size.gzipBytes} B of ${CORE_BUDGET_BYTES} B (minified ${size.minifiedBytes} B)`;
    });

    await check("optional-size", async () => {
      const size = await bundleSize(join(installed, "dist/offline/index.js"));
      sizes.push({
        entry: "@ee-/bananadb/offline",
        minifiedBytes: size.minifiedBytes,
        gzipBytes: size.gzipBytes,
        budgetBytes: null,
        withinBudget: null,
      });
      return `${size.gzipBytes} B (minified ${size.minifiedBytes} B), reported without a budget`;
    });
  } catch (error) {
    failure = messageOf(error);
  } finally {
    await rm(workspace, { recursive: true, force: true }).catch(() => {});

    const commit = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
    }).trim();
    const dirty = execFileSync("git", ["status", "--porcelain"], {
      cwd: root,
      encoding: "utf8",
    })
      .split("\n")
      .filter((line) => line.length > 0);
    const report = {
      schemaVersion: 1,
      ticket: 17,
      generatedAt: new Date().toISOString(),
      commit: { sha: commit, dirty: dirty.length > 0, dirtyFiles: dirty.slice(0, 20) },
      environment: {
        node: process.version,
        npm: execFileSync("npm", ["--version"], { encoding: "utf8" }).trim(),
        os: `${platform()} ${release()}`,
        arch: arch(),
      },
      package: packageFact,
      checks,
      sizes,
      failure,
      commands: [
        "npm pack --json --pack-destination <tmp>/pack",
        "npm install --no-audit --no-fund <tarball>",
        "node consumer.mjs",
        "tsc -p consumer/tsconfig.json",
        "esbuild bundle + gzip -9 of dist/index.js and dist/offline/index.js",
        "Playwright Chromium browser consumer from the installed tarball",
      ],
    };
    await mkdir(dirname(options.out), { recursive: true });
    await writeFile(options.out, `${JSON.stringify(report, null, 2)}\n`);
    const packedFact = packageFact as PackageFact | null;
    const markdown = [
      "# Package verification",
      "",
      `- Generated: ${report.generatedAt}`,
      `- Commit: \`${commit}\`${report.commit.dirty ? " (worktree dirty)" : ""}`,
      `- Result: **${failure === null && checks.every((item) => item.status === "pass") ? "pass" : "fail"}**`,
      packedFact === null
        ? "- Tarball: not produced"
        : `- Tarball: \`${packedFact.filename}\`, ${packedFact.bytes} B, SHA-256 \`${packedFact.sha256}\``,
      "",
      "## Checks",
      "",
      "| Check | Result | Detail |",
      "| --- | --- | --- |",
      ...checks.map((item) => `| ${item.id} | ${item.status} | ${item.detail.replace(/\|/g, "\\|")} |`),
      "",
      "## Sizes",
      "",
      "| Entry | Minified B | Gzip B | Budget B | Within budget |",
      "| --- | ---: | ---: | ---: | --- |",
      ...sizes.map(
        (size) =>
          `| ${size.entry} | ${size.minifiedBytes} | ${size.gzipBytes} | ${size.budgetBytes ?? "—"} | ${size.withinBudget === null ? "not budgeted" : size.withinBudget ? "yes" : "no"} |`,
      ),
      "",
      failure === null ? "" : `## Failure\n\n${failure}\n`,
    ].join("\n");
    await writeFile(options.out.replace(/\.json$/, ".md"), `${markdown.trimEnd()}\n`);
    console.log(`verify: evidence ${relative(root, options.out)}`);
    if (failure !== null || checks.some((item) => item.status === "fail")) {
      process.exitCode = 1;
    }
  }
}

await main();
