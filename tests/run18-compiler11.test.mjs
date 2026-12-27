import test from "node:test";
import assert from "node:assert/strict";
import {
  Atom,
  PawErlang,
  PawMap,
  Pid,
  Tuple,
  atom,
  compareTerms,
  createRepl,
  formatSource,
  formatTerm,
  parseModule,
  tokenize,
  tuple,
} from "../src/compiler11/index.mjs";
function isAtom(value, name) {
  return value instanceof Atom && value.name === name;
}
test("lexer tokenizes atoms vars strings numbers and operators", () => {
  const tokens = tokenize("foo 'quoted atom' Bar \"hi\\n\" 16#ff 1.5e2 -> =:=");
  assert.equal(tokens[0].type, "atom");
  assert.equal(tokens[1].value, "quoted atom");
  assert.equal(tokens[2].type, "variable");
  assert.equal(tokens[3].value, "hi\n");
  assert.equal(tokens[4].value, 255);
  assert.equal(tokens[5].value, 150);
  assert.equal(tokens[6].value, "->");
  assert.equal(tokens[7].value, "=:=");
});
test("parser reads module exports records and clauses", () => {
  const ast = parseModule(`
    -module(sample).
    -export([go/1]).
    -record(point, {x = 0, y = 0}).
    go(0) -> zero;
    go(N) when N > 0 -> positive.
  `);
  assert.equal(ast.name, "sample");
  assert.deepEqual(ast.exports, [{ name: "go", arity: 1 }]);
  assert.equal(ast.records.point.fields.length, 2);
  assert.equal(ast.functions["go/1"].clauses.length, 2);
});
test("arithmetic guards recursion and pattern matching", () => {
  const vm = new PawErlang();
  vm.loadModule(`
    -module(mathx).
    -export([fact/1, fib/1, classify/1, sum/1]).
    fact(0) -> 1;
    fact(N) when N > 0 -> N * fact(N - 1).
    fib(0) -> 0;
    fib(1) -> 1;
    fib(N) -> fib(N - 1) + fib(N - 2).
    classify({ok, N}) when is_integer(N), N > 10 -> big;
    classify({ok, _}) -> small;
    classify({error, Reason}) -> Reason.
    sum([]) -> 0;
    sum([H | T]) -> H + sum(T).
  `);
  assert.equal(vm.call("mathx", "fact", [10]), 3628800);
  assert.equal(vm.call("mathx", "fib", [15]), 610);
  assert.ok(isAtom(vm.call("mathx", "classify", [tuple(atom("ok"), 42)]), "big"));
  assert.ok(isAtom(vm.call("mathx", "classify", [tuple(atom("ok"), 2)]), "small"));
  assert.ok(isAtom(vm.call("mathx", "classify", [tuple(atom("error"), atom("nope"))]), "nope"));
  assert.equal(vm.call("mathx", "sum", [[1, 2, 3, 4]]), 10);
  assert.equal(vm.eval("7 div 2."), 3);
  assert.equal(vm.eval("7 rem 2."), 1);
  assert.equal(vm.eval("7 / 2."), 3.5);
  assert.ok(isAtom(vm.eval("1 =:= 2."), "false"));
  assert.ok(isAtom(vm.eval("1 == 1.0."), "true"));
});
test("atoms tuples lists maps binaries and records", () => {
  const vm = new PawErlang();
  const result = vm.eval("{ok, [1, 2 | [3]], #{name => paw, count => 2}, <<1, 2, 255>>}.");
  assert.ok(result instanceof Tuple);
  assert.ok(isAtom(result.items[0], "ok"));
  assert.deepEqual(result.items[1], [1, 2, 3]);
  assert.ok(result.items[2] instanceof PawMap);
  assert.ok(isAtom(result.items[2].get(atom("name")), "paw"));
  assert.deepEqual(Array.from(result.items[3]), [1, 2, 255]);
  assert.equal(formatTerm(vm.eval("#{a => 1}.")), "#{a => 1}");
  vm.loadModule(`
    -module(geo).
    -export([make/2, move/2, match_point/1]).
    -record(point, {x = 0, y = 0}).
    make(X, Y) -> #point{x = X, y = Y}.
    move(P, Dx) -> P#point{x = P#point.x + Dx}.
    match_point(#point{x = X, y = Y}) -> {X, Y}.
  `);
  const point = vm.call("geo", "make", [3, 4]);
  assert.equal(formatTerm(point), "{point,3,4}");
  assert.equal(formatTerm(vm.call("geo", "move", [point, 10])), "{point,13,4}");
  assert.equal(formatTerm(vm.call("geo", "match_point", [point])), "{3,4}");
  assert.equal(
    formatTerm(vm.eval("M = #{a => 1}, M2 = M#{a := 2, b => 3}, {maps:get(a, M2), maps:get(b, M2)}.")),
    "{2,3}",
  );
  assert.equal(formatTerm(vm.eval("<<A, B/binary>> = <<9, 8, 7>>, {A, B}.")), "{9,<<8,7>>}");
});
test("case if try funs comprehensions and operators", () => {
  const vm = new PawErlang();
  assert.ok(isAtom(vm.eval("case {ok, 5} of {ok, N} when N > 3 -> big; _ -> small end."), "big"));
  assert.ok(isAtom(vm.eval("if 1 > 2 -> a; true -> b end."), "b"));
  assert.equal(
    formatTerm(vm.eval("try erlang:error(boom) catch error:boom -> caught end.")),
    "caught",
  );
  assert.equal(formatTerm(vm.eval("try throw(ball) catch throw:ball -> got end.")), "got");
  assert.deepEqual(vm.eval("[X * X || X <- lists:seq(1, 6), X rem 2 =:= 0]."), [4, 16, 36]);
  assert.equal(vm.eval("F = fun(X) -> X + 1 end, lists:foldl(fun(X, Acc) -> F(X) + Acc end, 0, [1,2,3])."), 9);
  assert.deepEqual(vm.eval("[1,2] ++ [3]."), [1, 2, 3]);
  assert.deepEqual(vm.eval("[1,2,2,3] -- [2]."), [1, 2, 3]);
  assert.ok(isAtom(vm.eval("true andalso (1 < 2)."), "true"));
  assert.ok(isAtom(vm.eval("false orelse true."), "true"));
  assert.equal(vm.eval("2#1010 band 2#1100."), 8);
  assert.throws(() => vm.eval("X = 1, X = 2."), /badmatch/);
  assert.throws(() => vm.eval("case 1 of 2 -> a end."), /case_clause/);
});
test("spawn send selective receive and registered names", () => {
  const vm = new PawErlang();
  const pid = vm.spawnEval(`
    receive
      {add, A, B, From} -> From ! {sum, A + B};
      stop -> ok
    end.
  `);
  assert.ok(pid instanceof Pid);
  vm.send(pid, tuple(atom("noise"), 1));
  vm.send(pid, tuple(atom("add"), 20, 22, vm.self()));
  const reply = vm.waitRecv(100);
  assert.equal(formatTerm(reply), "{sum,42}");
  assert.equal(vm.isAlive(pid), false);
  const echo = vm.spawnEval("receive Msg -> Msg end.");
  vm.register(atom("echoer"), echo);
  assert.equal(vm.whereis("echoer").id, echo.id);
  vm.send(atom("echoer"), atom("hello"));
  vm.run();
  assert.equal(vm.isAlive(echo), false);
  const result = vm.eval(`
    Pid = spawn(fun() -> receive {ping, From} -> From ! pong end end),
    Pid ! {ping, self()},
    receive pong -> got_pong after 100 -> timeout end.
  `);
  assert.ok(isAtom(result, "got_pong"));
});
test("mailbox ordering selective receive leaves other messages", () => {
  const vm = new PawErlang();
  const pid = vm.spawnEval(`
    receive {want, From} -> From ! first end,
    receive Other -> Other end.
  `);
  vm.send(pid, atom("junk"));
  vm.send(pid, tuple(atom("want"), vm.self()));
  vm.run();
  assert.equal(formatTerm(vm.recv()), "first");
  assert.equal(vm.isAlive(pid), false);
});
test("virtual time sleep receive timeout and timer send_after", () => {
  const vm = new PawErlang();
  const start = vm.now();
  const sleeper = vm.spawnEval("timer:sleep(100), ok.");
  const waiter = vm.spawnEval("receive never -> x after 50 -> timed_out end.");
  vm.advanceTime(49);
  assert.equal(vm.isAlive(waiter), true);
  vm.advanceTime(1);
  assert.equal(vm.isAlive(waiter), false);
  assert.equal(vm.isAlive(sleeper), true);
  vm.run();
  assert.equal(vm.now() - start, 100);
  assert.equal(vm.isAlive(sleeper), false);
  vm.eval("timer:send_after(30, self(), tick).");
  assert.equal(vm.mailbox().length, 0);
  vm.advanceTime(30);
  assert.ok(isAtom(vm.recv(), "tick"));
  const timed = vm.eval("receive nothing -> x after 25 -> timeout end.");
  assert.ok(isAtom(timed, "timeout"));
});
test("links monitors trap_exit and exit propagation", () => {
  const vm = new PawErlang();
  const monitored = vm.eval(`
    {Pid, Ref} = spawn_monitor(fun() -> ok end),
    receive {DOWN, Ref, process, Pid, Reason} -> Reason after 100 -> timeout end.
  `);
  assert.ok(isAtom(monitored, "normal"));
  const linked = vm.spawnEval(`
    process_flag(trap_exit, true),
    Pid = spawn_link(fun() -> exit(boom) end),
    receive {EXIT, Pid, Reason} -> Reason after 100 -> timeout end.
  `);
  vm.run();
  const info = vm.processInfo(linked);
  assert.ok(isAtom(info.result, "boom"));
  const victim = vm.spawnEval("receive never -> ok end.");
  const watcher = vm.spawnEval(`
    Ref = erlang:monitor(process, ${"whereis"}),
    ok.
  `);
  vm.run();
  assert.equal(vm.isAlive(watcher), false);
  vm.scheduler.kill(victim, atom("killed"));
  assert.equal(vm.isAlive(victim), false);
});
test("stdlib lists maps string math io queue sets", () => {
  const vm = new PawErlang();
  assert.deepEqual(vm.eval("lists:map(fun(X) -> X * 2 end, [1,2,3])."), [2, 4, 6]);
  assert.deepEqual(vm.eval("lists:filter(fun(X) -> X > 2 end, [1,2,3,4])."), [3, 4]);
  assert.equal(vm.eval("lists:foldl(fun(X, Acc) -> X + Acc end, 0, lists:seq(1, 10))."), 55);
  assert.deepEqual(vm.eval("lists:sort([3,1,2])."), [1, 2, 3]);
  assert.equal(formatTerm(vm.eval("lists:keyfind(b, 1, [{a,1},{b,2}]).")), "{b,2}");
  assert.equal(vm.eval("maps:get(k, maps:put(k, 9, maps:new()))."), 9);
  assert.deepEqual(vm.eval("maps:keys(#{a => 1, b => 2}).").map((a) => a.name), ["a", "b"]);
  assert.equal(vm.eval('string:uppercase("paw").'), "PAW");
  assert.deepEqual(vm.eval('string:split("a,b,c", ",", all).'), ["a", "b", "c"]);
  assert.equal(vm.eval('string:join(["a","b"], "-").'), "a-b");
  assert.equal(vm.eval("math:sqrt(144)."), 12);
  assert.ok(Math.abs(vm.eval("math:pi().") - Math.PI) < 1e-12);
  vm.eval('io:format("hello ~s ~p~n", ["paw", {ok, 1}]).');
  assert.equal(vm.output, "hello paw {ok,1}\n");
  assert.equal(
    formatTerm(vm.eval("Q = queue:in(b, queue:in(a, queue:new())), {{value, V}, _Q2} = queue:out(Q), V.")),
    "a",
  );
  assert.ok(isAtom(vm.eval("sets:is_element(x, sets:from_list([x, y]))."), "true"));
  assert.equal(
    formatTerm(vm.eval("erlang:binary_to_term(erlang:term_to_binary({ok, [1, #{a => b}]})).")),
    "{ok,[1,#{a => b}]}",
  );
  assert.ok(isAtom(vm.eval("is_integer(3) andalso is_atom(ok) andalso is_map(#{})."), "true"));
});
test("gen_server call cast info stop and code_change", () => {
  const vm = new PawErlang();
  vm.loadModule(`
    -module(counter).
    -export([start_link/0, inc/0, get/0, init/1, handle_call/3, handle_cast/2, handle_info/2, terminate/2, code_change/3]).
    start_link() -> gen_server:start_link({local, counter}, counter, 0, []).
    inc() -> gen_server:cast(counter, inc).
    get() -> gen_server:call(counter, get).
    init(N) -> {ok, N}.
    handle_call(get, _From, N) -> {reply, N, N};
    handle_call({add, X}, _From, N) -> {reply, N + X, N + X}.
    handle_cast(inc, N) -> {noreply, N + 1}.
    handle_info(bump, N) -> {noreply, N + 10};
    handle_info(_Msg, N) -> {noreply, N}.
    terminate(_Reason, _State) -> ok.
    code_change(_Old, N, _Extra) -> {ok, N + 100}.
  `);
  const started = vm.call("counter", "start_link", []);
  assert.ok(started instanceof Tuple && isAtom(started.items[0], "ok"));
  vm.call("counter", "inc", []);
  vm.call("counter", "inc", []);
  assert.equal(vm.call("counter", "get", []), 2);
  assert.equal(vm.eval("gen_server:call(counter, {add, 5})."), 7);
  vm.send(atom("counter"), atom("bump"));
  vm.run();
  assert.equal(vm.call("counter", "get", []), 17);
  assert.ok(isAtom(vm.codeChange(atom("counter")), "ok"));
  assert.equal(vm.call("counter", "get", []), 117);
  assert.ok(isAtom(vm.stopServer(atom("counter")), "ok"));
  vm.run();
  assert.ok(isAtom(vm.whereis("counter"), "undefined"));
});
test("supervisor restarts crashed worker one_for_one", () => {
  const vm = new PawErlang();
  vm.loadModule(`
    -module(worker).
    -export([start_link/0, init/1, handle_call/3, handle_cast/2]).
    start_link() -> gen_server:start_link({local, worker}, worker, 0, []).
    init(N) -> {ok, N}.
    handle_call(get, _From, N) -> {reply, N, N};
    handle_call(crash, _From, _N) -> erlang:error(boom).
    handle_cast(_Msg, N) -> {noreply, N}.
  `);
  vm.loadModule(`
    -module(sup).
    -export([start_link/0, init/1]).
    start_link() -> supervisor:start_link({local, sup}, sup, []).
    init([]) ->
      Child = {worker, {worker, start_link, []}, permanent, 5000, worker, [worker]},
      {ok, {{one_for_one, 5, 10}, [Child]}}.
  `);
  const started = vm.call("sup", "start_link", []);
  assert.ok(started instanceof Tuple && isAtom(started.items[0], "ok"));
  const first = vm.whereis("worker");
  assert.ok(first instanceof Pid);
  assert.equal(vm.supervisorChildren(atom("sup")).length, 1);
  assert.throws(() => vm.eval("gen_server:call(worker, crash)."), /boom/);
  vm.run();
  const second = vm.whereis("worker");
  assert.ok(second instanceof Pid);
  assert.notEqual(second.id, first.id);
  assert.equal(vm.eval("gen_server:call(worker, get)."), 0);
  const count = vm.supervisorCount(atom("sup"));
  assert.equal(formatTerm(count[1]), "{active,1}");
  assert.ok(isAtom(vm.eval("supervisor:terminate_child(sup, worker)."), "ok"));
  vm.run();
  assert.ok(isAtom(vm.whereis("worker"), "undefined"));
  const restarted = vm.eval("supervisor:restart_child(sup, worker).");
  assert.ok(restarted instanceof Tuple && isAtom(restarted.items[0], "ok"));
  assert.ok(vm.whereis("worker") instanceof Pid);
});
test("hot code loading lite keeps old version and purges", () => {
  const vm = new PawErlang();
  vm.loadModule("-module(hot). -export([value/0]). value() -> 1.");
  assert.equal(vm.call("hot", "value", []), 1);
  const info = vm.loadModule("-module(hot). -export([value/0]). value() -> 2.");
  assert.equal(info.version, 2);
  assert.equal(info.previousVersion, 1);
  assert.deepEqual(vm.moduleVersions("hot"), [1, 2]);
  assert.equal(vm.call("hot", "value", []), 2);
  assert.equal(vm.softPurgeModule("hot"), true);
  assert.equal(vm.moduleInfo("hot").oldVersion, null);
  assert.ok(isAtom(vm.eval("code:which(hot)."), "false") === false);
  assert.ok(isAtom(vm.eval("erlang:function_exported(hot, value, 0)."), "true"));
});
test("formatter pretty prints modules and expressions", () => {
  const formatted = formatSource(
    "-module(a). -export([f/1]). f(0)->ok; f(X) when X>0->{ok,X*2}.",
  );
  assert.match(formatted, /-module\(a\)\./);
  assert.match(formatted, /f\(0\) ->\n {4}ok;/);
  assert.match(formatted, /when X > 0/);
  const vm = new PawErlang();
  vm.loadModule(formatted);
  assert.equal(formatTerm(vm.call("a", "f", [21])), "{ok,42}");
  const caseFormatted = formatSource("-module(b). g(X) -> case X of {ok,N} -> N; _ -> 0 end.");
  assert.match(caseFormatted, /case X of/);
  vm.loadModule(caseFormatted);
  assert.equal(vm.call("b", "g", [tuple(atom("ok"), 7)]), 7);
});
test("repl keeps bindings, multiline input, commands and completion", () => {
  const vm = new PawErlang();
  vm.loadModule("-module(demo). -export([double/1]). double(X) -> X * 2.");
  const repl = createRepl(vm);
  assert.equal(repl.evalLine("X = 40."), "40");
  assert.equal(repl.evalLine("demo:double(X) + 2."), "82");
  assert.equal(repl.evalLine("Y = [1,"), null);
  assert.equal(repl.evalLine("2, 3]."), "[1,2,3]");
  assert.match(repl.evalLine("help()."), /PawErlang shell/);
  assert.match(repl.evalLine("bindings()."), /X = 40/);
  assert.match(repl.evalLine("modules()."), /demo/);
  assert.ok(repl.complete("de").includes("demo"));
  assert.match(repl.evalLine("1 = 2."), /exception error: badmatch/);
  assert.equal(repl.evalLine("forget()."), "ok");
  assert.equal(repl.evalLine("bindings()."), "ok");
});
test("term ordering and scheduler stats", () => {
  assert.ok(compareTerms(1, atom("a")) < 0);
  assert.ok(compareTerms(atom("a"), tuple(1)) < 0);
  assert.ok(compareTerms([1, 2], [1, 3]) < 0);
  const vm = new PawErlang();
  vm.spawnEval("ok.");
  vm.spawnEval("timer:sleep(10).");
  const result = vm.run();
  assert.equal(result.now, 10);
  const stats = vm.stats();
  assert.equal(stats.totalSpawned, 2);
  assert.equal(stats.totalExited, 2);
  assert.ok(stats.totalReductions >= 2);
});
test("apply fun refs imports and macros", () => {
  const vm = new PawErlang();
  vm.loadModule(`
    -module(helpers).
    -export([triple/1]).
    triple(X) -> X * 3.
  `);
  vm.loadModule(`
    -module(uses).
    -export([go/1, who/0]).
    -import(helpers, [triple/1]).
    -define(BONUS, 1).
    go(X) -> triple(X) + ?BONUS.
    who() -> ?MODULE.
  `);
  assert.equal(vm.call("uses", "go", [10]), 31);
  assert.ok(isAtom(vm.call("uses", "who", []), "uses"));
  assert.equal(vm.eval("F = fun helpers:triple/1, F(4)."), 12);
  assert.equal(vm.eval("erlang:apply(helpers, triple, [5])."), 15);
  assert.equal(vm.eval("erlang:apply(fun(X) -> X + 1 end, [41])."), 42);
});
