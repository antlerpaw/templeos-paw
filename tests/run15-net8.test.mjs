import test from "node:test";
import assert from "node:assert/strict";
import {
  encodePacket, decodePacket, encodeVariableByteInteger, decodeVariableByteInteger,
  PacketStreamDecoder, topicMatches, validateTopicFilter, validateTopicName, TopicTrie,
  RetainedStore, VirtualClock, createSimulation, encodeSnPacket, decodeSnPacket,
  AccessControl, parseAclText, Backoff, seededRandom, flushMicrotasks, advanceAndFlush,
  Broker, BrokerPersistence, MessageArchive, benchmarkRoundTrip, requestResponse,
} from "../src/net8/index.mjs";

const txt = (m) => new TextDecoder().decode(m.payload);

test("variable byte integer round trip and bounds", () => {
  for (const value of [0, 1, 127, 128, 16383, 16384, 2097151, 268435455]) {
    const encoded = encodeVariableByteInteger(value);
    assert.equal(decodeVariableByteInteger(encoded).value, value);
  }
  assert.throws(() => encodeVariableByteInteger(268435456));
  assert.throws(() => decodeVariableByteInteger(Uint8Array.of(0x80, 0x80, 0x80, 0x80, 0x01)));
});

test("connect v5 with will, auth and properties round trips", () => {
  const bytes = encodePacket({
    type: "connect", version: 5, clientId: "paw-1", cleanSession: false, keepAlive: 30,
    username: "osaka", password: "sata",
    will: { topic: "status/osaka", payload: "gone", qos: 1, retain: true, properties: { willDelayInterval: 5 } },
    properties: { sessionExpiryInterval: 3600, receiveMaximum: 10, userProperties: [["k", "v"]] },
  }, 5);
  const packet = decodePacket(bytes, { version: 5 });
  assert.equal(packet.clientId, "paw-1");
  assert.equal(packet.cleanSession, false);
  assert.equal(packet.will.topic, "status/osaka");
  assert.equal(txt(packet.will), "gone");
  assert.equal(packet.properties.sessionExpiryInterval, 3600);
  assert.deepEqual(packet.properties.userProperties, [["k", "v"]]);
  assert.equal(packet.username, "osaka");
});

test("connect v4 round trips without properties", () => {
  const bytes = encodePacket({ type: "connect", clientId: "old", cleanSession: true, keepAlive: 60 }, 4);
  const packet = decodePacket(bytes, { version: 4 });
  assert.equal(packet.version, 4);
  assert.equal(packet.clientId, "old");
  assert.deepEqual(packet.properties, {});
});

test("publish qos2 with properties round trips", () => {
  const bytes = encodePacket({
    type: "publish", topic: "a/b", payload: "hello", qos: 2, retain: true, dup: true, packetId: 42,
    properties: { contentType: "text/plain", messageExpiryInterval: 60, correlationData: new Uint8Array([1, 2]) },
  }, 5);
  const packet = decodePacket(bytes);
  assert.equal(packet.qos, 2);
  assert.equal(packet.packetId, 42);
  assert.equal(packet.retain, true);
  assert.equal(packet.dup, true);
  assert.equal(packet.properties.contentType, "text/plain");
  assert.deepEqual([...packet.properties.correlationData], [1, 2]);
  assert.equal(txt(packet), "hello");
});

test("all ack-like and control packets round trip", () => {
  for (const type of ["puback", "pubrec", "pubrel", "pubcomp"]) {
    const packet = decodePacket(encodePacket({ type, packetId: 7, reasonCode: 0x10 }, 5));
    assert.equal(packet.type, type);
    assert.equal(packet.packetId, 7);
    assert.equal(packet.reasonCode, 0x10);
  }
  assert.equal(decodePacket(encodePacket({ type: "pingreq" })).type, "pingreq");
  assert.equal(decodePacket(encodePacket({ type: "pingresp" })).type, "pingresp");
  const auth = decodePacket(encodePacket({ type: "auth", reasonCode: 0x18, properties: { authenticationMethod: "X" } }));
  assert.equal(auth.properties.authenticationMethod, "X");
  const disc = decodePacket(encodePacket({ type: "disconnect", reasonCode: 0x04 }));
  assert.equal(disc.reasonCode, 0x04);
});

