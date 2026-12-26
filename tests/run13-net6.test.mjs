import { test } from "node:test";
import assert from "node:assert/strict";
import * as sip from "../src/net6/index.mjs";
const {
  md5Hex, Md5, parseSipUri, parseNameAddr, parseVia, parseCSeq,
  parseSipMessage, buildRequest, buildSdpOffer, buildSdpAnswer, parseSdp,
  DigestAuthenticator, answerChallenge, VirtualClock,
  InviteClientTransaction, NonInviteClientTransaction,
  InviteServerTransaction, NonInviteServerTransaction,
  Dialog, Registrar, Proxy, LocationService,
  RtpPacket, RtpSender, JitterBuffer, RtpReceiverStats,
  encodeDtmfPayload, decodeDtmfPayload, DtmfSender, DtmfReceiver,
  simulateCall, simulateCancel, simulateBusy, simulateOptions,
  encodePcmu, decodePcmu, commonCodec, negotiateCodecs,
} = sip;
function sampleInvite() {
  return buildRequest({
    method: "INVITE", uri: "sip:bob@example.com",
    via: "SIP/2.0/UDP 10.0.0.1:5060;branch=z9hG4bKabc123;rport",
    from: '"Alice" <sip:alice@example.com>;tag=alice-tag',
    to: "<sip:bob@example.com>",
    callId: "call-1@10.0.0.1", cseq: 1,
    contact: "<sip:alice@10.0.0.1:5060>",
    body: buildSdpOffer({ address: "10.0.0.1", audioPort: 5004 }).toString(),
  });
}
test("md5 known vectors", () => {
  assert.equal(md5Hex(""), "d41d8cd98f00b204e9800998ecf8427e");
  assert.equal(md5Hex("abc"), "900150983cd24fb0d6963f7d28e17f72");
  assert.equal(md5Hex("The quick brown fox jumps over the lazy dog"),
    "9e107d9d372bb6826bd81d3542a419d6");
  assert.equal(new Md5().update("a").update("bc").digestHex(), md5Hex("abc"));
});
test("uri parsing and serialization", () => {
  const uri = parseSipUri("sips:alice:secret@Example.COM:5061;transport=tls;lr?subject=hi%20there");
  assert.equal(uri.scheme, "sips");
  assert.equal(uri.user, "alice");
  assert.equal(uri.host, "example.com");
  assert.equal(uri.effectivePort, 5061);
  assert.equal(uri.transport, "tls");
  assert.equal(uri.aor, "sips:alice@example.com");
  assert.ok(uri.toString().includes("transport=tls"));
  const v6 = parseSipUri("sip:bob@[2001:db8::1]:5060");
  assert.equal(v6.host, "2001:db8::1");
  assert.ok(v6.toString().includes("[2001:db8::1]"));
  assert.ok(parseSipUri("sip:alice@example.com").equals("sip:alice@example.com:5060"));
  assert.throws(() => parseSipUri("http://example.com"));
  assert.throws(() => parseSipUri("sip:@"));
});
test("name-addr, via, cseq parsing", () => {
  const addr = parseNameAddr('"Alice A." <sip:alice@example.com>;tag=xyz;expires=60');
  assert.equal(addr.displayName, "Alice A.");
  assert.equal(addr.tag, "xyz");
  assert.ok(addr.toString().includes("tag=xyz"));
  const via = parseVia("SIP/2.0/TCP proxy.example.com:5060;branch=z9hG4bK9;received=10.0.0.9;rport=1234");
  assert.equal(via.transport, "TCP");
  assert.equal(via.branch, "z9hG4bK9");
  assert.equal(via.rport, 1234);
  assert.equal(parseCSeq("42 INVITE").seq, 42);
  assert.throws(() => parseCSeq("x INVITE"));
  assert.throws(() => parseVia("SIP/2.0/UDP"));
});
test("message parse/serialize roundtrip all methods", () => {
  for (const method of ["INVITE", "ACK", "BYE", "CANCEL", "REGISTER", "OPTIONS"]) {
    const req = buildRequest({
      method, uri: "sip:bob@example.com",
      via: "SIP/2.0/UDP 10.0.0.1:5060;branch=z9hG4bK" + method,
      from: "<sip:alice@example.com>;tag=t1", to: "<sip:bob@example.com>",
      callId: `c-${method}`, cseq: 3, contact: "<sip:alice@10.0.0.1>",
    });
    const parsed = parseSipMessage(req.serialize());
    assert.equal(parsed.method, method);
    assert.equal(parsed.callId, `c-${method}`);
    assert.equal(parsed.cseq.method, method);
    assert.equal(parsed.topVia.branch, "z9hG4bK" + method);
  }
});
test("compact headers and folded lines", () => {
  const raw = "OPTIONS sip:bob@example.com SIP/2.0\r\n" +
    "v: SIP/2.0/UDP 10.0.0.1;branch=z9hG4bKfold\r\n" +
    "f: <sip:alice@example.com>;tag=t\r\n" +
    "t: <sip:bob@example.com>\r\n" +
    "i: fold-call\r\nCSeq: 1 OPTIONS\r\n" +
    "Subject: hello\r\n world\r\n" +
    "l: 0\r\n\r\n";
  const msg = parseSipMessage(raw);
  assert.equal(msg.headers.get("Via").includes("z9hG4bKfold"), true);
  assert.equal(msg.callId, "fold-call");
  assert.equal(msg.headers.get("Subject"), "hello world");
});
test("response creation copies dialog headers", () => {
  const invite = sampleInvite();
  const ringing = invite.createResponse(180);
  assert.equal(ringing.status, 180);
  assert.equal(ringing.reason, "Ringing");
  assert.equal(ringing.callId, invite.callId);
  assert.equal(ringing.cseq.method, "INVITE");
  const parsed = parseSipMessage(ringing.serialize());
  assert.equal(parsed.status, 180);
  const cancel = invite.createCancel();
  assert.equal(cancel.method, "CANCEL");
  assert.equal(cancel.cseq.seq, invite.cseq.seq);
  assert.equal(cancel.topVia.branch, invite.topVia.branch);
});
test("sdp offer/answer negotiation", () => {
  const offer = buildSdpOffer({ address: "10.0.0.1", audioPort: 5004, audioCodecs: [0, 8, 101] });
  const parsed = parseSdp(offer.toString());
  assert.equal(parsed.audio.port, 5004);
  assert.equal(parsed.audio.telephoneEventPt, 101);
  assert.equal(parsed.audio.codecs[0].name, "PCMU");
  const answer = buildSdpAnswer(parsed, { address: "10.0.0.2", audioPort: 5006, supportedAudio: [8, 101] });
  assert.deepEqual(answer.audio.formats, ["8", "101"]);
  assert.equal(commonCodec(offer, answer).name, "PCMA");
  assert.equal(negotiateCodecs(offer, [8]).length, 1);
  assert.throws(() => parseSdp("v=0\r\ns=-\r\n"));
  const rejected = buildSdpAnswer(offer, { supportedAudio: [18] });
  assert.equal(rejected.audio.port, 0);
});
test("digest auth roundtrip and replay protection", () => {
  const clock = new VirtualClock();
  const auth = new DigestAuthenticator({
    realm: "example.com", users: { alice: "secret" }, now: () => clock.now(),
  });
  const challenge = auth.challenge();
  const creds = answerChallenge(challenge, {
    username: "alice", password: "secret", method: "REGISTER",
    uri: "sip:example.com", cnonce: "abc123",
  });
  assert.equal(auth.verify(creds, { method: "REGISTER" }).ok, true);
  assert.equal(auth.verify(creds, { method: "REGISTER" }).reason, "nc-replay");
  const bad = answerChallenge(auth.challenge(), {
    username: "alice", password: "wrong", method: "REGISTER",
    uri: "sip:example.com", cnonce: "xyz",
  });
  assert.equal(auth.verify(bad, { method: "REGISTER" }).ok, false);
  const parsed = sip.DigestCredentials.parse(creds.toHeaderValue());
  assert.equal(parsed.username, "alice");
});
test("invite client transaction retransmits and ACKs non-2xx", () => {
  const clock = new VirtualClock();
  const sent = [];
  const events = [];
  const tx = new InviteClientTransaction({
    clock, send: (m) => sent.push(m), onEvent: (e) => events.push(e.type),
  });
  const invite = sampleInvite();
  tx.start(invite);
  assert.equal(tx.state, "calling");
  clock.advance(500);
  assert.equal(sent.filter((m) => m.method === "INVITE").length, 2);
  clock.advance(1000);
  assert.equal(sent.filter((m) => m.method === "INVITE").length, 3);
  tx.receiveResponse(invite.createResponse(180));
  assert.equal(tx.state, "proceeding");
  clock.advance(5000);
  assert.equal(sent.filter((m) => m.method === "INVITE").length, 3);
  tx.receiveResponse(invite.createResponse(486));
  assert.equal(tx.state, "completed");
  assert.equal(sent.filter((m) => m.method === "ACK").length, 1);
  clock.advance(32000);
  assert.equal(tx.state, "terminated");
});
test("invite client transaction timeout timer B", () => {
  const clock = new VirtualClock();
  const tx = new InviteClientTransaction({ clock, send: () => {} });
  tx.start(sampleInvite());
  clock.advance(32000);
  assert.equal(tx.state, "terminated");
});
test("non-invite client transaction", () => {
  const clock = new VirtualClock();
  const sent = [];
  const tx = new NonInviteClientTransaction({ clock, send: (m) => sent.push(m) });
  const req = buildRequest({
    method: "OPTIONS", uri: "sip:bob@example.com",
    via: "SIP/2.0/UDP 10.0.0.1;branch=z9hG4bKopt",
    from: "<sip:alice@example.com>;tag=t", to: "<sip:bob@example.com>",
    callId: "opt-1", cseq: 1,
  });
  tx.start(req);
  clock.advance(500);
  assert.equal(sent.length, 2);
  tx.receiveResponse(req.createResponse(200));
  assert.equal(tx.state, "completed");
  clock.advance(5000);
  assert.equal(tx.state, "terminated");
});
test("invite server transaction retransmits final until ACK", () => {
  const clock = new VirtualClock();
  const sent = [];
  const tx = new InviteServerTransaction({ clock, send: (m) => sent.push(m) });
  const invite = sampleInvite();
  tx.start(invite);
  tx.sendResponse(invite.createResponse(180));
  assert.equal(tx.state, "proceeding");
  tx.receiveRequest(invite);
  assert.equal(sent.filter((m) => m.status === 180).length, 2);
  tx.sendResponse(invite.createResponse(486));
  assert.equal(tx.state, "completed");
  clock.advance(500);
  assert.equal(sent.filter((m) => m.status === 486).length, 2);
  const ack = invite.clone();
  ack.method = "ACK";
  ack.headers.set("CSeq", "1 ACK");
  tx.receiveRequest(ack);
  assert.equal(tx.state, "confirmed");
  clock.advance(5000);
  assert.equal(tx.state, "terminated");
});
test("non-invite server transaction absorbs retransmissions", () => {
  const clock = new VirtualClock();
  const sent = [];
  const tx = new NonInviteServerTransaction({ clock, send: (m) => sent.push(m) });
  const req = buildRequest({
    method: "REGISTER", uri: "sip:example.com",
    via: "SIP/2.0/UDP 10.0.0.1;branch=z9hG4bKreg",
    from: "<sip:alice@example.com>;tag=t", to: "<sip:alice@example.com>",
    callId: "reg-1", cseq: 1, contact: "<sip:alice@10.0.0.1>",
  });
  tx.start(req);
  tx.sendResponse(req.createResponse(200));
  assert.equal(tx.state, "completed");
  tx.receiveRequest(req);
  assert.equal(sent.filter((m) => m.status === 200).length, 2);
  clock.advance(32000);
  assert.equal(tx.state, "terminated");
});
test("dialog builds in-dialog requests with route set", () => {
  const invite = sampleInvite();
  const ok = invite.createResponse(200);
  ok.withToTag("bob-tag");
  ok.headers.set("Contact", "<sip:bob@10.0.0.2:5060>");
  ok.headers.add("Record-Route", "<sip:proxy.example.com;lr>");
  const dialog = Dialog.fromUacRequest(invite, ok);
  assert.equal(dialog.isConfirmed, true);
  const bye = dialog.buildBye({ viaHost: "10.0.0.1" });
  assert.equal(bye.method, "BYE");
  assert.equal(bye.uri.toString(), "sip:bob@10.0.0.2:5060");
  assert.ok(bye.headers.get("Route").includes("proxy.example.com"));
  assert.equal(bye.to.tag, "bob-tag");
  assert.ok(bye.cseq.seq > invite.cseq.seq);
  assert.equal(dialog.checkRemoteCSeq(5, "BYE"), true);
  assert.equal(dialog.checkRemoteCSeq(5, "BYE"), false);
});
test("registrar bindings, expiry, star removal", () => {
  const clock = new VirtualClock();
  const registrar = new Registrar({ clock, domain: "example.com", minExpires: 60 });
  const register = (expires, cseq) => buildRequest({
    method: "REGISTER", uri: "sip:example.com",
    via: `SIP/2.0/UDP 10.0.0.1;branch=z9hG4bKr${cseq}`,
    from: "<sip:alice@example.com>;tag=t", to: "<sip:alice@example.com>",
    callId: "reg-call", cseq,
    contact: `<sip:alice@10.0.0.1:5060>;expires=${expires};q=0.8`,
  });
  assert.equal(registrar.handleRegister(register(30, 1)).status, 423);
  const ok = registrar.handleRegister(register(3600, 2));
  assert.equal(ok.status, 200);
  assert.equal(registrar.lookup("sip:alice@example.com").length, 1);
  assert.equal(registrar.resolveTargets("sip:alice@example.com")[0].host, "10.0.0.1");
  clock.advance(3601 * 1000);
  assert.equal(registrar.lookup("sip:alice@example.com").length, 0);
  registrar.handleRegister(register(3600, 3));
  const star = buildRequest({
    method: "REGISTER", uri: "sip:example.com",
    via: "SIP/2.0/UDP 10.0.0.1;branch=z9hG4bKstar",
    from: "<sip:alice@example.com>;tag=t", to: "<sip:alice@example.com>",
    callId: "reg-call", cseq: 4, headers: { Expires: "0" },
  });
  star.headers.set("Contact", "*");
  assert.equal(registrar.handleRegister(star).status, 200);
  assert.equal(registrar.lookup("sip:alice@example.com").length, 0);
});
test("proxy forks to registered contacts and strips via", () => {
  const clock = new VirtualClock();
  const location = new LocationService({ clock });
  const registrar = new Registrar({ clock, domain: "example.com" });
  registrar.location = location;
  for (const [host, cseq] of [["10.0.0.2", 1], ["10.0.0.3", 2]]) {
    registrar.handleRegister(buildRequest({
      method: "REGISTER", uri: "sip:example.com",
      via: `SIP/2.0/UDP ${host};branch=z9hG4bK${cseq}`,
      from: "<sip:bob@example.com>;tag=t", to: "<sip:bob@example.com>",
      callId: `reg-${host}`, cseq, contact: `<sip:bob@${host}:5060>;expires=3600`,
    }));
  }
  const proxy = new Proxy({ host: "proxy.example.com", locationService: location });
  const invite = sampleInvite();
  const { error, branches } = proxy.fork(invite);
  assert.equal(error, null);
  assert.equal(branches.length, 2);
  assert.equal(branches[0].request.maxForwards, 69);
  assert.equal(branches[0].request.vias[0].host, "proxy.example.com");
  assert.ok(branches[0].request.headers.get("Record-Route"));
  const response = branches[0].request.createResponse(200);
  const { response: forwarded, matched } = proxy.processResponse(response);
  assert.equal(matched, true);
  assert.equal(forwarded.vias[0].host, "10.0.0.1");
  const notFound = proxy.fork(buildRequest({
    method: "INVITE", uri: "sip:nobody@example.com",
    via: "SIP/2.0/UDP 10.0.0.1;branch=z9hG4bKnf",
    from: "<sip:alice@example.com>;tag=t", to: "<sip:nobody@example.com>",
    callId: "nf", cseq: 1, contact: "<sip:alice@10.0.0.1>",
  }));
  assert.equal(notFound.error.status, 404);
});
test("rtp packet encode/decode with extension and csrc", () => {
  const packet = new RtpPacket({
    marker: true, payloadType: 0, sequenceNumber: 65535, timestamp: 160,
    ssrc: 0xdeadbeef, csrcs: [0x11111111], extension: true,
    extensionProfile: 0xbede, extensionData: new Uint8Array([1, 2, 3, 4]),
    payload: new Uint8Array([0xff, 0x7f, 0x00]),
  });
  const decoded = RtpPacket.decode(packet.encode());
  assert.equal(decoded.marker, true);
  assert.equal(decoded.sequenceNumber, 65535);
  assert.equal(decoded.ssrc, 0xdeadbeef);
  assert.deepEqual([...decoded.payload], [0xff, 0x7f, 0x00]);
  assert.deepEqual(decoded.csrcs, [0x11111111]);
  assert.throws(() => RtpPacket.decode(new Uint8Array(5)));
});
test("rtp sender sequence/timestamp and jitter buffer reorder", () => {
  const sender = new RtpSender({ ssrc: 42, initialSeq: 10, ptimeMs: 20 });
  const packets = [];
  for (let i = 0; i < 5; i++) packets.push(sender.packetize(new Uint8Array(160)));
  assert.equal(packets[0].marker, true);
  assert.equal(packets[1].timestamp - packets[0].timestamp, 160);
  assert.equal(packets[4].sequenceNumber, 14);
  const jitter = new JitterBuffer({ ptimeMs: 20 });
  for (const idx of [0, 2, 1, 4, 3]) jitter.push(packets[idx]);
  const out = jitter.drain();
  assert.deepEqual(out.map((p) => p.sequenceNumber), [10, 11, 12, 13, 14]);
  const stats = new RtpReceiverStats();
  packets.forEach((p, i) => stats.receive(p, i * 20));
  assert.equal(stats.lost, 0);
  assert.equal(stats.packetsReceived, 5);
});
test("dtmf rfc4733 encode/decode and digit collection", () => {
  const payload = encodeDtmfPayload("#", { end: true, volume: 10, duration: 800 });
  const decoded = decodeDtmfPayload(payload);
  assert.equal(decoded.digit, "#");
  assert.equal(decoded.end, true);
  assert.equal(decoded.duration, 800);
  const sender = new RtpSender({ ssrc: 7 });
  const dtmf = new DtmfSender({ sender, payloadType: 101 });
  const receiver = new DtmfReceiver({ payloadType: 101 });
  for (const packet of dtmf.sendString("907*#", { durationMs: 100 })) {
    receiver.receive(packet);
  }
  assert.equal(receiver.collected, "907*#");
});
test("g711 roundtrip approximate", () => {
  const samples = new Int16Array([0, 1000, -1000, 10000, -10000, 30000]);
  const decoded = decodePcmu(encodePcmu(samples));
  for (let i = 0; i < samples.length; i++) {
    assert.ok(Math.abs(decoded[i] - samples[i]) < 1500, `${samples[i]} vs ${decoded[i]}`);
  }
});
test("two UA call flow deterministic end to end", () => {
  const result = simulateCall({});
  assert.deepEqual(result.registered, { alice: true, bob: true });
  assert.equal(result.call.state, "terminated");
  assert.equal(result.bobCall.state, "terminated");
  assert.equal(result.media.received.length, 50);
  assert.equal(result.media.dtmf, "123#");
  const kinds = result.trace.map((t) => t.kind);
  assert.deepEqual(kinds, ["REGISTER", "REGISTER", "INVITE", "100", "180", "200", "ACK", "BYE", "200"]);
  const again = simulateCall({});
  assert.deepEqual(again.trace.map((t) => t.kind), kinds);
  assert.equal(again.call.callId, result.call.callId);
});
test("call flow with digest auth registration", () => {
  const result = simulateCall({
    requireAuth: true, callerPassword: "secret1", calleePassword: "secret2",
  });
  assert.deepEqual(result.registered, { alice: true, bob: true });
  assert.equal(result.call.state, "terminated");
  assert.ok(result.trace.some((t) => t.kind === "401") || result.alice.registered);
});
test("cancel and busy flows", () => {
  const cancelled = simulateCancel();
  assert.equal(cancelled.call.state, "failed");
  assert.equal(cancelled.call.finalStatus, 487);
  assert.equal(cancelled.bobCall.state, "failed");
  const busy = simulateBusy();
  assert.equal(busy.call.state, "failed");
  assert.equal(busy.call.finalStatus, 486);
});
test("options flow", () => {
  const result = simulateOptions();
  assert.equal(result.alice.inbox.length, 1);
  assert.equal(result.alice.inbox[0].status, 200);
  assert.ok(result.alice.inbox[0].body.includes("m=audio"));
});
test("callee hangup", () => {
  const result = simulateCall({ hangupBy: "callee" });
  assert.equal(result.call.state, "terminated");
  assert.equal(result.bobCall.state, "terminated");
});
