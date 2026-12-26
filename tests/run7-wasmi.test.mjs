import test from "node:test";
import assert from "node:assert/strict";
import {
  Global,
  Instr,
  Memory,
  ModuleBuilder,
  Table,
  compile,
  i32Expr,
  i64Expr,
  instantiate,
  instr,
  refFuncExpr,
  refNullExpr,
  validate,
} from "../src/wasmi/index.mjs";

async function both(bytes, imports = {}) {
  const ours = instantiate(bytes, imports);
  const nativeImports = {};
  for (const [mod, entries] of Object.entries(imports)) {
    nativeImports[mod] = {};
    for (const [name, value] of Object.entries(entries)) {
      if (value instanceof Memory) {
        const mem = new WebAssembly.Memory({
          initial: value.pageCount,
          maximum: value.limits.max === null ? undefined : Number(value.limits.max),
        });
        new Uint8Array(mem.buffer).set(new Uint8Array(value.buffer));
        nativeImports[mod][name] = mem;
      } else if (value instanceof Table) {
        nativeImports[mod][name] = new WebAssembly.Table({
          initial: value.length,
          maximum: value.limits.max === null ? undefined : Number(value.limits.max),
          element: value.elementType,
        });
      } else if (value instanceof Global) {
        nativeImports[mod][name] = new WebAssembly.Global(
          { value: value.valueType, mutable: value.mutable },
          value.value,
        );
      } else {
        nativeImports[mod][name] = value;
      }
    }
  }
  const { instance } = await WebAssembly.instantiate(bytes, nativeImports);
  return { ours: ours.exports, native: instance.exports, oursInstance: ours, nativeInstance: instance };
}
function assertSame(actual, expected, label) {
  if (typeof expected === "number" && Number.isNaN(expected)) {
    assert.ok(Number.isNaN(actual), label);
    return;
  }
  assert.deepEqual(actual, expected, label);
}
async function compareCalls(bytes, name, argSets, imports = {}) {
  const { ours, native } = await both(bytes, imports);
  for (const args of argSets) {
    assertSame(ours[name](...args), native[name](...args), `${name}(${args})`);
  }
  return { ours, native };
}
function simpleFunc(params, results, bodyFn, locals = []) {
  const builder = new ModuleBuilder();
  const type = builder.addType(params, results);
  const body = instr();
  bodyFn(body);
  body.end();
  builder.addFunction(type, locals, body);
  builder.exportFunction("f", 0);
  return builder.build();
}

test("i32 arithmetic matches native", async () => {
  const bytes = simpleFunc(["i32", "i32"], ["i32"], (b) => {
    b.localGet(0).localGet(1).op("i32.add")
      .localGet(0).localGet(1).op("i32.mul")
      .op("i32.sub");
  });
  await compareCalls(bytes, "f", [[3, 4], [-5, 7], [2147483647, 2], [0, 0]]);
});

test("i32 division, shifts, rotations, bit counts", async () => {
  const builder = new ModuleBuilder();
  const type = builder.addType(["i32", "i32"], ["i32"]);
  const names = ["div_s", "div_u", "rem_s", "rem_u", "shl", "shr_s", "shr_u", "rotl", "rotr", "and", "or", "xor"];
  names.forEach((name, i) => {
    const body = instr().localGet(0).localGet(1).op(`i32.${name}`).end();
    builder.addFunction(type, [], body);
    builder.exportFunction(name, i);
  });
  const unary = builder.addType(["i32"], ["i32"]);
  ["clz", "ctz", "popcnt", "eqz"].forEach((name, i) => {
    const body = instr().localGet(0).op(`i32.${name}`).end();
    builder.addFunction(unary, [], body);
    builder.exportFunction(name, names.length + i);
  });
  const { ours, native } = await both(builder.build());
  for (const name of names) {
    for (const args of [[-100, 7], [100, -7], [-2147483648, 3], [123456, 13]]) {
      assertSame(ours[name](...args), native[name](...args), name);
    }
  }
  for (const name of ["clz", "ctz", "popcnt", "eqz"]) {
    for (const value of [0, 1, -1, 0x00f00000, 12345]) {
      assertSame(ours[name](value), native[name](value), name);
    }
  }
});

