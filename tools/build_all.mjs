#!/usr/bin/env node
// build_all.mjs — one honest build/check pass over the whole tree.
//
// Steps (each can be skipped, none is faked):
//   1. discover source files (skipping .git, node_modules, dist, ...)
//   2. syntax-check every .js/.mjs/.cjs with `node --check`
//   3. compile-check every .py with python3 compile() (no __pycache__)
//   4. run node:test suites under tests/ (and *.test.mjs anywhere)
//   5. count real LOC via tools/count_real_loc.py (JSON)
//   6. write a build report (JSON) with per-step status, durations,
//      file hashes and the LOC summary
//
// Exit code is non-zero if any non-skipped step fails. A step with
// nothing to do reports "empty", never a fake "pass" with invented
// numbers. Usage: node tools/build_all.mjs [--root DIR] [--out FILE]
//   [--skip-tests] [--skip-loc] [--only js,py,tests,loc]
//   [--fail-under-loc N] [--timeout-ms N] [--concurrency N] [--dry-run]
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile, stat, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";

const SKIP_DIRS = new Set([
  ".git", ".hg", ".svn", "node_modules", "__pycache__", ".venv", "venv",
  "dist", "build", "target", ".next", ".cache", "coverage", "vendor",
]);
const JS_EXTS = new Set([".js", ".mjs", ".cjs"]);
const PY_EXTS = new Set([".py"]);

export function parseArgs(argv) {
  const opts = {
    root: null, out: null, skipTests: false, skipLoc: false,
    only: null, failUnderLoc: null, timeoutMs: 120_000,
    concurrency: 4, dryRun: false, help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`missing value for ${arg}`);
      return argv[++i];
    };
    switch (arg) {
      case "--root": opts.root = next(); break;
      case "--out": opts.out = next(); break;
      case "--skip-tests": opts.skipTests = true; break;
      case "--skip-loc": opts.skipLoc = true; break;
      case "--dry-run": opts.dryRun = true; break;
      case "--help": case "-h": opts.help = true; break;
      case "--only":
        opts.only = new Set(next().split(",").map((s) => s.trim()));
        break;
      case "--fail-under-loc": opts.failUnderLoc = Number(next()); break;
      case "--timeout-ms": opts.timeoutMs = Number(next()); break;
      case "--concurrency": opts.concurrency = Number(next()); break;
      default: throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs <= 0) {
    throw new Error("--timeout-ms must be a positive number");
  }
  if (!Number.isInteger(opts.concurrency) || opts.concurrency < 1) {
    throw new Error("--concurrency must be a positive integer");
  }
  if (opts.failUnderLoc !== null
      && (!Number.isFinite(opts.failUnderLoc) || opts.failUnderLoc < 0)) {
    throw new Error("--fail-under-loc must be a non-negative number");
  }
  return opts;
}

export const HELP = `usage: node tools/build_all.mjs [options]
  --root DIR          tree to build (default: repo root, parent of tools/)
  --out FILE          report path (default: <tmp>/templeos-20k-build-report.json)
  --only a,b          run only these steps: js, py, tests, loc
  --skip-tests        do not run node:test suites
  --skip-loc          do not count real LOC
  --fail-under-loc N  fail if real LOC total is below N
  --timeout-ms N      per-command timeout (default 120000)
  --concurrency N     parallel syntax checks (default 4)
  --dry-run           discover and report, run no commands
  -h, --help          this text`;

export async function discover(root) {
  const found = { js: [], py: [], tests: [], all: [] };
  async function walk(dir) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return; // unreadable directory: nothing discoverable inside
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) await walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(root, full);
        const ext = path.extname(entry.name).toLowerCase();
        found.all.push(rel);
        if (JS_EXTS.has(ext)) found.js.push(rel);
        if (PY_EXTS.has(ext)) found.py.push(rel);
        if (/\.test\.(mjs|js|cjs)$/.test(entry.name)) found.tests.push(rel);
      }
    }
  }
  await walk(root);
  return found;
}

