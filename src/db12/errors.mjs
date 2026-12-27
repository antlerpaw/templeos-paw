export class StreamError extends Error {
  constructor(message, code = "STREAM_ERROR", details = undefined) {
    super(message);
    this.name = "StreamError";
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
    Error.captureStackTrace?.(this, StreamError);
  }
  toJSON() {
    const out = { name: this.name, code: this.code, message: this.message };
    if (this.details !== undefined) out.details = this.details;
    return out;
  }
}
export class ValidationError extends StreamError {
  constructor(message, details) {
    super(message, "VALIDATION", details);
    this.name = "ValidationError";
  }
}
export class LateDataError extends StreamError {
  constructor(message, details) {
    super(message, "LATE_DATA", details);
    this.name = "LateDataError";
  }
}
export class BackpressureError extends StreamError {
  constructor(message, details) {
    super(message, "BACKPRESSURE", details);
    this.name = "BackpressureError";
  }
}
export class StateError extends StreamError {
  constructor(message, details) {
    super(message, "STATE", details);
    this.name = "StateError";
  }
}
export class QueryError extends StreamError {
  constructor(message, details) {
    super(message, "QUERY", details);
    this.name = "QueryError";
  }
}
export class CheckpointError extends StreamError {
  constructor(message, details) {
    super(message, "CHECKPOINT", details);
    this.name = "CheckpointError";
  }
}
export class DuplicateEventError extends StreamError {
  constructor(message, details) {
    super(message, "DUPLICATE_EVENT", details);
    this.name = "DuplicateEventError";
  }
}
export function assert(condition, message, details) {
  if (!condition) {
    throw new ValidationError(message, details);
  }
  return true;
}
export function assertFiniteNumber(value, name) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ValidationError(`${name} must be a finite number`, { value });
  }
  return value;
}
export function assertNonNegative(value, name) {
  assertFiniteNumber(value, name);
  if (value < 0) {
    throw new ValidationError(`${name} must be >= 0`, { value });
  }
  return value;
}
export function assertPositive(value, name) {
  assertFiniteNumber(value, name);
  if (value <= 0) {
    throw new ValidationError(`${name} must be > 0`, { value });
  }
  return value;
}
export function assertString(value, name) {
  if (typeof value !== "string" || value.length === 0) {
    throw new ValidationError(`${name} must be a non-empty string`, { value });
  }
  return value;
}
export function assertFunction(value, name) {
  if (typeof value !== "function") {
    throw new ValidationError(`${name} must be a function`, { value: typeof value });
  }
  return value;
}
export function assertArray(value, name) {
  if (!Array.isArray(value)) {
    throw new ValidationError(`${name} must be an array`, { value: typeof value });
  }
  return value;
}
export function assertPlainObject(value, name) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ValidationError(`${name} must be a plain object`, { value });
  }
  return value;
}
export function wrapError(error, code, context) {
  if (error instanceof StreamError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  const wrapped = new StreamError(`${context}: ${message}`, code);
  wrapped.cause = error;
  return wrapped;
}
export const ErrorCodes = Object.freeze({
  VALIDATION: "VALIDATION",
  LATE_DATA: "LATE_DATA",
  BACKPRESSURE: "BACKPRESSURE",
  STATE: "STATE",
  QUERY: "QUERY",
  CHECKPOINT: "CHECKPOINT",
  DUPLICATE_EVENT: "DUPLICATE_EVENT",
  STREAM_ERROR: "STREAM_ERROR",
});
