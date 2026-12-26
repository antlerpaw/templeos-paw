import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  run, check, compile, tokenize, parse, printAst,
  ParseError, TypeCheckError, DeadlockError,
} from "../src/compiler6/index.mjs";

async function outputOf(source) {
  const result = await run(source);
  return result.output;
}

describe("compiler6 lexer/parser", () => {
  it("tokenizes keywords, templates and operators", () => {
    const tokens = tokenize('val x: String? = "a$x ${x?.length ?: 0}"');
    const values = tokens.map((t) => t.value);
    assert.ok(values.includes("val"));
    assert.ok(values.includes("?.") || JSON.stringify(values).includes("?."));
    assert.equal(tokens.at(-1).type, "eof");
  });

  it("parses declarations and prints an AST", () => {
    const ast = parse("data class Point(val x: Int, val y: Int)\nsuspend fun f(): Int { return 1 }");
    assert.deepEqual(ast.declarations.map((d) => d.name), ["Point", "f"]);
    assert.match(printAst(ast), /ClassDecl data Point/);
    assert.match(printAst(ast), /FunDecl suspend f/);
  });

  it("reports parse errors with position", () => {
    assert.throws(
      () => parse("fun main() {\n  val x = \n}"),
      (err) => err instanceof ParseError && err.line === 3,
    );
  });

  it("compile() returns collected type errors without throwing", () => {
    const result = compile("fun main() { val x: Int = \"no\" }");
    assert.equal(result.ok, false);
    assert.ok(result.errors.length >= 1);
    assert.ok(result.errors[0] instanceof TypeCheckError);
  });
});

describe("compiler6 language", () => {
  it("runs functions, defaults, named args and vararg", async () => {
    const out = await outputOf(`
      fun greet(name: String, punct: String = "!"): String { return "hi " + name + punct }
      fun sumAll(vararg xs: Int): Int { var s = 0; for (x in xs) s += x; return s }
      fun main() {
        println(greet("osaka"))
        println(greet(name = "chiyo", punct = "?"))
        println(sumAll(1, 2, 3, 4))
      }
    `);
    assert.deepEqual(out, ["hi osaka!", "hi chiyo?", "10"]);
  });

  it("supports data class equality, copy, destructuring and toString", async () => {
    const out = await outputOf(`
      data class Point(val x: Int, val y: Int)
      fun main() {
        val p = Point(1, 2)
        println(p)
        println(p == Point(1, 2))
        println(p.copy(y = 9))
        val (x, y) = p
        println(x + y)
      }
    `);
    assert.deepEqual(out, ["Point(x=1, y=2)", "true", "Point(x=1, y=9)", "3"]);
  });

  it("supports classes, interfaces, extensions, companion and object", async () => {
    const out = await outputOf(`
      interface Greeter { fun greet(): String }
      class Friendly(val name: String) : Greeter {
        override fun greet(): String { return "hi " + name }
        companion object { fun create(): Friendly { return Friendly("osaka") } }
      }
      object Counter { var n: Int = 0; fun bump(): Int { n += 1; return n } }
      fun String.shout(): String { return this.uppercase() + "!" }
      fun main() {
        println(Friendly.create().greet().shout())
        println(Counter.bump())
        println(Counter.bump())
      }
    `);
    assert.deepEqual(out, ["HI OSAKA!", "1", "2"]);
  });

  it("supports when with is/in/else and subject declaration", async () => {
    const out = await outputOf(`
      fun classify(x: Any?): String {
        return when (x) {
          null -> "null"
          is String -> "str:" + x.length
          in 1..9 -> "digit"
          else -> "other"
        }
      }
      fun main() {
        println(classify(null))
        println(classify("abcd"))
        println(classify(5))
        println(classify(50))
        when (val v = 3) { 3 -> println("three " + v); else -> println("no") }
      }
    `);
    assert.deepEqual(out, ["null", "str:4", "digit", "other", "three 3"]);
  });

  it("supports loops, labels, ranges and try/finally", async () => {
    const out = await outputOf(`
      fun main() {
        var total = 0
        outer@ for (i in 1..3) {
          for (j in 1..3) {
            if (j == 2) continue
            if (i == 3) break@outer
            total += i * 10 + j
          }
        }
        println(total)
        var n = 0
        while (n < 3) { n++ }
        println(n)
        try { throw IllegalStateException("boom") }
        catch (e: IllegalStateException) { println("caught " + e.message) }
        finally { println("fin") }
      }
    `);
    assert.deepEqual(out, ["68", "3", "caught boom", "fin"]);
  });

  it("supports lambdas, trailing lambdas and collection stdlib", async () => {
    const out = await outputOf(`
      fun main() {
        val xs = listOf(1, 2, 3, 4, 5)
        println(xs.filter { it % 2 == 1 }.map { it * it })
        println(xs.fold(0) { acc, x -> acc + x })
        println(xs.groupBy { it % 2 })
        println(listOf("b", "a", "c").sorted())
        println(xs.joinToString(separator = "-") { "n" + it })
        val m = mutableMapOf("a" to 1)
        m["b"] = 2
        println(m)
        println(m.getOrElse("zz") { -1 })
        println("  Osaka  ".trim().lowercase())
        println("a,b,c".split(","))
      }
    `);
    assert.deepEqual(out, [
      "[1, 9, 25]", "15", "{1=[1, 3, 5], 0=[2, 4]}", "[a, b, c]",
      "n1-n2-n3-n4-n5", "{a=1, b=2}", "-1", "osaka", "[a, b, c]",
    ]);
  });

  it("supports operator overloads, lazy delegate and string templates", async () => {
    const out = await outputOf(`
      data class Vec(val x: Int, val y: Int) {
        operator fun plus(other: Vec): Vec { return Vec(x + other.x, y + other.y) }
      }
      class Holder {
        val expensive: Int by lazy { println("computing"); 42 }
      }
      fun main() {
        val v = Vec(1, 2) + Vec(10, 20)
        println("v=$v sum=\${v.x + v.y}")
        val h = Holder()
        println(h.expensive)
        println(h.expensive)
      }
    `);
    assert.deepEqual(out, ["v=Vec(x=11, y=22) sum=33", "computing", "42", "42"]);
  });

  it("supports null safety operators and smart casts", async () => {
    const out = await outputOf(`
      fun lenOrZero(s: String?): Int {
        if (s == null) return 0
        return s.length
      }
      fun main() {
        println(lenOrZero(null))
        println(lenOrZero("osaka"))
        val x: String? = null
        println(x?.uppercase() ?: "none")
        println(x?.length?.plus(1) ?: -1)
        val y: String? = "chiyo"
        println(y!!.length)
        println(y?.let { it.uppercase() } ?: "none")
      }
    `);
    assert.deepEqual(out, ["0", "5", "none", "-1", "5", "CHIYO"]);
  });
});

