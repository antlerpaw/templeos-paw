import test from "node:test";
import assert from "node:assert/strict";
import {
  MemoryFileSystem,
  MemorySessionStore,
  TemplateEngine,
  TokenBucket,
  basicAuth,
  bearerAuth,
  bodyParser,
  compression,
  cookieParser,
  cors,
  createApp,
  createRouter,
  createWebSocketPair,
  decodeContent,
  decodeFrame,
  encodeCloseFrame,
  encodeFrame,
  encodeTextFrame,
  FrameParser,
  gzipDecode,
  gzipEncode,
  hashPassword,
  HttpError,
  negotiateEncoding,
  parseCookies,
  parseMultipartBody,
  buildMultipartBody,
  parseQuery,
  rateLimit,
  renderTemplate,
  requireRole,
  securityHeaders,
  serializeCookie,
  sessionMiddleware,
  sha1Hex,
  sha256Hex,
  signValue,
  staticFiles,
  unsignValue,
  validate,
  verifyPassword,
  websocketAcceptKey,
  websocketMiddleware,
  WS_OPCODES,
} from "../src/httpfw/index.mjs";

test("router params, wildcard, optional and constrained segments", async () => {
  const app = createApp();
  app.get("/users/:id(\\d+)", (ctx) => ({ id: ctx.params.id }));
  app.get("/files/*path", (ctx) => ({ path: ctx.params.path }));
  app.get("/hello/:name?", (ctx) => ({ name: ctx.params.name ?? null }));
  app.get("/mixed/pre-:id-post", (ctx) => ({ id: ctx.params.id }));
  const client = app.testClient();
  assert.deepEqual((await client.get("/users/42")).json(), { id: "42" });
  assert.equal((await client.get("/users/abc")).status, 404);
  assert.deepEqual((await client.get("/files/a/b/c.txt")).json(), { path: "a/b/c.txt" });
  assert.deepEqual((await client.get("/hello")).json(), { name: null });
  assert.deepEqual((await client.get("/hello/osaka")).json(), { name: "osaka" });
  assert.deepEqual((await client.get("/mixed/pre-7-post")).json(), { id: "7" });
});

test("router groups, mounting, named routes, 404 and 405", async () => {
  const app = createApp();
  const api = createRouter();
  api.get("/items/:id", (ctx) => ({ id: ctx.params.id }), { name: "item" });
  api.post("/items", (ctx) => ctx.res.status(201).json({ created: true }));
  app.mount("/api", api);
  app.group("/admin", (router) => {
    router.get("/stats", () => ({ ok: true }));
  });
  const client = app.testClient();
  assert.equal(app.urlFor("item", { id: 9 }, { q: "x" }), "/api/items/9?q=x");
  assert.deepEqual((await client.get("/api/items/9")).json(), { id: "9" });
  assert.deepEqual((await client.get("/admin/stats")).json(), { ok: true });
  const notFound = await client.get("/nope");
  assert.equal(notFound.status, 404);
  assert.equal(notFound.json().error.code, "NOT_FOUND");
  const notAllowed = await client.delete("/api/items/9");
  assert.equal(notAllowed.status, 405);
  assert.match(notAllowed.header("allow"), /GET/);
  const options = await client.options("/api/items/9");
  assert.equal(options.status, 204);
  assert.match(options.header("allow"), /GET/);
});

test("middleware chain runs onion-style and can short-circuit", async () => {
  const order = [];
  const app = createApp();
  app.use(async (ctx, next) => {
    order.push("a-in");
    await next();
    order.push("a-out");
    ctx.res.set("x-order", order.join(","));
  });
  app.use("/private", async (ctx, next) => {
    order.push("guard");
    if (!ctx.req.get("x-key")) {
      ctx.res.status(401).json({ error: "no key" });
      return;
    }
    await next();
  });
  app.get("/private/thing", () => ({ secret: 1 }));
  app.get("/open", () => {
    order.push("handler");
    return { ok: true };
  });
  const client = app.testClient();
  const open = await client.get("/open");
  assert.deepEqual(open.json(), { ok: true });
  assert.equal(open.header("x-order"), "a-in,handler,a-out");
  assert.equal((await client.get("/private/thing")).status, 401);
  assert.equal((await client.get("/private/thing", { headers: { "x-key": "1" } })).status, 200);
});

