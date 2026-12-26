export function isOriginAllowed(origin, allowed) {
  if (!origin) return false;
  if (allowed === true || allowed === "*") return true;
  if (typeof allowed === "function") return Boolean(allowed(origin));
  if (allowed instanceof RegExp) return allowed.test(origin);
  if (Array.isArray(allowed)) {
    return allowed.some((entry) => isOriginAllowed(origin, entry));
  }
  return String(allowed) === origin;
}
export function resolveCorsOrigin(requestOrigin, options = {}) {
  const allowed = options.origin === undefined ? "*" : options.origin;
  const credentials = Boolean(options.credentials);
  if (!requestOrigin) return null;
  if (allowed === true) return requestOrigin;
  if (allowed === "*") return credentials ? requestOrigin : "*";
  if (isOriginAllowed(requestOrigin, allowed)) return requestOrigin;
  return null;
}
export function cors(options = {}) {
  const methods = options.methods || ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE", "OPTIONS"];
  const allowedHeaders = options.allowedHeaders || null;
  const exposedHeaders = options.exposedHeaders || null;
  const maxAge = options.maxAge;
  const credentials = Boolean(options.credentials);
  const preflightContinue = Boolean(options.preflightContinue);
  const optionsSuccessStatus = options.optionsSuccessStatus || 204;
  return async function corsMiddleware(ctx, next) {
    const requestOrigin = ctx.req.get("origin");
    const resolvedOrigin = resolveCorsOrigin(requestOrigin, options);
    const isPreflight = ctx.req.method === "OPTIONS" && Boolean(ctx.req.get("access-control-request-method"));
    if (resolvedOrigin) {
      ctx.res.set("access-control-allow-origin", resolvedOrigin);
      ctx.res.vary("Origin");
      if (credentials) ctx.res.set("access-control-allow-credentials", "true");
      if (exposedHeaders) {
        const value = Array.isArray(exposedHeaders) ? exposedHeaders.join(", ") : exposedHeaders;
        ctx.res.set("access-control-expose-headers", value);
      }
    }
    if (isPreflight) {
      ctx.res.vary("Access-Control-Request-Headers");
      ctx.res.vary("Access-Control-Request-Method");
      if (resolvedOrigin) {
        ctx.res.set("access-control-allow-methods", Array.isArray(methods) ? methods.join(", ") : methods);
        const requestedHeaders = ctx.req.get("access-control-request-headers");
        if (allowedHeaders) {
          const value = Array.isArray(allowedHeaders) ? allowedHeaders.join(", ") : allowedHeaders;
          ctx.res.set("access-control-allow-headers", value);
        } else if (requestedHeaders) {
          ctx.res.set("access-control-allow-headers", requestedHeaders);
        }
        if (maxAge !== undefined) ctx.res.set("access-control-max-age", String(maxAge));
        if (options.privateNetwork && ctx.req.get("access-control-request-private-network") === "true") {
          ctx.res.set("access-control-allow-private-network", "true");
        }
      }
      if (!preflightContinue) {
        ctx.res.status(optionsSuccessStatus);
        ctx.res.set("content-length", "0");
        ctx.res.body = new Uint8Array(0);
        ctx.res.finished = true;
        return undefined;
      }
    }
    await next();
    return undefined;
  };
}
export function corsHeadersFor(origin, options = {}) {
  const resolved = resolveCorsOrigin(origin, options);
  if (!resolved) return {};
  const headers = { "access-control-allow-origin": resolved, vary: "Origin" };
  if (options.credentials) headers["access-control-allow-credentials"] = "true";
  if (options.exposedHeaders) {
    headers["access-control-expose-headers"] = Array.isArray(options.exposedHeaders)
      ? options.exposedHeaders.join(", ")
      : options.exposedHeaders;
  }
  return headers;
}
export function isCorsRequest(request) {
  return Boolean(request.get("origin"));
}
export function isPreflightRequest(request) {
  return request.method === "OPTIONS" && Boolean(request.get("access-control-request-method"));
}
