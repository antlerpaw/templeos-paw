// PawLang tests — node --test tests/pawlang.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runPawLang, createInterpreter, PawError } from "../src/pawlang/index.mjs";

const val = (src, host) => runPawLang(src, host).value;
const out = (src, host) => runPawLang(src, host).output;

test("arithmetic and precedence", () => {
  assert.equal(val("1 + 2 * 3"), 7);
  assert.equal(val("(1 + 2) * 3"), 9);
  assert.equal(val("10 / 4"), 2.5);
  assert.equal(val("10 % 3"), 1);
  assert.equal(val("-5 + 3"), -2);
  assert.equal(val("2 * -3"), -6);
  assert.equal(val("0x10 + 1"), 17);
  assert.equal(val("1.5 + 1.5"), 3);
  assert.equal(val("1 << 4"), 16);
  assert.equal(val("256 >> 4"), 16);
  assert.equal(val("5 & 3"), 1);
  assert.equal(val("5 | 3"), 7);
  assert.equal(val("5 ^ 3"), 6);
  assert.equal(val("let x = 6\nx ^= 3\nx"), 5);
});

test("variables: let/const/var, assignment ops, scope", () => {
  assert.equal(val("let x = 1\nx = 2\nx"), 2);
  assert.equal(val("var x = 1\nx += 4\nx"), 5);
  assert.equal(val("let x = 10\nx -= 3\nx *= 2\nx /= 7\nx"), 2);
  assert.equal(val("let x = 17\nx %= 5\nx"), 2);
  assert.equal(val("let a = 1, b = 2\na + b"), 3);
  assert.equal(val("let x\nx"), null);
  assert.equal(val("let x = 1\n{ let x = 2 }\nx"), 1);
  assert.equal(val("let x = 1\n{ x = 2 }\nx"), 2);
  assert.equal(val("undeclared = 9\nundeclared"), 9); // pawlang/*.paw style
  assert.equal(val("let i = 0\ni++\n++i\ni"), 2);
  assert.equal(val("let i = 5\ni--"), 5);
  assert.throws(() => val("const x = 1\nx = 2"), /line 2: cannot assign to const/);
  assert.throws(() => val("const x"), PawError);
  assert.throws(() => val("nope"), /line 1: undefined variable 'nope'/);
});

test("comparison, logic, ternary, truthiness", () => {
  assert.equal(val("1 < 2"), true);
  assert.equal(val("2 <= 2"), true);
  assert.equal(val("3 > 4"), false);
  assert.equal(val("3 >= 3"), true);
  assert.equal(val("1 == 1"), true);
  assert.equal(val("1 != 1"), false);
  assert.equal(val('"a" < "b"'), true);
  assert.equal(val("true and false"), false);
  assert.equal(val("true or false"), true);
  assert.equal(val("not true"), false);
  assert.equal(val("!false"), true);
  assert.equal(val("true && true"), true);
  assert.equal(val("false || true"), true);
  assert.equal(val("none or \"fallback\""), "fallback");
  assert.equal(val("0 or 7"), 7);
  assert.equal(val("1 and 2"), 2);
  assert.equal(val("true ? \"yes\" : \"no\""), "yes");
  assert.equal(val("false ? \"yes\" : \"no\""), "no");
  // short-circuit: right side must not run
  assert.equal(val("false and undefined_var"), false);
  assert.equal(val("true or undefined_var"), true);
  assert.equal(val("if 0 { 1 } else { 2 }"), 2);
  assert.equal(val('if "" { 1 } else { 2 }'), 2);
  assert.equal(val("if [] { 1 } else { 2 }"), 1);
});

test("if / else if / else, with and without parens", () => {
  const src = (n) => `fn grade(n) {
    if n >= 90 { return "A" } else if n >= 50 { return "B" } else { return "C" }
  }
  grade(${n})`;
  assert.equal(val(src(95)), "A");
  assert.equal(val(src(50)), "B");
  assert.equal(val(src(3)), "C");
  assert.equal(val("if (1 < 2) { \"paren\" }"), "paren");
  assert.equal(val("if (1 + 1) == 2 { \"grouped\" }"), "grouped");
  assert.equal(val("let x = 0\nif true x = 5\nx"), 5);
  assert.equal(val("let seen = 0\nif let d = 42 { seen = d }\nseen"), 42); // snake.paw if-let
  assert.equal(val("let seen = 0\nif let d = none { seen = 1 } else { seen = 2 }\nseen"), 2);
});

