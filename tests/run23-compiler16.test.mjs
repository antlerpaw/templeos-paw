import assert from "node:assert/strict";
import test from "node:test";

import {
  PawError, PawRepl, compileSource, createPawAPL, createWorkspace,
  evaluate, executeBytecode, formatValue, isCompleteSource,
  optimizeSource, parse, phraseToString, runAllExamples, tokenize,
} from "../src/compiler16/index.mjs";

function fresh(options = {}) {
  return createPawAPL(options);
}

function value(paw, source) {
  return paw.eval(source).toNested();
}

function eq(source, expected, options) {
  const paw = fresh(options);
  assert.deepEqual(value(paw, source), expected, source);
}

function approx(source, expected, epsilon = 1e-9) {
  const paw = fresh();
  const actual = paw.eval(source).toNested();
  assert.ok(
    Math.abs(actual - expected) < epsilon,
    source + " = " + actual + ", expected " + expected,
  );
}

test("right-to-left evaluation, no precedence", () => {
  eq("1+2×3", 7);
  eq("2×3+4", 14);
  eq("10-2-3", 11);
  eq("2*3*2", 512);
  eq("-2+5", -7);
  eq("¯3+5", 2);
  eq("1e3+1", 1001);
});

test("strands and scalar extension", () => {
  eq("1 2 3+10", [11, 12, 13]);
  eq("10+1 2 3", [11, 12, 13]);
  eq("1 2 3×4 5 6", [4, 10, 18]);
  eq("'a' 'b' 'c'", "abc");
  eq("1 'x' 2", [1, "x", 2]);
  eq("(1 2)(3 4)+10", [[11, 12], [13, 14]]);
});

test("index generator and shape/reshape", () => {
  eq("⍳5", [1, 2, 3, 4, 5]);
  eq("⍳0", []);
  eq("2 3⍴⍳6", [[1, 2, 3], [4, 5, 6]]);
  eq("⍴2 3⍴⍳6", [2, 3]);
  eq("⍴5", []);
  eq("3⍴1 2", [1, 2, 1]);
  eq("⍳2 3", [[[1, 1], [1, 2], [1, 3]], [[2, 1], [2, 2], [2, 3]]]);
  eq("≢2 3⍴⍳6", 2);
  eq("≢⍬", 0);
});

test("⎕IO switches indexing origin", () => {
  const paw = fresh();
  assert.deepEqual(value(paw, "⎕IO←0 ⋄ ⍳5"), [0, 1, 2, 3, 4]);
  assert.deepEqual(value(paw, "a←10 20 30 ⋄ a[0]"), 10);
  assert.deepEqual(value(paw, "⎕IO←1 ⋄ a[1]"), 10);
  assert.deepEqual(value(paw, "⍋3 1 2"), [2, 3, 1]);
});

test("scalar dyadic and monadic functions", () => {
  eq("3⌈5", 5);
  eq("3⌊5", 3);
  eq("⌈3.2", 4);
  eq("⌊¯3.2", -4);
  eq("5|¯7", 3);
  eq("¯5|7", -3);
  eq("0|7", 7);
  eq("!5", 120);
  eq("3!5", 10);
  eq("12∧18", 6);
  eq("12∨18", 36);
  eq("1∧0", 0);
  eq("1∨0", 1);
  eq("1⍲1", 0);
  eq("0⍱0", 1);
  eq("~1 0 1", [0, 1, 0]);
  eq("×¯3 0 5", [-1, 0, 1]);
  eq("|¯3 4", [3, 4]);
  eq("÷2 4", [0.5, 0.25]);
  eq("0÷0", 0);
  eq("1÷0", Infinity);
  approx("10⍟100", 2);
  approx("1○0", 0);
  approx("○1", Math.PI);
  approx("*1", Math.E);
  eq("1<2", 1);
  eq("'a'='a'", 1);
  eq("'abc'='abd'", [1, 1, 0]);
});

