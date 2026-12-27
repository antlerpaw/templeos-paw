import test from "node:test";
import assert from "node:assert/strict";
import {
  CLOSE_CODE,
  FrameParser,
  HeartbeatMonitor,
  MessageReassembler,
  OPCODE,
  OriginPolicy,
  PresenceRegistry,
  ReconnectPolicy,
  RoomManager,
  SendQueue,
  SlidingWindowLimiter,
  TokenBucketLimiter,
  TopicBus,
  Utf8Validator,
  WsConnection,
  WsServer,
  applyMask,
  buildClientHandshake,
  buildClosePayload,
  compressMessage,
  computeAcceptKey,
  connectPair,
  createConnectionPair,
  createEnvelope,
  decompressMessage,
  decodeFrame,
  encodeCloseFrame,
  encodeFrame,
  encodeFragmentedMessage,
  encodePingFrame,
  encodeTextFrame,
  generateClientKey,
  isSendableCloseCode,
  isValidUtf8,
  negotiatePermessageDeflate,
  negotiateSubprotocol,
  net11SelfCheck,
  parseClientHandshake,
  parseClosePayload,
  parseEnvelope,
  parseServerHandshake,
  performServerHandshake,
  sanitizeCloseReason,
  splitUtf8Safe,
  topicMatches,
  truncateUtf8,
  validateClientHandshake,
  validateClientKey,
  validateServerHandshake,
  verifyRfcExamples,
} from "../src/net11/index.mjs";

test("self check passes", () => {
  const result = net11SelfCheck();
  assert.equal(result.ok, true, JSON.stringify(result.checks));
});

