import { createWorkspace, evaluate } from "./evaluator.mjs";

// The PawAPL standard library, written in PawAPL itself. installStdlib
// evaluates this source in a workspace; every definition is an ordinary
// dfn (or train) that users can inspect with ⎕CR and redefine.
export const STDLIB_SOURCE = `
⍝ --- constants ---
pi←○1
tau←○2
euler←*1
phi←(1+5*0.5)÷2
⍝ --- statistics ---
mean←{(+/⍵)÷≢⍵}
avg←mean
median←{s←⍁⍵ ⋄ n←≢s ⋄ (2|n)=1: s[⌈n÷2] ⋄ mean s[(n÷2),(1+n÷2)]}
mode←{u←∪⍵ ⋄ c←+/u∘.=⍵ ⋄ u[⍸c=⌈/c]}
var←{m←mean ⍵ ⋄ mean (⍵-m)*2}
svar←{m←mean ⍵ ⋄ (+/(⍵-m)*2)÷(≢⍵)-1}
sd←{(var ⍵)*0.5}
ssd←{(svar ⍵)*0.5}
range←{(⌈/⍵)-⌊/⍵}
midrange←{((⌈/⍵)+⌊/⍵)÷2}
quantile←{s←⍁⍵ ⋄ s[⌈1⌈⍺×≢s]}
zscore←{(⍵-mean ⍵)÷sd ⍵}
normalize←{(⍵-⌊/⍵)÷(⌈/⍵)-⌊/⍵}
freq←{u←∪⍵ ⋄ u,[1.5]+/u∘.=⍵}
hist←{+/(⍳⌈/⍵)∘.=⍵}
cumsum←{+\\⍵}
cumprod←{×\\⍵}
diff←{(1↓⍵)-¯1↓⍵}
mavg←{r←⍬ ⋄ :For i :In ⍳1+(≢⍵)-⍺ ⋄ r,←mean ⍺↑(i-1)↓⍵ ⋄ :EndFor ⋄ r}
⍝ --- sorting and sets ---
sort←{⍵[⍋⍵]}
sortdesc←{⍵[⍒⍵]}
nub←{∪⍵}
counts←{+/ (∪⍵)∘.=⍵}
memberOf←{⍺∈⍵}
without←{⍺~⍵}
⍝ --- number theory ---
primes←{r←⍳⍵ ⋄ (2=+⌿0=r∘.|r)/r}
isprime←{⍵<2: 0 ⋄ 2=+/0=(⍳⍵)|⍵}
gcd←{⍺∧⍵}
lcm←{⍺∨⍵}
fibs←{r←⍬ ⋄ a←0 ⋄ b←1 ⋄ :For i :In ⍳⍵ ⋄ r,←a ⋄ t←a+b ⋄ a←b ⋄ b←t ⋄ :EndFor ⋄ r}
collatz←{r←,⍵ ⋄ :While 1<⊃⌽r ⋄ x←⊃⌽r ⋄ r,←((2|x)+1)⊃(x÷2)(1+3×x) ⋄ :EndWhile ⋄ r}
factorial←{!⍵}
choose2←{⍺!⍵}
poly←{+/⍺×⍵*¯1+⍳≢⍺}
steps←{(¯1+⍳⍵)÷⍵-1}
⍝ --- linear algebra ---
eye←{⍵ ⍵⍴1,⍵⍴0}
diag←{1 1⍉⍵}
trace←{+/1 1⍉⍵}
matmul←{⍺+.×⍵}
dot←{+/⍺×⍵}
norm←{(+/(⍵*2))*0.5}
dist←{norm ⍺-⍵}
cross←{(⍺[2]×⍵[3]-⍺[3]×⍵[2]) (⍺[3]×⍵[1]-⍺[1]×⍵[3]) (⍺[1]×⍵[2]-⍺[2]×⍵[1])}
det2←{(⍵[1;1]×⍵[2;2])-(⍵[1;2]×⍵[2;1])}
matvec←{⍺+.×⍵}
outer←{⍺∘.×⍵}
square←{n←⌊(≢⍵)*0.5 ⋄ n n⍴⍵}
⍝ --- cellular automata: one toroidal Game of Life step ---
life←{n←(1⌽⍵)+(¯1⌽⍵)+(1⊖⍵)+(¯1⊖⍵)+(1⌽1⊖⍵)+(1⌽¯1⊖⍵)+(¯1⌽1⊖⍵)+(¯1⌽¯1⊖⍵) ⋄ (n=3)∨⍵∧n=2}
lifeN←{r←⍵ ⋄ :For i :In ⍳⍺ ⋄ r←life r ⋄ :EndFor ⋄ r}
glider←{5 5⍴0 1 0 0 0 0 0 1 0 0 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0}
⍝ --- text ---
upper←{,{(⍵∈'abcdefghijklmnopqrstuvwxyz'): ⎕A['abcdefghijklmnopqrstuvwxyz'⍳⍵] ⋄ ⍵}¨⍵}
lower←{,{(⍵∈⎕A): 'abcdefghijklmnopqrstuvwxyz'[⎕A⍳⍵] ⋄ ⍵}¨⍵}
caesar←{s←⍺ ⋄ ,{(⍵∈⎕A): ⎕A[1+26|(¯1+⎕A⍳⍵)+s] ⋄ ⍵}¨⍵}
split←{s←⍺ ⋄ m←(⍵≠s)∧1,¯1↓s=⍵ ⋄ {(⍵≠s)/⍵}¨m⊂⍵}
join←{r←'' ⋄ :For w :In ⍵ ⋄ r,←w ⋄ r,←⍺ ⋄ :EndFor ⋄ (-≢⍺)↓r}
words←{' 'split ⍵}
reverseText←{⌽⍵}
palindrome←{⍵≡⌽⍵}
fizzbuzz←{{(0=15|⍵): 'FizzBuzz' ⋄ (0=3|⍵): 'Fizz' ⋄ (0=5|⍵): 'Buzz' ⋄ ⍕⍵}¨⍳⍵}
⍝ --- encoding ---
rle←{m←1,(¯1↓⍵)≠1↓⍵ ⋄ v←m/⍵ ⋄ p←⍸m ⋄ c←(1↓p,1+≢⍵)-p ⋄ v,[1.5]c}
rld←{⍵[2;]/⍵[1;]}
⍝ --- misc ---
clamp←{(⍺[1]⌈⍵)⌊⍺[2]}
between←{(⍺[1]≤⍵)∧⍵≤⍺[2]}
shuffle←{⍵[?⍨≢⍵]}
sample←{⍵[⍺?≢⍵]}
choose←{⍵[?≢⍵]}
rollDice←{+/?⍵⍴6}
repeat←{⍺⍴⍵}
tile←{⍺⍴⍵}
sum←{+/⍵}
prod←{×/⍵}
maxOf←{⌈/⍵}
minOf←{⌊/⍵}
`.trim();

