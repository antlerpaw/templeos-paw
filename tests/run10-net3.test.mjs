import test from "node:test";
import assert from "node:assert/strict";
import {
  encodeVarint, decodeVarint, varintLength, ByteWriter, ByteReader, SeededRandom,
  FrameType, encodeFrame, decodeFrames, encodeFrames, makeStreamFrame, makeAckFrame,
  buildLongHeaderPacket, buildShortHeaderPacket, parsePacket, PacketType,
  ConnectionIdPool, PacketNumberSpaces, decodePacketNumber,
  StreamManager, StreamDirection, ReassemblyBuffer, makeStreamId,
  ConnectionFlowController, FlowWindow,
  AckRanges, RttEstimator, LossDetector,
  NewReno, CubicLite, Pacer,
  HandshakeMachine, encodeTransportParameters, decodeTransportParameters, defaultTransportParameters,
  SessionTicketStore, MigrationManager, PathValidator,
  DeterministicNetwork, LinkProfile, simulateTransfer,
  DatagramQueue, DatagramReceiver, DatagramFragmenter,
  establishConnection, createConnectionPair, pumpPackets, net3SelfCheck,
} from "../src/net3/index.mjs";
const enc = new TextEncoder();
const dec = new TextDecoder();

test("varint roundtrip boundaries", () => {
  for (const value of [0, 1, 63, 64, 16383, 16384, 1073741823, 1073741824, 4611686018427387903n]) {
    const encoded = encodeVarint(value);
    assert.equal(encoded.length, varintLength(value));
    assert.equal(decodeVarint(encoded).bigint, BigInt(value));
  }
  assert.throws(() => encodeVarint(-1));
  assert.throws(() => decodeVarint(new Uint8Array([0x40])));
});

test("byte writer reader roundtrip", () => {
  const bytes = new ByteWriter().u8(7).u16(513).u32(70000).varint(123456).textField("paw").build();
  const reader = new ByteReader(bytes);
  assert.equal(reader.u8(), 7);
  assert.equal(reader.u16(), 513);
  assert.equal(reader.u32(), 70000);
  assert.equal(reader.varint(), 123456);
  assert.equal(reader.textField(), "paw");
  assert.equal(reader.done, true);
});

test("seeded random deterministic", () => {
  const a = new SeededRandom(42);
  const b = new SeededRandom(42);
  assert.deepEqual([...a.nextBytes(16)], [...b.nextBytes(16)]);
  assert.equal(a.nextInt(10), b.nextInt(10));
});

test("frames roundtrip all major kinds", () => {
  const frames = [
    { type: FrameType.PING, kind: "PING" },
    makeStreamFrame(4, 10, enc.encode("hello"), true),
    { type: FrameType.CRYPTO, kind: "CRYPTO", offset: 0, data: enc.encode("hello-crypto") },
    makeAckFrame([{ largest: 10, smallest: 8 }, { largest: 5, smallest: 5 }], 3),
    { type: FrameType.MAX_DATA, kind: "MAX_DATA", maximum: 9999 },
    { type: FrameType.MAX_STREAM_DATA, kind: "MAX_STREAM_DATA", streamId: 4, maximum: 8888 },
    { type: FrameType.RESET_STREAM, kind: "RESET_STREAM", streamId: 4, errorCode: 2, finalSize: 100 },
    { type: FrameType.STOP_SENDING, kind: "STOP_SENDING", streamId: 8, errorCode: 3 },
    { type: FrameType.CONNECTION_CLOSE, kind: "CONNECTION_CLOSE", errorCode: 0, reason: "bye", frameType: 0 },
    { type: FrameType.PATH_CHALLENGE, kind: "PATH_CHALLENGE", data: new Uint8Array(8).fill(9) },
    { type: FrameType.PATH_RESPONSE, kind: "PATH_RESPONSE", data: new Uint8Array(8).fill(9) },
    { type: FrameType.NEW_CONNECTION_ID, kind: "NEW_CONNECTION_ID", sequence: 2, retirePriorTo: 1, connectionId: enc.encode("cidcid12"), statelessResetToken: new Uint8Array(16).fill(1) },
    { type: FrameType.DATAGRAM_LEN, kind: "DATAGRAM", data: enc.encode("dgram") },
  ];
  const decoded = decodeFrames(encodeFrames(frames));
  assert.equal(decoded.length, frames.length);
  assert.equal(decoded[1].streamId, 4);
  assert.equal(dec.decode(decoded[1].data), "hello");
  assert.equal(decoded[1].fin, true);
  assert.deepEqual(decoded[3].ranges, [{ largest: 10, smallest: 8 }, { largest: 5, smallest: 5 }]);
  assert.equal(decoded[8].reason, "bye");
  assert.equal(dec.decode(decoded[12].data), "dgram");
});

