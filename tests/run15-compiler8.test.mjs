import { test } from "node:test";
import assert from "node:assert/strict";
import {
  run, evaluate, evaluateWithOutput, format, check, compile,
  lex, parse, Repl, detectDeadlock, PawCompileError,
} from "../src/compiler8/index.mjs";
function out(src, options) {
  return run(src, options).output;
}
function prog(body, extra = "", imports = '"fmt"') {
  return `package main\nimport (${imports})\n${extra}\nfunc main() {\n${body}\n}\n`;
}
test("lexer tokenizes keywords operators and literals", () => {
  const tokens = lex('package main // hi\nx := 0x10 + 1.5e2\ns := "a\\n"');
  const values = tokens.map((t) => t.value);
  assert.ok(values.includes("package"));
  assert.ok(values.includes(":="));
  assert.ok(values.includes(16));
  assert.ok(values.includes(150));
  assert.ok(values.includes("a\n"));
});
test("parser builds file with funcs and goroutine", () => {
  const file = parse(prog("go func() { fmt.Println(1) }()"));
  assert.equal(file.package, "main");
  assert.equal(file.decls[0].name, "main");
});
test("hello world and arithmetic precedence", () => {
  assert.equal(out(prog('fmt.Println("hi", 2+3*4, (2+3)*4, 17%5, 17/5)')), "hi 14 20 2 3\n");
});
test("var const iota and short decl", () => {
  const src = prog("fmt.Println(A, B, C, x, y)", "const (\n A = iota\n B\n C\n)\nvar x int = 7", '"fmt"');
  assert.equal(out(src.replace("fmt.Println(A, B, C, x, y)", "y := x + 1\nfmt.Println(A, B, C, x, y)")), "0 1 2 7 8\n");
});
test("if else and for loop sum", () => {
  const src = prog(`
    sum := 0
    for i := 1; i <= 10; i++ { sum += i }
    if sum == 55 { fmt.Println("ok", sum) } else { fmt.Println("bad") }
  `);
  assert.equal(out(src), "ok 55\n");
});
test("for range slice map string", () => {
  const src = prog(`
    total := 0
    for i, v := range []int{10, 20, 30} { total += i + v }
    m := map[string]int{"b": 2, "a": 1}
    for k, v := range m { fmt.Println(k, v) }
    for _, r := range "ab" { total += int(r) }
    fmt.Println(total)
  `);
  assert.equal(out(src), "a 1\nb 2\n258\n");
});
test("switch with fallthrough and default", () => {
  const src = prog(`
    x := 2
    switch x {
    case 1: fmt.Println("one")
    case 2: fmt.Println("two"); fallthrough
    case 3: fmt.Println("three")
    default: fmt.Println("other")
    }
    switch { case x > 1: fmt.Println("big") default: fmt.Println("small") }
  `);
  assert.equal(out(src), "two\nthree\nbig\n");
});
test("functions multiple returns and errors", () => {
  const src = prog(`
    q, err := div(10, 3)
    fmt.Println(q, err)
    _, err2 := div(1, 0)
    fmt.Println(err2)
  `, `
    import2 := 0
    func div(a int, b int) (int, error) {
      if b == 0 { return 0, errors.New("divide by zero") }
      return a / b, nil
    }
  `, '"fmt" "errors"');
  void src;
  const fixed = `package main\nimport ("fmt" "errors")\nfunc div(a int, b int) (int, error) { if b == 0 { return 0, errors.New("divide by zero") }; return a / b, nil }\nfunc main() { q, err := div(10, 3); fmt.Println(q, err); _, err2 := div(1, 0); fmt.Println(err2) }`;
  assert.equal(out(fixed), "3 <nil>\ndivide by zero\n");
});
test("closures capture by reference and recursion", () => {
  const src = prog(`
    counter := 0
    inc := func() int { counter++; return counter }
    fmt.Println(inc(), inc(), fib(10))
  `, "func fib(n int) int { if n < 2 { return n }; return fib(n-1) + fib(n-2) }");
  assert.equal(out(src), "1 2 55\n");
});
test("struct methods pointer receiver", () => {
  const src = `package main
import "fmt"
type Point struct { X int; Y int }
func (p Point) Sum() int { return p.X + p.Y }
func (p *Point) Inc() { p.X++ }
func main() {
  p := Point{X: 3, Y: 4}
  fmt.Println(p.Sum(), p)
  q := &p
  q.Inc()
  fmt.Println(p.X)
}`;
  assert.equal(out(src), "7 {3 4}\n4\n");
});
test("interface satisfaction and type assertion", () => {
  const src = `package main
import "fmt"
type Shape interface { Area() int }
type Square struct { Side int }
func (s Square) Area() int { return s.Side * s.Side }
func main() {
  var sh Shape = Square{Side: 5}
  fmt.Println(sh.Area())
  var v any = "hello"
  s, ok := v.(string)
  fmt.Println(s, ok)
  n, ok2 := v.(int)
  fmt.Println(n, ok2)
}`;
  assert.equal(out(src), "25\nhello true\n0 false\n");
});
test("type switch", () => {
  const src = prog(`
    var v any = 42
    switch x := v.(type) {
    case int: fmt.Println("int", x)
    case string: fmt.Println("string", x)
    default: fmt.Println("other")
    }
  `);
  assert.equal(out(src), "int 42\n");
});
test("slices append make copy slice expr sort", () => {
  const src = prog(`
    s := []int{3, 1, 2}
    s = append(s, 5, 4)
    sort.Ints(s)
    fmt.Println(s, len(s), s[1:3])
    t := make([]int, 3)
    n := copy(t, s)
    fmt.Println(t, n)
  `, "", '"fmt" "sort"');
  assert.equal(out(src), "[1 2 3 4 5] 5 [2 3]\n[1 2 3] 3\n");
});
test("maps comma-ok delete", () => {
  const src = prog(`
    m := make(map[string]int)
    m["a"] = 1
    v, ok := m["a"]
    w, ok2 := m["missing"]
    fmt.Println(v, ok, w, ok2, len(m))
    delete(m, "a")
    fmt.Println(len(m))
  `);
  assert.equal(out(src), "1 true 0 false 1\n0\n");
});
test("unbuffered channel ping pong goroutine", () => {
  const src = prog(`
    ch := make(chan int)
    go func() { v := <-ch; ch <- v * 2 }()
    ch <- 21
    fmt.Println(<-ch)
  `);
  assert.equal(out(src), "42\n");
});
test("buffered channel close and range", () => {
  const src = prog(`
    ch := make(chan int, 3)
    ch <- 1; ch <- 2; ch <- 3; close(ch)
    sum := 0
    for v := range ch { sum += v }
    v, ok := <-ch
    fmt.Println(sum, v, ok)
  `);
  assert.equal(out(src), "6 0 false\n");
});
test("select default and ready cases", () => {
  const src = prog(`
    ch := make(chan int, 1)
    select {
    case v := <-ch: fmt.Println("got", v)
    default: fmt.Println("empty")
    }
    ch <- 9
    select {
    case v := <-ch: fmt.Println("got", v)
    default: fmt.Println("empty")
    }
    out := make(chan int, 1)
    select {
    case out <- 7: fmt.Println("sent")
    default: fmt.Println("blocked")
    }
    fmt.Println(<-out)
  `);
  assert.equal(out(src), "empty\ngot 9\nsent\n7\n");
});
test("select blocks until timer fires virtual time", () => {
  const src = prog(`
    select {
    case <-time.After(50): fmt.Println("timeout", time.Now())
    }
  `, "", '"fmt" "time"');
  const result = run(src);
  assert.equal(result.output, "timeout 50\n");
  assert.equal(result.virtualTime, 50);
});
test("worker pool with WaitGroup", () => {
  const src = `package main
import ("fmt" "sync")
func main() {
  jobs := make(chan int, 5)
  results := make(chan int, 5)
  var wg sync.WaitGroup
  for w := 0; w < 3; w++ {
    wg.Add(1)
    go func() {
      defer wg.Done()
      for j := range jobs { results <- j * j }
    }()
  }
  for j := 1; j <= 5; j++ { jobs <- j }
  close(jobs)
  wg.Wait()
  close(results)
  sum := 0
  for r := range results { sum += r }
  fmt.Println(sum)
}`;
  assert.equal(out(src), "55\n");
});
test("mutex protects counter no race", () => {
  const src = `package main
import ("fmt" "sync")
func main() {
  var mu sync.Mutex
  var wg sync.WaitGroup
  counter := 0
  for g := 0; g < 4; g++ {
    wg.Add(1)
    go func() {
      defer wg.Done()
      for i := 0; i < 25; i++ { mu.Lock(); counter++; mu.Unlock() }
    }()
  }
  wg.Wait()
  fmt.Println(counter)
}`;
  const result = run(src);
  assert.equal(result.output, "100\n");
  assert.equal(result.races.length, 0);
});
test("race detector flags unsynchronized shared write", () => {
  const src = `package main
import ("fmt" "sync")
var counter int
func main() {
  var wg sync.WaitGroup
  for g := 0; g < 2; g++ {
    wg.Add(1)
    go func() {
      defer wg.Done()
      for i := 0; i < 10; i++ { counter++ }
    }()
  }
  wg.Wait()
  fmt.Println(counter)
}`;
  const result = run(src);
  assert.ok(result.races.length >= 1, result.raceReport);
});
test("RWMutex Once Cond basics", () => {
  const src = `package main
import ("fmt" "sync")
func main() {
  var rw sync.RWMutex
  rw.RLock(); fmt.Println("read"); rw.RUnlock()
  rw.Lock(); fmt.Println("write"); rw.Unlock()
  var once sync.Once
  for i := 0; i < 3; i++ { once.Do(func() { fmt.Println("once") }) }
  var mu sync.Mutex
  cond := sync.NewCond(&mu)
  ready := false
  go func() {
    mu.Lock(); ready = true; cond.Signal(); mu.Unlock()
  }()
  mu.Lock()
  for !ready { cond.Wait() }
  mu.Unlock()
  fmt.Println("cond", ready)
}`;
  assert.equal(out(src), "read\nwrite\nonce\ncond true\n");
});
test("context cancellation", () => {
  const src = `package main
import ("fmt" "context")
func main() {
  ctx, cancel := context.WithCancel(context.Background())
  go func() { cancel() }()
  <-ctx.Done()
  fmt.Println("done", ctx.Err())
}`;
  assert.equal(out(src), "done context canceled\n");
});
test("context timeout virtual", () => {
  const src = `package main
import ("fmt" "context" "time")
func main() {
  ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
  defer cancel()
  <-ctx.Done()
  fmt.Println(ctx.Err(), time.Now())
}`;
  assert.equal(out(src), "context deadline exceeded 30\n");
});
test("defer LIFO and defer args evaluated early", () => {
  const src = prog(`
    x := 1
    defer fmt.Println("defer", x)
    x = 2
    defer fmt.Println("second")
    fmt.Println("body", x)
  `);
  assert.equal(out(src), "body 2\nsecond\ndefer 1\n");
});
test("panic and recover", () => {
  const src = `package main
import "fmt"
func risky() (result string) {
  defer func() {
    if r := recover(); r != nil { result = fmt.Sprintf("recovered %v", r) }
  }()
  panic("boom")
}
func main() { fmt.Println(risky()) }`;
  assert.equal(out(src), "recovered boom\n");
});
test("sleep advances virtual time and ticker", () => {
  const src = `package main
import ("fmt" "time")
func main() {
  ticker := time.NewTicker(10)
  for i := 0; i < 3; i++ { t := <-ticker.C; fmt.Println("tick", t) }
  ticker.Stop()
  time.Sleep(5)
  fmt.Println("now", time.Now())
}`;
  const result = run(src);
  assert.equal(result.output, "tick 10\ntick 20\ntick 30\nnow 35\n");
  assert.equal(result.virtualTime, 35);
});
test("deadlock detection", () => {
  const src = prog("ch := make(chan int)\nfmt.Println(<-ch)");
  const result = detectDeadlock(src);
  assert.equal(result.deadlock, true);
  assert.ok(result.blocked.length >= 1);
});
test("send on closed channel panics", () => {
  const src = prog("ch := make(chan int, 1)\nclose(ch)\nch <- 1");
  assert.throws(() => run(src), /send on closed channel/);
});
test("fmt printf verbs and sprintf", () => {
  const src = prog(`
    fmt.Printf("%s=%d %.2f %t %q %x %%\\n", "x", 42, 3.14159, true, "hi", 255)
    fmt.Println(fmt.Sprintf("[%5d|%-5s]", 7, "ab"))
  `);
  assert.equal(out(src), 'x=42 3.14 true "hi" ff %\n[    7|ab   ]\n');
});
test("strings math sort strconv stdlib", () => {
  const src = `package main
import ("fmt" "strings" "math" "sort" "strconv")
func main() {
  fmt.Println(strings.ToUpper("paw"), strings.Join([]string{"a", "b"}, "-"), strings.Contains("hello", "ell"))
  fmt.Println(math.Sqrt(16), math.Max(2, 9), int(math.Floor(2.7)))
  words := []string{"pear", "apple", "fig"}
  sort.Strings(words)
  fmt.Println(words, sort.SearchStrings(words, "fig"))
  n, err := strconv.Atoi("123")
  fmt.Println(n+1, err, strconv.Itoa(45))
  var b strings.Builder
  b.WriteString("sa")
  b.WriteString("ta")
  fmt.Println(b.String(), b.Len())
}`;
  assert.equal(out(src), "PAW a-b true\n4 9 2\n[apple fig pear] 1\n124 <nil> 45\nsata 4\n");
});
test("sort.Slice with less closure", () => {
  const src = `package main
import ("fmt" "sort")
type Item struct { Name string; N int }
func main() {
  items := []Item{{Name: "b", N: 2}, {Name: "a", N: 1}}
  sort.Slice(items, func(i int, j int) bool { return items[i].N < items[j].N })
  fmt.Println(items[0].Name, items[1].Name)
}`;
  assert.equal(out(src), "a b\n");
});
test("variadic and spread", () => {
  const src = `package main
import "fmt"
func sum(nums ...int) int { total := 0; for _, n := range nums { total += n }; return total }
func main() {
  fmt.Println(sum(1, 2, 3))
  xs := []int{4, 5, 6}
  fmt.Println(sum(xs...))
}`;
  assert.equal(out(src), "6\n15\n");
});
test("embedded struct promotion", () => {
  const src = `package main
import "fmt"
type Base struct { ID int }
func (b Base) Hello() string { return "base" }
type Wrap struct { Base; Name string }
func main() {
  w := Wrap{Base: Base{ID: 7}, Name: "paw"}
  fmt.Println(w.ID, w.Hello(), w.Name)
}`;
  assert.equal(out(src), "7 base paw\n");
});
test("named results bare return and conversions", () => {
  const src = `package main
import "fmt"
func split(sum int) (x int, y int) { x = sum / 2; y = sum - x; return }
func main() {
  a, b := split(17)
  fmt.Println(a, b, string([]byte{104, 105}), []byte("hi"), float64(3)/2)
}`;
  assert.equal(out(src), "8 9 hi [104 105] 1.5\n");
});
test("type checker rejects undefined and type mismatch", () => {
  assert.throws(() => compile(prog("fmt.Println(nope)")), PawCompileError);
  const result = check(prog('var x int = "text"\nfmt.Println(x)'));
  assert.ok(result.errors.length >= 1);
  const badCond = check(prog("if 1 { fmt.Println(1) }"));
  assert.ok(badCond.errors.some((e) => e.message.includes("non-boolean")));
});
test("formatter round trips", () => {
  const src = "package main\nimport \"fmt\"\nfunc main(){x:=1;if x>0{fmt.Println(x)}}\n";
  const formatted = format(src);
  assert.ok(formatted.includes("func main() {"));
  assert.ok(formatted.includes("\tx := 1"));
  assert.equal(out(formatted), "1\n");
  assert.equal(format(formatted), formatted);
});
test("evaluate expression statements and repl", () => {
  assert.equal(evaluate("6 * 7"), 42);
  assert.deepEqual(evaluate("[]int{1, 2, 3}"), [1, 2, 3]);
  const withOutput = evaluateWithOutput('fmt.Println("from eval")');
  assert.equal(withOutput.output, "from eval\n");
  const repl = new Repl();
  repl.eval("x := 20");
  assert.equal(repl.eval("x + 22").value, 42);
  repl.eval("func double(n int) int { return n * 2 }");
  assert.equal(repl.eval("double(x)").value, 40);
});
test("fan-in select fairness completes all", () => {
  const src = `package main
import ("fmt" "sync")
func main() {
  a := make(chan int, 3)
  b := make(chan int, 3)
  for i := 1; i <= 3; i++ { a <- i; b <- i * 10 }
  close(a); close(b)
  sum := 0
  open := 2
  for open > 0 {
    select {
    case v, ok := <-a:
      if !ok { open--; a = nil } else { sum += v }
    case v, ok := <-b:
      if !ok { open--; b = nil } else { sum += v }
    }
  }
  fmt.Println(sum)
  var wg sync.WaitGroup
  _ = wg
}`;
  assert.equal(out(src), "66\n");
});
test("goroutine closure loop variable capture per iteration spawn", () => {
  const src = `package main
import ("fmt" "sync" "sort")
func main() {
  var wg sync.WaitGroup
  results := make(chan int, 3)
  for i := 0; i < 3; i++ {
    wg.Add(1)
    go func(n int) { defer wg.Done(); results <- n }(i)
  }
  wg.Wait()
  close(results)
  got := []int{}
  for v := range results { got = append(got, v) }
  sort.Ints(got)
  fmt.Println(got)
}`;
  assert.equal(out(src), "[0 1 2]\n");
});
test("labels break outer loop", () => {
  const src = prog(`
    count := 0
  outer:
    for i := 0; i < 5; i++ {
      for j := 0; j < 5; j++ {
        if j == 2 { break outer }
        count++
      }
    }
    fmt.Println(count)
  `);
  assert.equal(out(src), "2\n");
});
test("global init order and init func", () => {
  const src = `package main
import "fmt"
var greeting = "hello"
func init() { fmt.Println("init", greeting) }
func main() { fmt.Println("main") }`;
  assert.equal(out(src), "init hello\nmain\n");
});
