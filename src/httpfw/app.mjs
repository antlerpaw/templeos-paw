import { createErrorHandler, HttpError, MethodNotAllowedError, NotFoundError } from "./errors.mjs";
import { Request } from "./request.mjs";
import { Response } from "./response.mjs";
import { compose, Router } from "./router.mjs";
import { TestClient } from "./client.mjs";
export class Context {
  constructor(app, request, response) {
    this.app = app;
    this.req = request;
    this.request = request;
    this.res = response;
    this.response = response;
    this.state = request.state || {};
    this.params = request.params || {};
    this.query = request.query || {};
    this.session = null;
    this.user = null;
    this.cookies = request.cookies;
    this.signedCookies = {};
    this.files = {};
    this.requestBody = undefined;
    this._body = undefined;
    this._bodySet = false;
    this.route = null;
    this.matched = null;
  }
  get body() {
    return this._body;
  }
  set body(value) {
    this._body = value;
    this._bodySet = true;
  }
  get status() {
    return this.res.statusCode;
  }
  set status(value) {
    this.res.status(value);
  }
  get method() {
    return this.req.method;
  }
  get path() {
    return this.req.path;
  }
  get ip() {
    return this.req.ip;
  }
  get(name) {
    return this.req.get(name);
  }
  set(name, value) {
    this.res.set(name, value);
    return this;
  }
  throw(status, message, options = {}) {
    throw new HttpError(status, message, options);
  }
  assert(condition, status = 400, message = "", options = {}) {
    if (!condition) throw new HttpError(status, message, options);
    return true;
  }
  json(value, status) {
    if (status) this.res.status(status);
    this.res.json(value);
    return value;
  }
  text(value, status) {
    if (status) this.res.status(status);
    this.res.text(value);
    return value;
  }
  html(value, status) {
    if (status) this.res.status(status);
    this.res.html(value);
    return value;
  }
  redirect(url, status = 302) {
    this.res.redirect(url, status);
    return url;
  }
  cookie(name, value, options = {}) {
    this.res.cookie(name, value, options);
    return this;
  }
  clearCookie(name, options = {}) {
    this.res.clearCookie(name, options);
    return this;
  }
}
export class Application {
  constructor(options = {}) {
    this.options = options;
    this.router = new Router(options.router || {});
    this.middlewares = [];
    this.errorHandlers = [];
    this.defaultErrorHandler = createErrorHandler(options.errorHandler || {});
    this.state = {};
    this.startedAt = Date.now();
    this.env = options.env || "development";
    if (options.errorHandlerFn) this.errorHandlers.push(options.errorHandlerFn);
  }
  use(...args) {
    if (typeof args[0] === "string") {
      this.router.use(...args);
      return this;
    }
    for (const middleware of args.flat()) {
      if (middleware instanceof Router) this.router.use(middleware);
      else if (typeof middleware === "function") this.middlewares.push(middleware);
      else throw new TypeError("app.use expects middleware or Router");
    }
    return this;
  }
  useError(handler) {
    this.errorHandlers.push(handler);
    return this;
  }
  onError(handler) {
    return this.useError(handler);
  }
  add(method, pattern, ...handlers) {
    this.router.add(method, pattern, ...handlers);
    return this;
  }
  get(pattern, ...handlers) {
    this.router.get(pattern, ...handlers);
    return this;
  }
  post(pattern, ...handlers) {
    this.router.post(pattern, ...handlers);
    return this;
  }
  put(pattern, ...handlers) {
    this.router.put(pattern, ...handlers);
    return this;
  }
  patch(pattern, ...handlers) {
    this.router.patch(pattern, ...handlers);
    return this;
  }
  delete(pattern, ...handlers) {
    this.router.delete(pattern, ...handlers);
    return this;
  }
  del(pattern, ...handlers) {
    return this.delete(pattern, ...handlers);
  }
  head(pattern, ...handlers) {
    this.router.head(pattern, ...handlers);
    return this;
  }
  options(pattern, ...handlers) {
    this.router.options(pattern, ...handlers);
    return this;
  }
  all(pattern, ...handlers) {
    this.router.all(pattern, ...handlers);
    return this;
  }
  route(pattern) {
    return this.router.route(pattern);
  }
  group(prefix, configure) {
    this.router.group(prefix, configure);
    return this;
  }
  mount(prefix, router) {
    this.router.mount(prefix, router);
    return this;
  }
  urlFor(name, params, query) {
    return this.router.urlFor(name, params, query);
  }
  routes() {
    return this.router.list();
  }
  createContext(input = {}) {
    const request = input instanceof Request ? input : new Request(input);
    request.state = { ...this.state, ...(request.state || {}) };
    const response = new Response();
    const ctx = new Context(this, request, response);
    ctx.state = request.state;
    return ctx;
  }
  async handle(input = {}) {
    const ctx = this.createContext(input);
    try {
      const matched = this.router.match(ctx.req.method, ctx.req.path);
      ctx.matched = matched;
      ctx.route = matched.route;
      ctx.params = matched.params || {};
      ctx.req.params = ctx.params;
      const routeMiddlewares = this.router.middlewaresFor(ctx.req.path);
      const finalHandler = async (innerCtx) => {
        if (innerCtx.res.finished) return undefined;
        if (matched.route) {
          const handlers = matched.handlers.map((handler) => async (handlerCtx, next) => {
            const result = await handler(handlerCtx, next);
            if (result !== undefined && !handlerCtx._bodySet && !handlerCtx.res.finished) {
              handlerCtx.body = result;
            }
            return result;
          });
          const composedHandlers = await compose(handlers);
          return composedHandlers(innerCtx, async () => undefined);
        }
        if (innerCtx.req.method === "OPTIONS" && matched.allowedMethods.length) {
          innerCtx.res.status(204);
          innerCtx.res.set("allow", matched.allowedMethods.join(", "));
          innerCtx.res.set("content-length", "0");
          innerCtx.res.body = new Uint8Array(0);
          innerCtx.res.finished = true;
          return undefined;
        }
        if (matched.pathMatched) {
          throw new MethodNotAllowedError(matched.allowedMethods);
        }
        throw new NotFoundError(`No route for ${innerCtx.req.method} ${innerCtx.req.path}`);
      };
      const stack = [...this.middlewares, ...routeMiddlewares, finalHandler];
      const composed = await compose(stack);
      await composed(ctx, async () => undefined);
      this.finalize(ctx);
    } catch (error) {
      await this.handleError(ctx, error);
      this.finalize(ctx, true);
    }
    if (ctx.req.method === "HEAD") {
      if (!ctx.res.has("content-length")) ctx.res.set("content-length", String(ctx.res.body.length));
      ctx.res.body = new Uint8Array(0);
    }
    if (!ctx.res.has("date")) ctx.res.set("date", new Date().toUTCString());
    return ctx.res;
  }
  finalize(ctx, afterError = false) {
    if (ctx.res.finished) return;
    if (ctx._bodySet && ctx.body !== undefined) {
      if (typeof ctx.body === "object" && !(ctx.body instanceof Uint8Array)) ctx.res.json(ctx.body);
      else ctx.res.send(ctx.body);
      return;
    }
    if (ctx._bodySet && ctx.body === undefined) {
      ctx.res.status(ctx.res.statusCode || 204);
      ctx.res.set("content-length", "0");
      ctx.res.body = new Uint8Array(0);
      ctx.res.finished = true;
      return;
    }
    if (!afterError && ctx.res.statusCode === 200) ctx.res.status(204);
    ctx.res.set("content-length", String(ctx.res.body.length));
    ctx.res.finished = true;
  }
  async handleError(ctx, error) {
    ctx.state.error = error;
    for (const handler of this.errorHandlers) {
      try {
        const result = await handler(ctx, error);
        if (ctx.res.finished) return result;
      } catch (nextError) {
        error = nextError;
      }
    }
    return this.defaultErrorHandler(ctx, error);
  }
  async inject(input = {}) {
    return this.handle(input);
  }
  testClient(options = {}) {
    return new TestClient(this, options);
  }
  callback() {
    const app = this;
    return async function nodeCallback(nodeRequest, nodeResponse) {
      const chunks = [];
      if (nodeRequest && typeof nodeRequest[Symbol.asyncIterator] === "function") {
        for await (const chunk of nodeRequest) chunks.push(chunk);
      } else if (nodeRequest && typeof nodeRequest.on === "function") {
        await new Promise((resolve, reject) => {
          nodeRequest.on("data", (chunk) => chunks.push(chunk));
          nodeRequest.on("end", resolve);
          nodeRequest.on("error", reject);
        });
      }
      let total = 0;
      const byteChunks = chunks.map((chunk) => chunk instanceof Uint8Array ? chunk : new TextEncoder().encode(String(chunk)));
      for (const chunk of byteChunks) total += chunk.length;
      const body = new Uint8Array(total);
      let offset = 0;
      for (const chunk of byteChunks) {
        body.set(chunk, offset);
        offset += chunk.length;
      }
      const response = await app.handle({
        method: nodeRequest.method || "GET",
        url: nodeRequest.url || "/",
        headers: nodeRequest.headers || {},
        body,
        remoteAddress: nodeRequest.socket ? nodeRequest.socket.remoteAddress : undefined,
        httpVersion: nodeRequest.httpVersion,
      });
      if (nodeResponse && typeof nodeResponse.writeHead === "function") {
        nodeResponse.writeHead(response.statusCode, response.headers);
        nodeResponse.end(response.body);
      }
      return response;
    };
  }
  listenAdapter() {
    return this.callback();
  }
}
export function createApp(options = {}) {
  return new Application(options);
}
export function createApplication(options = {}) {
  return new Application(options);
}
