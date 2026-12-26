export class SecurityError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "SecurityError";
    this.code = code;
    this.details = details;
  }
}
export function serr(code, message, details) {
  return new SecurityError(code, message, details);
}
export function isSecurityError(error, code) {
  if (!(error instanceof SecurityError)) return false;
  return code === undefined || error.code === code;
}
export function assertCondition(condition, code, message, details) {
  if (!condition) throw serr(code, message, details);
  return true;
}
export function assertString(value, field, { min = 0, max = 4096 } = {}) {
  if (typeof value !== "string") throw serr("EINVAL", `${field} must be a string`, { field });
  if (value.length < min) throw serr("EINVAL", `${field} is too short`, { field, min });
  if (value.length > max) throw serr("EINVAL", `${field} is too long`, { field, max });
  return value;
}
export function assertNonEmptyString(value, field, max = 4096) {
  assertString(value, field, { min: 1, max });
  if (value.trim().length === 0) throw serr("EINVAL", `${field} must not be blank`, { field });
  return value;
}
export function assertInteger(value, field, { min = -Infinity, max = Infinity } = {}) {
  if (!Number.isInteger(value)) throw serr("EINVAL", `${field} must be an integer`, { field, value });
  if (value < min) throw serr("EINVAL", `${field} must be >= ${min}`, { field, value, min });
  if (value > max) throw serr("EINVAL", `${field} must be <= ${max}`, { field, value, max });
  return value;
}
export function assertFiniteNumber(value, field, { min = -Infinity, max = Infinity } = {}) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw serr("EINVAL", `${field} must be a finite number`, { field, value });
  }
  if (value < min) throw serr("EINVAL", `${field} must be >= ${min}`, { field, value, min });
  if (value > max) throw serr("EINVAL", `${field} must be <= ${max}`, { field, value, max });
  return value;
}
export function assertOneOf(value, allowed, field) {
  if (!allowed.includes(value)) {
    throw serr("EINVAL", `${field} must be one of ${allowed.join(", ")}`, { field, value, allowed: [...allowed] });
  }
  return value;
}
export function assertArray(value, field, { min = 0, max = Infinity } = {}) {
  if (!Array.isArray(value)) throw serr("EINVAL", `${field} must be an array`, { field });
  if (value.length < min) throw serr("EINVAL", `${field} needs at least ${min} entries`, { field, min });
  if (value.length > max) throw serr("EINVAL", `${field} allows at most ${max} entries`, { field, max });
  return value;
}
export function assertPlainObject(value, field) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw serr("EINVAL", `${field} must be an object`, { field });
  }
  return value;
}
export function normalizeClock(now) {
  if (now === undefined || now === null) return () => Date.now();
  if (typeof now === "function") return () => Number(now());
  if (typeof now === "number") return () => now;
  throw serr("EINVAL", "clock must be a function or a fixed timestamp");
}
export function toIso(ms) {
  return new Date(ms).toISOString();
}
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
export function uniqueStrings(values) {
  const seen = new Set();
  const out = [];
  for (const value of values ?? []) {
    const text = String(value);
    if (seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}
export function safeJsonClone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}
export function redactObject(value, sensitiveKeys) {
  if (Array.isArray(value)) return value.map((entry) => redactObject(entry, sensitiveKeys));
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const [key, entry] of Object.entries(value)) {
    const lowered = key.toLowerCase();
    const sensitive = sensitiveKeys.some((needle) => lowered.includes(needle));
    out[key] = sensitive ? "[redacted]" : redactObject(entry, sensitiveKeys);
  }
  return out;
}
