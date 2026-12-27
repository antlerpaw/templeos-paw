# PawRuby (compiler10)

Ruby-like language for TempleOS-paw run17. Zero dependencies, plain `.mjs`.

```js
import { runPawRuby, formatPawRuby, createRepl } from "./index.mjs";

const { value, output, inspected } = runPawRuby(`
  class Dog
    def bark = "woof"
  end
  puts Dog.new.bark
  [1, 2, 3].map { _1 * 2 }
`);
```

API: `runPawRuby(src, host)`, `tryRunPawRuby`, `evalPawRuby`,
`parsePawRuby`, `tokenizePawRuby`, `formatPawRuby`, `createRepl`,
`createInterpreter`. Host may provide `output`, `input`, `locals`,
`globals`, `methods`, `constants`, `env`, `argv`, `files`, `seed`.

Implemented: lexer/parser/tree-walking interpreter, classes/modules/
mixins (include/prepend/extend), singleton classes, blocks/proc/lambda
with yield and closures, symbols, string interpolation and heredocs,
arrays/hashes/ranges with Enumerable, exceptions with
begin/rescue/ensure/retry and cause, metaprogramming
(define_method, method_missing, respond_to_missing?, send, eval,
class_eval/instance_exec, const_missing, hooks), duck typing,
pattern matching subset (case/in, `in`, `=>`), numbered block params,
argument forwarding, regex subset with MatchData, a broad stdlib
(Kernel/Object/String/Array/Hash/Numeric/Time/Math/JSON/Base64/
Digest::SHA256/Struct/OpenStruct/Set/Enumerator+Lazy/StringIO/File/Dir/
Rational/Complex/Random/SecureRandom/URI/CGI), formatter and REPL API.
Errors carry line/column and a source excerpt.

Known limits: no threads/fibers (tree-walking interpreter cannot suspend),
MD5 is a placeholder hash (SHA256 is exact), `Rational`/`Complex` are
small value objects, pattern matching and regex are subsets, no native
file system (host-provided virtual `files` map only).
