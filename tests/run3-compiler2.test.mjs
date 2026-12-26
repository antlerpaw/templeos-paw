import test from "node:test";
import assert from "node:assert/strict";
import {
  compile,
  run,
  runWithDetails,
  checkTypes,
  IncrementalCompiler,
} from "../src/compiler2/index.mjs";

test("basic language: let/const, loops, arrays, objects, interpolation", () => {
  const result = run(`
    const xs = [1, 2, 3, 4];
    let sum = 0;
    for (let x of xs) { sum += x; }
    let i = 0;
    while (i < 3) { i += 1; }
    let obj = { a: sum, b: i };
    \`sum=\${obj.a} i=\${obj.b} sq=\${sum * sum}\`;
  `);
  assert.equal(result, "sum=10 i=3 sq=100");
});

test("closures capture mutable cells and recursion works", () => {
  const result = run(`
    fn counter() {
      let n = 0;
      return fn() { n += 1; return n; };
    }
    fn fib(n) {
      if (n < 2) { return n; }
      return fib(n - 1) + fib(n - 2);
    }
    let c = counter();
    c(); c();
    c() * 1000 + fib(10);
  `);
  assert.equal(result, 3055);
});

test("classes: fields, constructor, methods, this, inheritance, super, static, instanceof", () => {
  const result = run(`
    class Animal {
      static count = 0;
      legs = 4;
      constructor(name) {
        this.name = name;
        Animal.count += 1;
      }
      speak() { return this.name + " makes a sound"; }
      static created() { return Animal.count; }
    }
    class Dog extends Animal {
      constructor(name) { super(name); }
      speak() { return super.speak() + " (woof)"; }
    }
    let dog = new Dog("Rex");
    let cat = new Animal("Mruczek");
    dog.speak() + "|" + dog.legs + "|" + Animal.created()
      + "|" + (dog instanceof Animal) + "|" + (cat instanceof Dog);
  `);
  assert.equal(result, "Rex makes a sound (woof)|4|2|true|false");
});

test("field initialization order around super constructor", () => {
  const result = run(`
    class A {
      x = "a-field";
      constructor() { this.x = this.x + "+a-ctor"; }
    }
    class B extends A {
      y = "b-field";
      constructor() { super(); this.y = this.y + "+b-ctor"; }
    }
    let b = new B();
    b.x + "|" + b.y;
  `);
  assert.equal(result, "a-field+a-ctor|b-field+b-ctor");
});

test("try/catch/finally with throw and custom error class", () => {
  const result = run(`
    class MyErr extends Error {
      code = 42;
      constructor(m) { super(m); }
    }
    let log = [];
    try {
      try { throw new MyErr("bad"); }
      finally { log.push("fin"); }
    } catch (e) {
      log.push("caught:" + e.message + ":" + e.code + ":" + (e instanceof Error));
    }
    log.join(",");
  `);
  assert.equal(result, "fin,caught:bad:42:true");
});

test("finally runs on return, break and continue", () => {
  const result = run(`
    let log = [];
    fn f() {
      try { return 7; } finally { log.push("ret-fin"); }
    }
    let v = f();
    for (let i = 0; i < 5; i++) {
      try {
        if (i == 1) { continue; }
        if (i == 3) { break; }
        log.push("body" + i);
      } finally { log.push("fin" + i); }
    }
    v + ":" + log.join(",");
  `);
  assert.equal(result, "7:ret-fin,body0,fin0,fin1,body2,fin2,fin3");
});

test("async/await order with virtual scheduler and Promise.all", () => {
  const result = run(`
    let log = [];
    async fn work(name, ms) {
      log.push(name + ":start");
      await delay(ms);
      log.push(name + ":end");
      return name;
    }
    async fn main() {
      let a = work("a", 30);
      let b = work("b", 10);
      log.push("main");
      let results = await Promise.all([a, b]);
      log.push("all:" + results.join(","));
      return log.join("|");
    }
    await main();
  `);
  assert.equal(result, "a:start|b:start|main|b:end|a:end|all:a,b");
});

test("Promise.race and async rejection caught by try/catch", () => {
  const raced = run(`
    async fn slow() { await delay(50); return "slow"; }
    async fn fast() { await delay(5); return "fast"; }
    await Promise.race([slow(), fast()]);
  `);
  assert.equal(raced, "fast");
  const caught = run(`
    class Service {
      async fetch() {
        try {
          await delay(5);
          throw new Error("net down");
        } catch (e) {
          return "caught " + e.message;
        }
      }
    }
    let service = new Service();
    await service.fetch();
  `);
  assert.equal(caught, "caught net down");
});

test("generics: inference, explicit type args, generic class", () => {
  const ok = checkTypes(`
    fn id<T>(x: T): T { return x; }
    class Box<T> {
      value: T;
      constructor(v: T) { this.value = v; }
      get(): T { return this.value; }
    }
    let a: number = id<number>(3);
    let b: string = id("hi");
    let box = new Box<number>(41);
    let n: number = box.get() + a;
  `);
  assert.equal(ok.ok, true, ok.errors.map((e) => e.message).join("; "));
  const value = run(`
    fn id<T>(x: T): T { return x; }
    class Box<T> {
      value: T;
      constructor(v: T) { this.value = v; }
      get(): T { return this.value; }
    }
    id<number>(1) + new Box<number>(41).get();
  `);
  assert.equal(value, 42);
});

