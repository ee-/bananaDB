import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { measureCompareSizes, type CompareSize } from "./size.js";
import { LIMIT, ROWS, UPDATES, WARMUP } from "./shared.js";

const compareDir = fileURLToPath(new URL(".", import.meta.url));
const root = fileURLToPath(new URL("../..", import.meta.url));
const scratchDir = join(root, "bench/.tmp-compare");
const resultsDir = join(root, "bench/results");
const roundsRequested = Number(process.env.BANANADB_COMPARE_ROUNDS ?? "5");

const ADAPTERS = ["bananadb", "native-map", "native-map-sorted", "tinybase", "lokijs", "rxdb"] as const;

interface RoundReport {
  readonly adapter: string;
  readonly label: string;
  readonly model: string;
  readonly version: string;
  readonly round: number;
  readonly rows: number;
  readonly limit: number;
  readonly warmup: number;
  readonly updates: number;
  readonly coldStartMs: number;
  readonly retainedHeapBytes: number | null;
  readonly p50Ms: number;
  readonly p99Ms: number;
  readonly minMs: number;
  readonly maxMs: number;
  readonly throughputPerSec: number;
  readonly verified: number;
  readonly environment: {
    readonly node: string;
    readonly v8: string;
    readonly os: string;
    readonly arch: string;
    readonly cpu: string;
  };
}

interface AdapterSummary {
  readonly adapter: string;
  readonly label: string;
  readonly model: string;
  readonly version: string;
  readonly rounds: readonly RoundReport[];
  readonly p50Ms: number;
  readonly p99Ms: number;
  readonly coldStartMs: number;
  readonly retainedHeapMiB: number | null;
  readonly throughputPerSec: number;
  readonly size: CompareSize;
}

function runCommand(command: string, args: string[], env: NodeJS.ProcessEnv, cwd = root): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} ${args.join(" ")} exited ${code}`)),
    );
  });
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function fmtMs(value: number): string {
  if (value >= 100) return `${value.toFixed(0)} ms`;
  if (value >= 10) return `${value.toFixed(1)} ms`;
  if (value >= 1) return `${value.toFixed(2)} ms`;
  return `${value.toFixed(3)} ms`;
}

function fmtKiB(bytes: number): string {
  if (bytes === 0) return "0 KiB";
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

function fmtMiB(mib: number | null): string {
  if (mib === null) return "n/a";
  return `${mib.toFixed(1)} MiB`;
}

if (!existsSync(join(compareDir, "node_modules"))) {
  console.log("Installing bench/compare dependencies...");
  await runCommand("npm", ["install", "--prefix", compareDir], process.env);
}

if (!existsSync(join(root, "dist/index.js"))) {
  console.log("Building dist/...");
  await runCommand("npm", ["run", "build"], process.env);
}

await rm(scratchDir, { recursive: true, force: true });
await mkdir(scratchDir, { recursive: true });
await mkdir(resultsDir, { recursive: true });

const sizes = await measureCompareSizes();
const tsxBin = join(root, "node_modules/.bin/tsx");
const summaries: AdapterSummary[] = [];

for (const adapter of ADAPTERS) {
  const rounds: RoundReport[] = [];
  for (let round = 1; round <= roundsRequested; round += 1) {
    const outPath = join(scratchDir, `${adapter}-r${round}.json`);
    console.log(`[compare] ${adapter} round ${round}/${roundsRequested} (${ROWS.toLocaleString()} rows)`);
    await runCommand(
      tsxBin,
      [join(compareDir, "run-round.ts"), adapter, String(round)],
      {
        ...process.env,
        NODE_OPTIONS: [process.env.NODE_OPTIONS, "--expose-gc"].filter(Boolean).join(" "),
        BANANADB_COMPARE_OUT: outPath,
      },
    );
    const parsed = JSON.parse(await readFile(outPath, "utf8")) as RoundReport;
    rounds.push(parsed);
  }

  const first = rounds[0]!;
  const heapValues = rounds
    .map((r) => r.retainedHeapBytes)
    .filter((v): v is number => v !== null);

  summaries.push({
    adapter,
    label: first.label,
    model: first.model,
    version: first.version,
    rounds,
    p50Ms: median(rounds.map((r) => r.p50Ms)),
    p99Ms: median(rounds.map((r) => r.p99Ms)),
    coldStartMs: median(rounds.map((r) => r.coldStartMs)),
    retainedHeapMiB: heapValues.length > 0 ? median(heapValues) / (1024 * 1024) : null,
    throughputPerSec: median(rounds.map((r) => r.throughputPerSec)),
    size: sizes[adapter]!,
  });
}

await rm(scratchDir, { recursive: true, force: true });

const env = summaries[0]!.rounds[0]!.environment;
const generatedAt = new Date().toISOString();

const jsonPayload = {
  generatedAt,
  rows: ROWS,
  limit: LIMIT,
  warmup: WARMUP,
  updatesPerRound: UPDATES,
  rounds: roundsRequested,
  environment: env,
  summaries,
};

await writeFile(
  join(resultsDir, "compare.json"),
  `${JSON.stringify(jsonPayload, null, 2)}\n`,
  "utf8",
);

const rowsMd = summaries
  .map((s) => {
    const label = s.adapter === "bananadb" ? `**${s.label}**` : s.label;
    const p50 = s.adapter === "bananadb" ? `**${fmtMs(s.p50Ms)}**` : fmtMs(s.p50Ms);
    const gzip = s.adapter === "bananadb" ? `**${fmtKiB(s.size.gzipBytes)}**` : fmtKiB(s.size.gzipBytes);
    return `| ${label} | ${s.version} | ${s.model} | ${p50} | ${fmtMs(s.p99Ms)} | ${fmtMs(s.coldStartMs)} | ${fmtMiB(s.retainedHeapMiB)} | ${gzip} |`;
  })
  .join("\n");

const perRoundMd = summaries
  .map((s) => {
    const rLines = s.rounds
      .map(
        (r) =>
          `| ${r.round} | ${fmtMs(r.p50Ms)} | ${fmtMs(r.p99Ms)} | ${fmtMs(r.coldStartMs)} | ${fmtMiB(r.retainedHeapBytes !== null ? r.retainedHeapBytes / (1024 * 1024) : null)} | ${Math.round(r.throughputPerSec)} |`,
      )
      .join("\n");
    return `### ${s.label} (${s.version})\n\n| Round | p50 | p99 | Cold start | Retained heap | Updates/s |\n| ---: | ---: | ---: | ---: | ---: | ---: |\n${rLines}`;
  })
  .join("\n\n");

