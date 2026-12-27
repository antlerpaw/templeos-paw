// PawLang — public API for templeos-paw.
//   import { runPawLang, createInterpreter } from "./src/pawlang/index.mjs";
//   runPawLang("print(1 + 2)")                 -> { value: null, output: ["3"], exports: {} }
//   const interp = createInterpreter({ loadModule, globals, print, ... });
//   interp.eval("export fn on_key(k) { return k }");
//   interp.callValue(interp.exports().on_key, ["left"])  -> "left"
// Modules: host.loadModule(name) returns .paw source or null (see
// interpreter.mjs header for the full contract).
export { runPawLang, createInterpreter, Interpreter } from "./interpreter.mjs";
export { parse, Parser } from "./parser.mjs";
export { tokenize, PawError } from "./lexer.mjs";
export { createStdlib, formatValue, typeName, isPawFn, isNative } from "./stdlib.mjs";
