import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PawIde, PawProject, sampleProject, formatPawLang, diagnoseSource,
  collectSymbols, renameInSource, evaluateExpression,
} from "../src/ide/index.mjs";
const FIB = [
  "fn fib(n) {",
  "  if n < 2 { return n }",
  "  return fib(n - 1) + fib(n - 2)",
  "}",
  "print(fib(10))",
  "fib(10)",
  "",
].join("\n");
function ideWith(source = FIB, path = "main.paw") {
  const project = new PawProject("test", { config: { entry: path }, files: [{ path, content: source }] });
  const ide = new PawIde(project);
  ide.openFile(path);
  return ide;
}
test("opening a project builds tree, tabs and highlighted view with line numbers", () => {
  const ide = new PawIde(sampleProject());
  const tab = ide.openEntry();
  assert.equal(tab.path, "main.paw");
  const tree = ide.project.tree();
  assert.equal(tree.type, "directory");
  assert.ok(tree.children.some((c) => c.name === "lib" && c.type === "directory"));
  const flat = ide.project.flattenTree();
  assert.ok(flat.some((row) => row.path === "lib/cloud.paw"));
  const view = ide.editor.view({ height: 10 });
  assert.equal(view.rows[0].line, 1);
  assert.equal(view.rows[0].number.trim(), "1");
  assert.ok(view.rows[0].spans.some((span) => span.kind === "keyword"));
  assert.equal(ide.project.stats().pawFileCount, 2);
  const roundTrip = PawIde.openProject(ide.serialize());
  assert.equal(roundTrip.project.readFile("main.paw"), ide.project.readFile("main.paw"));
});
test("project files can be created, saved, renamed and reverted", () => {
  const ide = ideWith();
  ide.createFile("lib/util.paw", "fn inc(x) { return x + 1 }\n");
  assert.ok(ide.project.hasFile("lib/util.paw"));
  ide.editActive("fn inc(x) { return x + 2 }\n");
  assert.equal(ide.project.getFile("lib/util.paw").dirty, true);
  ide.saveActive();
  assert.equal(ide.project.getFile("lib/util.paw").dirty, false);
  ide.renameFile("lib/util.paw", "lib/helpers.paw");
  assert.ok(ide.project.hasFile("lib/helpers.paw"));
  assert.equal(ide.editor.activePath, "lib/helpers.paw");
  ide.project.writeFile("lib/helpers.paw", "broken");
  ide.project.revertFile("lib/helpers.paw");
  assert.match(ide.project.readFile("lib/helpers.paw"), /x \+ 2/);
  ide.deleteFile("lib/helpers.paw", { force: true });
  assert.equal(ide.project.hasFile("lib/helpers.paw"), false);
});
test("diagnostics detect parse and type errors with line and column", () => {
  const parseBad = diagnoseSource("fn broken( {\n", "main.paw");
  assert.equal(parseBad.ok, false);
  assert.ok(parseBad.diagnostics[0].line >= 1);
  assert.ok(parseBad.diagnostics[0].column >= 1);
  const typeBad = diagnoseSource("print(nope)\n", "main.paw");
  assert.equal(typeBad.ok, false);
  assert.ok(typeBad.diagnostics.some((d) => d.severity === "error" && d.line === 1 && /nope/.test(d.message)));
  const ide = ideWith("let unused_thing = 3\nprint(1)\n");
  const problems = ide.problems();
  assert.ok(problems.diagnostics.some((d) => d.code === "paw/unused"));
  assert.equal(ide.run("interpreter").ok, true);
});
test("run fib through the interpreter gives the result and console output", () => {
  const ide = ideWith();
  const run = ide.run("interpreter");
  assert.equal(run.ok, true);
  assert.equal(run.value, 55);
  assert.deepEqual(run.output, ["55"]);
  assert.ok(ide.console.lines("print").includes("55"));
});
test("compiling to wasm works and the wasm run agrees", () => {
  const ide = ideWith();
  const build = ide.buildWasm();
  assert.equal(build.ok, true);
  assert.equal(build.valid, true);
  assert.ok(build.size > 100);
  assert.ok(build.exports.includes("main"));
  assert.ok(build.exports.includes("fib"));
  const run = ide.run("wasm");
  assert.equal(run.ok, true);
  assert.deepEqual(run.output, ["55"]);
  assert.equal(run.value, 55);
});
test("bytecode VM run agrees with interpreter and wasm", () => {
  const ide = ideWith();
  const comparison = ide.compareEngines();
  assert.equal(comparison.allOk, true);
  assert.equal(comparison.outputsAgree, true);
  assert.equal(comparison.valuesAgree, true);
  const vmRun = comparison.runs.find((r) => r.engine === "vm");
  assert.ok(vmRun.steps > 0);
  assert.match(vmRun.disassembly, /fib/);
});
test("beep and print hooks land in the output console", () => {
  const ide = ideWith('print("hi")\nbeep(880, 40)\n');
  const run = ide.run("interpreter");
  assert.equal(run.ok, true);
  assert.deepEqual(ide.console.beeps, [{ freq: 880, ms: 40 }]);
  assert.ok(ide.console.lines("beep").some((line) => line.includes("880")));
});
test("debugger stops on a breakpoint, inspects variables and steps", () => {
  const source = [
    "fn add(a, b) {",
    "  let total = a + b",
    "  return total",
    "}",
    "let answer = add(20, 22)",
    "print(answer)",
    "",
  ].join("\n");
  const ide = ideWith(source);
  ide.toggleBreakpoint("main.paw", 2);
  ide.addWatch("a + b");
  const paused = ide.startDebugging();
  assert.equal(paused.state, "paused");
  assert.equal(paused.location.line, 2);
  assert.equal(paused.location.functionName, "add");
  assert.ok(paused.callStack.length >= 2);
  assert.equal(ide.debugger.variable("a"), 20);
  assert.equal(ide.debugger.variable("b"), 22);
  const inspected = ide.debugger.inspect();
  assert.ok(inspected.locals.some((v) => v.name === "a" && v.text === "20"));
  assert.equal(inspected.watches[0].value, 42);
  const stepped = ide.debugStepOver();
  assert.equal(stepped.state, "paused");
  assert.equal(stepped.location.line, 3);
  assert.equal(ide.debugger.variable("total"), 42);
  const out = ide.debugStepOut();
  assert.ok(out.state === "paused" || out.state === "done");
  const done = ide.debugContinue();
  assert.equal(done.state, "done");
  assert.deepEqual(done.output, ["42"]);
  assert.equal(ide.breakpoints.get("main.paw", 2).hitCount, 1);
});
test("debugger step into enters a call and conditional breakpoints filter", () => {
  const source = [
    "fn inc(x) {",
    "  return x + 1",
    "}",
    "let y = inc(1)",
    "let z = inc(10)",
    "print(y + z)",
    "",
  ].join("\n");
  const ide = ideWith(source);
  ide.debugger.setBreakpoint("main.paw", 2, { condition: "x > 5" });
  const paused = ide.startDebugging();
  assert.equal(paused.state, "paused");
  assert.equal(ide.debugger.variable("x"), 10);
  const done = ide.debugContinue();
  assert.equal(done.state, "done");
  assert.deepEqual(done.output, ["13"]);
});
test("profiler returns hot functions and per-line coverage", () => {
  const ide = ideWith();
  const profile = ide.profile();
  assert.equal(profile.ok, true);
  assert.ok(profile.report.totalInstructions > 0);
  assert.ok(profile.hotFunctions.some((fn) => fn.name === "fib" && fn.calls > 10));
  assert.ok(profile.coverageSummary.percent > 50);
  assert.ok(profile.coverageRows.some((row) => row.line === 2 && row.covered && row.hits > 1));
  assert.match(ide.profiler.formatReport(), /hot functions/);
  assert.match(ide.profiler.formatCoverage(FIB), /fib/);
});
test("find and replace across the project", () => {
  const project = new PawProject("search", {
    files: [
      { path: "main.paw", content: "let cloud = 1\nprint(cloud)\n" },
      { path: "lib/sky.paw", content: "fn drift(cloud) { return cloud + 1 }\n" },
    ],
  });
  const ide = new PawIde(project);
  ide.openFile("main.paw");
  const found = ide.findInProject("cloud", { wholeWord: true });
  assert.equal(found.total, 4);
  assert.equal(found.files, 2);
  const replaced = ide.replaceInProject("cloud", "sata", { wholeWord: true });
  assert.equal(replaced.total, 4);
  assert.match(ide.project.readFile("main.paw"), /let sata = 1/);
  assert.match(ide.project.readFile("lib/sky.paw"), /drift\(sata\)/);
  replaced.undo();
  assert.match(ide.project.readFile("main.paw"), /let cloud = 1/);
});
test("formatter normalizes pawlang and is idempotent", () => {
  const messy = "fn   fib( n ){if n<2{return n}\nreturn fib(n-1)+fib(n-2)}\nprint( fib( 10 ) )\n";
  const formatted = formatPawLang(messy);
  assert.match(formatted, /fn fib\(n\) \{/);
  assert.match(formatted, /if n < 2 \{ return n \}/);
  assert.match(formatted, /return fib\(n - 1\) \+ fib\(n - 2\)/);
  assert.match(formatted, /print\(fib\(10\)\)/);
  assert.equal(formatPawLang(formatted), formatted);
  const ide = ideWith(messy);
  const check = ide.formatActive();
  assert.equal(check.ok, true);
  assert.equal(check.changed, true);
  assert.equal(ide.run("interpreter").value, null);
  assert.deepEqual(ide.console.lines("print"), ["55"]);
});
test("go-to-definition, references, outline and rename use the symbol index", () => {
  const ide = ideWith();
  const symbols = collectSymbols(FIB, "main.paw");
  assert.ok(symbols.definitions.some((d) => d.name === "fib" && d.kind === "function" && d.line === 1));
  const definition = ide.goToDefinition("main.paw", 5, 8);
  assert.equal(definition.name, "fib");
  assert.equal(definition.line, 1);
  const refs = ide.findReferences("fib");
  assert.ok(refs.references.length >= 3);
  assert.ok(ide.outlineActive().items.some((item) => item.name === "fib"));
  const renamed = renameInSource(FIB, "fib", "cloud_fib");
  assert.equal(renamed.count, 5);
  assert.doesNotMatch(renamed.text, /\bfib\(/);
  const projectRename = ide.renameSymbol("fib", "sata_fib");
  assert.equal(projectRename.total, 5);
  assert.match(ide.project.readFile("main.paw"), /fn sata_fib/);
});
test("repl keeps state, handles multiline input and commands", () => {
  const ide = ideWith();
  assert.equal(ide.replEval("let x = 40").ok, true);
  const result = ide.replEval("x + 2");
  assert.equal(result.value, 42);
  const pending = ide.replEval("fn double(n) {");
  assert.equal(pending.incomplete, true);
  assert.equal(ide.replEval("return n * 2 }").ok, true);
  assert.equal(ide.replEval("double(21)").value, 42);
  const vars = ide.replEval(".vars");
  assert.match(vars.text, /x = 40/);
  assert.equal(ide.replEval("nope + 1").ok, false);
  assert.ok(ide.repl.complete("do").includes("double"));
});
test("watch expression evaluator handles scope, members and builtins", () => {
  assert.equal(evaluateExpression("a * 2 + len(xs)", { a: 20, xs: [1, 2] }), 42);
  assert.equal(evaluateExpression("obj.name", { obj: { name: "osaka" } }), "osaka");
  assert.equal(evaluateExpression("x > 5 and y", { x: 10, y: true }), true);
  assert.throws(() => evaluateExpression("missing + 1", {}), /undefined/);
});
test("editor tabs, dirty state and state snapshot stay coherent", () => {
  const ide = new PawIde(sampleProject());
  ide.openFile("main.paw");
  ide.openFile("lib/cloud.paw");
  assert.equal(ide.editor.activePath, "lib/cloud.paw");
  ide.editor.cycleTab(-1);
  assert.equal(ide.editor.activePath, "main.paw");
  ide.typeText("// cloud thought\n");
  assert.equal(ide.editor.dirtyTabs().length, 1);
  ide.saveAll();
  assert.equal(ide.editor.dirtyTabs().length, 0);
  const state = ide.state();
  assert.equal(state.project.fileCount, 3);
  assert.equal(state.editor.tabs.length, 2);
  assert.ok(state.view.rows.length > 0);
});
