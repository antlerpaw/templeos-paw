// Integration tests for module 10/10 (tools + CI glue).
//
// Two layers:
//  1. Tool tests on fixtures created in a temp dir: count_real_loc.py
//     must not be fooled by comment markers inside strings (and vice
//     versa), and build_all.mjs must really pass/fail on real files.
//  2. If sibling modules already exist under src/, every .mjs there
//     must import cleanly and export something, and the LOC counter
//     must see them. If src/ does not exist yet, that layer skips
//     instead of pretending to have tested modules that are not there.
//
// NOTE: never invoke build_all against the repo root from here — its
// tests step would run this file again and recurse. Fixture roots only.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync,
         readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.dirname(
  path.dirname(fileURLToPath(import.meta.url)));
const counter = path.join(repoRoot, "tools", "count_real_loc.py");
const builder = path.join(repoRoot, "tools", "build_all.mjs");

function fixture(files) {
  const dir = mkdtempSync(path.join(tmpdir(), "templeos-20k-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

function countJson(dir, extra = []) {
  // The --json report lists every file, so on the real tree it is
  // well over spawnSync's default 1 MiB maxBuffer; exceeding it
  // kills the child with ENOBUFS and status null. Give it room,
  // a generous timeout for counting the whole tree, and surface
  // r.error so a spawn failure is not reported as a bare null.
  const dirs = Array.isArray(dir) ? dir : [dir];
  const r = spawnSync("python3", [counter, ...dirs, "--json", ...extra],
                      { encoding: "utf8",
                        maxBuffer: 64 * 1024 * 1024,
                        timeout: 180000 });
  assert.equal(r.status, 0,
               `${r.error ?? ""}\n${r.stderr ?? ""}`);
  return JSON.parse(r.stdout);
}

function byPath(report) {
  return Object.fromEntries(report.files.map((f) => [f.path, f]));
}

test("counter: // and /* */ inside JS strings are code, not comments", () => {
  const dir = fixture({
    "a.mjs": [
      "// comment only",
      'const s = "// not a comment";',
      "const t = `hi ${x /* inner */} bye`; // trailing",
      "/* block",
      "   still block */",
      "const u = '/* also not */';",
      "",
      "export const v = 1;",
      "",
    ].join("\n"),
  });
  const f = byPath(countJson(dir))["a.mjs"];
  assert.equal(f.code_lines, 4);
  assert.equal(f.comment_lines, 3);
  assert.equal(f.blank_lines, 1);
  assert.equal(f.mixed_lines, 1);
});

test("counter: # inside Python strings and triple-quoted blocks", () => {
  const dir = fixture({
    "b.py": [
      "# comment",
      'x = "# not comment"  # trailing',
      's = """',
      "# inside string",
      '"""',
      'r = r"\\n"  # raw string',
      "",
    ].join("\n"),
  });
  const f = byPath(countJson(dir))["b.py"];
  assert.equal(f.code_lines, 5);
  assert.equal(f.comment_lines, 1);
  assert.equal(f.mixed_lines, 2);
});

test("counter: C char literal, block comment ending mid-line", () => {
  const dir = fixture({
    "sub/c.c": [
      "char c = '/';",
      'char *s = "/*x*/"; // y',
      "/* multi",
      "line */ int z = 1;",
      "",
    ].join("\n"),
  });
  const report = countJson(dir);
  const f = byPath(report)["sub/c.c"];
  assert.equal(f.code_lines, 3);
  assert.equal(f.comment_lines, 1);
  assert.equal(report.by_directory["sub"].code_lines, 3);
  assert.equal(report.totals.code_lines, 3);
});

test("counter: quotes inside comments do not open strings", () => {
  const dir = fixture({
    "d.mjs": '// a " quote\nconst a = 1; /* " */ const b = 2;\n',
    "e.py": "# a ' quote\nx = 1\n",
  });
  const files = byPath(countJson(dir));
  assert.equal(files["d.mjs"].code_lines, 1);
  assert.equal(files["d.mjs"].comment_lines, 1);
  assert.equal(files["e.py"].code_lines, 1);
  assert.equal(files["e.py"].comment_lines, 1);
});

test("counter: --fail-under exits 2, duplicates and repeats flagged", () => {
  const repeated = Array.from({ length: 60 }, () => "x = compute();")
    .join("\n") + "\n";
  const dir = fixture({ "one.mjs": repeated, "two.mjs": repeated });
  const report = countJson(dir);
  assert.equal(report.duplicate_file_groups.length, 1);
  assert.equal(report.suspicious_repeat_files.length, 2);
  const r = spawnSync("python3",
    [counter, dir, "--fail-under", "100000"], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /real LOC 120 < required 100000/);
});

test("counter: node_modules, minified and binary files are skipped", () => {
  const dir = fixture({
    "keep.mjs": "export const a = 1;\n",
    "node_modules/pkg/index.mjs": "export const b = 2;\n",
    "bundle.min.js": "var x=1;\n",
  });
  writeFileSync(path.join(dir, "blob.mjs"),
                Buffer.from([0x00, 0x01, 0x02, 0x0a]));
  const report = countJson(dir);
  assert.deepEqual(report.files.map((f) => f.path), ["keep.mjs"]);
});

test("build_all: passes a healthy fixture and reports real LOC", () => {
  const dir = fixture({
    "src/ok.mjs": "export const answer = 42;\n",
    "src/ok.py": "answer = 42\n",
    "tests/ok.test.mjs":
      "import test from 'node:test';\n"
      + "import assert from 'node:assert/strict';\n"
      + "test('ok', () => assert.equal(1, 1));\n",
  });
  const out = path.join(dir, "report.json");
  const r = spawnSync(process.execPath,
    [builder, "--root", dir, "--out", out], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /BUILD OK/);
  const report = JSON.parse(
    spawnSync("cat", [out], { encoding: "utf8" }).stdout);
  assert.equal(report.ok, true);
  const loc = report.steps.find((s) => s.name === "loc");
  assert.ok(loc.totals.code_lines >= 5, JSON.stringify(loc.totals));
  const tests = report.steps.find((s) => s.name === "tests");
  assert.equal(tests.status, "pass");
});

test("build_all: fails loudly on a syntax error, naming the file", () => {
  const dir = fixture({ "broken.mjs": "export const = nope;\n" });
  const r = spawnSync(process.execPath,
    [builder, "--root", dir, "--skip-tests",
     "--out", path.join(dir, "report.json")], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /BUILD FAILED/);
  assert.match(r.stdout, /broken\.mjs/);
});

test("build_all: --dry-run discovers without executing", () => {
  const dir = fixture({ "a.mjs": "export const a = 1;\n" });
  const r = spawnSync(process.execPath,
    [builder, "--root", dir, "--dry-run",
     "--out", path.join(dir, "report.json")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /dry-run/);
});

function listMjs(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listMjs(full));
    else if (entry.name.endsWith(".mjs")
             && !entry.name.endsWith(".test.mjs")) out.push(full);
  }
  return out.sort();
}

test("integration: sibling src/ modules import and export something",
  async (t) => {
    const modules = listMjs(path.join(repoRoot, "src"));
    if (modules.length === 0) {
      t.skip("src/ has no modules yet — tool tests only");
      return;
    }
    const failures = [];
    for (const file of modules) {
      try {
        const mod = await import(pathToFileURL(file).href);
        if (Object.keys(mod).length === 0) {
          failures.push(`${path.relative(repoRoot, file)}: no exports`);
        }
      } catch (err) {
        failures.push(
          `${path.relative(repoRoot, file)}: ${err.message}`);
      }
    }
    assert.deepEqual(failures, [],
      `${modules.length} modules checked`);
  });

test("integration: LOC counter sees the real tree, per directory", (t) => {
  const srcDir = path.join(repoRoot, "src");
  if (!existsSync(srcDir)) {
    t.skip("src/ does not exist yet");
    return;
  }
  // Count src/ and tools/ directly instead of the whole repo
  // root: big/ and the test tree only slow this down and bloat
  // the JSON report, and the assertions below are about these
  // two directories. Multi-root display paths keep the src/ and
  // tools/ prefixes, so by_directory keys are unchanged.
  const report = countJson([srcDir, path.join(repoRoot, "tools")]);
  assert.ok(report.totals.code_lines > 0);
  assert.ok(report.by_directory["src"]?.code_lines > 0,
            JSON.stringify(Object.keys(report.by_directory)));
  assert.ok(report.by_directory["tools"]?.code_lines > 0);
});