test("rfc6455 accept key example", () => {
  assert.equal(computeAcceptKey("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
  assert.equal(validateClientKey(generateClientKey()).valid, true);
  assert.equal(validateClientKey("short").valid, false);
});

test("rfc frame examples and masking", () => {
  assert.equal(verifyRfcExamples().ok, true);
  assert.equal(encodeTextFrame("Hello").toString("hex"), "810548656c6c6f");
  const masked = encodeTextFrame("Hello", { mask: true, maskKey: Buffer.from([0x37, 0xfa, 0x21, 0x3d]) });
  assert.equal(masked.toString("hex"), "818537fa213d7f9f4d5158");
  const decoded = decodeFrame(masked, { expectMask: true });
  assert.equal(decoded.frame.payload.toString(), "Hello");
  const key = Buffer.from([1, 2, 3, 4]);
  assert.ok(applyMask(applyMask(Buffer.from("Hello"), key), key).equals(Buffer.from("Hello")));
});

test("frame lengths 125/126/65536 roundtrip", () => {
  for (const size of [0, 1, 125, 126, 1000, 65535, 65536, 70000]) {
    const payload = Buffer.alloc(size, 0x61);
    const frame = encodeFrame({ opcode: OPCODE.BINARY, payload });
    const decoded = decodeFrame(frame);
    assert.equal(decoded.frame.payload.length, size);
    assert.equal(decoded.bytesConsumed, frame.length);
  }
});

test("non-minimal length and reserved opcode rejected", () => {
  assert.throws(() => decodeFrame(Buffer.from([0x81, 126, 0, 5, 104, 101, 108, 108, 111])), /non-minimal/);
  assert.throws(() => decodeFrame(Buffer.from([0x83, 0x00])), /reserved opcode/);
  assert.throws(() => encodeFrame({ opcode: OPCODE.PING, payload: Buffer.alloc(126) }), /125/);
  assert.throws(() => encodeFrame({ opcode: OPCODE.PING, fin: false }), /fragmented|must not be fragmented/);
});

test("streaming parser handles split chunks and coalesced frames", () => {
  const parser = new FrameParser();
  const wire = Buffer.concat([encodeTextFrame("one"), encodeTextFrame("two")]);
  let frames = [];
  for (const byte of wire) frames = frames.concat(parser.push(Buffer.from([byte])));
  assert.deepEqual(frames.map((f) => f.payload.toString()), ["one", "two"]);
  assert.equal(parser.snapshot().framesParsed, 2);
});

test("mask expectations enforced both ways", () => {
  assert.throws(() => decodeFrame(encodeTextFrame("x"), { expectMask: true }), /masked/);
  assert.throws(() => decodeFrame(encodeTextFrame("x", { mask: true }), { expectMask: false }), /must not be masked/);
});

test("fragmentation reassembly with interleaved ping", () => {
  const frames = encodeFragmentedMessage(OPCODE.TEXT, Buffer.from("hello fragmented world"), { fragmentSize: 5 });
  const parser = new FrameParser();
  const reassembler = new MessageReassembler();
  const messages = [];
  const controls = [];
  const wire = Buffer.concat([frames[0], encodePingFrame(Buffer.from("hi")), ...frames.slice(1)]);
  for (const frame of parser.push(wire)) {
    const result = reassembler.push(frame);
    if (result.kind === "message") messages.push(result.payload.toString());
    if (result.kind === "control") controls.push(frame.opcode);
  }
  assert.deepEqual(messages, ["hello fragmented world"]);
  assert.deepEqual(controls, [OPCODE.PING]);
});

test("continuation without start and new data mid-fragment rejected", () => {
  const r = new MessageReassembler();
  assert.throws(() => r.push({ opcode: OPCODE.CONTINUATION, fin: true, payload: Buffer.from("x") }), /continuation/);
  const r2 = new MessageReassembler();
  r2.push({ opcode: OPCODE.TEXT, fin: false, payload: Buffer.from("a") });
  assert.throws(() => r2.push({ opcode: OPCODE.TEXT, fin: true, payload: Buffer.from("b") }), /before fragmented/);
});

test("close payload codes and reasons", () => {
  assert.deepEqual(parseClosePayload(buildClosePayload(1000, "bye")), { code: 1000, reason: "bye", hasCode: true });
  assert.equal(parseClosePayload(Buffer.alloc(0)).code, CLOSE_CODE.NO_STATUS);
  assert.throws(() => parseClosePayload(Buffer.from([0x03])), /1 byte/);
  assert.throws(() => buildClosePayload(1006, "x"), /must not be sent/);
  assert.equal(isSendableCloseCode(4000), true);
  assert.equal(isSendableCloseCode(1005), false);
  const frame = decodeFrame(encodeCloseFrame(1012, "restart"));
  assert.equal(parseClosePayload(frame.frame.payload).code, 1012);
  assert.ok(sanitizeCloseReason("a\r\nb").includes("ab"));
});

test("utf8 validation strict cases", () => {
  assert.equal(isValidUtf8(Buffer.from("zażółć gęślą jaźń ☁ 𝄞", "utf8")), true);
  for (const bad of [[0xc0, 0x80], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80], [0x80], [0xe2, 0x82], [0xf5, 0x80, 0x80, 0x80]]) {
    assert.equal(isValidUtf8(Buffer.from(bad)), false, bad.join(","));
  }
  const validator = new Utf8Validator();
  const bytes = Buffer.from("☁sata", "utf8");
  validator.push(bytes.subarray(0, 2));
  validator.push(bytes.subarray(2));
  assert.equal(validator.finish().codePoints, 5);
  assert.throws(() => new Utf8Validator().push(Buffer.from([0xff])), /UTF-8/);
  assert.equal(truncateUtf8(Buffer.from("☁☁", "utf8"), 4).toString(), "☁");
  assert.deepEqual(splitUtf8Safe(Buffer.from("a☁b", "utf8"), 2).map((c) => c.toString()), ["a", "☁", "b"]);
});

test("handshake build parse validate negotiate", () => {
  const client = buildClientHandshake({
    host: "example.test:8080",
    path: "/chat?room=lobby",
    origin: "http://example.test",
    protocols: ["chat", "superchat"],
    deflate: true,
  });
  const parsed = parseClientHandshake(client.request);
  assert.equal(parsed.pathname, "/chat");
  assert.equal(parsed.query.room, "lobby");
  assert.equal(validateClientHandshake(parsed).ok, true);
  assert.equal(negotiateSubprotocol(parsed.protocols, ["superchat", "chat"]), "superchat");
  const server = performServerHandshake(client.request, { protocols: ["chat"], deflate: true });
  assert.equal(server.protocol, "chat");
  assert.equal(server.deflateEnabled, true);
  const response = parseServerHandshake(server.response);
  assert.equal(validateServerHandshake(response, { clientKey: client.key, offeredProtocols: client.protocols }).ok, true);
});

test("handshake rejects bad version and missing upgrade", () => {
  const client = buildClientHandshake({ host: "x.test" });
  const bad = client.request.replace("Sec-WebSocket-Version: 13", "Sec-WebSocket-Version: 8");
  assert.equal(validateClientHandshake(parseClientHandshake(bad)).ok, false);
  const noUpgrade = client.request.replace("Upgrade: websocket", "Upgrade: h2c");
  assert.equal(validateClientHandshake(parseClientHandshake(noUpgrade)).ok, false);
});

test("origin policy allowlist deny same-host", () => {
  const policy = new OriginPolicy({ allowedOrigins: ["https://good.example"] });
  assert.equal(policy.check("https://good.example").allowed, true);
  assert.equal(policy.check("https://evil.example").allowed, false);
  assert.equal(policy.check(null).allowed, false);
  assert.equal(policy.check("not a url").allowed, false);
  const sameHost = new OriginPolicy({ requireSameHost: true, allowAnyOrigin: true });
  assert.equal(sameHost.check("http://a.example", "a.example").allowed, true);
  assert.equal(sameHost.check("http://b.example", "a.example").allowed, false);
  const server = new WsServer({ originPolicy: { allowedOrigins: ["https://good.example"] } });
  const client = buildClientHandshake({ host: "x.test", origin: "https://evil.example" });
  const rejected = server.handleHandshake(client.request);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.status, 403);
});