test("long and short packet headers", () => {
  const dcid = enc.encode("destcid1");
  const scid = enc.encode("srccid12");
  const long = buildLongHeaderPacket({ type: PacketType.INITIAL, destinationConnectionId: dcid, sourceConnectionId: scid, packetNumber: 7, frames: [{ type: FrameType.PING, kind: "PING" }] });
  const parsedLong = parsePacket(long);
  assert.equal(parsedLong.headerForm, "long");
  assert.equal(parsedLong.packetNumber, 7);
  assert.equal(parsedLong.frames[0].kind, "PING");
  const short = buildShortHeaderPacket({ destinationConnectionId: dcid, packetNumber: 300, frames: [makeStreamFrame(0, 0, enc.encode("x"), false)] });
  const parsedShort = parsePacket(short, { destinationConnectionIdLength: 8, largestReceived: 299 });
  assert.equal(parsedShort.headerForm, "short");
  assert.equal(parsedShort.packetNumber, 300);
  assert.equal(decodePacketNumber(0, 1, 255), 256);
});

test("connection id pool issue retire rotate", () => {
  const pool = new ConnectionIdPool({ seed: 5 });
  const issued = pool.issue(3);
  assert.equal(issued.length, 3);
  assert.equal(pool.has(issued[0].connectionId), true);
  assert.equal(pool.retire(issued[0].sequence), true);
  assert.equal(pool.has(issued[0].connectionId), false);
  const rotated = pool.rotate();
  assert.ok(rotated);
  assert.ok(pool.list().length >= 2);
});

test("packet number spaces independent", () => {
  const spaces = new PacketNumberSpaces();
  assert.equal(spaces.initial.allocate(), 0);
  assert.equal(spaces.initial.allocate(), 1);
  assert.equal(spaces.handshake.allocate(), 0);
  assert.equal(spaces.application.allocate(), 0);
  spaces.initial.recordReceived(5);
  spaces.initial.recordReceived(3);
  spaces.initial.recordReceived(4);
  assert.deepEqual(spaces.initial.ranges(), [{ largest: 5, smallest: 3 }]);
  spaces.discardInitial();
  assert.throws(() => spaces.initial.allocate());
});

test("stream reassembly out of order", () => {
  const buffer = new ReassemblyBuffer();
  buffer.insert(5, enc.encode("world"), true);
  assert.equal(buffer.contiguousLength(), 0);
  buffer.insert(0, enc.encode("hello"));
  assert.equal(dec.decode(buffer.read()), "helloworld");
  assert.equal(buffer.complete, true);
});

test("stream manager multiplexing and limits", () => {
  const manager = new StreamManager({ role: "client", peerMaxBidi: 2 });
  const a = manager.openStream(StreamDirection.BIDI);
  const b = manager.openStream(StreamDirection.BIDI);
  assert.equal(a.id, 0);
  assert.equal(b.id, 4);
  assert.throws(() => manager.openStream(StreamDirection.BIDI));
  a.queueData(enc.encode("aaa"), true);
  b.queueData(enc.encode("bbb"), true);
  const chunks = manager.schedule(10, 100);
  assert.equal(chunks.length, 2);
  assert.equal(makeStreamId(2, "server", StreamDirection.UNI), 11);
});