test("request and response helpers", async () => {
  const app = createApp();
  app.get("/info", (ctx) => {
    ctx.res.set("x-custom", "yes");
    return {
      method: ctx.req.method,
      query: ctx.query,
      agent: ctx.req.userAgent,
      acceptsJson: ctx.req.accepts(["json", "html"]),
      cookie: ctx.req.cookie("flavor"),
    };
  });
  app.get("/go", (ctx) => ctx.redirect("/info", 302));
  app.get("/cookie", (ctx) => {
    ctx.cookie("flavor", "sata andagi", { maxAge: 60, sameSite: "Lax" });
    return { ok: true };
  });
  const client = app.testClient();
  const info = await client.get("/info?a=1&a=2&user[name]=osaka", {
    headers: { "user-agent": "test-agent", accept: "text/html;q=0.5, application/json;q=0.9", cookie: "flavor=matcha" },
  });
  assert.equal(info.header("x-custom"), "yes");
  assert.deepEqual(info.json().query, { a: ["1", "2"], user: { name: "osaka" } });
  assert.equal(info.json().acceptsJson, "json");
  assert.equal(info.json().cookie, "matcha");
  const redirect = await client.get("/go");
  assert.equal(redirect.status, 302);
  assert.equal(redirect.header("location"), "/info");
  const followed = await client.get("/go", { followRedirects: true });
  assert.equal(followed.status, 200);
  const cookie = await client.get("/cookie");
  assert.match(cookie.cookies[0], /flavor=sata%20andagi/);
  assert.match(cookie.cookies[0], /HttpOnly/);
  assert.equal(client.jar.get("flavor"), "sata andagi");
});

test("JSON, form and multipart body parsers", async () => {
  const app = createApp();
  app.use(bodyParser({ limit: "1mb" }));
  app.post("/echo", (ctx) => ({ body: ctx.req.body, files: Object.keys(ctx.req.files || {}) }));
  app.post("/upload", (ctx) => ({
    fields: ctx.req.body,
    filename: ctx.req.files.avatar.filename,
    content: ctx.req.files.avatar.text(),
    size: ctx.req.files.avatar.size,
  }));
  const client = app.testClient();
  assert.deepEqual((await client.post("/echo", { json: { a: [1, 2] } })).json().body, { a: [1, 2] });
  assert.deepEqual(
    (await client.post("/echo", { form: { name: "osaka", tags: ["a", "b"] } })).json().body,
    { name: "osaka", tags: ["a", "b"] },
  );
  const upload = await client.post("/upload", {
    multipart: {
      fields: { title: "cloud" },
      files: { avatar: { filename: "a.txt", contentType: "text/plain", data: "hello file" } },
    },
  });
  assert.deepEqual(upload.json(), {
    fields: { title: "cloud" },
    filename: "a.txt",
    content: "hello file",
    size: 10,
  });
  const invalid = await client.post("/echo", {
    body: "{broken",
    headers: { "content-type": "application/json" },
  });
  assert.equal(invalid.status, 400);
});

test("multipart builder and parser roundtrip binary data", () => {
  const built = buildMultipartBody(
    { note: "hi" },
    { blob: { filename: "b.bin", contentType: "application/octet-stream", data: new Uint8Array([0, 1, 2, 255]) } },
    "test-boundary",
  );
  const parsed = parseMultipartBody(built.body, built.contentType);
  assert.equal(parsed.fields.note, "hi");
  assert.deepEqual(Array.from(parsed.files.blob.data), [0, 1, 2, 255]);
});

test("payload limit is enforced", async () => {
  const app = createApp();
  app.use(bodyParser({ limit: 10 }));
  app.post("/echo", (ctx) => ctx.req.body);
  const res = await app.testClient().post("/echo", { json: { long: "x".repeat(100) } });
  assert.equal(res.status, 413);
});

test("cookies, signed values and sessions persist through test client", async () => {
  assert.deepEqual(parseCookies("a=1; b=hello%20world"), { a: "1", b: "hello world" });
  assert.match(serializeCookie("a", "b c", { secure: true, sameSite: "None" }), /Secure/);
  const signed = signValue("session-1", "secret");
  assert.equal(unsignValue(signed, "secret"), "session-1");
  assert.equal(unsignValue(signed, "wrong"), null);
  const store = new MemorySessionStore({ ttlMs: 60000 });
  const app = createApp();
  app.use(cookieParser({ secret: "secret" }));
  app.use(sessionMiddleware({ store, secret: "secret" }));
  app.get("/count", (ctx) => {
    const count = (ctx.session.get("count") || 0) + 1;
    ctx.session.set("count", count);
    return { count, id: ctx.session.id };
  });
  app.get("/flash", (ctx) => {
    if (ctx.query.set) {
      ctx.session.flash("msg", "hello");
      return { msg: "stored" };
    }
    return { msg: ctx.session.flash("msg") ?? null };
  });
  const client = app.testClient();
  const first = await client.get("/count");
  const second = await client.get("/count");
  assert.equal(first.json().count, 1);
  assert.equal(second.json().count, 2);
  assert.equal(first.json().id, second.json().id);
  await client.get("/flash?set=1");
  assert.equal((await client.get("/flash")).json().msg, "hello");
  assert.equal((await client.get("/flash")).json().msg, null);
});