test("i64 arithmetic and comparisons match native", async () => {
  const builder = new ModuleBuilder();
  const type = builder.addType(["i64", "i64"], ["i64"]);
  const names = ["add", "sub", "mul", "div_s", "div_u", "rem_s", "rem_u", "and", "or", "xor", "shl", "shr_s", "shr_u", "rotl", "rotr"];
  names.forEach((name, i) => {
    builder.addFunction(type, [], instr().localGet(0).localGet(1).op(`i64.${name}`).end());
    builder.exportFunction(name, i);
  });
  const cmp = builder.addType(["i64", "i64"], ["i32"]);
  ["eq", "ne", "lt_s", "lt_u", "gt_s", "gt_u", "le_s", "le_u", "ge_s", "ge_u"].forEach((name, i) => {
    builder.addFunction(cmp, [], instr().localGet(0).localGet(1).op(`i64.${name}`).end());
    builder.exportFunction(`cmp_${name}`, names.length + i);
  });
  const { ours, native } = await both(builder.build());
  for (const name of names) {
    for (const args of [[-100n, 7n], [2n ** 62n, 12345n], [-1n, 3n]]) {
      assertSame(ours[name](...args), native[name](...args), name);
    }
  }
  for (const name of ["eq", "ne", "lt_s", "lt_u", "gt_s", "gt_u", "le_s", "le_u", "ge_s", "ge_u"]) {
    assertSame(ours[`cmp_${name}`](-1n, 1n), native[`cmp_${name}`](-1n, 1n), name);
  }
});

test("float arithmetic, min/max, sqrt, nearest", async () => {
  const builder = new ModuleBuilder();
  const f64 = builder.addType(["f64", "f64"], ["f64"]);
  ["add", "sub", "mul", "div", "min", "max", "copysign"].forEach((name, i) => {
    builder.addFunction(f64, [], instr().localGet(0).localGet(1).op(`f64.${name}`).end());
    builder.exportFunction(`f64_${name}`, i);
  });
  const unary = builder.addType(["f64"], ["f64"]);
  ["abs", "neg", "ceil", "floor", "trunc", "nearest", "sqrt"].forEach((name, i) => {
    builder.addFunction(unary, [], instr().localGet(0).op(`f64.${name}`).end());
    builder.exportFunction(`f64_${name}`, 7 + i);
  });
  const f32 = builder.addType(["f32", "f32"], ["f32"]);
  builder.addFunction(f32, [], instr().localGet(0).localGet(1).op("f32.add").end());
  builder.exportFunction("f32_add", 14);
  const { ours, native } = await both(builder.build());
  for (const name of ["add", "sub", "mul", "div", "min", "max", "copysign"]) {
    for (const args of [[1.5, -2.25], [0, -0], [Infinity, 3], [NaN, 1]]) {
      assertSame(ours[`f64_${name}`](...args), native[`f64_${name}`](...args), name);
    }
  }
  for (const name of ["abs", "neg", "ceil", "floor", "trunc", "nearest", "sqrt"]) {
    for (const value of [-2.5, -1.5, 0.5, 2.5, 9, -0]) {
      assertSame(ours[`f64_${name}`](value), native[`f64_${name}`](value), name);
    }
  }
  assertSame(ours.f32_add(0.1, 0.2), native.f32_add(0.1, 0.2));
});

