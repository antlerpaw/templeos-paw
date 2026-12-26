import { test } from "node:test";
import assert from "node:assert/strict";
import {
  run, PawPHP, PawServer, PawRepl, formatPhp, tokenize, parse,
  runPhpRequest, checkFormatting,
} from "../src/compiler9/index.mjs";

function out(source, options) {
  return run(source, options).output;
}

test("html inline mode with echo tag", () => {
  assert.equal(out("hello <?= 3 * 4 ?> world"), "hello 12 world");
  assert.equal(out("a<?php echo 'b'; ?>c<?php echo 'd';"), "abcd");
});

test("arithmetic, concat precedence, division", () => {
  assert.equal(out("<?php echo 1 + 2 * 3, ' ', 7 / 2, ' ', 7 % 3, ' ', 2 ** 10;"), "7 3.5 1 1024");
  assert.equal(out("<?php echo 'a' . 1 + 2;"), "a3");
  assert.equal(out("<?php echo 0x10 + 0b101 + 010;"), "29");
});

test("loose vs strict comparison (PHP 8 rules)", () => {
  const src = `<?php
    echo 0 == "foo" ? "y" : "n";
    echo "10" == "1e1" ? "y" : "n";
    echo [] == false ? "y" : "n";
    echo "0" == false ? "y" : "n";
    echo 1 === "1" ? "y" : "n";
    echo null == "" ? "y" : "n";
    echo 1 <=> 2, 2 <=> 2, 3 <=> 2;`;
  assert.equal(out(src), "nyyyny-101");
});

test("variables, interpolation, heredoc and nowdoc", () => {
  const src = `<?php
    $name = "paw";
    $arr = ["k" => "v"];
    echo "hi $name {$arr['k']} $arr[k]!";
    echo <<<EOT
    line $name
    EOT;
    echo <<<'NOW'
    raw $name
    NOW;`;
  assert.equal(out(src), "hi paw v v!line pawraw $name");
});

test("ordered associative arrays and copy semantics", () => {
  const src = `<?php
    $a = ["b" => 2, "a" => 1, 10 => "x", "y"];
    echo implode(",", array_keys($a)), "|", $a[11];
    $b = $a;
    $b["b"] = 99;
    echo "|", $a["b"];
    $c = [1, 2] + [9, 9, 9];
    echo "|", implode(",", $c);`;
  assert.equal(out(src), "b,a,10,11|y|2|1,2,9");
});

test("references: variables, params, foreach, array elements", () => {
  const src = `<?php
    $a = 1; $b = &$a; $b = 2; echo $a;
    function inc(&$x) { $x++; }
    inc($a); echo $a;
    $list = [1, 2, 3];
    foreach ($list as &$v) { $v *= 10; }
    unset($v);
    echo implode(",", $list);
    $x = 5; $box = [&$x]; $box[0] = 7; echo $x;`;
  assert.equal(out(src), "2310,20,307");
});

test("control flow: if/elseif, loops, switch fallthrough, match", () => {
  const src = `<?php
    $sum = 0;
    for ($i = 1; $i <= 5; $i++) { if ($i === 3) continue; $sum += $i; }
    echo $sum;
    $n = 0; while ($n < 3) { $n++; } echo $n;
    do { $n--; } while ($n > 1); echo $n;
    switch (2) { case 1: echo "a"; break; case 2: echo "b"; case 3: echo "c"; break; default: echo "d"; }
    echo match ("2") { 2 => "int", "2" => "str", default => "?" };
    echo match (9) { 1, 2 => "low", default => "high" };`;
  assert.equal(out(src), "1231bcstrhigh");
});

test("functions: defaults, variadic, named args, recursion, static var", () => {
  const src = `<?php
    function fact($n) { return $n <= 1 ? 1 : $n * fact($n - 1); }
    echo fact(5), " ";
    function greet($name = "paw", $punct = "!") { return "hi $name$punct"; }
    echo greet(punct: "?"), " ";
    function total(...$nums) { return array_sum($nums); }
    echo total(1, 2, 3), " ";
    function counter() { static $c = 0; return ++$c; }
    echo counter(), counter(), counter();`;
  assert.equal(out(src), "120 hi paw? 6 123");
});

