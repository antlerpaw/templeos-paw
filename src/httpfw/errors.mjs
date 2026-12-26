export const STATUS_MESSAGES = {
  100: "Continue",
  101: "Switching Protocols",
  102: "Processing",
  103: "Early Hints",
  200: "OK",
  201: "Created",
  202: "Accepted",
  203: "Non-Authoritative Information",
  204: "No Content",
  205: "Reset Content",
  206: "Partial Content",
  207: "Multi-Status",
  208: "Already Reported",
  226: "IM Used",
  300: "Multiple Choices",
  301: "Moved Permanently",
  302: "Found",
  303: "See Other",
  304: "Not Modified",
  305: "Use Proxy",
  307: "Temporary Redirect",
  308: "Permanent Redirect",
  400: "Bad Request",
  401: "Unauthorized",
  402: "Payment Required",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  406: "Not Acceptable",
  407: "Proxy Authentication Required",
  408: "Request Timeout",
  409: "Conflict",
  410: "Gone",
  411: "Length Required",
  412: "Precondition Failed",
  413: "Payload Too Large",
  414: "URI Too Long",
  415: "Unsupported Media Type",
  416: "Range Not Satisfiable",
  417: "Expectation Failed",
  418: "I'm a Teapot",
  421: "Misdirected Request",
  422: "Unprocessable Entity",
  423: "Locked",
  424: "Failed Dependency",
  425: "Too Early",
  426: "Upgrade Required",
  428: "Precondition Required",
  429: "Too Many Requests",
  431: "Request Header Fields Too Large",
  451: "Unavailable For Legal Reasons",
  500: "Internal Server Error",
  501: "Not Implemented",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
  505: "HTTP Version Not Supported",
  507: "Insufficient Storage",
  511: "Network Authentication Required",
};
export function statusMessage(code) {
  return STATUS_MESSAGES[code] || "Unknown Status";
}
export class HttpError extends Error {
  constructor(status = 500, message = "", options = {}) {
    super(message || statusMessage(status));
    this.name = this.constructor.name;
    this.status = status;
    this.statusCode = status;
    this.code = options.code || `HTTP_${status}`;
    this.details = options.details;
    this.headers = options.headers || {};
    this.expose = options.expose ?? status < 500;
    if (options.cause) this.cause = options.cause;
  }
  toJSON() {
    const body = {
      error: {
        status: this.status,
        code: this.code,
        message: this.expose ? this.message : statusMessage(this.status),
      },
    };
    if (this.details !== undefined && this.expose) body.error.details = this.details;
    return body;
  }
}
export class BadRequestError extends HttpError {
  constructor(message = "Bad Request", options = {}) {
    super(400, message, { code: "BAD_REQUEST", ...options });
  }
}
export class UnauthorizedError extends HttpError {
  constructor(message = "Unauthorized", options = {}) {
    super(401, message, { code: "UNAUTHORIZED", ...options });
  }
}
export class ForbiddenError extends HttpError {
  constructor(message = "Forbidden", options = {}) {
    super(403, message, { code: "FORBIDDEN", ...options });
  }
}
export class NotFoundError extends HttpError {
  constructor(message = "Not Found", options = {}) {
    super(404, message, { code: "NOT_FOUND", ...options });
  }
}
export class MethodNotAllowedError extends HttpError {
  constructor(allowed = [], message = "Method Not Allowed", options = {}) {
    const headers = { ...(options.headers || {}) };
    if (allowed.length) headers.allow = allowed.join(", ");
    super(405, message, { code: "METHOD_NOT_ALLOWED", ...options, headers });
    this.allowed = allowed;
  }
}
export class ConflictError extends HttpError {
  constructor(message = "Conflict", options = {}) {
    super(409, message, { code: "CONFLICT", ...options });
  }
}
export class PayloadTooLargeError extends HttpError {
  constructor(message = "Payload Too Large", options = {}) {
    super(413, message, { code: "PAYLOAD_TOO_LARGE", ...options });
  }
}
export class UnsupportedMediaTypeError extends HttpError {
  constructor(message = "Unsupported Media Type", options = {}) {
    super(415, message, { code: "UNSUPPORTED_MEDIA_TYPE", ...options });
  }
}
export class ValidationError extends HttpError {
  constructor(message = "Validation failed", fields = {}, options = {}) {
    super(422, message, { code: "VALIDATION_ERROR", details: { fields }, ...options });
    this.fields = fields;
  }
}
export class TooManyRequestsError extends HttpError {
  constructor(message = "Too Many Requests", options = {}) {
    super(429, message, { code: "TOO_MANY_REQUESTS", ...options });
    this.retryAfter = options.retryAfter;
    if (this.retryAfter !== undefined) this.headers["retry-after"] = String(this.retryAfter);
  }
}
export class InternalServerError extends HttpError {
  constructor(message = "Internal Server Error", options = {}) {
    super(500, message, { code: "INTERNAL_SERVER_ERROR", expose: false, ...options });
  }
}
export function isHttpError(value) {
  return value instanceof HttpError || (value && Number.isInteger(value.status) && value.status >= 400);
}
export function toHttpError(value) {
  if (value instanceof HttpError) return value;
  if (value && Number.isInteger(value.status)) {
    return new HttpError(value.status, value.message || "", {
      code: value.code,
      details: value.details,
      headers: value.headers,
      cause: value,
    });
  }
  if (value instanceof SyntaxError) return new BadRequestError(value.message, { cause: value });
  if (value instanceof TypeError) return new BadRequestError(value.message, { cause: value });
  return new InternalServerError("Internal Server Error", { cause: value });
}
export function assert(condition, status = 400, message = "", options = {}) {
  if (!condition) throw new HttpError(status, message, options);
  return true;
}
export function throwIf(condition, status = 400, message = "", options = {}) {
  if (condition) throw new HttpError(status, message, options);
  return false;
}
export function createErrorHandler(options = {}) {
  const exposeStack = options.exposeStack ?? false;
  const onError = options.onError || null;
  return async function errorHandler(ctx, error) {
    const httpError = toHttpError(error);
    if (onError) await onError(httpError, ctx);
    ctx.res.status(httpError.status);
    for (const [name, value] of Object.entries(httpError.headers || {})) ctx.res.set(name, value);
    const wantsHtml = ctx.req.accepts(["application/json", "text/html"]) === "text/html" && options.html;
    if (wantsHtml) {
      const message = httpError.expose ? httpError.message : statusMessage(httpError.status);
      ctx.res.html(`<!doctype html><title>${httpError.status}</title><h1>${httpError.status} ${statusMessage(httpError.status)}</h1><p>${message}</p>`);
      return ctx.res;
    }
    const payload = httpError.toJSON();
    if (exposeStack && error && error.stack) payload.error.stack = String(error.stack);
    if (ctx.state.requestId) payload.error.requestId = ctx.state.requestId;
    ctx.res.json(payload);
    return ctx.res;
  };
}
export async function withErrorBoundary(fn, ctx, handler = createErrorHandler()) {
  try {
    return await fn();
  } catch (error) {
    return handler(ctx, error);
  }
}
