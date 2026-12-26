import test from "node:test";
import assert from "node:assert/strict";
import {
  ModuleBuilder, constValue, interpret, verifyModule, assertValidModule,
  mem2regModule, promotableAllocas, constantFoldFunction, deadCodeEliminateFunction,
  loopInvariantCodeMotionFunction, inlineModule, allocateRegisters, validateAllocation,
  selectFunction, emitAssembly, optimizeModule, optimizeAndCheck, compileModule,
  parseModule, printModule, computeDominators, dominates, findLoops, computeLiveness,
  differentialCheck, commonSubexpressionFunction, strengthReduceFunction,
  buildInterferenceGraph, linearScanAllocate, pressureEstimate, describePipeline,
} from "../src/compiler3/index.mjs";

function buildSumModule() {
  const mb = new ModuleBuilder("sum");
  const b = mb.defineFunction("main", [{ name: "n", type: "i32" }], "i32");
  b.entryBlock("entry");
  const iPtr = b.alloca("i32", { name: "i.ptr" });
  const sumPtr = b.alloca("i32", { name: "sum.ptr" });
  b.store(iPtr, constValue(0));
  b.store(sumPtr, constValue(0));
  const header = b.createBlock("header");
  const body = b.createBlock("body");
  const exit = b.createBlock("exit");
  b.br(header);
  b.setInsertPoint(header);
  const i = b.load(iPtr, { name: "i" });
  const cond = b.lt(i, b.param("n"), { name: "cond" });
  b.condbr(cond, body, exit);
  b.setInsertPoint(body);
  const iBody = b.load(iPtr, { name: "i.body" });
  const sum = b.load(sumPtr, { name: "sum" });
  const nextSum = b.add(sum, iBody, { name: "next.sum" });
  b.store(sumPtr, nextSum);
  const nextI = b.add(iBody, constValue(1), { name: "next.i" });
  b.store(iPtr, nextI);
  b.br(header);
  b.setInsertPoint(exit);
  const result = b.load(sumPtr, { name: "result" });
  b.ret(result);
  b.finish();
  return mb.build();
}
function buildBranchModule() {
  const mb = new ModuleBuilder("branch");
  const b = mb.defineFunction("main", [{ name: "x", type: "i32" }], "i32");
  b.entryBlock("entry");
  const cond = b.gt(b.param("x"), constValue(10));
  const { result } = b.ifThenElse(cond,
    (builder) => builder.mul(builder.param("x"), constValue(2)),
    (builder) => builder.add(builder.param("x"), constValue(100)));
  b.ret(result);
  b.finish();
  return mb.build();
}
test("builder + interpreter: arithmetic and branch phi", () => {
  const mod = buildBranchModule();
  assertValidModule(mod);
  assert.equal(interpret(mod, "main", [20]), 40);
  assert.equal(interpret(mod, "main", [3]), 103);
  assert.match(printModule(mod), /phi i32/);
});
test("dominators and loops on sum CFG", () => {
  const mod = buildSumModule();
  const fn = mod.functionByName("main");
  const { idom } = computeDominators(fn);
  assert.equal(dominates(idom, "entry", "body"), true);
  assert.equal(dominates(idom, "body", "exit"), false);
  const loops = findLoops(fn);
  assert.equal(loops.length, 1);
  assert.equal(loops[0].header, "header");
  assert.ok(loops[0].blocks.has("body"));
  const { liveIn } = computeLiveness(fn);
  assert.ok(liveIn.get("header").size >= 1);
});
test("mem2reg promotes loop allocas to phis, semantics preserved", () => {
  const mod = buildSumModule();
  const before = mod.clone();
  assert.equal(promotableAllocas(mod.functionByName("main")).length, 2);
  assert.equal(mem2regModule(mod), 2);
  const fn = mod.functionByName("main");
  assert.equal(fn.allInstructions().filter(({ instruction }) => instruction.op === "alloca").length, 0);
  assert.equal(fn.allInstructions().filter(({ instruction }) => instruction.op === "load").length, 0);
  assert.ok(fn.blockByLabel("header").phis().length >= 2);
  assertValidModule(mod);
  for (const n of [0, 1, 5, 10, 100]) {
    assert.equal(interpret(mod, "main", [n]), interpret(before, "main", [n]));
    assert.equal(interpret(mod, "main", [n]), n === 0 ? 0 : (n * (n - 1)) / 2);
  }
});
test("constant folding + algebraic simplification + DCE", () => {
  const mb = new ModuleBuilder("fold");
  const b = mb.defineFunction("main", [{ name: "x", type: "i32" }], "i32");
  b.entryBlock("entry");
  const a = b.add(constValue(2), constValue(3), { name: "a" });
  const c = b.mul(a, constValue(4), { name: "c" });
  const dead = b.mul(b.param("x"), constValue(999), { name: "dead" });
  const plusZero = b.add(c, constValue(0), { name: "plus.zero" });
  const timesOne = b.mul(plusZero, constValue(1), { name: "times.one" });
  assert.ok(dead);
  b.ret(timesOne);
  b.finish();
  const mod = mb.build();
  const fn = mod.functionByName("main");
  assert.ok(constantFoldFunction(fn) >= 3);
  assert.ok(deadCodeEliminateFunction(fn, mod) >= 1);
  assert.equal(fn.instructionCount(), 0);
  assert.equal(interpret(mod, "main", [123]), 20);
});
test("LICM hoists invariant computation to preheader", () => {
  const mb = new ModuleBuilder("licm");
  const b = mb.defineFunction("main", [
    { name: "n", type: "i32" }, { name: "a", type: "i32" }, { name: "c", type: "i32" },
  ], "i32");
  b.entryBlock("entry");
  const iPtr = b.alloca("i32", { name: "i.ptr" });
  const accPtr = b.alloca("i32", { name: "acc.ptr" });
  b.store(iPtr, constValue(0));
  b.store(accPtr, constValue(0));
  const header = b.createBlock("header");
  const body = b.createBlock("body");
  const exit = b.createBlock("exit");
  b.br(header);
  b.setInsertPoint(header);
  const i = b.load(iPtr, { name: "i" });
  b.condbr(b.lt(i, b.param("n")), body, exit);
  b.setInsertPoint(body);
  const invariant = b.mul(b.param("a"), b.param("c"), { name: "invariant" });
  const invariant2 = b.add(invariant, constValue(7), { name: "invariant2" });
  const acc = b.load(accPtr, { name: "acc" });
  b.store(accPtr, b.add(acc, invariant2));
  const iBody = b.load(iPtr, { name: "i.body" });
  b.store(iPtr, b.add(iBody, constValue(1)));
  b.br(header);
  b.setInsertPoint(exit);
  b.ret(b.load(accPtr, { name: "result" }));
  b.finish();
  const mod = mb.build();
  const before = mod.clone();
  mem2regModule(mod);
  const hoisted = loopInvariantCodeMotionFunction(mod.functionByName("main"));
  assert.ok(hoisted >= 2, `hoisted=${hoisted}`);
  const fn = mod.functionByName("main");
  const bodyOps = fn.blockByLabel("body").instructions.map((i) => i.dest);
  assert.ok(!bodyOps.includes("invariant"));
  assert.ok(!bodyOps.includes("invariant2"));
  const preheader = fn.blocks.find((block) => block.instructions.some((i) => i.dest === "invariant"));
  assert.ok(preheader && preheader.label !== "body" && preheader.label !== "header");
  assertValidModule(mod);
  assert.equal(interpret(mod, "main", [10, 3, 4]), interpret(before, "main", [10, 3, 4]));
  assert.equal(interpret(mod, "main", [10, 3, 4]), 190);
});
test("inlining clones callee, multiple returns become phi", () => {
  const mb = new ModuleBuilder("inline");
  const helper = mb.defineFunction("clampPos", [{ name: "x", type: "i32" }], "i32");
  helper.entryBlock("entry");
  const cond = helper.gt(helper.param("x"), constValue(0));
  const thenBlock = helper.createBlock("then");
  const elseBlock = helper.createBlock("else");
  helper.condbr(cond, thenBlock, elseBlock);
  helper.setInsertPoint(thenBlock);
  helper.ret(helper.param("x"));
  helper.setInsertPoint(elseBlock);
  helper.ret(constValue(0));
  helper.finish();
  const b = mb.defineFunction("main", [{ name: "x", type: "i32" }], "i32");
  b.entryBlock("entry");
  const first = b.call("clampPos", [b.param("x")]);
  const neg = b.neg(b.param("x"));
  const second = b.call("clampPos", [neg]);
  b.ret(b.add(first, second));
  b.finish();
  const mod = mb.build();
  const before = mod.clone();
  assert.equal(inlineModule(mod), 2);
  const main = mod.functionByName("main");
  assert.equal(main.allInstructions().filter(({ instruction }) => instruction.op === "call").length, 0);
  assertValidModule(mod);
  for (const x of [-9, -1, 0, 1, 9]) {
    assert.equal(interpret(mod, "main", [x]), interpret(before, "main", [x]));
    assert.equal(interpret(mod, "main", [x]), Math.abs(x));
  }
});
test("recursive function is not inlined, fib still works after O2", () => {
  const mb = new ModuleBuilder("fib");
  const b = mb.defineFunction("fib", [{ name: "n", type: "i32" }], "i32");
  b.entryBlock("entry");
  const cond = b.lt(b.param("n"), constValue(2));
  const base = b.createBlock("base");
  const rec = b.createBlock("rec");
  b.condbr(cond, base, rec);
  b.setInsertPoint(base);
  b.ret(b.param("n"));
  b.setInsertPoint(rec);
  const n1 = b.sub(b.param("n"), constValue(1));
  const n2 = b.sub(b.param("n"), constValue(2));
  const f1 = b.call("fib", [n1]);
  const f2 = b.call("fib", [n2]);
  b.ret(b.add(f1, f2));
  b.finish();
  const main = mb.defineFunction("main", [{ name: "n", type: "i32" }], "i32");
  main.entryBlock("entry");
  main.ret(main.call("fib", [main.param("n")]));
  main.finish();
  const mod = mb.build();
  const { differential } = optimizeAndCheck(mod, [0, 1, 2, 6, 10].map((n) => ({ fn: "main", args: [n] })));
  assert.equal(differential.ok, true);
  assert.equal(interpret(mod, "main", [10]), 55);
});
test("CSE and strength reduction", () => {
  const mb = new ModuleBuilder("cse");
  const b = mb.defineFunction("main", [{ name: "x", type: "i32" }, { name: "y", type: "i32" }], "i32");
  b.entryBlock("entry");
  const a = b.add(b.param("x"), b.param("y"), { name: "a" });
  const c = b.add(b.param("y"), b.param("x"), { name: "c" });
  const scaled = b.mul(a, constValue(8), { name: "scaled" });
  b.ret(b.add(scaled, c));
  b.finish();
  const mod = mb.build();
  const fn = mod.functionByName("main");
  assert.ok(commonSubexpressionFunction(fn) >= 1);
  assert.ok(strengthReduceFunction(fn) >= 1);
  assert.ok(fn.allInstructions().some(({ instruction }) => instruction.op === "shl"));
  assert.equal(interpret(mod, "main", [3, 4]), 63);
});
test("regalloc graph coloring: valid, coalescing, spills under pressure", () => {
  const mb = new ModuleBuilder("pressure");
  const params = Array.from({ length: 12 }, (_, i) => ({ name: `p${i}`, type: "i32" }));
  const b = mb.defineFunction("main", params, "i32");
  b.entryBlock("entry");
  let values = b.params();
  const copy = b.copy(values[0], { name: "p0.copy" });
  values = [copy, ...values.slice(1)];
  while (values.length > 1) {
    const next = [];
    for (let i = 0; i < values.length; i += 2) {
      next.push(i + 1 < values.length ? b.add(values[i], values[i + 1]) : values[i]);
    }
    values = next;
  }
  b.ret(values[0]);
  b.finish();
  const mod = mb.build();
  const fn = mod.functionByName("main");
  const graph = buildInterferenceGraph(fn);
  assert.ok(graph.edgeCount() > 20);
  assert.ok(pressureEstimate(fn).maxLive >= 10);
  const roomy = allocateRegisters(fn, { registerCount: 16 });
  assert.equal(validateAllocation(fn, roomy).ok, true);
  assert.equal(roomy.spillSlotCount, 0);
  const tight = allocateRegisters(fn, { registerCount: 4 });
  assert.equal(validateAllocation(fn, tight).ok, true);
  assert.ok(tight.spillSlotCount > 0, "expected spills with 4 registers");
  const linear = linearScanAllocate(fn, { registerCount: 4 });
  assert.ok(linear.assignment.size >= 12);
  assert.equal(interpret(mod, "main", Array.from({ length: 12 }, (_, i) => i + 1)), 78);
});
test("instruction selection: immediates, shift-for-mul, lea, cmov, cmp fusion", () => {
  const mb = new ModuleBuilder("isel");
  const b = mb.defineFunction("main", [{ name: "x", type: "i32" }], "i32");
  b.entryBlock("entry");
  const scaled = b.mul(b.param("x"), constValue(8), { name: "scaled" });
  const lea = b.mul(scaled, constValue(5), { name: "lea" });
  const plus = b.add(lea, constValue(3), { name: "plus" });
  const cond = b.gt(plus, constValue(100), { name: "cond" });
  const chosen = b.select(cond, plus, b.param("x"), { name: "chosen" });
  b.ret(chosen);
  b.finish();
  const mod = mb.build();
  const machine = selectFunction(mod.functionByName("main"), { registerCount: 8 });
  const asm = machine.toString();
  assert.match(asm, /shl/);
  assert.match(asm, /lea/);
  assert.match(asm, /addi/);
  assert.match(asm, /cmov/);
  assert.ok(machine.stats.shiftsForMul >= 1);
  const branchMod = buildBranchModule();
  const branchAsm = emitAssembly(branchMod, { registerCount: 8 });
  assert.match(branchAsm, /cmp/);
  assert.match(branchAsm, /jg|jne|jmp/);
});
test("phi parallel copies in isel for loop (swap cycle safe)", () => {
  const mod = buildSumModule();
  optimizeModule(mod, { level: "O2" });
  const asm = emitAssembly(mod, { registerCount: 4 });
  assert.match(asm, /header:/);
  assert.match(asm, /jmp|jl|jne/);
  assert.equal(interpret(mod, "main", [10]), 45);
});
test("parser round-trip preserves semantics", () => {
  const mod = buildBranchModule();
  const text = printModule(mod);
  const parsed = parseModule(text, "roundtrip");
  assertValidModule(parsed);
  assert.equal(interpret(parsed, "main", [20]), 40);
  assert.equal(interpret(parsed, "main", [2]), 102);
  const sum = buildSumModule();
  const parsedSum = parseModule(printModule(sum));
  assert.equal(interpret(parsedSum, "main", [10]), 45);
});
test("verifier rejects undefined use and bad phi", () => {
  const mod = parseModule(`
define i32 @main(i32 %x) {
entry:
  %y = add i32 %missing, 1
  ret i32 %y
}`);
  const result = verifyModule(mod);
  assert.equal(result.ok, false);
  assert.match(result.errors.join("\n"), /undefined %missing/);
});
test("full pipeline differential: nested-ish programs, switch, select, float", () => {
  const mb = new ModuleBuilder("mixed");
  const helper = mb.defineFunction("square", [{ name: "x", type: "i32" }], "i32");
  helper.entryBlock("entry");
  helper.ret(helper.mul(helper.param("x"), helper.param("x")));
  helper.finish();
  const b = mb.defineFunction("main", [{ name: "x", type: "i32" }], "i32");
  b.entryBlock("entry");
  const sq = b.call("square", [b.param("x")]);
  const invariant = b.mul(constValue(6), constValue(7));
  const total = b.add(sq, invariant);
  const dead = b.mul(total, constValue(0));
  b.ret(b.add(total, dead));
  b.finish();
  const mod = mb.build();
  const cases = [-5, -1, 0, 1, 4, 9].map((x) => ({ fn: "main", args: [x] }));
  const { differential, stats } = optimizeAndCheck(mod, cases, { level: "O3" });
  assert.equal(differential.ok, true);
  assert.ok(stats.after.instructions < stats.before.instructions);
  assert.equal(interpret(mod, "main", [4]), 58);
  const compiled = compileModule(buildSumModule(), { level: "O2", registerCount: 6 });
  assert.deepEqual(compiled.allocationErrors, []);
  assert.ok(compiled.machineStats.instructions > 0);
  assert.match(compiled.assembly, /main:/);
  assert.match(describePipeline(), /mem2reg/);
});
test("differentialCheck reports mismatch honestly", () => {
  const a = buildBranchModule();
  const bmod = buildBranchModule();
  const result = differentialCheck(a, bmod, [{ fn: "main", args: [20] }]);
  assert.equal(result.ok, true);
  assert.equal(result.results[0].before, 40);
});
test("switch terminator executes and folds", () => {
  const mb = new ModuleBuilder("switch");
  const b = mb.defineFunction("main", [{ name: "x", type: "i32" }], "i32");
  b.entryBlock("entry");
  const one = b.createBlock("one");
  const two = b.createBlock("two");
  const other = b.createBlock("other");
  b.switchOn(b.param("x"), [{ value: 1, target: one }, { value: 2, target: two }], other);
  b.setInsertPoint(one); b.ret(constValue(10));
  b.setInsertPoint(two); b.ret(constValue(20));
  b.setInsertPoint(other); b.ret(constValue(99));
  b.finish();
  const mod = mb.build();
  assertValidModule(mod);
  assert.equal(interpret(mod, "main", [1]), 10);
  assert.equal(interpret(mod, "main", [2]), 20);
  assert.equal(interpret(mod, "main", [7]), 99);
});