test("closures with use by value and by reference, arrow functions", () => {
  const src = `<?php
    $y = 3;
    $byVal = function () use ($y) { return $y; };
    $byRef = function () use (&$y) { return $y; };
    $y = 9;
    echo $byVal(), $byRef();
    $double = fn($x) => $x * 2;
    echo $double(21);
    $base = 100;
    $add = fn($x) => $x + $base;
    echo $add(1);`;
  assert.equal(out(src), "3942101");
});

test("classes: inheritance, visibility, constants, static, parent::", () => {
  const src = `<?php
    class Animal {
        const KIND = "animal";
        protected string $name;
        public static int $count = 0;
        public function __construct($name) { $this->name = $name; self::$count++; }
        public function speak() { return $this->name . " makes a sound"; }
        public static function total() { return self::$count; }
    }
    class Cat extends Animal {
        public function speak() { return $this->name . " says miau"; }
        public function parentSpeak() { return parent::speak(); }
    }
    $cat = new Cat("Mochi");
    echo $cat->speak(), "|", $cat->parentSpeak(), "|", Cat::KIND, "|", Animal::total();
    echo $cat instanceof Animal ? "|yes" : "|no";`;
  assert.equal(out(src), "Mochi says miau|Mochi makes a sound|animal|1|yes");
});

test("interfaces, abstract classes, instanceof", () => {
  const src = `<?php
    interface Shape { public function area(); }
    abstract class Base implements Shape { abstract public function area(); }
    class Square extends Base {
        public function __construct(private $side) {}
        public function area() { return $this->side ** 2; }
    }
    $s = new Square(4);
    echo $s->area(), $s instanceof Shape ? "y" : "n";`;
  assert.equal(out(src), "16y");
});

test("traits with insteadof and alias adaptations", () => {
  const src = `<?php
    trait A { public function hello() { return "A"; } public function extra() { return "extra"; } }
    trait B { public function hello() { return "B"; } }
    class C {
        use A, B {
            B::hello insteadof A;
            A::hello as helloA;
        }
    }
    $c = new C;
    echo $c->hello(), $c->helloA(), $c->extra();`;
  assert.equal(out(src), "BAextra");
});

test("magic methods: __get/__set/__isset/__call/__toString/__invoke", () => {
  const src = `<?php
    class Bag {
        private $data = [];
        public function __get($k) { return $this->data[$k] ?? null; }
        public function __set($k, $v) { $this->data[$k] = $v; }
        public function __isset($k) { return isset($this->data[$k]); }
        public function __call($name, $args) { return "called:$name:" . implode(",", $args); }
        public static function __callStatic($name, $args) { return "static:$name"; }
        public function __toString() { return "Bag(" . count($this->data) . ")"; }
        public function __invoke($x) { return $x * 3; }
    }
    $bag = new Bag;
    $bag->toy = "ball";
    echo $bag->toy, isset($bag->toy) ? "y" : "n", $bag->missing ?? "null";
    echo "|", $bag->fetch(1, 2), "|", Bag::make(), "|", $bag, "|", $bag(7);`;
  assert.equal(out(src), "ballynull|called:fetch:1,2|static:make|Bag(1)|21");
});

test("exceptions: try/catch/finally, multi-catch, custom exception", () => {
  const src = `<?php
    class MyError extends RuntimeException {}
    try {
        throw new MyError("boom", 42);
    } catch (InvalidArgumentException | MyError $e) {
        echo $e->getMessage(), ":", $e->getCode();
    } finally {
        echo "!";
    }
    try {
        $x = 1 / 0;
    } catch (DivisionByZeroError $e) {
        echo "|div0";
    }
    echo "|", (false ?: throw new Exception("never")) ? "" : "";`;
  assert.throws(() => out(src));
  const ok = `<?php
    try { throw new RuntimeException("x"); }
    catch (Exception $e) { echo "caught:", $e->getMessage(); }
    finally { echo ":fin"; }`;
  assert.equal(out(ok), "caught:x:fin");
});