test("conversions and reinterpretations", async () => {
  const builder = new ModuleBuilder();
  const cases = [
    ["wrap", ["i64"], ["i32"], "i32.wrap_i64"],
    ["extend_s", ["i32"], ["i64"], "i64.extend_i32_s"],
    ["extend_u", ["i32"], ["i64"], "i64.extend_i32_u"],
    ["trunc_s", ["f64"], ["i32"], "i32.trunc_f64_s"],
    ["trunc_u", ["f64"], ["i32"], "i32.trunc_f64_u"],
    ["trunc64_s", ["f32"], ["i64"], "i64.trunc_f32_s"],
    ["sat_s", ["f64"], ["i32"], "i32.trunc_sat_f64_s"],
    ["sat_u64", ["f64"], ["i64"], "i64.trunc_sat_f64_u"],
    ["convert_s", ["i32"], ["f64"], "f64.convert_i32_s"],
    ["convert_u64", ["i64"], ["f32"], "f32.convert_i64_u"],
    ["demote", ["f64"], ["f32"], "f32.demote_f64"],
    ["promote", ["f32"], ["f64"], "f64.promote_f32"],
    ["re_f32", ["f32"], ["i32"], "i32.reinterpret_f32"],
    ["re_i32", ["i32"], ["f32"], "f32.reinterpret_i32"],
    ["re_f64", ["f64"], ["i64"], "i64.reinterpret_f64"],
    ["re_i64", ["i64"], ["f64"], "f64.reinterpret_i64"],
    ["ext8", ["i32"], ["i32"], "i32.extend8_s"],
    ["ext16_64", ["i64"], ["i64"], "i64.extend16_s"],
  ];
  cases.forEach(([name, params, results, op], i) => {
    const type = builder.addType(params, results);
    builder.addFunction(type, [], instr().localGet(0).op(op).end());
    builder.exportFunction(name, i);
  });
  const { ours, native } = await both(builder.build());
  const inputs = {
    wrap: [0x123456789n], extend_s: [-5], extend_u: [-5], trunc_s: [-3.9],
    trunc_u: [4000000000.5], trunc64_s: [-123.5], sat_s: [1e30], sat_u64: [-5],
    convert_s: [-42], convert_u64: [-1n], demote: [0.1], promote: [0.1],
    re_f32: [1.5], re_i32: [0x3fc00000], re_f64: [-2.5], re_i64: [0xc004000000000000n],
    ext8: [0x80], ext16_64: [0x8000n],
  };
  for (const [name] of cases) {
    assertSame(ours[name](...inputs[name]), native[name](...inputs[name]), name);
  }
  assert.equal(ours.sat_s(NaN), native.sat_s(NaN));
});

test("control flow: loop sum, if/else, block br, br_table, select", async () => {
  const builder = new ModuleBuilder();
  const type = builder.addType(["i32"], ["i32"]);
  const sum = instr()
    .i32Const(0).localSet(1)
    .i32Const(1).localSet(2)
    .block()
      .loop()
        .localGet(2).localGet(0).op("i32.gt_s").brIf(1)
        .localGet(1).localGet(2).op("i32.add").localSet(1)
        .localGet(2).i32Const(1).op("i32.add").localSet(2)
        .br(0)
      .end()
    .end()
    .localGet(1)
    .end();
  builder.addFunction(type, ["i32", "i32"], sum);
  builder.exportFunction("sum", 0);
  const sign = instr()
    .localGet(0).i32Const(0).op("i32.lt_s")
    .if("i32").i32Const(-1).else().i32Const(1).end()
    .end();
  builder.addFunction(type, [], sign);
  builder.exportFunction("sign", 1);
  const table = instr()
    .block("i32")
      .block("i32")
        .block("i32")
          .i32Const(10)
          .localGet(0)
          .brTable([0, 1], 2)
        .end()
        .i32Const(1).op("i32.add")
        .br(1)
      .end()
      .i32Const(100).op("i32.add")
    .end()
    .end();
  builder.addFunction(type, [], table);
  builder.exportFunction("table", 2);
  const pick = instr()
    .i32Const(111).i32Const(222).localGet(0).select()
    .end();
  builder.addFunction(type, [], pick);
  builder.exportFunction("pick", 3);
  const { ours, native } = await both(builder.build());
  for (const n of [0, 1, 10, 100]) assertSame(ours.sum(n), native.sum(n));
  for (const n of [-3, 0, 5]) assertSame(ours.sign(n), native.sign(n));
  for (const n of [0, 1, 2, 99]) assertSame(ours.table(n), native.table(n));
  for (const n of [0, 1, -1]) assertSame(ours.pick(n), native.pick(n));
});

test("multi-value block and function results", async () => {
  const builder = new ModuleBuilder();
  const pairType = builder.addType(["i32"], ["i32", "i32"]);
  const body = instr()
    .localGet(0)
    .block(pairType)
      .localGet(0).i32Const(1).op("i32.add")
    .end()
    .end();
  builder.addFunction(pairType, [], body);
  builder.exportFunction("pair", 0);
  const { ours, native } = await both(builder.build());
  assert.deepEqual([...ours.pair(41)], [...native.pair(41)]);
});

test("recursion and direct calls", async () => {
  const builder = new ModuleBuilder();
  const type = builder.addType(["i32"], ["i32"]);
  const fact = instr()
    .localGet(0).i32Const(2).op("i32.lt_s")
    .if("i32")
      .i32Const(1)
    .else()
      .localGet(0)
      .localGet(0).i32Const(1).op("i32.sub").call(0)
      .op("i32.mul")
    .end()
    .end();
  builder.addFunction(type, [], fact);
  builder.exportFunction("fact", 0);
  await compareCalls(builder.build(), "fact", [[0], [1], [5], [10]]);
});