test("static files: mime, etag 304, range, head, index, dotfiles", async () => {
  const fs = new MemoryFileSystem({
    "/index.html": "<h1>home</h1>",
    "/hello.txt": { content: "0123456789", mtime: new Date("2026-01-01T00:00:00Z") },
    "/style.css": "body { color: pink; }",
    "/.secret": "nope",
  });
  const app = createApp();
  app.use(staticFiles(fs, { prefix: "/static", maxAge: 3600 }));
  app.get("/fallback", () => ({ fallback: true }));
  const client = app.testClient();
  const file = await client.get("/static/hello.txt");
  assert.equal(file.status, 200);
  assert.equal(file.text, "0123456789");
  assert.match(file.header("content-type"), /text\/plain/);
  assert.equal(file.header("cache-control"), "public, max-age=3600");
  const etag = file.header("etag");
  assert.ok(etag);
  const cached = await client.get("/static/hello.txt", { headers: { "if-none-match": etag } });
  assert.equal(cached.status, 304);
  assert.equal(cached.text, "");
  const range = await client.get("/static/hello.txt", { headers: { range: "bytes=2-5" } });
  assert.equal(range.status, 206);
  assert.equal(range.text, "2345");
  assert.equal(range.header("content-range"), "bytes 2-5/10");
  const suffix = await client.get("/static/hello.txt", { headers: { range: "bytes=-3" } });
  assert.equal(suffix.text, "789");
  const multi = await client.get("/static/hello.txt", { headers: { range: "bytes=0-1,4-5" } });
  assert.equal(multi.status, 206);
  assert.match(multi.header("content-type"), /multipart\/byteranges/);
  assert.match(multi.text, /Content-Range: bytes 0-1\/10/);
  const badRange = await client.get("/static/hello.txt", { headers: { range: "bytes=99-100" } });
  assert.equal(badRange.status, 416);
  const head = await client.head("/static/hello.txt");
  assert.equal(head.status, 200);
  assert.equal(head.text, "");
  assert.equal(head.header("content-length"), "10");
  assert.match((await client.get("/static/")).text, /home/);
  assert.equal((await client.get("/static/.secret")).status, 404);
  assert.equal((await client.get("/static/missing.txt")).status, 404);
});

test("CORS simple and preflight requests", async () => {
  const app = createApp();
  app.use(cors({ origin: ["https://example.com"], credentials: true, exposedHeaders: ["x-total"], maxAge: 600 }));
  app.get("/data", (ctx) => {
    ctx.res.set("x-total", "3");
    return { ok: true };
  });
  const client = app.testClient();
  const simple = await client.get("/data", { headers: { origin: "https://example.com" } });
  assert.equal(simple.header("access-control-allow-origin"), "https://example.com");
  assert.equal(simple.header("access-control-allow-credentials"), "true");
  assert.equal(simple.header("access-control-expose-headers"), "x-total");
  const denied = await client.get("/data", { headers: { origin: "https://evil.example" } });
  assert.equal(denied.header("access-control-allow-origin"), undefined);
  const preflight = await client.options("/data", {
    headers: {
      origin: "https://example.com",
      "access-control-request-method": "GET",
      "access-control-request-headers": "x-custom, content-type",
    },
  });
  assert.equal(preflight.status, 204);
  assert.match(preflight.header("access-control-allow-methods"), /GET/);
  assert.equal(preflight.header("access-control-allow-headers"), "x-custom, content-type");
  assert.equal(preflight.header("access-control-max-age"), "600");
});

test("rate limit fixed window, headers and 429", async () => {
  let now = 1000000;
  const app = createApp();
  app.use(rateLimit({ limit: 2, windowMs: 60000, now: () => now }));
  app.get("/limited", () => ({ ok: true }));
  const client = app.testClient();
  const first = await client.get("/limited");
  assert.equal(first.header("x-ratelimit-limit"), "2");
  assert.equal(first.header("x-ratelimit-remaining"), "1");
  assert.equal((await client.get("/limited")).status, 200);
  const blocked = await client.get("/limited");
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.header("retry-after")) >= 1);
  now += 61000;
  assert.equal((await client.get("/limited")).status, 200);
  const bucket = new TokenBucket({ capacity: 2, refillPerSecond: 1, now: () => now });
  assert.equal(bucket.consume("k").allowed, true);
  assert.equal(bucket.consume("k").allowed, true);
  assert.equal(bucket.consume("k").allowed, false);
});