test("take, drop, reverse, rotate, transpose", () => {
  eq("3↑1 2 3 4 5", [1, 2, 3]);
  eq("¯2↑1 2 3 4 5", [4, 5]);
  eq("5↑1 2 3", [1, 2, 3, 0, 0]);
  eq("¯5↑1 2 3", [0, 0, 1, 2, 3]);
  eq("2↓1 2 3 4", [3, 4]);
  eq("¯1↓1 2 3 4", [1, 2, 3]);
  eq("⌽1 2 3", [3, 2, 1]);
  eq("⌽2 3⍴⍳6", [[3, 2, 1], [6, 5, 4]]);
  eq("⊖2 3⍴⍳6", [[4, 5, 6], [1, 2, 3]]);
  eq("2⌽1 2 3 4", [3, 4, 1, 2]);
  eq("¯1⌽1 2 3 4", [4, 1, 2, 3]);
  eq("1⊖2 3⍴⍳6", [[4, 5, 6], [1, 2, 3]]);
  eq("⍉2 3⍴⍳6", [[1, 4], [2, 5], [3, 6]]);
  eq("2 1⍉2 3⍴⍳6", [[1, 4], [2, 5], [3, 6]]);
  eq("1 1⍉3 3⍴⍳9", [1, 5, 9]);
});

test("catenate, ravel, table, laminate", () => {
  eq("1 2 3,4 5", [1, 2, 3, 4, 5]);
  eq(",2 3⍴⍳6", [1, 2, 3, 4, 5, 6]);
  eq("(2 2⍴⍳4),5 6", [[1, 2, 5, 6], [3, 4, 5, 6]]);
  eq("(2 2⍴⍳4)⍪5 6", [[1, 2], [3, 4], [5, 6]]);
  eq("⍪1 2 3", [[1], [2], [3]]);
  eq("1 2,[1.5]3 4", [[1, 2], [3, 4]]);
});

test("grade, index-of, membership, sets", () => {
  eq("⍋3 1 2", [2, 3, 1]);
  eq("⍒3 1 2", [1, 3, 2]);
  const paw = fresh();
  assert.deepEqual(value(paw, "w←3 1 2 ⋄ w[⍋w]"), [1, 2, 3]);
  eq("10 20 30⍳20", 2);
  eq("10 20 30⍳99", 4);
  eq("1 2∈2 3", [0, 1]);
  eq("'abc'∈'b'", [0, 1, 0]);
  eq("∪1 2 2 3 1", [1, 2, 3]);
  eq("1 2 3∪3 4", [1, 2, 3, 4]);
  eq("1 2 3∩2 4", [2]);
  eq("1 2 3~2", [1, 3]);
  eq("∈1 2 2 3", [1, 2, 3]);
  eq("⍁3 1 2", [1, 2, 3]);
  eq("⍂3 1 2", [3, 2, 1]);
});

test("replicate, expand, partition, pick, enclose/disclose", () => {
  eq("1 0 1/10 20 30", [10, 30]);
  eq("2 3/9", [9, 9, 9, 9, 9]);
  eq("1 0 1\\10 20", [10, 0, 20]);
  eq("1 0 1 0⊂1 2 3 4", [[1, 2], [3, 4]]);
  eq("2⊃(10 20)(30 40)", [30, 40]);
  eq("2 1⊃(10 20)(30 40)", 30);
  eq("⊃1 2 3", 1);
  eq("↑(1 2)(3 4 5)", [[1, 2, 0], [3, 4, 5]]);
  eq("↓2 2⍴⍳4", [[1, 2], [3, 4]]);
  eq("≡(1 2)(3(4 5))", 3);
  eq("(1 2)≡1 2", 1);
  eq("(1 2)≢1 3", 1);
});

test("reduce and scan, including empty identity", () => {
  eq("+/⍳10", 55);
  eq("×/⍳5", 120);
  eq("-/1 2 3", 2);
  eq("+/2 3⍴⍳6", [6, 15]);
  eq("+⌿2 3⍴⍳6", [5, 7, 9]);
  eq("+\\⍳5", [1, 3, 6, 10, 15]);
  eq("+\\2 3⍴⍳6", [[1, 3, 6], [4, 9, 15]]);
  eq("+⍀2 3⍴⍳6", [[1, 2, 3], [5, 7, 9]]);
  eq("+/⍬", 0);
  eq("×/⍬", 1);
  eq("⌈/⍬", -Infinity);
  eq("⌊/3 1 2", 1);
});

