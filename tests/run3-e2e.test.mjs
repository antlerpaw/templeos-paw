import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SeededRng, VirtualClock, stableStringify, deepEqual,
  assertDeepEqual, assertThrows, spy, SoftAssertions, runCases,
  serializeValue, diffLines, diffValues, SnapshotStore, structuralDiff,
  gen, checkProperty, sampleGenerator, PropertyFailure,
  Corpus, mutate, runFuzz, minimizeCrash, bytesToHex, hexToBytes,
  computeStats, BenchSuite, compareToBaseline, formatBenchMarkdown, estimateComplexity,
  CoverageTracker,
  parseImports, parseExports, auditRegistry, probeRun3Modules,
  classifySource, countRealLoc, auditLoc, checkLocGate,
  scenario, runScenario, recordScenario, replayScenario, StepLibrary,
} from "../src/e2e/index.mjs";

test("rng is deterministic and bounded", () => {
  const a = new SeededRng("paw");
  const b = new SeededRng("paw");
  const seqA = Array.from({ length: 20 }, () => a.nextInt(-5, 5));
  const seqB = Array.from({ length: 20 }, () => b.nextInt(-5, 5));
  assert.deepEqual(seqA, seqB);
  assert.ok(seqA.every((v) => v >= -5 && v <= 5));
  const snap = a.snapshot();
  const next = a.nextUint32();
  assert.equal(SeededRng.fromSnapshot(snap).nextUint32(), next);
  assert.equal(new SeededRng(7).shuffle([1, 2, 3, 4]).sort().join(","), "1,2,3,4");
});

test("virtual clock fires timers in order with intervals", () => {
  const clock = new VirtualClock(1000);
  const fired = [];
  clock.setTimeout(() => fired.push("late"), 50);
  clock.setTimeout(() => fired.push("early"), 10);
  const intervalId = clock.setInterval(() => fired.push(`tick@${clock.now()}`), 20);
  clock.advance(65);
  clock.clearInterval(intervalId);
  assert.deepEqual(fired, ["early", "tick@1020", "tick@1040", "late", "tick@1060"]);
  assert.equal(clock.now(), 1065);
});

test("stableStringify and deepEqual handle nested/circular/Map/Set", () => {
  const left = { b: [1, { z: 2 }], a: new Map([["k", new Set([1, 2])]]) };
  const right = { a: new Map([["k", new Set([1, 2])]]), b: [1, { z: 2 }] };
  assert.ok(deepEqual(left, right));
  assert.equal(stableStringify({ b: 1, a: 2 }), stableStringify({ a: 2, b: 1 }));
  const circular = { name: "x" };
  circular.self = circular;
  assert.match(stableStringify(circular), /Circular/);
  assert.ok(!deepEqual({ a: 1 }, { a: 2 }));
});

test("extended assertions, spy, soft assertions, runCases", async () => {
  assertDeepEqual({ a: [1, 2] }, { a: [1, 2] });
  assertThrows(() => assertDeepEqual({ a: 1 }, { a: 2 }), /deep equality/);
  const fn = spy((x) => x * 2);
  assert.equal(fn(21), 42);
  fn.assertCalled(1);
  assert.ok(fn.calledWith(21));
  const soft = new SoftAssertions("s");
  soft.equal(1, 1).equal(1, 2).true(true);
  assert.equal(soft.ok, false);
  assert.match(soft.report(), /2 passed, 1 failed/);
  const summary = await runCases([
    { name: "ok", run: () => {} },
    { name: "bad", run: () => { throw new Error("boom"); } },
    { name: "skip", skip: true, run: () => { throw new Error("never"); } },
  ]);
  assert.deepEqual([summary.passed, summary.failed, summary.skipped], [1, 1, 1]);
});

test("snapshot serialization is sorted and diff shows +/- lines", () => {
  const text = serializeValue({ b: 1, a: [true, null, "x"] });
  assert.ok(text.indexOf('"a"') < text.indexOf('"b"'));
  const diff = diffValues({ a: 1, b: 2 }, { a: 1, b: 3, c: 4 });
  assert.equal(diff.identical, false);
  assert.ok(diff.additions >= 1 && diff.removals >= 1);
  assert.match(diff.text, /\+ /);
  assert.match(diff.text, /- /);
  assert.equal(diffLines("a\nb", "a\nb").identical, true);
  const structural = structuralDiff({ a: 1, gone: 2 }, { a: 9, fresh: 3 });
  assert.deepEqual(structural.map((d) => d.kind).sort(), ["added", "removed", "value"]);
});

