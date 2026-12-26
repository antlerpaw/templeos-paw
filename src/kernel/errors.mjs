// Kernel error taxonomy: every failure crossing a syscall boundary carries a
// stable errno-style code so callers never have to parse message text.
export const ERRNO = Object.freeze({
  EPERM: 1, ENOENT: 2, ESRCH: 3, EINTR: 4, EIO: 5, ENXIO: 6, E2BIG: 7,
  ENOEXEC: 8, EBADF: 9, ECHILD: 10, EAGAIN: 11, ENOMEM: 12, EACCES: 13,
  EFAULT: 14, EBUSY: 16, EEXIST: 17, EXDEV: 18, ENODEV: 19, ENOTDIR: 20,
  EISDIR: 21, EINVAL: 22, ENFILE: 23, EMFILE: 24, EFBIG: 27, ENOSPC: 28,
  ESPIPE: 29, EROFS: 30, EMLINK: 31, EPIPE: 32, ERANGE: 34, ENAMETOOLONG: 36,
  ENOSYS: 38, ENOTEMPTY: 39, ELOOP: 40, ENOMSG: 42, EIDRM: 43, EOVERFLOW: 75,
  EILSEQ: 84, ENOTSOCK: 88, EMSGSIZE: 90, ENOBUFS: 105, EISCONN: 106,
  ENOTCONN: 107, ETIMEDOUT: 110, ECONNREFUSED: 111, EALREADY: 114,
  EINPROGRESS: 115, ESTALE: 116, EDQUOT: 122, ECANCELED: 125,
});
const MESSAGES = Object.freeze({
  EPERM: "operation not permitted", ENOENT: "no such file or directory",
  ESRCH: "no such process", EINTR: "interrupted system call",
  EIO: "input/output error", ENXIO: "no such device or address",
  E2BIG: "argument list too long", ENOEXEC: "exec format error",
  EBADF: "bad file descriptor", ECHILD: "no child processes",
  EAGAIN: "resource temporarily unavailable", ENOMEM: "out of memory",
  EACCES: "permission denied", EFAULT: "bad address", EBUSY: "device busy",
  EEXIST: "file exists", EXDEV: "cross-device link", ENODEV: "no such device",
  ENOTDIR: "not a directory", EISDIR: "is a directory",
  EINVAL: "invalid argument", ENFILE: "too many open files in system",
  EMFILE: "too many open files", EFBIG: "file too large",
  ENOSPC: "no space left on device", ESPIPE: "illegal seek",
  EROFS: "read-only file system", EMLINK: "too many links",
  EPIPE: "broken pipe", ERANGE: "result out of range",
  ENAMETOOLONG: "file name too long", ENOSYS: "function not implemented",
  ENOTEMPTY: "directory not empty", ELOOP: "too many levels of symbolic links",
  ENOMSG: "no message of desired type", EIDRM: "identifier removed",
  EOVERFLOW: "value too large for data type", EILSEQ: "illegal byte sequence",
  ENOTSOCK: "socket operation on non-socket", EMSGSIZE: "message too long",
  ENOBUFS: "no buffer space available", EISCONN: "already connected",
  ENOTCONN: "not connected", ETIMEDOUT: "connection timed out",
  ECONNREFUSED: "connection refused", EALREADY: "already in progress",
  EINPROGRESS: "operation in progress", ESTALE: "stale file handle",
  EDQUOT: "disk quota exceeded", ECANCELED: "operation canceled",
});
export class KernelError extends Error {
  constructor(code, detail = "", context = undefined) {
    if (!(code in ERRNO)) throw new TypeError(`unknown kernel error code: ${code}`);
    super(detail ? `${code}: ${MESSAGES[code]}: ${detail}` : `${code}: ${MESSAGES[code]}`);
    this.name = "KernelError";
    this.code = code;
    this.errno = ERRNO[code];
    this.detail = detail;
    if (context !== undefined) this.context = context;
  }
  toJSON() {
    return { name: this.name, code: this.code, errno: this.errno, message: this.message, detail: this.detail };
  }
  static fromJSON(obj) {
    if (!obj || typeof obj !== "object" || !(obj.code in ERRNO)) return new KernelError("EIO", "corrupt serialized error");
    return new KernelError(obj.code, obj.detail ?? "");
  }
  is(code) { return this.code === code; }
}
export function kerr(code, detail = "", context = undefined) {
  return new KernelError(code, detail, context);
}
export function throwIf(condition, code, detail = "") {
  if (condition) throw new KernelError(code, detail);
}
export function assertDefined(value, code, detail) {
  if (value === undefined || value === null) throw new KernelError(code, detail);
  return value;
}
export function assertInteger(value, name, { min = -Infinity, max = Infinity } = {}) {
  if (!Number.isInteger(value)) throw new KernelError("EINVAL", `${name} must be an integer, got ${value}`);
  if (value < min) throw new KernelError("ERANGE", `${name}=${value} below minimum ${min}`);
  if (value > max) throw new KernelError("ERANGE", `${name}=${value} above maximum ${max}`);
  return value;
}
export function assertNonEmptyString(value, name, maxLength = 4096) {
  if (typeof value !== "string" || value.length === 0) throw new KernelError("EINVAL", `${name} must be a non-empty string`);
  if (value.length > maxLength) throw new KernelError("ENAMETOOLONG", `${name} exceeds ${maxLength} chars`);
  if (value.includes("\0")) throw new KernelError("EINVAL", `${name} contains NUL`);
  return value;
}
export function assertOneOf(value, allowed, name) {
  if (!allowed.includes(value)) throw new KernelError("EINVAL", `${name}=${JSON.stringify(value)} not in [${allowed.join(", ")}]`);
  return value;
}
// Convert a thrown value into a syscall-style result object; non-kernel
// errors are rethrown because they indicate bugs, not expected failures.
export function syscallResult(fn) {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    if (e instanceof KernelError) return { ok: false, error: e.toJSON() };
    throw e;
  }
}
export async function syscallResultAsync(fn) {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    if (e instanceof KernelError) return { ok: false, error: e.toJSON() };
    throw e;
  }
}
export function errnoName(errno) {
  for (const [name, num] of Object.entries(ERRNO)) if (num === errno) return name;
  return null;
}
export function strerror(codeOrErrno) {
  const code = typeof codeOrErrno === "number" ? errnoName(codeOrErrno) : codeOrErrno;
  return code && MESSAGES[code] ? MESSAGES[code] : "unknown error";
}
export function isRetryable(error) {
  return error instanceof KernelError && ["EAGAIN", "EINTR", "EBUSY", "ETIMEDOUT"].includes(error.code);
}
export function wrapError(error, code, detail) {
  if (error instanceof KernelError) return error;
  const wrapped = new KernelError(code, detail ? `${detail} (${error?.message ?? error})` : String(error?.message ?? error));
  wrapped.cause = error;
  return wrapped;
}
