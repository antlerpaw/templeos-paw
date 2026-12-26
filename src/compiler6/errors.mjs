export class SourcePos {
  constructor(line, column, offset = 0, file = "<input>") {
    this.line = line;
    this.column = column;
    this.offset = offset;
    this.file = file;
  }
  toString() {
    return `${this.file}:${this.line}:${this.column}`;
  }
  static from(node) {
    if (!node) return new SourcePos(1, 1, 0);
    if (node instanceof SourcePos) return node;
    if (node.pos instanceof SourcePos) return node.pos;
    return new SourcePos(node.line ?? 1, node.column ?? 1, node.offset ?? 0, node.file);
  }
}

export class CompileError extends Error {
  constructor(message, pos, code = "compile") {
    const p = SourcePos.from(pos);
    super(`${p.toString()}: ${message}`);
    this.name = "CompileError";
    this.rawMessage = message;
    this.pos = p;
    this.line = p.line;
    this.column = p.column;
    this.code = code;
  }
}

export class LexError extends CompileError {
  constructor(message, pos) {
    super(message, pos, "lex");
    this.name = "LexError";
  }
}

export class ParseError extends CompileError {
  constructor(message, pos) {
    super(message, pos, "parse");
    this.name = "ParseError";
  }
}

export class TypeCheckError extends CompileError {
  constructor(message, pos) {
    super(message, pos, "type");
    this.name = "TypeCheckError";
  }
}

export class KRuntimeError extends Error {
  constructor(message, pos = null, kotlinType = "RuntimeException") {
    const p = pos ? SourcePos.from(pos) : null;
    super(p ? `${p.toString()}: ${message}` : message);
    this.name = "KRuntimeError";
    this.rawMessage = message;
    this.pos = p;
    this.line = p ? p.line : null;
    this.column = p ? p.column : null;
    this.kotlinType = kotlinType;
  }
}

export class CancellationException extends KRuntimeError {
  constructor(message = "Job was cancelled", pos = null) {
    super(message, pos, "CancellationException");
    this.name = "CancellationException";
    this.isCancellation = true;
  }
}

export class TimeoutCancellationException extends CancellationException {
  constructor(message = "Timed out", pos = null) {
    super(message, pos);
    this.name = "TimeoutCancellationException";
    this.kotlinType = "TimeoutCancellationException";
    this.isTimeout = true;
  }
}

export class DeadlockError extends KRuntimeError {
  constructor(message, pos = null) {
    super(message, pos, "DeadlockException");
    this.name = "DeadlockError";
  }
}

export function isCancellation(err) {
  return Boolean(err && (err.isCancellation || err instanceof CancellationException));
}

export function formatErrorWithSource(err, source) {
  if (!err || !source || !err.line) return String(err && err.message ? err.message : err);
  const lines = String(source).split("\n");
  const text = lines[err.line - 1] ?? "";
  const caret = " ".repeat(Math.max(0, (err.column ?? 1) - 1)) + "^";
  return `${err.message}\n  ${text}\n  ${caret}`;
}

export class ErrorBag {
  constructor(limit = 50) {
    this.errors = [];
    this.limit = limit;
  }
  add(err) {
    if (this.errors.length < this.limit) this.errors.push(err);
    return err;
  }
  addAt(message, pos, Klass = TypeCheckError) {
    return this.add(new Klass(message, pos));
  }
  get hasErrors() {
    return this.errors.length > 0;
  }
  throwIfAny(source = null) {
    if (!this.hasErrors) return;
    if (this.errors.length === 1) throw this.errors[0];
    const joined = this.errors.map((e) => formatErrorWithSource(e, source)).join("\n");
    const first = this.errors[0];
    const err = new CompileError(`${this.errors.length} errors:\n${joined}`, first.pos, first.code);
    err.errors = [...this.errors];
    throw err;
  }
}

export function assert(condition, message, pos = null) {
  if (!condition) throw new KRuntimeError(message, pos, "IllegalStateException");
}

export function kotlinException(typeName, message, pos = null) {
  const known = new Set([
    "IllegalArgumentException",
    "IllegalStateException",
    "NullPointerException",
    "IndexOutOfBoundsException",
    "NoSuchElementException",
    "ArithmeticException",
    "ClassCastException",
    "UnsupportedOperationException",
    "NumberFormatException",
    "ConcurrentModificationException",
  ]);
  const type = known.has(typeName) ? typeName : "RuntimeException";
  return new KRuntimeError(message ?? typeName, pos, type);
}
