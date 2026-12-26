export { Op, OP_INFO, OP_COUNT, opcodeName, opcodeInfo, operandCount, operandNames, isValidOpcode, isJumpOpcode, isConditionalJump, jumpDirection, stackEffect, describeOpcode, listOpcodes, opcodeByName } from "./opcodes.mjs";
export { MISSING, PawError, isMissing, isClosure, isUpvalue, isCallable, isNative, isHeapValue, heapKind, typeName, truthy, formatValue, valueSummary, deepEqual, compareValues, containsValue, arith, negateValue, rangeValues, toIterable, lengthOf, getIndex, setIndex, setMember, collectionMethod, getMember, tagOf, tagPayload, upvalueGet, upvalueSet, makeUpvalue, closeUpvalue, makeClosure, estimateBytes, childValues, cloneForInspect, unwrapForHost } from "./values.mjs";
export { Heap, HeapRecord, createHeap } from "./heap.mjs";
export { FunctionProto, isProto, formatInstruction, disassembleProto, disassembleAll, bytecodeStats } from "./chunk.mjs";
export { Compiler, compile, compileAst, compileExpressionSource } from "./compiler.mjs";
export { Profiler, Coverage, createProfiler, createCoverage } from "./profiler.mjs";
export { Breakpoint, PawDebugger, createDebugger } from "./debugger.mjs";
export { CallFrame, PawVM, createVM, runPawVM, disassembleSource } from "./vm.mjs";
import { PawVM } from "./vm.mjs";
import { compile } from "./compiler.mjs";
import { disassembleProto, bytecodeStats } from "./chunk.mjs";
export function runBytecode(source, host = {}, options = {}) {
  const vm = new PawVM(host, options);
  const result = vm.run(source, options);
  return { ...result, proto: vm.proto, disassembly: vm.disassemble() };
}
export function compileAndDisassemble(source, options = {}) {
  const proto = compile(source, options);
  return {
    proto,
    disassembly: disassembleProto(proto),
    stats: bytecodeStats(proto),
    errors: proto.validate(),
  };
}
export function createDebugSession(source, host = {}, options = {}) {
  const vm = new PawVM(host, options);
  const debuggerSession = vm.createDebugger();
  if (source !== undefined) debuggerSession.load(source, options);
  return { vm, debugger: debuggerSession };
}
export const VM_VERSION = "templeos-paw-vm-1";
export const VM_FEATURES = Object.freeze([
  "bytecode-compiler",
  "disassembler",
  "stack-vm",
  "closures",
  "upvalues",
  "mark-sweep-gc",
  "debugger-breakpoints",
  "debugger-stepping",
  "profiler",
  "line-coverage",
]);
