export class PawError extends Error {
  constructor(message, code = 'paw-error', position = null) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.position = position;
    this.pawSmalltalkError = true;
  }
  format() {
    if (this.position && typeof this.position.line === 'number') {
      return `${this.name} at line ${this.position.line}, column ${this.position.column}: ${this.message}`;
    }
    return `${this.name}: ${this.message}`;
  }
  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      position: this.position,
    };
  }
  withPosition(position) {
    if (!this.position && position) {
      this.position = position;
    }
    return this;
  }
}
export class LexError extends PawError {
  constructor(message, position = null) {
    super(message, 'lex-error', position);
  }
}
export class ParseError extends PawError {
  constructor(message, position = null, expected = null, found = null) {
    super(message, 'parse-error', position);
    this.expected = expected;
    this.found = found;
  }
  format() {
    const base = super.format();
    if (this.expected) {
      return `${base} (expected ${this.expected}, found ${this.found ?? 'end of input'})`;
    }
    return base;
  }
}
export class CompileError extends PawError {
  constructor(message, position = null) {
    super(message, 'compile-error', position);
  }
}
export class VMError extends PawError {
  constructor(message, instructionIndex = null) {
    super(message, 'vm-error', null);
    this.instructionIndex = instructionIndex;
  }
}
export class PrimitiveError extends PawError {
  constructor(message, selector = null) {
    super(message, 'primitive-error', null);
    this.selector = selector;
  }
}
export class ArgumentError extends PawError {
  constructor(message, selector = null) {
    super(message, 'argument-error', null);
    this.selector = selector;
  }
}
export class UndefinedVariableError extends PawError {
  constructor(variableName, position = null) {
    super(`Undefined variable: ${variableName}`, 'undefined-variable', position);
    this.variableName = variableName;
  }
}
export class MessageNotUnderstoodError extends PawError {
  constructor(receiverDescription, selector) {
    super(`${receiverDescription} does not understand #${selector}`, 'message-not-understood', null);
    this.selector = selector;
    this.receiverDescription = receiverDescription;
  }
}
export class ReturnSignal extends Error {
  constructor(home, value) {
    super('non-local return');
    this.name = 'ReturnSignal';
    this.home = home;
    this.value = value;
    this.isReturnSignal = true;
  }
}
export class STSignal extends PawError {
  constructor(exceptionObject, message) {
    super(message, 'smalltalk-exception', null);
    this.exceptionObject = exceptionObject;
    this.isSTSignal = true;
  }
  get exceptionClassName() {
    const klass = this.exceptionObject && this.exceptionObject.klass;
    return klass ? klass.name : 'Exception';
  }
  format() {
    return `${this.exceptionClassName}: ${this.message}`;
  }
}
export class ResumeSignal extends Error {
  constructor(exceptionObject, value) {
    super('resume exception');
    this.name = 'ResumeSignal';
    this.exceptionObject = exceptionObject;
    this.value = value;
    this.isResumeSignal = true;
  }
}
export class RetrySignal extends Error {
  constructor(exceptionObject) {
    super('retry protected block');
    this.name = 'RetrySignal';
    this.exceptionObject = exceptionObject;
    this.isRetrySignal = true;
  }
}
export class PassSignal extends Error {
  constructor(originalSignal) {
    super('pass exception to outer handler');
    this.name = 'PassSignal';
    this.originalSignal = originalSignal;
    this.isPassSignal = true;
  }
}
export function isPawError(value) {
  return Boolean(value && value.pawSmalltalkError);
}
export function isControlSignal(value) {
  return Boolean(value && (value.isReturnSignal || value.isResumeSignal || value.isRetrySignal || value.isPassSignal || value.isHandlerReturnSignal));
}
export function describeError(error) {
  if (!error) {
    return 'unknown error';
  }
  if (typeof error.format === 'function') {
    return error.format();
  }
  if (error.message) {
    return `${error.name || 'Error'}: ${error.message}`;
  }
  return String(error);
}
export function wrapPrimitiveError(error, selector) {
  if (isControlSignal(error) || error instanceof STSignal) {
    return error;
  }
  if (isPawError(error)) {
    if (!error.selector && selector) {
      error.selector = selector;
    }
    return error;
  }
  const wrapped = new PrimitiveError(error && error.message ? error.message : String(error), selector);
  wrapped.cause = error;
  return wrapped;
}
export function assertCondition(condition, message, selector = null) {
  if (!condition) {
    throw new ArgumentError(message, selector);
  }
  return true;
}
export function positionFromOffset(source, offset) {
  const text = String(source ?? '');
  let line = 1;
  let column = 1;
  const limit = Math.min(offset, text.length);
  for (let index = 0; index < limit; index += 1) {
    if (text[index] === '\n') {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return { offset, line, column };
}
export function sourceSnippet(source, position, radius = 24) {
  const text = String(source ?? '');
  if (!position || typeof position.offset !== 'number') {
    return text.slice(0, radius * 2);
  }
  const start = Math.max(0, position.offset - radius);
  const end = Math.min(text.length, position.offset + radius);
  const before = text.slice(start, position.offset).replaceAll('\n', ' ');
  const after = text.slice(position.offset, end).replaceAll('\n', ' ');
  return `${before}^${after}`;
}
export const ERROR_CODES = Object.freeze([
  'paw-error',
  'lex-error',
  'parse-error',
  'compile-error',
  'vm-error',
  'primitive-error',
  'argument-error',
  'undefined-variable',
  'message-not-understood',
  'smalltalk-exception',
]);
export function errorCodeIsKnown(code) {
  return ERROR_CODES.includes(code);
}
export function collectErrorChain(error) {
  const chain = [];
  let current = error;
  const seen = new Set();
  while (current && !seen.has(current)) {
    seen.add(current);
    chain.push(describeError(current));
    current = current.cause;
  }
  return chain;
}
export class HandlerReturnSignal extends Error {
  constructor(exceptionObject, value) {
    super('return from exception handler');
    this.name = 'HandlerReturnSignal';
    this.exceptionObject = exceptionObject;
    this.value = value;
    this.isHandlerReturnSignal = true;
  }
}