export function runCommand(command, args, { cwd, timeoutMs }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(command, args, { cwd, shell: false });
    let stdout = "", stderr = "", timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ command, args, code: null, stdout, stderr: String(err),
                timedOut, durationMs: Date.now() - started });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ command, args, code, stdout, stderr, timedOut,
                durationMs: Date.now() - started });
    });
  });
}

export async function mapPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index], index);
    }
  }
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) }, worker);
  await Promise.all(workers);
  return results;
}

function tail(text, maxLines = 30) {
  const lines = String(text).trimEnd().split("\n");
  return lines.length <= maxLines ? lines.join("\n")
    : ["…(truncated)…", ...lines.slice(-maxLines)].join("\n");
}

async function syntaxStep(name, files, makeArgs, opts, root) {
  if (files.length === 0) {
    return { name, status: "empty", checked: 0, failures: [] };
  }
  if (opts.dryRun) {
    return { name, status: "dry-run", checked: files.length, failures: [] };
  }
  const results = await mapPool(files, opts.concurrency, async (rel) => {
    const [command, args] = makeArgs(rel);
    const r = await runCommand(command, args,
                               { cwd: root, timeoutMs: opts.timeoutMs });
    return { file: rel, ok: r.code === 0 && !r.timedOut,
             code: r.code, timedOut: r.timedOut,
             error: r.code === 0 ? "" : tail(r.stderr || r.stdout) };
  });
  const failures = results.filter((r) => !r.ok);
  return {
    name,
    status: failures.length ? "fail" : "pass",
    checked: files.length,
    failures,
  };
}

async function testsStep(files, opts, root) {
  if (opts.skipTests) return { name: "tests", status: "skipped", files };
  if (files.length === 0) {
    return { name: "tests", status: "empty", files: [], failures: [] };
  }
  if (opts.dryRun) {
    return { name: "tests", status: "dry-run", files, failures: [] };
  }
  const r = await runCommand(
    process.execPath, ["--test", ...files],
    { cwd: root, timeoutMs: opts.timeoutMs });
  const counts = {};
  for (const key of ["tests", "pass", "fail", "skipped"]) {
    const m = r.stdout.match(new RegExp(`^# ${key} (\\d+)`, "m"))
      ?? r.stdout.match(new RegExp(`ℹ ${key} (\\d+)`));
    if (m) counts[key] = Number(m[1]);
  }
  return {
    name: "tests",
    status: r.code === 0 && !r.timedOut ? "pass" : "fail",
    files, counts, timedOut: r.timedOut,
    outputTail: tail(r.stdout + r.stderr, 40),
  };
}

async function locStep(opts, root) {
  if (opts.skipLoc) return { name: "loc", status: "skipped" };
  const counter = path.join(root, "tools", "count_real_loc.py");
  const fallback = path.join(
    path.dirname(fileURLToPath(import.meta.url)), "count_real_loc.py");
  const script = existsSync(counter) ? counter : fallback;
  if (!existsSync(script)) {
    return { name: "loc", status: "fail",
             error: `count_real_loc.py not found (looked in ${counter})` };
  }
  if (opts.dryRun) return { name: "loc", status: "dry-run", script };
  const args = [script, root, "--json"];
  if (opts.failUnderLoc !== null) {
    args.push("--fail-under", String(opts.failUnderLoc));
  }
  const r = await runCommand("python3", args,
                             { cwd: root, timeoutMs: opts.timeoutMs });
  let report = null;
  try { report = JSON.parse(r.stdout); } catch { /* handled below */ }
  if (!report) {
    return { name: "loc", status: "fail",
             error: tail(r.stderr || r.stdout) };
  }
  return {
    name: "loc",
    status: r.code === 0 ? "pass" : "fail",
    totals: report.totals,
    byLanguage: report.by_language,
    byDirectory: report.by_directory,
    duplicateFileGroups: report.duplicate_file_groups,
    suspiciousRepeatFiles: report.suspicious_repeat_files,
    failUnder: opts.failUnderLoc,
    error: r.code === 0 ? "" : tail(r.stderr),
  };
}

