import { build } from "esbuild";
import { chromium, type Page } from "playwright";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startStaticServer } from "../scripts/support/static-server.js";
import type { BenchSuiteResult, ScaleConfig } from "./core/types.js";
import type { RetainedScale } from "./core/retained.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const fsStub = join(root, "bench/core/empty-fs.ts");
const CHROME_STABLE_APP = "/Applications/Google Chrome.app";

export interface BrowserRoundResult extends BenchSuiteResult {
readonly retained: RetainedScale[];
}

// Runs one full browser bench suite. `channel` "chrome" uses installed Google
// Chrome Stable (fails loudly if missing); undefined uses Playwright's bundled Chromium.
// Callers (bench/release.ts) start one process per round, so JIT and page
// state are never shared across rounds.
export async function runBrowserRound(
scales: ScaleConfig[] | undefined,
options: { channel?: string; retainedRows?: number[]; environment?: Record<string, string> } = {},
): Promise<BrowserRoundResult> {
  const temporary = await mkdtemp(join(tmpdir(), "bananadb-bench-round-"));
  let server: Awaited<ReturnType<typeof startStaticServer>> | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    await build({
      entryPoints: [join(root, "bench/browser-entry.ts")],
      bundle: true,
      format: "esm",
      platform: "browser",
      target: ["es2022"],
      outfile: join(temporary, "bench.js"),
      alias: { fs: fsStub },
    });
    await writeFile(
      join(temporary, "index.html"),
      '<!doctype html><html><body><script type="module" src="/bench.js"></script></body></html>',
    );
    server = await startStaticServer(temporary);
    if (options.channel === "chrome" && !existsSync(CHROME_STABLE_APP)) {
      throw new Error(`Google Chrome Stable not found at ${CHROME_STABLE_APP}; set BANANADB_RELEASE_BROWSER_CHANNEL to use another channel`);
    }
    browser = await chromium.launch({
      headless: true,
      ...(options.channel === undefined ? {} : { channel: options.channel }),
    });
    const browserVersion = browser.version();
    const page = await browser.newPage();
    page.setDefaultTimeout(600_000);
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    await page.goto(`${server.url}/index.html`, { waitUntil: "load", timeout: 600_000 });
    const result = (await page.evaluate(
      (requested) => {
        const run = window.__bananaBench;
        if (run === undefined) throw new Error("Benchmark entry did not initialize");
        return run(requested ?? undefined) as BenchSuiteResult;
      },
      scales ?? null,
    )) as BenchSuiteResult;
    if (pageErrors.length > 0) throw new Error(`page errors:\n${pageErrors.join("\n")}`);
    const retained: RetainedScale[] = [];
    for (const rows of options.retainedRows ?? []) {
      retained.push(await measureBrowserRetained(page, rows));
    }
    return {
      ...result,
      meta: {
        ...result.meta,
        environment: {
          ...(options.environment ?? {}),
          ...result.meta.environment,
          browser: `${options.channel ?? "chromium"} ${browserVersion}`,
        },
      },
      retained,
    };
  } finally {
    await browser?.close().catch(() => {});
    await server?.close().catch(() => {});
    await rm(temporary, { recursive: true, force: true });
  }
}

// Retained bananaDB heap in the page: forced GC via CDP before and while the loaded store is
// still referenced by the page. Runtime.getHeapUsage.usedSize is the live JS heap.
async function measureBrowserRetained(page: Page, rows: number): Promise<RetainedScale> {
const cdp = await page.context().newCDPSession(page);
const used = async (): Promise<number> => {
await cdp.send("HeapProfiler.collectGarbage");
await cdp.send("HeapProfiler.collectGarbage");
return ((await cdp.send("Runtime.getHeapUsage")) as { usedSize: number }).usedSize;
};
try {
await page.evaluate(() => window.__bananaBenchRetainedRelease?.());
const baselineBytes = await used();
await page.evaluate((count) => {
const build = window.__bananaBenchRetainedBuild;
if (build === undefined) throw new Error("retained entry missing");
build(count);
}, rows);
const loadedBytes = await used();
await page.evaluate(() => window.__bananaBenchRetainedRelease?.());
return {
scale: rows,
baselineBytes,
loadedBytes,
retainedBytes: loadedBytes - baselineBytes,
method: "cdp-heapUsage-forced-gc",
};
} finally {
await cdp.detach().catch(() => {});
}
}