describe("compiler6 type checker", () => {
  it("rejects unsafe calls on nullable receivers", () => {
    const errors = check("fun f(s: String?): Int { return s.length }");
    assert.ok(errors.some((e) => /nullable receiver/.test(e.message)));
  });

  it("rejects assigning null to a non-null type", () => {
    const errors = check("fun main() { val x: String = null }");
    assert.ok(errors.some((e) => /expected String/.test(e.message)));
  });

  it("rejects val reassignment, unknown names and type mismatch", () => {
    assert.ok(check("fun main() { val x = 1; x = 2 }").some((e) => /Val cannot be reassigned/.test(e.message)));
    assert.ok(check("fun main() { println(nope) }").some((e) => /Unresolved reference: nope/.test(e.message)));
    assert.ok(check("fun f(): Int { return \"s\" }").some((e) => /Return type mismatch/.test(e.message)));
    assert.ok(check("fun f(): Int { val x = 1 }").some((e) => /Missing return/.test(e.message)));
  });

  it("rejects suspend calls and launch outside a coroutine scope", () => {
    assert.ok(check("fun main() { delay(10) }").some((e) => /Suspend function 'delay'/.test(e.message)));
    assert.ok(check("fun main() { launch { println(1) } }").some((e) => /CoroutineScope/.test(e.message)));
    assert.ok(check("suspend fun f() { delay(1) }").length === 0);
  });

  it("accepts smart casts after null and is checks", () => {
    const errors = check(`
      fun f(x: Any?): Int {
        if (x is String) return x.length
        if (x == null) return 0
        return 1
      }
    `);
    assert.deepEqual(errors, []);
  });
});

