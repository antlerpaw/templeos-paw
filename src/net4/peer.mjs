import { assert, DeterministicRandom, Emitter, fail, fromUtf8, utf8 } from "./util.mjs";
import { createAnswer, createOffer, extractFingerprint, extractIceCredentials, parseSdp, validateSdpForWebRtc, formatCandidateAttribute } from "./sdp.mjs";
import { IceAgent, gatherCandidates } from "./ice.mjs";
import { DtlsEndpoint, makeCertificateIdentity } from "./dtls.mjs";
import { SrtpSessionPair } from "./srtp.mjs";
import { ReceptionStats, RtpSender, encodeBye, encodeFir, encodeNack, encodePli, encodeReceiverReport, encodeRemb, encodeSdes, encodeSenderReport, decodeRtcpCompound } from "./rtp.mjs";
import { GccController, JitterBuffer, KeyframeRequester, NackGenerator, Pacer } from "./media.mjs";
import { SctpAssociation, deliverPackets } from "./datachannel.mjs";
import { StunClientSim } from "./stun.mjs";
import { TurnClientSim, TurnServerSim } from "./turn.mjs";
export class SignalingChannel extends Emitter {
  constructor({ deterministic = true, seed = 300 } = {}) {
    super();
    this.deterministic = deterministic;
    this.rng = new DeterministicRandom(seed);
    this.queue = [];
    this.log = [];
    this.sequence = 0;
    this.peers = new Map();
  }
  register(peer) {
    this.peers.set(peer.id, peer);
  }
  send(fromId, toId, message) {
    const envelope = { sequence: this.sequence++, from: fromId, to: toId, type: message.type, payload: message.payload, at: this.sequence };
    this.log.push(envelope);
    this.queue.push(envelope);
    this.emit("message", envelope);
    return envelope;
  }
  deliverAll() {
    let delivered = 0;
    while (this.queue.length) {
      const envelope = this.deterministic ? this.queue.shift() : this.queue.splice(this.rng.int(0, this.queue.length - 1), 1)[0];
      const peer = this.peers.get(envelope.to);
      assert(peer, "BAD_SIGNALING", "unknown signaling peer", { to: envelope.to });
      peer.handleSignaling(envelope);
      delivered++;
      if (delivered > 10000) fail("SIGNALING_LOOP", "too many signaling messages");
    }
    return delivered;
  }
  transcript() {
    return this.log.map((entry) => ({ sequence: entry.sequence, from: entry.from, to: entry.to, type: entry.type }));
  }
}
export class PeerConnectionSim extends Emitter {
  constructor({ id, signaling, otherId, seed = 400, interfaces = null, useTurn = false, polite = false } = {}) {
    super();
    this.id = id;
    this.signaling = signaling;
    this.otherId = otherId;
    this.seed = seed;
    this.rng = new DeterministicRandom(seed);
    this.polite = polite;
    this.signalingState = "stable";
    this.iceConnectionState = "new";
    this.connectionState = "new";
    this.dtlsState = "new";
    this.localDescription = null;
    this.remoteDescription = null;
    this.identity = makeCertificateIdentity(new DeterministicRandom(seed + 10), id);
    this.iceUfrag = this.rng.token(8);
    this.icePwd = this.rng.token(24);
    this.interfaces = interfaces || [{ address: id === "alice" ? "192.168.1.10" : "192.168.1.11", port: 50000 + (seed % 1000) }];
    this.useTurn = useTurn;
    this.localCandidates = [];
    this.ice = null;
    this.dtls = null;
    this.srtp = null;
    this.sctp = null;
    this.dataChannels = new Map();
    this.tracks = [];
    this.senders = new Map();
    this.receivers = new Map();
    this.jitterBuffers = new Map();
    this.receptionStats = new Map();
    this.gcc = new GccController({ initialBitrateBps: 800000 });
    this.pacer = new Pacer({ rateBps: this.gcc.pacingRateBps() });
    this.nackGenerator = new NackGenerator({ rttMs: 40 });
    this.keyframeRequester = new KeyframeRequester({});
    this.mediaSequence = 0;
    this.nowMs = 0;
    this.stats = { offers: 0, answers: 0, candidatesSent: 0, candidatesReceived: 0, rtpSent: 0, rtpReceived: 0, rtcpSent: 0, rtcpReceived: 0, dataSent: 0, dataReceived: 0 };
    this.receivedData = [];
    this.receivedMedia = [];
    this.turnClient = null;
    this.srflxCandidate = null;
    if (signaling) signaling.register(this);
  }
  addTrack(kind, label = kind) {
    const ssrc = this.rng.nextU32();
    const track = { kind, label, ssrc, mid: String(this.tracks.length), enabled: true };
    this.tracks.push(track);
    this.senders.set(track.mid, new RtpSender({ ssrc, payloadType: kind === "audio" ? 111 : 96, clockRate: kind === "audio" ? 48000 : 90000, rng: new DeterministicRandom(this.seed + this.tracks.length) }));
    return track;
  }
  createDataChannel(label, options = {}) {
    if (!this.sctp) this.sctp = new SctpAssociation({ role: this.polite ? "server" : "client", rng: new DeterministicRandom(this.seed + 50) });
    const channel = this.sctp.createChannel(label, options);
    this.dataChannels.set(channel.id, channel);
    channel.on("message", ({ data }) => {
      this.receivedData.push({ channelId: channel.id, label: channel.label, data });
      this.stats.dataReceived++;
    });
    return channel;
  }
  mediaSections() {
    const sections = this.tracks.map((track) => ({
      kind: track.kind,
      mid: track.mid,
      direction: "sendrecv",
      msid: [`stream-${this.id}`, track.label],
      ssrcs: [{ ssrc: track.ssrc, cname: `cname-${this.id}`, msid: [`stream-${this.id}`, track.label] }],
    }));
    if (this.sctp || this.dataChannels.size) {
      sections.push({ kind: "application", mid: String(sections.length), direction: "sendrecv", sctpPort: 5000, maxMessageSize: 262144 });
    }
    if (!sections.length) sections.push({ kind: "audio", mid: "0", direction: "sendrecv" });
    return sections;
  }
  gatherLocalCandidates() {
    let srflx = null;
    let relay = null;
    const stunClient = new StunClientSim({
      localAddress: this.interfaces[0].address,
      localPort: this.interfaces[0].port,
      rng: new DeterministicRandom(this.seed + 20),
      nat: (address, port) => ({ address: "198.51.100.23", port: port + 1000 }),
    });
    const discovered = stunClient.discover({});
    srflx = { address: discovered.reflexive.address, port: discovered.reflexive.port, relatedAddress: this.interfaces[0].address, relatedPort: this.interfaces[0].port };
    this.srflxCandidate = srflx;
    if (this.useTurn) {
      const server = new TurnServerSim({ users: { net4: "secret-password" }, rng: new DeterministicRandom(this.seed + 30) });
      this.turnClient = new TurnClientSim({ server, username: "net4", password: "secret-password", clientAddress: this.interfaces[0].address, clientPort: this.interfaces[0].port, rng: new DeterministicRandom(this.seed + 31) });
      const allocation = this.turnClient.allocate({ now: this.nowMs });
      relay = { address: allocation.relayed.address, port: allocation.relayed.port, relatedAddress: srflx.address, relatedPort: srflx.port };
    }
    this.localCandidates = gatherCandidates({ interfaces: this.interfaces, srflx, relay, rng: new DeterministicRandom(this.seed + 21) });
    return this.localCandidates;
  }
  ensureIce(role) {
    if (!this.ice) {
      this.ice = new IceAgent({ role, ufrag: this.iceUfrag, pwd: this.icePwd, rng: new DeterministicRandom(this.seed + 40) });
    }
    for (const candidate of this.localCandidates) this.ice.addLocalCandidate(candidate);
    return this.ice;
  }
  async createOffer() {
    if (!this.localCandidates.length) this.gatherLocalCandidates();
    this.ensureIce("controlling");
    const sdp = createOffer({
      sessionId: String(100000 + this.seed),
      iceUfrag: this.iceUfrag,
      icePwd: this.icePwd,
      fingerprint: this.identity.fingerprint,
      media: this.mediaSections(),
      candidates: [],
      setup: "actpass",
    });
    return { type: "offer", sdp };
  }
  async createAnswer() {
    assert(this.remoteDescription?.type === "offer", "BAD_SIGNALING_STATE", "answer requires remote offer");
    if (!this.localCandidates.length) this.gatherLocalCandidates();
    this.ensureIce("controlled");
    const sdp = createAnswer(this.remoteDescription.sdp, {
      sessionId: String(200000 + this.seed),
      iceUfrag: this.iceUfrag,
      icePwd: this.icePwd,
      fingerprint: this.identity.fingerprint,
      media: this.mediaSections(),
      candidates: [],
    });
    return { type: "answer", sdp };
  }
  async setLocalDescription(description) {
    if (description.type === "offer") {
      assert(this.signalingState === "stable" || this.signalingState === "have-local-offer", "BAD_SIGNALING_STATE", "cannot offer in current state");
      this.signalingState = "have-local-offer";
      this.stats.offers++;
    } else if (description.type === "answer") {
      assert(this.signalingState === "have-remote-offer", "BAD_SIGNALING_STATE", "cannot answer without remote offer");
      this.signalingState = "stable";
      this.stats.answers++;
    }
    this.localDescription = description;
    this.emit("signalingState", this.signalingState);
  }
  async setRemoteDescription(description) {
    const parsed = parseSdp(description.sdp);
    const validation = validateSdpForWebRtc(parsed);
    assert(validation.ok, "BAD_SDP", "remote description invalid", { errors: validation.errors });
    if (description.type === "offer") {
      if (this.signalingState === "have-local-offer") {
        if (!this.polite) return { ignored: true, reason: "glare-impolite" };
        this.signalingState = "stable";
        this.localDescription = null;
      }
      assert(this.signalingState === "stable", "BAD_SIGNALING_STATE", "cannot accept offer now");
      this.signalingState = "have-remote-offer";
    } else if (description.type === "answer") {
      assert(this.signalingState === "have-local-offer", "BAD_SIGNALING_STATE", "answer without local offer");
      this.signalingState = "stable";
    }
    this.remoteDescription = description;
    this.remoteFingerprint = extractFingerprint(parsed).value;
    const credentials = extractIceCredentials(parsed);
    if (!this.localCandidates.length) this.gatherLocalCandidates();
    this.ensureIce(description.type === "offer" ? "controlled" : "controlling");
    this.ice.setRemoteCredentials(credentials.ufrag, credentials.pwd);
    for (const media of parsed.media) {
      for (const candidate of media.candidates) this.addIceCandidate(candidate);
    }
    this.emit("signalingState", this.signalingState);
    return { ignored: false };
  }
  trickleCandidates() {
    assert(this.ice, "BAD_ICE", "ice not initialized");
    const candidates = this.ice.trickle.flush();
    for (const candidate of candidates) {
      this.stats.candidatesSent++;
      this.signaling.send(this.id, this.otherId, { type: "candidate", payload: { candidate: formatCandidateAttribute(candidate), mid: "0" } });
    }
    this.ice.trickle.finish();
    this.signaling.send(this.id, this.otherId, { type: "end-of-candidates", payload: { mid: "0" } });
    return candidates;
  }
  addIceCandidate(candidate) {
    if (!this.ice) this.ensureIce("controlled");
    const added = this.ice.addRemoteCandidate(candidate);
    if (added) this.stats.candidatesReceived++;
    return added;
  }
  handleSignaling(envelope) {
    const { type, payload } = envelope;
    if (type === "offer") {
      this.pendingRemoteOffer = payload;
      this.emit("remoteOffer", payload);
    } else if (type === "answer") {
      this.pendingRemoteAnswer = payload;
      this.emit("remoteAnswer", payload);
    } else if (type === "candidate") {
      this.addIceCandidate(payload.candidate);
    } else if (type === "end-of-candidates") {
      if (this.ice) this.ice.addRemoteEndOfCandidates();
    } else if (type === "bye") {
      this.connectionState = "closed";
      this.emit("closed", payload);
    }
  }
  async negotiateAsOfferer() {
    const offer = await this.createOffer();
    await this.setLocalDescription(offer);
    this.signaling.send(this.id, this.otherId, { type: "offer", payload: offer });
    this.trickleCandidates();
    return offer;
  }
  async respondToOffer() {
    assert(this.pendingRemoteOffer, "BAD_SIGNALING", "no pending offer");
    await this.setRemoteDescription(this.pendingRemoteOffer);
    const answer = await this.createAnswer();
    await this.setLocalDescription(answer);
    this.signaling.send(this.id, this.otherId, { type: "answer", payload: answer });
    this.trickleCandidates();
    return answer;
  }
  async acceptAnswer() {
    assert(this.pendingRemoteAnswer, "BAD_SIGNALING", "no pending answer");
    await this.setRemoteDescription(this.pendingRemoteAnswer);
    return this.pendingRemoteAnswer;
  }
  connectIceTo(peer, nowMs = 0) {
    this.nowMs = nowMs;
    assert(this.ice && peer.ice, "BAD_ICE", "both peers need ice agents");
    this.iceConnectionState = "checking";
    peer.iceConnectionState = "checking";
    const controlling = this.ice.controlling ? this : peer;
    const controlled = controlling === this ? peer : this;
    const checks = controlling.ice.runChecksAgainst(controlled.ice, { now: nowMs, rttMs: 12 });
    assert(checks.some((result) => result.ok), "ICE_FAILED", "connectivity checks failed");
    const nomination = controlling.ice.nominateBestPair(nowMs + 50);
    const handled = controlled.ice.handleCheck(nomination.bytes, nomination.pair.local.address, nomination.pair.local.port, nowMs + 56);
    const response = controlling.ice.handleCheckResponse(handled.bytes, nomination.pair, nowMs + 62, nowMs + 50);
    assert(response.ok, "ICE_FAILED", "nomination failed");
    this.iceConnectionState = "connected";
    peer.iceConnectionState = "connected";
    this.connectionState = "connecting";
    peer.connectionState = "connecting";
    return { checks, selectedPair: controlling.ice.selectedPair };
  }
  connectDtlsTo(peer) {
    const clientPeer = this.localDescription?.sdp.includes("a=setup:active") ? this : peer.localDescription?.sdp.includes("a=setup:active") ? peer : this;
    const serverPeer = clientPeer === this ? peer : this;
    clientPeer.dtls = new DtlsEndpoint({ role: "client", identity: clientPeer.identity, expectedFingerprint: serverPeer.identity.fingerprint, rng: new DeterministicRandom(clientPeer.seed + 60) });
    serverPeer.dtls = new DtlsEndpoint({ role: "server", identity: serverPeer.identity, expectedFingerprint: clientPeer.identity.fingerprint, rng: new DeterministicRandom(serverPeer.seed + 60) });
    const hello1 = clientPeer.dtls.startClientHello();
    const verify = serverPeer.dtls.handleClientHello(hello1, "peer:5000");
    const hello2 = clientPeer.dtls.handleHelloVerify(verify.flight);
    const serverFlight = serverPeer.dtls.handleClientHello(hello2, "peer:5000");
    const clientFlight = clientPeer.dtls.handleServerFlight(serverFlight.flight);
    const serverFinished = serverPeer.dtls.handleClientFlight(clientFlight);
    clientPeer.dtls.handleServerFinished(serverFinished);
    const pair = new SrtpSessionPair(clientPeer.dtls.srtpKeys);
    clientPeer.srtp = pair.forRole("client");
    serverPeer.srtp = pair.forRole("server");
    this.dtlsState = "connected";
    peer.dtlsState = "connected";
    this.connectionState = "connected";
    peer.connectionState = "connected";
    return { client: clientPeer, server: serverPeer, srtpKeys: clientPeer.dtls.srtpKeys };
  }
  connectSctpTo(peer) {
    if (!this.sctp) this.sctp = new SctpAssociation({ role: "client", rng: new DeterministicRandom(this.seed + 50) });
    if (!peer.sctp) peer.sctp = new SctpAssociation({ role: "server", rng: new DeterministicRandom(peer.seed + 50) });
    const client = this.sctp.role === "client" ? this : peer;
    const server = client === this ? peer : this;
    const init = client.sctp.initiate();
    const initAck = server.sctp.handlePacket(init)[0];
    const cookieEcho = client.sctp.handlePacket(initAck)[0];
    const cookieAck = server.sctp.handlePacket(cookieEcho)[0];
    client.sctp.handlePacket(cookieAck);
    for (const channel of client.dataChannels.values()) {
      const packets = client.sctp.openChannelMessage(channel);
      deliverPackets(client.sctp, server.sctp, packets, this.nowMs);
      channel.open();
    }
    for (const channel of server.sctp.channels.values()) {
      if (!server.dataChannels.has(channel.id)) {
        server.dataChannels.set(channel.id, channel);
        channel.on("message", ({ data }) => {
          server.receivedData.push({ channelId: channel.id, label: channel.label, data });
          server.stats.dataReceived++;
        });
      }
    }
    return { client, server };
  }
  sendDataTo(peer, channelLabel, data, nowMs = 0) {
    const channel = [...this.dataChannels.values()].find((c) => c.label === channelLabel) || [...this.dataChannels.values()][0];
    assert(channel, "BAD_CHANNEL", "no data channel");
    if (channel.readyState !== "open") channel.open();
    const packets = this.sctp.send(channel, data, nowMs);
    this.stats.dataSent++;
    const responses = [];
    for (const packet of packets) responses.push(...peer.sctp.handlePacket(packet, nowMs + 5));
    for (const response of responses) this.sctp.handlePacket(response, nowMs + 10);
    for (const peerChannel of peer.sctp.channels.values()) {
      if (!peer.dataChannels.has(peerChannel.id)) {
        peer.dataChannels.set(peerChannel.id, peerChannel);
        peerChannel.on("message", ({ data: received }) => {
          peer.receivedData.push({ channelId: peerChannel.id, label: peerChannel.label, data: received });
          peer.stats.dataReceived++;
        });
      }
    }
    return packets;
  }
  sendMediaTo(peer, { kind = "video", payload = null, nowMs = 0, marker = true, drop = false } = {}) {
    const track = this.tracks.find((t) => t.kind === kind) || this.tracks[0];
    assert(track, "BAD_MEDIA", "no track to send");
    const sender = this.senders.get(track.mid);
    sender.advanceTimestamp(kind === "audio" ? 20 : 33);
    const data = payload ? (typeof payload === "string" ? utf8(payload) : payload) : utf8(`${kind}-frame-${this.mediaSequence++}`);
    const packet = sender.packetize(data, { marker, nowMs });
    const protectedBytes = this.srtp.send.protectRtp(packet);
    this.stats.rtpSent++;
    this.gcc.onPacketFeedback({ sendTimeMs: nowMs, arrivalTimeMs: nowMs + 12, sizeBytes: protectedBytes.length, nowMs });
    if (drop) return { packet, protectedBytes, delivered: false };
    const receivedPacket = peer.srtp.recv.unprotectRtp(protectedBytes);
    peer.stats.rtpReceived++;
    if (!peer.receptionStats.has(receivedPacket.ssrc)) {
      peer.receptionStats.set(receivedPacket.ssrc, new ReceptionStats(receivedPacket.ssrc, kind === "audio" ? 48000 : 90000));
      peer.jitterBuffers.set(receivedPacket.ssrc, new JitterBuffer({ clockRate: kind === "audio" ? 48000 : 90000 }));
    }
    peer.receptionStats.get(receivedPacket.ssrc).update(receivedPacket, nowMs + 12);
    peer.jitterBuffers.get(receivedPacket.ssrc).insert(receivedPacket, nowMs + 12);
    peer.receivedMedia.push({ kind, ssrc: receivedPacket.ssrc, sequenceNumber: receivedPacket.sequenceNumber, payload: fromUtf8(receivedPacket.payload) });
    return { packet, protectedBytes, delivered: true, receivedPacket };
  }
  makeRtcpTo(peer, nowMs = 0, { nackSequences = [], pli = false, fir = false, rembBps = null } = {}) {
    const packets = [];
    const senderSsrc = this.tracks[0]?.ssrc || 1111;
    const reportBlocks = [...this.receptionStats.values()].map((stats) => stats.reportBlock(nowMs));
    if (this.tracks.length) {
      const sender = this.senders.get(this.tracks[0].mid);
      packets.push(encodeSenderReport({ ...sender.senderReportInfo(nowMs), reportBlocks }));
    } else {
      packets.push(encodeReceiverReport({ ssrc: senderSsrc, reportBlocks }));
    }
    packets.push(encodeSdes([{ ssrc: senderSsrc, items: { cname: `cname-${this.id}`, tool: "net4" } }]));
    const mediaSsrc = peer.tracks[0]?.ssrc || senderSsrc;
    if (nackSequences.length) packets.push(encodeNack({ senderSsrc, mediaSsrc, lostSequences: nackSequences }));
    if (pli && this.keyframeRequester.shouldSendPli(nowMs)) packets.push(encodePli({ senderSsrc, mediaSsrc }));
    if (fir) {
      const sequence = this.keyframeRequester.shouldSendFir(nowMs);
      if (sequence !== null) packets.push(encodeFir({ senderSsrc, mediaSsrc, sequenceNumber: sequence }));
    }
    if (rembBps) packets.push(encodeRemb({ senderSsrc, mediaSsrcs: [mediaSsrc], bitrateBps: rembBps }));
    const compound = packets.reduce((acc, packet) => {
      const out = new Uint8Array(acc.length + packet.length);
      out.set(acc, 0);
      out.set(packet, acc.length);
      return out;
    }, new Uint8Array(0));
    const protectedBytes = this.srtp.send.protectRtcp(compound);
    this.stats.rtcpSent++;
    const unprotected = peer.srtp.recv.unprotectRtcp(protectedBytes);
    peer.stats.rtcpReceived++;
    peer.handleRtcp(unprotected.packets, nowMs);
    return { compound, protectedBytes, packets: unprotected.packets };
  }
  handleRtcp(packets, nowMs = 0) {
    for (const packet of packets) {
      if (packet.type === "RR" || packet.type === "SR") {
        for (const block of packet.reportBlocks || []) {
          this.gcc.onRtcpReport({ fractionLost: block.fractionLost, rttMs: 24, nowMs });
        }
      }
      if (packet.type === "REMB") this.gcc.onRemb(packet.bitrateBps, nowMs);
      if (packet.type === "NACK") this.lastNack = packet;
      if (packet.type === "PLI") this.keyframeRequests = (this.keyframeRequests || 0) + 1;
      if (packet.type === "FIR") this.keyframeRequests = (this.keyframeRequests || 0) + 1;
    }
    this.pacer.setRate(this.gcc.pacingRateBps());
  }
  close(peer = null) {
    this.connectionState = "closed";
    this.iceConnectionState = "closed";
    this.signalingState = "closed";
    for (const channel of this.dataChannels.values()) channel.close();
    if (peer) {
      const bye = encodeBye({ ssrcs: this.tracks.map((t) => t.ssrc), reason: "closing" });
      void decodeRtcpCompound(bye);
    }
    this.emit("closed", null);
  }
  snapshot() {
    return {
      id: this.id,
      signalingState: this.signalingState,
      iceConnectionState: this.iceConnectionState,
      connectionState: this.connectionState,
      dtlsState: this.dtlsState,
      localCandidates: this.localCandidates.map((c) => formatCandidateAttribute(c)),
      ice: this.ice ? this.ice.stats() : null,
      gcc: this.gcc.snapshot(),
      stats: { ...this.stats },
      receivedData: this.receivedData.length,
      receivedMedia: this.receivedMedia.length,
    };
  }
}
export async function simulateTwoPeers({ seed = 500, useTurn = false, mediaFrames = 5, dataMessages = ["hello net4"] } = {}) {
  const signaling = new SignalingChannel({ deterministic: true, seed });
  const alice = new PeerConnectionSim({ id: "alice", signaling, otherId: "bob", seed: seed + 1, useTurn, polite: false });
  const bob = new PeerConnectionSim({ id: "bob", signaling, otherId: "alice", seed: seed + 101, useTurn, polite: true });
  alice.addTrack("audio", "mic");
  alice.addTrack("video", "camera");
  bob.addTrack("audio", "mic");
  bob.addTrack("video", "camera");
  const aliceChannel = alice.createDataChannel("chat", { ordered: true });
  await alice.negotiateAsOfferer();
  signaling.deliverAll();
  await bob.respondToOffer();
  signaling.deliverAll();
  await alice.acceptAnswer();
  signaling.deliverAll();
  alice.connectIceTo(bob, 0);
  alice.connectDtlsTo(bob);
  alice.connectSctpTo(bob);
  for (const message of dataMessages) alice.sendDataTo(bob, "chat", message, 100);
  const bobChannel = [...bob.dataChannels.values()].find((c) => c.label === "chat");
  if (bobChannel) bob.sendDataTo(alice, "chat", "reply from bob", 120);
  for (let i = 0; i < mediaFrames; i++) {
    alice.sendMediaTo(bob, { kind: "video", payload: `video-frame-${i}`, nowMs: 200 + i * 33 });
    alice.sendMediaTo(bob, { kind: "audio", payload: `audio-frame-${i}`, nowMs: 200 + i * 20 });
    bob.sendMediaTo(alice, { kind: "video", payload: `bob-video-${i}`, nowMs: 210 + i * 33 });
  }
  const rtcp = bob.makeRtcpTo(alice, 500, { pli: true, rembBps: 1200000 });
  const rtcp2 = alice.makeRtcpTo(bob, 520, {});
  return {
    alice, bob, signaling, aliceChannel, bobChannel,
    transcript: signaling.transcript(),
    rtcp: [...rtcp.packets, ...rtcp2.packets],
    snapshots: { alice: alice.snapshot(), bob: bob.snapshot() },
  };
}
export function peerFail(message) {
  fail("BAD_PEER", message);
}