test("subscribe/suback/unsubscribe options round trip", () => {
  const sub = decodePacket(encodePacket({
    type: "subscribe", packetId: 3, properties: { subscriptionIdentifier: [9] },
    subscriptions: [{ filter: "a/+", qos: 1, noLocal: true, retainAsPublished: true, retainHandling: 1 }],
  }));
  assert.equal(sub.subscriptions[0].noLocal, true);
  assert.equal(sub.subscriptions[0].retainHandling, 1);
  assert.deepEqual(sub.properties.subscriptionIdentifier, [9]);
  const suback = decodePacket(encodePacket({ type: "suback", packetId: 3, reasonCodes: [1, 0x87] }));
  assert.deepEqual(suback.reasonCodes, [1, 0x87]);
  const unsub = decodePacket(encodePacket({ type: "unsubscribe", packetId: 4, filters: ["a/+"] }));
  assert.deepEqual(unsub.filters, ["a/+"]);
  const unsuback = decodePacket(encodePacket({ type: "unsuback", packetId: 4, reasonCodes: [0] }));
  assert.deepEqual(unsuback.reasonCodes, [0]);
});

test("malformed packets are rejected", () => {
  assert.throws(() => decodePacket(Uint8Array.of(0x00, 0x00)));
  assert.throws(() => decodePacket(encodePacket({ type: "publish", topic: "a/#", payload: "x" })));
  const badFlags = encodePacket({ type: "subscribe", packetId: 1, subscriptions: [{ filter: "a", qos: 0 }] });
  badFlags[0] = 0x80;
  assert.throws(() => decodePacket(badFlags));
  assert.throws(() => validateTopicName("a/+"));
  assert.throws(() => validateTopicFilter("a/#/b"));
  assert.throws(() => validateTopicFilter("a/b#"));
});

test("stream decoder handles fragmentation and coalescing", () => {
  const a = encodePacket({ type: "pingreq" });
  const b = encodePacket({ type: "publish", topic: "x/y", payload: "data", qos: 0 });
  const joined = new Uint8Array(a.length + b.length);
  joined.set(a); joined.set(b, a.length);
  const decoder = new PacketStreamDecoder();
  let packets = [];
  for (const byte of joined) packets = packets.concat(decoder.push(Uint8Array.of(byte)));
  assert.deepEqual(packets.map((p) => p.type), ["pingreq", "publish"]);
  assert.equal(decoder.pendingBytes(), 0);
});

test("topic matching wildcards and dollar rule", () => {
  assert.equal(topicMatches("a/+", "a/b"), true);
  assert.equal(topicMatches("a/+", "a/b/c"), false);
  assert.equal(topicMatches("a/#", "a"), true);
  assert.equal(topicMatches("a/#", "a/b/c"), true);
  assert.equal(topicMatches("#", "$SYS/broker"), false);
  assert.equal(topicMatches("$SYS/#", "$SYS/broker"), true);
  assert.equal(topicMatches("+/+", "/finance"), true);
  assert.equal(topicMatches("$share/g/a/+", "a/b"), true);
});

test("topic trie matches subscribers", () => {
  const trie = new TopicTrie();
  trie.insert("sensors/+/temp", "one");
  trie.insert("sensors/#", "two");
  trie.insert("other", "three");
  assert.deepEqual(trie.match("sensors/kitchen/temp").sort(), ["one", "two"]);
  trie.remove("sensors/#", "two");
  assert.deepEqual(trie.match("sensors/kitchen/temp"), ["one"]);
});

test("retained store set, clear, expiry", () => {
  const clock = new VirtualClock();
  const store = new RetainedStore({ clock });
  store.set("a/b", "one", { qos: 1 });
  assert.equal(txt(store.get("a/b")), "one");
  assert.equal(store.matching("a/+").length, 1);
  store.set("a/b", "", {});
  assert.equal(store.get("a/b"), null);
  store.set("a/c", "temp", { messageExpiryInterval: 10 });
  clock.advance(11000);
  assert.equal(store.get("a/c"), null);
});