const md = `# Library Comparison: Live Top-50 over ${ROWS.toLocaleString()} Rows

Generated ${generatedAt} by \`npm run bench:compare\`.

## Environment

| Field | Value |
| --- | --- |
| Node | ${env.node} (V8 ${env.v8}) |
| OS / arch | ${env.os} / ${env.arch} |
| CPU | ${env.cpu} |
| Dataset | ${ROWS.toLocaleString()} rows (50% \`status: "pending"\`, 1,000 duplicated amounts) |
| Query | \`status = "pending"\`, ordered by \`amount desc\`, \`limit ${LIMIT}\` |
| Rounds | ${roundsRequested} fresh OS processes per library (${WARMUP} warmup + ${UPDATES} timed updates each) |

## Summary (median of ${roundsRequested} rounds)

| Library | Version | Model | Update p50 | Update p99 | Cold start | Retained heap | Bundle (gzip) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
${rowsMd}

## Adapter notes

- **bananaDB**: built ESM entry (\`dist/index.js\`), bulk loaded in \`db.batch\`, subscribed via \`where({ status: "pending" }).orderBy("amount", "desc").limit(50).subscribe()\`.
- **Plain \`Map\` + full sort**: zero-dependency baseline storing rows in a \`Map\` and running \`filter + sort + slice(0, 50)\` on each update.
- **Plain \`Map\` + sorted array**: the same \`Map\` store with pending rows kept in an \`amount desc, id asc\` array, so each update removes and re-inserts one entry with binary search and a splice instead of re-sorting.
- **TinyBase**: \`createStore()\` loaded in \`store.transaction()\`, \`createQueries(store)\` with \`where("status", "pending")\`, subscribed via \`addResultTableListener\` reading \`getResultSortedRowIds("top50", "amount", true, 0, 50)\`.
- **LokiJS**: \`addCollection\` with \`indices: ["id", "amount"]\`, \`clone: false\`, \`disableMeta: true\`, plus persistent \`DynamicView\` (\`applyFind\` + \`applySortCriteria([["amount", true], ["id", false]])\`).
- **RxDB**: \`getRxStorageMemory()\` with compound index \`["status", "amount", "id"]\`, \`bulkInsert\` in 5,000-row chunks, subscribed via \`collection.find(...).$\` Observable. RxDB is asynchronous and includes JSON schema validation and replication primitives that bananaDB does not offer.
- **Dexie** is omitted because it targets IndexedDB persistence rather than synchronous in-memory queries.

Every adapter runs in its own fresh Node process with \`--expose-gc\`. Outside the timed interval, delivered top-50 snapshots are verified against an independent reference model. Bundle sizes are measured with \`esbuild --bundle --minify --format=esm --platform=browser --target=es2022\` and \`gzip -9\`.

## Per-round results

${perRoundMd}

## Reproduce

\`\`\`sh
npm run bench:compare
\`\`\`

Raw JSON: [bench/results/compare.json](results/compare.json).
`;

await writeFile(join(root, "bench/COMPARE.md"), md, "utf8");
console.log("\nWrote bench/COMPARE.md and bench/results/compare.json");
