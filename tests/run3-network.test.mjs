import test from "node:test";
import assert from "node:assert/strict";
import {
  BROADCAST_MAC,
  DnsServer,
  FragmentReassembler,
  HttpHeaders,
  HttpParser,
  HttpRouter,
  RoutingTable,
  SeededRng,
  VirtualClock,
  VirtualNetwork,
  WebSocketConnection,
  buildDnsQuery,
  bytesToHex,
  bytesToString,
  computeAcceptKey,
  crc32,
  decodeArpPacket,
  decodeDnsMessage,
  decodeEthernetFrame,
  decodeIcmpPacket,
  decodeIpv4Packet,
  decodeTcpSegment,
  decodeUdpDatagram,
  decodeWsFrame,
  encodeArpPacket,
  encodeEthernetFrame,
  encodeIpv4Packet,
  encodeTcpSegment,
  encodeUdpDatagram,
  encodeWsFrame,
  fragmentIpv4Packet,
  internetChecksum,
  parseHttpRequest,
  parseHttpResponse,
  serializeHttpRequest,
  serializeHttpResponse,
  sha1Hex,
  toBytes,
  webSocketUpgradeHandler,
  TCP_FLAG_ACK,
  TCP_FLAG_SYN,
} from "../src/network/index.mjs";

function makeLan(cableOptions = {}) {
  const network = new VirtualNetwork({ seed: 1234, cable: { latencyMs: 1, ...cableOptions } });
  const sw = network.createSwitch({ name: "sw1" });
  const alice = network.createHost({ name: "alice", ip: "10.0.0.1" });
  const bob = network.createHost({ name: "bob", ip: "10.0.0.2" });
  network.connectHostToSwitch(alice, sw);
  network.connectHostToSwitch(bob, sw);
  return { network, sw, alice, bob, clock: network.clock };
}

test("bytes: crc32, checksum, sha1 known vectors", () => {
  assert.equal(crc32(toBytes("123456789")), 0xcbf43926);
  assert.equal(sha1Hex(toBytes("abc")), "a9993e364706816aba3e25717850c26c9cd0d89d");
  assert.equal(sha1Hex(toBytes("")), "da39a3ee5e6b4b0d3255bfef95601890afd80709");
  const data = toBytes("hello network");
  const sum = internetChecksum(data);
  assert.ok(sum >= 0 && sum <= 0xffff);
});

test("seeded rng is deterministic", () => {
  const a = new SeededRng(99);
  const b = new SeededRng(99);
  const seqA = Array.from({ length: 20 }, () => a.nextUint32());
  const seqB = Array.from({ length: 20 }, () => b.nextUint32());
  assert.deepEqual(seqA, seqB);
  const c = new SeededRng(100);
  assert.notDeepEqual(seqA, Array.from({ length: 20 }, () => c.nextUint32()));
});

test("ethernet frame encode/decode with FCS and corruption detection", () => {
  const frame = encodeEthernetFrame({
    dstMac: "02:00:00:00:00:02",
    srcMac: "02:00:00:00:00:01",
    ethertype: 0x0800,
    payload: toBytes("payload-data"),
  });
  const decoded = decodeEthernetFrame(frame);
  assert.equal(decoded.dstMac, "02:00:00:00:00:02");
  assert.equal(decoded.srcMac, "02:00:00:00:00:01");
  assert.equal(decoded.ethertypeName, "ipv4");
  assert.equal(decoded.fcsValid, true);
  assert.ok(bytesToString(decoded.payload).startsWith("payload-data"));
  const corrupt = new Uint8Array(frame);
  corrupt[20] ^= 0xff;
  assert.equal(decodeEthernetFrame(corrupt).fcsValid, false);
});

test("switch learns MACs and forwards unicast, floods broadcast", () => {
  const { network, sw, alice, bob } = makeLan();
  const carol = network.createHost({ name: "carol", ip: "10.0.0.3" });
  network.connectHostToSwitch(carol, sw);
  const session = alice.ping("10.0.0.2", { count: 2 });
  network.clock.advance(100);
  assert.equal(session.summary().received, 2);
  const table = sw.macTableSnapshot();
  assert.ok(table.some((row) => row.mac === alice.mac));
  assert.ok(table.some((row) => row.mac === bob.mac));
  assert.ok(sw.stats.floodedBroadcast >= 1);
  assert.ok(sw.stats.forwardedUnicast >= 1);
});

