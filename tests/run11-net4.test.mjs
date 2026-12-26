import test from "node:test";
import assert from "node:assert/strict";
import {
  DeterministicRandom, sha256, sha1, md5, hmacSha256, chacha20, hexEncode, base64Encode, base64Decode,
  parseIpv6, formatIpv6, crc32, createOffer, createAnswer, parseSdp, validateSdpForWebRtc,
  parseCandidateAttribute, formatCandidateAttribute, stripCandidates, addCandidateToSdp,
  candidatePriority, pairPriority, makeCandidate, formPairs, TrickleQueue, gatherCandidates,
  IceAgent, simulateIcePair, StunMessage, StunAttr, bindingRequest, parseBindingResponse,
  StunClientSim, classifyNat, encodeChannelData, decodeChannelData, isChannelData,
  TurnServerSim, TurnClientSim, parseTurnUrl, runDtlsHandshake, encodeRecord, decodeRecord,
  makeCertificateIdentity, DtlsEndpoint, RtpPacket, RtpSender, ReceptionStats, demuxPacket,
  encodeSenderReport, encodeReceiverReport, encodeSdes, encodeBye, encodeNack, encodePli,
  encodeFir, encodeRemb, decodeRtcpCompound, encodeTransportCc, SrtpContext, JitterBuffer,
  GccController, Pacer, NackGenerator, runSctpHandshake, deliverPackets, encodeDcepOpen,
  decodeDcepOpen, simulateTwoPeers, SignalingChannel, PeerConnectionSim, utf8, fromUtf8,
} from "../src/net4/index.mjs";
const FP = "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99";
function offerSdp() {
  return createOffer({
    sessionId: "123", iceUfrag: "abcd1234", icePwd: "password-password-123456",
    fingerprint: FP,
    media: [
      { kind: "audio", mid: "0", ssrcs: [{ ssrc: 111, cname: "c1" }] },
      { kind: "video", mid: "1", ssrcs: [{ ssrc: 222, cname: "c1" }] },
      { kind: "application", mid: "2" },
    ],
    candidates: [makeCandidate({ address: "192.168.1.10", port: 5000 })],
  });
}
test("crypto vectors sha256 sha1 md5", () => {
  assert.equal(hexEncode(sha256("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(hexEncode(sha1("abc")), "a9993e364706816aba3e25717850c26c9cd0d89d");
  assert.equal(hexEncode(md5("abc")), "900150983cd24fb0d6963f7d28e17f72");
  assert.equal(hexEncode(crc32("123456789").toString(16).padStart(8, "0").split("").map((c) => c.charCodeAt(0))), hexEncode(utf8("cbf43926")));
});
test("chacha20 zero vector and roundtrip", () => {
  const stream = chacha20(new Uint8Array(32), new Uint8Array(12), new Uint8Array(64));
  assert.equal(hexEncode(stream.slice(0, 16)), "76b8e0ada0f13d90405d6ae55386bd28");
  const key = new DeterministicRandom(1).bytes(32);
  const nonce = new DeterministicRandom(2).bytes(12);
  const cipher = chacha20(key, nonce, utf8("sata andagi"));
  assert.equal(fromUtf8(chacha20(key, nonce, cipher)), "sata andagi");
});
test("hmac and base64 and ipv6", () => {
  assert.equal(hmacSha256(utf8("key"), utf8("data")).length, 32);
  assert.equal(fromUtf8(base64Decode(base64Encode(utf8("hello net4")))), "hello net4");
  assert.equal(formatIpv6(parseIpv6("2001:db8::1")), "2001:db8::1");
  assert.equal(formatIpv6(parseIpv6("::1")), "::1");
});
test("sdp offer parse and validate", () => {
  const sdp = offerSdp();
  const parsed = parseSdp(sdp);
  assert.equal(parsed.media.length, 3);
  assert.equal(parsed.media[0].codecs[0].codec, "opus");
  assert.equal(parsed.media[1].codecs[0].codec, "VP8");
  assert.equal(parsed.media[0].candidates.length, 1);
  assert.equal(validateSdpForWebRtc(parsed).ok, true);
  assert.match(sdp, /a=group:BUNDLE 0 1 2/);
  assert.match(sdp, /a=setup:actpass/);
});
test("sdp answer negotiates codecs direction setup", () => {
  const answer = createAnswer(offerSdp(), {
    iceUfrag: "wxyz9876", icePwd: "other-password-123456789", fingerprint: FP,
    media: [{ kind: "audio", mid: "0" }, { kind: "video", mid: "1" }, { kind: "application", mid: "2" }],
  });
  const parsed = parseSdp(answer);
  assert.equal(parsed.media[0].setup, "active");
  assert.equal(parsed.media[0].direction, "sendrecv");
  assert.ok(parsed.media[1].formats.includes("96"));
  assert.equal(validateSdpForWebRtc(parsed).ok, true);
});
test("sdp candidate parse format strip add", () => {
  const text = "candidate:1 1 udp 2130706431 192.168.1.10 5000 typ host generation 0";
  const candidate = parseCandidateAttribute(text);
  assert.equal(candidate.type, "host");
  assert.equal(formatCandidateAttribute(candidate), text);
  const stripped = stripCandidates(offerSdp());
  assert.ok(!stripped.includes("a=candidate:"));
  const added = addCandidateToSdp(stripped, candidate, "0");
  assert.ok(added.includes("a=candidate:1"));
});
test("ice candidate priority ordering by type", () => {
  const host = candidatePriority({ type: "host" });
  const srflx = candidatePriority({ type: "srflx" });
  const relay = candidatePriority({ type: "relay" });
  assert.ok(host > srflx && srflx > relay);
  assert.ok(pairPriority(host, srflx, true) > pairPriority(relay, srflx, true));
});
test("ice pair formation prunes protocol and family mismatch", () => {
  const local = [makeCandidate({ address: "192.168.1.10", port: 5000 }), makeCandidate({ address: "2001:db8::1", port: 5001 })];
  const remote = [makeCandidate({ address: "192.168.1.11", port: 6000 }), makeCandidate({ address: "192.168.1.11", port: 6001, protocol: "tcp" })];
  const pairs = formPairs(local, remote, true);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].local.address, "192.168.1.10");
});
test("trickle queue dedup and end of candidates", () => {
  const queue = new TrickleQueue();
  const candidate = makeCandidate({ address: "10.0.0.1", port: 5000 });
  assert.equal(queue.add(candidate), true);
  assert.equal(queue.add(candidate), false);
  assert.equal(queue.flush().length, 1);
  queue.finish();
  assert.equal(queue.gatheringComplete, true);
  assert.throws(() => queue.add(makeCandidate({ address: "10.0.0.2", port: 5000 })));
});
test("gather candidates host srflx relay sorted", () => {
  const candidates = gatherCandidates({
    interfaces: [{ address: "192.168.1.10", port: 5000 }],
    srflx: { address: "198.51.100.1", port: 6000 },
    relay: { address: "203.0.113.1", port: 7000 },
  });
  assert.deepEqual(candidates.map((c) => c.type), ["host", "srflx", "relay"]);
});
test("ice connectivity checks nomination consent", () => {
  const local = [makeCandidate({ address: "192.168.1.10", port: 5000 })];
  const remote = [makeCandidate({ address: "192.168.1.11", port: 6000 })];
  const { controlling, controlled, selectedPair } = simulateIcePair({ controllingCandidates: local, controlledCandidates: remote });
  assert.equal(controlling.state, "connected");
  assert.equal(controlled.state, "connected");
  assert.ok(selectedPair.nominated);
  assert.equal(controlling.consentCheck(1000).ok, true);
  assert.equal(controlling.consentCheck(100000).ok, false);
  assert.equal(controlling.state, "disconnected");
});
test("ice role conflict detection", () => {
  const a = new IceAgent({ role: "controlling", ufrag: "aaaa1111", pwd: "password-a-123456789012", tieBreaker: 100n, rng: new DeterministicRandom(1) });
  const b = new IceAgent({ role: "controlling", ufrag: "bbbb2222", pwd: "password-b-123456789012", tieBreaker: 1n, rng: new DeterministicRandom(2) });
  a.setRemoteCredentials(b.ufrag, b.pwd);
  b.setRemoteCredentials(a.ufrag, a.pwd);
  const candidateA = makeCandidate({ address: "10.0.0.1", port: 5000 });
  const candidateB = makeCandidate({ address: "10.0.0.2", port: 5000 });
  a.addLocalCandidate(candidateA); a.addRemoteCandidate(candidateB);
  b.addLocalCandidate(candidateB); b.addRemoteCandidate(candidateA);
  const check = a.makeCheck(a.pairs[0], { now: 0 });
  const handled = b.handleCheck(check.bytes, candidateA.address, candidateA.port, 5);
  assert.equal(handled.roleConflict, true);
  assert.equal(handled.switchRole, true);
  assert.equal(b.role, "controlled");
});
test("stun binding xor mapped and integrity fingerprint", () => {
  const client = new StunClientSim({ localAddress: "192.168.1.20", localPort: 54321, nat: () => ({ address: "198.51.100.7", port: 62000 }) });
  const result = client.discover({});
  assert.equal(result.reflexive.address, "198.51.100.7");
  assert.equal(result.reflexive.port, 62000);
  const { bytes } = bindingRequest({ username: "u:v", password: "secret-password-1234", priority: 123 });
  const decoded = StunMessage.decode(bytes);
  assert.equal(decoded.verifyIntegrity("secret-password-1234"), true);
  assert.equal(decoded.verifyIntegrity("wrong-password-12345"), false);
  const tampered = new Uint8Array(bytes);
  tampered[25] ^= 1;
  assert.throws(() => StunMessage.decode(tampered));
});
test("stun ipv6 xor mapped roundtrip", () => {
  const request = new StunMessage({});
  const response = request.successResponse();
  response.addAddress(StunAttr.XOR_MAPPED_ADDRESS, "2001:db8::42", 3478, true);
  const decoded = StunMessage.decode(response.encode({}));
  const mapped = decoded.getAddress(StunAttr.XOR_MAPPED_ADDRESS, true);
  assert.equal(mapped.address, "2001:db8::42");
  assert.equal(mapped.port, 3478);
  assert.equal(classifyNat([{ address: "1.2.3.4", port: 1 }, { address: "1.2.3.4", port: 1 }]), "endpoint-independent");
  assert.equal(classifyNat([{ address: "1.2.3.4", port: 1 }, { address: "1.2.3.4", port: 2 }]), "address-dependent");
});
test("turn allocate refresh permission channel data", () => {
  const server = new TurnServerSim({ users: { alice: "secret" }, rng: new DeterministicRandom(5) });
  const client = new TurnClientSim({ server, username: "alice", password: "secret", rng: new DeterministicRandom(6) });
  const allocation = client.allocate({ lifetime: 600, now: 0 });
  assert.equal(allocation.relayed.address, "203.0.113.50");
  assert.equal(client.refresh({ lifetime: 300, now: 1000 }), 300);
  client.createPermission("198.51.100.9", 9000, 1000);
  client.sendViaIndication("198.51.100.9", 9000, utf8("via indication"), 1000);
  assert.equal(fromUtf8(server.peerInbox.at(-1).data), "via indication");
  const channel = client.bindChannel("198.51.100.9", 9000, 1000);
  assert.ok(channel >= 0x4000);
  client.sendViaChannel("198.51.100.9", 9000, utf8("via channel"), 1000);
  assert.equal(fromUtf8(server.peerInbox.at(-1).data), "via channel");
  assert.equal(client.refresh({ lifetime: 0, now: 2000 }), 0);
  assert.equal(server.allocations.size, 0);
});
test("turn auth failure and channel data codec and url", () => {
  const server = new TurnServerSim({ users: { alice: "secret" } });
  const bad = new TurnClientSim({ server, username: "alice", password: "wrong" });
  assert.throws(() => bad.allocate({}), /401/);
  const encoded = encodeChannelData(0x4001, utf8("abc"));
  assert.equal(isChannelData(encoded), true);
  assert.equal(fromUtf8(decodeChannelData(encoded).data), "abc");
  assert.deepEqual(parseTurnUrl("turn:turn.example.com:3478?transport=tcp"), { scheme: "turn", host: "turn.example.com", port: 3478, transport: "tcp", secure: false });
  assert.equal(parseTurnUrl("turns:turn.example.com").port, 5349);
});
test("dtls handshake cookie fingerprint srtp keys app data", () => {
  const { client, server, srtpKeys } = runDtlsHandshake({ seed: 777 });
  assert.equal(client.state, "connected");
  assert.equal(server.state, "connected");
  assert.equal(srtpKeys.clientWriteKey.length, 32);
  assert.notDeepEqual([...srtpKeys.clientWriteKey], [...srtpKeys.serverWriteKey]);
  const encrypted = client.protectApplicationData(utf8("dtls app data"));
  assert.equal(fromUtf8(server.unprotectApplicationData(encrypted)), "dtls app data");
  const reply = server.protectApplicationData(utf8("reply"));
  assert.equal(fromUtf8(client.unprotectApplicationData(reply)), "reply");
});
test("dtls fingerprint mismatch rejected", () => {
  const serverIdentity = makeCertificateIdentity(new DeterministicRandom(10), "server");
  const otherIdentity = makeCertificateIdentity(new DeterministicRandom(11), "other");
  const client = new DtlsEndpoint({ role: "client", expectedFingerprint: otherIdentity.fingerprint, rng: new DeterministicRandom(12) });
  const server = new DtlsEndpoint({ role: "server", identity: serverIdentity, rng: new DeterministicRandom(13) });
  const hello1 = client.startClientHello();
  const verify = server.handleClientHello(hello1, "peer:1");
  const hello2 = client.handleHelloVerify(verify.flight);
  const flight = server.handleClientHello(hello2, "peer:1");
  assert.throws(() => client.handleServerFlight(flight.flight), /fingerprint/i);
});
test("dtls record codec", () => {
  const record = encodeRecord({ type: 22, epoch: 0, sequence: 42, fragment: utf8("hello") });
  const decoded = decodeRecord(record);
  assert.equal(decoded.sequence, 42);
  assert.equal(fromUtf8(decoded.fragment), "hello");
});
test("rtp packet extensions csrc padding roundtrip", () => {
  const packet = new RtpPacket({
    payloadType: 96, sequenceNumber: 65535, timestamp: 123456, ssrc: 999,
    csrcs: [111, 222], marker: true, payload: utf8("frame"),
    extensions: [{ id: 3, value: Uint8Array.from([0, 7]) }, { id: 4, value: utf8("1") }],
    padding: 4,
  });
  const decoded = RtpPacket.decode(packet.encode());
  assert.equal(decoded.sequenceNumber, 65535);
  assert.deepEqual(decoded.csrcs, [111, 222]);
  assert.equal(fromUtf8(decoded.payload), "frame");
  assert.equal(decoded.getExtension(3)[1], 7);
  assert.equal(demuxPacket(packet.encode()), "rtp");
});
test("rtp sender fragmentation and retransmit history", () => {
  const sender = new RtpSender({ ssrc: 42, rng: new DeterministicRandom(3) });
  const packets = sender.fragment(new Uint8Array(3000).fill(7), { mtu: 1200 });
  assert.ok(packets.length >= 3);
  assert.equal(packets.at(-1).marker, true);
  assert.ok(sender.retransmit(packets[0].sequenceNumber));
  assert.equal(sender.packetsSent, packets.length);
});
test("reception stats loss jitter missing wrap", () => {
  const stats = new ReceptionStats(42, 90000);
  const sender = new RtpSender({ ssrc: 42, initialSequence: 65534, initialTimestamp: 0 });
  for (let i = 0; i < 5; i++) {
    const packet = sender.packetize(utf8(`p${i}`), {});
    if (i === 2) continue;
    stats.update(packet, i * 33);
  }
  assert.equal(stats.received, 4);
  assert.equal(stats.cumulativeLost(), 1);
  assert.equal(stats.missingSequences().length, 1);
  const block = stats.reportBlock(1000);
  assert.equal(block.cumulativeLost, 1);
});
test("rtcp sr rr sdes bye compound", () => {
  const compound = Buffer.concat([
    encodeSenderReport({ ssrc: 1, ntpTimestamp: 123456789n, rtpTimestamp: 9000, packetCount: 10, octetCount: 1000, reportBlocks: [] }),
    encodeReceiverReport({ ssrc: 2, reportBlocks: [{ ssrc: 1, fractionLost: 10, cumulativeLost: 2, extendedHighestSequence: 99, jitter: 5, lastSr: 0, delaySinceLastSr: 0 }] }),
    encodeSdes([{ ssrc: 1, items: { cname: "alice@example", tool: "net4" } }]),
    encodeBye({ ssrcs: [1], reason: "done" }),
  ]);
  const packets = decodeRtcpCompound(new Uint8Array(compound));
  assert.deepEqual(packets.map((p) => p.type), ["SR", "RR", "SDES", "BYE"]);
  assert.equal(packets[2].chunks[0].items.cname, "alice@example");
  assert.equal(packets[3].reason, "done");
  assert.equal(demuxPacket(new Uint8Array(compound)), "rtcp");
});
test("rtcp nack pli fir remb transport-cc", () => {
  const nack = decodeRtcpCompound(encodeNack({ senderSsrc: 1, mediaSsrc: 2, lostSequences: [10, 11, 13, 30] }))[0];
  assert.deepEqual(nack.lostSequences, [10, 11, 13, 30]);
  assert.equal(decodeRtcpCompound(encodePli({ senderSsrc: 1, mediaSsrc: 2 }))[0].type, "PLI");
  const fir = decodeRtcpCompound(encodeFir({ senderSsrc: 1, mediaSsrc: 2, sequenceNumber: 7 }))[0];
  assert.equal(fir.sequenceNumber, 7);
  const remb = decodeRtcpCompound(encodeRemb({ senderSsrc: 1, mediaSsrcs: [2], bitrateBps: 1500000 }))[0];
  assert.ok(Math.abs(remb.bitrateBps - 1500000) < 10000);
  const twcc = encodeTransportCc({ senderSsrc: 1, mediaSsrc: 2, baseSequence: 100, packets: [{ received: true, deltaUs: 1000 }, { received: false }], referenceTimeMs: 6400 });
  assert.ok(twcc.length >= 20);
});
test("srtp protect unprotect replay auth failure", () => {
  const key = new DeterministicRandom(21).bytes(32);
  const salt = new DeterministicRandom(22).bytes(12);
  const sender = new SrtpContext({ masterKey: key, masterSalt: salt });
  const receiver = new SrtpContext({ masterKey: key, masterSalt: salt });
  const packet = new RtpPacket({ payloadType: 96, sequenceNumber: 10, timestamp: 9000, ssrc: 42, payload: utf8("secret frame") });
  const protectedBytes = sender.protectRtp(packet);
  assert.ok(!fromUtf8(protectedBytes).includes("secret frame"));
  assert.equal(fromUtf8(receiver.unprotectRtp(protectedBytes).payload), "secret frame");
  assert.throws(() => receiver.unprotectRtp(protectedBytes), /replay/i);
  const tampered = new Uint8Array(sender.protectRtp(packet.clone({ sequenceNumber: 11 })));
  tampered[14] ^= 1;
  assert.throws(() => receiver.unprotectRtp(tampered), /authentication/i);
});
test("srtcp protect unprotect", () => {
  const key = new DeterministicRandom(23).bytes(32);
  const salt = new DeterministicRandom(24).bytes(12);
  const sender = new SrtpContext({ masterKey: key, masterSalt: salt });
  const receiver = new SrtpContext({ masterKey: key, masterSalt: salt });
  const rtcp = encodePli({ senderSsrc: 1, mediaSsrc: 2 });
  const protectedBytes = sender.protectRtcp(rtcp);
  const result = receiver.unprotectRtcp(protectedBytes);
  assert.equal(result.packets[0].type, "PLI");
  assert.throws(() => receiver.unprotectRtcp(protectedBytes), /replay/i);
});
test("jitter buffer reorder duplicate late conceal", () => {
  const buffer = new JitterBuffer({ clockRate: 90000, initialDelayMs: 10, minDelayMs: 10 });
  const sender = new RtpSender({ ssrc: 1, initialSequence: 100, initialTimestamp: 0 });
  const p0 = sender.packetize(utf8("a"), {});
  sender.advanceTimestamp(33);
  const p1 = sender.packetize(utf8("b"), {});
  sender.advanceTimestamp(33);
  const p2 = sender.packetize(utf8("c"), {});
  assert.equal(buffer.insert(p1, 33).accepted, true);
  assert.equal(buffer.insert(p0, 34).accepted, true);
  assert.equal(buffer.insert(p0, 35).reason, "duplicate");
  const ready = buffer.popReady(1000);
  assert.deepEqual(ready.map((r) => fromUtf8(r.packet.payload)), ["a", "b"]);
  buffer.insert(p2, 1000);
  assert.equal(buffer.popReady(2000).length, 1);
  assert.equal(buffer.insert(p0, 2001).reason, "late");
});
test("gcc decreases on overuse and loss, remb caps", () => {
  const gcc = new GccController({ initialBitrateBps: 1000000 });
  for (let i = 0; i < 40; i++) {
    gcc.onPacketFeedback({ sendTimeMs: i * 10, arrivalTimeMs: i * 10 + i * 3, sizeBytes: 1200, nowMs: i * 10 });
  }
  assert.ok(gcc.bitrateBps < 1000000 || gcc.delay.state === "overuse");
  const before = gcc.bitrateBps;
  gcc.onRtcpReport({ fractionLost: 128, nowMs: 1000 });
  assert.ok(gcc.bitrateBps < before);
  gcc.onRemb(100000, 1100);
  assert.ok(gcc.bitrateBps <= 100000);
  assert.ok(gcc.pacingRateBps() > gcc.bitrateBps);
});
test("pacer and nack generator", () => {
  const pacer = new Pacer({ rateBps: 800000, burstMs: 10 });
  pacer.enqueue("a", 500);
  pacer.enqueue("b", 500);
  pacer.enqueue("c", 500);
  const first = pacer.drain(0);
  assert.ok(first.length >= 1 && first.length < 3);
  assert.ok(pacer.drain(100).length >= 1);
  const nack = new NackGenerator({ rttMs: 50 });
  assert.deepEqual(nack.dueNacks([10, 11], 0), [10, 11]);
  assert.deepEqual(nack.dueNacks([10, 11], 10), []);
  assert.deepEqual(nack.dueNacks([10], 60), [10]);
});
test("sctp handshake ordered data sack", () => {
  const { client, server } = runSctpHandshake({ seed: 900 });
  const channel = client.createChannel("chat", { ordered: true });
  channel.open();
  const received = [];
  server.on("message", ({ data }) => received.push(data));
  deliverPackets(client, server, client.send(channel, "first", 0), 0);
  deliverPackets(client, server, client.send(channel, "second", 10), 10);
  assert.deepEqual(received, ["first", "second"]);
  assert.equal(client.unacked.size, 0);
});
test("sctp unordered fragmentation reassembly", () => {
  const { client, server } = runSctpHandshake({ seed: 910 });
  const channel = client.createChannel("bulk", { ordered: false });
  channel.open();
  const received = [];
  server.on("message", ({ data }) => received.push(data));
  const big = "x".repeat(5000);
  const packets = client.send(channel, big, 0);
  assert.ok(packets.length > 1);
  const reversed = [...packets].reverse();
  for (const packet of reversed) {
    const responses = server.handlePacket(packet, 10);
    for (const response of responses) client.handlePacket(response, 11);
  }
  assert.deepEqual(received, [big]);
});
test("sctp ordered queue holds out of order stream sequence", () => {
  const { client, server } = runSctpHandshake({ seed: 920 });
  const channel = client.createChannel("ordered", { ordered: true });
  channel.open();
  const received = [];
  server.on("message", ({ data }) => received.push(data));
  const first = client.send(channel, "one", 0);
  const second = client.send(channel, "two", 0);
  for (const packet of second) server.handlePacket(packet, 5);
  assert.deepEqual(received, []);
  for (const packet of first) server.handlePacket(packet, 6);
  assert.deepEqual(received, ["one", "two"]);
});
test("sctp retransmit due and heartbeat dcep", () => {
  const { client, server } = runSctpHandshake({ seed: 930 });
  const channel = client.createChannel("chat", { ordered: true });
  channel.open();
  client.send(channel, "lost", 0);
  assert.equal(client.retransmitDue(10).length, 0);
  const retransmits = client.retransmitDue(5000);
  assert.equal(retransmits.length, 1);
  const heartbeatResponses = server.handlePacket(client.heartbeat(5000), 5001);
  assert.equal(heartbeatResponses.length, 1);
  const open = encodeDcepOpen({ label: "chat", protocol: "json", channelType: 0 });
  assert.deepEqual(decodeDcepOpen(open), { channelType: 0, priority: 256, reliabilityParameter: 0, label: "chat", protocol: "json", ordered: true });
});
test("signaling deterministic transcript", async () => {
  const signaling = new SignalingChannel({ deterministic: true, seed: 1 });
  const alice = new PeerConnectionSim({ id: "alice", signaling, otherId: "bob", seed: 1001 });
  const bob = new PeerConnectionSim({ id: "bob", signaling, otherId: "alice", seed: 1101, polite: true });
  alice.addTrack("audio");
  bob.addTrack("audio");
  await alice.negotiateAsOfferer();
  signaling.deliverAll();
  assert.ok(bob.pendingRemoteOffer);
  await bob.respondToOffer();
  signaling.deliverAll();
  await alice.acceptAnswer();
  assert.equal(alice.signalingState, "stable");
  assert.equal(bob.signalingState, "stable");
  assert.deepEqual(signaling.transcript().map((t) => t.type).slice(0, 1), ["offer"]);
});
test("two peers full simulation data media rtcp", async () => {
  const result = await simulateTwoPeers({ seed: 1200, mediaFrames: 4, dataMessages: ["hello", "world"] });
  assert.equal(result.alice.connectionState, "connected");
  assert.equal(result.bob.connectionState, "connected");
  assert.deepEqual(result.bob.receivedData.map((d) => d.data), ["hello", "world"]);
  assert.deepEqual(result.alice.receivedData.map((d) => d.data), ["reply from bob"]);
  assert.equal(result.bob.receivedMedia.length, 8);
  assert.equal(result.alice.receivedMedia.length, 4);
  assert.ok(result.rtcp.some((p) => p.type === "PLI"));
  assert.ok(result.rtcp.some((p) => p.type === "REMB"));
  assert.ok(result.snapshots.alice.ice.selectedPair);
});
test("two peers with turn relay candidate", async () => {
  const result = await simulateTwoPeers({ seed: 1300, useTurn: true, mediaFrames: 1 });
  assert.ok(result.alice.localCandidates.some((c) => c.type === "relay"));
  assert.equal(result.alice.connectionState, "connected");
});
test("deterministic simulation repeats", async () => {
  const first = await simulateTwoPeers({ seed: 1400, mediaFrames: 2 });
  const second = await simulateTwoPeers({ seed: 1400, mediaFrames: 2 });
  assert.deepEqual(first.transcript, second.transcript);
  assert.deepEqual(first.bob.receivedData, second.bob.receivedData);
  assert.deepEqual(first.bob.receivedMedia, second.bob.receivedMedia);
});