test("generators: yield, keys, send, getReturn, yield from", () => {
  const src = `<?php
    function gen() {
        yield 1;
        yield "k" => 2;
        $sent = yield 3;
        yield $sent;
        return 9;
    }
    $g = gen();
    echo $g->current(), $g->key();
    $g->next(); echo $g->current(), $g->key();
    $g->next(); echo $g->current();
    echo $g->send(77);
    $g->next();
    echo $g->valid() ? "y" : "n", $g->getReturn();
    function inner() { yield from [10, 20]; yield 30; }
    foreach (inner() as $v) { echo $v, ","; }`;
  assert.equal(out(src), "102k377n910,20,30,");
});

test("string stdlib", () => {
  const src = `<?php
    echo strlen("paw"), mb_strlen("łapa"), strtoupper("paw"), ucfirst("paw"), "|";
    echo substr("hello world", 6), "|", str_replace("o", "0", "foo boo"), "|";
    echo str_repeat("ab", 3), "|", strrev("paw"), "|", trim("  x  "), "|";
    echo strpos("hello", "ll"), str_contains("hello", "ell") ? "y" : "n";
    echo "|", implode("-", explode(",", "a,b,c")), "|";
    echo sprintf("%05d|%-6s|%.2f|%x", 42, "ab", 3.14159, 255);`;
  assert.equal(out(src), "34PAWPaw|world|f00 b00|ababab|wap|x|2y|a-b-c|00042|ab    |3.14|ff");
});

test("array stdlib: map/filter/reduce/sort/merge/column", () => {
  const src = `<?php
    $nums = [3, 1, 4, 1, 5];
    sort($nums);
    echo implode(",", $nums), "|";
    $doubled = array_map(fn($x) => $x * 2, [1, 2, 3]);
    echo implode(",", $doubled), "|";
    $evens = array_filter([1, 2, 3, 4], fn($x) => $x % 2 === 0);
    echo implode(",", array_values($evens)), "|";
    echo array_reduce([1, 2, 3, 4], fn($c, $v) => $c + $v, 0), "|";
    $rows = [["id" => 1, "name" => "a"], ["id" => 2, "name" => "b"]];
    echo implode(",", array_column($rows, "name")), "|";
    echo implode(",", array_merge([1, 2], [3])), "|";
    $assoc = ["b" => 2, "a" => 1];
    ksort($assoc);
    echo implode(",", array_keys($assoc));`;
  assert.equal(out(src), "1,1,3,4,5|2,4,6|2,4|10|a,b|1,2,3|a,b");
});

test("math, type checks, casts, increment string", () => {
  const src = `<?php
    echo abs(-5), ceil(1.2), floor(1.8), round(2.567, 2), sqrt(16), pow(2, 8), "|";
    echo max([3, 9, 4]), min(3, 9, 4), intdiv(17, 5), "|";
    echo (int) "42abc", (string) 42, (bool) "0" ? "y" : "n", (float) "1.5" + 1, "|";
    echo is_int(3) ? "y" : "n", is_string("x") ? "y" : "n", is_array([]) ? "y" : "n", gettype(1.5), "|";
    $s = "a9"; $s++; echo $s;
    $t = "z"; $t++; echo $t;`;
  assert.equal(out(src), "5212.574256|933|4242n2.5|yyydouble|b0aa");
});

test("json encode/decode and serialize roundtrip", () => {
  const src = `<?php
    echo json_encode(["a" => [1, 2], "b" => "x"]), "|";
    $data = json_decode('{"x": 5, "list": [1, 2]}', true);
    echo $data["x"], $data["list"][1], "|";
    $obj = json_decode('{"name": "paw"}');
    echo $obj->name, "|";
    $round = unserialize(serialize(["k" => [1, "two", true, null]]));
    echo $round["k"][1], $round["k"][2] ? "y" : "n";`;
  assert.equal(out(src), '{"a":[1,2],"b":"x"}|52|paw|twoy');
});

test("regex preg_match / preg_replace / preg_split", () => {
  const src = `<?php
    $ok = preg_match('/(\\d+)-(\\d+)/', "x12-34y", $m);
    echo $ok, ":", $m[1], ",", $m[2], "|";
    echo preg_replace('/\\s+/', "-", "a  b   c"), "|";
    echo implode("/", preg_split('/[,;]/', "a,b;c")), "|";
    $count = preg_match_all('/\\d+/', "a1 b22 c333", $all);
    echo $count, ":", implode(",", $all[0]);`;
  assert.equal(out(src), "1:12,34|a-b-c|a/b/c|3:1,22,333");
});