test("ARP encode/decode and cache learning via ping", () => {
  const packet = encodeArpPacket({
    operation: 1,
    senderMac: "02:00:00:00:00:01",
    senderIp: "10.0.0.1",
    targetMac: "00:00:00:00:00:00",
    targetIp: "10.0.0.2",
  });
  const decoded = decodeArpPacket(packet);
  assert.equal(decoded.operationName, "request");
  assert.equal(decoded.senderIp, "10.0.0.1");
  const { network, alice, bob } = makeLan();
  alice.ping("10.0.0.2");
  network.clock.advance(50);
  assert.equal(alice.arpCache.lookup("10.0.0.2"), bob.mac);
  assert.equal(bob.arpCache.lookup("10.0.0.1"), alice.mac);
});

test("IPv4 header, checksum, TTL and fragmentation/reassembly", () => {
  const payload = new Uint8Array(3000);
  for (let i = 0; i < payload.length; i += 1) payload[i] = i % 251;
  const packet = encodeIpv4Packet({
    srcIp: "192.168.1.10",
    dstIp: "192.168.1.20",
    protocol: 17,
    ttl: 37,
    identification: 4242,
    payload,
  });
  const decoded = decodeIpv4Packet(packet);
  assert.equal(decoded.ttl, 37);
  assert.equal(decoded.checksumValid, true);
  assert.equal(decoded.identification, 4242);
  const fragments = fragmentIpv4Packet(packet, 576);
  assert.ok(fragments.length > 3);
  const clock = new VirtualClock();
  const reassembler = new FragmentReassembler(clock);
  let result = null;
  const shuffled = [...fragments].reverse();
  for (const fragment of shuffled) {
    result = reassembler.add(fragment) ?? result;
  }
  assert.ok(result);
  assert.deepEqual(result.payload, payload);
  assert.equal(reassembler.stats.completed, 1);
});

test("routing table longest-prefix match", () => {
  const table = new RoutingTable();
  table.addDefaultRoute("10.0.0.254");
  table.addCidrRoute("10.0.0.0/24", { nextHop: null });
  table.addCidrRoute("10.0.0.128/25", { nextHop: "10.0.0.253" });
  table.addCidrRoute("192.168.0.0/16", { nextHop: "10.0.0.252" });
  assert.equal(table.nextHopFor("10.0.0.200"), "10.0.0.253");
  assert.equal(table.nextHopFor("10.0.0.10"), "10.0.0.10");
  assert.equal(table.nextHopFor("192.168.5.5"), "10.0.0.252");
  assert.equal(table.nextHopFor("8.8.8.8"), "10.0.0.254");
});

test("ICMP ping measures RTT over virtual clock", () => {
  const { network, alice } = makeLan({ latencyMs: 5 });
  const session = alice.ping("10.0.0.2", { count: 3, intervalMs: 10 });
  network.clock.advance(200);
  const summary = session.summary();
  assert.equal(summary.sent, 3);
  assert.equal(summary.received, 3);
  assert.ok(summary.avgRttMs >= 15);
  assert.ok(summary.minRttMs >= 15);
});

test("UDP datagram codec and host-to-host delivery", () => {
  const datagram = encodeUdpDatagram({
    srcPort: 12345,
    dstPort: 53,
    payload: toBytes("dns-ish"),
    srcIp: "10.0.0.1",
    dstIp: "10.0.0.2",
  });
  const decoded = decodeUdpDatagram(datagram, { srcIp: "10.0.0.1", dstIp: "10.0.0.2" });
  assert.equal(decoded.checksumValid, true);
  assert.equal(bytesToString(decoded.payload), "dns-ish");

  const { network, alice, bob } = makeLan();
  const server = bob.bindUdp(9999);
  const received = [];
  server.onMessage = (msg) => {
    received.push(msg);
    server.send(msg.srcIp, msg.srcPort, `echo:${msg.text}`);
  };
  const client = alice.bindUdp();
  const replies = [];
  client.onMessage = (msg) => replies.push(msg.text);
  client.send("10.0.0.2", 9999, "hello udp");
  network.clock.advance(100);
  assert.equal(received.length, 1);
  assert.deepEqual(replies, ["echo:hello udp"]);
});

test("TCP segment codec", () => {
  const segment = encodeTcpSegment({
    srcPort: 40000,
    dstPort: 80,
    seq: 1000,
    ack: 2000,
    flags: TCP_FLAG_SYN | TCP_FLAG_ACK,
    window: 4096,
    payload: toBytes("abc"),
    srcIp: "10.0.0.1",
    dstIp: "10.0.0.2",
  });
  const decoded = decodeTcpSegment(segment, { srcIp: "10.0.0.1", dstIp: "10.0.0.2" });
  assert.equal(decoded.syn, true);
  assert.equal(decoded.ackFlag, true);
  assert.equal(decoded.checksumValid, true);
  assert.equal(bytesToString(decoded.payload), "abc");
});

