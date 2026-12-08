import type { RowDelta, RowMap } from "./internal.js";
import { hasField } from "./order.js";
import type { Key, Row, Scalar } from "./types.js";

type Bucket = number | number[];

interface IndexNode extends Map<Scalar, IndexNode | Bucket> {}

export const equalityIndexStats = {
  builds: 0,
  rebuilds: 0,
  indexedQueries: 0,
  lastDepth: 0,
};

export function resetEqualityIndexStats(): void {
  equalityIndexStats.builds = 0;
  equalityIndexStats.rebuilds = 0;
  equalityIndexStats.indexedQueries = 0;
  equalityIndexStats.lastDepth = 0;
}

let equalityIndexEnabled = true;

export function setEqualityIndexEnabled(enabled: boolean): void {
  if (typeof enabled !== "boolean") {
    throw new Error("Equality index switch must be a boolean");
  }
  equalityIndexEnabled = enabled;
}

export function isEqualityIndexEnabled(): boolean {
  return equalityIndexEnabled;
}

function sameFields(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function sameTuple(a: readonly Scalar[] | undefined, b: readonly Scalar[] | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function insertPosition(bucket: Bucket | undefined, position: number): Bucket {
  if (bucket === undefined) return position;
  if (typeof bucket === "number") {
    return bucket < position ? [bucket, position] : [position, bucket];
  }
  let low = 0;
  let high = bucket.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (bucket[middle]! < position) low = middle + 1;
    else high = middle;
  }
  bucket.splice(low, 0, position);
  return bucket;
}

function findPosition(
  bucket: Bucket,
  key: Key,
  order: readonly (Key | undefined)[],
): number {
  if (typeof bucket === "number") {
    return order[bucket] === key ? bucket : -1;
  }
  for (const position of bucket) {
    if (order[position] === key) return position;
  }
  return -1;
}

function removePosition(node: IndexNode, value: Scalar, position: number): void {
  const bucket = node.get(value);
  if (bucket === undefined || bucket instanceof Map) return;
  if (typeof bucket === "number") {
    node.delete(value);
    return;
  }
  const index = bucket.indexOf(position);
  if (index < 0) return;
  bucket.splice(index, 1);
  if (bucket.length === 0) node.delete(value);
  else if (bucket.length === 1) node.set(value, bucket[0]!);
}

function collect(node: IndexNode, positions: number[]): void {
  for (const value of node.values()) {
    if (value instanceof Map) {
      collect(value as IndexNode, positions);
    } else if (typeof value === "number") {
      positions.push(value);
    } else {
      for (const position of value) positions.push(position);
    }
  }
}

class EqualityIndex {
  readonly fields: readonly string[];
  readonly #root: IndexNode = new Map();
  #partial = 0;

  constructor(fields: readonly string[], order: readonly (Key | undefined)[], rows: RowMap) {
    this.fields = [...fields];
    this.rebuild(order, rows);
  }

  matchDepth(conditions: ReadonlyMap<string, Scalar>): number {
    let depth = 0;
    while (depth < this.fields.length && conditions.has(this.fields[depth]!)) {
      depth += 1;
    }
    return depth;
  }

  /** A prefix walk is complete only when every row with the leading field has all fields. */
  isUsable(depth: number): boolean {
    return depth === this.fields.length || this.#partial === 0;
  }

  rebuild(order: readonly (Key | undefined)[], rows: RowMap): void {
    this.#root.clear();
    this.#partial = 0;
    for (let position = 0; position < order.length; position += 1) {
      const key = order[position];
      if (key === undefined) continue;
      const row = rows.get(key);
      if (row !== undefined) this.#insertRow(row, position);
    }
  }

  insert(row: Row, position: number): void {
    this.#insertRow(row, position);
  }

  update(
    key: Key,
    before: Row | undefined,
    after: Row | undefined,
    order: readonly (Key | undefined)[],
  ): void {
    const beforeValues = before === undefined ? undefined : this.#tuple(before);
    const afterValues = after === undefined ? undefined : this.#tuple(after);
    if (before !== undefined && this.#isPartial(before)) this.#partial -= 1;
    if (after !== undefined && this.#isPartial(after)) this.#partial += 1;
    if (sameTuple(beforeValues, afterValues)) return;
    let position = -1;
    if (beforeValues !== undefined) position = this.#removeValues(beforeValues, key, order);
    if (afterValues !== undefined) {
      // Rare: a row gains an indexed field after insertion, so no bucket holds
      // its position. The key is still in the shared order array.
      if (position < 0) position = this.#findKey(order, key);
      if (position >= 0) this.#insertValues(afterValues, position);
    }
  }

  remove(
    key: Key,
    before: Row | undefined,
    order: readonly (Key | undefined)[],
  ): number {
    if (before === undefined) return -1;
    if (this.#isPartial(before)) this.#partial -= 1;
    const values = this.#tuple(before);
    return values === undefined ? -1 : this.#removeValues(values, key, order);
  }

  select(conditions: ReadonlyMap<string, Scalar>, depth: number): number[] {
    let node: IndexNode | Bucket | undefined = this.#root;
    for (let index = 0; index < depth; index += 1) {
      if (!(node instanceof Map)) return [];
      node = node.get(conditions.get(this.fields[index]!)!);
      if (node === undefined) return [];
    }
    if (node instanceof Map) {
      const positions: number[] = [];
      collect(node, positions);
      positions.sort((a, b) => a - b);
      return positions;
    }
    return typeof node === "number" ? [node] : [...node];
  }

  #tuple(row: Row): Scalar[] | undefined {
    const values: Scalar[] = [];
    for (const field of this.fields) {
      if (!hasField(row, field)) return undefined;
      values.push(row[field]!);
    }
    return values;
  }

  #insertRow(row: Row, position: number): void {
    const values = this.#tuple(row);
    if (values !== undefined) this.#insertValues(values, position);
    else if (this.#isPartial(row)) this.#partial += 1;
  }

  #isPartial(row: Row): boolean {
    return this.fields.length > 1
      && hasField(row, this.fields[0]!)
      && this.#tuple(row) === undefined;
  }

  #insertValues(values: readonly Scalar[], position: number): void {
    let node = this.#root;
    for (let index = 0; index < values.length - 1; index += 1) {
      const value = values[index]!;
      const child = node.get(value);
      if (child instanceof Map) {
        node = child as IndexNode;
      } else {
        const created: IndexNode = new Map();
        node.set(value, created);
        node = created;
      }
    }
    const leaf = values[values.length - 1]!;
    const bucket = node.get(leaf);
    node.set(leaf, insertPosition(bucket instanceof Map ? undefined : bucket, position));
  }

  #removeValues(
    values: readonly Scalar[],
    key: Key,
    order: readonly (Key | undefined)[],
  ): number {
    const path: Array<{ readonly node: IndexNode; readonly value: Scalar }> = [];
    let node = this.#root;
    for (let index = 0; index < values.length - 1; index += 1) {
      const value = values[index]!;
      const child = node.get(value);
      if (!(child instanceof Map)) return -1;
      path.push({ node, value });
      node = child as IndexNode;
    }
    const leaf = values[values.length - 1]!;
    const bucket = node.get(leaf);
    if (bucket === undefined || bucket instanceof Map) return -1;
    const position = findPosition(bucket, key, order);
    if (position < 0) return -1;
    removePosition(node, leaf, position);
    let current = node;
    for (let index = path.length - 1; index >= 0; index -= 1) {
      if (current.size !== 0) break;
      const parent = path[index]!;
      parent.node.delete(parent.value);
      current = parent.node;
    }
    return position;
  }

  #findKey(order: readonly (Key | undefined)[], key: Key): number {
    for (let position = order.length - 1; position >= 0; position -= 1) {
      if (order[position] === key) return position;
    }
    return -1;
  }
}

