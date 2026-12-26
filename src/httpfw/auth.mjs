import { base64Decode, timingSafeEqual, verifyPassword } from "./crypto.mjs";
import { ForbiddenError, UnauthorizedError } from "./errors.mjs";
import { toText } from "./utils.mjs";
export function parseBasicAuth(header) {
  if (!header || !/^Basic\s+/i.test(header)) return null;
  const encoded = String(header).replace(/^Basic\s+/i, "").trim();
  const decoded = toText(base64Decode(encoded));
  const colon = decoded.indexOf(":");
  if (colon === -1) return null;
  return {
    username: decoded.slice(0, colon),
    password: decoded.slice(colon + 1),
  };
}
export function parseBearerAuth(header) {
  if (!header || !/^Bearer\s+/i.test(header)) return null;
  return String(header).replace(/^Bearer\s+/i, "").trim() || null;
}
export function basicAuth(options = {}) {
  const realm = options.realm || "Restricted";
  const users = options.users || {};
  const verify = options.verify || null;
  return async function basicAuthMiddleware(ctx, next) {
    const credentials = parseBasicAuth(ctx.req.get("authorization"));
    let user = null;
    if (credentials) {
      if (verify) {
        user = await verify(credentials.username, credentials.password, ctx);
      } else if (Object.prototype.hasOwnProperty.call(users, credentials.username)) {
        const stored = users[credentials.username];
        const matches = String(stored).startsWith("sha256$")
          ? verifyPassword(credentials.password, stored)
          : timingSafeEqual(credentials.password, stored);
        if (matches) user = { username: credentials.username };
      }
    }
    if (!user) {
      ctx.res.set("www-authenticate", `Basic realm="${realm}", charset="UTF-8"`);
      throw new UnauthorizedError("Authentication required");
    }
    ctx.user = user;
    ctx.req.user = user;
    ctx.state.user = user;
    await next();
  };
}
export function bearerAuth(options = {}) {
  const tokens = options.tokens || null;
  const verify = options.verify || null;
  const realm = options.realm || "api";
  return async function bearerAuthMiddleware(ctx, next) {
    const token = parseBearerAuth(ctx.req.get("authorization")) || (options.queryParam ? ctx.req.query[options.queryParam] : null);
    let user = null;
    if (token) {
      if (verify) user = await verify(token, ctx);
      else if (tokens instanceof Map && tokens.has(token)) user = tokens.get(token);
      else if (tokens && typeof tokens === "object" && Object.prototype.hasOwnProperty.call(tokens, token)) user = tokens[token];
      else if (Array.isArray(tokens) && tokens.includes(token)) user = { token };
    }
    if (!user) {
      ctx.res.set("www-authenticate", `Bearer realm="${realm}"`);
      throw new UnauthorizedError("Invalid or missing bearer token");
    }
    ctx.user = user;
    ctx.req.user = user;
    ctx.state.user = user;
    ctx.state.token = token;
    await next();
  };
}
export function apiKeyAuth(options = {}) {
  const header = options.header || "x-api-key";
  const keys = options.keys || [];
  const verify = options.verify || null;
  return async function apiKeyAuthMiddleware(ctx, next) {
    const key = ctx.req.get(header) || (options.queryParam ? ctx.req.query[options.queryParam] : null);
    let user = null;
    if (key) {
      if (verify) user = await verify(key, ctx);
      else if (keys instanceof Map && keys.has(key)) user = keys.get(key);
      else if (Array.isArray(keys) && keys.some((candidate) => timingSafeEqual(candidate, key))) user = { apiKey: true };
      else if (keys && typeof keys === "object" && Object.prototype.hasOwnProperty.call(keys, key)) user = keys[key];
    }
    if (!user) throw new UnauthorizedError("Invalid or missing API key");
    ctx.user = user;
    ctx.req.user = user;
    ctx.state.user = user;
    await next();
  };
}
export function requireRole(...roles) {
  const required = roles.flat();
  return async function requireRoleMiddleware(ctx, next) {
    const user = ctx.user || ctx.req.user;
    if (!user) throw new UnauthorizedError("Authentication required");
    const userRoles = user.roles || (user.role ? [user.role] : []);
    if (!required.some((role) => userRoles.includes(role))) {
      throw new ForbiddenError("Insufficient role");
    }
    await next();
  };
}
export function requireScope(...scopes) {
  const required = scopes.flat();
  return async function requireScopeMiddleware(ctx, next) {
    const user = ctx.user || ctx.req.user;
    if (!user) throw new UnauthorizedError("Authentication required");
    const userScopes = user.scopes || user.scope || [];
    const list = Array.isArray(userScopes) ? userScopes : String(userScopes).split(/\s+/);
    const missing = required.filter((scope) => !list.includes(scope) && !list.includes("*"));
    if (missing.length) throw new ForbiddenError(`Missing scope: ${missing.join(", ")}`);
    await next();
  };
}
export function optionalAuth(middleware) {
  return async function optionalAuthMiddleware(ctx, next) {
    try {
      await middleware(ctx, async () => undefined);
    } catch (error) {
      if (!(error instanceof UnauthorizedError)) throw error;
      ctx.user = null;
    }
    await next();
  };
}