test("TCP handshake, data transfer and graceful close", () => {
  const { network, alice, bob } = makeLan();
  let serverConn = null;
  bob.listenTcp(8080, (conn) => {
    serverConn = conn;
    conn.onData = (data) => conn.write(`got:${bytesToString(data)}`);
  });
  const client = alice.connectTcp("10.0.0.2", 8080);
  const received = [];
  client.onData = (data) => received.push(bytesToString(data));
  network.clock.advance(50);
  assert.equal(client.state, "ESTABLISHED");
  assert.equal(serverConn.state, "ESTABLISHED");
  client.write("hello tcp");
  network.clock.advance(100);
  assert.equal(received.join(""), "got:hello tcp");
  client.close();
  network.clock.advance(100);
  assert.equal(serverConn.state, "CLOSE_WAIT");
  serverConn.close();
  network.clock.advance(500);
  assert.equal(client.state, "CLOSED");
  assert.equal(serverConn.state, "CLOSED");
  const states = client.stateHistory.map((entry) => entry.state);
  assert.ok(states.includes("SYN_SENT"));
  assert.ok(states.includes("ESTABLISHED"));
  assert.ok(states.includes("FIN_WAIT_1"));
});

test("TCP transfers large data over lossy, reordering link", () => {
  const network = new VirtualNetwork({ seed: 777 });
  const alice = network.createHost({ name: "alice", ip: "10.0.0.1" });
  const bob = network.createHost({ name: "bob", ip: "10.0.0.2" });
  network.connectHosts(alice, bob, {
    latencyMs: 2,
    lossRate: 0.08,
    reorderRate: 0.1,
    reorderDelayMs: 15,
    duplicateRate: 0.02,
    seed: 31337,
  });
  let serverConn = null;
  bob.listenTcp(9000, (conn) => {
    serverConn = conn;
  }, { mss: 256 });
  const client = alice.connectTcp("10.0.0.2", 9000, { mss: 256 });
  network.clock.advance(100);
  assert.equal(client.state, "ESTABLISHED");
  const data = new Uint8Array(20000);
  const rng = new SeededRng(5);
  for (let i = 0; i < data.length; i += 1) data[i] = rng.nextInt(0, 255);
  client.write(data);
  network.clock.advance(30000);
  assert.equal(serverConn.receivedLength, data.length);
  assert.deepEqual(serverConn.receivedData(), data);
  assert.ok(client.stats.retransmissions > 0, "expected retransmissions on lossy link");
  assert.ok(client.stats.maxCwnd > 256, "congestion window should grow");
});

test("TCP RST aborts connection", () => {
  const { network, alice, bob } = makeLan();
  bob.listenTcp(8081, () => {});
  const client = alice.connectTcp("10.0.0.2", 8081);
  network.clock.advance(50);
  assert.equal(client.state, "ESTABLISHED");
  client.abort();
  network.clock.advance(50);
  assert.equal(client.state, "CLOSED");
  assert.ok(client.stats.resetsSent >= 1);
});

test("DNS wire format, server answers A/AAAA/CNAME/TXT, NXDOMAIN", () => {
  const server = new DnsServer();
  const zone = server.createZone("example.test");
  zone.addA("www", "10.0.0.2", 120);
  zone.addAAAA("www", "2001:db8::2", 120);
  zone.addCname("alias", "www.example.test", 60);
  zone.addTxt("www", "sata andagi", 60);

  const query = buildDnsQuery({ id: 0x1234, name: "www.example.test", type: "A" });
  const response = decodeDnsMessage(server.handleQuery(query));
  assert.equal(response.id, 0x1234);
  assert.equal(response.isResponse, true);
  assert.equal(response.answers[0].value, "10.0.0.2");
  assert.equal(response.answers[0].ttl, 120);

  const aaaa = decodeDnsMessage(
    server.handleQuery(buildDnsQuery({ id: 2, name: "www.example.test", type: "AAAA" })),
  );
  assert.equal(aaaa.answers[0].value, "2001:db8::2");

  const cname = decodeDnsMessage(
    server.handleQuery(buildDnsQuery({ id: 3, name: "alias.example.test", type: "A" })),
  );
  assert.equal(cname.answers[0].type, "CNAME");
  assert.equal(cname.answers[1].value, "10.0.0.2");

  const txt = decodeDnsMessage(
    server.handleQuery(buildDnsQuery({ id: 4, name: "www.example.test", type: "TXT" })),
  );
  assert.deepEqual(txt.answers[0].value, ["sata andagi"]);

  const nx = decodeDnsMessage(
    server.handleQuery(buildDnsQuery({ id: 5, name: "nope.example.test", type: "A" })),
  );
  assert.equal(nx.rcode, 3);
});

