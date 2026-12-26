import { randomId, uuid } from "./crypto.mjs";
import { HttpError } from "./errors.mjs";
import { clientIp, requestIdFrom } from "./request.mjs";
export function requestId(options = {}) {
  const header = options.header || "x-request-id";
  const generator = options.generator || (() => uuid());
  return async function requestIdMiddleware(ctx, next) {
    const incoming = options.trustIncoming === false ? null : requestIdFrom(ctx.req);
    const id = incoming || generator();
    ctx.state.requestId = id;
    ctx.req.state.requestId = id;
    ctx.res.set(header, id);
    await next();
    ctx.res.set(header, id);
  };
}
export function logger(options = {}) {
  const sink = options.sink || ((entry) => {
    if (options.console) console.log(JSON.stringify(entry));
  });
  const now = options.now || (() => Date.now());
  const entries = options.entries || null;
  const middleware = async function loggerMiddleware(ctx, next) {
    const started = now();
    let error = null;
    try {
      await next();
    } catch (caught) {
      error = caught;
      throw caught;
    } finally {
      const entry = {
        method: ctx.req.method,
        path: ctx.req.path,
        status: ctx.res.statusCode,
        durationMs: now() - started,
        requestId: ctx.state.requestId || null,
        ip: clientIp(ctx.req, options.trustProxy),
        userAgent: ctx.req.userAgent,
        contentLength: ctx.res.body ? ctx.res.body.length : 0,
        error: error ? error.message : null,
      };
      if (entries) entries.push(entry);
      if (!options.skip || !options.skip(ctx, entry)) sink(entry, ctx);
    }
  };
  middleware.entries = entries;
  return middleware;
}
export function securityHeaders(options = {}) {
  const headers = {
    "x-content-type-options": "nosniff",
    "x-frame-options": options.frameOptions || "SAMEORIGIN",
    "referrer-policy": options.referrerPolicy || "no-referrer",
    "x-xss-protection": "0",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
    "permissions-policy": options.permissionsPolicy || "camera=(), microphone=(), geolocation=()",
  };
  if (options.contentSecurityPolicy) headers["content-security-policy"] = options.contentSecurityPolicy;
  if (options.hsts) {
    headers["strict-transport-security"] = typeof options.hsts === "string"
      ? options.hsts
      : "max-age=31536000; includeSubDomains";
  }
  if (options.headers) Object.assign(headers, options.headers);
  return async function securityHeadersMiddleware(ctx, next) {
    for (const [name, value] of Object.entries(headers)) {
      if (value !== false && value !== null) ctx.res.set(name, value);
    }
    await next();
    for (const [name, value] of Object.entries(headers)) {
      if (value !== false && value !== null && !ctx.res.has(name)) ctx.res.set(name, value);
    }
  };
}
export function methodOverride(options = {}) {
  const header = options.header || "x-http-method-override";
  const field = options.field || "_method";
  const allowed = new Set((options.allowed || ["PUT", "PATCH", "DELETE"]).map((item) => item.toUpperCase()));
  return async function methodOverrideMiddleware(ctx, next) {
    if (ctx.req.method === "POST") {
      const candidate = ctx.req.get(header) || ctx.req.query[field] || (ctx.req.body && ctx.req.body[field]);
      if (candidate && allowed.has(String(candidate).toUpperCase())) {
        ctx.req.originalMethod = ctx.req.method;
        ctx.req.method = String(candidate).toUpperCase();
        ctx.state.methodOverride = ctx.req.method;
      }
    }
    await next();
  };
}
export function timeout(options = {}) {
  const ms = typeof options === "number" ? options : options.ms || 30000;
  return async function timeoutMiddleware(ctx, next) {
    let timer = null;
    const deadline = new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new HttpError(504, "Gateway Timeout", { code: "REQUEST_TIMEOUT" })), ms);
      if (timer && typeof timer.unref === "function") timer.unref();
    });
    try {
      await Promise.race([next(), deadline]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}
export function trailingSlash(options = {}) {
  const mode = options.mode || "remove";
  return async function trailingSlashMiddleware(ctx, next) {
    const path = ctx.req.path;
    if (path.length > 1 && mode === "remove" && path.endsWith("/")) {
      const query = ctx.req.queryString ? `?${ctx.req.queryString}` : "";
      ctx.res.redirect(`${path.slice(0, -1)}${query}`, options.status || 308);
      return;
    }
    if (path.length > 1 && mode === "add" && !path.endsWith("/") && !path.split("/").pop().includes(".")) {
      const query = ctx.req.queryString ? `?${ctx.req.queryString}` : "";
      ctx.res.redirect(`${path}/${query}`, options.status || 308);
      return;
    }
    await next();
  };
}
export function healthCheck(options = {}) {
  const path = options.path || "/health";
  const checks = options.checks || {};
  return async function healthCheckMiddleware(ctx, next) {
    if (ctx.req.path !== path) return next();
    const results = {};
    let healthy = true;
    for (const [name, check] of Object.entries(checks)) {
      try {
        const value = await check(ctx);
        results[name] = value === false ? "fail" : "ok";
        if (value === false) healthy = false;
      } catch (error) {
        results[name] = `fail: ${error.message}`;
        healthy = false;
      }
    }
    ctx.res.status(healthy ? 200 : 503).json({
      status: healthy ? "ok" : "error",
      uptime: options.startedAt ? Date.now() - options.startedAt : undefined,
      checks: results,
      timestamp: new Date().toISOString(),
    });
    return undefined;
  };
}
export function conditionalGet() {
  return async function conditionalGetMiddleware(ctx, next) {
    await next();
    if (ctx.req.method !== "GET" && ctx.req.method !== "HEAD") return;
    if (ctx.res.statusCode !== 200) return;
    const etag = ctx.res.get("etag");
    const ifNoneMatch = ctx.req.get("if-none-match");
    if (etag && ifNoneMatch) {
      const candidates = String(ifNoneMatch).split(",").map((part) => part.trim().replace(/^W\//, ""));
      if (candidates.includes("*") || candidates.includes(String(etag).replace(/^W\//, ""))) {
        ctx.res.status(304);
        ctx.res.body = new Uint8Array(0);
        ctx.res.remove("content-length");
        ctx.res.finished = true;
      }
    }
  };
}
export function etagMiddleware(options = {}) {
  return async function etagMiddlewareFn(ctx, next) {
    await next();
    if (ctx.res.body && ctx.res.body.length && !ctx.res.has("etag") && ctx.res.statusCode === 200) {
      ctx.res.etag(ctx.res.body, options.weak ?? true);
    }
  };
}
export function responseTime(options = {}) {
  const header = options.header || "x-response-time";
  const now = options.now || (() => Date.now());
  return async function responseTimeMiddleware(ctx, next) {
    const started = now();
    await next();
    const duration = now() - started;
    ctx.state.responseTimeMs = duration;
    ctx.res.set(header, `${duration}ms`);
  };
}
export function bodySizeGuard(options = {}) {
  const max = options.max || 1024 * 1024;
  return async function bodySizeGuardMiddleware(ctx, next) {
    if (ctx.req.rawBody.length > max) {
      throw new HttpError(413, "Payload Too Large", { code: "PAYLOAD_TOO_LARGE" });
    }
    await next();
  };
}
export function queryParser() {
  return async function queryParserMiddleware(ctx, next) {
    ctx.query = ctx.req.query;
    await next();
  };
}
export function stateMiddleware(initial = {}) {
  return async function stateMiddlewareFn(ctx, next) {
    Object.assign(ctx.state, typeof initial === "function" ? initial(ctx) : initial);
    await next();
  };
}
export function poweredBy(value = "httpfw") {
  return async function poweredByMiddleware(ctx, next) {
    if (value) ctx.res.set("x-powered-by", value);
    await next();
    if (value) ctx.res.set("x-powered-by", value);
  };
}
export function noCacheMiddleware() {
  return async function noCacheMiddlewareFn(ctx, next) {
    ctx.res.noCache();
    await next();
    ctx.res.noCache();
  };
}
export function cacheControlMiddleware(value) {
  return async function cacheControlMiddlewareFn(ctx, next) {
    await next();
    if (ctx.req.method === "GET" && ctx.res.statusCode === 200 && !ctx.res.has("cache-control")) {
      ctx.res.set("cache-control", value);
    }
  };
}
export function nonceMiddleware() {
  return async function nonceMiddlewareFn(ctx, next) {
    ctx.state.nonce = randomId(16);
    await next();
  };
}
export function composeMiddleware(middlewares) {
  const stack = [...middlewares];
  return async function composedMiddleware(ctx, next) {
    let index = -1;
    async function dispatch(position) {
      if (position <= index) throw new Error("next() called multiple times");
      index = position;
      const fn = position === stack.length ? next : stack[position];
      if (!fn) return undefined;
      return fn(ctx, () => dispatch(position + 1));
    }
    return dispatch(0);
  };
}