test("locals tee and globals", async () => {
  const builder = new ModuleBuilder();
  builder.addGlobal("i32", true, i32Expr(100));
  const type = builder.addType(["i32"], ["i32"]);
  const body = instr()
    .globalGet(0).localGet(0).op("i32.add").localTee(1)
    .globalSet(0)
    .localGet(1)
    .end();
  builder.addFunction(type, ["i32"], body);
  builder.exportFunction("bump", 0);
  builder.exportGlobal("g", 0);
  const { ours, native } = await both(builder.build());
  assertSame(ours.bump(5), native.bump(5));
  assertSame(ours.bump(7), native.bump(7));
  assert.equal(ours.g.value, native.g.value);
});

test("memory load/store widths, data segment, grow", async () => {
  const builder = new ModuleBuilder();
  builder.addMemory({ min: 1, max: 4 });
  builder.addActiveData(0, i32Expr(16), new TextEncoder().encode("hello wasm"));
  const storeLoad = builder.addType(["i32", "i32"], ["i32"]);
  builder.addFunction(storeLoad, [], instr()
    .localGet(0).localGet(1).store("i32.store")
    .localGet(0).load("i32.load")
    .end());
  builder.exportFunction("storeLoad", 0);
  const loadByte = builder.addType(["i32"], ["i32"]);
  builder.addFunction(loadByte, [], instr().localGet(0).load("i32.load8_u").end());
  builder.exportFunction("loadByte", 1);
  builder.addFunction(loadByte, [], instr().localGet(0).load("i32.load8_s").end());
  builder.exportFunction("loadByteS", 2);
  const store64 = builder.addType(["i32", "i64"], ["i64"]);
  builder.addFunction(store64, [], instr()
    .localGet(0).localGet(1).store("i64.store")
    .localGet(0).load("i64.load")
    .end());
  builder.exportFunction("store64", 3);
  const noArg = builder.addType([], ["i32"]);
  builder.addFunction(noArg, [], instr().memorySize().end());
  builder.exportFunction("pages", 4);
  builder.addFunction(loadByte, [], instr().localGet(0).memoryGrow().end());
  builder.exportFunction("grow", 5);
  builder.exportMemory("mem", 0);
  const { ours, native } = await both(builder.build());
  assertSame(ours.storeLoad(0, -123456), native.storeLoad(0, -123456));
  assertSame(ours.loadByte(16), native.loadByte(16));
  assertSame(ours.loadByte(20), native.loadByte(20));
  assertSame(ours.store64(32, -9876543210123n), native.store64(32, -9876543210123n));
  assertSame(ours.pages(), native.pages());
  assertSame(ours.grow(2), native.grow(2));
  assertSame(ours.pages(), native.pages());
  assertSame(ours.grow(10), native.grow(10));
  assert.deepEqual(
    [...new Uint8Array(ours.mem.buffer).subarray(16, 26)],
    [...new Uint8Array(native.mem.buffer).subarray(16, 26)],
  );
});

test("memory fill/copy/init and passive data", async () => {
  const builder = new ModuleBuilder();
  builder.addMemory(1);
  builder.addPassiveData(new Uint8Array([9, 8, 7, 6, 5]));
  builder.enableDataCount();
  const type = builder.addType([], ["i32"]);
  const body = instr()
    .i32Const(100).i32Const(0).i32Const(5).op("memory.init", 0, 0)
    .i32Const(200).i32Const(0x41).i32Const(4).op("memory.fill", 0)
    .i32Const(300).i32Const(100).i32Const(5).op("memory.copy", 0, 0)
    .i32Const(300).load("i32.load8_u")
    .i32Const(301).load("i32.load8_u").op("i32.add")
    .i32Const(200).load("i32.load8_u").op("i32.add")
    .end();
  builder.addFunction(type, [], body);
  builder.exportFunction("f", 0);
  await compareCalls(builder.build(), "f", [[]]);
});

