# Recipes

The in-memory core has no persistence of its own. Two contexts lose their
JavaScript heap more often than a normal page, and both can use
`db.snapshot()` and `db.importSnapshot()` to carry state across the gap:

- [MV3 service worker](#mv3-service-worker): save after each write, restore
  after the worker wakes.
- [Web Worker](#web-worker): own one database in a worker and exchange query
  results or snapshots with the page.

Both recipes use the plain-data snapshot described in
[Snapshots](api.md#snapshots). The result survives `JSON.stringify`,
`structuredClone`, and `postMessage` without a custom serializer.

## MV3 service worker

Chrome stops an idle MV3 service worker, and every global value goes with it.
The worker is started again when an event arrives, which re-evaluates the
module. This recipe writes a snapshot to `chrome.storage.local` after every
committed batch and imports it before handling the event that woke the worker.

### Files

```text
manifest.json
popup.html
popup.js
src/service-worker.js
```

`manifest.json`:

```json
{
  "manifest_version": 3,
  "name": "bananaDB orders",
  "version": "1.0.0",
  "permissions": ["storage"],
  "background": {
    "service_worker": "service-worker.js",
    "type": "module"
  },
  "action": {
    "default_popup": "popup.html"
  }
}
```

`src/service-worker.js`:

```js
import { createDb } from "@ee-/bananadb";

const SNAPSHOT_KEY = "bananadb";
const db = createDb();

// The module runs again on every wake, so restore before any handler reads
// the database. importSnapshot requires an empty database.
const ready = (async () => {
  const stored = await chrome.storage.local.get(SNAPSHOT_KEY);
  const snapshot = stored[SNAPSHOT_KEY];
  if (snapshot) {
    db.importSnapshot(snapshot);
  } else {
    db.createCollection("orders");
  }
})();

// Serialize saves so an older snapshot cannot land after a newer one. Recover
// from a failed save so a later write can still be persisted.
let saving = Promise.resolve();
function persist() {
  saving = saving
    .catch(() => {})
    .then(() => chrome.storage.local.set({ [SNAPSHOT_KEY]: db.snapshot() }));
  return saving;
}

async function write(change) {
  db.batch(change);
  await persist();
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    await ready;
    if (message.type === "insert") {
      await write((tx) => tx.collection("orders").insert(message.order));
      return { ok: true };
    }
    if (message.type === "top") {
      return {
        rows: db
          .collection("orders")
          .where({})
          .orderBy("amount", "desc")
          .limit(message.limit ?? 3)
          .exec(),
      };
    }
    throw new Error(`Unknown message: ${message.type}`);
  })().then(
    (result) => sendResponse(result),
    (error) => sendResponse({ ok: false, error: String(error) }),
  );
  // Keep the message channel open until sendResponse runs.
  return true;
});
```

`popup.html`:

```html
<!doctype html>
<html>
  <body>
    <button id="add">Add random order</button>
    <p id="top"></p>
    <script src="popup.js" type="module"></script>
  </body>
</html>
```

`popup.js`:

```js
const top = document.getElementById("top");

async function render() {
  const response = await chrome.runtime.sendMessage({ type: "top", limit: 3 });
  top.textContent =
    response.ok === false
      ? response.error
      : response.rows.map((row) => `${row.id}: ${row.amount}`).join(", ");
}

document.getElementById("add").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({
    type: "insert",
    order: { id: crypto.randomUUID(), amount: Math.floor(Math.random() * 100) },
  });
  await render();
});

render();
```

### Build and load

Chrome cannot resolve a bare package specifier from an extension file, so
bundle the service worker with esbuild. The popup has no imports and can run
as written.

```sh
npm install @ee-/bananadb
npm install --save-dev esbuild
npx esbuild src/service-worker.js --bundle --format=esm --outfile=service-worker.js
```

Load the folder as an unpacked extension on `chrome://extensions`. Open the
popup, add an order, close the popup, wait for the worker to stop, then open
the popup again. The order is still there because the new worker imported the
saved snapshot.

### What survives suspension

Chrome stops an extension service worker after 30 seconds without an event or
an extension API call, and stops a single request that runs past 5 minutes.
An incoming event starts it again and re-evaluates the module. The `db` value
is therefore new and empty on every wake, which is why `ready` imports the
saved snapshot before any handler uses a collection.

MV3 service workers have no reliable shutdown callback. `runtime.onSuspend` is
delivered to event pages, not service workers, so there is no point at which a
handler can save during termination. This recipe saves after every write
instead. If the worker dies between `db.batch` and the `storage.local.set`
completing, that last commit is not in storage. `write()` awaits `persist()`
before the message returns, so acknowledge a write only after that await
resolves.

`chrome.storage.session` is memory-only. It survives worker restarts while the
browser stays open, but is cleared when the browser restarts or the extension
is reloaded or updated. `chrome.storage.local` survives those events. Use
`storage.local` for the durable copy. `importSnapshot` is initialization, not
a commit: after a restore, `db.version` starts at `0` and indexes must be
declared again with `collection.createIndex(fields)` if the app uses them.

### Storage limits

Chrome documents the default limits per storage area:

- `storage.local`: 10 MB in current Chrome (5 MB in Chrome 113 and earlier).
  The `unlimitedStorage` permission removes the cap. The extension must
  request it in the manifest.
- `storage.sync`: about 100 KB in total and 8 KB per item. A database snapshot
  of real records does not fit, so keep sync for small settings.
- `storage.session`: 10 MB in current Chrome (1 MB in Chrome 111 and earlier).

The snapshot is stored as a JSON value, so its cost is roughly the
uncompressed JSON byte size of every record. Each save rewrites the whole
value. A quota failure rejects `set`; the recipe returns that error to the
popup, keeps the committed in-memory state, and a later wake restores the last
successful save. `chrome.storage.local.getBytesInUse()` reports current usage
if the app needs to warn before the limit.

These figures are Chrome's. Firefox exposes the same storage areas under
`browser.storage`, with its own quotas and lifecycle rules. Check the target
browser before relying on a size or on service-worker behavior.

Sources: [Chrome storage API](https://developer.chrome.com/docs/extensions/reference/api/storage),
[extension service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle),
and the Chrome extensions discussion confirming that
[`runtime.onSuspend` is not supported by service workers](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/gX8RVBQpyEM).

## Web Worker

A dedicated worker owns one `Database`. The page sends plain message objects
for queries and writes and receives rows or snapshots. Query specs are data,
so no function crosses the boundary, and the page thread never runs the
database loops.

### Files

```text
index.html
src/page.js
src/db-worker.js
```

The build writes both bundles to `dist/`, so `page.js` and `db-worker.js` stay
siblings at runtime.

`src/db-worker.js`:

```js
import { createDb } from "@ee-/bananadb";

const db = createDb();
let opened = false;

self.onmessage = (event) => {
  const message = event.data;
  try {
    self.postMessage({ id: message.id, result: handle(message) });
  } catch (error) {
    self.postMessage({ id: message.id, error: String(error) });
  }
};

function handle(message) {
  if (message.type === "init") {
    if (opened) throw new Error("Worker is already initialized");
    if (message.snapshot) {
      db.importSnapshot(message.snapshot);
      opened = true;
      return {
        collections: message.snapshot.collections.map((entry) => entry.name),
      };
    }
    for (const name of message.collections) db.createCollection(name);
    opened = true;
    return { collections: message.collections };
  }

  if (!opened) throw new Error("Send an init message first");

  switch (message.type) {
    case "query": {
      let query = db.collection(message.collection).where(message.where ?? {});
      if (message.orderBy) {
        query = query.orderBy(message.orderBy[0], message.orderBy[1]);
      }
      if (message.limit !== undefined) query = query.limit(message.limit);
      return query.exec();
    }
    case "write":
      db.batch((tx) => {
        for (const op of message.ops) {
          const target = tx.collection(op.collection);
          if (op.op === "insert") target.insert(op.record);
          else if (op.op === "update") target.update(op.id, op.patch);
          else if (op.op === "delete") target.delete(op.id);
          else throw new Error(`Unknown op: ${op.op}`);
        }
      });
      return { version: db.version };
    case "snapshot":
      return db.snapshot();
    default:
      throw new Error(`Unknown message type: ${message.type}`);
  }
}
```

`src/page.js`:

```js
const worker = new Worker(new URL("./db-worker.js", import.meta.url), {
  type: "module",
});

let nextId = 1;
const pending = new Map();

worker.addEventListener("message", (event) => {
  const { id, result, error } = event.data;
  const request = pending.get(id);
  if (!request) return;
  pending.delete(id);
  if (error) request.reject(new Error(error));
  else request.resolve(result);
});

function call(message) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ ...message, id });
  });
}

// First run creates the schema. A later load restores a saved snapshot.
const saved = sessionStorage.getItem("orders-snapshot");
await call(
  saved
    ? { type: "init", snapshot: JSON.parse(saved) }
    : { type: "init", collections: ["orders"] },
);

await call({
  type: "write",
  ops: [
    { op: "insert", collection: "orders", record: { id: "o-1", amount: 42 } },
  ],
});

const top = await call({
  type: "query",
  collection: "orders",
  where: {},
  orderBy: ["amount", "desc"],
  limit: 3,
});

// Snapshots are plain data. structuredClone through postMessage and JSON both
// round-trip them without losing string or numeric keys.
const current = await call({ type: "snapshot" });
sessionStorage.setItem("orders-snapshot", JSON.stringify(current));
```

`index.html` loads the built page module:

```html
<!doctype html>
<html>
  <body>
    <script src="dist/page.js" type="module"></script>
  </body>
</html>
```

### Build and run

Both files have a bare package import, so bundle both. The output files stay
siblings, which keeps the worker URL in `page.js` correct:

```sh
npm install @ee-/bananadb
npm install --save-dev esbuild
npx esbuild src/page.js --bundle --format=esm --outfile=dist/page.js
npx esbuild src/db-worker.js --bundle --format=esm --outfile=dist/db-worker.js
```

Serve the folder over HTTP (workers do not load from `file://` in most
browsers) and open `index.html`. The page's first `init` creates the
collection, the write commits, and the snapshot is stored as plain JSON in
`sessionStorage`. On a reload, the same code sends that snapshot back with
`init` and the worker imports it.

### Notes

- One writer per worker. Every write goes through the same worker; do not
  create a second worker for the same data, because each worker has its own
  independent database.
- `postMessage` structured-clones the snapshot. The worker validates and
  copies it again during `importSnapshot`, so the two sides never share
  mutable row objects.
- The worker is terminated when the page closes and may be terminated earlier
  under memory pressure. It has no persistence of its own. Save a snapshot to
  IndexedDB, extension storage, or the server if the data must survive.
- The database is synchronous inside the worker. A large query blocks the
  worker but not the page, which stays responsive while awaiting `call`.