test("DNS resolver over UDP with cache TTL", () => {
  const { network, alice, bob } = makeLan();
  const server = new DnsServer();
  const zone = server.createZone("paw.test");
  zone.addA("snack", "10.0.0.2", 30);
  bob.serveDns(server);
  const resolver = alice.createDnsResolver("10.0.0.2");
  let first = null;
  let second = null;
  resolver.resolveA("snack.paw.test", (error, addresses) => {
    assert.equal(error, null);
    first = addresses;
  });
  network.clock.advance(100);
  assert.deepEqual(first, ["10.0.0.2"]);
  const queriesAfterFirst = server.stats.queries;
  resolver.resolveA("snack.paw.test", (error, addresses, meta) => {
    assert.equal(error, null);
    second = { addresses, fromCache: meta.fromCache };
  });
  network.clock.advance(10);
  assert.deepEqual(second.addresses, ["10.0.0.2"]);
  assert.equal(second.fromCache, true);
  assert.equal(server.stats.queries, queriesAfterFirst);
  network.clock.advance(31000);
  let third = null;
  resolver.resolveA("snack.paw.test", (error, addresses, meta) => {
    third = { addresses, fromCache: meta.fromCache };
  });
  network.clock.advance(100);
  assert.equal(third.fromCache, false);
  assert.ok(server.stats.queries > queriesAfterFirst);
});

test("HTTP parser: request, response, chunked, incremental feed", () => {
  const rawRequest = serializeHttpRequest({
    method: "POST",
    path: "/submit?x=1&y=two",
    headers: new HttpHeaders([["host", "example.test"], ["content-type", "text/plain"]]),
    body: toBytes("hello body"),
  });
  const request = parseHttpRequest(rawRequest);
  assert.equal(request.method, "POST");
  assert.equal(request.url.pathname, "/submit");
  assert.equal(request.url.query.get("y"), "two");
  assert.equal(request.bodyText, "hello body");
  assert.equal(request.keepAlive, true);

  const chunkedResponse = serializeHttpResponse({
    status: 200,
    headers: new HttpHeaders([["content-type", "text/plain"]]),
    body: toBytes("chunked-data-here"),
    chunked: true,
  });
  const parser = new HttpParser("response");
  let messages = [];
  for (let i = 0; i < chunkedResponse.length; i += 3) {
    messages = messages.concat(parser.feed(chunkedResponse.subarray(i, i + 3)));
  }
  assert.equal(messages.length, 1);
  assert.equal(messages[0].bodyText, "chunked-data-here");
  assert.equal(parseHttpResponse(chunkedResponse).status, 200);
});

test("HTTP server+client over simulated TCP with routing and keep-alive", () => {
  const { network, alice, bob } = makeLan();
  const router = new HttpRouter();
  router.get("/hello/:name", (req, res) => {
    res.json({ hello: req.params.name, query: req.query.get("punct") ?? "!" });
  });
  router.post("/echo", (req, res) => {
    res.status(201).type("text/plain").send(`echo:${req.bodyText}`);
  });
  router.get("/teapot", (req, res) => res.status(418).send("sata andagi"));
  bob.serveHttp(80, router);

  const results = [];
  const { tcp, client } = alice.httpRequest(
    "10.0.0.2",
    80,
    { method: "GET", path: "/hello/osaka?punct=~", host: "bob" },
    (error, response) => {
      assert.equal(error, null);
      results.push(response);
      client.post("/echo", "paw paw", (error2, response2) => {
        assert.equal(error2, null);
        results.push(response2);
        client.get("/missing", (error3, response3) => {
          assert.equal(error3, null);
          results.push(response3);
        });
      });
    },
  );
  network.clock.advance(500);
  assert.equal(results.length, 3);
  assert.equal(results[0].status, 200);
  assert.deepEqual(JSON.parse(results[0].bodyText), { hello: "osaka", query: "~" });
  assert.equal(results[1].status, 201);
  assert.equal(results[1].bodyText, "echo:paw paw");
  assert.equal(results[2].status, 404);
  assert.equal(tcp.state, "ESTABLISHED");
});