test("permessage-deflate negotiation and roundtrip", () => {
  const negotiated = negotiatePermessageDeflate("permessage-deflate; client_max_window_bits", {});
  assert.ok(negotiated.responseHeader.includes("permessage-deflate"));
  assert.throws(() => negotiatePermessageDeflate("permessage-deflate; bogus_param=1", {}), /unknown/);
  const payload = Buffer.from("sata andagi ".repeat(200));
  const compressed = compressMessage(payload);
  assert.ok(compressed.length < payload.length);
  assert.ok(decompressMessage(compressed).equals(payload));
  assert.throws(() => decompressMessage(Buffer.from([1, 2, 3, 4, 5])), /inflate/);
});

test("connection pair text binary json ping pong", () => {
  const { client, server } = createConnectionPair();
  const serverMsgs = [];
  const clientMsgs = [];
  server.on("message", (e) => serverMsgs.push(e));
  client.on("message", (e) => clientMsgs.push(e));
  client.sendText("cześć ☁");
  client.sendBinary(Buffer.from([1, 2, 3]));
  client.sendJson({ a: 1 });
  server.sendText("odpowiedź");
  assert.equal(serverMsgs[0].text, "cześć ☁");
  assert.deepEqual([...serverMsgs[1].data], [1, 2, 3]);
  assert.equal(JSON.parse(serverMsgs[2].text).a, 1);
  assert.equal(clientMsgs[0].text, "odpowiedź");
  const pongs = [];
  client.on("pong", (e) => pongs.push(e.payload.toString()));
  client.ping(Buffer.from("abc"));
  assert.deepEqual(pongs, ["abc"]);
  assert.equal(server.snapshot().stats.pingsReceived, 1);
});

test("connection fragmentation over the wire", () => {
  const { client, server } = createConnectionPair({ client: { fragmentSize: 4, autoFragment: true } });
  const got = [];
  server.on("message", (e) => got.push(e.text));
  client.sendText("fragmented hello world");
  assert.deepEqual(got, ["fragmented hello world"]);
  assert.ok(client.stats.fragmentsSent > 1);
});

test("invalid utf8 text closes with 1007", () => {
  const { client, server } = createConnectionPair();
  const closes = [];
  server.on("close", (e) => closes.push(e.code));
  client.writeRaw(encodeFrame({ opcode: OPCODE.TEXT, payload: Buffer.from([0xff, 0xfe]), mask: true }));
  assert.deepEqual(closes, [CLOSE_CODE.INVALID_PAYLOAD]);
});

test("oversized message closes with 1009", () => {
  const server = new WsConnection({ role: "server", open: true, maxMessageSize: 10, maxPayload: 100 });
  const closes = [];
  server.on("close", (e) => closes.push(e.code));
  server.receive(encodeFrame({ opcode: OPCODE.TEXT, payload: Buffer.alloc(50, 0x61), mask: true }));
  assert.deepEqual(closes, [CLOSE_CODE.MESSAGE_TOO_BIG]);
});

test("unmasked client frame is protocol error", () => {
  const server = new WsConnection({ role: "server", open: true });
  const closes = [];
  server.on("close", (e) => closes.push(e.code));
  server.receive(encodeTextFrame("not masked"));
  assert.deepEqual(closes, [CLOSE_CODE.PROTOCOL_ERROR]);
});

test("close handshake echoes and finishes both sides", () => {
  const { client, server } = createConnectionPair();
  const events = [];
  client.on("close", (e) => events.push(["client", e.code, e.reason]));
  server.on("close", (e) => events.push(["server", e.code, e.reason]));
  client.close(1000, "pa pa");
  assert.equal(client.isClosed, true);
  assert.equal(server.isClosed, true);
  assert.ok(events.some((e) => e[0] === "server" && e[2] === "pa pa"));
});

