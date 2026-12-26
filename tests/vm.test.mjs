import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PawVM, PawDebugger, Heap, Op, compile, disassembleSource, runPawVM,
  createDebugSession, bytecodeStats, FunctionProto, opcodeName,
} from "../src/vm/index.mjs";
import { runPawLang } from "../src/pawlang/index.mjs";
function outputOf(source, host, options) {
  return runPawVM(source, host, options).output;
}
function valueOf(source, host, options) {
  return runPawVM(source, host, options).value;
}
test("arithmetic, precedence and constant folding", () => {
  assert.deepEqual(outputOf("print(1 + 2 * 3) print((1 + 2) * 3) print(17 % 5) print(2 << 4)"), ["7", "9", "2", "32"]);
  const proto = compile("print(1 + 2 * 3)");
  assert.ok(proto.constants.includes(7));
  assert.deepEqual(outputOf("print(10 / 4) print(-5) print(3 ^ 1) print(6 & 3) print(6 | 3)"), ["2.5", "-5", "2", "2", "7"]);
});
test("strings, interpolation and truthiness", () => {
  assert.deepEqual(outputOf('let name = "osaka" print("hi ${name} ${1 + 2}")'), ["hi osaka 3"]);
  assert.deepEqual(outputOf('print("a" + 1) print("ab" * 3) print(!0) print(not "")'), ["a1", "ababab", "true", "true"]);
  assert.deepEqual(outputOf("print(0 or \"fallback\") print(5 and 6) print(null and 6)"), ["fallback", "6", "none"]);
});
test("script result is the last top-level expression", () => {
  assert.equal(valueOf("let x = 40\nx + 2"), 42);
  assert.equal(valueOf("return 9\nprint(1)"), 9);
});
test("if else, ternary and if-let", () => {
  const source = [
    "fn sign(n) {",
    "  if n > 0 { return \"pos\" } else if n < 0 { return \"neg\" } else { return \"zero\" }",
    "}",
    "print(sign(3)) print(sign(-2)) print(sign(0))",
    "print(true ? \"yes\" : \"no\")",
    "if let v = 12 { print(v) } else { print(\"none\") }",
    "if let v = 0 { print(v) } else { print(\"empty\") }",
  ].join("\n");
  assert.deepEqual(outputOf(source), ["pos", "neg", "zero", "yes", "12", "empty"]);
});
test("while, loop, break and continue", () => {
  const source = [
    "let total = 0",
    "let i = 0",
    "while i < 10 {",
    "  i = i + 1",
    "  if i == 3 { continue }",
    "  if i == 8 { break }",
    "  total = total + i",
    "}",
    "print(total)",
    "let n = 0",
    "loop {",
    "  n = n + 1",
    "  if n >= 4 { break }",
    "}",
    "print(n)",
  ].join("\n");
  assert.deepEqual(outputOf(source), ["25", "4"]);
});
test("classic for and for-in over array, string, object and range", () => {
  const source = [
    "let total = 0",
    "for let i = 0; i < 5; i++ { total = total + i }",
    "print(total)",
    "let seen = []",
    "for x in [10, 20, 30] { seen.push(x + 1) }",
    "print(seen)",
    "let letters = \"\"",
    "for ch in \"paw\" { letters = letters + ch + \".\" }",
    "print(letters)",
    "let keys = []",
    "for k in {a: 1, b: 2} { keys.push(k) }",
    "print(keys)",
    "print(1..4)",
    "print(1..<4)",
    "print(4..1)",
  ].join("\n");
  assert.deepEqual(outputOf(source), ["10", "[11, 21, 31]", "p.a.w.", "[a, b]", "[1, 2, 3, 4]", "[1, 2, 3]", "[4, 3, 2, 1]"]);
});
test("arrays, objects, members, index and compound assignment", () => {
  const source = [
    "let a = [3, 1, 2]",
    "a.push(4)",
    "print(a.len) print(a[0]) print(a[-1]) print(a[99])",
    "a[1] = 9",
    "a[0] += 10",
    "print(a)",
    "let o = {name: \"temple\", count: 1}",
    "o.count++",
    "o.extra = true",
    "print(o.name) print(o.count) print(o.extra) print(o.missing)",
    "print([1, 2] + [3, 4])",
    "print([1, 2, 3] + [4])",
    "let b = [1, ...[2, 3], 4]",
    "print(b)",
  ].join("\n");
  assert.deepEqual(outputOf(source), [
    "4", "3", "4", "none", "[13, 9, 2, 4]", "temple", "2", "true", "none",
    "[4, 6]", "[1, 2, 3, 4]", "[1, 2, 3, 4]",
  ]);
});
test("collection methods including closure callbacks", () => {
  const source = [
    "let a = [1, 2, 3, 4]",
    "print(a.map(fn(x) { return x * x }))",
    "print(a.filter(fn(x) { return x % 2 == 0 }))",
    "print(a.reduce(fn(acc, x) { return acc + x }, 100))",
    "print(a.find(fn(x) { return x > 2 }))",
    "print(a.join(\"-\"))",
    "print(a.includes(3)) print(a.index_of(4))",
    "print(\" Paw \".trim().lower())",
    "print(\"a,b,c\".split(\",\"))",
  ].join("\n");
  assert.deepEqual(outputOf(source), [
    "[1, 4, 9, 16]", "[2, 4]", "110", "3", "1-2-3-4", "true", "3", "paw", "[a, b, c]",
  ]);
});
test("match literal, bind, wildcard and tag patterns", () => {
  const source = [
    "fn describe(x) {",
    "  match x {",
    "    0 => { return \"zero\" }",
    "    1 => { return \"one\" }",
    "    _ => { return \"many\" }",
    "  }",
    "}",
    "print(describe(0)) print(describe(1)) print(describe(9))",
    "let cmd = {cmd: \"move\", arg: [3, 4]}",
    "match cmd {",
    "  move(x, y) => { print(x + y) }",
    "  _ => { print(\"other\") }",
    "}",
    "match 41 {",
    "  v => { print(v + 1) }",
    "}",
  ].join("\n");
  assert.deepEqual(outputOf(source), ["zero", "one", "many", "7", "42"]);
});
test("fib recursion", () => {
  const source = "fn fib(n) { if n < 2 { return n } return fib(n - 1) + fib(n - 2) } print(fib(20))";
  assert.deepEqual(outputOf(source), ["6765"]);
});
test("mutual recursion through globals", () => {
  const source = [
    "fn isEven(n) { if n == 0 { return true } return isOdd(n - 1) }",
    "fn isOdd(n) { if n == 0 { return false } return isEven(n - 1) }",
    "print(isEven(10)) print(isOdd(7))",
  ].join("\n");
  assert.deepEqual(outputOf(source), ["true", "true"]);
});
test("deep recursion uses VM frames, not the JS stack", () => {
  const source = "fn count(n) { if n == 0 { return 0 } return 1 + count(n - 1) } print(count(500))";
  assert.deepEqual(outputOf(source, {}, { maxDepth: 2000 }), ["500"]);
});
test("closures capture and mutate upvalues independently", () => {
  const source = [
    "fn counter(start) {",
    "  let n = start",
    "  return fn() { n = n + 1 return n }",
    "}",
    "let a = counter(10)",
    "let b = counter(100)",
    "print(a()) print(a()) print(b())",
  ].join("\n");
  assert.deepEqual(outputOf(source), ["11", "12", "101"]);
});
test("nested closures capture through several frames", () => {
  const source = [
    "fn outer(x) {",
    "  let y = x * 2",
    "  return fn(z) {",
    "    let w = z + 1",
    "    return fn() { return x + y + w }",
    "  }",
    "}",
    "print(outer(10)(5)())",
  ].join("\n");
  assert.deepEqual(outputOf(source), ["36"]);
});
test("each for-in iteration captures its own binding", () => {
  const source = [
    "let fns = []",
    "for x in [1, 2, 3] {",
    "  fns.push(fn() { return x * 10 })",
    "}",
    "print(fns[0]()) print(fns[1]()) print(fns[2]())",
  ].join("\n");
  assert.deepEqual(outputOf(source), ["10", "20", "30"]);
});
test("block-scoped locals are captured after the block ends", () => {
  const source = [
    "let getter = null",
    "fn make() {",
    "  let secret = 42",
    "  getter = fn() { return secret }",
    "  secret = 43",
    "}",
    "make()",
    "print(getter())",
  ].join("\n");
  assert.deepEqual(outputOf(source), ["43"]);
});
test("defaults, named arguments and spread calls", () => {
  const source = [
    "fn greet(name, punct = \"!\") { return \"hi \" + name + punct }",
    "print(greet(\"osaka\"))",
    "print(greet(\"osaka\", punct = \"?\"))",
    "fn sum3(a, b, c) { return a + b + c }",
    "let args = [1, 2, 3]",
    "print(sum3(...args))",
    "print(sum3(c = 30, a = 1, b = 2))",
  ].join("\n");
  assert.deepEqual(outputOf(source), ["hi osaka!", "hi osaka?", "6", "33"]);
});
test("named function expression can call itself", () => {
  const source = "let fact = fn fact(n) { if n <= 1 { return 1 } return n * fact(n - 1) } print(fact(6))";
  assert.deepEqual(outputOf(source), ["720"]);
});
test("increment and decrement on locals, members and index", () => {
  const source = [
    "fn f() {",
    "  let i = 5",
    "  print(i++) print(i) print(++i) print(--i)",
    "  let o = {n: 10}",
    "  print(o.n++) print(o.n)",
    "  let a = [7]",
    "  print(++a[0]) print(a[0])",
    "}",
    "f()",
  ].join("\n");
  assert.deepEqual(outputOf(source), ["5", "6", "7", "6", "10", "11", "8", "8"]);
});
test("stdlib functions run through the VM", () => {
  const source = [
    "print(len([1, 2, 3])) print(type(1)) print(type(\"x\")) print(type([]))",
    "print(abs(-3)) print(floor(1.9)) print(max(1, 9, 4)) print(min(1, 9, 4))",
    "print(keys({a: 1, b: 2})) print(has({a: 1}, \"a\"))",
    "print(range(3)) print(range(1, 4))",
    "seed_random(42)",
    "print(random(100) == random(100))",
  ].join("\n");
  assert.deepEqual(outputOf(source), [
    "3", "number", "string", "array", "3", "1", "9", "1",
    "[a, b]", "true", "[0, 1, 2]", "[1, 2, 3]", "false",
  ]);
});
test("errors carry pawlang lines and VM stack traces", () => {
  assert.throws(() => runPawVM("let x = 1\nprint(nope)"), /line 2: undefined variable 'nope'/);
  assert.throws(() => runPawVM("print(1 / 0)"), /division by zero/);
  assert.throws(() => runPawVM("fn f(a) { return a } print(f())"), /missing argument 'a'/);
  assert.throws(() => runPawVM("fn f(a) { return a } print(f(1, 2))"), /takes 1 argument/);
  assert.throws(() => runPawVM("let x = 1 x()"), /not a function/);
  assert.throws(() => compile("break"), /outside a loop/);
  assert.throws(() => compile("fn f() { const x = 1 x = 2 }"), /cannot assign to const/);
  try {
    runPawVM("fn boom() {\n  return missing + 1\n}\nboom()");
    assert.fail("should throw");
  } catch (error) {
    assert.equal(error.line, 2);
    assert.equal(error.vmStackTrace[0].functionName, "boom");
  }
});
test("step limit stops infinite loops", () => {
  assert.throws(() => runPawVM("while true { }", {}, { maxSteps: 1000 }), /step limit exceeded/);
});
test("disassembler shows opcodes, constants and jump targets", () => {
  const text = disassembleSource("fn add(a, b) {\n  return a + b\n}\nprint(add(1, 2))");
  assert.match(text, /== fn add/);
  assert.match(text, /GET_LOCAL/);
  assert.match(text, /ADD/);
  assert.match(text, /CLOSURE/);
  assert.match(text, /constants:/);
  const loopText = disassembleSource("let i = 0\nwhile i < 3 { i = i + 1 }");
  assert.match(loopText, /JUMP_IF_FALSE.*-> \d+/);
  assert.match(loopText, /LOOP.*-> \d+/);
  assert.equal(opcodeName(Op.CALL), "CALL");
});
test("bytecode serializes and reloads", () => {
  const proto = compile("fn fib(n) { if n < 2 { return n } return fib(n - 1) + fib(n - 2) } print(fib(12))");
  const revived = FunctionProto.fromJSON(JSON.parse(JSON.stringify(proto.toJSON())));
  assert.deepEqual(revived.validate(), []);
  const vm = new PawVM();
  const result = vm.run(revived);
  assert.deepEqual(result.output, ["144"]);
  const stats = bytecodeStats(proto);
  assert.equal(stats.functions, 2);
  assert.ok(stats.instructions > 10);
  assert.ok(stats.byOpcode.CALL >= 1);
});
test("mark-sweep GC frees unreachable objects and keeps roots", () => {
  const vm = new PawVM();
  vm.run([
    "let keep = {items: [1, 2, 3]}",
    "for let i = 0; i < 100; i++ {",
    "  let junk = {a: [i, i + 1], b: {c: i}}",
    "}",
    "print(keep.items)",
  ].join("\n"));
  const before = vm.heap.stats();
  const result = vm.collectGarbage();
  assert.ok(result.freed > 100, `expected many freed, got ${result.freed}`);
  assert.ok(result.after < before.live);
  assert.ok(result.freedByKind.array > 0);
  assert.ok(result.freedByKind.object > 0);
  assert.deepEqual(vm.run("print(keep.items)").output, ["[1, 2, 3]"]);
});
test("GC handles cycles and closures as roots", () => {
  const vm = new PawVM();
  const out = vm.run([
    "let a = []",
    "a.push(a)",
    "fn make() { let secret = [42] return fn() { return secret[0] } }",
    "let getter = make()",
    "print(a)",
    "print(getter())",
  ].join("\n")).output;
  assert.deepEqual(out, ["[[...]]", "42"]);
  vm.collectGarbage();
  assert.deepEqual(vm.run("print(getter()) print(a[0] == a)").output, ["42", "true"]);
});
test("automatic GC runs at the allocation threshold", () => {
  const vm = new PawVM({}, { gcThreshold: 16 });
  const out = vm.run([
    "let total = 0",
    "for let i = 0; i < 200; i++ {",
    "  let junk = [i, {x: i}]",
    "  total = total + junk[0]",
    "}",
    "print(total)",
  ].join("\n")).output;
  assert.deepEqual(out, ["19900"]);
  assert.ok(vm.heap.stats().collections > 0);
});
test("heap unit: mark from explicit roots only", () => {
  const heap = new Heap({ threshold: 100000 });
  const keep = heap.trackDeep({ child: [1, 2] });
  heap.trackDeep({ junk: [3, 4] });
  heap.trackDeep([5, 6]);
  const result = heap.collect([keep]);
  assert.equal(result.freed, 3);
  assert.equal(heap.liveCount(), 2);
  assert.ok(heap.isTracked(keep));
  assert.ok(heap.stats().totalFreed >= 3);
});
test("debugger breakpoint pauses and inspects locals", () => {
  const source = [
    "fn add(a, b) {",
    "  let sum = a + b",
    "  return sum",
    "}",
    "let total = add(20, 22)",
    "print(total)",
  ].join("\n");
  const { vm, debugger: dbg } = createDebugSession(source);
  const breakpoint = dbg.setBreakpoint(3);
  const paused = dbg.continue();
  assert.equal(paused.state, "paused");
  assert.equal(paused.pause.reason, "breakpoint");
  assert.equal(paused.pause.breakpointId, breakpoint.id);
  assert.equal(dbg.currentLocation().functionName, "add");
  assert.equal(dbg.currentLocation().line, 3);
  assert.deepEqual(dbg.locals(), { a: 20, b: 22, sum: 42 });
  assert.equal(dbg.variable("sum"), 42);
  assert.equal(dbg.stackTrace()[0].functionName, "add");
  assert.match(dbg.formatInspect(), /sum = 42/);
  const done = dbg.continue();
  assert.equal(done.state, "done");
  assert.deepEqual(vm.output, ["42"]);
  assert.equal(breakpoint.hitCount, 1);
});
test("debugger step over, step into and step out", () => {
  const source = [
    "fn add(a, b) {",
    "  let sum = a + b",
    "  return sum",
    "}",
    "let total = add(1, 2)",
    "print(total)",
  ].join("\n");
  const session = createDebugSession(source);
  session.debugger.setBreakpoint(5);
  session.debugger.continue();
  assert.equal(session.debugger.currentLocation().line, 5);
  const into = session.debugger.stepInto();
  assert.equal(into.state, "paused");
  assert.equal(session.debugger.currentLocation().functionName, "add");
  const out = session.debugger.stepOut();
  assert.equal(out.state, "paused");
  assert.equal(session.debugger.currentLocation().functionName, "<script>");
  const done = session.debugger.continue();
  assert.equal(done.state, "done");
  assert.deepEqual(session.vm.output, ["3"]);
  const second = createDebugSession(source);
  second.debugger.setBreakpoint(5);
  second.debugger.continue();
  const over = second.debugger.stepOver();
  assert.equal(over.state, "paused");
  assert.equal(second.debugger.currentLocation().line, 6);
  assert.equal(second.debugger.variable("total"), 3);
  second.debugger.continue();
  assert.deepEqual(second.vm.output, ["3"]);
});
test("debugger conditional breakpoint and loop hits", () => {
  const source = [
    "let total = 0",
    "for let i = 0; i < 5; i++ {",
    "  total = total + i",
    "}",
    "print(total)",
  ].join("\n");
  const { vm, debugger: dbg } = createDebugSession(source);
  dbg.setBreakpoint(3, {
    condition: (location, vmInstance, debuggerInstance) => debuggerInstance.variable("i") === 3,
  });
  const paused = dbg.continue();
  assert.equal(paused.state, "paused");
  assert.equal(dbg.variable("i"), 3);
  assert.equal(dbg.variable("total"), 3);
  dbg.continue();
  assert.deepEqual(vm.output, ["10"]);
  const plain = createDebugSession(source);
  const breakpoint = plain.debugger.setBreakpoint(3);
  let hits = 0;
  let outcome = plain.debugger.continue();
  while (outcome.state === "paused") {
    hits++;
    outcome = plain.debugger.continue();
  }
  assert.equal(hits, 5);
  assert.equal(breakpoint.hitCount, 5);
  assert.deepEqual(plain.vm.output, ["10"]);
});
test("debugger inspects upvalues of a closure frame", () => {
  const source = [
    "fn counter() {",
    "  let n = 41",
    "  return fn() {",
    "    n = n + 1",
    "    return n",
    "  }",
    "}",
    "let inc = counter()",
    "print(inc())",
  ].join("\n");
  const { debugger: dbg } = createDebugSession(source);
  dbg.setBreakpoint(5);
  dbg.continue();
  assert.equal(dbg.upvalues().n, 42);
  assert.equal(dbg.variable("n"), 42);
  dbg.continue();
});
test("profiler counts instructions, calls and hot functions", () => {
  const vm = new PawVM();
  vm.run("fn fib(n) { if n < 2 { return n } return fib(n - 1) + fib(n - 2) } print(fib(10))");
  const report = vm.profiler.report();
  assert.equal(report.functions.fib.calls, 177);
  assert.ok(report.totalInstructions > 1000);
  assert.ok(report.opcodeCounts.CALL >= 177);
  assert.ok(report.opcodeCounts.RETURN >= 177);
  assert.equal(report.hotFunctions[0].name, "fib");
  assert.ok(report.maxCallDepth >= 10);
  assert.match(vm.profiler.formatReport(), /hot opcodes:/);
  assert.match(vm.profiler.formatReport(), /fib/);
});
test("line coverage reports covered and uncovered lines", () => {
  const source = [
    "fn classify(n) {",
    "  if n > 0 {",
    "    return \"pos\"",
    "  }",
    "  return \"other\"",
    "}",
    "print(classify(1))",
  ].join("\n");
  const vm = new PawVM();
  vm.run(source);
  const report = vm.coverage.report();
  assert.ok(report.covered.includes(3));
  assert.ok(report.uncovered.includes(5));
  assert.ok(report.percent < 100);
  assert.ok(report.percent > 0);
  assert.ok(vm.coverage.hitsForLine(3) >= 1);
  assert.match(vm.coverage.formatReport(source), /line coverage:/);
  const classify = report.functions.find((fn) => fn.name === "classify");
  assert.ok(classify.uncovered.includes(5));
});
test("VM matches the tree-walking interpreter on sample programs", () => {
  const programs = [
    "let a = [5, 3, 8] a.sort() print(a) print(a.len)",
    "fn f(n) { let s = 0 for x in 1..n { s = s + x } return s } print(f(10))",
    "let o = {x: 1} o.x += 4 o.y = o.x * 2 print(o)",
    "print(\"temple\"[0]) print(\"temple\".len) print(2 in [1, 2, 3]) print(9 not in [1])",
    "let s = \"\" for i in 0..<5 { if i % 2 == 0 { s = s + str(i) } } print(s)",
    "fn make(x) { return fn(y) { return x + y } } print(make(30)(12))",
    "match {cmd: \"beep\", arg: [880]} { beep(f) => { print(f) } _ => { print(0) } }",
    "print([1, 2] == [1, 2]) print({a: 1} == {a: 1}) print([1] != [2])",
  ];
  for (const program of programs) {
    assert.deepEqual(outputOf(program), runPawLang(program).output, program);
  }
});
test("globals persist across eval calls on one VM", () => {
  const vm = new PawVM();
  vm.run("let x = 40");
  assert.equal(vm.run("x + 2").value, 42);
  vm.defineGlobal("hostValue", 7);
  assert.deepEqual(vm.run("print(hostValue)").output, ["7"]);
});
test("host print hook receives VM output", () => {
  const lines = [];
  const result = runPawVM("print(\"hello\") print(1 + 1)", { print: (line) => lines.push(line) });
  assert.deepEqual(lines, ["hello", "2"]);
  assert.deepEqual(result.output, ["hello", "2"]);
});
test("PawDebugger can attach to an existing VM", () => {
  const vm = new PawVM();
  const dbg = new PawDebugger(vm);
  dbg.load("let x = 1\nprint(x)");
  dbg.setBreakpoint(2);
  const paused = dbg.continue();
  assert.equal(paused.state, "paused");
  assert.equal(dbg.variable("x"), 1);
  dbg.clearAllBreakpoints();
  assert.equal(dbg.listBreakpoints().length, 0);
  assert.equal(dbg.continue().state, "done");
});
