export class FtpError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "FtpError";
    this.code = options.code ?? null;
    this.reply = options.reply ?? null;
    this.command = options.command ?? null;
    this.cause = options.cause ?? null;
    this.transient = options.transient ?? false;
    this.permanent = options.permanent ?? false;
  }
  toJSON() {
    return {
      name: this.name,
      message: this.message,
      code: this.code,
      command: this.command,
      transient: this.transient,
      permanent: this.permanent,
    };
  }
}
export class FtpProtocolError extends FtpError {
  constructor(message, options = {}) {
    super(message, options);
    this.name = "FtpProtocolError";
    this.line = options.line ?? null;
  }
}
export class FtpReplyError extends FtpError {
  constructor(reply, command = null) {
    const code = reply ? reply.code : null;
    const text = reply ? reply.text : "no reply";
    super(`FTP ${code ?? "?"}: ${text}`, {
      code,
      reply,
      command,
      transient: code !== null && code >= 400 && code < 500,
      permanent: code !== null && code >= 500 && code < 600,
    });
    this.name = "FtpReplyError";
  }
}
export class FtpAuthError extends FtpReplyError {
  constructor(reply, command = null) {
    super(reply, command);
    this.name = "FtpAuthError";
  }
}
export class FtpTimeoutError extends FtpError {
  constructor(message, options = {}) {
    super(message, options);
    this.name = "FtpTimeoutError";
    this.timeoutMs = options.timeoutMs ?? null;
  }
}
export class FtpClosedError extends FtpError {
  constructor(message = "FTP connection closed", options = {}) {
    super(message, options);
    this.name = "FtpClosedError";
  }
}
export class VfsError extends FtpError {
  constructor(message, options = {}) {
    super(message, options);
    this.name = "VfsError";
    this.path = options.path ?? null;
    this.errno = options.errno ?? "EIO";
    this.ftpCode = options.ftpCode ?? 550;
  }
}
export function vfsNotFound(path) {
  return new VfsError(`No such file or directory: ${path}`, {
    path,
    errno: "ENOENT",
    ftpCode: 550,
  });
}
export function vfsNotDirectory(path) {
  return new VfsError(`Not a directory: ${path}`, {
    path,
    errno: "ENOTDIR",
    ftpCode: 550,
  });
}
export function vfsIsDirectory(path) {
  return new VfsError(`Is a directory: ${path}`, {
    path,
    errno: "EISDIR",
    ftpCode: 550,
  });
}
export function vfsExists(path) {
  return new VfsError(`File exists: ${path}`, {
    path,
    errno: "EEXIST",
    ftpCode: 550,
  });
}
export function vfsNotEmpty(path) {
  return new VfsError(`Directory not empty: ${path}`, {
    path,
    errno: "ENOTEMPTY",
    ftpCode: 550,
  });
}
export function vfsPermission(path) {
  return new VfsError(`Permission denied: ${path}`, {
    path,
    errno: "EACCES",
    ftpCode: 550,
  });
}
export function vfsQuota(path) {
  return new VfsError(`Storage allocation exceeded: ${path}`, {
    path,
    errno: "ENOSPC",
    ftpCode: 552,
  });
}
export function vfsInvalidName(path) {
  return new VfsError(`File name not allowed: ${path}`, {
    path,
    errno: "EINVAL",
    ftpCode: 553,
  });
}
export function assertReply(reply, codes, command = null) {
  const allowed = Array.isArray(codes) ? codes : [codes];
  if (!reply) {
    throw new FtpProtocolError("Missing FTP reply", { command });
  }
  if (!allowed.includes(reply.code)) {
    throw new FtpReplyError(reply, command);
  }
  return reply;
}
export function assertSuccess(reply, command = null) {
  if (!reply) {
    throw new FtpProtocolError("Missing FTP reply", { command });
  }
  if (reply.code < 200 || reply.code >= 300) {
    throw new FtpReplyError(reply, command);
  }
  return reply;
}
export function wrapError(error, message) {
  if (error instanceof FtpError) {
    return error;
  }
  const wrapped = new FtpError(message, { cause: error });
  wrapped.cause = error;
  return wrapped;
}
export function errorToReplyCode(error) {
  if (error instanceof VfsError) {
    return error.ftpCode;
  }
  if (error instanceof FtpReplyError && error.code) {
    return error.code;
  }
  if (error instanceof FtpProtocolError) {
    return 500;
  }
  return 451;
}
