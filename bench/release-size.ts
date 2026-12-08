import { writeFile } from "node:fs/promises";
import { measureSizes } from "./size.js";

// Writes core and optional-entry sizes to BANANADB_RELEASE_OUT.
// Only the core entry is budgeted; optional entries are reported separately.
const out = process.env.BANANADB_RELEASE_OUT;
if (out === undefined) throw new Error("BANANADB_RELEASE_OUT is required");
const all = await measureSizes();
const core = all.find((entry) => entry.implementation === "bananadb");
if (core === undefined) throw new Error("core bananadb size missing");
const optional = all.filter((entry) => entry.implementation !== "bananadb");
await writeFile(out, JSON.stringify({ core, optional }));
