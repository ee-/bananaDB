import {
  createDb,
  type Collection,
  type Key,
  type Query,
  type Scalar,
} from "../../src/index.js";
import { setRangeIndexEnabled } from "../../src/range-index.js";
import { resetTopKStats, topKStats } from "../../src/top-k.js";
import { ModelCollection, type RangeQuerySpec, type RangeRow } from "./range.js";
import { SeededRandom } from "./run.js";

type Any = any;

export const TOP_K_SEEDS: readonly number[] = [15, 20261205];
export const TOP_K_STEPS = 180;

const COLLECTION = "orders";

interface WatchDefinition {
  readonly name: string;
  readonly spec: RangeQuerySpec;
}

const WATCH_DEFINITIONS: readonly WatchDefinition[] = [
  {
    name: "pending-desc-5",
    spec: {
      collection: COLLECTION,
      wheres: [{ status: "pending" }],
      ranges: [],
      order: { field: "amount", direction: "desc" },
      limit: 5,
    },
  },
  {
    name: "all-asc-4",
    spec: {
      collection: COLLECTION,
      wheres: [{}],
      ranges: [],
      order: { field: "amount", direction: "asc" },
      limit: 4,
    },
  },
  {
    name: "pending-range-asc-4",
    spec: {
      collection: COLLECTION,
      wheres: [{ status: "pending" }],
      ranges: [{ field: "amount", bounds: { gte: 1, lte: 4 } }],
      order: { field: "amount", direction: "asc" },
      limit: 4,
    },
  },
  {
    name: "all-desc-6",
    spec: {
      collection: COLLECTION,
      wheres: [{}],
      ranges: [],
      order: { field: "amount", direction: "desc" },
      limit: 6,
    },
  },
  {
    name: "pending-range-desc-3",
    spec: {
      collection: COLLECTION,
      wheres: [{ status: "pending" }],
      ranges: [{ field: "amount", bounds: { gte: 2, lte: 8 } }],
      order: { field: "amount", direction: "desc" },
      limit: 3,
    },
  },
];

type WriteOp =
  | { readonly kind: "insert"; readonly record: unknown }
  | { readonly kind: "update"; readonly id: unknown; readonly patch: unknown }
  | { readonly kind: "delete"; readonly id: unknown }
  | { readonly kind: "throw"; readonly message: string };

interface Step {
  readonly direct?: WriteOp;
  readonly batch?: readonly WriteOp[];
}

interface Outcome {
  readonly threw: boolean;
  readonly value?: unknown;
}

interface Delivery {
  readonly rows: unknown;
  readonly reexec: unknown;
}

interface Watch {
  readonly definition: WatchDefinition;
  readonly query: Query<RangeRow>;
  readonly deliveries: Delivery[];
  readonly errors: unknown[];
}

export interface TopKDifferentialSummary {
  readonly seed: number;
  readonly steps: number;
  readonly notifications: number;
  readonly rebuilds: number;
  readonly fallbacks: number;
  readonly aborts: number;
  readonly noops: number;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) {
    return false;
  }
  const leftArray = Array.isArray(a);
  if (leftArray !== Array.isArray(b)) return false;
  if (leftArray) {
    const left = a as unknown[];
    const right = b as unknown[];
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (!deepEqual(left[index], right[index])) return false;
    }
    return true;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const leftKeys = Object.keys(left);
  if (leftKeys.length !== Object.keys(right).length) return false;
  for (const key of leftKeys) {
    if (
      !Object.prototype.hasOwnProperty.call(right, key) ||
      !deepEqual(left[key], right[key])
    ) {
      return false;
    }
  }
  return true;
}

function capture(fn: () => unknown): Outcome {
  try {
    return { threw: false, value: fn() };
  } catch {
    return { threw: true };
  }
}