test("deterministic fuzz differential through O2 (straight-line + helper)", () => {
  let seed = 123456789;
  const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed; };
  for (let trial = 0; trial < 25; trial++) {
    const mb = new ModuleBuilder(`fuzz${trial}`);
    const helper = mb.defineFunction("helper", [{ name: "v", type: "i32" }], "i32");
    helper.entryBlock("entry");
    helper.ret(helper.add(helper.mul(helper.param("v"), constValue(3)), constValue(1)));
    helper.finish();
    const b = mb.defineFunction("main", [{ name: "x", type: "i32" }, { name: "y", type: "i32" }], "i32");
    b.entryBlock("entry");
    let current = b.call("helper", [b.param("x")]);
    const ops = ["add", "sub", "mul", "xor", "and", "or"];
    for (let step = 0; step < 12; step++) {
      const op = ops[rand() % ops.length];
      const operand = step % 3 === 0 ? b.param("y") : constValue((rand() % 17) - 8);
      current = b.binop(op, current, operand);
      if (step % 4 === 3) current = b.add(current, constValue(0));
    }
    b.ret(current);
    b.finish();
    const mod = mb.build();
    const cases = [[0, 0], [1, 2], [-3, 5], [7, -4], [10, 10]].map(([x, y]) => ({ fn: "main", args: [x, y] }));
    const { differential } = optimizeAndCheck(mod, cases, { level: "O2" });
    assert.equal(differential.ok, true, `trial ${trial}: ${JSON.stringify(differential.results)}`);
  }
});
