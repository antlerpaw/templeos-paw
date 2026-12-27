import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { PawProlog, createPawProlog, tokenize, parseTermString, formatTerm } from "../src/compiler14/index.mjs";
function fresh(source) {
  const prolog = new PawProlog();
  if (source) prolog.consult(source);
  return prolog;
}
function strings(prolog, query) {
  return prolog.solutionStrings(query);
}
test("real LOC in src/compiler14 is at least 3000", () => {
  const dir = new URL("../src/compiler14/", import.meta.url);
  let total = 0;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".mjs")) continue;
    const text = readFileSync(new URL(name, dir), "utf8");
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith("//") && !trimmed.startsWith("/*") && !trimmed.startsWith("*")) total++;
    }
  }
  assert.ok(total >= 3000, `expected >=3000 real LOC, got ${total}`);
});
test("lexer handles comments, quoted atoms, char codes and based numbers", () => {
  const tokens = tokenize("% comment\nfoo('a b', 0'a, 0x10, /* block */ \"hi\")");
  assert.equal(tokens[0].value, "foo");
  assert.ok(tokens.some((t) => t.type === "atom" && t.value === "a b"));
  assert.ok(tokens.some((t) => t.type === "number" && t.value === 97));
  assert.ok(tokens.some((t) => t.type === "number" && t.value === 16));
  assert.ok(tokens.some((t) => t.type === "string" && t.value === "hi"));
});
test("parser respects operator precedence and lists with tails", () => {
  const { term } = parseTermString("1 + 2 * 3");
  assert.equal(formatTerm(term), "1 + 2 * 3");
  const list = parseTermString("[a, b | Rest]");
  assert.equal(formatTerm(list.term), "[a, b | Rest]");
  const parens = parseTermString("(1 + 2) * 3");
  assert.equal(formatTerm(parens.term), "(1 + 2) * 3");
});
test("facts, rules and SLD backtracking enumerate ancestors", () => {
  const p = fresh(`
    parent(tom, bob). parent(bob, ann). parent(ann, sue).
    ancestor(X, Y) :- parent(X, Y).
    ancestor(X, Z) :- parent(X, Y), ancestor(Y, Z).
  `);
  assert.deepEqual(strings(p, "ancestor(tom, X)"), ["X = bob", "X = ann", "X = sue"]);
  assert.equal(p.prove("ancestor(tom, sue)"), true);
  assert.equal(p.prove("ancestor(sue, tom)"), false);
});
test("unification binds shared variables and occurs check is available", () => {
  const p = fresh();
  assert.deepEqual(strings(p, "X = f(Y, Y), Y = a"), ["X = f(a, a), Y = a"]);
  assert.deepEqual(strings(p, "X = f(X)"), ["X = f(X)"]);
  assert.equal(p.prove("\\+ unify_with_occurs_check(Y, f(Y))"), true);
  assert.equal(p.prove("f(a, b) \\= f(a, c)"), true);
  assert.equal(p.prove("X == Y"), false);
  assert.equal(p.prove("X = Y, X == Y"), true);
});
test("cut prunes clause and goal alternatives", () => {
  const p = fresh(`
    p(1). p(2). p(3).
    first(X) :- p(X), !.
    committed(X) :- p(X), !, X > 1.
  `);
  assert.deepEqual(strings(p, "first(X)"), ["X = 1"]);
  assert.deepEqual(strings(p, "committed(X)"), []);
  assert.deepEqual(strings(p, "between(1, 10, X), X > 2, !"), ["X = 3"]);
  assert.deepEqual(strings(p, "(X = 1, ! ; X = 2)"), ["X = 1"]);
});
test("disjunction, if-then-else and soft cut", () => {
  const p = fresh(`
    sign(N, S) :- (N > 0 -> S = positive ; N < 0 -> S = negative ; S = zero).
  `);
  assert.deepEqual(strings(p, "sign(5, S)"), ["S = positive"]);
  assert.deepEqual(strings(p, "sign(-5, S)"), ["S = negative"]);
  assert.deepEqual(strings(p, "sign(0, S)"), ["S = zero"]);
  assert.deepEqual(strings(p, "(X = 1 ; X = 2), Y is X * 10"), ["X = 1, Y = 10", "X = 2, Y = 20"]);
  assert.deepEqual(strings(p, "(member(X, [1, 2]) *-> Y = X ; Y = none)"), ["X = 1, Y = 1", "X = 2, Y = 2"]);
});
test("negation, once, ignore, forall and repeat with cut", () => {
  const p = fresh("bird(penguin). flies(eagle).");
  assert.equal(p.prove("\\+ flies(penguin)"), true);
  assert.equal(p.prove("\\+ flies(eagle)"), false);
  assert.deepEqual(strings(p, "once(member(X, [1, 2, 3]))"), ["X = 1"]);
  assert.equal(p.prove("ignore(fail)"), true);
  assert.equal(p.prove("forall(member(X, [1, 2, 3]), X > 0)"), true);
  assert.equal(p.prove("forall(member(X, [1, -2]), X > 0)"), false);
});
test("arithmetic is/2, comparisons and functions", () => {
  const p = fresh();
  assert.deepEqual(strings(p, "X is 2 + 3 * 4"), ["X = 14"]);
  assert.deepEqual(strings(p, "X is 17 mod 5, Y is 17 // 5, Z is gcd(12, 18)"), ["X = 2, Y = 3, Z = 6"]);
  assert.deepEqual(strings(p, "X is sqrt(16) + abs(-2) + max(3, 7)"), ["X = 13"]);
  assert.equal(p.prove("3 =:= 1 + 2"), true);
  assert.equal(p.prove("3 =\\= 4"), true);
  assert.equal(p.prove("2 < 3, 3 =< 3, 4 > 1, 4 >= 4"), true);
  assert.equal(p.prove("catch(_ is Y + 1, error(instantiation_error(_), _), true)"), true);
});
test("lists: member, append, select, permutation, reverse, flatten", () => {
  const p = fresh();
  assert.deepEqual(strings(p, "member(X, [a, b])"), ["X = a", "X = b"]);
  assert.deepEqual(strings(p, "append(A, B, [1, 2])"), ["A = [], B = [1, 2]", "A = [1], B = [2]", "A = [1, 2], B = []"]);
  assert.deepEqual(strings(p, "select(b, [a, b, c], Rest)"), ["Rest = [a, c]"]);
  assert.equal(p.queryAll("permutation([1, 2, 3], P)").length, 6);
  assert.deepEqual(strings(p, "reverse([1, 2, 3], R)"), ["R = [3, 2, 1]"]);
  assert.deepEqual(strings(p, "flatten([1, [2, [3]], []], F)"), ["F = [1, 2, 3]"]);
  assert.deepEqual(strings(p, "length(L, 3), L = [a, b, c]"), ["L = [a, b, c]"]);
  assert.deepEqual(strings(p, "nth0(1, [a, b, c], X), last([a, b, c], Y)"), ["X = b, Y = c"]);
});
test("stdlib higher-order and aggregate predicates", () => {
  const p = fresh();
  assert.deepEqual(strings(p, "maplist(succ, [1, 2], Ys)"), ["Ys = [2, 3]"]);
  assert.deepEqual(strings(p, "foldl(plus, [1, 2, 3], 0, S)"), ["S = 6"]);
  assert.deepEqual(strings(p, "include(odd_number, [1, 2, 3, 4], Odds)"), ["Odds = [1, 3]"]);
  assert.deepEqual(strings(p, "partition(odd_number, [1, 2, 3], Yes, No)"), ["Yes = [1, 3], No = [2]"]);
  assert.deepEqual(strings(p, "sum_list([1, 2, 3], S), max_list([1, 9, 3], M), min_list([1, 9, 3], N)"), ["S = 6, M = 9, N = 1"]);
  assert.deepEqual(strings(p, "factorial(5, F), fibonacci(10, Fib)"), ["F = 120, Fib = 55"]);
  assert.equal(p.prove("is_prime(17)"), true);
  assert.equal(p.prove("is_prime(18)"), false);
  assert.deepEqual(strings(p, "divisors(6, D)"), ["D = [1, 2, 3, 6]"]);
  assert.deepEqual(strings(p, "chunk(2, [1, 2, 3, 4, 5], C)"), ["C = [[1, 2], [3, 4], [5]]"]);
  assert.deepEqual(strings(p, "zip([a, b], [1, 2], Z)"), ["Z = [pair(a, 1), pair(b, 2)]"]);
});
test("sort, msort, keysort and standard order", () => {
  const p = fresh();
  assert.deepEqual(strings(p, "sort([3, 1, 2, 1], S)"), ["S = [1, 2, 3]"]);
  assert.deepEqual(strings(p, "msort([3, 1, 2, 1], S)"), ["S = [1, 1, 2, 3]"]);
  assert.deepEqual(strings(p, "keysort([b-2, a-1, b-3], S)"), ["S = [a-1, b-2, b-3]"]);
  assert.equal(p.prove("a @< b, 1 @< a, compare(<, 1, 2)"), true);
});
test("findall, bagof and setof collect solutions", () => {
  const p = fresh("likes(tom, pizza). likes(tom, pasta). likes(ann, pizza).");
  assert.deepEqual(strings(p, "findall(F, likes(tom, F), Foods)"), ["Foods = [pizza, pasta]"]);
  assert.deepEqual(strings(p, "findall(F, likes(nobody, F), Foods)"), ["Foods = []"]);
  const bag = p.queryAll("bagof(F, likes(Who, F), Foods)");
  assert.equal(bag.length, 2);
  assert.deepEqual(strings(p, "setof(W, F^likes(W, F), Whos)"), ["Whos = [ann, tom]"]);
});
test("dynamic predicates: assert, retract, retractall, clause, abolish", () => {
  const p = fresh(":- dynamic counter/1. counter(0).");
  assert.equal(p.prove("retract(counter(0)), assertz(counter(1))"), true);
  assert.deepEqual(strings(p, "counter(N)"), ["N = 1"]);
  p.assertz("note(first)");
  p.asserta("note(zero)");
  assert.deepEqual(strings(p, "note(X)"), ["X = zero", "X = first"]);
  assert.equal(p.prove("clause(counter(1), true)"), true);
  assert.equal(p.prove("predicate_property(counter/1, dynamic)"), true);
  p.retractAll("note(_)");
  assert.deepEqual(strings(p, "note(X)"), []);
  p.abolish("counter/1");
  assert.equal(p.prove("catch(counter(_), error(existence_error(procedure, _), _), true)"), true);
});
test("asserting rules with shared variables keeps head/body linked", () => {
  const p = fresh("base(a). base(b).");
  assert.equal(p.prove("assertz((derived(X) :- base(X), X \\= a))"), true);
  assert.deepEqual(strings(p, "derived(X)"), ["X = b"]);
});
test("DCG terminals, nonterminals, braces, disjunction and phrase/3", () => {
  const p = fresh(`
    s --> np, vp.
    np --> [the], [cat].
    np --> [a], [dog].
    vp --> [sleeps].
    vp --> [runs], {true}.
    greeting --> [hello], ([world] ; [paw]).
  `);
  assert.equal(p.prove("phrase(s, [the, cat, sleeps])"), true);
  assert.equal(p.prove("phrase(s, [a, dog, runs])"), true);
  assert.deepEqual(strings(p, "phrase(greeting, Words)"), ["Words = [hello, world]", "Words = [hello, paw]"]);
  assert.deepEqual(strings(p, "phrase(np, [the, cat, sleeps], Rest)"), ["Rest = [sleeps]"]);
});
test("modules: qualified calls, exports and use_module", () => {
  const p = fresh(":- module(animals, [dog/1]). dog(rex). dog(fido). cat(tom).");
  assert.deepEqual(strings(p, "animals:dog(X)"), ["X = rex", "X = fido"]);
  assert.equal(p.prove("catch(dog(_), error(existence_error(procedure, _), _), true)"), true);
  p.consult(":- use_module(animals).");
  assert.deepEqual(strings(p, "dog(X)"), ["X = rex", "X = fido"]);
  p.consult(":- use_module(library(lists)).");
  assert.deepEqual(strings(p, "member(X, [x])"), ["X = x"]);
  assert.ok(p.modules().includes("animals"));
});
test("catch/throw and existence errors are catchable terms", () => {
  const p = fresh();
  assert.deepEqual(strings(p, "catch(throw(ball), E, true)"), ["E = ball"]);
  assert.equal(p.prove("catch(no_such_predicate_xyz(1), error(existence_error(procedure, _), _), true)"), true);
  assert.equal(p.prove("catch((throw(a), fail), a, true)"), true);
});
test("term manipulation builtins", () => {
  const p = fresh();
  assert.deepEqual(strings(p, "functor(point(3, 4), F, A)"), ["F = point, A = 2"]);
  assert.deepEqual(strings(p, "functor(T, point, 2), arg(1, T, 3), arg(2, T, 4)"), ["T = point(3, 4)"]);
  assert.deepEqual(strings(p, "point(3, 4) =.. L"), ["L = [point, 3, 4]"]);
  assert.deepEqual(strings(p, "T =.. [point, 3, 4]"), ["T = point(3, 4)"]);
  assert.deepEqual(strings(p, "copy_term(f(X, X), C), C = f(a, a)"), ["C = f(a, a)"]);
  assert.equal(p.queryOnce("term_variables(f(X, g(Y, X)), Vs)").bindings.get("Vs").args.length, 2);
  assert.equal(p.prove("atom(point), compound(point(1)), ground(f(a)), \\+ ground(f(_))"), true);
});
test("atom and number conversion builtins in multiple modes", () => {
  const p = fresh();
  assert.deepEqual(strings(p, "atom_concat(hel, lo, W)"), ["W = hello"]);
  assert.equal(p.queryAll("atom_concat(A, B, hi)").length, 3);
  assert.deepEqual(strings(p, "atom_chars(hi, Cs)"), ["Cs = [h, i]"]);
  assert.deepEqual(strings(p, "atom_codes(A, [104, 105])"), ["A = hi"]);
  assert.deepEqual(strings(p, "number_chars(42, Cs), atom_number(A, 7)"), ["Cs = ['4', '2'], A = '7'"]);
  assert.deepEqual(strings(p, "upcase_atom(paw, U), downcase_atom('PAW', D), atom_length(paw, N)"), ["U = 'PAW', D = paw, N = 3"]);
  assert.equal(p.prove("sub_atom(hello, 1, 3, 1, ell)"), true);
  assert.deepEqual(strings(p, "atomic_list_concat([a, -, b], S)"), ["S = 'a-b'"]);
});
test("between, succ, plus and numlist", () => {
  const p = fresh();
  assert.deepEqual(strings(p, "between(1, 3, X), X \\= 2"), ["X = 1", "X = 3"]);
  assert.equal(p.prove("between(1, 3, 2), succ(4, 5), succ(N, 5), N =:= 4"), true);
  assert.deepEqual(strings(p, "plus(2, 3, S), numlist(1, 4, L)"), ["S = 5, L = [1, 2, 3, 4]"]);
});
test("output builtins write into a capturable buffer", () => {
  const p = fresh();
  assert.equal(p.prove("writeln(hello), format('~w=~d~n', [x, 42])"), true);
  assert.equal(p.output(), "hello\nx=42\n");
});
test("custom operators defined by directive apply to later clauses", () => {
  const p = fresh(":- op(500, xfx, likes). tom likes pizza. ann likes pasta.");
  assert.deepEqual(strings(p, "Who likes pizza"), ["Who = tom"]);
  assert.equal(p.prove("current_op(500, xfx, likes)"), true);
});
test("initialization directive and consult queries run", () => {
  const p = fresh(":- dynamic started/0. boot :- assertz(started). :- initialization(boot).");
  assert.equal(p.prove("started"), true);
});
test("unknown=fail flag and inference limit", () => {
  const p = createPawProlog({ unknown: "fail" });
  assert.equal(p.prove("missing_predicate_xyz(1)"), false);
  const limited = createPawProlog({ inferenceLimit: 50 });
  limited.consult("loop :- loop.");
  assert.throws(() => limited.prove("loop"), /Inference limit/);
});
test("trace records call and exit ports", () => {
  const p = fresh("parent(tom, bob).");
  const { solutions, events } = p.trace("parent(tom, X)");
  assert.equal(solutions.length, 1);
  assert.ok(events.some((event) => event.port === "call"));
  assert.ok(events.some((event) => event.port === "exit"));
});
test("listing and current_predicate expose the database", () => {
  const p = fresh("parent(tom, bob).");
  assert.match(p.listing(), /parent\(tom, bob\)\./);
  assert.equal(p.prove("current_predicate(parent/2)"), true);
  assert.equal(p.prove("current_predicate(member/2)"), true);
  assert.ok(p.builtins().includes("findall/3"));
  assert.ok(p.stats().clauses > 50);
});
test("formatter quotes atoms and renders solutions and tables", () => {
  const p = fresh("parent(tom, bob). parent(tom, ann).");
  assert.match(p.solutionsTable("parent(tom, Who)"), /Who/);
  assert.match(p.solutionsTable("parent(tom, Who)"), /bob/);
  assert.deepEqual(p.solutionsAsJS("parent(tom, Who)"), [{ Who: "bob" }, { Who: "ann" }]);
});
test("REPL answers queries, steps solutions and asserts clauses", () => {
  const p = fresh();
  const repl = p.repl();
  assert.match(repl.banner(), /PawProlog/);
  assert.equal(repl.feed("parent(tom, bob)."), "true");
  assert.equal(repl.feed("parent(tom, ann)."), "true");
  assert.equal(repl.feed("?- parent(tom, Who)."), "Who = bob");
  assert.equal(repl.feed(";"), "Who = ann");
  assert.equal(repl.feed(";"), "false");
  assert.match(repl.feed("help."), /REPL commands/);
  assert.equal(repl.feed("halt."), "bye");
  assert.equal(repl.halted, true);
});
test("REPL accumulates multiline input", () => {
  const p = fresh();
  const repl = p.repl();
  assert.equal(repl.feed("grandparent(X, Z) :-"), "");
  assert.equal(repl.feed("parent(X, Y),"), "");
  assert.equal(repl.feed("parent(Y, Z)."), "true");
});
test("WAM-lite executes recursion, lists, cut and control structures", () => {
  const p = fresh(`
    parent(tom, bob). parent(bob, ann). parent(ann, sue).
    ancestor(X, Y) :- parent(X, Y).
    ancestor(X, Z) :- parent(X, Y), ancestor(Y, Z).
    pick(X) :- member(X, [1, 2, 3]), !.
    sign(N, S) :- (N > 0 -> S = positive ; S = nonpositive).
  `);
  assert.deepEqual(p.runWAMAll("ancestor(tom, X)").map((s) => s.format()), ["X = bob", "X = ann", "X = sue"]);
  assert.deepEqual(p.runWAMAll("append(A, B, [1, 2])").map((s) => s.format()), ["A = [], B = [1, 2]", "A = [1], B = [2]", "A = [1, 2], B = []"]);
  assert.deepEqual(p.runWAMAll("pick(X)").map((s) => s.format()), ["X = 1"]);
  assert.deepEqual(p.runWAMAll("sign(-1, S)").map((s) => s.format()), ["S = nonpositive"]);
  assert.deepEqual(p.runWAMAll("(X = 1 ; X = 2), Y is X * 10").map((s) => s.format()), ["X = 1, Y = 10", "X = 2, Y = 20"]);
  assert.deepEqual(p.runWAMAll("between(1, 3, X)").map((s) => s.format()), ["X = 1", "X = 2", "X = 3"]);
  assert.deepEqual(p.runWAMAll("factorial(6, F)").map((s) => s.format()), ["F = 720"]);
});
test("WAM program validates, disassembles and optimizes", () => {
  const p = fresh("parent(tom, bob). parent(bob, ann).");
  const program = p.compileWAM();
  assert.deepEqual(program.validate(), []);
  assert.match(program.disassemble(), /try_me_else/);
  assert.match(program.disassemble(), /get_head parent\/2/);
  assert.ok(program.stats().instructions > 100);
  const { program: optimized, removed } = program.optimize();
  assert.ok(removed >= 0);
  assert.deepEqual(optimized.validate(), []);
  assert.deepEqual(optimized.runAll("parent(tom, X)").map((s) => s.format()), ["X = bob"]);
});
test("syntax errors carry line and column", () => {
  const p = fresh();
  assert.throws(() => p.consult("parent(tom,)."), (error) => error.name === "PawSyntaxError" && error.line === 1);
});
test("set operations from stdlib", () => {
  const p = fresh();
  assert.deepEqual(strings(p, "intersection([1, 2, 3], [2, 3, 4], I)"), ["I = [2, 3]"]);
  assert.deepEqual(strings(p, "union([1, 2], [2, 3], U)"), ["U = [1, 2, 3]"]);
  assert.deepEqual(strings(p, "difference([1, 2, 3], [2], D)"), ["D = [1, 3]"]);
  assert.equal(p.prove("subset([1, 3], [1, 2, 3]), disjoint([1], [2])"), true);
  assert.deepEqual(strings(p, "list_to_set([1, 2, 1, 3], S)"), ["S = [2, 1, 3]"]);
});