function show(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function mismatch(
  seed: number,
  step: number,
  label: string,
  expected: unknown,
  actual: unknown,
): never {
  throw new Error(
    [
      "Top-K differential mismatch",
      `seed: ${seed}`,
      `step: ${step}`,
      label,
      `expected: ${show(expected)}`,
      `actual: ${show(actual)}`,
    ].join("\n"),
  );
}

function same(
  seed: number,
  step: number,
  label: string,
  expected: unknown,
  actual: unknown,
): void {
  if (!deepEqual(expected, actual)) {
    mismatch(seed, step, label, expected, actual);
  }
}

function applyWrite(target: Any, op: WriteOp): unknown {
  switch (op.kind) {
    case "insert":
      return target.insert(op.record);
    case "update":
      return target.update(op.id, op.patch);
    case "delete":
      return target.delete(op.id);
    case "throw":
      throw new Error(op.message);
  }
}

function buildQuery(collection: Collection<RangeRow>, spec: RangeQuerySpec): Query<RangeRow> {
  let query = collection.where(spec.wheres[0] ?? {});
  for (let index = 1; index < spec.wheres.length; index += 1) {
    query = query.where(spec.wheres[index]!);
  }
  for (const range of spec.ranges) {
    query = query.range(range.field, range.bounds);
  }
  if (spec.order !== undefined) {
    query = query.orderBy(spec.order.field, spec.order.direction);
  }
  if (spec.limit !== undefined) {
    query = query.limit(spec.limit);
  }
  return query;
}

function modelQuery(model: ModelCollection, spec: RangeQuerySpec): RangeRow[] {
  return model.query(spec);
}

function applyModelDirect(model: ModelCollection, op: WriteOp): Outcome {
  return capture(() => applyWrite(model, op));
}

function applyModelBatch(model: ModelCollection, ops: readonly WriteOp[]): Outcome {
  const snapshot = model.rows.slice();
  const outcome = capture(() => {
    for (const op of ops) applyWrite(model, op);
    return "ok";
  });
  if (outcome.threw) model.rows = snapshot;
  return outcome;
}

function applyActualDirect(collection: Collection<RangeRow>, op: WriteOp): Outcome {
  return capture(() => applyWrite(collection, op));
}

function makeInitialRows(): RangeRow[] {
  const rows: RangeRow[] = [];
  for (let index = 0; index < 24; index += 1) {
    const id: Key = index % 3 === 0 ? index : `o${index}`;
    const row: RangeRow = {
      id,
      status: index % 2 === 0 ? "pending" : "done",
      amount: (index * 7) % 5,
    };
    if (index % 4 === 0) row.note = null;
    else if (index % 4 === 1) row.note = `n${index % 3}`;
    rows.push(row);
  }
  return rows;
}

function makeRecord(rng: SeededRandom, id: Key): RangeRow {
  const record: RangeRow = {
    id,
    status: rng.pick(["pending", "done"]),
    amount: rng.int(0, 9),
  };
  if (rng.chance(0.4)) {
    record.note = rng.chance(0.5) ? null : rng.pick(["n1", "n2"]);
  }
  return record;
}

function makePatch(rng: SeededRandom): Record<string, Scalar> {
  const patch: Record<string, Scalar> = {};
  if (rng.chance(0.8)) patch.status = rng.pick(["pending", "done"]);
  if (rng.chance(0.85)) patch.amount = rng.int(0, 9);
  if (rng.chance(0.3)) patch.note = rng.chance(0.5) ? null : "n1";
  return patch;
}

const IDS: readonly Key[] = ["a", "b", "c", "d", "e", "f", 1, 2, 3, 4, 5, 6, "o0", "o3"];

function makeOp(rng: SeededRandom): WriteOp {
  const roll = rng.int(0, 99);
  if (roll < 35) {
    return { kind: "insert", record: makeRecord(rng, rng.pick(IDS)) };
  }
  if (roll < 70) {
    return {
      kind: "update",
      id: rng.pick(IDS),
      patch: rng.chance(0.15) ? {} : makePatch(rng),
    };
  }
  return { kind: "delete", id: rng.pick(IDS) };
}

function makeBatch(rng: SeededRandom): WriteOp[] {
  const ops: WriteOp[] = [];
  const length = rng.int(0, 3);
  for (let index = 0; index < length; index += 1) {
    ops.push(makeOp(rng));
  }
  if (rng.chance(0.12)) ops.push({ kind: "throw", message: "generated abort" });
  return ops;
}

function specialSteps(): Step[] {
  const pendingId = "a";
  return [
    // Rank-K boundary ties: equal values enter only with a smaller key.
    { direct: { kind: "insert", record: { id: "o15", status: "pending", amount: 0 } } },
    { direct: { kind: "insert", record: { id: "o25", status: "pending", amount: 0 } } },
    { direct: { kind: "insert", record: { id: 8, status: "pending", amount: 3 } } },
    { direct: { kind: "insert", record: { id: "o9", status: "pending", amount: 3 } } },
    { direct: { kind: "insert", record: { id: "x", status: "pending", amount: 4 } } },
    { direct: { kind: "insert", record: { id: "y", status: "pending", amount: 0 } } },
    { direct: { kind: "insert", record: { id: 5, status: "pending", amount: 0 } } },
    { direct: { kind: "insert", record: { id: "o05", status: "pending", amount: 0 } } },
    { direct: { kind: "insert", record: { id: "o12", status: "pending", amount: 0 } } },
    { direct: { kind: "update", id: pendingId, patch: { amount: 9 } } },
    { direct: { kind: "delete", id: pendingId } },
    { direct: { kind: "insert", record: { id: "top", status: "pending", amount: 9 } } },
    {
      batch: [
        { kind: "update", id: "top", patch: { amount: 0 } },
        { kind: "insert", record: { id: "batch-top", status: "pending", amount: 9 } },
      ],
    },
    {
      batch: [
        { kind: "insert", record: { id: "tmp", status: "pending", amount: 9 } },
        { kind: "delete", id: "tmp" },
      ],
    },
    {
      batch: [
        { kind: "update", id: "batch-top", patch: { amount: 4 } },
        { kind: "throw", message: "scripted abort" },
      ],
    },
    {
      batch: [
        { kind: "insert", record: { id: "dup", status: "pending", amount: 5 } },
        { kind: "insert", record: { id: "dup", status: "pending", amount: 6 } },
      ],
    },
    {
      direct: { kind: "delete", id: "batch-top" },
    },
  ];
}

function generateSteps(seed: number): Step[] {
  const rng = new SeededRandom(seed);
  const steps = specialSteps();
  while (steps.length < TOP_K_STEPS) {
    steps.push(
      rng.chance(0.6)
        ? { batch: makeBatch(rng) }
        : { direct: makeOp(rng) },
    );
  }
  return steps;
}

export function runTopKDifferential(seed: number): TopKDifferentialSummary {
  resetTopKStats();
  setRangeIndexEnabled(true);
  const db = createDb();
  const orders = db.createCollection<RangeRow>(COLLECTION);
  const model = new ModelCollection();

  for (const row of makeInitialRows()) {
    orders.insert(row);
    model.insert(row);
  }

  const events: string[] = [];
  const watches: Watch[] = WATCH_DEFINITIONS.map((definition) => {
    const query = buildQuery(orders, definition.spec);
    const watch: Watch = { definition, query, deliveries: [], errors: [] };
    query.subscribe(
      (rows) => {
        watch.deliveries.push({ rows, reexec: query.exec() });
        events.push(definition.name);
      },
      (error) => watch.errors.push(error),
    );
    return watch;
  });

  for (const watch of watches) {
    const expected = modelQuery(model, watch.definition.spec);
    same(seed, -1, `${watch.definition.name} initial`, expected, watch.deliveries[0]!.rows);
    same(seed, -1, `${watch.definition.name} initial reexec`, expected, watch.deliveries[0]!.reexec);
  }
  events.length = 0;

  const steps = generateSteps(seed);
  let notifications = 0;
  let aborts = 0;
  let noops = 0;

  for (let step = 0; step < steps.length; step += 1) {
    const beforeResults = watches.map((watch) =>
      modelQuery(model, watch.definition.spec),
    );
    const beforeCounts = watches.map((watch) => watch.deliveries.length);
    const beforeEvents = events.length;
    const beforeRows = model.rows.slice();
    const subject = steps[step]!;

    let actual: Outcome;
    let expected: Outcome;
    if (subject.direct !== undefined) {
      actual = applyActualDirect(orders, subject.direct);
      expected = applyModelDirect(model, subject.direct);
    } else {
      const ops = subject.batch!;
      actual = capture(() =>
        db.batch((tx) => {
          for (const op of ops) {
            if (op.kind === "throw") throw new Error(op.message);
            applyWrite(tx.collection<RangeRow>(COLLECTION), op);
          }
          return "ok";
        }),
      );
      expected = applyModelBatch(model, ops);
    }

    same(seed, step, "outcome", expected, actual);
    if (actual.threw) aborts += 1;
    else if (deepEqual(beforeRows, model.rows)) noops += 1;

    same(
      seed,
      step,
      "stored rows",
      model.rows,
      orders.where({}).exec(),
    );

    const changed: string[] = [];
    for (let index = 0; index < watches.length; index += 1) {
      const watch = watches[index]!;
      const expectedRows = modelQuery(model, watch.definition.spec);
      setRangeIndexEnabled(false);
      const fullScanRows = watch.query.exec();
      setRangeIndexEnabled(true);
      same(seed, step, `${watch.definition.name} full scan`, expectedRows, fullScanRows);
      const changedResult = !deepEqual(expectedRows, beforeResults[index]!);
      if (changedResult) changed.push(watch.definition.name);
      if (watch.errors.length > 0) {
        mismatch(seed, step, `${watch.definition.name} errors`, [], watch.errors);
      }

      const newDeliveries = watch.deliveries.slice(beforeCounts[index]!);
      if (changedResult) {
        if (newDeliveries.length !== 1) {
          mismatch(
            seed,
            step,
            `${watch.definition.name} delivery count`,
            1,
            newDeliveries.length,
          );
        }
        const delivery = newDeliveries[0]!;
        same(seed, step, `${watch.definition.name} snapshot`, expectedRows, delivery.rows);
        same(seed, step, `${watch.definition.name} reexecution`, expectedRows, delivery.reexec);
        same(seed, step, `${watch.definition.name} current`, expectedRows, watch.query.exec());
      } else {
        if (newDeliveries.length !== 0) {
          mismatch(
            seed,
            step,
            `${watch.definition.name} unexpected delivery`,
            0,
            newDeliveries.length,
          );
        }
        const latest = watch.deliveries.at(-1);
        if (latest !== undefined) {
          same(seed, step, `${watch.definition.name} stable snapshot`, expectedRows, latest.rows);
        }
        same(seed, step, `${watch.definition.name} stable current`, expectedRows, watch.query.exec());
      }
    }

    same(
      seed,
      step,
      "notification order",
      changed,
      events.slice(beforeEvents),
    );
    notifications += events.length - beforeEvents;
  }

  setRangeIndexEnabled(false);
  const fallbackCounts = watches.map((watch) => watch.deliveries.length);
  const fallbackBefore = watches.map((watch) => modelQuery(model, watch.definition.spec));
  const fallbackEvents = events.length;
  orders.update("top", { amount: 7 });
  model.update("top", { amount: 7 });
  const fallbackChanged: string[] = [];
  for (let index = 0; index < watches.length; index += 1) {
    const watch = watches[index]!;
    const expectedRows = modelQuery(model, watch.definition.spec);
    const changedResult = !deepEqual(expectedRows, fallbackBefore[index]!);
    if (changedResult) fallbackChanged.push(watch.definition.name);
    const newDeliveries = watch.deliveries.slice(fallbackCounts[index]!);
    if (newDeliveries.length !== (changedResult ? 1 : 0)) {
      mismatch(
        seed,
        TOP_K_STEPS,
        `${watch.definition.name} fallback deliveries`,
        changedResult ? 1 : 0,
        newDeliveries.length,
      );
    }
    if (newDeliveries.length === 1) {
      same(seed, TOP_K_STEPS, `${watch.definition.name} fallback snapshot`, expectedRows, newDeliveries[0]!.rows);
      same(seed, TOP_K_STEPS, `${watch.definition.name} fallback reexecution`, expectedRows, newDeliveries[0]!.reexec);
    }
    same(seed, TOP_K_STEPS, `${watch.definition.name} fallback current`, expectedRows, watch.query.exec());
  }
  same(
    seed,
    TOP_K_STEPS,
    "fallback notification order",
    fallbackChanged,
    events.slice(fallbackEvents),
  );
  notifications += events.length - fallbackEvents;
  setRangeIndexEnabled(true);

  // Regression: a missing sort field must be detected even while the index is
  // disabled, so a later enabled update cannot drop that row from delivery.
  const regressionDb = createDb();
  const regressionOrders = regressionDb.createCollection<RangeRow>(COLLECTION);
  regressionOrders.insert({ id: "a", status: "pending", amount: 5 });
  regressionOrders.insert({ id: "b", status: "pending", amount: 4 });
  const regressionQuery = regressionOrders
    .where({ status: "pending" })
    .orderBy("amount", "asc")
    .limit(2);
  const regressionDeliveries: RangeRow[][] = [];
  const stopRegression = regressionQuery.subscribe((rows) => {
    regressionDeliveries.push(rows);
  });
  same(
    seed,
    TOP_K_STEPS + 1,
    "missing-field regression initial",
    regressionQuery.exec(),
    regressionDeliveries[0],
  );
  const regressionFallbacks = topKStats.fallbacks;

  setRangeIndexEnabled(false);
  try {
    regressionOrders.insert({ id: "missing", status: "pending" });
    same(
      seed,
      TOP_K_STEPS + 1,
      "missing-field regression insert",
      regressionQuery.exec(),
      regressionDeliveries.at(-1),
    );
    regressionOrders.update("missing", { note: "still missing" });
    same(
      seed,
      TOP_K_STEPS + 1,
      "missing-field regression update",
      regressionQuery.exec(),
      regressionDeliveries.at(-1),
    );
  } finally {
    setRangeIndexEnabled(true);
  }

  regressionOrders.update("a", { amount: 0 });
  same(
    seed,
    TOP_K_STEPS + 2,
    "missing-field regression enabled update",
    regressionQuery.exec(),
    regressionDeliveries.at(-1),
  );
  if (topKStats.fallbacks <= regressionFallbacks) {
    throw new Error("missing-field regression did not fall back");
  }
  stopRegression();

  const summary: TopKDifferentialSummary = {
    seed,
    steps: steps.length + 1,
    notifications,
    rebuilds: topKStats.rebuilds,
    fallbacks: topKStats.fallbacks,
    aborts,
    noops,
  };
  if (topKStats.plans < watches.length) {
    throw new Error(`expected ${watches.length} top-K plans, got ${topKStats.plans}`);
  }
  if (topKStats.rebuilds === 0) throw new Error("top-K path never rebuilt");
  if (topKStats.fallbacks === 0) throw new Error("forced fallback never ran");
  return summary;
}

export interface TopKBoundarySummary {
  readonly steps: number;
  readonly rebuilds: number;
  readonly skipped: number;
}

/**
 * Asserts rank-K boundary behavior against full re-execution while counting
 * cache rebuilds: below-K writes skip, entering/leaving/reordering rebuild.
 */
export function runTopKBoundaryProbe(seed: number): TopKBoundarySummary {
  resetTopKStats();
  setRangeIndexEnabled(true);
  let steps = 0;
  let skipped = 0;

  const check = (
    query: Query<RangeRow>,
    deliveries: RangeRow[][],
    label: string,
    write: () => void,
    expectRebuild: boolean,
  ): void => {
    const beforeRebuilds = topKStats.rebuilds;
    const beforeDeliveries = deliveries.length;
    write();
    steps += 1;
    const expected = expectRebuild ? 1 : 0;
    const rebuilds = topKStats.rebuilds - beforeRebuilds;
    if (rebuilds !== expected) {
      mismatch(seed, steps, `${label} rebuilds`, expected, rebuilds);
    }
    const delivered = deliveries.length - beforeDeliveries;
    if (delivered !== expected) {
      mismatch(seed, steps, `${label} deliveries`, expected, delivered);
    }
    same(seed, steps, `${label} current`, query.exec(), deliveries.at(-1));
    if (!expectRebuild) skipped += 1;
  };

  const descOrders = createDb().createCollection<RangeRow>(COLLECTION);
  for (const row of [
    { id: "b", status: "pending", amount: 10 },
    { id: 1, status: "pending", amount: 10 },
    { id: "a", status: "pending", amount: 10 },
    { id: "c", status: "pending", amount: 5 },
    { id: "d", status: "pending", amount: 1 },
    { id: "paid", status: "done", amount: 99 },
  ] as RangeRow[]) {
    descOrders.insert(row);
  }
  const descQuery = descOrders
    .where({ status: "pending" })
    .orderBy("amount", "desc")
    .limit(3);
  const descDeliveries: RangeRow[][] = [];
  const stopDesc = descQuery.subscribe((rows) => descDeliveries.push(rows));
  same(seed, 0, "desc initial", descQuery.exec(), descDeliveries[0]);

  check(descQuery, descDeliveries, "desc below value", () => {
    descOrders.update("c", { amount: 4 });
  }, false);
  check(descQuery, descDeliveries, "desc equal larger key", () => {
    descOrders.update("c", { amount: 10 });
  }, false);
  check(descQuery, descDeliveries, "desc equal smaller key", () => {
    descOrders.insert({ id: "0", status: "pending", amount: 10 });
  }, true);
  check(descQuery, descDeliveries, "desc cached leaves", () => {
    descOrders.update("a", { amount: 4 });
  }, true);
  check(descQuery, descDeliveries, "desc cached reorders", () => {
    descOrders.update("0", { amount: 11 });
  }, true);
  check(descQuery, descDeliveries, "desc above value", () => {
    descOrders.update("c", { amount: 11 });
  }, true);
  check(descQuery, descDeliveries, "desc equal numeric boundary", () => {
    descOrders.update("d", { amount: 10 });
  }, false);
  check(descQuery, descDeliveries, "desc cached delete", () => {
    descOrders.delete(1);
  }, true);
  stopDesc();

  const ascOrders = createDb().createCollection<RangeRow>(COLLECTION);
  for (const row of [
    { id: "c", status: "pending", amount: 3 },
    { id: "a", status: "pending", amount: 1 },
    { id: "b", status: "pending", amount: 1 },
    { id: 1, status: "pending", amount: 1 },
    { id: "d", status: "pending", amount: 5 },
  ] as RangeRow[]) {
    ascOrders.insert(row);
  }
  const ascQuery = ascOrders
    .where({ status: "pending" })
    .orderBy("amount", "asc")
    .limit(3);
  const ascDeliveries: RangeRow[][] = [];
  const stopAsc = ascQuery.subscribe((rows) => ascDeliveries.push(rows));
  same(seed, 0, "asc initial", ascQuery.exec(), ascDeliveries[0]);

  check(ascQuery, ascDeliveries, "asc below value", () => {
    ascOrders.update("d", { amount: 4 });
  }, false);
  check(ascQuery, ascDeliveries, "asc equal smaller key", () => {
    ascOrders.insert({ id: "a0", status: "pending", amount: 1 });
  }, true);
  check(ascQuery, ascDeliveries, "asc equal larger key", () => {
    ascOrders.insert({ id: "b1", status: "pending", amount: 1 });
  }, false);
  check(ascQuery, ascDeliveries, "asc cached leaves", () => {
    ascOrders.update("a", { amount: 9 });
  }, true);
  check(ascQuery, ascDeliveries, "asc non-cached below value", () => {
    ascOrders.update("a", { amount: 0 });
  }, true);
  check(ascQuery, ascDeliveries, "asc cached delete", () => {
    ascOrders.delete(1);
  }, true);
  check(ascQuery, ascDeliveries, "asc equal larger key boundary", () => {
    ascOrders.update("c", { amount: 1 });
  }, false);
  stopAsc();
  setRangeIndexEnabled(true);

  const rebuilds = topKStats.rebuilds;
  if (rebuilds !== steps - skipped) {
    throw new Error(`expected ${steps - skipped} rebuilds, got ${rebuilds}`);
  }
  return { steps, rebuilds, skipped };
}