test("snapshot store create/match/update/prune roundtrip", async () => {
  const dir = await mkdtemp(join(tmpdir(), "paw-snap-"));
  const store = await new SnapshotStore(join(dir, "snaps.json")).load();
  assert.equal(store.check("hero", { hp: 10 }, { createMissing: true }).status, "created");
  assert.equal(store.check("hero", { hp: 10 }).status, "matched");
  assert.throws(() => store.check("hero", { hp: 9 }), /mismatch/);
  assert.equal(store.check("hero", { hp: 9 }, { update: true }).status, "updated");
  await store.save();
  const reloaded = await new SnapshotStore(join(dir, "snaps.json")).load();
  assert.equal(reloaded.check("hero", { hp: 9 }).status, "matched");
  assert.deepEqual(reloaded.prune([]), ["hero"]);
});

test("property: passing property runs all iterations deterministically", async () => {
  const result = await checkProperty("reverse-reverse", gen.arrayOf(gen.int(-50, 50)), (arr) => {
    assert.deepEqual([...arr].reverse().reverse(), arr);
  }, { runs: 60, seed: 123 });
  assert.equal(result.ok, true);
  assert.equal(result.runs, 60);
  const samples1 = sampleGenerator(gen.string({ maxLength: 8 }), { seed: 5, count: 5 });
  const samples2 = sampleGenerator(gen.string({ maxLength: 8 }), { seed: 5, count: 5 });
  assert.deepEqual(samples1, samples2);
});

test("property: failure shrinks to minimal counterexample 10", async () => {
  let caught = null;
  try {
    await checkProperty("small", gen.int(0, 100), (value) => value < 10, { runs: 100, seed: 3 });
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof PropertyFailure);
  assert.equal(caught.report.counterexample, 10);
  assert.ok(caught.report.original >= 10);
  assert.ok(caught.report.shrinkSteps >= 1);
});

test("property: array shrink keeps only offending element", async () => {
  const result = await checkProperty("no-big", gen.arrayOf(gen.int(0, 100), { maxLength: 8 }),
    (arr) => arr.every((v) => v < 50), { runs: 100, seed: 9, throwOnFailure: false });
  assert.equal(result.ok, false);
  assert.equal(result.counterexample.length, 1);
  assert.equal(result.counterexample[0], 50);
});

test("fuzz: corpus dedup, mutation determinism, hex roundtrip", () => {
  const corpus = new Corpus(["hello", "hello", "world"]);
  assert.equal(corpus.size, 2);
  const rngA = new SeededRng(11);
  const rngB = new SeededRng(11);
  assert.deepEqual(mutate(new TextEncoder().encode("hello world"), rngA, 3),
    mutate(new TextEncoder().encode("hello world"), rngB, 3));
  assert.deepEqual(hexToBytes(bytesToHex(new Uint8Array([0, 15, 255]))), new Uint8Array([0, 15, 255]));
});

test("fuzz: finds crash and minimizes it to the trigger bytes", async () => {
  const trigger = new TextEncoder().encode("BAD!");
  const target = (input) => {
    const text = new TextDecoder().decode(input);
    if (text.includes("BAD!")) throw new Error("triggered");
    return text.length > 3 ? "long" : "short";
  };
  const padded = new TextEncoder().encode("xxxxxxxxBAD!yyyyyyyy");
  const minimized = await minimizeCrash(target, padded);
  assert.equal(minimized.text, "BAD!");
  assert.ok(minimized.minimizedLength < minimized.originalLength);
  const seeded = await runFuzz(target, { iterations: 50, seed: 4, seeds: ["xxBAD!xx"], replaySeeds: true });
  assert.equal(seeded.ok, false);
  assert.equal(seeded.crashes.length, 1);
  const clean = await runFuzz(() => "ok", { iterations: 100, seed: 4 });
  assert.equal(clean.ok, true);
  assert.equal(clean.executions, 100);
});