test("flow control windows", () => {
  const window = new FlowWindow(100);
  assert.equal(window.canSend(100), true);
  window.consume(60);
  assert.equal(window.available, 40);
  assert.throws(() => window.consume(41));
  window.extendTo(200);
  assert.equal(window.available, 140);
  const flow = new ConnectionFlowController({ initialMaxData: 1000, initialMaxStreamData: 100 });
  assert.equal(flow.sendAllowance(0), 100);
  flow.consumeSend(0, 100);
  assert.equal(flow.isStreamBlocked(0), true);
  flow.onMaxStreamData(0, 500);
  assert.equal(flow.sendAllowance(0), 400);
});

test("ack ranges merge and missing", () => {
  const ranges = new AckRanges();
  for (const pn of [0, 1, 2, 5, 6, 9]) ranges.add(pn);
  assert.deepEqual(ranges.toArray(), [
    { largest: 9, smallest: 9 },
    { largest: 6, smallest: 5 },
    { largest: 2, smallest: 0 },
  ]);
  assert.deepEqual(ranges.missingBelow(9), [3, 4, 7, 8]);
  assert.equal(ranges.add(5), false);
});

test("rtt estimator and pto", () => {
  const rtt = new RttEstimator();
  rtt.update(100, 0, 0);
  assert.equal(rtt.smoothedRtt, 100);
  rtt.update(120, 10, 100);
  assert.ok(rtt.smoothedRtt > 100 && rtt.smoothedRtt < 120);
  assert.ok(rtt.pto() > rtt.smoothedRtt);
  assert.equal(rtt.minRtt, 100);
});

test("loss detection packet threshold and retransmit frames", () => {
  const loss = new LossDetector();
  for (let pn = 0; pn < 6; pn++) {
    loss.onPacketSent({ packetNumber: pn, space: "application", sentAt: pn * 10, size: 100, frames: [makeStreamFrame(0, pn, enc.encode("x"))] });
  }
  const { acked, lost } = loss.onAckReceived("application", [{ largest: 5, smallest: 5 }], 0, 100);
  assert.equal(acked.length, 1);
  assert.ok(lost.length >= 2);
  assert.ok(loss.framesToRetransmit(lost).length >= 2);
});

test("newreno congestion window reacts to loss", () => {
  const cc = new NewReno();
  const initial = cc.congestionWindow;
  cc.onPacketSent(1200);
  cc.onPacketsAcked([{ size: 1200, sentAt: 0 }], 10);
  assert.ok(cc.congestionWindow > initial);
  const beforeLoss = cc.congestionWindow;
  cc.onPacketSent(1200);
  cc.onPacketsLost([{ size: 1200, sentAt: 20 }], 30);
  assert.ok(cc.congestionWindow < beforeLoss);
  assert.equal(cc.state, "recovery");
});

test("cubic-lite and pacer", () => {
  const cc = new CubicLite();
  cc.onPacketSent(1200);
  cc.onPacketsAcked([{ size: 1200, sentAt: 0 }], 10);
  cc.onPacketsLost([{ size: 1200, sentAt: 20 }], 30);
  assert.ok(cc.ssthresh < Infinity);
  const pacer = new Pacer({ rateBytesPerSec: 10000, burstBytes: 1000, now: 0 });
  assert.equal(pacer.canSend(500, 0), true);
  pacer.consume(1000, 0);
  assert.ok(pacer.delayFor(1000, 0) >= 90);
  assert.equal(pacer.delayFor(10, 1000), 0);
});

test("transport parameters roundtrip", () => {
  const params = defaultTransportParameters({ initialMaxData: 2222, disableActiveMigration: true });
  const decoded = decodeTransportParameters(encodeTransportParameters(params));
  assert.equal(decoded.initialMaxData, 2222);
  assert.equal(decoded.disableActiveMigration, true);
  assert.equal(decoded.maxAckDelay, 25);
});

