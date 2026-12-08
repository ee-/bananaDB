// Batch commit cost with a built range index, sweeping changed-row counts.
// Run after `npm run build`:
//   node --expose-gc bench/batch-index.mjs
//
// Two measurements per size:
//   maintenance  one applyDelta splice per changed row vs one rebuild pass
//   commit       end-to-end db.batch update+insert time with the index present
// The incremental/rebuild crossover is the threshold used by database.ts.
import { createDb } from "../dist/index.js";
import { RangeIndex } from "../dist/range-index.js";

const SIZES = [1000, 10000, 50000];
const BATCHES = [1, 4, 8, 16, 32, 64, 128, 256, 512, 1000, 1024, 2048, 4096, 8192];
const COMMIT_REPS = 3;

function repsFor(count) {
  return Math.max(3, Math.min(40, Math.round(2000 / count)));
}

function makeRows(count) {
  const rows = new Map();
  for (let id = 0; id < count; id += 1) {
    rows.set(id, { id, amount: (id * 2654435761) % 100000, status: "open" });
  }
  return rows;
}

function changedAmount(value) {
  return (value * 7 + 13) % 100000;
}

function targets(ids, count) {
  return Array.from({ length: count }, (_, index) =>
    ids[Math.floor((index * ids.length) / count)],
  );
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

function measureMaintenance(rows, ids) {
  const results = [];
  for (const count of BATCHES.filter((value) => value <= ids.length)) {
    const changed = targets(ids, count);
    const work = new Map(rows);
    const index = new RangeIndex("amount");
    index.ensureBuilt(work);

    // Keep splicing the live index, as commits do. The first rep warms V8.
    const splice = [];
    const reps = repsFor(count);
    for (let rep = 0; rep <= reps; rep += 1) {
      const after = changed.map((id) => ({
        ...work.get(id),
        amount: changedAmount(work.get(id).amount),
      }));
      const start = performance.now();
      for (let k = 0; k < count; k += 1) {
        const id = changed[k];
        const before = work.get(id);
        work.set(id, after[k]);
        index.applyDelta(id, before, after[k]);
      }
      if (rep > 0) splice.push(performance.now() - start);
    }

    // Rebuilding depends only on the committed rows, not on entry history.
    const rebuilt = new Map(rows);
    const rebuildIndex = new RangeIndex("amount");
    rebuildIndex.ensureBuilt(rebuilt);
    const rebuild = [];
    for (let rep = 0; rep <= reps; rep += 1) {
      const start = performance.now();
      rebuildIndex.rebuild(rebuilt);
      if (rep > 0) rebuild.push(performance.now() - start);
    }

    results.push({
      rows: rows.size,
      entries: rows.size,
      changed: count,
      spliceMs: median(splice),
      rebuildMs: median(rebuild),
    });
  }
  return results;
}

function measureCommit(rows, ids) {
  const results = [];
  const db = createDb();
  const table = db.createCollection("orders");
  db.batch((tx) => {
    const target = tx.collection("orders");
    for (const row of rows.values()) target.insert(row);
  });
  table.range("amount", { gte: 0 }).orderBy("amount", "asc").exec();
  let serial = 0;
  for (const count of BATCHES.filter((value) => value <= ids.length)) {
    const changed = targets(ids, count);
    const times = [];
    for (let rep = 0; rep <= COMMIT_REPS; rep += 1) {
      const amounts = changed.map((id) => changedAmount(rows.get(id).amount + rep));
      const start = performance.now();
      db.batch((tx) => {
        const target = tx.collection("orders");
        for (let k = 0; k < count; k += 1) {
          target.update(changed[k], { amount: amounts[k] });
        }
        for (let k = 0; k < count; k += 1) {
          target.insert({ id: `new-${serial}`, amount: 100000 + serial++ });
        }
      });
      if (rep > 0) times.push(performance.now() - start);
    }
    results.push({
      rows: rows.size,
      entries: rows.size,
      changed: count,
      commitMs: median(times),
    });
  }
  return results;
}

const maintenance = [];
const commits = [];
for (const size of SIZES) {
  const rows = makeRows(size);
  const ids = [...rows.keys()];
  maintenance.push(...measureMaintenance(rows, ids));
  commits.push(...measureCommit(rows, ids));
  if (global.gc) global.gc();
}

// Smallest batch where one rebuild is no worse than 1.25x the splice path at
// every index size large enough to commit that many rows.
const TOLERANCE = 1.25;
let threshold;
for (const count of BATCHES) {
  const sizes = maintenance.filter((row) => row.changed === count && row.rows >= count);
  if (sizes.length > 0 && sizes.every((row) => row.rebuildMs <= row.spliceMs * TOLERANCE)) {
    threshold = count;
    break;
  }
}

console.log(JSON.stringify({ maintenance, commits, threshold }, null, 2));

console.log("\n| rows | changed | splice ms | rebuild ms | commit ms |");
console.log("| ---: | ------: | --------: | ---------: | --------: |");
for (const row of maintenance) {
  const commit = commits.find((item) => item.rows === row.rows && item.changed === row.changed);
  console.log(
    `| ${row.rows} | ${row.changed} | ${row.spliceMs.toFixed(3)} | ` +
      `${row.rebuildMs.toFixed(3)} | ${commit.commitMs.toFixed(3)} |`,
  );
}
console.log(`\nRebuild threshold from this data: ${threshold} changed rows.`);
