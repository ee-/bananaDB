import { runBenchSuite } from "./core/run.js";
import { BananaStore } from "./core/implementations.js";
import { makeRows } from "./core/dataset.js";
import type { ScaleConfig } from "./core/types.js";

// Holds one loaded store so retained-memory measurement can see it while it is live.
let retainedStore: BananaStore | undefined;

window.__bananaBench = (scales?: ScaleConfig[]) =>
  runBenchSuite({
    runtime: "browser",
    versions: {},
    environment: {},
    ...(scales === undefined ? {} : { scales }),
  });

window.__bananaBenchRetainedBuild = (rows: number) => {
  const store = new BananaStore();
  for (const row of makeRows(rows)) store.insert(row);
  retainedStore = store;
};
window.__bananaBenchRetainedRelease = () => {
  retainedStore = undefined;
};