test("handshake machine direct", () => {
  const store = new SessionTicketStore();
  const client = new HandshakeMachine({ role: "client", ticketStore: store });
  const server = new HandshakeMachine({ role: "server", ticketStore: store });
  const hello = client.startClientHello();
  const serverFlight = server.acceptClientHello(hello.data, 0);
  assert.ok(serverFlight.cryptoFrame.data.length > 10);
  const clientFlight = client.acceptServerHello(serverFlight.cryptoFrame.data);
  assert.equal(client.state, "handshake-keys");
  assert.equal(server.acceptClientFinished(clientFlight.cryptoFrame.data), true);
  assert.equal(server.state, "confirmed");
});

test("session ticket 0-rtt validation and replay", () => {
  const store = new SessionTicketStore();
  const secret = enc.encode("secret-secret-secret-secret-12");
  const issued = store.issue(secret, { alpn: "net3" }, 0, 10000);
  assert.equal(store.validate(issued.encoded, 100).valid, true);
  assert.equal(store.validate(issued.encoded, 100).reason, "replay");
  const second = store.issue(secret, { alpn: "net3" }, 0, 1000);
  assert.equal(store.validate(second.encoded, 5000).reason, "expired");
});

test("migration path validation", () => {
  const migration = new MigrationManager({ initialAddress: "1.2.3.4:1000", seed: 3 });
  migration.getPath("1.2.3.4:1000").state = "validated";
  const started = migration.startMigration("5.6.7.8:2000", 0);
  assert.equal(started.challenge.data.length, 8);
  assert.equal(migration.completeMigration("5.6.7.8:2000", started.challenge.data, 20), true);
  assert.equal(migration.currentAddress, "5.6.7.8:2000");
  assert.equal(migration.migrationCount, 1);
  const validator = new PathValidator({ seed: 1 });
  const response = validator.onChallenge(new Uint8Array(8).fill(4));
  assert.equal(response.kind, "PATH_RESPONSE");
});

test("deterministic network loss reorder delay", () => {
  const lossless = simulateTransfer({ seed: 7, packets: 20, profile: LinkProfile.lossless(5) });
  assert.equal(lossless.received, 20);
  const lossyA = simulateTransfer({ seed: 7, packets: 50, profile: new LinkProfile({ latencyMs: 10, lossRate: 0.5 }) });
  const lossyB = simulateTransfer({ seed: 7, packets: 50, profile: new LinkProfile({ latencyMs: 10, lossRate: 0.5 }) });
  assert.equal(lossyA.received, lossyB.received);
  assert.ok(lossyA.received < 50);
  const network = new DeterministicNetwork({ seed: 2, profile: LinkProfile.reordering() });
  const received = [];
  network.registerEndpoint("b", (packet) => received.push(packet[0]));
  for (let i = 0; i < 10; i++) network.send("a", "b", new Uint8Array([i]));
  network.runUntilIdle();
  assert.equal(received.length, 10);
});

test("datagram queue priority expiry receiver", () => {
  const queue = new DatagramQueue({ maxDatagramSize: 100 });
  queue.enqueue(enc.encode("low"), { priority: 0, now: 0 });
  queue.enqueue(enc.encode("high"), { priority: 3, now: 0 });
  assert.equal(dec.decode(queue.dequeue(100, 0).data), "high");
  assert.throws(() => queue.enqueue(new Uint8Array(101), { now: 0 }));
  queue.enqueue(enc.encode("old"), { now: 0, ttlMs: 10 });
  assert.equal(queue.pruneExpired(100), 1);
  const receiver = new DatagramReceiver();
  receiver.onFrame({ type: FrameType.DATAGRAM_LEN, kind: "DATAGRAM", data: enc.encode("yo") });
  assert.equal(dec.decode(receiver.read()), "yo");
});

