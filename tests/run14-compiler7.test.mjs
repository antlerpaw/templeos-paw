import test from "node:test";
import assert from "node:assert/strict";
import {
  runPawScala, compile, checkSource, formatSource, createRepl, parse, prettyPrint, optimize,
} from "../src/compiler7/index.mjs";
const run = (src, opts) => runPawScala(src, opts);
const shown = (src, opts) => run(src, opts).shown;
test("arithmetic and precedence", () => {
  assert.equal(shown("1 + 2 * 3"), "7");
  assert.equal(shown("(1 + 2) * 3"), "9");
  assert.equal(shown("10 / 3"), "3");
  assert.equal(shown("10.0 / 4.0"), "2.5");
  assert.equal(shown("2 > 1 && 3 > 2"), "true");
});
test("fib recursion", () => {
  assert.equal(shown("def fib(n: Int): Int = if (n < 2) n else fib(n - 1) + fib(n - 2)\nfib(15)"), "610");
});
test("deep tail recursion via trampoline", () => {
  assert.equal(shown("def loop(n: Int, acc: Int): Int = if (n == 0) acc else loop(n - 1, acc + 1)\nloop(50000, 0)"), "50000");
});
test("val var assignment and while", () => {
  assert.equal(shown("var i = 0\nvar s = 0\nwhile (i < 5) { s += i; i += 1 }\ns"), "10");
});
test("string interpolation", () => {
  assert.equal(shown('val name = "Osaka"\ns"hi $name, ${1 + 2}!"'), "hi Osaka, 3!");
});
test("lambdas and higher order functions", () => {
  assert.equal(shown("val add = (x: Int, y: Int) => x + y\nadd(20, 22)"), "42");
  assert.equal(shown("List(1, 2, 3, 4).filter(x => x % 2 == 0).map(x => x * 10).sum"), "60");
});
test("classes with var fields and methods", () => {
  const src = `class Counter(var n: Int) {
    def inc(): Int = { n = n + 1; n }
    def get(): Int = n
  }
  val c = new Counter(10)
  c.inc()
  c.inc()
  c.get()`;
  assert.equal(shown(src), "12");
});
test("case class equality copy and toString", () => {
  const src = `case class Point(x: Int, y: Int)
  val p = Point(3, 4)
  val q = p.copy(y = 10)
  List(p == Point(3, 4), q.y, p.toString)`;
  assert.equal(shown(src), "List(true, 10, Point(3, 4))");
});
test("trait with concrete method calling abstract", () => {
  const src = `trait Greeter {
    def name(): String
    def greet(): String = s"hi \${name()}"
  }
  class Person(val who: String) extends Greeter {
    def name(): String = who
  }
  new Person("Osaka").greet()`;
  assert.equal(shown(src), "hi Osaka");
});
test("object singleton", () => {
  assert.equal(shown("object Math2 { def double(x: Int): Int = x * 2; val base: Int = 2 }\nMath2.double(20) + Math2.base"), "42");
});
test("sealed trait pattern matching", () => {
  const src = `sealed trait Shape
  case class Circle(r: Int) extends Shape
  case class Square(s: Int) extends Shape
  def area(sh: Shape): Int = sh match {
    case Circle(r) => r * r * 3
    case Square(s) => s * s
  }
  area(Circle(2)) + area(Square(3))`;
  assert.equal(shown(src), "21");
});
test("pattern matching guards tuples and cons", () => {
  assert.equal(shown("List(1, 2, 3) match { case h :: t => h + t.length case Nil => 0 }"), "3");
  assert.equal(shown("(1, \"a\") match { case (n, s) if n > 0 => s case _ => \"no\" }"), "a");
  assert.equal(shown("5 match { case 1 | 5 => \"hit\" case _ => \"miss\" }"), "hit");
});
test("generics def and class", () => {
  assert.equal(shown("def id[T](x: T): T = x\nid[Int](41) + 1"), "42");
  const src = `class Box[T](val v: T) {
    def map[U](f: T => U): Box[U] = new Box[U](f(v))
  }
  new Box[Int](20).map(x => x + 1).v`;
  assert.equal(shown(src), "21");
});
test("for comprehension with guard and multiple generators", () => {
  assert.equal(shown("for (x <- List(1, 2, 3); y <- List(10, 20) if y > 10) yield x + y"), "List(21, 22, 23)");
  assert.equal(shown("for (x <- List(1, 2, 3) if x != 2) yield x * x"), "List(1, 9)");
});
test("for comprehension without yield", () => {
  const r = run("var s = 0\nfor (x <- List(1, 2, 3)) { s += x }\ns");
  assert.equal(r.shown, "6");
});
test("Option and Either", () => {
  assert.equal(shown("val o: Option[Int] = Some(3)\no.map(x => x * 2).getOrElse(0)"), "6");
  assert.equal(shown("val e: Either[String, Int] = Right(5)\ne.map(x => x * 2).getOrElse(0)"), "10");
  assert.equal(shown("val n: Option[Int] = None\nn.getOrElse(7)"), "7");
});
test("Map and Set", () => {
  assert.equal(shown('val m = Map("a" -> 1, "b" -> 2)\nm.getOrElse("b", 0) + m.size'), "4");
  assert.equal(shown("Set(1, 2, 2, 3).size"), "3");
});
test("try catch finally and throw", () => {
  assert.equal(shown('try { throw "oops" } catch { case e: String => s"caught $e" }'), "caught oops");
  const r = run('var log = ""\ntry { 1 } finally { log = "done" }\nlog');
  assert.equal(r.shown, "done");
});
test("import lite", () => {
  assert.equal(shown("import math._\nsqrt(16.0) + pow(2.0, 3.0)"), "12");
  assert.equal(shown("import math.sqrt\nsqrt(81.0)"), "9");
});
test("State effect handler", () => {
  const src = `handle {
    val a = perform State.get()
    perform State.put(a + 10)
    perform State.get()
  } with stateHandler(5)`;
  assert.equal(shown(src), "15");
});
test("State handler with final state tuple", () => {
  const src = `handle {
    perform State.put(99)
    perform State.get()
  } with stateHandlerWithFinal(0)`;
  assert.equal(shown(src), "(99, 99)");
});
test("Reader effect handler", () => {
  assert.equal(shown("handle { val a = perform Reader.ask(); a + 1 } with readerHandler(41)"), "42");
});
test("Writer effect handler collects log", () => {
  const src = `handle {
    perform Writer.tell("hi")
    perform Writer.tell("yo")
    42
  } with writerHandler()`;
  assert.equal(shown(src), "(42, List(hi, yo))");
});
test("Exception effect handler", () => {
  assert.equal(shown('handle { perform Exception.raise("boom"); 1 } with exceptionHandler()'), "Left(boom)");
  assert.equal(shown("handle { 7 } with exceptionHandler()"), "Right(7)");
});
test("Async effect handler with virtual time", () => {
  const src = `handle {
    perform Async.delay(50)
    perform Async.delay(20)
    perform Async.tick()
  } with asyncHandler()`;
  assert.equal(shown(src), "70");
});
test("Nondet effect handler explores both branches", () => {
  const src = `handle {
    val a = perform Nondet.choose()
    val b = perform Nondet.choose()
    if (a && b) 3 else if (a) 2 else if (b) 1 else 0
  } with nondetHandler()`;
  assert.equal(shown(src), "List(3, 2, 1, 0)");
});
test("Nondet pick and fail prune branches", () => {
  const src = `handle {
    val x = perform Nondet.pick(List(1, 2, 3, 4))
    if (x % 2 == 0) x else perform Nondet.fail()
  } with nondetHandler()`;
  assert.equal(shown(src), "List(2, 4)");
});
test("custom effect with user handler clauses", () => {
  const src = `effect Choice { def choose(): Boolean }
  handle {
    if (perform Choice.choose()) 1 else 2
  } with {
    case Choice.choose() => resume(true) ++ resume(false)
    case return x => List(x)
  }`;
  assert.equal(shown(src), "List(1, 2)");
});
test("custom effect handler that does not resume", () => {
  const src = `effect Bail { def bail(msg: String): Int }
  handle {
    val x = perform Bail.bail("stop")
    x + 100
  } with {
    case Bail.bail(msg) => -1
    case return x => x
  }`;
  assert.equal(shown(src), "-1");
});
test("nested handlers State inside Reader", () => {
  const src = `handle {
    handle {
      val a = perform Reader.ask()
      val b = perform State.get()
      perform State.put(b + a)
      perform State.get()
    } with stateHandler(10)
  } with readerHandler(5)`;
  assert.equal(shown(src), "15");
});
test("nested handlers Reader inside State", () => {
  const src = `handle {
    handle {
      val a = perform Reader.ask()
      perform State.put(a * 2)
      perform State.get()
    } with readerHandler(21)
  } with stateHandler(0)`;
  assert.equal(shown(src), "42");
});
test("effect row annotation accepted when handled", () => {
  const src = `def bump(x: Int): Int ! {State} = {
    val s = perform State.get()
    s + x
  }
  handle { bump(1) } with stateHandler(41)`;
  assert.equal(shown(src), "42");
});
test("unhandled effect is a runtime error", () => {
  assert.throws(() => run("perform State.get()"), /unhandled effect State\.get/);
});
test("type error: val annotation mismatch", () => {
  assert.throws(() => run('val x: Int = "hi"\nx'), /has type String but Int was expected/);
});
test("type error: argument mismatch", () => {
  assert.throws(() => run('def f(a: Int): Int = a\nf("s")'), /argument 1 of f has type String/);
});
test("type error: unknown name with suggestion", () => {
  const result = checkSource("val counter = 1\ncountr + 1");
  assert.equal(result.ok, false);
  assert.match(result.diagnostics[0].format(), /unknown name 'countr'/);
  assert.match(result.diagnostics[0].format(), /did you mean 'counter'/);
});
test("type error: null forbidden", () => {
  assert.throws(() => run("val x = null\nx"), /null is forbidden/);
  assert.throws(() => run("val x: Int? = Some(1)\nx"), /nullable type/);
});
test("type error: non-exhaustive sealed match", () => {
  const src = `sealed trait Shape
  case class Circle(r: Int) extends Shape
  case class Square(s: Int) extends Shape
  def f(sh: Shape): Int = sh match { case Circle(r) => r }
  f(Circle(1))`;
  assert.throws(() => run(src), /not exhaustive: missing Square/);
});
test("type error: val reassignment and if condition", () => {
  assert.throws(() => run("val x = 1\nx = 2\nx"), /cannot reassign val x/);
  assert.throws(() => run("if (1) 2 else 3"), /if condition has type Int but Boolean was expected/);
});
test("type error: unknown effect and operation", () => {
  assert.throws(() => run("handle { perform Nope.go() } with stateHandler(0)"), /unknown effect 'Nope'/);
  assert.throws(() => run("handle { perform State.fly() } with stateHandler(0)"), /effect State has no operation 'fly'/);
});
test("type error: effect row missing performed effect", () => {
  const src = "def f(): Int ! {Reader} = perform State.get()\nhandle { f() } with stateHandler(1)";
  assert.throws(() => run(src), /performs State but its effect row/);
});
test("subtyping: subclass and numeric widening", () => {
  const src = `trait Animal { def sound(): String }
  class Dog extends Animal { def sound(): String = "woof" }
  val a: Animal = new Dog()
  val d: Double = 3
  a.sound()`;
  assert.equal(shown(src), "woof");
});
test("optimizer folds constants and dead code", () => {
  const r = run("val x = 2 + 3 * 4\nif (true) x else 0", { optimize: true });
  assert.equal(r.shown, "14");
  assert.ok(r.optimizerStats.folded >= 1);
  const compiled = compile("1 + 2", { optimize: true });
  assert.equal(prettyPrint(compiled.program), "3");
});
test("pretty printer round trip", () => {
  const src = "def add(x: Int, y: Int): Int = x + y\nval total = add(1, 2)";
  const formatted = formatSource(src);
  assert.match(formatted, /def add\(x: Int, y: Int\): Int = x \+ y/);
  assert.equal(shown(formatted + "\ntotal"), "3");
});
test("REPL keeps state across evaluations", () => {
  const repl = createRepl();
  assert.equal(repl.eval("val x = 40").ok, true);
  assert.equal(repl.eval("x + 2").shown, "42");
  assert.equal(repl.eval("def inc(n: Int): Int = n + 1").ok, true);
  assert.equal(repl.eval("inc(x)").shown, "41");
  const bad = repl.eval("val y: Int = \"no\"");
  assert.equal(bad.ok, false);
});
test("stdlib in language and native println capture", () => {
  const r = run('println(greet("Osaka"))\nsumInts(List(1, 2, 3)) + squares(List(2)).head');
  assert.deepEqual(r.output, ["hello, Osaka!"]);
  assert.equal(r.shown, "10");
});
test("parser produces AST and diagnostics carry positions", () => {
  const { program, diagnostics } = parse("val x = 1\nx +");
  assert.equal(program.kind, "Program");
  assert.ok(diagnostics.hasErrors());
  assert.ok(diagnostics.errors()[0].line >= 1);
});
test("default arguments named arguments and tuples", () => {
  assert.equal(shown("def greet2(name: String, punct: String = \"!\"): String = name + punct\ngreet2(punct = \"?\", name = \"hi\")"), "hi?");
  assert.equal(shown("val t = (1, \"a\", true)\nt._2"), "a");
});
test("nested Writer outside State does not double-apply handler", () => {
  const src = `handle {
    handle {
      perform Writer.tell("a")
      perform State.put(3)
      perform State.get()
    } with stateHandler(0)
  } with writerHandler()`;
  assert.equal(shown(src), "(3, List(a))");
});
test("nested Nondet inside Reader explores all branches", () => {
  const src = `handle {
    handle {
      if (perform Nondet.choose()) perform Reader.ask() else 0
    } with nondetHandler()
  } with readerHandler(9)`;
  assert.equal(shown(src), "List(9, 0)");
});
