export class GraphError extends Error {
  constructor(message, code = "GRAPH_ERROR", details = {}) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.details = details;
    this.timestamp = Date.now();
  }
  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      details: this.details,
      timestamp: this.timestamp,
    };
  }
  withDetail(key, value) {
    this.details = { ...this.details, [key]: value };
    return this;
  }
  is(code) {
    return this.code === code;
  }
}
export class ValidationError extends GraphError {
  constructor(message, details = {}) {
    super(message, "VALIDATION", details);
  }
}
export class NotFoundError extends GraphError {
  constructor(kind, id) {
    super(`${kind} not found: ${String(id)}`, "NOT_FOUND", { kind, id });
    this.kind = kind;
    this.id = id;
  }
}
export class DuplicateError extends GraphError {
  constructor(kind, id) {
    super(`${kind} already exists: ${String(id)}`, "DUPLICATE", { kind, id });
    this.kind = kind;
    this.id = id;
  }
}
export class ConstraintError extends GraphError {
  constructor(message, details = {}) {
    super(message, "CONSTRAINT", details);
  }
}
export class UniqueViolationError extends ConstraintError {
  constructor(label, key, value, existingId) {
    super(
      `unique constraint violated for ${label}.${key} = ${JSON.stringify(value)}`,
      { label, key, value, existingId },
    );
    this.code = "UNIQUE_VIOLATION";
    this.label = label;
    this.key = key;
    this.value = value;
    this.existingId = existingId;
  }
}
export class QuerySyntaxError extends GraphError {
  constructor(message, position = -1, source = "") {
    super(message, "QUERY_SYNTAX", { position });
    this.position = position;
    this.source = source;
  }
  snippet() {
    if (this.position < 0 || !this.source) {
      return "";
    }
    const start = Math.max(0, this.position - 20);
    const end = Math.min(this.source.length, this.position + 20);
    const caret = " ".repeat(this.position - start) + "^";
    return this.source.slice(start, end) + "\n" + caret;
  }
}
export class QueryExecutionError extends GraphError {
  constructor(message, details = {}) {
    super(message, "QUERY_EXECUTION", details);
  }
}
export class TransactionError extends GraphError {
  constructor(message, details = {}) {
    super(message, "TRANSACTION", details);
  }
}
export class TransactionConflictError extends TransactionError {
  constructor(txId, expectedVersion, actualVersion) {
    super(
      `transaction ${txId} conflict: expected version ${expectedVersion}, found ${actualVersion}`,
      { txId, expectedVersion, actualVersion },
    );
    this.code = "TX_CONFLICT";
  }
}
export class WalError extends GraphError {
  constructor(message, details = {}) {
    super(message, "WAL", details);
  }
}
export class SnapshotError extends GraphError {
  constructor(message, details = {}) {
    super(message, "SNAPSHOT", details);
  }
}
export class IndexError extends GraphError {
  constructor(message, details = {}) {
    super(message, "INDEX", details);
  }
}
export function assert(condition, message, details = {}) {
  if (!condition) {
    throw new ValidationError(message, details);
  }
}
export function assertType(value, expected, name) {
  const actual = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (actual !== expected) {
    throw new ValidationError(`${name} must be ${expected}, got ${actual}`, {
      name,
      expected,
      actual,
    });
  }
  return value;
}
export function assertNonEmptyString(value, name) {
  if (typeof value !== "string" || value.length === 0) {
    throw new ValidationError(`${name} must be a non-empty string`, { name, value });
  }
  return value;
}
export function assertFiniteNumber(value, name) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ValidationError(`${name} must be a finite number`, { name, value });
  }
  return value;
}
export function assertInteger(value, name) {
  if (!Number.isInteger(value)) {
    throw new ValidationError(`${name} must be an integer`, { name, value });
  }
  return value;
}
export function assertNonNegativeInteger(value, name) {
  assertInteger(value, name);
  if (value < 0) {
    throw new ValidationError(`${name} must be >= 0`, { name, value });
  }
  return value;
}
export function assertArray(value, name) {
  if (!Array.isArray(value)) {
    throw new ValidationError(`${name} must be an array`, { name });
  }
  return value;
}
export function assertPlainObject(value, name) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ValidationError(`${name} must be a plain object`, { name });
  }
  return value;
}
export function isGraphError(error) {
  return error instanceof GraphError;
}
export function errorCode(error) {
  if (error instanceof GraphError) {
    return error.code;
  }
  return "UNKNOWN";
}
export function wrapError(error, message) {
  if (error instanceof GraphError) {
    return error;
  }
  const wrapped = new GraphError(message, "WRAPPED", {
    cause: error instanceof Error ? error.message : String(error),
  });
  wrapped.cause = error;
  return wrapped;
}
export const ERROR_CODES = Object.freeze([
  "GRAPH_ERROR",
  "VALIDATION",
  "NOT_FOUND",
  "DUPLICATE",
  "CONSTRAINT",
  "UNIQUE_VIOLATION",
  "QUERY_SYNTAX",
  "QUERY_EXECUTION",
  "TRANSACTION",
  "TX_CONFLICT",
  "WAL",
  "SNAPSHOT",
  "INDEX",
  "WRAPPED",
  "UNKNOWN",
]);
export function isKnownErrorCode(code) {
  return ERROR_CODES.includes(code);
}
