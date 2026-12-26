export { compile, compileToWasm, checkSource, moduleInfo, validateWasm, SECTION_NAMES } from "./compiler.mjs";
export { createHost, instantiate, instantiateSync, runMain, runMainSync, readString, readArray, formatFloat, mulberry32 } from "./runtime.mjs";
export { CompileError, TypeChecker, typeCheck, typeToString, unify, isAssignable, arrayOf, INT, FLOAT, BOOL, STRING, VOID, UNKNOWN } from "./types.mjs";
export { lowerToIR, printIR, printExpr, walkIR, collectLocals, countNodes, findCalls } from "./ir.mjs";
export { optimize, Optimizer, isPure, foldBinary, foldUnary, DEFAULT_OPTIMIZE_OPTIONS } from "./optimizer.mjs";
export { generateWasm, CodeGenerator, IMPORTS } from "./codegen.mjs";
export {
  ByteWriter, ModuleBuilder, FunctionBodyWriter, encodeULEB, encodeSLEB,
  decodeULEB, decodeSLEB, parseModuleHeader, groupLocals, OP, SECTION, VALTYPE,
} from "./wasm-encoder.mjs";