export async function hashFiles(root, relFiles) {
  const manifest = [];
  for (const rel of relFiles) {
    try {
      const data = await readFile(path.join(root, rel));
      manifest.push({
        path: rel, bytes: data.length,
        sha256: createHash("sha256").update(data).digest("hex"),
      });
    } catch {
      manifest.push({ path: rel, bytes: null, sha256: null });
    }
  }
  return manifest;
}

export async function build(opts) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(opts.root ?? path.dirname(scriptDir));
  const rootStat = await stat(root).catch(() => null);
  if (!rootStat?.isDirectory()) {
    throw new Error(`root is not a directory: ${root}`);
  }
  const started = Date.now();
  const found = await discover(root);
  const wanted = (step) => !opts.only || opts.only.has(step);
  const steps = [];

  if (wanted("js")) {
    steps.push(await syntaxStep(
      "js-syntax", found.js,
      (rel) => [process.execPath, ["--check", rel]], opts, root));
  }
  if (wanted("py")) {
    steps.push(await syntaxStep(
      "py-compile", found.py,
      // compile() checks syntax without writing __pycache__ into the tree
      (rel) => ["python3", ["-c",
        "import sys; compile(open(sys.argv[1], encoding='utf-8').read(),"
        + " sys.argv[1], 'exec')", rel]], opts, root));
  }
  if (wanted("tests")) steps.push(await testsStep(found.tests, opts, root));
  if (wanted("loc")) steps.push(await locStep(opts, root));

  const failed = steps.filter((s) => s.status === "fail");
  const report = {
    tool: "build_all",
    root,
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    dryRun: opts.dryRun,
    discovered: {
      js: found.js.length, py: found.py.length,
      tests: found.tests.length, all: found.all.length,
    },
    steps,
    manifest: await hashFiles(root, found.all),
    ok: failed.length === 0,
  };
  const out = opts.out ?? path.join(
    os.tmpdir(), "templeos-20k-build-report.json");
  await mkdir(path.dirname(path.resolve(out)), { recursive: true });
  await writeFile(out, JSON.stringify(report, null, 2) + "\n", "utf8");
  report.reportPath = path.resolve(out);
  return report;
}

export function renderSummary(report) {
  const lines = [`build_all root=${report.root}`];
  for (const step of report.steps) {
    let detail = "";
    if (step.checked !== undefined) detail = ` checked=${step.checked}`;
    if (step.name === "tests" && step.counts) {
      detail = ` ${JSON.stringify(step.counts)}`;
    }
    if (step.name === "loc" && step.totals) {
      detail = ` realLOC=${step.totals.code_lines} files=${step.totals.files}`;
    }
    lines.push(`  [${step.status}] ${step.name}${detail}`);
    for (const failure of step.failures ?? []) {
      lines.push(`      FAIL ${failure.file}\n${failure.error}`);
    }
    if (step.status === "fail" && step.error) {
      lines.push(`      ${step.error}`);
    }
    if (step.name === "tests" && step.status === "fail") {
      lines.push(step.outputTail ?? "");
    }
  }
  lines.push(`  report: ${report.reportPath}`);
  lines.push(report.ok ? "BUILD OK" : "BUILD FAILED");
  return lines.join("\n");
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(String(err.message ?? err));
    console.error(HELP);
    process.exitCode = 64;
    return;
  }
  if (opts.help) {
    console.log(HELP);
    return;
  }
  const report = await build(opts);
  console.log(renderSummary(report));
  if (!report.ok) process.exitCode = 1;
}

const invokedDirectly = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((err) => {
    console.error(err?.stack ?? String(err));
    process.exitCode = 1;
  });
}
