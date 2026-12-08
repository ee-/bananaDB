import { build } from "esbuild";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { measureSizes } from "../size.js";

const compareDir = fileURLToPath(new URL(".", import.meta.url));
const root = fileURLToPath(new URL("../..", import.meta.url));
const fsStub = join(root, "bench/core/empty-fs.ts");

export interface CompareSize {
  readonly adapter: string;
  readonly minifiedBytes: number;
  readonly gzipBytes: number;
}

async function bundleEntry(contents: string, resolveDir: string, sourcefile: string): Promise<CompareSize & { codeLen: number }> {
  const result = await build({
    stdin: {
      contents,
      resolveDir,
      sourcefile,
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
  const code = result.outputFiles[0]!.text;
  const minifiedBytes = Buffer.byteLength(code, "utf8");
  const gzipBytes = gzipSync(Buffer.from(code, "utf8"), { level: 9 }).byteLength;
  return { adapter: sourcefile, minifiedBytes, gzipBytes, codeLen: minifiedBytes };
}

export async function measureCompareSizes(): Promise<Record<string, CompareSize>> {
  // Reuse the release measurement so every published core gzip is the same number.
  const banana = (await measureSizes()).find((entry) => entry.implementation === "bananadb")!;
  const tinybase = await bundleEntry(
    'import { createStore, createQueries } from "tinybase"; export { createStore, createQueries };',
    compareDir,
    "tinybase.ts",
  );
  const lokijs = await bundleEntry(
    'import Loki from "lokijs"; export default Loki;',
    compareDir,
    "lokijs.ts",
  );
  const rxdb = await bundleEntry(
    'import { createRxDatabase } from "rxdb"; import { getRxStorageMemory } from "rxdb/plugins/storage-memory"; export { createRxDatabase, getRxStorageMemory };',
    compareDir,
    "rxdb.ts",
  );

  return {
    bananadb: { adapter: "bananadb", minifiedBytes: banana.minifiedBytes, gzipBytes: banana.gzipBytes },
    "native-map": { adapter: "native-map", minifiedBytes: 0, gzipBytes: 0 },
    "native-map-sorted": { adapter: "native-map-sorted", minifiedBytes: 0, gzipBytes: 0 },
    tinybase: { adapter: "tinybase", minifiedBytes: tinybase.minifiedBytes, gzipBytes: tinybase.gzipBytes },
    lokijs: { adapter: "lokijs", minifiedBytes: lokijs.minifiedBytes, gzipBytes: lokijs.gzipBytes },
    rxdb: { adapter: "rxdb", minifiedBytes: rxdb.minifiedBytes, gzipBytes: rxdb.gzipBytes },
  };
}