test("outer and inner product", () => {
  eq("1 2 3∘.×4 5", [[4, 5], [8, 10], [12, 15]]);
  eq("∘.=⍨⍳3", [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  eq("1 2 3+.×4 5 6", 32);
  eq("(2 2⍴1 2 3 4)+.×2 2⍴5 6 7 8", [[19, 22], [43, 50]]);
  eq("(2 3⍴⍳6)+.×3 2⍴⍳6", [[22, 28], [49, 64]]);
  eq("1 2⌈.⌊3 4", 2);
});

test("each, commute, atop, over, under, power", () => {
  eq("-¨1 ¯2 3", [-1, 2, -3]);
  eq("{⍵+1}¨1 2 3", [2, 3, 4]);
  eq("1 2+¨10 20", [11, 22]);
  eq("+/¨(1 2)(3 4)", [3, 7]);
  eq("-⍨5", 0);
  eq("3-⍨10", 7);
  eq("+∘-5", -5);
  eq("3+∘-5", -2);
  eq("-⍥÷2 4", [-0.5, -0.25]);
  eq("2 4-⍥÷1 1", [-0.5, -0.75]);
  eq("-⍢÷4", -4);
  eq("{⍵+1}⍣3⊢0", 3);
  approx("{⍵÷2}⍣{⍵<1}100", 0.78125);
  eq("⌽⍣¯1⊢1 2 3", [3, 2, 1]);
  eq("{⍵*2}⍣3⊢2", 256);
});

test("rank operator", () => {
  eq("+/⍤1 2 3⍴⍳6", [6, 15]);
  eq("{+/⍵}⍤1⊢2 3⍴⍳6", [6, 15]);
  eq("⌽⍤1 2 3⍴⍳6", [[3, 2, 1], [6, 5, 4]]);
  eq("1 2+⍤0 1⊢2 2⍴⍳4", [[2, 3], [5, 6]]);
  eq("+/⍤0 1 2 3", [1, 2, 3]);
});

test("dfns, guards, recursion, closures", () => {
  eq("{⍵×⍵}5", 25);
  eq("3{⍺+⍵}4", 7);
  eq("{⍵>2: 99 ⋄ ⍵}5", 99);
  eq("{⍵>2: 99 ⋄ ⍵}1", 1);
  const paw = fresh();
  assert.deepEqual(
    value(paw, "fib←{⍵≤1: ⍵ ⋄ (∇ ⍵-1)+∇ ⍵-2} ⋄ fib 15"),
    610,
  );
  assert.deepEqual(value(paw, "k←10 ⋄ addk←{⍵+k} ⋄ addk 5"), 15);
  assert.deepEqual(value(paw, "fact←{⍵≤1: 1 ⋄ ⍵×∇ ⍵-1} ⋄ fact 6"), 720);
});

test("trains: hooks and forks", () => {
  const paw = fresh();
  assert.deepEqual(value(paw, "avg←+/÷≢ ⋄ avg 2 4 6 8"), 5);
  assert.deepEqual(value(paw, "(⊢,≢)1 2 3"), [1, 2, 3, 3]);
  assert.deepEqual(value(paw, "(-⌽)1 2 3"), [-2, 0, 2]);
  assert.deepEqual(value(paw, "3(-⌽)1 2"), [1, 2]);
});

test("assignment forms", () => {
  const paw = fresh();
  assert.deepEqual(value(paw, "x←5 ⋄ x+←3 ⋄ x"), 8);
  assert.deepEqual(value(paw, "(a b c)←1 2 3 ⋄ a+b+c"), 6);
  assert.deepEqual(
    value(paw, "m←2 3⍴⍳6 ⋄ m[1;2]←99 ⋄ m"),
    [[1, 99, 3], [4, 5, 6]],
  );
  assert.deepEqual(value(paw, "m[2;]"), [4, 5, 6]);
  assert.deepEqual(value(paw, "m[;2]"), [99, 5]);
  assert.deepEqual(value(paw, "(x←4)+1"), 5);
});

test("control structures", () => {
  eq(":If 1 ⋄ 42 :Else ⋄ 0 :EndIf", 42);
  eq(":If 0 ⋄ 42 :ElseIf 1 ⋄ 7 :Else ⋄ 0 :EndIf", 7);
  eq("s←0 ⋄ :For i :In ⍳5 ⋄ s+←i ⋄ :EndFor ⋄ s", 15);
  eq("i←0 ⋄ :While i<3 ⋄ i+←1 ⋄ :EndWhile ⋄ i", 3);
  eq("i←0 ⋄ :Repeat ⋄ i+←1 ⋄ :Until i≥3 ⋄ i", 3);
  eq(":Select 2 ⋄ :Case 1 ⋄ 10 ⋄ :Case 2 ⋄ 20 ⋄ :Else ⋄ 30 ⋄ :EndSelect", 20);
  eq(":Try ⋄ nosuchname ⋄ :Catch ⋄ 42 ⋄ :EndTry", 42);
  eq("x←0 ⋄ loop: x+←1 ⋄ →(x<3)/loop ⋄ x", 3);
  const paw = fresh();
  assert.deepEqual(
    value(paw, "s←0 ⋄ :For i :In ⍳10 ⋄ :If i=4 ⋄ :Leave ⋄ :EndIf ⋄ s+←i ⋄ :EndFor ⋄ s"),
    6,
  );
});

test("traditional functions", () => {
  const paw = fresh();
  assert.deepEqual(
    value(paw, "∇ r←double x ⋄ r←2×x ⋄ ∇ ⋄ double 21"),
    42,
  );
  assert.deepEqual(
    value(paw, "∇ r←a plus b ⋄ r←a+b ⋄ ∇ ⋄ 3 plus 4"),
    7,
  );
});

test("matrix inverse and divide, encode/decode", () => {
  const paw = fresh();
  const inverse = paw.eval("⌹2 2⍴4 7 2 6").toNested();
  assert.ok(Math.abs(inverse[0][0] - 0.6) < 1e-12);
  assert.ok(Math.abs(inverse[0][1] + 0.7) < 1e-12);
  eq("3 4⌹2 2⍴2 1 1 3", [1, 1]);
  eq("2⊥1 0 1", 5);
  eq("10⊥2 3⍴1 2 3 4 5 6", [14, 25, 36]);
  eq("2 2 2⊤5", [1, 0, 1]);
  eq("2 2 2⊤5 6", [[1, 1], [0, 1], [1, 0]]);
});

test("where, find, index, interval", () => {
  eq("⍸0 1 0 1", [2, 4]);
  eq("1 2⍷1 2 3 1 2", [1, 0, 0, 1, 0]);
  eq("2⌷10 20 30", 20);
  eq("0 10 20⍸15", 2);
});

test("execute, format, system names and functions", () => {
  eq("⍎'+/⍳5'", 15);
  eq("⍕1 2 3", "1 2 3");
  const paw = fresh();
  assert.equal(paw.format("8.2⍕3.14159"), "    3.14");
  assert.deepEqual(value(paw, "⎕UCS 'A'"), 65);
  assert.deepEqual(value(paw, "1 ⎕UCS 65"), "A");
  assert.deepEqual(value(paw, "⎕JSON 1 2 3"), "[1,2,3]");
  assert.deepEqual(value(paw, "'decode'⎕JSON '[1,2,3]'"), [1, 2, 3]);
  assert.deepEqual(value(paw, "⎕NC 'mean'"), 3);
  assert.deepEqual(value(paw, "⎕NC 'nosuchname'"), 0);
  assert.deepEqual(value(paw, "⎕A[1]"), "A");
  assert.deepEqual(value(paw, "≢⎕TS"), 7);
  const result = paw.evaluate("⎕←1+1");
  assert.deepEqual(result.outputs, ["2"]);
});

test("random roll and deal are seedable", () => {
  const paw = fresh();
  assert.deepEqual(value(paw, "⎕RL←42 ⋄ ?100"), 61);
  assert.deepEqual(value(paw, "⎕RL←42 ⋄ 3?10"), [1, 8, 4]);
  const roll = paw.eval("⎕RL←7 ⋄ ?0").toNested();
  assert.ok(roll >= 0 && roll < 1);
});

test("ASCII digraphs and aliases", () => {
  eq("+/i.10", 55);
  eq("x<-2 3 r. i.6 ⋄ x", [[1, 2, 3], [4, 5, 6]]);
  eq("1 2 3 e. 2", [0, 1, 0]);
  eq("iota 5", [1, 2, 3, 4, 5]);
  eq("rho 1 2 3", [3]);
  eq("2 take 1 2 3", [1, 2]);
  eq("3<=3", 1);
  eq("3!=4", 1);
});

test("lexer and parser details", () => {
  const tokens = tokenize("a←¯1.5 ⋄ ⍝ comment\n+/⍳3");
  assert.equal(tokens[0].type, "name");
  assert.equal(tokens[2].value, -1.5);
  const program = parse("x←1+2×3");
  assert.equal(program.body[0].kind, "assign");
  assert.equal(phraseToString(program.body[0].phrase), "1 + 2 × 3");
  assert.equal(isCompleteSource("{⍵+1}"), true);
  assert.equal(isCompleteSource("{⍵+1"), false);
});

test("errors carry kind and position", () => {
  const paw = fresh();
  assert.throws(
    () => paw.eval("1 2+1 2 3"),
    (error) => error instanceof PawError && error.kind === "LENGTH",
  );
  assert.throws(
    () => paw.eval("nosuchname"),
    (error) => error.kind === "VALUE" && error.line === 1,
  );
  assert.throws(
    () => paw.eval("1+"),
    (error) => error.kind === "DOMAIN",
  );
  assert.throws(
    () => paw.eval("(1 2 3)[9]"),
    (error) => error.kind === "INDEX",
  );
  try {
    paw.eval("x←1 ⋄ y+2");
    assert.fail("should throw");
  } catch (error) {
    assert.match(error.describe("x←1 ⋄ y+2"), /\^/);
  }
});

test("formatter: matrices, boxes, negatives, precision", () => {
  const paw = fresh();
  assert.equal(paw.format("2 3⍴⍳6"), "1 2 3\n4 5 6");
  assert.equal(paw.format("¯1 20"), "¯1 20");
  assert.equal(paw.format("'paw'"), "paw");
  assert.match(paw.format("(1 2)(3 4)"), /┌/);
  assert.match(paw.format("⊂1 2 3"), /│1 2 3│/);
  assert.equal(paw.format("⍬"), "⍬");
  assert.equal(
    formatValue(paw.eval("1÷3"), { pp: 4 }),
    "0.3333",
  );
  assert.equal(paw.format("2 2 2⍴⍳8"), "1 2\n3 4\n\n5 6\n7 8");
});

test("stdlib statistics", () => {
  eq("mean ⍳100", 50.5);
  eq("median 3 1 2", 2);
  eq("median 4 1 3 2", 2.5);
  eq("mode 1 2 2 3", [2]);
  eq("var 2 4 4 4 5 5 7 9", 4);
  eq("sd 2 4 4 4 5 5 7 9", 2);
  eq("range 3 1 9", 8);
  eq("freq 'mississippi'", ["misp", [1, 4, 4, 2]]);
  eq("hist 1 2 2 3 3 3", [1, 2, 3]);
  eq("cumsum 1 2 3", [1, 3, 6]);
  eq("diff 1 4 9", [3, 5]);
  eq("2 mavg 1 2 3 4", [1.5, 2.5, 3.5]);
  eq("0.5 quantile ⍳10", 5);
});

test("stdlib number theory and sequences", () => {
  eq("primes 30", [2, 3, 5, 7, 11, 13, 17, 19, 23, 29]);
  eq("isprime 97", 1);
  eq("isprime 91", 0);
  eq("fibs 10", [0, 1, 1, 2, 3, 5, 8, 13, 21, 34]);
  eq("≢collatz 27", 112);
  eq("12 gcd 18", 6);
  eq("1 2 3 poly 2", 17);
  eq("steps 5", [0, 0.25, 0.5, 0.75, 1]);
});

test("stdlib linear algebra and Life", () => {
  eq("eye 3", [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  eq("diag 3 3⍴⍳9", [1, 5, 9]);
  eq("trace 3 3⍴⍳9", 15);
  eq("(2 2⍴1 2 3 4)matmul 2 2⍴5 6 7 8", [[19, 22], [43, 50]]);
  eq("1 2 3 dot 4 5 6", 32);
  eq("norm 3 4", 5);
  eq("1 0 0 cross 0 1 0", [0, 0, 1]);
  eq("det2 2 2⍴1 2 3 4", -2);
  const paw = fresh();
  const stepped = paw.eval("life glider 0").toNested();
  assert.equal(stepped[1][0], 1);
  assert.equal(stepped[2][2], 1);
  // A 2x2 block is a still life.
  eq("life 4 4⍴0 0 0 0 0 1 1 0 0 1 1 0 0 0 0 0",
    [[0, 0, 0, 0], [0, 1, 1, 0], [0, 1, 1, 0], [0, 0, 0, 0]]);
  // A blinker oscillates with period 2.
  const blinker = "5 5⍴0 0 0 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 0";
  assert.deepEqual(
    value(paw, "2 lifeN " + blinker),
    value(paw, blinker),
  );
});

test("stdlib text and encoding", () => {
  eq("upper 'paw apl!'", "PAW APL!");
  eq("lower 'PAW'", "paw");
  eq("3 caesar 'ABC XYZ'", "DEF ABC");
  eq("' 'split 'the quick paw'", ["the", "quick", "paw"]);
  eq("words 'a b  c'", ["a", "b", "c"]);
  eq("', 'join 'a' 'b' 'c'", "a, b, c");
  eq("palindrome 'racecar'", 1);
  eq("fizzbuzz 5", ["1", "2", "Fizz", "4", "Buzz"]);
  eq("rle 1 1 1 2 2 3", [[1, 2, 3], [3, 2, 1]]);
  eq("rld rle 1 1 1 2 2 3", [1, 1, 1, 2, 2, 3]);
  eq("0 10 clamp ¯5 5 15", [0, 5, 10]);
});

test("optimizer constant folding", () => {
  assert.ok(optimizeSource("x←1+2×3").folds >= 2);
  assert.ok(optimizeSource("y←-5").folds >= 1);
  assert.equal(optimizeSource("x←a+b").folds, 0);
});

test("bytecode compiler and VM", () => {
  const paw = fresh();
  paw.eval("x←10");
  const code = compileSource("1+2×x", paw.workspace.globalEnv);
  assert.ok(code.length >= 5);
  assert.deepEqual(executeBytecode(code, paw.workspace.globalEnv).toNested(), 21);
  const reduce = compileSource("+/⍳10", paw.workspace.globalEnv);
  assert.deepEqual(
    executeBytecode(reduce, paw.workspace.globalEnv).toNested(),
    55,
  );
});

test("REPL: evaluation, multiline, commands, errors", () => {
  const repl = new PawRepl();
  assert.equal(repl.feed("1+2×3").output, "7");
  assert.equal(repl.feed("x←5").output, "");
  assert.equal(repl.feed("x×2").output, "10");
  const continued = repl.feed("f←{⍵ ⋄");
  assert.equal(continued.output, "");
  repl.feed("⍵+1}");
  assert.equal(repl.feed("f 41").output, "42");
  assert.match(repl.feed(")help").output, /PawAPL/);
  assert.match(repl.feed(")vars").output, /x/);
  assert.match(repl.feed(")fns").output, /mean/);
  assert.match(repl.feed("nosuchname").output, /VALUE ERROR/);
  assert.equal(repl.feed(")io").output, "⎕IO is 1");
  assert.equal(repl.feed(")off").done, true);
});

test("workspace without stdlib still has aliases", () => {
  const workspace = createWorkspace();
  const result = evaluate("+/iota 4", workspace);
  assert.deepEqual(result.value.toNested(), 10);
});

test("all bundled examples run", () => {
  const results = runAllExamples();
  assert.equal(results.length, 14);
  for (const { example, result } of results) {
    assert.ok(result.hasValue, example.title);
  }
});
