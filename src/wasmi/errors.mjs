export class WasmError extends Error {
  constructor(message, kind) {
    super(message);
    this.name = "WasmError";
    this.kind = kind;
  }
}
export class CompileError extends WasmError {
  constructor(message) {
    super(message, "compile");
    this.name = "CompileError";
  }
}
export class LinkError extends WasmError {
  constructor(message) {
    super(message, "link");
    this.name = "LinkError";
  }
}
export class TrapError extends WasmError {
  constructor(message) {
    super(message, "trap");
    this.name = "RuntimeError";
  }
}
export function compileError(message) {
  throw new CompileError(message);
}
export function linkError(message) {
  throw new LinkError(message);
}
export function trap(message) {
  throw new TrapError(message);
}
export function unreachableTrap() {
  trap("unreachable executed");
}
export function divideByZeroTrap() {
  trap("integer divide by zero");
}
export function integerOverflowTrap() {
  trap("integer overflow");
}
export function badConversionTrap() {
  trap("invalid conversion to integer");
}
export function outOfBoundsTrap(what) {
  trap(`${what} access out of bounds`);
}
export function nullReferenceTrap() {
  trap("null reference");
}
export function indirectCallTrap() {
  trap("indirect call type mismatch");
}
export function stackOverflowTrap() {
  trap("call stack exhausted");
}
export function assertCondition(condition, message) {
  if (!condition) {
    compileError(message);
  }
}
export function assertLink(condition, message) {
  if (!condition) {
    linkError(message);
  }
}
