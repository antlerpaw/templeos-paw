export class SipError extends Error {
  constructor(message, code = "sip-error") {
    super(message);
    this.name = "SipError";
    this.code = code;
  }
}
export class SipParseError extends SipError {
  constructor(message, line = null) {
    super(message, "parse-error");
    this.name = "SipParseError";
    this.line = line;
  }
}
export class SdpParseError extends SipError {
  constructor(message, line = null) {
    super(message, "sdp-parse-error");
    this.name = "SdpParseError";
    this.line = line;
  }
}
export class TransactionError extends SipError {
  constructor(message) {
    super(message, "transaction-error");
    this.name = "TransactionError";
  }
}
export class DialogError extends SipError {
  constructor(message) {
    super(message, "dialog-error");
    this.name = "DialogError";
  }
}
export function assert(condition, message) {
  if (!condition) throw new SipError(message, "assertion");
}
export function assertType(value, type, name) {
  if (typeof value !== type) {
    throw new TypeError(`${name} must be ${type}, got ${typeof value}`);
  }
}
export function requireFields(obj, fields, what = "object") {
  for (const field of fields) {
    if (obj[field] === undefined || obj[field] === null || obj[field] === "") {
      throw new SipError(`${what} missing required field: ${field}`, "missing-field");
    }
  }
  return obj;
}
