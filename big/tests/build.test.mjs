import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
execFileSync("node", ["big/build.mjs"], { stdio: "inherit" });
const m = JSON.parse(readFileSync("dist/manifest.json", "utf8"));
assert.ok(m.jsFiles > 600, "many js modules");
assert.ok(m.pawFiles >= 25, "pawlang files");
assert.ok(m.totalBytes > 1000000, "big bytes");
console.log("build test ok", m.jsFiles, m.pawFiles);