test("tables, call_indirect, ref.func, table ops", async () => {
  const builder = new ModuleBuilder();
  const type = builder.addType(["i32"], ["i32"]);
  builder.addTable("funcref", { min: 4, max: 8 });
  builder.addFunction(type, [], instr().localGet(0).i32Const(1).op("i32.add").end());
  builder.addFunction(type, [], instr().localGet(0).i32Const(2).op("i32.mul").end());
  const dispatch = instr()
    .localGet(1)
    .localGet(0)
    .callIndirect(type, 0)
    .end();
  const dispatchType = builder.addType(["i32", "i32"], ["i32"]);
  builder.addFunction(dispatchType, [], dispatch);
  builder.exportFunction("dispatch", 2);
  builder.addActiveElement(0, i32Expr(0), [0, 1]);
  const sizeType = builder.addType([], ["i32"]);
  builder.addFunction(sizeType, [], instr().op("table.size", 0).end());
  builder.exportFunction("tableSize", 3);
  const growType = builder.addType(["i32"], ["i32"]);
  builder.addFunction(growType, [], instr().refNull().localGet(0).op("table.grow", 0).end());
  builder.exportFunction("tableGrow", 4);
  const isNullType = builder.addType(["i32"], ["i32"]);
  builder.addFunction(isNullType, [], instr().localGet(0).tableGet(0).refIsNull().end());
  builder.exportFunction("isNull", 5);
  builder.exportTable("tab", 0);
  const { ours, native } = await both(builder.build());
  assertSame(ours.dispatch(0, 41), native.dispatch(0, 41));
  assertSame(ours.dispatch(1, 21), native.dispatch(1, 21));
  assertSame(ours.tableSize(), native.tableSize());
  assertSame(ours.isNull(0), native.isNull(0));
  assertSame(ours.isNull(3), native.isNull(3));
  assertSame(ours.tableGrow(2), native.tableGrow(2));
  assertSame(ours.tableSize(), native.tableSize());
  assert.throws(() => ours.dispatch(3, 1));
  assert.throws(() => native.dispatch(3, 1));
  assert.throws(() => ours.dispatch(99, 1));
  assert.throws(() => native.dispatch(99, 1));
});

test("passive element segment with table.init", async () => {
  const builder = new ModuleBuilder();
  const type = builder.addType(["i32"], ["i32"]);
  builder.addTable("funcref", 4);
  builder.addFunction(type, [], instr().localGet(0).i32Const(10).op("i32.add").end());
  builder.addPassiveElement([0]);
  const initType = builder.addType([], []);
  builder.addFunction(initType, [], instr()
    .i32Const(2).i32Const(0).i32Const(1).op("table.init", 0, 0)
    .op("elem.drop", 0)
    .end());
  builder.exportFunction("init", 1);
  const dispatchType = builder.addType(["i32", "i32"], ["i32"]);
  builder.addFunction(dispatchType, [], instr().localGet(1).localGet(0).callIndirect(type, 0).end());
  builder.exportFunction("dispatch", 2);
  const { ours, native } = await both(builder.build());
  ours.init();
  native.init();
  assertSame(ours.dispatch(2, 5), native.dispatch(2, 5));
});

test("imports: host function, memory, global", async () => {
  const builder = new ModuleBuilder();
  const hostType = builder.addType(["i32"], ["i32"]);
  builder.importFunction("env", "double", hostType);
  builder.importMemory("env", "mem", { min: 1 });
  builder.importGlobal("env", "base", "i32", false);
  const type = builder.addType(["i32"], ["i32"]);
  builder.addFunction(type, [], instr()
    .localGet(0).call(0)
    .globalGet(0).op("i32.add")
    .i32Const(0).load("i32.load8_u").op("i32.add")
    .end());
  builder.exportFunction("f", 1);
  const memory = new Memory({ initial: 1 });
  new Uint8Array(memory.buffer)[0] = 7;
  const imports = { env: { double: (x) => x * 2, mem: memory, base: 100 } };
  const { ours, native } = await both(builder.build(), imports);
  assertSame(ours.f(10), native.f(10));
  assert.throws(() => instantiate(builder.build(), { env: {} }));
});

test("start function runs at instantiation", async () => {
  const builder = new ModuleBuilder();
  builder.addGlobal("i32", true, i32Expr(0));
  const voidType = builder.addType([], []);
  builder.addFunction(voidType, [], instr().i32Const(42).globalSet(0).end());
  builder.setStart(0);
  const type = builder.addType([], ["i32"]);
  builder.addFunction(type, [], instr().globalGet(0).end());
  builder.exportFunction("get", 1);
  await compareCalls(builder.build(), "get", [[]]);
});