test("virtual clock timers and backoff", () => {
  const clock = new VirtualClock();
  const order = [];
  clock.setTimeout(() => order.push("b"), 200);
  clock.setTimeout(() => order.push("a"), 100);
  const interval = clock.setInterval(() => order.push("tick"), 50);
  clock.advance(120);
  clock.clearInterval(interval);
  clock.advance(200);
  assert.deepEqual(order, ["tick", "a", "tick", "b"]);
  const backoff = new Backoff({ base: 100, factor: 2, max: 250, jitter: 0 });
  assert.deepEqual([backoff.next(), backoff.next(), backoff.next()], [100, 200, 250]);
  backoff.reset();
  assert.equal(backoff.next(), 100);
  assert.equal(seededRandom(5)(), seededRandom(5)());
});

test("qos0/1/2 pub sub end to end", async () => {
  const sim = createSimulation();
  const sub = sim.addClient("sub");
  const pub = sim.addClient("pub");
  await sub.connect(); await pub.connect();
  await sub.subscribe("chat/room", { qos: 2 });
  await pub.publish("chat/room", "zero", { qos: 0 });
  await pub.publish("chat/room", "one", { qos: 1 });
  const result = await pub.publish("chat/room", "two", { qos: 2 });
  assert.equal(result.reasonCode, 0);
  await flushMicrotasks();
  assert.deepEqual(sub.received.map(txt), ["zero", "one", "two"]);
  assert.deepEqual(sub.received.map((m) => m.qos), [0, 1, 2]);
});

test("wildcard routing, noLocal and downgrade", async () => {
  const sim = createSimulation();
  const a = sim.addClient("a");
  const b = sim.addClient("b");
  await a.connect(); await b.connect();
  await a.subscribe("sensors/+/temp", { qos: 0, noLocal: true });
  await b.subscribe("sensors/#", { qos: 1 });
  await a.publish("sensors/kitchen/temp", "21", { qos: 2 });
  await flushMicrotasks();
  assert.equal(a.received.length, 0);
  assert.equal(b.received.length, 1);
  assert.equal(b.received[0].qos, 1);
});

test("retained replay and clearing", async () => {
  const sim = createSimulation();
  const pub = sim.addClient("pub");
  await pub.connect();
  await pub.publish("state/lamp", "on", { qos: 1, retain: true });
  const sub = sim.addClient("sub");
  await sub.connect();
  await sub.subscribe("state/+", { qos: 1 });
  await flushMicrotasks();
  assert.equal(sub.received.length, 1);
  assert.equal(sub.received[0].retain, true);
  await pub.publish("state/lamp", "", { qos: 1, retain: true });
  const late = sim.addClient("late");
  await late.connect();
  await late.subscribe("state/+", { qos: 1 });
  await flushMicrotasks();
  assert.equal(late.received.length, 0);
});

test("retain handling 2 suppresses replay", async () => {
  const sim = createSimulation();
  const pub = sim.addClient("pub");
  await pub.connect();
  await pub.publish("state/x", "1", { retain: true, qos: 1 });
  const sub = sim.addClient("sub");
  await sub.connect();
  await sub.subscribe("state/x", { qos: 1, retainHandling: 2 });
  await flushMicrotasks();
  assert.equal(sub.received.length, 0);
});

test("will published on ungraceful close, not graceful", async () => {
  const sim = createSimulation();
  const watcher = sim.addClient("watcher");
  await watcher.connect();
  await watcher.subscribe("status/+", { qos: 1 });
  const dying = sim.addClient("dying", { will: { topic: "status/dying", payload: "gone", qos: 1, retain: false } });
  await dying.connect();
  dying.endpoint.close("crash");
  await flushMicrotasks();
  assert.deepEqual(watcher.received.map(txt), ["gone"]);
  const polite = sim.addClient("polite", { will: { topic: "status/polite", payload: "gone", qos: 1 } });
  await polite.connect();
  await polite.disconnect();
  await flushMicrotasks();
  assert.equal(watcher.received.length, 1);
});

test("will delay cancelled by reconnect", async () => {
  const sim = createSimulation();
  const watcher = sim.addClient("watcher");
  await watcher.connect();
  await watcher.subscribe("status/+", { qos: 1 });
  const flaky = sim.addClient("flaky", {
    cleanSession: false, sessionExpiryInterval: 60,
    will: { topic: "status/flaky", payload: "gone", qos: 1, properties: { willDelayInterval: 10 } },
  });
  await flaky.connect();
  flaky.endpoint.close("crash");
  await advanceAndFlush(sim.clock, sim.broker, 5000);
  await flaky.connect();
  await advanceAndFlush(sim.clock, sim.broker, 20000);
  assert.equal(watcher.received.length, 0);
});

