import { build } from "esbuild";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SizeInfo } from "./core/types.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const fsStub = join(root, "bench/core/empty-fs.ts");

async function bundleCore(): Promise<string> {
  const result = await build({
    entryPoints: [join(root, "src/index.ts")],
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    write: false,
    alias: { fs: fsStub },
  });
  return result.outputFiles[0]!.text;
}

async function bundleOffline(): Promise<string> {
  const result = await build({
    entryPoints: [join(root, "src/offline/index.ts")],
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    write: false,
    alias: { fs: fsStub },
  });
  return result.outputFiles[0]!.text;
}

async function bundleLoki(): Promise<string> {
  const result = await build({
    stdin: {
      contents: 'import Loki from "lokijs"; export default Loki;',
      resolveDir: root,
      sourcefile: "loki-size-entry.ts",
      loader: "ts",
    },
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    write: false,
    alias: { fs: fsStub },
  });
  return result.outputFiles[0]!.text;
}

function gzipBytes(code: string): number {
  return gzipSync(Buffer.from(code, "utf8"), { level: 9 }).byteLength;
}

// Core bananaDB is budgeted; every other implementation is an optional comparison
// entry and is reported separately (see bench/release-size.ts).
export async function measureSizes(): Promise<SizeInfo[]> {
  const core = await bundleCore();
  const offline = await bundleOffline();
  const loki = await bundleLoki();
  return [
    {
      implementation: "bananadb",
      minifiedBytes: Buffer.byteLength(core, "utf8"),
      gzipBytes: gzipBytes(core),
    },
    {
      implementation: "bananadb-offline",
      minifiedBytes: Buffer.byteLength(offline, "utf8"),
      gzipBytes: gzipBytes(offline),
    },
    {
      implementation: "lokijs",
      minifiedBytes: Buffer.byteLength(loki, "utf8"),
      gzipBytes: gzipBytes(loki),
    },
  ];
}
