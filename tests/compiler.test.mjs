import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compile, compileToWasm, checkSource, moduleInfo, validateWasm,
  runMainSync, instantiateSync, instantiate, readArray, readString,
  encodeULEB, encodeSLEB, decodeULEB, decodeSLEB, parseModuleHeader,
  mulberry32, CompileError,
} from "../src/compiler/index.mjs";
function run(source, options = {}) {
  const compiled = compile(source, options.compile ?? {});
  assert.equal(validateWasm(compiled.wasm), true, "generated module must validate");
  return { compiled, ...runMainSync(compiled.wasm, options.host ?? {}) };
}
function outputOf(source, options = {}) {
  return run(source, options).output;
}
test("LEB128 unsigned round-trips boundary values", () => {
  for (const value of [0, 1, 63, 64, 127, 128, 300, 16384, 2 ** 21, 2 ** 32 - 1]) {
    const encoded = encodeULEB(value);
    const decoded = decodeULEB(Uint8Array.from(encoded));
    assert.equal(Number(decoded.value), value);
    assert.equal(decoded.next, encoded.length);
  }
  assert.deepEqual(encodeULEB(300), [0xac, 0x02]);
  assert.throws(() => encodeULEB(-1), RangeError);
  assert.throws(() => decodeULEB(Uint8Array.from([0x80])), RangeError);
});
test("LEB128 signed round-trips negative values", () => {
  for (const value of [0, -1, 63, -64, 64, -65, -123456, 2147483647, -2147483648]) {
    const encoded = encodeSLEB(value);
    const decoded = decodeSLEB(Uint8Array.from(encoded));
    assert.equal(Number(decoded.value), value);
    assert.equal(decoded.next, encoded.length);
  }
  assert.deepEqual(encodeSLEB(-1), [0x7f]);
  assert.deepEqual(encodeSLEB(-64), [0x40]);
});
test("module has magic, version and ordered sections", () => {
  const wasm = compileToWasm("print(1)");
  assert.deepEqual([...wasm.slice(0, 4)], [0x00, 0x61, 0x73, 0x6d]);
  const header = parseModuleHeader(wasm);
  assert.equal(header.version, 1);
  const ids = header.sections.map((s) => s.id).filter((id) => id !== 0);
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
  const info = moduleInfo(wasm);
  assert.equal(info.valid, true);
  const names = info.sections.map((s) => s.name);
  for (const expected of ["type", "import", "function", "memory", "global", "export", "code", "data"]) {
    assert.ok(names.includes(expected), `missing ${expected} section`);
  }
});
test("compilation is deterministic", () => {
  const source = "fn f(x) { return x * 2 + 1 }\nprint(f(20))";
  assert.deepEqual(compileToWasm(source), compileToWasm(source));
});
test("type inference finds int, float, string, bool and array signatures", () => {
  const { signatures, errors } = checkSource(`
    fn area(r) { return 3.14159 * r * r }
    fn greet(name) { return "hi " + name }
    fn total(xs) { let s = 0
      for x in xs { s += x }
      return s }
    fn both(a, b) { return a and b }
    print(area(2.0), greet("osaka"), total([1, 2, 3]), both(true, false))
  `);
  assert.deepEqual(errors, []);
  assert.equal(signatures.area.params[0].type, "float");
  assert.equal(signatures.area.returnType, "float");
  assert.equal(signatures.greet.params[0].type, "string");
  assert.equal(signatures.greet.returnType, "string");
  assert.equal(signatures.total.params[0].type, "array<int>");
  assert.equal(signatures.total.returnType, "int");
  assert.equal(signatures.both.returnType, "bool");
});
test("type checker reports undefined names, const writes and arity errors", () => {
  assert.throws(() => compile("print(nope)"), /undefined variable 'nope'/);
  assert.throws(() => compile("const x = 1\nx = 2"), /cannot assign to const/);
  assert.throws(() => compile("fn f(a) { return a }\nprint(f())"), /missing argument/);
  assert.throws(() => compile("fn f(a) { return a }\nprint(f(1, 2))"), /takes 1 argument/);
  assert.throws(() => compile('let x = "a"\nx = x - 1'), /needs numbers/);
  assert.throws(() => compile("break"), /outside of a loop/);
  assert.throws(() => compile("let o = {a: 1}"), /object literals are not supported/);
  try {
    compile("print(nope)");
    assert.fail("should have thrown");
  } catch (error) {
    assert.ok(error instanceof CompileError);
    assert.ok(Array.isArray(error.diagnostics));
  }
});
test("fibonacci compiles to real wasm and runs recursively", () => {
  const { output, value, compiled } = run(`
    fn fib(n) {
      if n < 2 { return n }
      return fib(n - 1) + fib(n - 2)
    }
    print(fib(20))
    return fib(10)
  `);
  assert.deepEqual(output, ["6765"]);
  assert.equal(value, 55);
  assert.ok(compiled.exports.includes("fib"));
  assert.ok(compiled.exports.includes("main"));
});
test("exported functions are callable directly from the host", () => {
  const compiled = compile(`
    fn fib(n) { if n < 2 { return n } return fib(n - 1) + fib(n - 2) }
    fn fact(n) { let r = 1
      for i in 1..n { r *= i }
      return r }
    fn make() { return [10, 20, 30] }
    fn label() { return "sata andagi" }
  `);
  const { exports } = instantiateSync(compiled.wasm);
  assert.equal(exports.fib(15), 610);
  assert.equal(exports.fact(10), 3628800);
  assert.deepEqual(readArray(exports.memory, exports.make()), [10, 20, 30]);
  assert.equal(readString(exports.memory, exports.label()), "sata andagi");
  assert.ok(exports.memory instanceof WebAssembly.Memory);
});
test("factorial, loops, break and continue", () => {
  assert.deepEqual(outputOf(`
    fn fact(n) { let r = 1
      for i in 1..n { r *= i }
      return r }
    print(fact(12))
    let s = 0
    for let i = 0; i < 20; i++ {
      if i % 3 == 0 { continue }
      if i > 15 { break }
      s += i
    }
    print(s)
    let j = 0
    let t = 0
    while j < 100 { j += 7; t += 1 }
    print(j, t)
    let k = 0
    loop { k++; if k >= 4 { break } }
    print(k)
  `), ["479001600", "75", "105 15", "4"]);
});
test("integer and float arithmetic follow pawlang division", () => {
  assert.deepEqual(outputOf(`
    print(2 + 3 * 4, (2 + 3) * 4, 17 % 5, 1 << 10, 255 & 15, 5 | 2, 5 ^ 3)
    print(7 / 2, int(7 / 2), 1.5 * 4.0, 7.5 % 2.0)
    print(sqrt(2.0) > 1.41, pow(3.0, 3.0), floor(9.99), ceil(9.01), abs(0 - 42))
    print(min(4, 2, 8), max(4.5, 2.5), round(2.6))
  `), ["14 20 2 1024 15 7 6", "3.5 3 6 1.5", "true 27 9 10 42", "2 4.5 3"]);
});
test("strings: concat, index, methods, interpolation, comparison", () => {
  assert.deepEqual(outputOf(`
    let s = "osaka"
    print(s + "!", len(s), s[0], s[4])
    print("ab" * 3, "hello".upper(), "HELLO".lower(), "  hi  ".trim())
    print("sata andagi".includes("anda"), "sata".index_of("t"), "x" in "xyz")
    let n = 42
    print(\`n=\${n} next=\${n + 1} word=\${s}\`)
    let built = "osa" + "ka"
    print(built == "osaka", built < "osakb", built > "osak", built != "osaka")
    print(chr(65), ord("A"), str(3.5), int("17") + 1)
  `), [
    "osaka! 5 o a",
    "ababab HELLO hello hi",
    "true 2 true",
    "n=42 next=43 word=osaka",
    "true true true false",
    "A 65 3.5 18",
  ]);
});
test("arrays of int, float, string and bool", () => {
  assert.deepEqual(outputOf(`
    let a = [3, 1, 2]
    push(a, 9)
    print(a, len(a), a[0] + a[3], pop(a), len(a))
    a[1] = 99
    a.reverse()
    print(a, a.includes(99), a.index_of(3), 99 in a, 7 in a)
    let f = [1.5, 2.5]
    push(f, 4.0)
    print(f, f[0] + f[2])
    let words = ["sata", "andagi"]
    push(words, "osaka")
    print(words, words.join("-"), words[1])
    let flags = [true, false]
    print(flags, flags[0] and not flags[1])
    print([1, 2] + [3], -[1, 0 - 2], str([[1, 2], [3]]))
  `), [
    "[3, 1, 2, 9] 4 12 9 3",
    "[2, 99, 3] true 2 true false",
    "[1.5, 2.5, 4] 5.5",
    "[sata, andagi, osaka] sata-andagi-osaka andagi",
    "[true, false] true",
    "[1, 2, 3] [-1, 2] [[1, 2], [3]]",
  ]);
});
test("array growth reallocates and preserves elements", () => {
  assert.deepEqual(outputOf(`
    let a = []
    for i in 0..<1000 { push(a, i * i) }
    let s = 0
    for x in a { s += x % 10 }
    print(len(a), a[0], a[999], s)
  `), ["1000 0 998001 4500"]);
});
test("ranges, spread and for-in over strings", () => {
  assert.deepEqual(outputOf(`
    print(range(5), range(2, 6), 0..<4, 1..4)
    let a = [1, 2]
    print([0, ...a, 3])
    let out = ""
    for ch in "paw" { out += ch + "." }
    print(out)
  `), ["[0, 1, 2, 3, 4] [2, 3, 4, 5] [0, 1, 2, 3] [1, 2, 3, 4]", "[0, 1, 2, 3]", "p.a.w."]);
});
test("match, ternary, logical short-circuit and if-let", () => {
  assert.deepEqual(outputOf(`
    fn name(x) {
      match x {
        1 => { return "one" }
        2 => { return "two" }
        _ => { return "many" }
      }
    }
    print(name(1), name(2), name(9))
    let v = 5
    match v { n => { print(n * 2) } }
    print(v > 3 ? "big" : "small")
    print(0 or 42, 5 and 9, true and false, not false)
    fn boom() { print("boom"); return true }
    print(false and boom(), true or boom())
    let a = [7]
    if let x = a[0] { print(x) }
  `), ["one two many", "10", "big", "42 9 false true", "false true", "7"]);
});
test("globals, defaults, named arguments and nested functions", () => {
  assert.deepEqual(outputOf(`
    let counter = 100
    fn bump() { counter += 1; return counter }
    fn greet(name, punct = "!") { return "hi " + name + punct }
    fn outer(x) {
      fn inner(y) { return y * 2 }
      return inner(x) + 1
    }
    let double = fn(x) { return x * 2 }
    print(bump(), bump(), counter)
    print(greet("osaka"), greet("osaka", "?"), greet(punct = ".", name = "ivi"))
    print(outer(10), double(21))
  `), ["101 102 102", "hi osaka! hi osaka? hi ivi.", "21 42"]);
});
test("mutual recursion and shadowing", () => {
  assert.deepEqual(outputOf(`
    fn isEven(n) { if n == 0 { return true } return isOdd(n - 1) }
    fn isOdd(n) { if n == 0 { return false } return isEven(n - 1) }
    print(isEven(100), isOdd(99))
    let x = 1
    if true { let x = 2; print(x) }
    print(x)
  `), ["true true", "2", "1"]);
});
test("print and beep go through runtime imports", () => {
  const seen = [];
  const beeps = [];
  const { output } = run(`
    print("sata", "andagi", 42, 1.5, true)
    print()
    beep(880, 50)
    beep()
    beep(440)
  `, { host: { print: (line) => seen.push(line), beep: (freq, ms) => beeps.push([freq, ms]) } });
  assert.deepEqual(output, ["sata andagi 42 1.5 true", ""]);
  assert.deepEqual(seen, output);
  assert.deepEqual(beeps, [[880, 50], [880, 100], [440, 100]]);
});
test("optimizer folds constants, removes dead code and inlines", () => {
  const compiled = compile(`
    fn sq(x) { return x * x }
    fn sumsq(a, b) { return sq(a) + sq(b) }
    let unused = 123
    if false { print("never") }
    while false { print("never either") }
    print(2 + 3 * 4, sumsq(3, 4))
  `);
  assert.ok(compiled.optimizerStats.constFolded >= 1);
  assert.ok(compiled.optimizerStats.branchesRemoved >= 1);
  assert.ok(compiled.optimizerStats.inlined >= 1);
  assert.ok(compiled.irText.includes("14"));
  assert.ok(!compiled.irText.includes("never"));
  const { output } = runMainSync(compiled.wasm);
  assert.deepEqual(output, ["14 25"]);
});
test("optimized and unoptimized code agree", () => {
  const source = `
    fn f(n) { let s = 0
      for i in 0..n { if i % 2 == 0 { s += i * 2 } else { s -= 1 } }
      return s }
    print(f(50), "x" + str(f(3)))
  `;
  const optimized = run(source).output;
  const plain = run(source, { compile: { optimize: false } }).output;
  assert.deepEqual(optimized, plain);
  assert.deepEqual(optimized, ["1275 x2"]);
});
test("removeUnusedFunctions drops unreachable exports when asked", () => {
  const compiled = compile(`
    fn used(x) { let s = 0
      for i in 0..x { s += i }
      return s }
    fn unused(x) { return x - 1 }
    print(used(1))
  `, { optimizer: { removeUnusedFunctions: true } });
  assert.ok(compiled.exports.includes("used"));
  assert.ok(!compiled.exports.includes("unused"));
  assert.equal(compiled.optimizerStats.functionsRemoved, 1);
});
test("seeded random is deterministic through the host", () => {
  const source = "print(random(1000000), random(1000000), random() >= 0.0)";
  const first = run(source, { host: { random: mulberry32(42) } }).output;
  const second = run(source, { host: { random: mulberry32(42) } }).output;
  assert.deepEqual(first, second);
  assert.match(first[0], /^\d+ \d+ true$/);
});
test("large allocations grow linear memory", () => {
  assert.deepEqual(outputOf(`
    let a = []
    for i in 0..<50000 { push(a, i) }
    let s = "x" * 200000
    print(len(a), a[49999], len(s))
  `), ["50000 49999 200000"]);
});
test("out-of-bounds array access traps", () => {
  const compiled = compile("let a = [1, 2]\nprint(a[5])");
  assert.throws(() => runMainSync(compiled.wasm), WebAssembly.RuntimeError);
  const negative = compile("let a = [1, 2]\nprint(a[0 - 1])");
  assert.throws(() => runMainSync(negative.wasm), WebAssembly.RuntimeError);
});
test("async instantiate runs main", async () => {
  const compiled = compile('print("async paw")\nreturn 7');
  const runtime = await instantiate(compiled.wasm);
  assert.equal(runtime.exports.main(), 7);
  assert.deepEqual(runtime.output, ["async paw"]);
});
test("last top-level expression becomes the main result", () => {
  assert.equal(run("let x = 40\nx + 2").value, 42);
  assert.equal(run('print("hi")').value, 0);
  assert.equal(run("return 3.5").value, 3.5);
});
test("ir text and compile metadata are exposed", () => {
  const compiled = compile("fn add(a, b) { return a + b }\nprint(add(1, 2))");
  assert.match(compiled.irText, /fn add\(/);
  assert.match(compiled.irText, /fn main\(\)/);
  assert.ok(compiled.imports.includes("env.print_i32"));
  assert.ok(compiled.imports.includes("env.beep"));
  assert.ok(compiled.heapStart >= 1024);
  assert.ok(compiled.compileMs >= 0);
});
