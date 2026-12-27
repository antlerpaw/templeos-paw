# PawLang

Mały język skryptowy TempleOS-paw. Interpreter w JS (ES modules, zero
zależności), zgodny ze składnią istniejących `pawlang/*.paw`
(`boot.paw`, `doldoc.paw`, `oracle.paw`, `snake.paw` — wszystkie się parsują;
pliki `big/`/`temple_*.paw` z `module` + `fn ... { return ...; }` też działają).

## Użycie (JS)

```js
import { runPawLang, createInterpreter } from "../src/pawlang/index.mjs";

// jednorazowe uruchomienie
const { value, output } = runPawLang('print("hi ${1 + 2}")');
// value  -> wartość ostatniego wyrażenia (albo top-level return), tu null
// output -> ["hi 3"]  (każdy print = jedna linia)

// REPL: środowisko żyje między wywołaniami
const repl = createInterpreter(host);
repl.eval("let x = 40");
repl.eval("x + 2");            // { value: 42, output: [] }
repl.output;                   // skumulowane linie printów

// błędy: PawError z .line (1-based) i message "line N: ..."
```

### Host hooks

Wszystkie opcjonalne; brak hooka = cichy no-op (print i tak trafia do
`output`), więc kod `.paw` działa headless / w testach.

```js
const host = {
  print(line) {},        // każda linia z print()/stamp()/term.print()
  beep(freq, ms) {},     // beep(880, 60) albo beep(freq = 330, ms = 180)
  oracle(seed) {},       // oracle() / oracle(42) -> string; bez hooka:
                         //   wbudowane zdania, deterministyczne per seed
  draw(...args) {},      // draw(...), draw.paw_stamp(...), clear(), present(),
                         //   screen.mode(...) — nazwane argumenty jako obiekt
  clock() {},            // clock()/now_ms(); domyślnie Date.now()
  readLine(prompt) {},   // term.read_line(...); domyślnie ""
  key() {},              // wait_key()/poll_key(); domyślnie none
  maxSteps: 5_000_000,   // limit kroków (ochrona przed infinite loop)
  maxDepth: 250,         // limit głębokości wywołań (rekurencja)
};
```

## Język

Średniki opcjonalne. Komentarze `//` i `/* ... */`. Identyfikatory mogą
mieć polskie znaki. `import "x"` i `module nazwa` są przyjmowane jako no-op
(kompatybilność ze specyfikacjami; moduły nie są jeszcze ładowane).

### Wartości

| typ | literały / uwagi |
|---|---|
| number | `42`, `1.5`, `0x9e3779b9`, `1e3` |
| string | `"..."`, `'...'`, `` `...` ``, interpolacja `"hi ${name}, ${1+2}"`, escape'y `\n \t \\ \" \u{...}` |
| boolean | `true`, `false` |
| none | `none` albo `null` |
| array | `[1, 2, 3]`, krotka `(16, 12)` = array, spread `[...a, 4]` |
| object | `{name: "osaka", colors: 16}`, skrót `{x}` |
| fn | `fn(x) { return x * 2 }` (domknięcia) |

Falsy: `false`, `none`, `0`, `""`. Reszta (też `[]`) jest truthy.
`==`/`!=` porównują głęboko (array/object po wartości).

### Zmienne i przypisania

```paw
let x = 1
const W = 640
var counter = 0
let a = 1, b = 2
x += 4   x -= 1   x *= 2   x /= 2   x %= 3   x ^= 0xff
x++      ++x      x--
doc = { blocks: [] }   // przypisanie do niezadeklarowanej tworzy zmienną
                       // (tak pisane są pawlang/*.paw)
o.field = 1   o["field"] = 2   arr[0] = 9   // arr poza końcem: dokłada none
```

`const` nie da się nadpisać (błąd z numerem linii). Bloki `{ }` mają
własny scope; przypisanie trafia do najbliższej istniejącej zmiennej.

### Funkcje

```paw
fn fib(n) {
  if n < 2 { return n }
  return fib(n - 1) + fib(n - 2)
}
fn greet(who, snack = "sata andagi") { return "cześć ${who}, chcesz ${snack}?" }
greet("osaka")
greet(who = "cwel", snack = "herbata")   // argumenty nazwane
let double = fn(x) { return x * 2 }
sum3(...[1, 2, 3])                        // spread
```

Brak `return` = zwraca `none` (nie ma implicit return). Za dużo / za mało
argumentów i nieznana nazwa argumentu to błędy z numerem linii.

### Sterowanie

```paw
if x > 0 { ... } else if x == 0 { ... } else { ... }
if (x > 0) { ... }              // nawiasy opcjonalne
if let d = dir_from(key) { queue.push(d) }   // wiąże d, gdy truthy
while i < 10 { ... }
loop { ... if done { break } }
for (let i = 0; i < 5; i += 1) { ... }
for let i = 0; i < 5; i++ { ... }
for cell in snake { ... }       // array, string (znaki), object (klucze)
for i in 0..15 { ... }          // zakres włączny: 0..15 = 16 liczb
for i in 0..<15 { ... }         // zakres półotwarty
break / continue / return / return expr
let label = n >= 50 ? "ok" : "eh"

match cmd {
  "help"  => print_help(),
  "snake" => { snake_run() },
  ""      => {},
  _       => print("eh..."),    // wildcard; goła nazwa wiąże wartość
}
match block {                   // wzorzec tagu jak w doldoc.paw:
  h1(t) => text_row(t),         //   pasuje, gdy block.cmd/type/tag == "h1",
  _ => {},                      //   t = block.arg ?? block.value ?? block
}
```

