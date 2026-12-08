import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runBrowserBundle } from "../support/chromium.js";

interface BrowserCheckResult {
  ok: boolean;
  checks: number;
  failures: string[];
}

function isBrowserCheckResult(value: unknown): value is BrowserCheckResult {
  if (typeof value !== "object" || value === null) return false;
  if (!("ok" in value) || typeof value.ok !== "boolean") return false;
  if (!("checks" in value) || typeof value.checks !== "number") return false;
  if (!("failures" in value) || !Array.isArray(value.failures)) return false;
  return value.failures.every((failure) => typeof failure === "string");
}

const root = fileURLToPath(new URL("../..", import.meta.url));

const result = await runBrowserBundle({
  entryPoint: join(root, "test/react/entry.ts"),
  resultKey: "__bananadbBrowser",
  label: "React test",
  validate(value) {
    if (!isBrowserCheckResult(value)) {
      throw new Error("React test published a malformed result");
    }
    if (!value.ok) {
      throw new Error(`React checks failed:\n${value.failures.join("\n")}`);
    }
    if (value.checks === 0) {
      throw new Error("React test ran no checks");
    }
    return value;
  },
});

console.log(`react: ${result.checks} checks passed in Chromium`);