/**
 * The equality indexes declared on one collection. One shared order array
 * mirrors Map insertion order; a bucket keeps positions, so selecting a prefix
 * and sorting by position reproduces a full scan exactly.
 */
export class EqualityIndexSet {
  #order: Array<Key | undefined> | undefined;
  readonly #indexes: EqualityIndex[] = [];

  create(fields: readonly string[], rows: RowMap): void {
    if (this.#indexes.some((index) => sameFields(index.fields, fields))) return;
    if (this.#order === undefined) this.#order = [...rows.keys()];
    this.#indexes.push(new EqualityIndex(fields, this.#order, rows));
    equalityIndexStats.builds += 1;
  }

  /** Declared field lists in creation order, as plain copies. */
  describe(): readonly (readonly string[])[] {
    return this.#indexes.map((index) => [...index.fields]);
  }

  select(conditions: readonly (readonly [string, Scalar])[]): readonly Key[] | undefined {
    const order = this.#order;
    if (order === undefined) return undefined;
    const lookup = new Map<string, Scalar>();
    for (const [field, value] of conditions) lookup.set(field, value);
    let best: EqualityIndex | undefined;
    let bestDepth = 0;
    for (const index of this.#indexes) {
      const depth = index.matchDepth(lookup);
      if (depth > bestDepth && index.isUsable(depth)) {
        best = index;
        bestDepth = depth;
      }
    }
    if (best === undefined) return undefined;
    equalityIndexStats.lastDepth = bestDepth;
    const positions = best.select(lookup, bestDepth);
    const keys: Key[] = [];
    for (const position of positions) {
      const key = order[position];
      if (key !== undefined) keys.push(key);
    }
    return keys;
  }

  apply(
    changes: ReadonlyMap<Key, RowDelta>,
    rows: RowMap,
    moved: boolean,
  ): void {
    const order = this.#order;
    if (order === undefined) return;
    if (moved) {
      this.#rebuild(rows);
      return;
    }
    for (const [key, delta] of changes) {
      if (delta.before === undefined) {
        if (delta.after !== undefined) {
          const position = order.length;
          order.push(key);
          for (const index of this.#indexes) index.insert(delta.after, position);
        }
      } else if (delta.after === undefined) {
        let position = -1;
        for (const index of this.#indexes) {
          const found = index.remove(key, delta.before, order);
          if (found >= 0 && position < 0) position = found;
        }
        if (position >= 0) order[position] = undefined;
      } else {
        for (const index of this.#indexes) {
          index.update(key, delta.before, delta.after, order);
        }
      }
    }
    // An unindexed row's delete leaves its position live; rebuild before the
    // position array can grow without bound.
    if (order.length > rows.size * 2) this.#rebuild(rows);
  }

  #rebuild(rows: RowMap): void {
    const order: Array<Key | undefined> = [...rows.keys()];
    this.#order = order;
    for (const index of this.#indexes) index.rebuild(order, rows);
    equalityIndexStats.rebuilds += 1;
  }
}