test("session persistence and offline queue", async () => {
  const sim = createSimulation();
  const sub = sim.addClient("sub", { cleanSession: false, sessionExpiryInterval: 3600 });
  const pub = sim.addClient("pub");
  await sub.connect(); await pub.connect();
  await sub.subscribe("jobs", { qos: 1 });
  await sub.disconnect();
  await pub.publish("jobs", "job1", { qos: 1 });
  await pub.publish("jobs", "job0", { qos: 0 });
  const info = await sub.connect();
  assert.equal(info.sessionPresent, true);
  await flushMicrotasks();
  assert.deepEqual(sub.received.map(txt), ["job1"]);
});

test("clean session drops subscriptions", async () => {
  const sim = createSimulation();
  const sub = sim.addClient("sub", { cleanSession: true, resubscribe: false });
  const pub = sim.addClient("pub");
  await sub.connect(); await pub.connect();
  await sub.subscribe("x", { qos: 1 });
  await sub.disconnect();
  const info = await sub.connect();
  assert.equal(info.sessionPresent, false);
  await pub.publish("x", "hi", { qos: 1 });
  await flushMicrotasks();
  assert.equal(sub.received.length, 0);
});

test("shared subscriptions load balance", async () => {
  const sim = createSimulation();
  const workers = [];
  for (const name of ["w1", "w2"]) {
    const worker = sim.addClient(name);
    await worker.connect();
    await worker.subscribe("$share/pool/tasks", { qos: 1 });
    workers.push(worker);
  }
  const pub = sim.addClient("pub");
  await pub.connect();
  for (let i = 0; i < 4; i++) await pub.publish("tasks", `t${i}`, { qos: 1 });
  await flushMicrotasks();
  assert.equal(workers[0].received.length, 2);
  assert.equal(workers[1].received.length, 2);
});

test("auth refuses bad password, acl denies publish", async () => {
  const sim = createSimulation({
    broker: {
      acl: {
        allowAnonymous: false,
        users: [{ username: "osaka", password: "sata" }],
        rules: [{ effect: "deny", action: "publish", topicFilter: "secret/#" }],
      },
    },
  });
  const bad = sim.addClient("bad", { username: "osaka", password: "wrong" });
  await assert.rejects(bad.connect(), /refused/);
  const good = sim.addClient("good", { username: "osaka", password: "sata" });
  await good.connect();
  await assert.rejects(good.publish("secret/x", "no", { qos: 1 }), /refused/);
  await good.publish("public/x", "yes", { qos: 1 });
});

test("acl unit behaviour and text parsing", () => {
  const acl = new AccessControl({ rules: parseAclText("deny publish secret/#\nallow subscribe public/#") });
  assert.equal(acl.canPublish({ clientId: "c" }, "secret/x"), false);
  assert.equal(acl.canPublish({ clientId: "c" }, "public/x"), true);
  assert.equal(acl.canSubscribe({ clientId: "c" }, "public/+"), true);
});

test("keepalive timeout closes idle client and fires will", async () => {
  const sim = createSimulation();
  const watcher = sim.addClient("watcher");
  await watcher.connect();
  await watcher.subscribe("status/+", { qos: 1 });
  const idle = sim.addClient("idle", { keepAlive: 10, will: { topic: "status/idle", payload: "timeout", qos: 1 } });
  await idle.connect();
  idle.endpoint.onData = () => {};
  sim.broker.getSession("idle").lastSeenAt = sim.clock.now() - 20000;
  sim.broker.tick();
  await flushMicrotasks();
  assert.deepEqual(watcher.received.map(txt), ["timeout"]);
});

test("topic alias both directions", async () => {
  const sim = createSimulation();
  const sub = sim.addClient("sub", { topicAliasMaximum: 4 });
  const pub = sim.addClient("pub");
  await sub.connect(); await pub.connect();
  await sub.subscribe("very/long/topic/name", { qos: 1 });
  await pub.publish("very/long/topic/name", "first", { qos: 1 });
  await pub.publish("very/long/topic/name", "second", { qos: 1 });
  await flushMicrotasks();
  assert.deepEqual(sub.received.map(txt), ["first", "second"]);
  assert.ok(sub.received.every((m) => m.topic === "very/long/topic/name"));
  assert.ok(pub.outboundAliases.size >= 1);
});

