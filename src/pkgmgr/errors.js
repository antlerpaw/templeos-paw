export class PkgError extends Error {
  constructor(message, code = "PKG_ERROR", details = {}) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.details = details;
  }
  toJSON() {
    return { name: this.name, code: this.code, message: this.message, details: this.details };
  }
}
export class SemverError extends PkgError {
  constructor(message, details = {}) { super(message, "ESEMVER", details); }
}
export class RangeErrorPkg extends PkgError {
  constructor(message, details = {}) { super(message, "ERANGE", details); }
}
export class RegistryError extends PkgError {
  constructor(message, details = {}) { super(message, "EREGISTRY", details); }
}
export class ManifestError extends PkgError {
  constructor(message, details = {}) { super(message, "EMANIFEST", details); }
}
export class IntegrityError extends PkgError {
  constructor(message, details = {}) { super(message, "EINTEGRITY", details); }
}
export class LockfileError extends PkgError {
  constructor(message, details = {}) { super(message, "ELOCKFILE", details); }
}
export class WorkspaceError extends PkgError {
  constructor(message, details = {}) { super(message, "EWORKSPACE", details); }
}
export class CacheError extends PkgError {
  constructor(message, details = {}) { super(message, "ECACHE", details); }
}
export class AuditError extends PkgError {
  constructor(message, details = {}) { super(message, "EAUDIT", details); }
}
export class ConflictError extends PkgError {
  constructor(message, explanation = "", details = {}) {
    super(message, "ECONFLICT", details);
    this.explanation = explanation;
    this.derivation = details.derivation ?? null;
    this.incompatibilities = details.incompatibilities ?? [];
  }
  toString() {
    return this.explanation ? `${this.message}\n${this.explanation}` : this.message;
  }
}
export function assert(condition, ErrorClass, message, details) {
  if (!condition) throw new ErrorClass(message, details);
}
export function wrapError(err, ErrorClass, message) {
  if (err instanceof PkgError) return err;
  const wrapped = new ErrorClass(`${message}: ${err?.message ?? err}`);
  wrapped.cause = err;
  return wrapped;
}