test("functions, recursion, closures, defaults, named args", () => {
  assert.equal(val("fn add(a, b) { return a + b }\nadd(2, 3)"), 5);
  assert.equal(val("fn fib(n) { if n < 2 { return n }\nreturn fib(n-1) + fib(n-2) }\nfib(15)"), 610);
  assert.equal(val("fn fact(n) { return n <= 1 ? 1 : n * fact(n - 1) }\nfact(6)"), 720);
  assert.equal(val("fn greet(name = \"osaka\") { return \"hi \" + name }\ngreet()"), "hi osaka");
  assert.equal(val("fn greet(name = \"osaka\") { return \"hi \" + name }\ngreet(name = \"cwel\")"), "hi cwel");
  assert.equal(val("fn sub(a, b) { return a - b }\nsub(b = 1, a = 10)"), 9);
  assert.equal(val("let double = fn(x) { return x * 2 }\ndouble(21)"), 42);
  assert.equal(val(`
    fn counter() { let n = 0
      return fn() { n += 1
        return n } }
    let c = counter()
    c()
    c()
    c()`), 3);
  assert.equal(val("fn outer() { let x = 10\nfn inner() { return x + 1 }\nreturn inner() }\nouter()"), 11);
  assert.equal(val("fn f() { return }\nf()"), null);
  assert.equal(val("fn f() { 42 }\nf()"), null); // no implicit return
  assert.equal(val("let xs = [1, 2, 3]\nfn sum3(a, b, c) { return a + b + c }\nsum3(...xs)"), 6);
  assert.throws(() => val("fn f(a) { return a }\nf()"), /missing argument 'a'/);
  assert.throws(() => val("fn f(a) { return a }\nf(1, 2)"), /takes 1 argument/);
  assert.throws(() => val("fn f(a) { return a }\nf(z = 1)"), /no parameter 'z'/);
  assert.throws(() => val("let x = 3\nx()"), /not a function/);
  assert.throws(() => val("fn boom() { return boom() }\nboom()"), /call depth/);
});

test("loops: while, loop, for, for-in, break/continue", () => {
  assert.equal(val("let s = 0\nlet i = 1\nwhile i <= 10 { s += i\ni += 1 }\ns"), 55);
  assert.equal(val("let s = 0\nfor (let i = 0; i < 5; i += 1) { s += i }\ns"), 10);
  assert.equal(val("let s = 0\nfor let i = 0; i < 5; i++ { s += i }\ns"), 10);
  assert.equal(val("let s = 0\nfor x in [1, 2, 3, 4] { s += x }\ns"), 10);
  assert.equal(val("let s = 0\nfor x in 0..4 { s += x }\ns"), 10);
  assert.equal(val("let s = 0\nfor x in 0..<4 { s += x }\ns"), 6);
  assert.equal(val("let s = \"\"\nfor c in \"paw\" { s += c + \".\" }\ns"), "p.a.w.");
  assert.equal(val("let n = 0\nloop { n += 1\nif n >= 3 { break } }\nn"), 3);
  assert.equal(val(`
    let s = 0
    for i in 0..9 {
      if i % 2 == 0 { continue }
      if i > 7 { break }
      s += i
    }
    s`), 16);
  assert.equal(val("let o = {a: 1, b: 2}\nlet s = 0\nfor k in o { s += o[k] }\ns"), 3);
  assert.throws(() => val("break"), /outside a loop/);
  assert.throws(() => runPawLang("while true { }", { maxSteps: 1000 }), /step limit/);
});

