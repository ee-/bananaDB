import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { act } from "react-dom/test-utils";
import { createDb, type Collection, type Database, type Key, type Query } from "../../src/index.js";
import { useLiveQuery } from "../../src/react.js";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
  var __bananadbBrowser: BrowserCheckResult | undefined;
}

interface Item {
  readonly id: Key;
  readonly qty: number;
}

interface BrowserCheckResult {
  ok: boolean;
  checks: number;
  failures: string[];
}

interface Mounted {
  readonly container: HTMLElement;
  readonly root: Root;
}

const failures: string[] = [];
let checks = 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function check(name: string, run: () => void): void {
  try {
    run();
    checks += 1;
  } catch (error) {
    failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function rowsText(container: HTMLElement): string {
  return [...container.querySelectorAll("li")].map((item) => item.textContent).join(",");
}

function Board({
  query,
  onRows,
}: {
  readonly query: Query<Item>;
  readonly onRows: (rows: Item[]) => void;
}) {
  const rows = useLiveQuery(query);
  onRows(rows);
  return createElement(
    "ul",
    null,
    rows.map((row) => createElement("li", { key: String(row.id) }, `${row.id}:${row.qty}`)),
  );
}

function mount(query: Query<Item>, onRows: (rows: Item[]) => void = () => {}): Mounted {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => {
    root.render(createElement(Board, { query, onRows }));
  });
  return { container, root };
}

function unmount(handle: Mounted): void {
  act(() => {
    handle.root.unmount();
  });
  handle.container.remove();
}

function tracked<T>(query: Query<T>): { readonly query: Query<T>; active(): number } {
  let active = 0;
  // Test double for the two Query members the hook uses, with a live subscription count.
  const facade = {
    exec: () => query.exec(),
    subscribe: (listener: (rows: T[]) => void, onError?: (error: unknown) => void) => {
      active += 1;
      const stop = query.subscribe(listener, onError);
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        active -= 1;
        stop();
      };
    },
  } as unknown as Query<T>;
  return { query: facade, active: () => active };
}

function seed(): { readonly db: Database; readonly items: Collection<Item> } {
  const db = createDb();
  const items = db.createCollection<Item>("items");
  items.insert({ id: "a", qty: 1 });
  items.insert({ id: "b", qty: 2 });
  return { db, items };
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

check("initial render", () => {
  const { items } = seed();
  const handle = mount(items.where({}).orderBy("id", "asc"));
  assert(rowsText(handle.container) === "a:1,b:2", `initial rows: ${rowsText(handle.container)}`);
  unmount(handle);
});

check("updates after writes", () => {
  const { items } = seed();
  const handle = mount(items.where({}).orderBy("id", "asc"));
  act(() => {
    items.insert({ id: "c", qty: 3 });
  });
  assert(rowsText(handle.container) === "a:1,b:2,c:3", `after insert: ${rowsText(handle.container)}`);
  act(() => {
    items.update("a", { qty: 5 });
  });
  assert(rowsText(handle.container) === "a:5,b:2,c:3", `after update: ${rowsText(handle.container)}`);
  act(() => {
    items.delete("b");
  });
  assert(rowsText(handle.container) === "a:5,c:3", `after delete: ${rowsText(handle.container)}`);
  unmount(handle);
});

check("unsubscribes on unmount", () => {
  const { items } = seed();
  const instrumented = tracked(items.where({}));
  const handle = mount(instrumented.query);
  assert(instrumented.active() === 1, `active before unmount: ${instrumented.active()}`);
  unmount(handle);
  assert(instrumented.active() === 0, `active after unmount: ${instrumented.active()}`);
  items.insert({ id: "after", qty: 9 });
  assert(instrumented.active() === 0, `active after write: ${instrumented.active()}`);
});

check("stable snapshot between renders", () => {
  const { items } = seed();
  const seen: Item[][] = [];
  const query = items.where({}).orderBy("id", "asc");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const onRows = (rows: Item[]) => seen.push(rows);
  act(() => {
    root.render(createElement(Board, { query, onRows }));
  });
  act(() => {
    root.render(createElement(Board, { query, onRows }));
  });
  const previous = seen.at(-2);
  const current = seen.at(-1);
  assert(previous !== undefined && current !== undefined, "component did not render twice");
  assert(previous === current, "snapshot reference changed between renders");
  unmount({ container, root });
});

check("server snapshot", () => {
  const { items } = seed();
  const instrumented = tracked(items.where({}).orderBy("id", "asc"));
  const html = renderToStaticMarkup(
    createElement(Board, { query: instrumented.query, onRows: () => {} }),
  );
  assert(html.includes("a:1") && html.includes("b:2"), `server html: ${html}`);
  assert(instrumented.active() === 0, `server render subscribed: ${instrumented.active()}`);
});

globalThis.__bananadbBrowser = {
  ok: failures.length === 0,
  checks,
  failures,
};
