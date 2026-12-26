export class PawError extends Error {
  constructor(message, pos = null, kind = 'error') {
    super(message);
    this.name = 'PawError';
    this.pos = pos;
    this.kind = kind;
    this.source = null;
  }
  withSource(source) {
    if (this.source === null) {
      this.source = source;
    }
    return this;
  }
  format() {
    const head = this.pos
      ? `${this.kind} at ${this.pos.line}:${this.pos.col}: ${this.message}`
      : `${this.kind}: ${this.message}`;
    if (!this.pos || typeof this.source !== 'string') {
      return head;
    }
    const lines = this.source.split('\n');
    const text = lines[this.pos.line - 1];
    if (text === undefined) {
      return head;
    }
    const caret = ' '.repeat(Math.max(0, this.pos.col - 1)) + '^';
    return `${head}\n  ${text}\n  ${caret}`;
  }
}
export class LexError extends PawError {
  constructor(message, pos) {
    super(message, pos, 'lex error');
    this.name = 'LexError';
  }
}
export class ParseError extends PawError {
  constructor(message, pos) {
    super(message, pos, 'parse error');
    this.name = 'ParseError';
  }
}
export class TypeErrorPaw extends PawError {
  constructor(message, pos) {
    super(message, pos, 'type error');
    this.name = 'TypeErrorPaw';
  }
}
export class RuntimeErrorPaw extends PawError {
  constructor(message, pos) {
    super(message, pos, 'runtime error');
    this.name = 'RuntimeErrorPaw';
  }
}
export class MatchError extends RuntimeErrorPaw {
  constructor(message, pos) {
    super(message, pos);
    this.kind = 'match error';
    this.name = 'MatchError';
  }
}
export function posOf(node) {
  if (!node) {
    return null;
  }
  if (node.pos) {
    return node.pos;
  }
  return null;
}
export function mergePos(a, b) {
  if (a && a.pos) {
    return a.pos;
  }
  if (b && b.pos) {
    return b.pos;
  }
  return null;
}
export function assert(condition, message, pos = null) {
  if (!condition) {
    throw new PawError(message, pos, 'internal error');
  }
}
export function unreachable(what, pos = null) {
  throw new PawError(`unreachable: ${what}`, pos, 'internal error');
}
export function wrapError(error, source) {
  if (error instanceof PawError) {
    return error.withSource(source);
  }
  const wrapped = new PawError(String(error && error.message ? error.message : error));
  wrapped.cause = error;
  return wrapped.withSource(source);
}
export function isPawError(error) {
  return error instanceof PawError;
}
export function errorMessage(error) {
  if (error instanceof PawError) {
    return error.format();
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
export const ERROR_KINDS = Object.freeze([
  'lex error',
  'parse error',
  'type error',
  'runtime error',
  'match error',
]);
export function makePos(line, col, offset) {
  return Object.freeze({ line, col, offset });
}
export function comparePos(a, b) {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  if (a.line !== b.line) return a.line - b.line;
  return a.col - b.col;
}
export function posToString(pos) {
  if (!pos) return '<no position>';
  return `${pos.line}:${pos.col}`;
}