test("arrays: literals, index, length, push, methods, tuples", () => {
  assert.deepEqual(val("[1, 2, 3]"), [1, 2, 3]);
  assert.equal(val("let a = [10, 20, 30]\na[1]"), 20);
  assert.equal(val("let a = [10, 20, 30]\na[-1]"), 30);
  assert.equal(val("let a = [10, 20, 30]\na[99]"), null);
  assert.equal(val("let a = [1, 2, 3]\na.len"), 3);
  assert.equal(val("let a = [1, 2, 3]\na.length"), 3);
  assert.equal(val("let a = [1, 2, 3]\nlen(a)"), 3);
  assert.deepEqual(val("let a = [1, 2]\na.push(3)\na"), [1, 2, 3]);
  assert.deepEqual(val("let a = [1, 2]\npush(a, 3)\na"), [1, 2, 3]);
  assert.equal(val("let a = [1, 2, 3]\na.pop()"), 3);
  assert.deepEqual(val("let a = [2, 3]\na.push_front(1)\na"), [1, 2, 3]);
  assert.equal(val("let a = [1, 2, 3]\na.pop_front()"), 1);
  assert.deepEqual(val("let a = [1, 2]\na[0] = 9\na"), [9, 2]);
  assert.deepEqual(val("let a = [1]\na[2] = 3\na"), [1, null, 3]);
  assert.deepEqual(val("let a = [1, 2]\na += [3]\na"), [1, 2, 3]);
  assert.deepEqual(val("[1, 2] + [3]"), [1, 2, 3]);
  assert.deepEqual(val("(16, 12)"), [16, 12]); // tuple from snake.paw
  assert.deepEqual(val("(16, 12) + (1, 0)"), [17, 12]); // head + dir
  assert.deepEqual(val("-(1, 0)"), [-1, 0]);
  assert.equal(val("[1, 2] == [1, 2]"), true);
  assert.equal(val("2 in [1, 2, 3]"), true);
  assert.equal(val("5 not in [1, 2, 3]"), true);
  assert.equal(val("(1, 2) in [(1, 2), (3, 4)]"), true);
  assert.equal(val("join([1, 2, 3], \"-\")"), "1-2-3");
  assert.equal(val("[3, 1, 2].sort()[0]"), 1);
  assert.equal(val("let a = [1, 2, 3]\na.first + a.last"), 4);
  assert.deepEqual(val("let a = [1, ...[2, 3], 4]\na"), [1, 2, 3, 4]);
  assert.deepEqual(val("range(4)"), [0, 1, 2, 3]);
  assert.deepEqual(val("range(1, 4)"), [1, 2, 3]);
  assert.deepEqual(val("0..3"), [0, 1, 2, 3]);
});

test("objects: literals, dot/index access, mutation", () => {
  assert.deepEqual(val("{a: 1, b: 2}"), { a: 1, b: 2 });
  assert.equal(val("let o = {name: \"osaka\", snack: \"sata andagi\"}\no.name"), "osaka");
  assert.equal(val("let o = {name: \"osaka\"}\no[\"name\"]"), "osaka");
  assert.equal(val("let o = {a: {b: {c: 42}}}\no.a.b.c"), 42);
  assert.deepEqual(val("let o = {}\no.x = 1\no[\"y\"] = 2\no"), { x: 1, y: 2 });
  assert.equal(val("let o = {n: 1}\no.n += 41\no.n"), 42);
  assert.equal(val("let x = 7\nlet o = {x}\no.x"), 7); // shorthand
  assert.equal(val("let o = {a: 1}\no.missing"), null);
  assert.equal(val("let o = {a: 1, b: 2}\no.len"), 2);
  assert.deepEqual(val("keys({a: 1, b: 2})"), ["a", "b"]);
  assert.equal(val("\"a\" in {a: 1}"), true);
  assert.equal(val("{a: 1} == {a: 1}"), true);
  assert.throws(() => val("let o = none\no.x"), /cannot read '.x' of none/);
});

