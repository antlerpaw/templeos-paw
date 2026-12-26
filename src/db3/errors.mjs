export class GraphError extends Error {
  constructor(message, code = "GRAPH_ERROR", details = null) {
    super(message);
    this.name = "GraphError";
    this.code = code;
    this.details = details;
  }
  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      details: this.details,
    };
  }
}
export class NotFoundError extends GraphError {
  constructor(kind, id) {
    super(`${kind} not found: ${String(id)}`, "NOT_FOUND", { kind, id });
    this.name = "NotFoundError";
    this.kind = kind;
    this.id = id;
  }
}
export class DuplicateError extends GraphError {
  constructor(kind, id) {
    super(`${kind} already exists: ${String(id)}`, "DUPLICATE", { kind, id });
    this.name = "DuplicateError";
    this.kind = kind;
    this.id = id;
  }
}
export class ConstraintError extends GraphError {
  constructor(message, details = null) {
    super(message, "CONSTRAINT_VIOLATION", details);
    this.name = "ConstraintError";
  }
}
export class ValidationError extends GraphError {
  constructor(message, details = null) {
    super(message, "VALIDATION", details);
    this.name = "ValidationError";
  }
}
export class QuerySyntaxError extends GraphError {
  constructor(message, position = null, source = null) {
    super(message, "QUERY_SYNTAX", { position, source });
    this.name = "QuerySyntaxError";
    this.position = position;
    this.source = source;
  }
  format() {
    if (this.position === null || !this.source) {
      return this.message;
    }
    const before = this.source.slice(0, this.position);
    const line = before.split("\n").length;
    const column = this.position - before.lastIndexOf("\n");
    const lines = this.source.split("\n");
    const text = lines[line - 1] || "";
    const caret = " ".repeat(Math.max(0, column - 1)) + "^";
    return `${this.message} at line ${line}, column ${column}\n${text}\n${caret}`;
  }
}
export class QueryExecutionError extends GraphError {
  constructor(message, details = null) {
    super(message, "QUERY_EXECUTION", details);
    this.name = "QueryExecutionError";
  }
}
export class TransactionError extends GraphError {
  constructor(message, details = null) {
    super(message, "TRANSACTION", details);
    this.name = "TransactionError";
  }
}
export class WalError extends GraphError {
  constructor(message, details = null) {
    super(message, "WAL", details);
    this.name = "WalError";
  }
}
export class IndexError extends GraphError {
  constructor(message, details = null) {
    super(message, "INDEX", details);
    this.name = "IndexError";
  }
}
export function assert(condition, message, details = null) {
  if (!condition) {
    throw new ValidationError(message, details);
  }
  return true;
}
export function assertString(value, field) {
  if (typeof value !== "string" || value.length === 0) {
    throw new ValidationError(`${field} must be a non-empty string`, { field, value });
  }
  return value;
}
export function assertFiniteNumber(value, field) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ValidationError(`${field} must be a finite number`, { field, value });
  }
  return value;
}