test("backpressure queue drains and reports bufferedAmount", () => {
  const queue = new SendQueue({ highWaterMark: 10, lowWaterMark: 2, maxQueueBytes: 100 });
  queue.setWritable(false);
  queue.enqueue(Buffer.alloc(20));
  assert.equal(queue.isBackpressured, true);
  assert.equal(queue.queuedBytes, 20);
  const sent = [];
  queue.setWritable(true);
  const result = queue.flush((buf) => { sent.push(buf.length); return true; });
  assert.equal(result.sent, 1);
  assert.equal(queue.queuedBytes, 0);
  const conn = new WsConnection({ role: "server", open: true, highWaterMark: 10, lowWaterMark: 2 });
  const delivered = [];
  conn.setWritable(false);
  conn.attachTransport((buf) => { delivered.push(buf.length); return true; });
  conn.sendText("x".repeat(50));
  assert.ok(conn.bufferedAmount > 0);
  assert.equal(conn.backpressured, true);
  let drained = false;
  conn.on("drain", () => { drained = true; });
  conn.setWritable(true);
  assert.equal(conn.bufferedAmount, 0);
  assert.equal(drained, true);
  assert.ok(delivered.length >= 1);
});

test("rate limiters token bucket and sliding window", () => {
  let now = 1000000;
  const bucket = new TokenBucketLimiter({ capacity: 3, refillPerSecond: 10, now: () => now });
  assert.equal(bucket.tryAcquire(), true);
  assert.equal(bucket.tryAcquire(), true);
  assert.equal(bucket.tryAcquire(), true);
  assert.equal(bucket.tryAcquire(), false);
  assert.ok(bucket.retryAfterMs() > 0);
  now += 1000;
  assert.equal(bucket.tryAcquire(), true);
  const sliding = new SlidingWindowLimiter({ limit: 2, windowMs: 1000, now: () => now });
  assert.equal(sliding.tryAcquire(), true);
  assert.equal(sliding.tryAcquire(), true);
  assert.equal(sliding.tryAcquire(), false);
  now += 1001;
  assert.equal(sliding.tryAcquire(), true);
});

test("connection message rate limit closes with 1008", () => {
  const { client, server } = createConnectionPair({
    server: { rateLimit: { burst: 2, messagesPerSecond: 0 } },
  });
  const closes = [];
  server.on("close", (e) => closes.push(e.code));
  client.sendText("1");
  client.sendText("2");
  client.sendText("3");
  assert.deepEqual(closes, [CLOSE_CODE.POLICY_VIOLATION]);
  assert.equal(server.stats.rateLimited, 1);
});

test("deflate over connection pair", () => {
  const { server, client, serverConnection } = connectPair(
    { deflate: true, protocols: ["chat"] },
    { deflate: true, protocols: ["chat"] },
    { origin: "http://localhost", deflate: true },
  );
  const got = [];
  serverConnection.on("message", (e) => got.push(e));
  client.sendText("powtarzalna wiadomość ".repeat(100));
  assert.equal(got.length, 1);
  assert.equal(got[0].compressed, true);
  assert.ok(got[0].text.startsWith("powtarzalna"));
  client.close();
  server.close();
});

test("server client rooms broadcast presence", () => {
  const server = new WsServer({ protocols: ["chat"] });
  const rooms = new RoomManager();
  const fake = () => {
    const received = [];
    return { isOpen: true, received, send: (d) => received.push(d), sendJson: (v) => received.push(JSON.stringify(v)) };
  };
  const a = fake();
  const b = fake();
  const c = fake();
  rooms.join("lobby", "ala", a);
  rooms.join("lobby", "ola", b);
  rooms.join("lobby", "ula", c);
  rooms.join("games", "ala", a);
  assert.deepEqual(rooms.membersOf("lobby").sort(), ["ala", "ola", "ula"]);
  assert.deepEqual(rooms.roomsOf("ala"), ["games", "lobby"]);
  const result = rooms.broadcast("lobby", "hej", { except: "ala", from: "ala" });
  assert.equal(result.delivered, 2);
  assert.equal(a.received.length, 0);
  assert.deepEqual(b.received, ["hej"]);
  rooms.presence.setStatus("ola", "away");
  assert.equal(rooms.presence.get("ola").status, "away");
  assert.equal(rooms.presenceInRoom("lobby").length, 3);
  rooms.leave("lobby", "ula");
  assert.deepEqual(rooms.membersOf("lobby").sort(), ["ala", "ola"]);
  assert.equal(rooms.getRoom("lobby").recentHistory(10).length, 1);
  server.close();
});