test("benchmark statistics are exact on known samples", () => {
  const stats = computeStats([10, 20, 30, 40, 50]);
  assert.equal(stats.median, 30);
  assert.equal(stats.mean, 30);
  assert.equal(stats.min, 10);
  assert.equal(stats.max, 50);
  assert.equal(stats.p95, 50);
  assert.ok(Math.abs(stats.stddev - Math.sqrt(200)) < 1e-9);
  assert.ok(Math.abs(stats.opsPerSecond - 1000 / 30) < 1e-9);
  const even = computeStats([1, 2, 3, 4]);
  assert.equal(even.median, 2.5);
});

test("benchmark suite runs and baseline comparison flags regression", async () => {
  const suite = new BenchSuite("demo").add("sum", () => {
    let total = 0;
    for (let i = 0; i < 100; i++) total += i;
    return total;
  });
  const report = await suite.run({ warmup: 2, iterations: 10 });
  assert.equal(report.results[0].samples, 10);
  assert.ok(report.results[0].stats.median >= 0);
  const baseline = JSON.parse(JSON.stringify(report));
  baseline.results[0].stats.median = report.results[0].stats.median / 4;
  const comparison = compareToBaseline(report, baseline, { regressionThreshold: 0.1 });
  if (report.results[0].stats.median > 0) {
    assert.equal(comparison.regressions.length, 1);
    assert.equal(comparison.ok, false);
  }
  const stable = compareToBaseline(report, report, { regressionThreshold: 0.1 });
  assert.equal(stable.ok, true);
  assert.match(formatBenchMarkdown(report, stable), /\| sum \|/);
  const complexity = estimateComplexity([{ n: 10, ms: 1 }, { n: 100, ms: 10 }, { n: 1000, ms: 100 }]);
  assert.ok(Math.abs(complexity.exponent - 1) < 0.01);
});

test("coverage-lite wraps functions/classes and reports uncovered", () => {
  const tracker = new CoverageTracker();
  class Counter {
    constructor() { this.value = 0; }
    inc() { this.value += 1; return this.value; }
    reset() { this.value = 0; }
  }
  const api = tracker.wrapModule("demo", { add: (a, b) => a + b, mul: (a, b) => a * b, Counter, VERSION: 3 });
  assert.equal(api.add(2, 3), 5);
  const counter = new api.Counter();
  assert.equal(counter.inc(), 1);
  const report = tracker.report();
  assert.ok(report.uncovered.includes("demo:mul"));
  assert.ok(report.entries.find((e) => e.exportName === "add").calls === 1);
  assert.ok(report.entries.find((e) => e.exportName === "Counter.inc").calls === 1);
  assert.throws(() => tracker.assertCoverage(1), /below required/);
});

test("import/export parsing handles named, namespace, dynamic, reexport", () => {
  const imports = parseImports([
    'import def, { alpha, beta as b } from "./mod.mjs";',
    'import * as ns from "./other.mjs";',
    'const lazy = import("./lazy.mjs");',
    'export { thing } from "./thing.mjs";',
    'import "./side-effect.mjs";',
  ].join("\n"));
  assert.equal(imports.length, 5);
  assert.equal(imports[0].defaultName, "def");
  assert.deepEqual(imports[0].named.map((n) => n.imported), ["alpha", "beta"]);
  assert.equal(imports[1].namespaceName, "ns");
  assert.equal(imports[2].kind, "dynamic");
  assert.equal(imports[3].kind, "reexport");
  const exportsList = parseExports("export function f() {}\nexport const X = 1;\nexport { f as g };\nexport default 42;\n");
  assert.deepEqual(exportsList.map((e) => e.name).sort(), ["X", "default", "f", "g"]);
});