test("compression negotiation and gzip/deflate roundtrip", async () => {
  assert.equal(negotiateEncoding("gzip, deflate"), "gzip");
  assert.equal(negotiateEncoding("deflate;q=0.9, gzip;q=0.1"), "deflate");
  assert.equal(negotiateEncoding("br"), "identity");
  assert.equal(negotiateEncoding("gzip;q=0, identity;q=0"), null);
  const text = "sata andagi ".repeat(200);
  assert.equal(new TextDecoder().decode(gzipDecode(gzipEncode(text))), text);
  const app = createApp();
  app.use(compression({ threshold: 100 }));
  app.get("/big", (ctx) => ctx.res.text(text));
  app.get("/small", (ctx) => ctx.res.text("tiny"));
  const client = app.testClient();
  const big = await client.get("/big", { headers: { "accept-encoding": "gzip" } });
  assert.equal(big.header("content-encoding"), "gzip");
  assert.equal(new TextDecoder().decode(decodeContent(big.body, "gzip")), text);
  const deflated = await client.get("/big", { headers: { "accept-encoding": "deflate" } });
  assert.equal(deflated.header("content-encoding"), "deflate");
  assert.equal(new TextDecoder().decode(decodeContent(deflated.body, "deflate")), text);
  const small = await client.get("/small", { headers: { "accept-encoding": "gzip" } });
  assert.equal(small.header("content-encoding"), undefined);
});