test("strings: concat, interpolation, escapes, methods", () => {
  assert.equal(val('"a" + "b"'), "ab");
  assert.equal(val('"score " + 42'), "score 42");
  assert.equal(val('42 + " points"'), "42 points");
  assert.equal(val("let who = \"osaka\"\n\"hi ${who}!\""), "hi osaka!");
  assert.equal(val('"sum=${1 + 2 * 3}"'), "sum=7");
  assert.equal(val("let a = [1, 2]\n\"a=${a}\" "), "a=[1, 2]");
  assert.equal(val("'single'"), "single");
  assert.equal(val("`back ${1 + 1}`"), "back 2");
  assert.equal(val('"line\\nbreak"'), "line\nbreak");
  assert.equal(val('"tab\\there"'), "tab\there");
  assert.equal(val('"quote \\"hi\\""'), 'quote "hi"');
  assert.equal(val('"paw".len'), 3);
  assert.equal(val('"paw"[0]'), "p");
  assert.equal(val('upper("paw")'), "PAW");
  assert.equal(val('"PAW".lower()'), "paw");
  assert.deepEqual(val('split("a b c")'), ["a", "b", "c"]);
  assert.deepEqual(val('"a,b".split(",")'), ["a", "b"]);
  assert.equal(val('split("help me").first'), "help");
  assert.equal(val('"ab" * 3'), "ababab");
  assert.equal(val('"świątynia"'), "świątynia");
  assert.equal(val('str(42)'), "42");
  assert.equal(val('str(none)'), "none");
  assert.equal(val('num("3.5")'), 3.5);
  assert.equal(val('num("eh")'), null);
  assert.throws(() => val('"unterminated'), /unterminated string/);
});

test("comments, semicolons, module/import lines", () => {
  assert.equal(val("// hello\n42"), 42);
  assert.equal(val("/* multi\nline */ 42"), 42);
  assert.equal(val("let x = 1; let y = 2; x + y;"), 3);
  assert.equal(val('import "oracle"\nmodule temple_0000\n7'), 7);
  assert.throws(() => val("/* never closed"), /unterminated/);
});

test("match statement", () => {
  const src = (cmd) => `
    fn handle(cmd) {
      match cmd {
        "help" => return "h",
        "snake" => return "s",
        "" => return "empty",
        _ => return "eh...",
      }
    }
    handle("${cmd}")`;
  assert.equal(val(src("help")), "h");
  assert.equal(val(src("snake")), "s");
  assert.equal(val(src("")), "empty");
  assert.equal(val(src("blah")), "eh...");
  assert.equal(val(`
    let chunk = {cmd: "h1", arg: "title"}
    let seen = ""
    match chunk.cmd {
      "h1" => { seen = chunk.arg },
      _ => { seen = "?" },
    }
    seen`), "title");
  // tag pattern from doldoc.paw: h1(t) => ...
  assert.equal(val(`
    let block = {cmd: "h1", arg: "hello"}
    let seen = ""
    match block {
      h1(t) => { seen = t },
      _ => { seen = "?" },
    }
    seen`), "hello");
});

test("print and output capture", () => {
  assert.deepEqual(out('print("hello")'), ["hello"]);
  assert.deepEqual(out('print("a", 1, true, none)'), ["a 1 true none"]);
  assert.deepEqual(out("print([1, 2])\nprint({a: 1})"), ["[1, 2]", "{a: 1}"]);
  const seen = [];
  const r = runPawLang('print("x")\nprint("y")', { print: (l) => seen.push(l) });
  assert.deepEqual(r.output, ["x", "y"]);
  assert.deepEqual(seen, ["x", "y"]);
});

test("host hooks: beep / oracle / draw / clock", () => {
  const beeps = [];
  runPawLang("beep(880, 60)\nbeep(freq = 330, ms = 180)\nbeep()", {
    beep: (f, ms) => beeps.push([f, ms]),
  });
  assert.deepEqual(beeps, [[880, 60], [330, 180], [880, 100]]);
  runPawLang("beep(440, 50)"); // no host: quiet no-op, must not throw

  assert.equal(val("oracle(42)", { oracle: (seed) => `seed=${seed}` }), "seed=42");
  assert.equal(val("oracle()", { oracle: () => "god word" }), "god word");
  const a = val("oracle(123)");
  assert.equal(typeof a, "string");
  assert.equal(val("oracle(123)"), a); // same seed, same sentence
  assert.equal(typeof val("oracle.next()"), "string");
  assert.equal(typeof val("oracle.seed_today()"), "number");

  const draws = [];
  runPawLang('draw(1, 2)\ndraw("paw", x = 320, y = 240)\ndraw.paw_stamp(x = 1, y = 2, color = 14)', {
    draw: (...args) => draws.push(args),
  });
  assert.deepEqual(draws[0], [1, 2]);
  assert.deepEqual(draws[1], ["paw", { x: 320, y: 240 }]);
  assert.equal(draws[2][0], "paw_stamp");

  assert.equal(val("clock()", { clock: () => 123456 }), 123456);
  assert.equal(typeof val("clock()"), "number");
});