test("traps match native: unreachable, div zero, overflow, oob, bad trunc", async () => {
  const cases = [
    instr().unreachable().end(),
    instr().i32Const(1).i32Const(0).op("i32.div_s").end(),
    instr().i32Const(-2147483648).i32Const(-1).op("i32.div_s").end(),
    instr().f64Const(NaN).op("i32.trunc_f64_s").end(),
  ];
  for (const body of cases) {
    const builder = new ModuleBuilder();
    const type = builder.addType([], ["i32"]);
    builder.addFunction(type, [], body);
    builder.exportFunction("f", 0);
    const { ours, native } = await both(builder.build());
    assert.throws(() => ours.f());
    assert.throws(() => native.f());
  }
  const builder = new ModuleBuilder();
  builder.addMemory(1);
  const type = builder.addType([], ["i32"]);
  builder.addFunction(type, [], instr().i32Const(65536).load("i32.load8_u").end());
  builder.exportFunction("f", 0);
  const { ours, native } = await both(builder.build());
  assert.throws(() => ours.f());
  assert.throws(() => native.f());
});

test("validator rejects malformed and ill-typed modules", () => {
  assert.equal(validate(new Uint8Array([0, 1, 2, 3])), false);
  const builder = new ModuleBuilder();
  const type = builder.addType([], ["i32"]);
  builder.addFunction(type, [], instr().f64Const(1.5).end());
  builder.exportFunction("f", 0);
  assert.equal(validate(builder.build()), false);
  assert.throws(() => compile(builder.build()));
  const underflow = new ModuleBuilder();
  const t2 = underflow.addType([], ["i32"]);
  underflow.addFunction(t2, [], instr().op("i32.add").end());
  assert.equal(validate(underflow.build()), false);
  const badLocal = new ModuleBuilder();
  const t3 = badLocal.addType([], ["i32"]);
  badLocal.addFunction(t3, [], instr().localGet(9).end());
  assert.equal(validate(badLocal.build()), false);
});

test("custom sections and module introspection", async () => {
  const builder = new ModuleBuilder();
  builder.addCustomSection("hello", new Uint8Array([1, 2, 3]));
  const type = builder.addType([], ["i32"]);
  builder.addFunction(type, [], instr().i32Const(7).end());
  builder.exportFunction("f", 0);
  const bytes = builder.build();
  const module = compile(bytes);
  assert.deepEqual(module.constructor.exports(module), [{ name: "f", kind: "function" }]);
  assert.deepEqual([...new Uint8Array(module.constructor.customSections(module, "hello")[0])], [1, 2, 3]);
  await compareCalls(bytes, "f", [[]]);
});

test("externref table and typed select", async () => {
  const builder = new ModuleBuilder();
  builder.addTable("externref", 2);
  const type = builder.addType(["externref"], ["externref"]);
  builder.addFunction(type, [], instr()
    .i32Const(0).localGet(0).tableSet(0)
    .i32Const(0).tableGet(0)
    .end());
  builder.exportFunction("roundtrip", 0);
  const pickType = builder.addType(["i32"], ["funcref"]);
  builder.addFunction(pickType, [], instr()
    .refNull().refNull().localGet(0).selectT("funcref")
    .end());
  builder.exportFunction("pick", 1);
  const ours = instantiate(builder.build()).exports;
  const marker = { hello: "world" };
  assert.equal(ours.roundtrip(marker), marker);
  assert.equal(ours.pick(1), null);
});

test("i64 global and memory offset immediates", async () => {
  const builder = new ModuleBuilder();
  builder.addMemory(1);
  builder.addGlobal("i64", false, i64Expr(-42n));
  const type = builder.addType(["i32"], ["i32"]);
  builder.addFunction(type, [], instr()
    .localGet(0).i32Const(0x11223344).store("i32.store", 2, 8)
    .localGet(0).load("i32.load8_u", 0, 8)
    .end());
  builder.exportFunction("f", 0);
  const gType = builder.addType([], ["i64"]);
  builder.addFunction(gType, [], instr().globalGet(0).end());
  builder.exportFunction("g", 1);
  const { ours, native } = await both(builder.build());
  assertSame(ours.f(0), native.f(0));
  assertSame(ours.g(), native.g());
});

test("Instr builder rejects unknown opcodes", () => {
  assert.throws(() => new Instr().op("i32.nope"));
  assert.equal(refNullExpr().length > 0, true);
  assert.equal(refFuncExpr(0).length > 0, true);
});
