import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startStaticServer } from "../support/static-server.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
  version: string;
};

const server = await startStaticServer(join(root, "demo"));
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  await page.goto(`${server.url}/`, { waitUntil: "load" });
  await page.waitForFunction(
    () => document.body.dataset.demoState === "ready",
    undefined,
    { timeout: 15_000 },
  );

  await page.selectOption("#rows", "10000");
  await page.waitForFunction(
    () => {
      const rows = document.querySelector<HTMLElement>("#settings-rows");
      return (
        document.body.dataset.demoState === "ready" &&
        rows?.textContent?.trim() === "10,000"
      );
    },
    undefined,
    { timeout: 15_000 },
  );

  const version = (await page.textContent("#version"))?.trim() ?? "";
  assert.ok(
    version.includes(pkg.version),
    `version label ${JSON.stringify(version)} does not include ${pkg.version}`,
  );

  await page.click("#toggle");
  await page.waitForFunction(
    () => {
      const last = document.querySelector("#last-update")?.textContent ?? "";
      const rows = document.querySelectorAll("#leaderboard tbody tr").length;
      return rows > 0 && /^\d+\.\d{3} ms$/.test(last);
    },
    undefined,
    { timeout: 10_000 },
  );
  await page.waitForFunction(
    () => document.body.dataset.demoState === "running",
    undefined,
    { timeout: 5_000 },
  );

  const lastUpdate = (await page.textContent("#last-update"))?.trim() ?? "";
  const rolling = (await page.textContent("#p50"))?.trim() ?? "";
  assert.match(lastUpdate, /^\d+\.\d{3} ms$/);
  assert.match(rolling, /^\d+\.\d{3} ms$/);

  const topRows = await page.locator("#leaderboard tbody tr").count();
  assert.ok(topRows > 0, "top-K table is empty while running");

  const settings = {
    rows: (await page.textContent("#settings-rows"))?.trim(),
    rate: (await page.textContent("#settings-rate"))?.trim(),
    limit: (await page.textContent("#settings-limit"))?.trim(),
    userAgent: (await page.textContent("#user-agent"))?.trim(),
  };
  assert.equal(settings.rows, "10,000");
  assert.match(settings.rate ?? "", /^\d+ updates\/s$/);
  assert.match(settings.limit ?? "", /^\d+$/);
  assert.ok(
    (settings.userAgent ?? "").includes("Chrome"),
    `user agent label ${JSON.stringify(settings.userAgent)} does not name a Chromium browser`,
  );

  await page.click("#toggle");
  await page.waitForFunction(
    () => document.body.dataset.demoState === "paused",
    undefined,
    { timeout: 5_000 },
  );
  assert.equal((await page.textContent("#toggle"))?.trim(), "Start");
  const pausedCount = (await page.textContent("#updates"))?.trim() ?? "";
  await page.waitForTimeout(350);
  assert.equal(
    (await page.textContent("#updates"))?.trim(),
    pausedCount,
    "updates kept running after pause",
  );

  const bodyText = (await page.textContent("body")) ?? "";
  assert.ok(!bodyText.includes("\u2014"), "demo copy contains an em dash");
  assert.deepEqual(pageErrors, [], "page errors while running the demo");
  assert.deepEqual(consoleErrors, [], "console errors while running the demo");

  console.log(
    `demo: bananaDB ${pkg.version}, ${settings.rows} rows, ${settings.limit} top rows, ` +
      `${settings.rate}, last ${lastUpdate}, p50 ${rolling}`,
  );
} finally {
  await browser.close().catch(() => {});
  await server.close().catch(() => {});
}
