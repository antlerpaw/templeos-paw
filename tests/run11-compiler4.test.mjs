import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compile,
  check,
  run,
  runJS,
  lex,
  parse,
  compileToJS,
  compileToIRText,
} from "../src/compiler4/index.mjs";
function expectOk(source) {
  const result = compile(source);
  assert.equal(result.ok, true, result.diagnostics.formatAll(source));
  return result;
}
function expectError(source, code) {
  const result = compile(source);
  assert.equal(result.ok, false, "expected compilation to fail: " + source);
  assert.ok(
    result.diagnostics.hasCode(code),
    "expected " + code + ", got " + result.diagnostics.codes().join(",") +
      "\n" + result.diagnostics.formatAll(source),
  );
  return result;
}
function expectValue(source, expected) {
  expectOk(source);
  assert.equal(run(source).value, expected);
  assert.equal(runJS(source).value, expected);
}
test("lexer produces spans and lifetime tokens", () => {
  const { tokens, diagnostics } = lex("fn f<'a>(x: &'a i64) -> &'a i64 { x }");
  assert.equal(diagnostics.hasErrors(), false);
  const lifetimes = tokens.filter((t) => t.kind === "lifetime");
  assert.equal(lifetimes.length, 3);
  assert.equal(lifetimes[0].span.line, 1);
  assert.ok(tokens.some((t) => t.text === "->"));
});
test("parser builds fn/struct/enum/impl/trait AST", () => {
  const source = `
    struct Point { x: i64, y: i64 }
    enum Shape { Circle(i64), Unit }
    trait Area { fn area(&self) -> i64; }
    impl Area for Point { fn area(&self) -> i64 { self.x * self.y } }
    fn main() -> i64 { 0 }
  `;
  const { ast, diagnostics } = parse(source);
  assert.equal(diagnostics.hasErrors(), false, diagnostics.formatAll(source));
  assert.deepEqual(
    ast.items.map((item) => item.kind),
    ["Struct", "Enum", "Trait", "Impl", "Fn"],
  );
});
test("fib recursion executes on VM and JS backends", () => {
  expectValue(
    `fn fib(n: i64) -> i64 { if n < 2 { n } else { fib(n - 1) + fib(n - 2) } }
     fn main() -> i64 { fib(15) }`,
    610,
  );
});
test("structs, impl methods and field access", () => {
  expectValue(
    `struct Point { x: i64, y: i64 }
     impl Point {
       fn sum(&self) -> i64 { self.x + self.y }
       fn scaled(&self, k: i64) -> i64 { self.sum() * k }
     }
     fn main() -> i64 { let p = Point { x: 3, y: 4 }; p.scaled(2) }`,
    14,
  );
});
test("mutable method mutates receiver", () => {
  expectValue(
    `struct Counter { n: i64 }
     impl Counter {
       fn inc(&mut self) { self.n += 1; }
       fn get(&self) -> i64 { self.n }
     }
     fn main() -> i64 { let mut c = Counter { n: 0 }; c.inc(); c.inc(); c.inc(); c.get() }`,
    3,
  );
});
test("enums and exhaustive match", () => {
  expectValue(
    `enum Shape { Circle(i64), Rect(i64, i64), Unit }
     fn area(s: Shape) -> i64 {
       match s {
         Shape::Circle(r) => r * r * 3,
         Shape::Rect(w, h) => w * h,
         Shape::Unit => 0,
       }
     }
     fn main() -> i64 { area(Shape::Circle(2)) + area(Shape::Rect(3, 4)) + area(Shape::Unit) }`,
    24,
  );
});
test("non-exhaustive match is rejected", () => {
  expectError(
    `enum E { A, B }
     fn f(e: E) -> i64 { match e { E::A => 1 } }
     fn main() -> i64 { 0 }`,
    "E0004",
  );
});
test("generics: identity function at two types", () => {
  expectValue(
    `fn id<T>(x: T) -> T { x }
     fn main() -> i64 { let a = id(41); let b = id(true); if b { a + 1 } else { 0 } }`,
    42,
  );
});
test("generics: generic struct", () => {
  expectValue(
    `struct Pair<T> { a: T, b: T }
     fn main() -> i64 { let p = Pair { a: 20, b: 22 }; p.a + p.b }`,
    42,
  );
});
test("HM inference: unannotated closure generalized (let-polymorphism)", () => {
  expectValue(
    `fn main() -> i64 {
       let id = |x| x;
       let a = id(1);
       let b = id(true);
       if b { a + 41 } else { 0 }
     }`,
    42,
  );
});
test("HM inference: numeric literals default and unify", () => {
  expectValue(
    `fn add(a: i64, b: i64) -> i64 { a + b }
     fn main() -> i64 { let x = 40; add(x, 2) }`,
    42,
  );
});
test("type mismatch is rejected with E0308", () => {
  expectError("fn main() -> i64 { let x: bool = 1; 0 }", "E0308");
});
test("unknown name suggests similar binding", () => {
  const result = expectError(
    "fn main() -> i64 { let count = 1; cont }",
    "E0425",
  );
  assert.match(result.diagnostics.formatAll("fn main() -> i64 { let count = 1; cont }"), /count/);
});
test("unknown field is rejected", () => {
  expectError(
    `struct P { x: i64 }
     fn main() -> i64 { let p = P { x: 1 }; p.y }`,
    "E0609",
  );
});
test("Option, Some/None match and unwrap", () => {
  expectValue(
    `fn main() -> i64 {
       let a = Some(40);
       let b: Option<i64> = None;
       a.unwrap() + b.unwrap_or(2)
     }`,
    42,
  );
});
test("Result and ? operator propagate Ok", () => {
  expectValue(
    `fn div(a: i64, b: i64) -> Result<i64, String> {
       if b == 0 { Err("zero") } else { Ok(a / b) }
     }
     fn calc() -> Result<i64, String> { let q = div(84, 2)?; Ok(q) }
     fn main() -> i64 { match calc() { Ok(v) => v, Err(e) => -1 } }`,
    42,
  );
});
test("Result ? propagates Err early", () => {
  expectValue(
    `fn div(a: i64, b: i64) -> Result<i64, String> {
       if b == 0 { Err("zero") } else { Ok(a / b) }
     }
     fn calc() -> Result<i64, String> { let q = div(1, 0)?; Ok(q + 100) }
     fn main() -> i64 { match calc() { Ok(v) => v, Err(e) => 42 } }`,
    42,
  );
});
test("closures capture environment", () => {
  expectValue(
    `fn main() -> i64 {
       let base = 10;
       let add = |x| x + base;
       add(20) + add(2)
     }`,
    42,
  );
});
test("move closure captures by value", () => {
  expectValue(
    `fn main() -> i64 {
       let s = "hello";
       let f = move || s;
       f().len() + 37
     }`,
    42,
  );
});
test("higher-order function with fn pointer", () => {
  expectValue(
    `fn apply(f: fn(i64) -> i64, x: i64) -> i64 { f(x) }
     fn inc(x: i64) -> i64 { x + 1 }
     fn main() -> i64 { apply(inc, 41) }`,
    42,
  );
});
test("while, for-range and loop-break value", () => {
  expectValue(
    `fn main() -> i64 {
       let mut s = 0;
       for i in 0..=4 { s += i; }
       let mut i = 0;
       while i < 3 { s += 10; i += 1; }
       let r = loop { break 2; };
       s + r
     }`,
    42,
  );
});
test("Vec push, iteration and len", () => {
  expectValue(
    `fn main() -> i64 {
       let mut v = vec![10, 20];
       v.push(12);
       let mut sum = 0;
       for x in v { sum += x; }
       sum
     }`,
    42,
  );
});
test("arrays, indexing and string concat", () => {
  expectValue(
    `fn main() -> i64 {
       let a = [10, 20, 12];
       let s = "ab" + "cd";
       a[0] + a[1] + a[2] + s.len() - 4
     }`,
    42,
  );
});
test("println with format placeholders collects output", () => {
  const source = `fn main() -> i64 { println!("hi {} {}", "paw", 42); 0 }`;
  assert.equal(run(source).output, "hi paw 42\n");
  assert.equal(runJS(source).output, "hi paw 42\n");
});
test("trait impl satisfies required methods and dispatches", () => {
  expectValue(
    `trait Area { fn area(&self) -> i64; }
     struct Sq { s: i64 }
     impl Area for Sq { fn area(&self) -> i64 { self.s * self.s } }
     fn main() -> i64 { let q = Sq { s: 6 }; q.area() + 6 }`,
    42,
  );
});
test("missing trait method is rejected", () => {
  expectError(
    `trait Area { fn area(&self) -> i64; fn name(&self) -> String; }
     struct Sq { s: i64 }
     impl Area for Sq { fn area(&self) -> i64 { 1 } }
     fn main() -> i64 { 0 }`,
    "E0046",
  );
});
test("borrow: use after move of String rejected (E0382)", () => {
  expectError(
    `fn take(s: String) -> i64 { s.len() }
     fn main() -> i64 { let s = "hi"; let n = take(s); println!("{}", s); n }`,
    "E0382",
  );
});
test("borrow: Copy types can be reused after copy", () => {
  expectValue(
    `fn main() -> i64 { let x = 21; let y = x; x + y }`,
    42,
  );
});
test("borrow: derive(Copy) struct can be reused", () => {
  expectValue(
    `#[derive(Copy, Clone)]
     struct P { x: i64 }
     fn take(p: P) -> i64 { p.x }
     fn main() -> i64 { let p = P { x: 21 }; take(p) + p.x }`,
    42,
  );
});
test("borrow: &mut while shared borrow live rejected (E0502)", () => {
  expectError(
    `fn main() -> i64 {
       let mut x = 1;
       let r = &x;
       let m = &mut x;
       *m = 2;
       *r
     }`,
    "E0502",
  );
});
test("borrow: shared while &mut live rejected (E0503)", () => {
  expectError(
    `fn main() -> i64 {
       let mut x = 1;
       let m = &mut x;
       let r = &x;
       *m + *r
     }`,
    "E0503",
  );
});
test("borrow: two &mut rejected (E0502)", () => {
  expectError(
    `fn main() -> i64 {
       let mut x = 1;
       let a = &mut x;
       let b = &mut x;
       *a + *b
     }`,
    "E0502",
  );
});
test("borrow: NLL allows &mut after last use of shared borrow", () => {
  expectValue(
    `fn main() -> i64 {
       let mut x = 1;
       let r = &x;
       let y = *r;
       let m = &mut x;
       *m = 41;
       y + x
     }`,
    42,
  );
});
test("borrow: many shared borrows allowed", () => {
  expectValue(
    `fn main() -> i64 {
       let x = 14;
       let a = &x;
       let b = &x;
       *a + *b + x
     }`,
    42,
  );
});
test("borrow: assign to immutable rejected (E0384)", () => {
  expectError("fn main() -> i64 { let x = 1; x = 2; x }", "E0384");
});
test("borrow: assign while borrowed rejected (E0506)", () => {
  expectError(
    `fn main() -> i64 { let mut x = 1; let r = &x; x = 2; *r }`,
    "E0506",
  );
});
test("borrow: move while borrowed rejected (E0505)", () => {
  expectError(
    `fn take(s: String) -> i64 { 1 }
     fn main() -> i64 { let s = "hi"; let r = &s; let n = take(s); println!("{}", r); n }`,
    "E0505",
  );
});
test("borrow: mutate through shared reference rejected (E0596)", () => {
  expectError(
    `fn main() -> i64 { let x = 1; let r = &x; *r = 2; x }`,
    "E0596",
  );
});
test("borrow: &mut of immutable rejected (E0596)", () => {
  expectError(
    `fn main() -> i64 { let x = 1; let m = &mut x; *m }`,
    "E0596",
  );
});
test("borrow: &mut method on immutable rejected (E0596)", () => {
  expectError(
    `struct Counter { n: i64 }
     impl Counter { fn inc(&mut self) { self.n += 1; } }
     fn main() -> i64 { let c = Counter { n: 0 }; c.inc(); c.n }`,
    "E0596",
  );
});
test("borrow: returning reference to local rejected (E0515)", () => {
  expectError(
    `fn bad() -> &i64 { let x = 1; &x }
     fn main() -> i64 { 0 }`,
    "E0515",
  );
});
test("lifetimes: elision with single input reference works", () => {
  expectValue(
    `fn id(x: &i64) -> &i64 { x }
     fn main() -> i64 { let v = 42; *id(&v) }`,
    42,
  );
});
test("lifetimes: missing specifier with two inputs rejected (E0106)", () => {
  expectError(
    `fn pick(a: &i64, b: &i64) -> &i64 { a }
     fn main() -> i64 { 0 }`,
    "E0106",
  );
});
test("lifetimes: explicit named lifetime accepted", () => {
  expectValue(
    `fn longest<'a>(a: &'a str, b: &'a str) -> &'a str {
       if a.len() > b.len() { a } else { b }
     }
     fn main() -> i64 { longest("abcd", "xy").len() + 38 }`,
    42,
  );
});
test("optimizer folds constants and eliminates dead code", () => {
  const source = `fn main() -> i64 { let dead = 100 + 200; 2 + 3 * 4 }`;
  const result = compile(source, { optLevel: 2 });
  assert.equal(result.ok, true);
  assert.ok(result.optStats.folded > 0, JSON.stringify(result.optStats));
  assert.ok(result.optStats.after < result.optStats.before);
  assert.equal(run(source, { optLevel: 2 }).value, 14);
});
test("optimizer inlines small functions at level 2", () => {
  const source = `
    fn double(x: i64) -> i64 { x * 2 }
    fn main() -> i64 { double(21) }
  `;
  const result = compile(source, { optLevel: 2 });
  assert.equal(result.ok, true, result.diagnostics.formatAll(source));
  assert.ok(result.optStats.inlined >= 1, JSON.stringify(result.optStats));
  assert.equal(run(source, { optLevel: 2 }).value, 42);
});
test("IR text and generated JS are produced", () => {
  const source = `fn main() -> i64 { 42 }`;
  assert.match(compileToIRText(source), /fn main/);
  const js = compileToJS(source);
  assert.match(js, /function fn_main/);
  const program = new Function(js)();
  assert.equal(program.entry(), 42);
});
test("diagnostics carry spans and render source snippet", () => {
  const source = "fn main() -> i64 {\n  let x = 1;\n  x = 2;\n  x\n}";
  const result = check(source);
  assert.equal(result.ok, false);
  const rendered = result.format();
  assert.match(rendered, /E0384/);
  assert.match(rendered, /3 \|/);
  assert.match(rendered, /\^/);
});
test("index out of bounds panics at runtime", () => {
  assert.throws(
    () => run("fn main() -> i64 { let a = [1]; a[5] }"),
    /index out of bounds/,
  );
});
test("struct pattern destructuring in match", () => {
  expectValue(
    `struct P { x: i64, y: i64 }
     fn main() -> i64 {
       let p = P { x: 20, y: 22 };
       match p { P { x, y } => x + y }
     }`,
    42,
  );
});
test("if let destructures Option", () => {
  expectValue(
    `fn main() -> i64 {
       let o = Some(21);
       if let Some(v) = o { v * 2 } else { 0 }
     }`,
    42,
  );
});