test("websocket handshake, frames, fragmentation and memory pair", async () => {
  assert.equal(websocketAcceptKey("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
  const app = createApp();
  let serverSocket = null;
  app.use(websocketMiddleware({
    protocols: ["chat"],
    onUpgrade: async (socket) => {
      serverSocket = socket;
      socket.on("message", ({ data }) => socket.send(`echo:${data}`));
    },
  }));
  app.get("/ws", () => ({ notUpgraded: true }));
  const client = app.testClient();
  const handshake = await client.websocket("/ws", { protocols: ["chat"] });
  assert.equal(handshake.status, 101);
  assert.equal(handshake.header("sec-websocket-accept"), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
  assert.equal(handshake.header("sec-websocket-protocol"), "chat");
  assert.ok(serverSocket);
  const plain = encodeTextFrame("hello");
  const decoded = decodeFrame(plain);
  assert.equal(decoded.text, "hello");
  assert.equal(decoded.masked, false);
  const masked = encodeTextFrame("masked hello", { mask: new Uint8Array([1, 2, 3, 4]) });
  assert.equal(decodeFrame(masked).text, "masked hello");
  const long = encodeTextFrame("x".repeat(300));
  assert.equal(decodeFrame(long).payload.length, 300);
  const parser = new FrameParser();
  const part1 = encodeFrame({ opcode: WS_OPCODES.text, payload: "hel", fin: false });
  const part2 = encodeFrame({ opcode: WS_OPCODES.continuation, payload: "lo", fin: true });
  assert.deepEqual(parser.push(part1), []);
  const events = parser.push(part2);
  assert.equal(events[0].data, "hello");
  const closeEvents = new FrameParser().push(encodeCloseFrame(1000, "bye"));
  assert.equal(closeEvents[0].code, 1000);
  assert.equal(closeEvents[0].reason, "bye");
  const pair = createWebSocketPair();
  const received = [];
  pair.server.on("message", ({ data }) => {
    received.push(data);
    pair.server.send("pong-message");
  });
  const clientMessages = [];
  pair.client.on("message", ({ data }) => clientMessages.push(data));
  pair.client.send("ping-message");
  assert.deepEqual(received, ["ping-message"]);
  assert.deepEqual(clientMessages, ["pong-message"]);
  let pongSeen = false;
  pair.client.on("pong", () => {
    pongSeen = true;
  });
  pair.client.ping("x");
  assert.equal(pongSeen, true);
});

test("template engine escape, raw, if, each, filters, partials", () => {
  const engine = new TemplateEngine({
    partials: { greeting: "Hello {{name}}!" },
  });
  assert.equal(engine.render("{{name}}", { name: "<osaka>" }), "&lt;osaka&gt;");
  assert.equal(engine.render("{{{name}}}", { name: "<osaka>" }), "<osaka>");
  assert.equal(
    engine.render("{{#if user.admin}}admin{{else}}guest{{/if}}", { user: { admin: true } }),
    "admin",
  );
  assert.equal(
    engine.render("{{#each items}}{{@index}}:{{this}}{{#if @last}}!{{else}},{{/if}}{{/each}}", { items: ["a", "b"] }),
    "0:a,1:b!",
  );
  assert.equal(engine.render("{{name | upper}} {{items | join('-')}}", { name: "osaka", items: [1, 2] }), "OSAKA 1-2");
  assert.equal(engine.render("{{> greeting}}", { name: "Ivi" }), "Hello Ivi!");
  assert.equal(engine.render("{{#with user}}{{name}} ({{../title}}){{/with}}", { title: "crew", user: { name: "osaka" } }), "osaka (crew)");
  assert.equal(engine.render("{{#unless hidden}}shown{{/unless}}", { hidden: false }), "shown");
  assert.equal(renderTemplate("{{count | pluralize('item', 'items')}}", { count: 2 }), "items");
  assert.throws(() => engine.render("{{#if x}}oops", { x: true }), /Unclosed/);
});

test("error handling: HttpError, custom handler, validation", async () => {
  const app = createApp();
  app.use(bodyParser());
  app.get("/teapot", () => {
    throw new HttpError(418, "short and stout", { code: "TEAPOT" });
  });
  app.get("/boom", () => {
    throw new Error("secret internals");
  });
  app.post("/users", validate({
    name: { required: true, type: "string", minLength: 2 },
    email: { required: true, type: "email" },
    age: { type: "integer", min: 0, coerce: true },
  }), (ctx) => ctx.res.status(201).json(ctx.req.body));
  const client = app.testClient();
  const teapot = await client.get("/teapot");
  assert.equal(teapot.status, 418);
  assert.equal(teapot.json().error.code, "TEAPOT");
  const boom = await client.get("/boom");
  assert.equal(boom.status, 500);
  assert.doesNotMatch(boom.text, /secret internals/);
  const invalid = await client.post("/users", { json: { name: "o", email: "nope" } });
  assert.equal(invalid.status, 422);
  assert.ok(invalid.json().error.details.fields.email);
  const valid = await client.post("/users", { json: { name: "Osaka", email: "o@example.com", age: "17" } });
  assert.equal(valid.status, 201);
  assert.equal(valid.json().age, 17);
  const custom = createApp();
  custom.useError(async (ctx, error) => {
    ctx.res.status(error.status || 500).json({ custom: true, message: error.message });
  });
  custom.get("/x", () => {
    throw new HttpError(403, "nope");
  });
  assert.deepEqual((await custom.testClient().get("/x")).json(), { custom: true, message: "nope" });
});

test("auth: basic, bearer and roles", async () => {
  const app = createApp();
  app.get("/basic", basicAuth({ users: { osaka: hashPassword("sata") } }), (ctx) => ({ user: ctx.user.username }));
  app.get("/bearer", bearerAuth({ tokens: { good: { username: "ivi", roles: ["admin"] } } }), requireRole("admin"), (ctx) => ({ user: ctx.user.username }));
  const client = app.testClient();
  assert.equal((await client.get("/basic")).status, 401);
  const basicClient = app.testClient().basic("osaka", "sata");
  assert.deepEqual((await basicClient.get("/basic")).json(), { user: "osaka" });
  assert.equal((await app.testClient().basic("osaka", "wrong").get("/basic")).status, 401);
  assert.deepEqual((await app.testClient().bearer("good").get("/bearer")).json(), { user: "ivi" });
  assert.equal((await app.testClient().bearer("bad").get("/bearer")).status, 401);
});

test("crypto vectors, password hashing and query parsing", () => {
  assert.equal(sha1Hex("abc"), "a9993e364706816aba3e25717850c26c9cd0d89d");
  assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  const stored = hashPassword("sata andagi", "fixed-salt");
  assert.equal(verifyPassword("sata andagi", stored), true);
  assert.equal(verifyPassword("wrong", stored), false);
  assert.deepEqual(parseQuery("a[]=1&a[]=2&b[c]=3&d=hello+world"), {
    a: ["1", "2"],
    b: { c: "3" },
    d: "hello world",
  });
});

test("security headers and in-memory client history", async () => {
  const app = createApp();
  app.use(securityHeaders({ contentSecurityPolicy: "default-src 'self'" }));
  app.get("/", () => ({ ok: true }));
  const client = app.testClient();
  const res = await client.get("/");
  res.expectStatus(200).expectHeader("x-content-type-options", "nosniff").expectJson({ ok: true });
  assert.equal(res.header("content-security-policy"), "default-src 'self'");
  assert.equal(client.history.length, 1);
  assert.equal(client.history[0].request.method, "GET");
});