export const STDLIB_NAMES = [
  "pi", "tau", "euler", "phi",
  "mean", "avg", "median", "mode", "var", "svar", "sd", "ssd",
  "range", "midrange", "quantile", "zscore", "normalize", "freq",
  "hist", "cumsum", "cumprod", "diff", "mavg",
  "sort", "sortdesc", "nub", "counts", "memberOf", "without",
  "primes", "isprime", "gcd", "lcm", "fibs", "collatz", "factorial",
  "choose2", "poly", "steps",
  "eye", "diag", "trace", "matmul", "dot", "norm", "dist", "cross",
  "det2", "matvec", "outer", "square",
  "life", "lifeN", "glider",
  "upper", "lower", "caesar", "split", "join", "words", "reverseText",
  "palindrome", "fizzbuzz",
  "rle", "rld",
  "clamp", "between", "shuffle", "sample", "choose", "rollDice",
  "repeat", "tile", "sum", "prod", "maxOf", "minOf",
];

export function installStdlib(workspace) {
  evaluate(STDLIB_SOURCE, workspace);
  return workspace;
}

export function createStdlibWorkspace(options = {}) {
  const workspace = createWorkspace(options);
  installStdlib(workspace);
  return workspace;
}

export const EXAMPLES = [
  {
    title: "Right-to-left evaluation",
    source: "1+2×3",
    note: "APL has no precedence: 2×3 first, then 1+6.",
  },
  {
    title: "Mean as a train",
    source: "avg2←+/÷≢ ⋄ avg2 2 4 6 8",
    note: "Fork: (sum) ÷ (tally).",
  },
  {
    title: "Mean from the stdlib",
    source: "mean ⍳100",
    note: "Stdlib dfn over the index generator.",
  },
  {
    title: "Sieve of Eratosthenes",
    source: "primes 50",
    note: "Count divisors with an outer product, keep the twos.",
  },
  {
    title: "Multiplication table",
    source: "(⍳5)∘.×⍳5",
    note: "Outer product ∘.× builds the whole table at once.",
  },
  {
    title: "Matrix multiplication",
    source: "(2 2⍴1 2 3 4)+.×2 2⍴5 6 7 8",
    note: "Inner product +.× is generalised matrix product.",
  },
  {
    title: "Game of Life step",
    source: "life glider 0",
    note: "Toroidal Life: eight rotations count the neighbours.",
  },
  {
    title: "Sorting by grade",
    source: "w←'banana' 'apple' 'cherry' ⋄ w[⍋w]",
    note: "Grade up ⍋ gives sorting indices.",
  },
  {
    title: "Recursive dfn",
    source: "fib←{⍵≤1: ⍵ ⋄ (∇ ⍵-1)+∇ ⍵-2} ⋄ fib 15",
    note: "Guard plus ∇ self-reference.",
  },
  {
    title: "Rank operator",
    source: "+/⍤1 2 3⍴⍳6",
    note: "Reduce each row (rank-1 cells) of a matrix.",
  },
  {
    title: "Nested arrays and boxes",
    source: "(1 2 3)('paw')(4 5⍴⍳20)",
    note: "Strands of arrays are nested; display draws boxes.",
  },
  {
    title: "ASCII digraphs",
    source: "+/i.10",
    note: "i. is ⍳, r. is ⍴, <- is ←, and so on.",
  },
  {
    title: "Control structures",
    source: "s←0 ⋄ :For i :In ⍳10 ⋄ s+←i ⋄ :EndFor ⋄ s",
    note: ":For, modified assignment +←, :EndFor.",
  },
  {
    title: "Frequency table",
    source: "freq 'mississippi'",
    note: "Unique values over their counts.",
  },
];

export function runExample(example, options = {}) {
  const workspace = createStdlibWorkspace(options);
  const result = evaluate(example.source, workspace);
  return { example, result, workspace };
}

export function runAllExamples(options = {}) {
  return EXAMPLES.map((example) => runExample(example, options));
}