test("hashes are real md5/sha1, base64, urlencode", () => {
  const src = `<?php
    echo md5("abc"), "|", sha1("abc"), "|";
    echo base64_encode("paw"), "|", base64_decode("cGF3"), "|";
    echo urlencode("a b&c"), "|", htmlspecialchars("<b>\\"x\\"</b>");`;
  assert.equal(
    out(src),
    "900150983cd24fb0d6963f7d28e17f72|a9993e364706816aba3e25717850c26c9cd0d89d|cGF3|paw|a+b%26c|&lt;b&gt;&quot;x&quot;&lt;/b&gt;",
  );
});

test("isset/empty/null coalescing/nullsafe", () => {
  const src = `<?php
    $a = ["x" => null, "y" => 0];
    echo isset($a["x"]) ? "y" : "n";
    echo isset($a["y"]) ? "y" : "n";
    echo empty($a["y"]) ? "y" : "n";
    echo $a["missing"] ?? "default", "|";
    $nothing = null;
    echo $nothing?->method() ?? "nullsafe", "|";
    $config = [];
    $config["debug"] ??= true;
    echo $config["debug"] ? "on" : "off";`;
  assert.equal(out(src), "nyydefault|nullsafe|on");
});

test("destructuring, spread, variable variables, list()", () => {
  const src = `<?php
    [$first, $second] = [10, 20];
    echo $first + $second;
    ["name" => $name, "age" => $age] = ["name" => "paw", "age" => 3];
    echo $name, $age;
    $merged = [...[1, 2], ...[3]];
    echo implode(",", $merged);
    $varName = "dynamic";
    $$varName = "value";
    echo $dynamic;
    function sum3($a, $b, $c) { return $a + $b + $c; }
    echo sum3(...[1, 2, 3]);`;
  assert.equal(out(src), "30paw31,2,3value6");
});

test("global, superglobals shape, constants, define", () => {
  const src = `<?php
    $counter = 10;
    function bump() { global $counter; $counter++; }
    bump(); bump();
    echo $counter, "|";
    define("PAW_VERSION", "1.0");
    echo PAW_VERSION, defined("PAW_VERSION") ? "y" : "n", "|", PHP_EOL === "\\n" ? "nl" : "?";`;
  assert.equal(out(src), "12|1.0y|nl");
});

test("enums with backing values and methods", () => {
  const src = `<?php
    enum Suit: string {
        case Hearts = "H";
        case Spades = "S";
        public function label() { return $this->name . "(" . $this->value . ")"; }
    }
    echo Suit::Hearts->label(), "|";
    echo Suit::from("S")->name, "|";
    echo Suit::tryFrom("X") ?? "none", "|";
    echo count(Suit::cases());`;
  assert.equal(out(src), "Hearts(H)|Spades|none|2");
});

test("anonymous class, clone, promoted readonly properties", () => {
  const src = `<?php
    $greeter = new class("paw") {
        public function __construct(private string $who) {}
        public function greet() { return "hi " . $this->who; }
    };
    echo $greeter->greet(), "|";
    class Point {
        public function __construct(public readonly int $x, public readonly int $y) {}
        public function __clone() {}
    }
    $p = new Point(3, 4);
    $q = clone $p;
    echo $q->x, ",", $q->y, $p === $q ? "same" : "diff";`;
  assert.equal(out(src), "hi paw|3,4diff");
});

test("ArrayAccess, Countable, Iterator integration", () => {
  const src = `<?php
    class Collection implements ArrayAccess, Countable, Iterator {
        private $items = [];
        private $pos = 0;
        public function offsetExists($o) { return isset($this->items[$o]); }
        public function offsetGet($o) { return $this->items[$o] ?? null; }
        public function offsetSet($o, $v) {
            if ($o === null) { $this->items[] = $v; } else { $this->items[$o] = $v; }
        }
        public function offsetUnset($o) { unset($this->items[$o]); }
        public function count() { return count($this->items); }
        public function rewind() { $this->pos = 0; }
        public function valid() { return $this->pos < count($this->items); }
        public function current() { return $this->items[$this->pos]; }
        public function key() { return $this->pos; }
        public function next() { $this->pos++; }
    }
    $c = new Collection;
    $c[] = "a"; $c[] = "b"; $c[0] = "z";
    echo count($c), $c[0], $c[1], "|";
    foreach ($c as $k => $v) { echo "$k=$v;"; }`;
  assert.equal(out(src), "2zb|0=z;1=b;");
});