test("flow control window queues excess publishes", async () => {
  const sim = createSimulation({ broker: { receiveMaximum: 2 } });
  const pub = sim.addClient("pub", { link: { latency: 1000 } });
  const sub = sim.addClient("sub");
  await sub.connect();
  await sub.subscribe("flow", { qos: 1 });
  const connecting = pub.connect();
  sim.clock.advance(2000);
  await connecting;
  const pending = [1, 2, 3, 4].map((i) => pub.publish("flow", `m${i}`, { qos: 1 }));
  assert.equal(pub.inflight.size, 2);
  assert.equal(pub.offlineQueue.length, 2);
  for (let i = 0; i < 6; i++) {
    sim.clock.advance(1000);
    await flushMicrotasks();
  }
  await Promise.all(pending);
  assert.equal(sub.received.length, 4);
});

test("reconnect with backoff and resubscribe", async () => {
  const sim = createSimulation();
  const client = sim.addClient("flaky", { autoReconnect: true, backoff: { base: 100, jitter: 0 } });
  const pub = sim.addClient("pub");
  await client.connect(); await pub.connect();
  await client.subscribe("news", { qos: 1 });
  client.endpoint.close("drop");
  assert.equal(client.connected, false);
  await advanceAndFlush(sim.clock, sim.broker, 100);
  assert.equal(client.connected, true);
  await pub.publish("news", "back", { qos: 1 });
  await flushMicrotasks();
  assert.deepEqual(client.received.map(txt), ["back"]);
});

test("offline publish queue flushes on connect", async () => {
  const sim = createSimulation();
  const sub = sim.addClient("sub");
  await sub.connect();
  await sub.subscribe("queued", { qos: 1 });
  const pub = sim.addClient("pub");
  const pending = pub.publish("queued", "later", { qos: 1 });
  await pub.connect();
  await pending;
  await flushMicrotasks();
  assert.deepEqual(sub.received.map(txt), ["later"]);
});

test("session takeover disconnects old connection", async () => {
  const sim = createSimulation();
  const first = sim.addClient("first", { clientId: "same" });
  await first.connect();
  const second = sim.addClient("second", { clientId: "same" });
  await second.connect();
  await flushMicrotasks();
  assert.equal(first.connected, false);
  assert.equal(second.connected, true);
});

test("mqtt 3.1.1 client end to end", async () => {
  const sim = createSimulation();
  const sub = sim.addClient("sub", { version: 4 });
  const pub = sim.addClient("pub", { version: 4 });
  await sub.connect(); await pub.connect();
  await sub.subscribe("legacy", { qos: 1 });
  await pub.publish("legacy", "old-school", { qos: 1 });
  await flushMicrotasks();
  assert.deepEqual(sub.received.map(txt), ["old-school"]);
});

test("enhanced auth challenge flow", async () => {
  const sim = createSimulation({ broker: { enhancedAuth: { method: "TOKEN", expectedToken: "let-me-in" } } });
  const client = sim.addClient("authy", {
    connectProperties: { authenticationMethod: "TOKEN" },
    authHandler: () => "let-me-in",
  });
  const info = await client.connect();
  assert.equal(info.sessionPresent, false);
  assert.equal(client.connected, true);
});

test("subscription identifier forwarded", async () => {
  const sim = createSimulation();
  const sub = sim.addClient("sub");
  const pub = sim.addClient("pub");
  await sub.connect(); await pub.connect();
  await sub.subscribe("tagged", { qos: 1, subscriptionIdentifier: 77 });
  await pub.publish("tagged", "x", { qos: 1 });
  await flushMicrotasks();
  assert.deepEqual(sub.received[0].properties.subscriptionIdentifier, [77]);
});

