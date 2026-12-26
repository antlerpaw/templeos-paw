import { escapeRegExp, joinPaths, normalizePath, safeDecodePath, stripTrailingSlash } from "./utils.mjs";
export function compilePattern(pattern, options = {}) {
  const strict = options.strict ?? false;
  const sensitive = options.sensitive ?? false;
  let source = String(pattern || "/");
  if (!source.startsWith("/")) source = `/${source}`;
  const keys = [];
  const segments = source.split("/").filter((segment, index) => index === 0 || segment !== "");
  let regexSource = "^";
  if (segments.length <= 1 && (segments[0] === "" || segments.length === 0)) {
    regexSource += "/?";
  } else {
    for (const segment of segments.slice(1)) {
      if (segment === "*" || segment.startsWith("*")) {
        const name = segment.length > 1 ? segment.slice(1) : "wildcard";
        keys.push({ name, wildcard: true, optional: false });
        regexSource += "(?:/(.*))?";
        continue;
      }
      const paramMatch = segment.match(/^:([A-Za-z0-9_]+)(?:\(([^)]+)\))?(\?)?$/);
      if (paramMatch) {
        const name = paramMatch[1];
        const constraint = paramMatch[2] || "[^/]+";
        const optional = paramMatch[3] === "?";
        keys.push({ name, wildcard: false, optional });
        regexSource += optional ? `(?:/(${constraint}))?` : `/(${constraint})`;
        continue;
      }
      const mixed = segment.replace(/:([A-Za-z0-9_]+)(?:\(([^)]+)\))?/g, (_match, name, constraint) => {
        keys.push({ name, wildcard: false, optional: false });
        return `\u0001${keys.length - 1}\u0002${constraint || "[^/]+"}\u0003`;
      });
      let part = "";
      let cursor = 0;
      const marker = /\u0001(\d+)\u0002([^\u0003]+)\u0003/g;
      let found;
      while ((found = marker.exec(mixed)) !== null) {
        part += escapeRegExp(mixed.slice(cursor, found.index));
        part += `(${found[2]})`;
        cursor = found.index + found[0].length;
      }
      part += escapeRegExp(mixed.slice(cursor));
      regexSource += `/${part}`;
    }
  }
  regexSource += strict ? "$" : "/?$";
  const regex = new RegExp(regexSource, sensitive ? "" : "i");
  return {
    pattern: source,
    keys,
    regex,
    match(path) {
      const target = normalizePath(path || "/");
      const found = regex.exec(target);
      if (!found) return null;
      const params = {};
      keys.forEach((key, index) => {
        const value = found[index + 1];
        params[key.name] = value === undefined ? undefined : safeDecodePath(value);
      });
      return params;
    },
    build(params = {}) {
      let built = source;
      built = built.replace(/\*([A-Za-z0-9_]*)/g, (_match, name) => {
        const value = params[name || "wildcard"];
        return value === undefined ? "" : String(value).split("/").map(encodeURIComponent).join("/");
      });
      built = built.replace(/:([A-Za-z0-9_]+)(?:\([^)]+\))?(\?)?/g, (_match, name, optional) => {
        const value = params[name];
        if (value === undefined || value === null) {
          if (optional) return "";
          throw new Error(`Missing route param: ${name}`);
        }
        return encodeURIComponent(String(value));
      });
      return normalizePath(built.replace(/\/{2,}/g, "/"));
    },
  };
}
export class Route {
  constructor(method, pattern, handlers, options = {}) {
    this.method = String(method || "GET").toUpperCase();
    this.pattern = pattern;
    this.handlers = Array.isArray(handlers) ? handlers.flat() : [handlers];
    this.name = options.name || null;
    this.compiled = compilePattern(pattern, options);
    this.meta = options.meta || {};
  }
  match(path) {
    return this.compiled.match(path);
  }
  build(params) {
    return this.compiled.build(params);
  }
}
export class Router {
  constructor(options = {}) {
    this.options = options;
    this.prefix = options.prefix ? stripTrailingSlash(normalizePath(options.prefix)) : "";
    this.routes = [];
    this.middlewares = [];
    this.named = new Map();
  }
  use(...args) {
    let prefix = "/";
    let handlers = args;
    if (typeof args[0] === "string") {
      prefix = args[0];
      handlers = args.slice(1);
    }
    for (const handler of handlers.flat()) {
      if (handler instanceof Router) {
        this.mount(prefix, handler);
      } else if (typeof handler === "function") {
        this.middlewares.push({ prefix: normalizePath(prefix), handler });
      } else {
        throw new TypeError("Router.use expects middleware or Router");
      }
    }
    return this;
  }
  mount(prefix, router) {
    const base = stripTrailingSlash(normalizePath(prefix));
    for (const entry of router.middlewares) {
      this.middlewares.push({ prefix: joinPaths(base, entry.prefix), handler: entry.handler });
    }
    for (const route of router.routes) {
      const pattern = route.pattern === "/" ? base || "/" : joinPaths(base, route.pattern);
      const mounted = new Route(route.method, pattern, route.handlers, {
        name: route.name,
        meta: route.meta,
        strict: this.options.strict,
        sensitive: this.options.sensitive,
      });
      this.routes.push(mounted);
      if (mounted.name) this.named.set(mounted.name, mounted);
    }
    return this;
  }
  add(method, pattern, ...handlers) {
    let options = {};
    if (handlers.length && handlers[handlers.length - 1] && typeof handlers[handlers.length - 1] === "object" && !Array.isArray(handlers[handlers.length - 1])) {
      options = handlers.pop();
    }
    const fullPattern = this.prefix ? joinPaths(this.prefix, pattern) : pattern;
    const route = new Route(method, fullPattern, handlers.flat(), {
      ...this.options,
      ...options,
    });
    this.routes.push(route);
    if (route.name) this.named.set(route.name, route);
    return this;
  }
  get(pattern, ...handlers) {
    return this.add("GET", pattern, ...handlers);
  }
  post(pattern, ...handlers) {
    return this.add("POST", pattern, ...handlers);
  }
  put(pattern, ...handlers) {
    return this.add("PUT", pattern, ...handlers);
  }
  patch(pattern, ...handlers) {
    return this.add("PATCH", pattern, ...handlers);
  }
  delete(pattern, ...handlers) {
    return this.add("DELETE", pattern, ...handlers);
  }
  del(pattern, ...handlers) {
    return this.add("DELETE", pattern, ...handlers);
  }
  head(pattern, ...handlers) {
    return this.add("HEAD", pattern, ...handlers);
  }
  options(pattern, ...handlers) {
    return this.add("OPTIONS", pattern, ...handlers);
  }
  all(pattern, ...handlers) {
    return this.add("ALL", pattern, ...handlers);
  }
  route(pattern) {
    const router = this;
    const chain = {
      get(...handlers) {
        router.get(pattern, ...handlers);
        return chain;
      },
      post(...handlers) {
        router.post(pattern, ...handlers);
        return chain;
      },
      put(...handlers) {
        router.put(pattern, ...handlers);
        return chain;
      },
      patch(...handlers) {
        router.patch(pattern, ...handlers);
        return chain;
      },
      delete(...handlers) {
        router.delete(pattern, ...handlers);
        return chain;
      },
      all(...handlers) {
        router.all(pattern, ...handlers);
        return chain;
      },
    };
    return chain;
  }
  group(prefix, configure) {
    const child = new Router({ ...this.options });
    configure(child);
    this.mount(prefix, child);
    return this;
  }
  redirect(from, to, status = 302) {
    return this.all(from, async (ctx) => {
      ctx.res.redirect(typeof to === "function" ? to(ctx) : to, status);
    });
  }
  match(method, path) {
    const upper = String(method || "GET").toUpperCase();
    const target = normalizePath(path || "/");
    const allowed = new Set();
    let pathMatched = false;
    for (const route of this.routes) {
      const params = route.match(target);
      if (!params) continue;
      pathMatched = true;
      if (route.method !== "ALL") allowed.add(route.method);
      const methodMatches = route.method === "ALL" || route.method === upper || (upper === "HEAD" && route.method === "GET");
      if (methodMatches) {
        return {
          route,
          params,
          handlers: route.handlers,
          allowedMethods: Array.from(allowed),
          pathMatched: true,
        };
      }
    }
    if (pathMatched && allowed.has("GET")) allowed.add("HEAD");
    if (pathMatched) allowed.add("OPTIONS");
    return {
      route: null,
      params: {},
      handlers: [],
      allowedMethods: Array.from(allowed),
      pathMatched,
    };
  }
  middlewaresFor(path) {
    const target = normalizePath(path || "/");
    return this.middlewares
      .filter((entry) => {
        if (entry.prefix === "/") return true;
        const prefix = stripTrailingSlash(entry.prefix);
        return target === prefix || target.startsWith(`${prefix}/`);
      })
      .map((entry) => entry.handler);
  }
  urlFor(name, params = {}, query = null) {
    const route = this.named.get(name);
    if (!route) throw new Error(`Unknown named route: ${name}`);
    let url = route.build(params);
    if (query && Object.keys(query).length) {
      const search = Object.entries(query)
        .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
        .join("&");
      url += `?${search}`;
    }
    return url;
  }
  list() {
    return this.routes.map((route) => ({
      method: route.method,
      pattern: route.pattern,
      name: route.name,
      handlers: route.handlers.length,
    }));
  }
}
export function createRouter(options = {}) {
  return new Router(options);
}
export async function compose(middlewares) {
  const stack = Array.isArray(middlewares) ? middlewares : [middlewares];
  for (const fn of stack) {
    if (typeof fn !== "function") throw new TypeError("Middleware must be a function");
  }
  return async function composed(ctx, next) {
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
export async function runChain(middlewares, ctx, finalHandler) {
  const stack = [...middlewares];
  if (finalHandler) {
    const handlers = Array.isArray(finalHandler) ? finalHandler : [finalHandler];
    for (const handler of handlers) {
      stack.push(async (innerCtx, next) => {
        const result = await handler(innerCtx, next);
        if (result !== undefined && innerCtx.body === undefined) innerCtx.body = result;
        return result;
      });
    }
  }
  const composed = await compose(stack);
  return composed(ctx, async () => undefined);
}