test("presence expiry and prune", () => {
  let now = 0;
  const presence = new PresenceRegistry({ ttlMs: 1000, now: () => now });
  presence.set("ala", { displayName: "Ala" });
  now = 500;
  presence.heartbeat("ala");
  now = 1200;
  assert.equal(presence.isOnline("ala"), true);
  now = 2000;
  assert.equal(presence.isOnline("ala"), false);
  assert.deepEqual(presence.prune(), ["ala"]);
});

test("reconnect policy backoff and retryable codes", () => {
  const policy = new ReconnectPolicy({ initialDelayMs: 100, maxDelayMs: 1000, multiplier: 2, jitterRatio: 0, maxAttempts: 3 });
  assert.deepEqual(policy.delays(5), [100, 200, 400, 800, 1000]);
  assert.equal(policy.shouldRetry(0, CLOSE_CODE.ABNORMAL), true);
  assert.equal(policy.shouldRetry(0, CLOSE_CODE.NORMAL), false);
  assert.equal(policy.shouldRetry(3, CLOSE_CODE.ABNORMAL), false);
  assert.deepEqual(policy.nextAttempt(0, 1013), { attempt: 1, delayMs: 100 });
});

test("client reconnect after simulated drop", () => {
  const { server, client, serverConnection } = connectPair({ protocols: ["chat"] }, { protocols: ["chat"], reconnect: { initialDelayMs: 10, jitterRatio: 0 } });
  const got = [];
  server.on("message", (e) => got.push(e.text));
  client.sendText("przed");
  client.simulateDrop();
  assert.equal(client.isOpen, false);
  const result = client.reconnect();
  assert.equal(result.reconnected, true);
  assert.equal(client.isOpen, true);
  client.sendText("po");
  assert.deepEqual(got, ["przed", "po"]);
  void serverConnection;
  client.close();
  server.close();
});

test("heartbeat monitor timeout", () => {
  let now = 0;
  const monitor = new HeartbeatMonitor({ intervalMs: 100, timeoutMs: 50, maxMissed: 2, now: () => now });
  monitor.recordPing();
  now = 40;
  assert.equal(monitor.check().alive, true);
  now = 100;
  assert.equal(monitor.check().reason, "pong-timeout");
  monitor.recordPong();
  assert.equal(monitor.check().alive, true);
});

test("envelope and topic pubsub", () => {
  const envelope = createEnvelope("chat", { text: "hej" }, { room: "lobby" });
  const parsed = parseEnvelope(JSON.stringify(envelope));
  assert.equal(parsed.type, "chat");
  assert.equal(parsed.room, "lobby");
  assert.throws(() => parseEnvelope("{}"), /type/);
  assert.equal(topicMatches("game/+/state", "game/snake/state"), true);
  assert.equal(topicMatches("game/#", "game/snake/state/deep"), true);
  assert.equal(topicMatches("game/+", "game/snake/state"), false);
  const bus = new TopicBus();
  const received = [];
  const fake = { isOpen: true, sendJson: (v) => received.push(v) };
  bus.subscribe("ala", "game/+/state", fake);
  const published = bus.publish("game/snake/state", { score: 7 }, { retain: true });
  assert.equal(published.delivered, 1);
  assert.equal(received[0].data.score, 7);
  const late = bus.subscribe("ola", "game/#", fake);
  assert.equal(late.retained.length, 1);
});

test("server broadcast and connection limit", () => {
  const server = new WsServer({ maxConnections: 1 });
  const first = buildClientHandshake({ host: "x.test" });
  const accepted = server.handleHandshake(first.request, { remoteAddress: "1.2.3.4" });
  assert.equal(accepted.ok, true);
  const second = buildClientHandshake({ host: "x.test" });
  const rejected = server.handleHandshake(second.request, { remoteAddress: "5.6.7.8" });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.status, 429);
  accepted.connection.markOpen();
  const delivered = [];
  accepted.connection.attachTransport((buf) => { delivered.push(buf); return true; });
  const result = server.broadcast("hej wszystkim");
  assert.equal(result.delivered, 1);
  assert.ok(delivered.length >= 1);
  server.close();
});

test("authenticator rejection", () => {
  const server = new WsServer({ authenticator: () => ({ ok: false, status: 401, message: "nope" }) });
  const client = buildClientHandshake({ host: "x.test" });
  const result = server.handleHandshake(client.request);
  assert.equal(result.ok, false);
  assert.equal(result.status, 401);
});

test("pause and resume incoming", () => {
  const { client, server } = createConnectionPair();
  const got = [];
  server.on("message", (e) => got.push(e.text));
  server.pause();
  client.sendText("czekaj");
  assert.deepEqual(got, []);
  server.resume();
  assert.deepEqual(got, ["czekaj"]);
});