test("date formatting and strtotime", () => {
  const src = `<?php
    $ts = mktime(13, 5, 9, 12, 27, 2026);
    echo date("Y-m-d H:i:s", $ts), "|";
    echo date("D", $ts), "|";
    echo strtotime("+1 day", $ts) - $ts, "|";
    echo checkdate(2, 29, 2024) ? "y" : "n", checkdate(2, 30, 2024) ? "y" : "n";`;
  assert.equal(out(src), "2026-12-27 13:05:09|Sun|86400|yn");
});

test("var_dump / print_r shapes", () => {
  const dumped = out("<?php var_dump([1, 'a' => true, null]);");
  assert.match(dumped, /array\(3\)/);
  assert.match(dumped, /int\(1\)/);
  assert.match(dumped, /bool\(true\)/);
  assert.match(dumped, /NULL/);
  const printed = out("<?php echo print_r(['x' => 1], true);");
  assert.match(printed, /Array/);
  assert.match(printed, /\[x\] => 1/);
});

test("eval, include via file provider, exit", () => {
  assert.equal(out("<?php $x = 5; eval('$x = $x * 2;'); echo $x;"), "10");
  const files = { "lib.php": "<?php function lib_add($a, $b) { return $a + $b; } return 7;" };
  const result = run("<?php $r = include 'lib.php'; echo lib_add(2, 3), $r;", {
    fileProvider: (path) => files[path] ?? null,
  });
  assert.equal(result.output, "57");
  assert.equal(out("<?php echo 'before'; exit; echo 'after';"), "before");
});

test("lexer exposes html/php tokens and interpolation parts", () => {
  const tokens = tokenize("hi <?php $x = \"a $y b\"; ?> bye");
  const types = tokens.map((t) => t.type);
  assert.ok(types.includes("html"));
  assert.ok(types.includes("open_tag"));
  assert.ok(types.includes("interp"));
  const ast = parse("<?php $a = 1 + 2;");
  assert.equal(ast.kind, "program");
  assert.equal(ast.body.length, 1);
});

test("formatter pretty-prints and output still runs the same", () => {
  const messy = "<?php class Cat{public function speak(){return 'miau';}} $c=new Cat; if($c->speak()==='miau'){echo 'yes';}else{echo 'no';} foreach([1,2] as $n){echo $n;}";
  const formatted = formatPhp(messy);
  assert.match(formatted, /class Cat\n\{/);
  assert.match(formatted, /public function speak\(\)/);
  assert.equal(out(formatted), out(messy));
  const check = checkFormatting(messy);
  assert.equal(check.stable, true);
});

test("server-lite routing, params, query and POST form", () => {
  const server = new PawServer();
  server.get("/hello/{name}", `<?php echo "hello " . $_ROUTE_PARAMS["name"] . " q=" . $_GET["q"];`);
  server.post("/submit", `<?php echo $_POST["title"] . ":" . $_SERVER["REQUEST_METHOD"];`);
  const hello = server.handle({ method: "GET", url: "/hello/paw?q=1" });
  assert.equal(hello.status, 200);
  assert.equal(hello.body, "hello paw q=1");
  const submit = server.handle({
    method: "POST",
    url: "/submit",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "title=temple+paw",
  });
  assert.equal(submit.body, "temple paw:POST");
  const missing = server.handle({ method: "GET", url: "/nope" });
  assert.equal(missing.status, 404);
});

test("server-lite headers, redirect, json body, cookies", () => {
  const server = new PawServer();
  server.get("/go", `<?php header("Location: /there");`);
  server.post("/api", `<?php
    $data = json_decode(file_get_contents("php://input"), true);
    http_response_code(201);
    header("Content-Type: application/json");
    setcookie("flavor", "sata-andagi");
    echo json_encode(["got" => $data["x"]]);`);
  const redirect = server.handle({ url: "/go" });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.getHeader("Location"), "/there");
  const api = server.handle({
    method: "POST",
    url: "/api",
    headers: { "content-type": "application/json" },
    body: '{"x": 42}',
  });
  assert.equal(api.status, 201);
  assert.equal(api.body, '{"got":42}');
  assert.ok(api.cookies.some((c) => c.includes("flavor=sata-andagi")));
});