test("datagram fragmentation reassembly", () => {
  const fragmenter = new DatagramFragmenter(4);
  const data = enc.encode("sata andagi cloud");
  const fragments = fragmenter.fragment(data);
  assert.ok(fragments.length > 1);
  let result = null;
  for (const fragment of fragments.slice().reverse()) {
    result = fragmenter.accept(fragmenter.encodeFragment(fragment)) || result;
  }
  assert.equal(dec.decode(result), "sata andagi cloud");
});

test("full connection handshake and stream echo", () => {
  const { client, server } = establishConnection({ now: 0 });
  assert.equal(client.isConnected, true);
  assert.equal(server.isConnected, true);
  const stream = client.openStream();
  client.writeStream(stream.id, enc.encode("hello paw"), true);
  pumpPackets(client, server, client.flush(100), { now: 100 });
  assert.equal(dec.decode(server.readStream(stream.id)), "hello paw");
  server.writeStream(stream.id, enc.encode("hello osaka"), true);
  pumpPackets(server, client, server.flush(200), { now: 200 });
  assert.equal(dec.decode(client.readStream(stream.id)), "hello osaka");
});

test("connection multiplexed streams and datagram", () => {
  const { client, server } = establishConnection({ now: 0 });
  const ids = [];
  for (let i = 0; i < 5; i++) {
    const stream = client.openStream();
    ids.push(stream.id);
    client.writeStream(stream.id, enc.encode("stream-" + i), true);
  }
  client.sendDatagram(enc.encode("unreliable!"));
  pumpPackets(client, server, client.flush(100), { now: 100 });
  for (let i = 0; i < 5; i++) assert.equal(dec.decode(server.readStream(ids[i])), "stream-" + i);
  assert.equal(dec.decode(server.receiveDatagram()), "unreliable!");
});

test("connection close and reset", () => {
  const { client, server } = establishConnection({ now: 0 });
  const stream = client.openStream();
  client.writeStream(stream.id, enc.encode("data"), false);
  pumpPackets(client, server, client.flush(100), { now: 100 });
  pumpPackets(client, server, client.resetStream(stream.id, 42, 200), { now: 200 });
  assert.equal(server.streams.get(stream.id).recvState, "reset-recvd");
  pumpPackets(client, server, client.close(0, "done", 300), { now: 300 });
  assert.equal(server.state, "draining");
  assert.equal(server.closeError.reason, "done");
});

test("zero rtt with session ticket", () => {
  const first = establishConnection({ now: 0 });
  assert.ok(first.client.sessionTicketsReceived.length >= 1);
  const ticket = first.client.sessionTicketsReceived[0];
  const pair = createConnectionPair({ ticketStore: first.ticketStore, sessionTicket: ticket, clientSeed: 3333, serverSeed: 4444 });
  const initial = pair.client.connect(0);
  const stream = pair.client.openStream();
  const zeroRtt = pair.client.sendZeroRtt(stream.id, enc.encode("early"), true, 0);
  pumpPackets(pair.client, pair.server, [...initial, zeroRtt], { now: 0 });
  assert.equal(pair.server.handshake.zeroRttAccepted, true);
  assert.equal(dec.decode(pair.server.readStream(stream.id)), "early");
});

test("connection migration challenge response", () => {
  const { client, server } = establishConnection({ now: 0 });
  const migration = client.migrate("9.9.9.9:9999", 100);
  assert.ok(migration.packets.length >= 1);
  const responses = [];
  for (const packet of migration.packets) {
    responses.push(...server.receive(packet, { from: "9.9.9.9:9999", now: 110 }));
  }
  for (const packet of responses) client.receive(packet, { from: server.localAddress, now: 120 });
  assert.equal(client.migration.currentAddress, "9.9.9.9:9999");
});

test("self check", () => {
  const result = net3SelfCheck();
  assert.equal(result.ok, true);
  assert.equal(result.received, "sata andagi");
});
