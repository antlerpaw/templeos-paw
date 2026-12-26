# TempleOS-paw — architecture of the 20k run (honest edition)

This document describes what actually exists and how it is measured.
It is written by module 10/10 (tools + CI) while sibling modules are
being written in parallel, so anything about `src/` internals is
deliberately shallow: this file must not invent an architecture that
the other modules did not build.

## Goal and the one hard rule

One run = **at least 20,000 real lines of code**, 0% cheating.
"Real" is defined mechanically, not by vibes:

> A line counts iff it is non-blank and still contains code after
> comments are removed. String literals are code. Comment markers
> inside strings are not comments; quotes inside comments do not
> open strings.

`tools/count_real_loc.py` is the single source of truth for that
number. If a claim about LOC is not reproducible with that tool,
the claim does not count.

## Layout (as observed while writing this)

```
tools/
  count_real_loc.py    real-LOC counter (this module)
  build_all.mjs        syntax + tests + LOC build pass (this module)
tests/
  integration.test.mjs tool fixtures + src/ import integration
.github/workflows/
  osaka-ci.yml         CI: count, build, test, upload reports
docs/
  architecture-20k.md  this file
src/                   sibling modules (kernel, gui, graphics,
                       audio, compiler, doldoc, netcode, stdlib…)
```

`src/` grows while the run is in flight; the directory list above is
a snapshot, not a contract. The integration test discovers modules
dynamically instead of hard-coding names, precisely so this document
and the tests do not go stale every time a module lands.

## The counter (`tools/count_real_loc.py`)

A single-pass lexer per language family, not a regex over lines —
that is what makes block comments, template literals and
triple-quoted strings behave:

- Comment styles by extension: `//`, `/* … */`, `#`, `--`,
  `<!-- … -->`, Lua `--[[ … ]]`, ML `{- … -}`, Lisp `;`, WAT `(; … ;)`.
- Strings: single/double quotes with escapes, JS template literals
  including nested `` `${ … }` `` expressions (comments inside the
  expression are still comments), Python triple-quoted and raw
  (`r"…"`) strings, C++ raw strings `R"delim(…)delim"`, C char
  literals (`'/'` is code, a Rust lifetime `'a` is not a string).
- Shebang detection for extensionless scripts.
- Skips `.git`, `node_modules`, `__pycache__`, `dist`, …,
  `*.min.js`/`*.min.css`, and binary files.
- Reports per file, per directory (ancestors include children) and
  per language, as a table, JSON (`--json`) or CSV.
- Anti-filler signals in the JSON: exact duplicate file groups
  (SHA-256) and files whose code lines are mostly repeats of earlier
  lines (`suspicious_repeat_files`, default threshold 50% over ≥50
  code lines). These do not change the count; they make padding
  visible instead of silently rewarding it.
- `--fail-under N` exits 2 below N real LOC, for CI gating.

### Known limits (not hidden)

- JavaScript regex literals containing `//`, `/*` or quotes can
  confuse the lexer (telling `/re/` from division needs a real
  parser). Impact is bounded to lines with such literals.
- Heredocs (shell/Ruby) and Rust raw strings `r#"…"#` are not
  specially handled; their contents are scanned as ordinary code,
  which can misclassify comment-looking lines inside them.
- A repeated-line ratio is a smell, not proof: generated tables and
  data-heavy code can legitimately repeat. Humans still review.

## The build (`tools/build_all.mjs`)

One pass, no fake green:

1. Discover `.js/.mjs/.cjs`, `.py` and `*.test.*` files.
2. `node --check` every JS file; compile-check every Python file
   with `compile()` (no `__pycache__` written into the tree).
3. Run the discovered `node:test` suites.
4. Count real LOC via the Python counter and embed the summary.
5. Write a JSON report (default: a temp file, `--out` to choose)
   with per-step status, failures with output tails, and a SHA-256
   manifest of every discovered file.

A step with nothing to do reports `empty`, a skipped step reports
`skipped`, `--dry-run` reports `dry-run` — none of them masquerade
as `pass`. Any real failure makes the exit code non-zero and names
the file. `--only js,py,tests,loc`, `--skip-tests`, `--skip-loc`,
`--fail-under-loc N`, `--timeout-ms`, `--concurrency` are supported.

One trap, documented in the test file too: the integration test must
never run `build_all` against the repo root, because the build's
test step would run the integration test again, recursively.
Fixtures in a temp dir only.

## Tests (`tests/integration.test.mjs`)

- Fixture tests in a temp dir: comment markers inside strings,
  quotes inside comments, Python triple-quotes, C char literals,
  duplicate/repeat detection, `--fail-under` exit code, skipped
  directories, and `build_all` passing a healthy fixture while
  failing loudly (naming the file) on a syntax error.
- Integration layer, only if `src/` modules exist: every
  `src/**/*.mjs` must import cleanly and export something, and the
  counter must see real LOC under both `src/` and `tools/`. If
  `src/` is absent, those tests skip — they do not fake coverage.

## CI (`.github/workflows/osaka-ci.yml`)

On push/PR: Node 24 + Python 3.12, print the LOC table, emit
`loc-report.json`, run `build_all` (syntax + tests + LOC), run the
integration test explicitly, and upload both JSON reports as an
artifact even on failure.

The LOC gate (`FAIL_UNDER_LOC`) starts at 0 on purpose. The honest
way to reach 20,000 is to land modules and raise the gate behind
them; setting it to 20000 on day one would just make CI permanently
red and teach everyone to ignore it. Raise it in steps as real code
lands, and to 20000 only when the counter actually says so.

## What this module does not claim

- It does not claim the 20k total is reached; only the counter's
  output at a given commit can say that.
- It does not describe sibling modules' internals; their own docs
  and tests own that.
- Passing syntax checks and imports is not correctness. It is the
  floor that keeps the tree buildable while real tests grow.