test("server-lite sessions persist across requests via cookie", () => {
  const server = new PawServer();
  server.get("/count", `<?php
    session_start();
    $_SESSION["n"] = ($_SESSION["n"] ?? 0) + 1;
    echo $_SESSION["n"];`);
  const first = server.handle({ url: "/count" });
  assert.equal(first.body, "1");
  const cookie = first.cookies.find((c) => c.startsWith("PHPSESSID="));
  assert.ok(cookie);
  const sessionId = cookie.split(";")[0].split("=")[1];
  const second = server.handle({
    url: "/count",
    cookies: { PHPSESSID: decodeURIComponent(sessionId) },
  });
  assert.equal(second.body, "2");
});

test("runPhpRequest one-shot helper with superglobals", () => {
  const response = runPhpRequest(
    `<?php echo $_GET["name"] . "@" . $_SERVER["SERVER_NAME"];`,
    { url: "/?name=osaka" },
  );
  assert.equal(response.body, "osaka@localhost");
  assert.equal(response.getHeader("X-Powered-By"), "PawPHP/8.3");
});

test("REPL evaluates expressions, keeps state, meta commands", () => {
  const repl = new PawRepl();
  assert.match(repl.feedLine("1 + 2").output, /int\(3\)/);
  repl.feedLine("$x = 10;");
  assert.match(repl.feedLine("$x * 2").output, /int\(20\)/);
  assert.match(repl.feedLine(":vars").output, /\$x = int\(10\)/);
  assert.match(repl.feedLine(":help").output, /PawPHP REPL/);
  const multi = repl.feedLine("function add($a, $b) {");
  assert.equal(multi.complete, false);
  repl.feedLine("return $a + $b;");
  const done = repl.feedLine("}");
  assert.equal(done.complete, true);
  assert.match(repl.feedLine("add(2, 3)").output, /int\(5\)/);
});

test("PawPHP facade: globals, host functions, eval", () => {
  const paw = new PawPHP();
  paw.setGlobal("who", "osaka");
  paw.defineFunction("shout", (text) => String(text).toUpperCase());
  const result = paw.run("<?php echo shout($who);");
  assert.equal(result.output, "OSAKA");
  assert.equal(paw.eval("6 * 7"), 42);
  assert.equal(paw.getGlobal("who"), "osaka");
});

test("warnings for undefined variable and array key, @ suppression", () => {
  const result = run("<?php echo $missing; $a = []; echo $a['nope']; echo @$alsoMissing;");
  assert.equal(result.output, "");
  assert.equal(result.warnings.length, 2);
  assert.match(result.warnings[0], /Undefined variable/);
  assert.match(result.warnings[1], /Undefined array key/);
});

test("alternative syntax and string offsets", () => {
  const src = `<?php
    if (true): echo "yes"; else: echo "no"; endif;
    foreach ([1, 2] as $n): echo $n; endforeach;
    $s = "paw";
    echo $s[0], $s[-1];
    $s[0] = "P";
    echo $s;`;
  assert.equal(out(src), "yes12pwPaw");
});

test("usort with closure, array_walk by reference, compact/extract", () => {
  const src = `<?php
    $nums = [3, 1, 2];
    usort($nums, fn($a, $b) => $b <=> $a);
    echo implode(",", $nums), "|";
    $words = ["a", "bb"];
    array_walk($words, function (&$v) { $v = strtoupper($v); });
    echo implode(",", $words), "|";
    $x = 1; $y = 2;
    $packed = compact("x", "y");
    echo $packed["x"] + $packed["y"], "|";
    extract(["z" => 9]);
    echo $z;`;
  assert.equal(out(src), "3,2,1|A,BB|3|9");
});