test("stdlib: math, random (seedable), type, assert", () => {
  assert.equal(val("abs(-3)"), 3);
  assert.equal(val("floor(1.9)"), 1);
  assert.equal(val("ceil(1.1)"), 2);
  assert.equal(val("sqrt(16)"), 4);
  assert.equal(val("min(3, 1, 2)"), 1);
  assert.equal(val("max(3, 1, 2)"), 3);
  assert.equal(val('type(1)'), "number");
  assert.equal(val('type("s")'), "string");
  assert.equal(val("type([1])"), "array");
  assert.equal(val("type({})"), "object");
  assert.equal(val("type(none)"), "none");
  assert.equal(val("type(print)"), "fn");
  const seq = (seed) => out(`seed_random(${seed})
    print(random(1, 6), random(1, 6), random(1, 6))`)[0];
  assert.equal(seq(7), seq(7)); // seeded rng is deterministic
  const r = val("seed_random(1)\nrandom()");
  assert.ok(r >= 0 && r < 1);
  const die = val("seed_random(9)\nrandom(6)");
  assert.ok(Number.isInteger(die) && die >= 0 && die < 6);
  assert.throws(() => val('assert(false, "nope")'), /nope/);
  assert.equal(val("assert(1 == 1)"), true);
});

test("errors carry line numbers", () => {
  assert.throws(() => val("let x = 1\nlet y = \n"), (e) => e instanceof PawError && e.line === 3);
  assert.throws(() => val("let a = 1\nlet b = missing + 1"), /line 2: undefined variable 'missing'/);
  assert.throws(() => val("print(1)\nprint(1 / 0)"), /line 2: division by zero/);
  assert.throws(() => val('"a" - 1'), /line 1: '-' needs numbers/);
  assert.throws(() => val("if true {"), PawError);
  assert.throws(() => val("fn f( { }"), PawError);
  assert.throws(() => val("1 = 2"), /invalid assignment target/);
});

test("REPL: createInterpreter keeps environment", () => {
  const repl = createInterpreter();
  assert.equal(repl.eval("let x = 40").value, 40);
  assert.equal(repl.eval("x + 2").value, 42);
  repl.eval("fn double(n) { return n * 2 }");
  assert.equal(repl.eval("double(x)").value, 80);
  assert.deepEqual(repl.eval('print("hi")').output, ["hi"]);
  assert.deepEqual(repl.eval("1 + 1").output, []); // per-eval output only
  assert.deepEqual(repl.output, ["hi"]); // cumulative output kept too
  assert.throws(() => repl.eval("missing"), PawError);
  assert.equal(repl.eval("x").value, 40); // env survives an error
});

test("existing pawlang/*.paw flavour runs", () => {
  // distilled from oracle.paw / snake.paw / boot.paw shapes
  assert.equal(val(`
    const SENTENCES = ["a", "b", "c"]
    fn xorshift32(x) {
      x ^= x << 13
      x ^= x >> 17
      x ^= x << 5
      return x
    }
    SENTENCES[abs(xorshift32(12345)) % SENTENCES.len]`) !== null, true);
  assert.deepEqual(val(`
    var snake = [(16, 12), (15, 12), (14, 12)]
    var dir = (1, 0)
    snake.push_front(snake[0] + dir)
    snake.pop_back()
    snake`), [[17, 12], [16, 12], [15, 12]]);
  assert.equal(val(`
    const BOOT_LINES = ["templeos-paw", "waking the snake... ok"]
    let seen = 0
    for line in BOOT_LINES {
      if line == "templeos-paw" { continue }
      seen += 1
    }
    seen`), 1);
});

test("examples run", () => {
  const hello = readFileSync(new URL("../examples/hello.paw", import.meta.url), "utf8");
  const helloOut = runPawLang(hello).output;
  assert.match(helloOut[0], /hello from templeos-paw — 640x480, 16 colors/);
  assert.match(helloOut.at(-1), /sata andagi bezpieczne/);
  const fib = readFileSync(new URL("../examples/fib.paw", import.meta.url), "utf8");
  const fibOut = runPawLang(fib).output;
  assert.equal(fibOut[0], "fib: 0, 1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144");
  assert.equal(fibOut[1], "fib(10) again: 55");
});