test("registry auditor: graph, cycle, dead export, missing index on fixture", async () => {
  const root = await mkdtemp(join(tmpdir(), "paw-registry-"));
  await mkdir(join(root, "alpha"), { recursive: true });
  await mkdir(join(root, "beta"), { recursive: true });
  await mkdir(join(root, "gamma"), { recursive: true });
  await writeFile(join(root, "alpha", "index.mjs"), 'export { alphaFn } from "./core.mjs";\n');
  await writeFile(join(root, "alpha", "core.mjs"),
    'import { betaFn } from "../beta/index.mjs";\nexport function alphaFn() { return betaFn(); }\nexport function unusedHelper() { return 0; }\n');
  await writeFile(join(root, "beta", "index.mjs"),
    'import { alphaFn } from "../alpha/core.mjs";\nexport function betaFn() { return typeof alphaFn; }\n');
  await writeFile(join(root, "gamma", "lonely.mjs"), "export const lonely = 1;\n");
  const audit = await auditRegistry(root);
  assert.equal(audit.fileCount, 4);
  assert.ok(audit.cycles.length >= 1, `expected a cycle, got ${JSON.stringify(audit.cycles)}`);
  assert.ok(audit.deadExports.some((d) => d.exportName === "unusedHelper"));
  assert.deepEqual(audit.missingIndex, ["gamma"]);
  assert.equal(audit.unresolved.length, 0);
  const probes = await probeRun3Modules(root, ["alpha", "beta", "nonexistent-module"]);
  assert.deepEqual(probes.missing, ["nonexistent-module"]);
  assert.ok(probes.present.includes("alpha"));
});

test("LOC auditor counts code only, ignores comments and string markers", async () => {
  const source = [
    "// just a comment",
    "",
    'const url = "https://example.test//path";',
    "const x = 1; // trailing comment",
    "/* block",
    "   still comment */",
    "function f() { return x; }",
  ].join("\n");
  const classified = classifySource(source, ".mjs");
  assert.equal(classified.codeLines, 3);
  assert.equal(classified.commentLines, 3);
  assert.equal(countRealLoc(source), 3);
  const root = await mkdtemp(join(tmpdir(), "paw-loc-"));
  await mkdir(join(root, "mod"), { recursive: true });
  const repeatedBlock = Array.from({ length: 6 }, (_, i) => `export const value${i} = ${i};`).join("\n");
  await writeFile(join(root, "mod", "a.mjs"), `${repeatedBlock}\n// note\n`);
  await writeFile(join(root, "mod", "b.mjs"), `${repeatedBlock}\n`);
  const audit = await auditLoc(root);
  assert.equal(audit.totalCodeLines, 12);
  assert.equal(audit.byModule[0].module, "mod");
  assert.ok(audit.duplicateBlocks.length >= 1);
  assert.ok(audit.duplicateLines.length >= 1);
  assert.equal(checkLocGate(audit, 12).ok, true);
  assert.equal(checkLocGate(audit, 20).missing, 8);
});

test("scenario DSL given/when/then with virtual clock and replay", async () => {
  const build = () => scenario("snake eats", { seed: 77 })
    .given("a snake at origin", (world) => { world.set("pos", 0); world.set("score", 0); })
    .when("it moves right twice", (world) => {
      world.set("pos", world.get("pos") + 1);
      world.clock.advance(100);
      world.set("pos", world.get("pos") + 1);
      world.emit("moved", { pos: world.get("pos") });
    })
    .then("score updates and pos is 2", (world) => {
      assert.equal(world.get("pos"), 2);
      world.set("score", world.rng.nextInt(1, 1));
      assert.equal(world.clock.now(), 100);
    });
  const result = await runScenario(build());
  assert.equal(result.ok, true);
  assert.equal(result.executedSteps, 3);
  const recording = recordScenario(result);
  const replay = await replayScenario(build(), recording);
  assert.equal(replay.ok, true);
  assert.deepEqual(replay.differences, []);
});

test("scenario failure stops execution and step library builds from text", async () => {
  const failing = scenario("fails", { seed: 1 })
    .given("setup", () => {})
    .when("boom", () => { throw new Error("kaput"); })
    .then("never", () => { throw new Error("unreachable"); });
  const result = await runScenario(failing);
  assert.equal(result.ok, false);
  assert.equal(result.executedSteps, 2);
  const library = new StepLibrary()
    .define("hp is {hp}", (world, groups) => world.set("hp", Number(groups.hp)))
    .define("take {dmg} damage", (world, groups) => world.set("hp", world.get("hp") - Number(groups.dmg)))
    .define("hp equals {hp}", (world, groups) => assert.equal(world.get("hp"), Number(groups.hp)));
  const built = library.buildScenario("combat", ["given hp is 10", "when take 3 damage", "then hp equals 7"]);
  assert.equal((await runScenario(built)).ok, true);
});