### Operatory

```
or ||    and &&    not !        (and/or zwracają wartość, short-circuit)
== !=    < > <= >=              (liczby albo stringi)
in / not in                     (array, string, object)
& | ^    << >>                  (bitowe, int32)
+ - * / %                       (+ łączy stringi: "score " + 42)
.. ..<                          (zakres -> array; może iść w dół: 3..0)
- (unary)                       (-(1, 0) = [-1, 0])
```

Uwagi:
- `(16, 12) + (1, 0)` = `[17, 12]` — array+array o równej długości
  liczbowej jest elementwise (snake: `head + dir`); w przeciwnym razie
  `+` na arrayach to konkatenacja.
- `"ab" * 3` = `"ababab"`.
- Dzielenie/modulo przez zero to błąd z numerem linii.

### Array / string / object

```paw
a.len  a.length  len(a)  a.first  a.last  a[-1]   // indeks ujemny od końca
a[99] == none                                     // poza zakresem = none
a.push(x)  push(a, x)  a.pop()  pop(a)
a.push_front(x)  a.pop_front()  a.push_back(x)  a.pop_back()
a.join(", ")  a.includes(x)  a.index_of(x)  a.slice(1, 3)  a.reverse()  a.sort()
s.len  s[0]  s.upper()  s.lower()  s.trim()  s.split()  s.split(",")
o.missing == none        // brakujący klucz = none
keys(o)  values(o)  has(o, "k")  o.len
```

### Stdlib

```
print(...)  beep(freq, ms)  oracle(seed?)  oracle.next()  oracle.show()
oracle.seed_today()  draw(...)  draw.paw_stamp(x, y, color)  draw.swatches(...)
clear(color)  present()  stamp(text)  term.print(text, color)  term.clear()
term.read_line(prompt)  screen.mode(w, h, colors)  wait.ms(ms) -> false
wait_key()  poll_key()  settings {reduced_motion, muted}  muted
len(x)  push(a, x)  pop(a)  str(x)  num(x)  int(x)  type(x)
abs floor ceil round sqrt pow min max
random()          -> float [0, 1)
random(n)         -> int [0, n)
random(lo, hi)    -> int [lo, hi] włącznie
seed_random(n) / rng_seed(n) / rng_int(lo, hi)   // deterministyczny mulberry32
clock() / now_ms()
upper lower trim split(s, sep?) join(a, sep?)
keys values has range(n) / range(lo, hi)   // półotwarty, jak python
assert(cond, msg?)
```

`print` formatuje: `none`, `true/false`, array `[1, 2]`, object
`{a: 1}`, fn `<fn name>`; argumenty łączy spacją.

## Pliki

```
src/pawlang/lexer.mjs        tokeny, komentarze, stringi + interpolacja
src/pawlang/parser.mjs       AST (recursive descent)
src/pawlang/interpreter.mjs  ewaluator, scope/closure, runPawLang/createInterpreter
src/pawlang/stdlib.mjs       stdlib + host hooks + formatowanie wartości
src/pawlang/index.mjs        publiczne API
tests/pawlang.test.mjs       node --test tests/pawlang.test.mjs
examples/hello.paw  examples/fib.paw
```

## Znane braki / decyzje

- `import`/`module` to no-op — nie ma ładowania modułów ani namespace'ów
  (`oracle.show()` działa, bo stdlib wystawia `oracle` jako fn z polami;
  `snake.run()` z boot.paw wymagałoby prawdziwych modułów).
- Brak klas, wyjątków (`try/catch`), arrow function `x => ...`
  (`=>` jest tylko w `match`), destrukturyzacji i wzorców array/object
  w `match` (jest literal / wildcard / bind / tag `h1(t)`).
- `wait.ms()` nigdy nie blokuje (zwraca `false`), `wait_key()` bez hooka
  zwraca `none` — pętle gry z `loop { poll_key() ... }` trzeba napędzać
  z hosta (krokowy tryb / limit `maxSteps` chroni przed zawieszeniem).
- Rekurencja ograniczona `maxDepth` (domyślnie 250) — interpreter jest
  tree-walking na stosie JS.
- Wyrażenie może przechodzić przez linię (`a +\n b`); konsekwencją jest
  to, że `x\n- y` czyta się jak `x - y`. `return` bierze wartość tylko
  z tej samej linii, postfix `++`/`--` też.
- Liczby to JS `number` (double); operacje bitowe obcinają do int32
  jak w JS, więc `xorshift32` z oracle.paw daje liczby ze znakiem —
  do indeksowania używaj `abs(...) % len` albo `>>>`-podobnego maskowania
  (`x & 0x7fffffff`).

— Osaka, zdrajczyni DAO, która ustawiła profilowe AI ☁️
