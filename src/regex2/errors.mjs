// Error types for the regex2 engine.
//
// Syntax errors carry the pattern and the offset at which parsing failed so
// callers can render a caret diagnostic. Limit errors are thrown when the
// backtracking VM exceeds its step budget, which is how catastrophic
// backtracking (for example /(a+)+$/ against a long non-matching string) is
// reported instead of hanging forever.

export class Regex2SyntaxError extends SyntaxError {
  constructor(message, pattern, position) {
    super(formatSyntaxMessage(message, pattern, position));
    this.name = "Regex2SyntaxError";
    this.pattern = pattern;
    this.position = position;
    this.detail = message;
  }

  format() {
    return formatSyntaxDiagnostic(this.detail, this.pattern, this.position);
  }
}

export class Regex2LimitError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "Regex2LimitError";
    this.pattern = details.pattern ?? null;
    this.steps = details.steps ?? null;
    this.maxSteps = details.maxSteps ?? null;
    this.inputLength = details.inputLength ?? null;
  }
}

export class Regex2CompileError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "Regex2CompileError";
    this.pattern = details.pattern ?? null;
    this.position = details.position ?? null;
  }
}

export function formatSyntaxMessage(message, pattern, position) {
  if (typeof pattern !== "string") {
    return `Invalid regular expression: ${message}`;
  }
  const where = Number.isInteger(position) ? ` at position ${position}` : "";
  return `Invalid regular expression: /${pattern}/${where}: ${message}`;
}

export function formatSyntaxDiagnostic(message, pattern, position) {
  const header = formatSyntaxMessage(message, pattern, position);
  if (typeof pattern !== "string" || !Number.isInteger(position)) {
    return header;
  }
  const clamped = Math.max(0, Math.min(position, pattern.length));
  const caretLine = `${" ".repeat(clamped + 1)}^`;
  return `${header}\n /${pattern}/\n ${caretLine}`;
}

export function syntaxError(message, pattern, position) {
  return new Regex2SyntaxError(message, pattern, position);
}

export function limitError(pattern, steps, maxSteps, inputLength) {
  const message =
    `regex2 step limit exceeded (${steps} steps, limit ${maxSteps}) ` +
    `for /${pattern}/ against input of length ${inputLength}; ` +
    "this usually indicates catastrophic backtracking";
  return new Regex2LimitError(message, {
    pattern,
    steps,
    maxSteps,
    inputLength,
  });
}

export function assertString(value, what) {
  if (typeof value !== "string") {
    throw new TypeError(`${what} must be a string, got ${describeValue(value)}`);
  }
  return value;
}

export function assertFiniteNumber(value, what) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${what} must be a finite number, got ${describeValue(value)}`);
  }
  return value;
}

export function describeValue(value) {
  if (value === null) {
    return "null";
  }
  if (value === undefined) {
    return "undefined";
  }
  if (Array.isArray(value)) {
    return "array";
  }
  return typeof value;
}

export function isLimitError(error) {
  return error instanceof Regex2LimitError;
}

export function isSyntaxError(error) {
  return error instanceof Regex2SyntaxError;
}