test("generics and type errors carry positions", () => {
  const bad = checkTypes(`
    fn id<T>(x: T): T { return x; }
    let a: string = id<number>(3);
    let n: number = "not a number";
  `);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length >= 2);
  assert.ok(bad.errors.every((e) => typeof e.line === "number" && e.line >= 1));
  assert.ok(bad.errors.some((e) => e.message.includes("expected string")));
  const badBox = checkTypes(`
    class Box<T> {
      value: T;
      constructor(v: T) { this.value = v; }
      get(): T { return this.value; }
    }
    let box = new Box<number>(3);
    let s: string = box.get();
  `);
  assert.equal(badBox.ok, false);
  assert.throws(
    () => compile("let x: number = \"hi\";", { strictTypes: true }),
    /expected number/,
  );
});

test("type checker: union, nullable, narrowing after typeof", () => {
  const ok = checkTypes(`
    fn describe(x: number | string): number {
      if (typeof x == "string") { return x.length; }
      return x + 1;
    }
    fn maybe(x: number?): number {
      if (x == null) { return 0; }
      return x + 1;
    }
    let xs: number[] = [1, 2, 3];
    let first: number = xs[0];
  `);
  assert.equal(ok.ok, true, ok.errors.map((e) => e.message).join("; "));
});

test("source map stack trace points at PawLang lines", () => {
  let caught = null;
  try {
    run(
      [
        "fn inner() {",
        "  throw new Error(\"kaboom\");",
        "}",
        "fn outer() {",
        "  return inner();",
        "}",
        "outer();",
      ].join("\n"),
      { sourceName: "demo.paw" },
    );
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, "expected an error");
  assert.equal(caught.message, "kaboom");
  assert.equal(caught.pawStack[0].fn, "inner");
  assert.equal(caught.pawStack[0].line, 2);
  assert.equal(caught.pawStack[1].fn, "outer");
  assert.equal(caught.pawStack[1].line, 5);
  assert.match(caught.formatStack(), /inner \(demo\.paw:2:/);
  const compiled = compile("let x = 1;\nx + 2;", { sourceName: "demo.paw" });
  assert.ok(compiled.sourceMap.entries.length > 0);
  assert.ok(compiled.sourceMap.entries.every((entry) => entry.line >= 1));
  assert.match(compiled.disassemble(), /LOAD_LOCAL/);
});

test("optimizer folds constants, drops dead code, inlines small functions", () => {
  const compiled = compile(`
    fn dbl(x) { return x * 2; }
    let y = dbl(21) + (1 + 2);
    if (false) { print("never"); }
    y;
  `);
  assert.ok(compiled.optimizerStats.folded >= 1);
  assert.ok(compiled.optimizerStats.deadBranches >= 1);
  assert.ok(compiled.optimizerStats.inlined >= 1);
  assert.equal(run("fn dbl(x) { return x * 2; } dbl(21) + 0;"), 42);
});

test("incremental: unchanged build recompiles nothing, leaf change hits dependents only", () => {
  const incremental = new IncrementalCompiler();
  incremental.addModule("leaf", "export let v = 1;");
  incremental.addModule("mid", "import { v } from \"leaf\"; export let w = v + 1;");
  incremental.addModule("main", "import { w } from \"mid\"; export let result = w + 1;");
  incremental.addModule("other", "export let z = 9;");
  const first = incremental.build("main");
  assert.deepEqual(first.stats.compiled, ["leaf", "mid", "main"]);
  const second = incremental.build("main");
  assert.equal(second.stats.compiledCount, 0);
  assert.deepEqual(second.stats.reused, ["leaf", "mid", "main"]);
  incremental.addModule("leaf", "export let v = 10;");
  const third = incremental.build("main");
  assert.deepEqual(third.stats.changed, ["leaf"]);
  assert.deepEqual(third.stats.compiled, ["leaf", "mid", "main"]);
  const executed = incremental.buildAndRun("main");
  assert.equal(executed.exports.result, 12);
  assert.equal(executed.stats.compiledCount, 0);
});

test("modules via run() options and print output capture", () => {
  const details = runWithDetails(
    `
      import { double } from "math";
      print("value", double(21));
      double(21);
    `,
    { modules: { math: "export fn double(x) { return x * 2; }" } },
  );
  assert.equal(details.value, 42);
  assert.deepEqual(details.output, ["value 42"]);
});

test("syntax errors carry line and column", () => {
  assert.throws(
    () => compile("let x = ;"),
    (error) => error.line === 1 && typeof error.col === "number",
  );
  assert.throws(() => compile("await 1; fn f() { await 2; }"), /await/);
});