test("WebSocket accept key RFC vector and frame masking/fragmentation", () => {
  assert.equal(
    computeAcceptKey("dGhlIHNhbXBsZSBub25jZQ=="),
    "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=",
  );
  const frame = encodeWsFrame({
    opcode: 1,
    payload: toBytes("Hello"),
    mask: true,
    maskingKey: new Uint8Array([0x37, 0xfa, 0x21, 0x3d]),
  });
  assert.equal(bytesToHex(frame), "818537fa213d7f9f4d5158");
  const decoded = decodeWsFrame(frame);
  assert.equal(decoded.frame.payloadText, "Hello");
  assert.equal(decoded.frame.masked, true);

  const sent = [];
  const ws = new WebSocketConnection({ isClient: true, rng: new SeededRng(1), sendRaw: (f) => sent.push(f) });
  ws.sendText("fragmented message here", { fragmentSize: 5 });
  assert.ok(sent.length > 1);
  const received = [];
  const peer = new WebSocketConnection({ isClient: false, sendRaw: () => {} });
  peer.onMessage = (msg) => received.push(msg.text);
  for (const chunk of sent) peer.handleData(chunk);
  assert.deepEqual(received, ["fragmented message here"]);
});

test("WebSocket handshake + echo over simulated TCP/HTTP upgrade", () => {
  const { network, alice, bob } = makeLan();
  const router = new HttpRouter();
  router.get("/", (req, res) => res.send("root"));
  bob.serveHttp(8080, router, {
    onUpgrade: webSocketUpgradeHandler((ws) => {
      ws.onMessage = (msg) => {
        if (msg.isText) ws.sendText(`echo:${msg.text}`);
      };
    }),
  });
  let clientWs = null;
  let handshakeError = null;
  const messages = [];
  alice.connectWebSocket("10.0.0.2", 8080, { path: "/chat" }, (error, ws) => {
    handshakeError = error;
    clientWs = ws;
    if (ws) {
      ws.onMessage = (msg) => messages.push(msg.text);
      ws.sendText("moshi moshi");
      ws.ping(toBytes("pingdata"));
    }
  });
  network.clock.advance(500);
  assert.equal(handshakeError, null);
  assert.ok(clientWs);
  assert.deepEqual(messages, ["echo:moshi moshi"]);
  assert.equal(clientWs.stats.pingsSent, 1);
  let closeInfo = null;
  clientWs.onClose = (info) => {
    closeInfo = info;
  };
  clientWs.close(1000, "bye");
  network.clock.advance(200);
  assert.equal(closeInfo.code, 1000);
  assert.equal(closeInfo.reason, "bye");
});

test("determinism: same seed produces same loss pattern and outcome", () => {
  const run = () => {
    const network = new VirtualNetwork({ seed: 2024 });
    const a = network.createHost({ name: "a", ip: "10.0.0.1" });
    const b = network.createHost({ name: "b", ip: "10.0.0.2" });
    const cable = network.connectHosts(a, b, { latencyMs: 1, lossRate: 0.3, seed: 555 });
    const session = a.ping("10.0.0.2", { count: 20, intervalMs: 5, timeoutMs: 100 });
    network.clock.advance(2000);
    return { received: session.summary().received, dropped: cable.stats.droppedLoss };
  };
  assert.deepEqual(run(), run());
});

test("broadcast MAC constant and large IP payload fragmented over small MTU hosts", () => {
  assert.equal(BROADCAST_MAC, "ff:ff:ff:ff:ff:ff");
  const network = new VirtualNetwork({ seed: 8 });
  const sw = network.createSwitch();
  const alice = network.createHost({ name: "alice", ip: "10.0.0.1", mtu: 300 });
  const bob = network.createHost({ name: "bob", ip: "10.0.0.2", mtu: 300 });
  network.connectHostToSwitch(alice, sw);
  network.connectHostToSwitch(bob, sw);
  const server = bob.bindUdp(7777);
  const received = [];
  server.onMessage = (msg) => received.push(msg.data);
  const client = alice.bindUdp();
  const payload = new Uint8Array(2000);
  for (let i = 0; i < payload.length; i += 1) payload[i] = (i * 7) % 256;
  client.send("10.0.0.2", 7777, payload);
  network.clock.advance(500);
  assert.equal(received.length, 1);
  assert.deepEqual(received[0], payload);
});
