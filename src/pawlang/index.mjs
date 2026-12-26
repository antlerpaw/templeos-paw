// PawLang — public API for templeos-paw.
//   import { runPawLang, createInterpreter } from "./src/pawlang/index.mjs";
//   runPawLang("print(1 + 2)")                 -> { value: null, output: ["3"] }
//   const repl = createInterpreter({ beep });  // host hooks, env is kept
//   repl.eval("let x = 40"); repl.eval("x + 2") -> { value: 42, output: [] }
export { runPawLang, createInterpreter, Interpreter } from "./interpreter.mjs";
export { parse, Parser } from "./parser.mjs";
export { tokenize, PawError } from "./lexer.mjs";
export { createStdlib, formatValue, typeName } from "./stdlib.mjs";