describe("compiler6 coroutines", () => {
  it("runs async in parallel on virtual time", async () => {
    const result = await run(`
      suspend fun fetch(id: Int): String { delay(100); return "item" + id }
      fun main() = runBlocking {
        val a = async { fetch(1) }
        val b = async { fetch(2) }
        println(a.await())
        println(b.await())
      }
    `);
    assert.deepEqual(result.output, ["item1", "item2"]);
    assert.equal(result.virtualTime, 100);
  });

  it("orders launch deterministically by virtual delay", async () => {
    const result = await run(`
      fun main() = runBlocking {
        launch { delay(30); println("c") }
        launch { delay(10); println("a") }
        launch { delay(20); println("b") }
        println("start")
      }
    `);
    assert.deepEqual(result.output, ["start", "a", "b", "c"]);
    assert.equal(result.virtualTime, 30);
  });

  it("structured concurrency cancels siblings on child failure", async () => {
    const out = await outputOf(`
      fun main() = runBlocking {
        try {
          coroutineScope {
            launch { delay(1000); println("sibling should not print") }
            launch { delay(30); throw IllegalStateException("child failed") }
          }
        } catch (e: IllegalStateException) { println("caught " + e.message) }
        println("end")
      }
    `);
    assert.deepEqual(out, ["caught child failed", "end"]);
  });

  it("supervisorScope lets siblings survive a failure", async () => {
    const out = await outputOf(`
      fun main() = runBlocking {
        supervisorScope {
          launch { throw IllegalStateException("sup") }
          launch { delay(10); println("sibling") }
        }
        println("end")
      }
    `);
    assert.deepEqual(out, ["sibling", "end"]);
  });

  it("async exceptions surface on await, not at launch", async () => {
    const out = await outputOf(`
      fun main() = runBlocking {
        val d = async { delay(10); throw IllegalArgumentException("bad") }
        println("launched")
        try { d.await() } catch (e: IllegalArgumentException) { println("await caught " + e.message) }
      }
    `);
    assert.deepEqual(out, ["launched", "await caught bad"]);
  });

  it("supports cancellation, withTimeout and withTimeoutOrNull", async () => {
    const result = await run(`
      fun main() = runBlocking {
        val job = launch {
          try { repeat(100) { delay(50); println("tick") } }
          catch (e: CancellationException) { println("cancelled"); throw e }
        }
        delay(120)
        job.cancel()
        job.join()
        println(withTimeoutOrNull(100) { delay(500); "late" })
        println(withTimeout(100) { delay(10); "early" })
      }
    `);
    assert.deepEqual(result.output, ["tick", "tick", "cancelled", "null", "early"]);
    assert.equal(result.virtualTime, 230);
  });

  it("supports lazy async started by await", async () => {
    const out = await outputOf(`
      fun main() = runBlocking {
        val d = async(start = CoroutineStart.LAZY) { println("started"); 7 }
        println("before")
        println(d.await())
      }
    `);
    assert.deepEqual(out, ["before", "started", "7"]);
  });

  it("supports rendezvous and buffered channels plus produce", async () => {
    const out = await outputOf(`
      fun main() = runBlocking {
        val rendezvous = Channel<String>()
        launch { rendezvous.send("hello") }
        println(rendezvous.receive())
        val ch = produce<Int>(capacity = 1) {
          for (i in 1..3) send(i * i)
        }
        for (v in ch) println(v)
      }
    `);
    assert.deepEqual(out, ["hello", "1", "4", "9"]);
  });

  it("supports cold flow operators and terminal operations", async () => {
    const result = await run(`
      fun numbers(): Flow<Int> = flow {
        for (i in 1..5) { emit(i); delay(10) }
      }
      fun main() = runBlocking {
        numbers().filter { it % 2 == 1 }.map { it * 10 }.collect { println(it) }
        println(flowOf(1, 2, 3).toList())
        println(numbers().take(2).toList())
      }
    `);
    assert.deepEqual(result.output, ["10", "30", "50", "[1, 2, 3]", "[1, 2]"]);
    assert.equal(result.virtualTime, 60);
  });

  it("supports flow catch and MutableStateFlow", async () => {
    const out = await outputOf(`
      fun main() = runBlocking {
        flow {
          emit(1)
          throw IllegalStateException("flow boom")
        }.catch { e -> emit(-1) }.collect { println(it) }
        val state = MutableStateFlow(0)
        val job = launch { state.collect { println("state=" + it) } }
        delay(1)
        state.value = 7
        delay(1)
        job.cancel()
        job.join()
        println("done")
      }
    `);
    assert.deepEqual(out, ["1", "-1", "state=0", "state=7", "done"]);
  });

  it("supports Mutex and Semaphore under contention", async () => {
    const out = await outputOf(`
      fun main() = runBlocking {
        val mutex = Mutex()
        var counter = 0
        val jobs = mutableListOf<Job>()
        for (i in 1..5) {
          jobs.add(launch {
            mutex.withLock { val v = counter; delay(10); counter = v + 1 }
          })
        }
        jobs.joinAll()
        println(counter)
        val sem = Semaphore(2)
        sem.acquire()
        sem.acquire()
        println(sem.tryAcquire())
        sem.release()
        println(sem.tryAcquire())
      }
    `);
    assert.deepEqual(out, ["5", "false", "true"]);
  });

  it("detects coroutine deadlock on a channel with no sender", async () => {
    await assert.rejects(
      run("fun main() = runBlocking { val ch = Channel<Int>(); println(ch.receive()) }"),
      (err) => err instanceof DeadlockError,
    );
  });

  it("runs NonCancellable cleanup after cancellation", async () => {
    const out = await outputOf(`
      fun main() = runBlocking {
        val job = launch {
          try { delay(1000) }
          finally {
            withContext(NonCancellable) { delay(10); println("cleanup") }
          }
        }
        delay(10)
        job.cancel()
        job.join()
        println("done")
      }
    `);
    assert.deepEqual(out, ["cleanup", "done"]);
  });
});
