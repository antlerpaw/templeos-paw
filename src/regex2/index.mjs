// regex2: a backtracking regular-expression engine in plain ESM.
//
//   import { Regex2 } from "./src/regex2/index.mjs";
//   const re = new Regex2("(?<word>\\w+)\\s+\\k<word>", "i");
//   re.exec("hello HELLO"); // match with named group
//
// Supported: alternation, greedy/lazy quantifiers (including {n,m}),
// capturing / non-capturing / named groups, backreferences (numeric and
// named), lookahead and lookbehind (positive and negative), character
// classes with ranges/negation/POSIX classes, anchors ^ $ \b \B, dot,
// escapes \d \D \w \W \s \S \xHH \uHHHH \u{...} \p{...}, flags
// d g i m s u y, replace/split/search/match/matchAll, and a step limit
// that converts catastrophic backtracking into Regex2LimitError.

export { Regex2, createRegex2, escapeRegExp, expandReplacement } from "./regex2.mjs";
export {
  Regex2CompileError,
  Regex2LimitError,
  Regex2SyntaxError,
  isLimitError,
  isSyntaxError,
} from "./errors.mjs";
export { Parser, parseFlags, parsePattern, scanGroups } from "./parser.mjs";
export { Compiler, compilePattern, countInstructions, disassemble } from "./compiler.mjs";
export { DEFAULT_MAX_STEPS, VM, runProgram } from "./vm.mjs";
export { CharClass, posixClass, unicodePropertyClass } from "./charclass.mjs";
export {
  analyze,
  cloneNode,
  collectCaptures,
  collectGroupNames,
  isNullable,
  literalPrefix,
  maxLength,
  minLength,
  nodeToString,
  walk,
} from "./ast.mjs";