test("request response pattern", async () => {
  const sim = createSimulation();
  const responder = sim.addClient("responder");
  const requester = sim.addClient("requester");
  await responder.connect(); await requester.connect();
  await responder.subscribe("rpc/echo", { qos: 1 });
  responder.addMessageHandler((message) => {
    responder.publish(message.properties.responseTopic, `echo:${message.text}`, {
      qos: 1, properties: { correlationData: message.properties.correlationData },
    });
  }, "rpc/echo");
  const response = await requestResponse(requester, "rpc/echo", "hello", { responseTopic: "reply/requester", correlationData: new TextEncoder().encode("c1") });
  assert.equal(response.text, "echo:hello");
});

test("mqtt-sn codec round trips", () => {
  const connect = decodeSnPacket(encodeSnPacket({ type: "connect", clientId: "sn1", cleanSession: true, keepAlive: 30 }));
  assert.equal(connect.clientId, "sn1");
  const publish = decodeSnPacket(encodeSnPacket({ type: "publish", topicId: 5, messageId: 9, qos: 1, payload: "data" }));
  assert.equal(publish.topicId, 5);
  assert.equal(txt(publish), "data");
  const search = decodeSnPacket(encodeSnPacket({ type: "searchgw", radius: 2 }));
  assert.equal(search.radius, 2);
  const long = decodeSnPacket(encodeSnPacket({ type: "publish", topicId: 1, messageId: 1, qos: 0, payload: "x".repeat(300) }));
  assert.equal(long.payload.length, 300);
});

test("mqtt-sn gateway bridges to broker", async () => {
  const sim = createSimulation();
  const watcher = sim.addClient("watcher");
  await watcher.connect();
  await watcher.subscribe("sn/temp", { qos: 1 });
  const { endpoint } = sim.addSnClient("sensor");
  const inbox = [];
  endpoint.onData = (bytes) => inbox.push(decodeSnPacket(bytes));
  endpoint.send(encodeSnPacket({ type: "connect", clientId: "sensor", cleanSession: true, keepAlive: 60 }));
  endpoint.send(encodeSnPacket({ type: "register", topicId: 0, messageId: 1, topic: "sn/temp" }));
  const regack = inbox.find((p) => p.type === "regack");
  assert.ok(regack.topicId > 0);
  endpoint.send(encodeSnPacket({ type: "publish", topicId: regack.topicId, messageId: 2, qos: 1, payload: "22.5" }));
  await flushMicrotasks();
  assert.deepEqual(watcher.received.map(txt), ["22.5"]);
  assert.ok(inbox.some((p) => p.type === "puback"));
});

test("broker snapshot restore keeps retained and sessions", async () => {
  const clock = new VirtualClock();
  const broker = new Broker({ clock });
  broker.publish("state/x", "saved", { qos: 1, retain: true });
  const persistence = new BrokerPersistence({ clock });
  persistence.saveBroker(broker);
  const restored = new Broker({ clock });
  assert.equal(persistence.loadBroker(restored), true);
  assert.equal(txt(restored.retained.get("state/x")), "saved");
  const archive = new MessageArchive({ clock });
  archive.attachToBroker(restored, "state/+");
  restored.publish("state/y", "new", { qos: 1 });
  assert.equal(archive.query({ filter: "state/+" }).length, 1);
});

test("simulation scenario runner and benchmark", async () => {
  const sim = createSimulation();
  sim.addClient("sub");
  sim.addClient("pub");
  const results = await sim.runScenario([
    { connect: "sub" },
    { subscribe: { client: "sub", filter: "demo", options: { qos: 1 } } },
    { connect: "pub" },
    { publish: { client: "pub", topic: "demo", payload: "hi", options: { qos: 1 } } },
    { assert: ({ clients }) => clients.get("sub").received.length === 1, name: "one message" },
  ]);
  assert.equal(results.length, 5);
  const bench = await benchmarkRoundTrip({ count: 25, qos: 1 });
  assert.equal(bench.received, 25);
});

test("fragmented transport still delivers", async () => {
  const sim = createSimulation();
  const sub = sim.addClient("sub", { link: { faults: { fragmentSize: 1 } } });
  const pub = sim.addClient("pub", { link: { faults: { fragmentSize: 3 } } });
  await sub.connect(); await pub.connect();
  await sub.subscribe("frag", { qos: 1 });
  await pub.publish("frag", "in pieces", { qos: 1 });
  await flushMicrotasks();
  assert.deepEqual(sub.received.map(txt), ["in pieces"]);
});
