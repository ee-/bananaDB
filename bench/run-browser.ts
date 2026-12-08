import { build } from "esbuild";
import { chromium, webkit, type Browser, type BrowserType } from "playwright";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { arch, cpus, platform, release } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startStaticServer } from "../scripts/support/static-server.js";
import type { BenchSuiteResult } from "./core/types.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const resultsDirectory = join(root, "bench/results");
const temporary = await mkdtemp(join(root, "bench/.tmp-"));
const fsStub = join(root, "bench/core/empty-fs.ts");
const hostEnvironment = {
  os: `${platform()} ${release()}`,
  arch: arch(),
  cpu: cpus()[0]?.model ?? "unknown",
  host: "same-host-sequential",
};
let server: Awaited<ReturnType<typeof startStaticServer>> | undefined;

async function runBrowser(
  browserType: BrowserType,
  name: string,
  url: string,
): Promise<{ result: BenchSuiteResult; version: string; userAgent: string }> {
  let browser: Browser | undefined;
  try {
    browser = await browserType.launch({ headless: true });
    const page = await browser.newPage();
    page.setDefaultTimeout(600_000);
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    await page.goto(url, { waitUntil: "load", timeout: 600_000 });
    const result = await page.evaluate(() => {
      const run = window.__bananaBench;
      if (run === undefined) throw new Error("Benchmark entry did not initialize");
      return run() as BenchSuiteResult;
    });
    const userAgent = await page.evaluate(() => navigator.userAgent);
    if (pageErrors.length > 0) {
      throw new Error(`${name} page errors:\n${pageErrors.join("\n")}`);
    }
    return { result, version: browser.version(), userAgent };
  } finally {
    await browser?.close().catch(() => {});
  }
}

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
  const url = `${server.url}/index.html`;

  const chrome = await runBrowser(chromium, "Chromium", url);
  const chromeResult = {
    ...chrome.result,
    meta: {
      ...chrome.result.meta,
      runtime: "chromium",
      versions: {
        ...chrome.result.meta.versions,
        chromium: chrome.version,
        playwright: "1.65.2",
      },
      environment: { ...hostEnvironment, userAgent: chrome.userAgent },
    },
  };
  await mkdir(resultsDirectory, { recursive: true });
  await writeFile(
    join(resultsDirectory, "v0.1-chrome.json"),
    `${JSON.stringify(chromeResult, null, 2)}\n`,
  );
  console.log(`bench browser: wrote ${join(resultsDirectory, "v0.1-chrome.json")}`);
  console.log(
    `bench browser: ${chromeResult.pointWorkloads.length} point cases, validation checks ${chromeResult.meta.validation.checks}`,
  );

  await rm(join(resultsDirectory, "v0.1-webkit.json"), { force: true });
  try {
    const webkitRun = await runBrowser(webkit, "WebKit", url);
    const webkitResult = {
      ...webkitRun.result,
      meta: {
        ...webkitRun.result.meta,
        runtime: "webkit",
        versions: {
          ...webkitRun.result.meta.versions,
          webkit: webkitRun.version,
          playwright: "1.65.2",
        },
        environment: { ...hostEnvironment, userAgent: webkitRun.userAgent },
      },
    };
    await writeFile(
      join(resultsDirectory, "v0.1-webkit.json"),
      `${JSON.stringify(webkitResult, null, 2)}\n`,
    );
    await writeFile(
      join(resultsDirectory, "gaps.json"),
      `${JSON.stringify({ attempted: true, webkit: { available: true } }, null, 2)}\n`,
    );
    console.log("bench browser: wrote WebKit results");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const reason = message.split("\n")[0] ?? message;
    await writeFile(
      join(resultsDirectory, "gaps.json"),
      `${JSON.stringify({ attempted: true, webkit: { available: false, reason } }, null, 2)}\n`,
    );
    console.log(`bench browser: WebKit measurement gap: ${reason}`);
  }
} finally {
  await server?.close().catch(() => {});
  await rm(temporary, { recursive: true, force: true });
}
