import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEngine, differential, createDebugger, parse, tokenize, compile,
  disassemble, chunkStats, wrapHostFunction, callGuest,
} from '../src/browser2/index.mjs';
test('lexer produces tokens with positions and template parts', () => {
  const tokens = tokenize('let s = `hi ${name}!`;');
  assert.equal(tokens[0].value, 'let');
  assert.ok(tokens.some((token) => token.type === 'template' && token.kind === 'head'));
  assert.ok(tokens.some((token) => token.type === 'template' && token.kind === 'tail'));
  assert.equal(tokens[tokens.length - 1].type, 'eof');
});
test('parser builds AST and reports syntax errors with position', () => {
  const ast = parse('const x = 1 + 2;');
  assert.equal(ast.type, 'Program');
  assert.equal(ast.body[0].type, 'VarDecl');
  assert.throws(() => parse('const = 3;'), /SyntaxError|Expected/);
  assert.throws(() => parse('let s = "unterminated;'), /Unterminated string/);
});
test('arithmetic, precedence and coercion', () => {
  const engine = createEngine();
  assert.equal(engine.run('1 + 2 * 3 ** 2;'), 19);
  assert.equal(engine.run('"a" + 1 + true;'), 'a1true');
  assert.equal(engine.run('10 % 3 + (8 >> 1);'), 5);
  assert.equal(engine.run('null == undefined && !(null === undefined);'), true);
  assert.equal(engine.run('typeof missingName;'), 'undefined');
});
test('let/const/var scoping, TDZ and const assignment errors', () => {
  const engine = createEngine();
  assert.equal(engine.run('var x = 1; { let x = 2; } x;'), 1);
  assert.equal(engine.run('{ var y = 5; } y;'), 5);
  assert.throws(() => createEngine().run('value; let value = 1;'), /before initialization/);
  assert.throws(() => createEngine().run('const x = 1; x = 2;'), /Assignment to constant/);
});
test('closures capture per-iteration bindings', () => {
  const engine = createEngine();
  const result = engine.run('const fns = []; for (let i = 0; i < 3; i++) fns.push(() => i); fns.map((f) => f()).join(",");');
  assert.equal(result, '0,1,2');
  assert.equal(engine.run('function counter() { let n = 0; return () => ++n; } const c = counter(); c(); c(); c();'), 3);
});
test('functions: defaults, rest, spread, arguments, recursion', () => {
  const engine = createEngine();
  assert.equal(engine.run('function f(a = 10, ...rest) { return a + rest.length + arguments.length; } f(undefined, 1, 2);'), 15);
  assert.equal(engine.run('function fib(n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); } fib(15);'), 610);
  assert.equal(engine.run('Math.max(...[3, 9, 4]);'), 9);
});
test('arrow functions keep lexical this', () => {
  const engine = createEngine();
  const result = engine.run('const obj = { value: 42, make() { return () => this.value; } }; obj.make()();');
  assert.equal(result, 42);
});
test('classes: fields, private names, statics, getters, super', () => {
  const engine = createEngine();
  const source = `
    class Counter {
      count = 10;
      #secret = 5;
      static total = 0;
      static { Counter.total = 99; }
      inc() { return ++this.count + this.#secret; }
      get doubled() { return this.count * 2; }
    }
    const c = new Counter();
    c.inc() + ":" + c.doubled + ":" + Counter.total;
  `;
  assert.equal(engine.run(source), '16:22:99');
  assert.equal(engine.run('class A { greet() { return "A"; } } class B extends A { greet() { return super.greet() + "B"; } } new B().greet();'), 'AB');
});
test('class extends Error keeps instanceof and message', () => {
  const engine = createEngine();
  const result = engine.run(`
    class MyError extends Error { constructor(msg) { super(msg); this.name = "MyError"; } }
    try { throw new MyError("oops"); } catch (err) {
      err.name + ":" + err.message + ":" + (err instanceof Error) + ":" + (err instanceof MyError);
    }
  `);
  assert.equal(result, 'MyError:oops:true:true');
});
test('prototypes and constructor functions', () => {
  const engine = createEngine();
  const result = engine.run(`
    function Animal(name) { this.name = name; }
    Animal.prototype.speak = function () { return this.name + " speaks"; };
    const a = new Animal("cat");
    a.speak() + ":" + (a instanceof Animal) + ":" + (Object.getPrototypeOf(a) === Animal.prototype);
  `);
  assert.equal(result, 'cat speaks:true:true');
});
test('control flow: if/while/do/for/switch/labels', () => {
  const engine = createEngine();
  assert.equal(engine.run('let s = 0; let i = 0; while (i < 5) { s += i; i++; } do { s += 100; } while (false); s;'), 110);
  const labelled = 'let out = ""; outer: for (let i = 0; i < 3; i++) { switch (i) { case 0: out += "a"; break; case 1: continue outer; default: out += "c"; } out += "x"; } out;';
  assert.equal(engine.run(labelled), 'axcx');
});
test('for-of and for-in with destructuring heads', () => {
  const engine = createEngine();
  assert.equal(engine.run('let s = 0; for (const k in { a: 1, b: 2 }) s += k.length; for (const [k, v] of [["x", 10], ["y", 20]]) s += v; s;'), 32);
  assert.equal(engine.run('let out = ""; for (const ch of "paw") out += ch + "."; out;'), 'p.a.w.');
});
test('try/catch/finally and error stack positions', () => {
  const engine = createEngine();
  assert.equal(engine.run('let out = ""; try { throw new TypeError("boom"); } catch (err) { out = err.name; } finally { out += "!"; } out;'), 'TypeError!');
  const stack = engine.run('function inner() { throw new Error("deep"); } try { inner(); } catch (err) { err.stack; }');
  assert.match(stack, /Error: deep/);
  assert.match(stack, /at inner/);
});
test('template literals and tagged templates', () => {
  const engine = createEngine();
  assert.equal(engine.run('const who = "paw"; `hi ${who} ${1 + 2}`;'), 'hi paw 3');
  assert.equal(engine.run('function tag(strings, value) { return strings.raw[0] + "|" + value; } tag`a\\nb${42}`;'), 'a\\nb|42');
});
test('destructuring with defaults, rest and nested patterns', () => {
  const engine = createEngine();
  assert.equal(engine.run('const { a = 1, nested: { b }, ...rest } = { nested: { b: 2 }, c: 3 }; a + b + rest.c;'), 6);
  assert.equal(engine.run('let [x, , y = 4, ...tail] = [10, 20]; x + y + tail.length;'), 14);
  assert.equal(engine.run('let p = 1; let q = 2; [p, q] = [q, p]; p * 10 + q;'), 21);
});
test('spread in arrays, objects and calls; optional chaining', () => {
  const engine = createEngine();
  assert.equal(engine.run('const a = [1, 2]; const b = [...a, 3]; const o = { ...{ x: 1 }, y: 2 }; Math.max(...b) + o.x + o.y;'), 6);
  assert.equal(engine.run('const o = null; const p = { q: { r: 7 } }; (o?.x ?? p?.q?.r) + (p.missing?.deep ?? 1);'), 8);
  assert.equal(engine.run('const obj = { m() { return 5; } }; obj.m?.() + (obj.nope?.() ?? 2);'), 7);
});
test('Array builtins', () => {
  const engine = createEngine();
  assert.equal(engine.run('[3, 1, 2].sort().map((x) => x * 2).filter((x) => x > 2).join("-");'), '4-6');
  assert.equal(engine.run('[1, 2, 3, 4].reduce((a, b) => a + b, 0);'), 10);
  assert.equal(engine.run('Array.from("abc").join("") + Array.isArray([]) + [1, [2, [3]]].flat(2).length;'), 'abctrue3');
  assert.equal(engine.run('const a = [1, 2, 3]; a.splice(1, 1, 9, 8); a.join(",");'), '1,9,8,3');
});
test('String, Number, Math and Object builtins', () => {
  const engine = createEngine();
  assert.equal(engine.run('"  Hello Paw  ".trim().toLowerCase().replace("paw", "world");'), 'hello world');
  assert.equal(engine.run('"a,b,c".split(",").length + "5".padStart(3, "0").length;'), 6);
  assert.equal(engine.run('Math.floor(3.7) + Math.max(1, 9) + Number.parseInt("42px", 10);'), 54);
  assert.equal(engine.run('Object.entries({ a: 1, b: 2 }).map(([k, v]) => k + v).join(",");'), 'a1,b2');
  assert.equal(engine.run('Object.assign({}, { x: 1 }, { y: 2 }).y;'), 2);
});
test('JSON round trip with own parser and stringifier', () => {
  const engine = createEngine();
  assert.equal(engine.run('JSON.stringify({ a: [1, 2], b: "x" });'), '{"a":[1,2],"b":"x"}');
  assert.equal(engine.run('JSON.parse("{\\"n\\":[1,2,3]}").n[2];'), 3);
  assert.equal(engine.run('JSON.stringify({ a: 1, b: undefined, c: () => 1 });'), '{"a":1}');
  assert.throws(() => engine.run('JSON.parse("{bad}");'), /SyntaxError|JSON/);
});
test('Map, Set, WeakMap and Symbol iterator protocol', () => {
  const engine = createEngine();
  assert.equal(engine.run('const m = new Map([["a", 1]]); m.set("b", 2); m.get("a") + m.get("b") + m.size;'), 5);
  assert.equal(engine.run('const s = new Set([1, 2, 2, 3]); s.add(3); s.size + (s.has(2) ? 10 : 0);'), 13);
  assert.equal(engine.run('const wm = new WeakMap(); const key = {}; wm.set(key, 7); wm.get(key);'), 7);
  const iterable = 'const it = { [Symbol.iterator]() { let i = 0; return { next() { return i < 3 ? { value: i++, done: false } : { done: true }; } }; } }; [...it].join(",");';
  assert.equal(engine.run(iterable), '0,1,2');
});
test('Promise-lite microtasks: then, catch, all, finally', () => {
  const engine = createEngine();
  engine.run(`
    let out = "";
    Promise.resolve(41).then((x) => { out += (x + 1); });
    Promise.all([1, Promise.resolve(2), 3]).then((v) => { out += "|" + v.join("+"); });
    Promise.reject(new Error("no")).catch((err) => { out += "|" + err.message; });
    Promise.resolve(1).finally(() => { out += "|fin"; });
    globalThis.__out = () => out;
  `);
  assert.equal(engine.run('__out();'), '42|no|fin|1+2+3');
});
test('microtask ordering and virtual timers', () => {
  const engine = createEngine();
  engine.run(`
    let log = [];
    setTimeout(() => log.push("timer"), 10);
    queueMicrotask(() => log.push("micro"));
    log.push("sync");
    globalThis.__log = () => log.join(",");
  `);
  assert.equal(engine.run('__log();'), 'sync,micro');
  engine.pump();
  assert.equal(engine.run('__log();'), 'sync,micro,timer');
});
test('getters, setters and Object.defineProperty', () => {
  const engine = createEngine();
  assert.equal(engine.run('const o = { _v: 1, get v() { return this._v; }, set v(x) { this._v = x * 2; } }; o.v = 10; o.v;'), 20);
  assert.equal(engine.run('const o = {}; Object.defineProperty(o, "x", { value: 5, enumerable: false }); o.x + Object.keys(o).length;'), 5);
});
test('module system: import, export, default, live bindings, cycles', () => {
  const engine = createEngine();
  engine.addModule('counter', 'export let count = 0; export function inc() { count += 1; return count; } export default "counter-module";');
  engine.addModule('main', 'import label, { count, inc } from "counter"; inc(); inc(); export const result = label + ":" + count;');
  const namespace = engine.importModule('main');
  assert.equal(engine.toHost(namespace).result, 'counter-module:2');
  const cyclic = createEngine();
  cyclic.addModule('a', 'import { bValue } from "b"; export const aValue = "a"; export function readB() { return bValue; }');
  cyclic.addModule('b', 'import { aValue } from "a"; export const bValue = "b"; export function readA() { return aValue; }');
  cyclic.addModule('entry', 'import { readB } from "a"; import { readA } from "b"; export const both = readB() + readA();');
  assert.equal(cyclic.toHost(cyclic.importModule('entry')).both, 'ba');
});
test('dynamic import resolves namespace', () => {
  const engine = createEngine();
  engine.addModule('lazy', 'export const value = 123;');
  engine.run('let seen = 0; import("lazy").then((ns) => { seen = ns.value; }); globalThis.__seen = () => seen;');
  assert.equal(engine.run('__seen();'), 123);
});
test('bytecode compiler disassembly and chunk stats', () => {
  const chunk = compile(parse('let x = 1 + 2; x * 3;'));
  const text = disassemble(chunk);
  assert.match(text, /CONST/);
  assert.match(text, /RETURN_COMPLETION/);
  const stats = chunkStats(chunk);
  assert.ok(stats.instructions > 3);
  assert.ok(stats.byOp.CONST >= 1);
});
test('VM engine runs subset programs', () => {
  const engine = createEngine({ mode: 'vm' });
  assert.equal(engine.run('let s = 0; for (let i = 0; i < 10; i++) s += i; s;'), 45);
  assert.equal(engine.run('function fact(n) { return n <= 1 ? 1 : n * fact(n - 1); } fact(6);'), 720);
  assert.ok(engine.stats().instructionsExecuted > 0);
});
test('differential: interpreter vs VM agree on subset programs', () => {
  const programs = [
    'let s = 0; for (let i = 0; i < 10; i++) { if (i % 2) continue; s += i; } s;',
    'function fib(n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); } fib(15);',
    'const a = [5, 3, 8]; a.push(1); a.sort((x, y) => x - y); a.join(",");',
    'let out = []; try { throw new Error("x"); } catch (e) { out.push(e.message); } out.join("");',
    'const { a, ...r } = { a: 1, b: 2 }; const f = (x = 10, ...rest) => x + rest.length; f(undefined, 1, 2) + r.b;',
    'const fns = []; for (let i = 0; i < 3; i++) fns.push(() => i); fns.map((f) => f()).join(",");',
    'let out = ""; for (let i = 0; i < 4; i++) { switch (i) { case 0: out += "a"; break; case 1: case 2: out += "b"; break; default: out += "z"; } } out;',
    'let s = ""; for (const ch of "paw") s += ch + "."; const m = new Map([["a", 1]]); for (const [k, v] of m) s += k + v; s;',
    'const name = "paw"; `a${name}b${1 + 2}c`;',
    'const o = { x: 5, get double() { return this.x * 2; }, inc() { return ++this.x; } }; o.inc() + ":" + o.double;',
    'console.log("hello", 42); 7;',
    'let x = 0; x ||= 5; x &&= 6; let y = null; y ??= 7; x + y;',
  ];
  for (const program of programs) {
    const result = differential(program);
    assert.equal(result.equal, true, `differential mismatch for: ${program}\ninterp=${JSON.stringify(result.interpreter)}\nvm=${JSON.stringify(result.vm)}`);
  }
});
test('GC mark-sweep collects unreachable heap objects', () => {
  const engine = createEngine();
  engine.run('globalThis.keep = { x: 1 }; for (let i = 0; i < 100; i++) { const junk = { i, arr: [i, i + 1] }; }');
  const before = engine.stats().heap.heapSize;
  const result = engine.gc();
  assert.ok(result.freed > 50, `expected many freed, got ${result.freed}`);
  assert.ok(engine.stats().heap.heapSize < before);
  assert.equal(engine.run('keep.x;'), 1);
});
test('debugger breakpoints and stepping', () => {
  const pauses = [];
  const dbg = createDebugger({
    breakpoints: [2],
    onPause: (snapshot) => {
      pauses.push(snapshot);
      return pauses.length === 1 ? 'stepOver' : 'continue';
    },
  });
  const engine = createEngine({ debugger: dbg });
  const result = engine.run('let a = 1;\nlet b = a + 2;\nb * 10;');
  assert.equal(result, 30);
  assert.equal(dbg.stats().hits, 1);
  assert.ok(pauses.length >= 2);
  assert.equal(pauses[0].line, 2);
  assert.equal(pauses[0].locals.a, '1');
});
test('console output capture and host interop', () => {
  const engine = createEngine();
  engine.run('console.log("paw", 42, { x: 1 });');
  assert.deepEqual(engine.output, ['paw 42 { x: 1 }']);
  engine.defineGlobal('hostData', { values: [1, 2, 3] });
  assert.equal(engine.run('hostData.values.reduce((a, b) => a + b, 0);'), 6);
  const wrapped = wrapHostFunction(engine, (a, b) => a * b, 'multiply');
  engine.defineGlobal('multiply', wrapped);
  assert.equal(engine.run('multiply(6, 7);'), 42);
  const guestFn = engine.run('(x) => x + 100;');
  assert.equal(callGuest(engine, guestFn, undefined, [5]), 105);
  assert.deepEqual(engine.toHost(engine.run('({ a: [1, 2], b: "x" });')), { a: [1, 2], b: 'x' });
});
test('RegExp, Date and Reflect builtins', () => {
  const engine = createEngine();
  assert.equal(engine.run('const re = new RegExp("a(b+)c"); const m = re.exec("abbc"); m[1] + ":" + re.test("abc");'), 'bb:true');
  assert.equal(engine.run('"hello 123".replace(new RegExp("[0-9]+"), "X");'), 'hello X');
  assert.equal(engine.run('new Date(0).getTime() + new Date(Date.UTC(2020, 0, 1)).getUTCFullYear();'), 2020);
  assert.equal(engine.run('const o = { x: 1 }; Reflect.set(o, "y", 2); Reflect.get(o, "x") + Reflect.get(o, "y") + Reflect.ownKeys(o).length;'), 5);
});
test('eval and Function constructor in interpreter mode', () => {
  const engine = createEngine();
  assert.equal(engine.run('eval("1 + 2") + new Function("a", "b", "return a + b")(3, 4);'), 10);
});
test('unsupported VM features fail loudly, interpreter handles them', () => {
  const vm = createEngine({ mode: 'vm' });
  assert.throws(() => vm.run('class A {} new A();'), /unsupported feature: classes/);
  assert.throws(() => vm.run('const o = null; o?.x;'), /unsupported feature: optional chaining/);
  const engine = createEngine();
  assert.equal(engine.run('class A { value() { return 9; } } new A().value();'), 9);
});
