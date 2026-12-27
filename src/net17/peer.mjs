import { DeterministicRng, Emitter, iceUfrag, icePassword, randomId, ssrcFromRng, clamp } from './rng.mjs';
import {
  parseSdp,
  buildMediaSection,
  buildOfferSdp,
  buildAnswerSdp,
  defaultCodecsFor,
  validateSdp,
  mediaByMid,
} from './sdp.mjs';
import { IceAgent, gatherCandidates, parseCandidate, formatCandidate, NatSim, TurnServerSim, isStunPacket } from './ice.mjs';
import { DtlsEndpoint, makeCertificate, deriveSrtpMaterial, isDtlsPacket } from './dtls.mjs';
import { SrtpContext, demuxPacket } from './srtp.mjs';
import {
  encodeRtpPacket,
  decodeRtpPacket,
  makeExtensionData,
  extensionValue,
  encodeReceiverReport,
  encodeSdes,
  encodeBye,
  encodeNack,
  encodePli,
  encodeTransportFeedback,
  decodeRtcpCompound,
  RtpReceiverStats,
  RtpSenderStats,
} from './rtp.mjs';
import { JitterBuffer, makeFramePayload, parseFramePayload } from './jitter.mjs';
import { CongestionController, Pacer, allocateBitrate } from './congestion.mjs';
import { makeSimulcastLayers, LayerSelector, frameSizeForBitrate, isKeyframeDue, temporalLayerForFrame } from './layers.mjs';
import { SctpAssociation, DataChannelSim } from './sctp.mjs';
import { StatsCollector, estimateMos } from './stats.mjs';

export const NETWORK_PROFILES = Object.freeze({
  loopback: { delayMs: 1, jitterMs: 0, lossRate: 0, duplicateRate: 0, bandwidthBps: 100000000 },
  lan: { delayMs: 3, jitterMs: 1, lossRate: 0.0005, duplicateRate: 0, bandwidthBps: 50000000 },
  wifi: { delayMs: 12, jitterMs: 6, lossRate: 0.005, duplicateRate: 0.001, bandwidthBps: 20000000 },
  broadband: { delayMs: 25, jitterMs: 4, lossRate: 0.002, duplicateRate: 0, bandwidthBps: 10000000 },
  poor: { delayMs: 80, jitterMs: 35, lossRate: 0.05, duplicateRate: 0.005, bandwidthBps: 800000 },
  satellite: { delayMs: 280, jitterMs: 10, lossRate: 0.01, duplicateRate: 0, bandwidthBps: 5000000 },
});

export class NetworkSim {
  constructor(options = {}) {
    this.rng = options.rng || new DeterministicRng(options.seed ?? 1234);
    this.profile = { ...(NETWORK_PROFILES[options.profile] || NETWORK_PROFILES.lan), ...(options.profileOverrides || {}) };
    this.peers = [];
    this.queue = [];
    this.sequence = 0;
    this.partitioned = false;
    this.nextAvailableByDirection = new Map();
    this.stats = { sent: 0, delivered: 0, droppedLoss: 0, droppedPartition: 0, duplicated: 0, bytesSent: 0, bytesDelivered: 0 };
  }
  attach(peer) {
    if (!this.peers.includes(peer)) this.peers.push(peer);
    peer.link = this;
    return peer;
  }
  setProfile(name, overrides = {}) {
    this.profile = { ...(NETWORK_PROFILES[name] || this.profile), ...overrides };
  }
  partition() {
    this.partitioned = true;
  }
  heal() {
    this.partitioned = false;
  }
  otherPeer(from) {
    return this.peers.find((peer) => peer !== from) || null;
  }
  send(from, buffer, nowMs, sourceAddress) {
    const to = this.otherPeer(from);
    this.stats.sent++;
    this.stats.bytesSent += buffer.length;
    if (!to) return false;
    if (this.partitioned) {
      this.stats.droppedPartition++;
      return false;
    }
    if (this.rng.chance(this.profile.lossRate)) {
      this.stats.droppedLoss++;
      return false;
    }
    const directionKey = `${from.id}->${to.id}`;
    const serializationMs = (buffer.length * 8 * 1000) / this.profile.bandwidthBps;
    const queuedUntil = Math.max(nowMs, this.nextAvailableByDirection.get(directionKey) || nowMs);
    this.nextAvailableByDirection.set(directionKey, queuedUntil + serializationMs);
    const jitter = this.profile.jitterMs ? this.rng.gaussian(0, this.profile.jitterMs / 2) : 0;
    const deliverAtMs = Math.max(nowMs, queuedUntil + this.profile.delayMs + jitter);
    this.queue.push({ deliverAtMs, from, to, buffer: Buffer.from(buffer), sourceAddress, sequence: this.sequence++ });
    if (this.rng.chance(this.profile.duplicateRate)) {
      this.stats.duplicated++;
      this.queue.push({
        deliverAtMs: deliverAtMs + 1 + this.rng.nextFloat() * 5,
        from,
        to,
        buffer: Buffer.from(buffer),
        sourceAddress,
        sequence: this.sequence++,
      });
    }
    return true;
  }
  tick(nowMs) {
    const due = [];
    const remaining = [];
    for (const entry of this.queue) {
      if (entry.deliverAtMs <= nowMs) due.push(entry);
      else remaining.push(entry);
    }
    this.queue = remaining;
    due.sort((a, b) => a.deliverAtMs - b.deliverAtMs || a.sequence - b.sequence);
    for (const entry of due) {
      this.stats.delivered++;
      this.stats.bytesDelivered += entry.buffer.length;
      entry.to.receiveWire(entry.buffer, entry.sourceAddress, nowMs);
    }
    return due.length;
  }
  pendingCount() {
    return this.queue.length;
  }
  snapshot() {
    return { profile: { ...this.profile }, partitioned: this.partitioned, pending: this.queue.length, ...this.stats };
  }
}

export class MediaTrackSim extends Emitter {
  constructor(options) {
    super();
    this.id = options.id;
    this.kind = options.kind;
    this.label = options.label || `${options.kind}-track`;
    this.enabled = options.enabled !== false;
    this.muted = false;
    this.readyState = 'live';
    this.width = options.width || (options.kind === 'video' ? 1280 : 0);
    this.height = options.height || (options.kind === 'video' ? 720 : 0);
    this.fps = options.fps || (options.kind === 'video' ? 30 : 50);
    this.layers = options.layers || null;
    this.codec = options.codec || null;
  }
  stop() {
    this.readyState = 'ended';
    this.enabled = false;
    this.emit('ended', {});
  }
  clone(rng) {
    return new MediaTrackSim({
      id: randomId(rng, 12),
      kind: this.kind,
      label: this.label,
      enabled: this.enabled,
      width: this.width,
      height: this.height,
      fps: this.fps,
      layers: this.layers,
      codec: this.codec,
    });
  }
}

class Transceiver {
  constructor(peer, options) {
    this.peer = peer;
    this.mid = String(options.mid);
    this.kind = options.kind;
    this.direction = options.direction || 'sendrecv';
    this.currentDirection = null;
    this.senderTrack = options.track || null;
    this.receiverTrack = null;
    this.codecs = options.codecs || defaultCodecsFor(options.kind);
    this.layers = options.layers || (options.kind === 'video' && this.senderTrack ? makeSimulcastLayers(this.senderTrack.width, this.senderTrack.height) : null);
    this.sendAllLayers = options.sendAllLayers || false;
    this.ssrc = ssrcFromRng(peer.rng);
    this.rtxSsrc = ssrcFromRng(peer.rng);
    this.layerSsrcs = new Map();
    if (this.layers) {
      for (const layer of this.layers) this.layerSsrcs.set(layer.rid, layer.rid === 'f' ? this.ssrc : ssrcFromRng(peer.rng));
    }
    this.remoteSsrc = null;
    this.remoteRtxSsrc = null;
    this.negotiatedCodecs = null;
    this.extmap = null;
    this.sequenceNumber = peer.rng.nextInt(0, 65535);
    this.timestampOffset = peer.rng.nextUint32();
    this.frameIndex = 0;
    this.nextFrameAtMs = null;
    this.forceKeyframe = true;
    this.layerSelector = this.layers ? new LayerSelector(this.layers, { initialRid: 'h', switchUpHoldMs: 500 }) : null;
    this.receiverStatsBySsrc = new Map();
    this.senderStats = new RtpSenderStats(this.ssrc);
    this.jitterBySsrc = new Map();
    this.decodedFrames = 0;
    this.droppedFrames = 0;
    this.lastFrameAtMs = null;
    this.streamId = options.streamId || peer.streamId;
  }
  clockRate() {
    return this.kind === 'audio' ? 48000 : 90000;
  }
  payloadType() {
    const codecs = this.negotiatedCodecs || this.codecs;
    const primary = codecs.find((c) => c.name.toLowerCase() !== 'rtx' && c.name.toLowerCase() !== 'red' && c.name.toLowerCase() !== 'ulpfec');
    return primary ? primary.payloadType : this.kind === 'audio' ? 111 : 96;
  }
  canSend() {
    return this.senderTrack && this.senderTrack.enabled && this.senderTrack.readyState === 'live' && (this.currentDirection === 'sendrecv' || this.currentDirection === 'sendonly' || this.currentDirection === null);
  }
  canReceive() {
    return this.currentDirection === 'sendrecv' || this.currentDirection === 'recvonly' || this.currentDirection === null;
  }
  jitterFor(ssrc) {
    if (!this.jitterBySsrc.has(ssrc)) {
      this.jitterBySsrc.set(
        ssrc,
        new JitterBuffer({
          kind: this.kind,
          clockRate: this.clockRate(),
          minDelayMs: this.kind === 'audio' ? 10 : 20,
          maxDelayMs: this.kind === 'audio' ? 200 : 400,
          initialDelayMs: this.kind === 'audio' ? 40 : 80,
        }),
      );
    }
    return this.jitterBySsrc.get(ssrc);
  }
  receiverStatsFor(ssrc) {
    if (!this.receiverStatsBySsrc.has(ssrc)) {
      this.receiverStatsBySsrc.set(ssrc, new RtpReceiverStats(ssrc, this.clockRate()));
    }
    return this.receiverStatsBySsrc.get(ssrc);
  }
}

export class PeerConnectionSim extends Emitter {
  constructor(options = {}) {
    super();
    this.id = options.id || options.label || 'peer';
    this.rng = new DeterministicRng(options.seed ?? `peer-${this.id}`);
    this.label = options.label || this.id;
    this.localIp = options.localIp || '192.168.1.10';
    this.basePort = options.basePort || 50000;
    this.publicIp = options.publicIp || '203.0.113.10';
    this.nat = options.nat || new NatSim({ publicIp: this.publicIp, firstPort: this.basePort + 10000 });
    this.turnServer = options.turnServer || null;
    this.turnUsername = options.turnUsername || 'osaka';
    this.iceTransportPolicy = options.iceTransportPolicy || 'all';
    this.certificate = makeCertificate(this.rng.fork('cert'), this.id);
    this.iceUfrag = iceUfrag(this.rng);
    this.icePwd = icePassword(this.rng);
    this.sessionId = String(this.rng.nextUint32());
    this.sessionVersion = 0;
    this.streamId = randomId(this.rng, 16);
    this.signalingState = 'stable';
    this.iceConnectionState = 'new';
    this.connectionState = 'new';
    this.localDescription = null;
    this.remoteDescription = null;
    this.transceivers = [];
    this.nextMid = 0;
    this.link = null;
    this.nowMs = 0;
    this.iceAgent = null;
    this.iceRole = null;
    this.dtlsRole = null;
    this.dtls = null;
    this.srtpSend = null;
    this.srtpRecv = null;
    this.localCandidates = [];
    this.pendingRemoteCandidates = [];
    this.candidatesGatheredForUfrag = null;
    this.remoteFingerprint = null;
    this.remoteIceUfrag = null;
    this.remoteIcePwd = null;
    this.negotiationNeeded = false;
    this.congestion = new CongestionController({ initialBitrateBps: options.initialBitrateBps ?? 800000 });
    this.pacer = new Pacer({ rateBps: this.congestion.pacingRateBps() });
    this.statsCollector = new StatsCollector(this.id);
    this.sentPacketHistory = new Map();
    this.transportFeedbackQueue = [];
    this.lastTransportSeqSeen = null;
    this.feedbackPacketCount = 0;
    this.lastRtcpAtMs = 0;
    this.lastFeedbackAtMs = 0;
    this.lastNackCheckAtMs = 0;
    this.lastConsentAtMs = 0;
    this.outbox = [];
    this.closed = false;
    this.sctp = new SctpAssociation({
      role: options.sctpRole || 'client',
      rng: this.rng.fork('sctp'),
      localPort: 5000,
      remotePort: 5000,
      sendPacket: (packet) => this.sendSctpPacket(packet),
    });
    this.sctp.nowMs = 0;
    this.sctp.on('datachannel', (channel) => {
      this.emit('datachannel', channel);
      if (this.ondatachannel) this.ondatachannel({ channel });
    });
    this.dataChannelParity = options.dataChannelParity ?? 0;
    this.nextDataChannelId = this.dataChannelParity;
    this.applicationTransceiver = null;
    this.wireStats = { sent: 0, received: 0, bytesSent: 0, bytesReceived: 0, unknown: 0, authFailures: 0, replayDrops: 0 };
  }
  attachLink(link) {
    link.attach(this);
    return this;
  }
  sourceAddress() {
    const host = this.localCandidates.find((c) => c.type === 'host');
    return host ? { ip: host.ip, port: host.port } : { ip: this.localIp, port: this.basePort };
  }
  sendWire(buffer) {
    this.wireStats.sent++;
    this.wireStats.bytesSent += buffer.length;
    this.statsCollector.recordTransportSent(buffer.length);
    if (this.link) return this.link.send(this, buffer, this.nowMs, this.sourceAddress());
    this.outbox.push(Buffer.from(buffer));
    return true;
  }
  addTrack(track, options = {}) {
    const transceiver = new Transceiver(this, {
      mid: this.nextMid++,
      kind: track.kind,
      track,
      direction: options.direction || 'sendrecv',
      codecs: options.codecs,
      layers: options.layers,
      sendAllLayers: options.sendAllLayers,
    });
    this.transceivers.push(transceiver);
    this.markNegotiationNeeded();
    return { track, transceiver, sender: { track, transceiver } };
  }
  addTransceiver(kind, options = {}) {
    const transceiver = new Transceiver(this, {
      mid: this.nextMid++,
      kind,
      track: options.track || null,
      direction: options.direction || 'sendrecv',
      codecs: options.codecs,
      layers: options.layers,
    });
    this.transceivers.push(transceiver);
    this.markNegotiationNeeded();
    return transceiver;
  }
  removeTrack(sender) {
    const transceiver = sender.transceiver || this.transceivers.find((t) => t.senderTrack === sender.track);
    if (transceiver) {
      transceiver.senderTrack = null;
      transceiver.direction = 'recvonly';
      this.markNegotiationNeeded();
    }
  }
  markNegotiationNeeded() {
    if (this.localDescription || this.remoteDescription) {
      this.negotiationNeeded = true;
      this.emit('negotiationneeded', {});
      if (this.onnegotiationneeded) this.onnegotiationneeded({});
    }
  }
  ensureApplicationTransceiver() {
    if (this.applicationTransceiver) return this.applicationTransceiver;
    const transceiver = {
      mid: String(this.nextMid++),
      kind: 'application',
      direction: 'sendrecv',
      currentDirection: null,
      codecs: [],
      layers: null,
    };
    this.applicationTransceiver = transceiver;
    this.transceivers.push(transceiver);
    return transceiver;
  }
  createDataChannel(label, options = {}) {
    this.ensureApplicationTransceiver();
    const id = options.id ?? this.nextDataChannelId;
    if (options.id === undefined) this.nextDataChannelId += 2;
    if (this.sctp.channels.has(id)) throw new RangeError(`data channel id ${id} already exists`);
    const channel = new DataChannelSim(this.sctp, {
      id,
      label,
      protocol: options.protocol || '',
      ordered: options.ordered !== false,
      maxRetransmits: options.maxRetransmits,
      maxPacketLifeTime: options.maxPacketLifeTime,
    });
    channel.pendingOpen = true;
    this.sctp.channels.set(id, channel);
    if (this.sctp.state === 'established') {
      channel.pendingOpen = false;
      this.sctp.sendDcepOpen(channel);
    }
    this.markNegotiationNeeded();
    return channel;
  }
  getDataChannels() {
    return [...this.sctp.channels.values()];
  }
  buildLocalMedia() {
    return this.transceivers.map((transceiver) => {
      if (transceiver.kind === 'application') {
        return buildMediaSection({
          type: 'application',
          mid: transceiver.mid,
          fingerprint: this.certificate.fingerprint,
          iceUfrag: this.iceUfrag,
          icePwd: this.icePwd,
          setup: 'actpass',
          sctpPort: 5000,
          maxMessageSize: 262144,
        });
      }
      const ssrcs = [];
      const ssrcGroups = [];
      if (transceiver.senderTrack) {
        const cname = `${this.id}@net17`;
        const msid = `${this.streamId} ${transceiver.senderTrack.id}`;
        if (transceiver.layers && transceiver.sendAllLayers) {
          for (const layer of transceiver.layers) {
            const ssrc = transceiver.layerSsrcs.get(layer.rid);
            ssrcs.push({ ssrc, attribute: 'cname', value: cname });
            ssrcs.push({ ssrc, attribute: 'msid', value: msid });
          }
        } else {
          ssrcs.push({ ssrc: transceiver.ssrc, attribute: 'cname', value: cname });
          ssrcs.push({ ssrc: transceiver.ssrc, attribute: 'msid', value: msid });
          ssrcs.push({ ssrc: transceiver.rtxSsrc, attribute: 'cname', value: cname });
          ssrcs.push({ ssrc: transceiver.rtxSsrc, attribute: 'msid', value: msid });
          ssrcGroups.push({ semantics: 'FID', ssrcs: [transceiver.ssrc, transceiver.rtxSsrc] });
        }
      }
      const rid =
        transceiver.layers && transceiver.kind === 'video'
          ? transceiver.layers.map((layer) => ({
              id: layer.rid,
              direction: 'send',
              restrictions: { 'max-width': layer.width, 'max-height': layer.height, 'max-fps': layer.fps, 'max-br': layer.maxBitrateBps },
            }))
          : [];
      const simulcast =
        rid.length > 1
          ? { send: [rid.map((r) => ({ rid: r.id, paused: false }))], recv: [] }
          : null;
      return buildMediaSection({
        type: transceiver.kind,
        mid: transceiver.mid,
        codecs: transceiver.codecs,
        direction: transceiver.direction,
        fingerprint: this.certificate.fingerprint,
        iceUfrag: this.iceUfrag,
        icePwd: this.icePwd,
        setup: 'actpass',
        msid: transceiver.senderTrack ? `${this.streamId} ${transceiver.senderTrack.id}` : null,
        ssrcs,
        ssrcGroups,
        rid,
        simulcast,
        bandwidthKbps: transceiver.kind === 'video' ? 2500 : 128,
      });
    });
  }
  createOffer(options = {}) {
    if (this.closed) throw new Error('peer connection closed');
    if (options.iceRestart) {
      this.iceUfrag = iceUfrag(this.rng);
      this.icePwd = icePassword(this.rng);
      this.candidatesGatheredForUfrag = null;
      this.localCandidates = [];
      this.iceAgent = null;
      this.iceConnectionState = 'new';
    }
    this.iceRole = 'controlling';
    if (this.dataChannelParity === 1 && this.sctp.channels.size === 0) {
      this.dataChannelParity = 0;
      this.nextDataChannelId = 0;
    }
    this.sessionVersion++;
    const sdp = buildOfferSdp({
      sessionId: this.sessionId,
      sessionVersion: this.sessionVersion,
      streamId: this.streamId,
      media: this.buildLocalMedia(),
    });
    return { type: 'offer', sdp };
  }
  createAnswer() {
    if (this.closed) throw new Error('peer connection closed');
    if (!this.remoteDescription || this.remoteDescription.type !== 'offer') {
      throw new Error('createAnswer requires a remote offer');
    }
    this.iceRole = 'controlled';
    this.dtlsRole = 'server';
    this.sessionVersion++;
    const sdp = buildAnswerSdp(this.remoteDescription.sdp, {
      sessionId: this.sessionId,
      sessionVersion: this.sessionVersion,
      streamId: this.streamId,
      media: this.buildLocalMedia(),
      fingerprint: this.certificate.fingerprint,
      iceUfrag: this.iceUfrag,
      icePwd: this.icePwd,
      dtlsRole: 'server',
    });
    return { type: 'answer', sdp };
  }
  gatherLocalCandidates() {
    if (this.candidatesGatheredForUfrag === this.iceUfrag) return this.localCandidates;
    this.localCandidates = gatherCandidates({
      interfaces: [{ ip: this.localIp, name: 'wlan0' }],
      basePort: this.basePort,
      nat: this.nat,
      stunServers: [{ ip: '198.51.100.5', port: 3478 }],
      turnServer: this.turnServer,
      turnUsername: this.turnUsername,
      ufrag: this.iceUfrag,
      iceTransportPolicy: this.iceTransportPolicy,
      nowMs: this.nowMs,
    });
    this.candidatesGatheredForUfrag = this.iceUfrag;
    if (this.iceAgent) {
      for (const candidate of this.localCandidates) this.iceAgent.addLocalCandidate(candidate);
    }
    return this.localCandidates;
  }
  emitIceCandidates() {
    const candidates = this.gatherLocalCandidates();
    const firstMid = this.transceivers.length ? String(this.transceivers[0].mid) : '0';
    for (const candidate of candidates) {
      const init = {
        candidate: `candidate:${formatCandidate(candidate)}`,
        sdpMid: firstMid,
        sdpMLineIndex: 0,
        usernameFragment: this.iceUfrag,
      };
      this.emit('icecandidate', init);
      if (this.onicecandidate) this.onicecandidate({ candidate: init });
    }
    const end = { candidate: null, sdpMid: firstMid, sdpMLineIndex: 0, usernameFragment: this.iceUfrag };
    this.emit('icecandidate', end);
    if (this.onicecandidate) this.onicecandidate({ candidate: null });
  }
  setLocalDescription(description) {
    const validation = validateSdp(description.sdp);
    if (!validation.valid) throw new Error(`invalid local SDP: ${validation.errors.join('; ')}`);
    if (description.type === 'offer') {
      if (this.signalingState !== 'stable' && this.signalingState !== 'have-local-offer') {
        throw new Error(`cannot set local offer in state ${this.signalingState}`);
      }
      this.signalingState = 'have-local-offer';
    } else if (description.type === 'answer') {
      if (this.signalingState !== 'have-remote-offer') {
        throw new Error(`cannot set local answer in state ${this.signalingState}`);
      }
      this.signalingState = 'stable';
      this.negotiationNeeded = false;
    } else if (description.type === 'rollback') {
      this.signalingState = 'stable';
      this.localDescription = null;
      return;
    }
    this.localDescription = description;
    this.applyLocalDescription(validation.session);
    this.emitIceCandidates();
    this.maybeStartIce();
  }
  applyLocalDescription(session) {
    for (const media of session.media) {
      const transceiver = this.transceivers.find((t) => String(t.mid) === String(media.mid));
      if (!transceiver) continue;
      transceiver.currentDirection = media.direction;
      if (media.codecs.length) transceiver.negotiatedCodecs = media.codecs;
      transceiver.extmap = media.extmap;
      for (const codec of media.codecs) this.statsCollector.registerCodec(media.mid, { ...codec, kind: media.type });
    }
  }
  setRemoteDescription(description) {
    const validation = validateSdp(description.sdp);
    if (!validation.valid) throw new Error(`invalid remote SDP: ${validation.errors.join('; ')}`);
    if (description.type === 'offer') {
      if (this.signalingState !== 'stable' && this.signalingState !== 'have-remote-offer') {
        throw new Error(`cannot set remote offer in state ${this.signalingState}`);
      }
      this.signalingState = 'have-remote-offer';
      this.iceRole = 'controlled';
      if (this.sctp.channels.size === 0 && this.dataChannelParity === 0) {
        this.dataChannelParity = 1;
        this.nextDataChannelId = 1;
      }
    } else if (description.type === 'answer') {
      if (this.signalingState !== 'have-local-offer') {
        throw new Error(`cannot set remote answer in state ${this.signalingState}`);
      }
      this.signalingState = 'stable';
      this.negotiationNeeded = false;
      this.iceRole = 'controlling';
    }
    const previousRemoteUfrag = this.remoteIceUfrag;
    this.remoteDescription = description;
    const session = validation.session;
    const firstMedia = session.media.find((m) => m.port !== 0) || session.media[0];
    if (firstMedia) {
      this.remoteFingerprint = firstMedia.fingerprint;
      if (description.type === 'offer' && firstMedia.iceUfrag && firstMedia.iceUfrag !== previousRemoteUfrag && previousRemoteUfrag !== null) {
        this.iceUfrag = iceUfrag(this.rng);
        this.icePwd = icePassword(this.rng);
        this.candidatesGatheredForUfrag = null;
        this.localCandidates = [];
        this.iceAgent = null;
        this.iceConnectionState = 'new';
      }
      this.remoteIceUfrag = firstMedia.iceUfrag;
      this.remoteIcePwd = firstMedia.icePwd;
      if (firstMedia.setup === 'active') this.dtlsRole = 'server';
      else if (firstMedia.setup === 'passive') this.dtlsRole = 'client';
      else if (firstMedia.setup === 'actpass') this.dtlsRole = 'server';
    }
    for (const media of session.media) {
      let transceiver = this.transceivers.find((t) => String(t.mid) === String(media.mid));
      if (!transceiver) {
        if (media.type === 'application') {
          transceiver = { mid: String(media.mid), kind: 'application', direction: 'sendrecv', currentDirection: 'sendrecv', codecs: [], layers: null };
          this.applicationTransceiver = transceiver;
          this.transceivers.push(transceiver);
          if (Number(media.mid) >= this.nextMid) this.nextMid = Number(media.mid) + 1;
          continue;
        }
        transceiver = new Transceiver(this, {
          mid: media.mid,
          kind: media.type,
          direction: media.direction === 'sendonly' ? 'recvonly' : media.direction === 'recvonly' ? 'sendonly' : media.direction,
          codecs: defaultCodecsFor(media.type),
        });
        transceiver.receiverTrack = new MediaTrackSim({
          id: media.msid ? media.msid.split(' ')[1] || randomId(this.rng, 8) : randomId(this.rng, 8),
          kind: media.type,
        });
        this.transceivers.push(transceiver);
        if (Number(media.mid) >= this.nextMid) this.nextMid = Number(media.mid) + 1;
        this.emit('track', { track: transceiver.receiverTrack, transceiver });
        if (this.ontrack) this.ontrack({ track: transceiver.receiverTrack, transceiver });
      }
      if (media.codecs.length) transceiver.negotiatedCodecs = media.codecs;
      transceiver.extmap = media.extmap;
      const remoteSsrcs = [...new Set(media.ssrcs.map((s) => s.ssrc))];
      if (remoteSsrcs.length) {
        transceiver.remoteSsrc = remoteSsrcs[0];
        transceiver.remoteRtxSsrc = remoteSsrcs[1] || null;
      }
      if (media.port === 0) transceiver.currentDirection = 'inactive';
      for (const candidateLine of media.candidates) {
        this.addIceCandidate({ candidate: `candidate:${candidateLine}`, sdpMid: media.mid });
      }
      if (media.endOfCandidates) this.addIceCandidate(null);
    }
    this.maybeStartIce();
  }
  ensureIceAgent() {
    if (this.iceAgent) return this.iceAgent;
    this.iceAgent = new IceAgent({
      role: this.iceRole || 'controlled',
      localUfrag: this.iceUfrag,
      localPwd: this.icePwd,
      remoteUfrag: this.remoteIceUfrag,
      remotePwd: this.remoteIcePwd,
      tieBreaker: BigInt(this.rng.nextUint32()) << 32n | BigInt(this.rng.nextUint32()),
      rng: this.rng.fork('ice'),
      send: (packet) => this.sendWire(packet),
      onStateChange: (state) => this.onIceStateChange(state),
    });
    for (const candidate of this.gatherLocalCandidates()) this.iceAgent.addLocalCandidate(candidate);
    for (const candidate of this.pendingRemoteCandidates) this.iceAgent.addRemoteCandidate(candidate);
    this.pendingRemoteCandidates = [];
    return this.iceAgent;
  }
  addIceCandidate(init) {
    if (!init || !init.candidate) {
      if (this.iceAgent) this.iceAgent.endOfRemoteCandidates = true;
      return;
    }
    const candidate = parseCandidate(init.candidate);
    if (this.iceAgent) this.iceAgent.addRemoteCandidate(candidate);
    else this.pendingRemoteCandidates.push(candidate);
    if (this.localDescription && this.remoteDescription) {
      const agent = this.ensureIceAgent();
      if (agent.state === 'new') this.maybeStartIce();
      else if (agent.state === 'checking') agent.pumpChecks(this.nowMs, true);
    }
  }
  maybeStartIce() {
    if (!this.localDescription || !this.remoteDescription) return;
    if (this.iceConnectionState === 'connected' || this.iceConnectionState === 'completed') return;
    const agent = this.ensureIceAgent();
    agent.role = this.iceRole || agent.role;
    agent.setRemoteCredentials(this.remoteIceUfrag, this.remoteIcePwd);
    if (agent.localUfrag !== this.iceUfrag) {
      agent.localUfrag = this.iceUfrag;
      agent.localPwd = this.icePwd;
    }
    this.iceConnectionState = 'checking';
    this.connectionState = 'connecting';
    this.emitStateChanges();
    agent.start(this.nowMs);
  }
  onIceStateChange(state) {
    if (state === 'checking') this.iceConnectionState = 'checking';
    else if (state === 'connected') {
      this.iceConnectionState = 'connected';
      this.startDtls();
    } else if (state === 'completed') this.iceConnectionState = 'completed';
    else if (state === 'failed') {
      this.iceConnectionState = 'failed';
      this.connectionState = 'failed';
    } else if (state === 'closed') this.iceConnectionState = 'closed';
    this.statsCollector.transport.iceState = this.iceConnectionState;
    if (this.iceAgent && this.iceAgent.selectedPair) {
      this.statsCollector.setCandidatePair(this.iceAgent.selectedPair, this.iceAgent.localCandidates, this.iceAgent.remoteCandidates);
    }
    this.emitStateChanges();
  }
  emitStateChanges() {
    this.emit('iceconnectionstatechange', this.iceConnectionState);
    this.emit('connectionstatechange', this.connectionState);
    this.emit('signalingstatechange', this.signalingState);
    if (this.oniceconnectionstatechange) this.oniceconnectionstatechange({});
    if (this.onconnectionstatechange) this.onconnectionstatechange({});
  }
  startDtls() {
    if (this.dtls && (this.dtls.state === 'connected' || this.dtls.state.startsWith('waiting'))) {
      if (this.dtls.state === 'connected') {
        this.connectionState = 'connected';
        this.emitStateChanges();
      }
      return;
    }
    this.dtls = new DtlsEndpoint({
      role: this.dtlsRole || 'server',
      rng: this.rng.fork('dtls'),
      certificate: this.certificate,
      expectedRemoteFingerprint: this.remoteFingerprint,
      send: (packet) => this.sendWire(packet),
      onConnected: (exporter) => this.onDtlsConnected(exporter),
      onApplicationData: (data) => {
        try {
          this.sctp.handlePacket(data, this.nowMs);
        } catch (error) {
          this.emit('sctperror', error);
        }
      },
      onError: (error) => {
        this.connectionState = 'failed';
        this.emit('dtlserror', error);
        this.emitStateChanges();
      },
    });
    this.statsCollector.transport.dtlsState = 'connecting';
    this.dtls.start(this.nowMs);
  }
  onDtlsConnected(exporter) {
    const material = deriveSrtpMaterial(exporter, this.dtlsRole === 'client');
    this.srtpSend = new SrtpContext({ masterKey: material.sendKey, masterSalt: material.sendSalt });
    this.srtpRecv = new SrtpContext({ masterKey: material.recvKey, masterSalt: material.recvSalt });
    this.connectionState = 'connected';
    this.statsCollector.transport.dtlsState = 'connected';
    if (this.iceAgent) this.iceAgent.complete();
    this.sctp.nowMs = this.nowMs;
    if (this.dtlsRole === 'client' && this.sctp.state === 'closed') {
      this.sctp.connect(this.nowMs);
    }
    this.emitStateChanges();
    this.emit('connected', {});
  }
  sendSctpPacket(packet) {
    if (!this.dtls || this.dtls.state !== 'connected') return;
    this.dtls.sendApplicationData(packet);
  }
  restartIce() {
    return this.createOffer({ iceRestart: true });
  }
  receiveWire(buffer, sourceAddress, nowMs) {
    this.nowMs = nowMs;
    this.wireStats.received++;
    this.wireStats.bytesReceived += buffer.length;
    this.statsCollector.recordTransportReceived(buffer.length);
    const kind = demuxPacket(buffer);
    try {
      if (kind === 'stun' || isStunPacket(buffer)) {
        const agent = this.ensureIceAgent();
        if (this.remoteIceUfrag) agent.setRemoteCredentials(this.remoteIceUfrag, this.remoteIcePwd);
        agent.handlePacket(buffer, nowMs, sourceAddress);
      } else if (kind === 'dtls' || isDtlsPacket(buffer)) {
        if (!this.dtls) this.startDtls();
        if (this.dtls) this.dtls.handlePacket(buffer, nowMs, sourceAddress ? `${sourceAddress.ip}:${sourceAddress.port}` : '');
      } else if (kind === 'rtp') {
        this.receiveRtp(buffer, nowMs);
      } else if (kind === 'rtcp') {
        this.receiveRtcp(buffer, nowMs);
      } else {
        this.wireStats.unknown++;
      }
    } catch (error) {
      this.emit('wireerror', { error, kind });
    }
  }
  receiveRtp(buffer, nowMs) {
    if (!this.srtpRecv) return;
    let plain;
    try {
      plain = this.srtpRecv.unprotectRtp(buffer);
    } catch (error) {
      if (String(error.message).includes('replay')) this.wireStats.replayDrops++;
      else this.wireStats.authFailures++;
      return;
    }
    const packet = decodeRtpPacket(plain);
    const mid = extensionValue(packet, this.allExtmap(), 'mid');
    const rid = extensionValue(packet, this.allExtmap(), 'rid');
    const transportSeq = extensionValue(packet, this.allExtmap(), 'transport-cc');
    let transceiver = null;
    if (mid !== null) transceiver = this.transceivers.find((t) => String(t.mid) === String(mid) && t.kind !== 'application');
    if (!transceiver) {
      transceiver = this.transceivers.find(
        (t) => t.kind !== 'application' && (t.remoteSsrc === packet.ssrc || t.remoteRtxSsrc === packet.ssrc),
      );
    }
    if (!transceiver) transceiver = this.transceivers.find((t) => t.kind !== 'application' && t.payloadType() === packet.payloadType);
    if (!transceiver) return;
    if (!transceiver.receiverTrack) {
      transceiver.receiverTrack = new MediaTrackSim({ id: randomId(this.rng, 8), kind: transceiver.kind });
    }
    const receiverStats = transceiver.receiverStatsFor(packet.ssrc);
    receiverStats.onPacket(packet, nowMs);
    const meta = parseFramePayload(packet.payload);
    const jitter = transceiver.jitterFor(packet.ssrc);
    jitter.insert({ ...packet, rid, layerId: meta ? meta.layerId : 0 }, nowMs);
    if (transportSeq !== null && transportSeq !== undefined) {
      this.transportFeedbackQueue.push({ sequenceNumber: transportSeq, received: true, arrivalMs: nowMs });
    }
    const inbound = this.statsCollector.inboundRtp(transceiver.mid, packet.ssrc);
    inbound.kind = transceiver.kind;
    inbound.packetsReceived = receiverStats.received;
    inbound.bytesReceived = receiverStats.bytesReceived;
    inbound.packetsLost = receiverStats.cumulativeLost();
    inbound.jitter = receiverStats.jitter / transceiver.clockRate();
    inbound.rid = rid;
  }
  allExtmap() {
    for (const transceiver of this.transceivers) {
      if (transceiver.extmap && transceiver.extmap.length) return transceiver.extmap;
    }
    return [];
  }
  receiveRtcp(buffer, nowMs) {
    if (!this.srtpRecv) return;
    let plain;
    try {
      plain = this.srtpRecv.unprotectRtcp(buffer);
    } catch (error) {
      if (String(error.message).includes('replay')) this.wireStats.replayDrops++;
      else this.wireStats.authFailures++;
      return;
    }
    const packets = decodeRtcpCompound(plain);
    for (const packet of packets) {
      if (packet.type === 'sr') {
        const transceiver = this.transceivers.find((t) => t.kind !== 'application' && t.remoteSsrc === packet.ssrc);
        if (transceiver) transceiver.receiverStatsFor(packet.ssrc).onSenderReport(packet, nowMs);
      }
      if (packet.type === 'rr' || packet.type === 'sr') {
        for (const block of packet.reportBlocks || []) {
          this.statsCollector.remoteInbound.set(block.ssrc, {
            id: `remote-inbound-rtp-${block.ssrc}`,
            type: 'remote-inbound-rtp',
            ssrc: block.ssrc,
            packetsLost: block.cumulativeLost,
            fractionLost: block.fractionLost,
            jitter: block.jitter / 90000,
            roundTripTime: this.congestion.rtt.smoothedMs ? this.congestion.rtt.smoothedMs / 1000 : 0,
          });
          this.congestion.onLossReport(block.fractionLost, nowMs);
        }
      } else if (packet.type === 'pli' || packet.type === 'fir') {
        for (const transceiver of this.transceivers) {
          if (transceiver.kind === 'application') continue;
          if (transceiver.ssrc === packet.mediaSsrc || [...transceiver.layerSsrcs.values()].includes(packet.mediaSsrc)) {
            transceiver.forceKeyframe = true;
            const outbound = this.statsCollector.outboundRtp(transceiver.mid, transceiver.ssrc);
            if (packet.type === 'pli') outbound.pliCount++;
            else outbound.firCount++;
          }
        }
      } else if (packet.type === 'nack') {
        for (const seq of packet.lostSequenceNumbers) {
          const stored = this.sentPacketHistory.get(`${packet.mediaSsrc}:${seq}`);
          if (stored) {
            this.sendWire(stored);
            const transceiver = this.transceivers.find((t) => t.kind !== 'application' && t.ssrc === packet.mediaSsrc);
            if (transceiver) {
              const outbound = this.statsCollector.outboundRtp(transceiver.mid, transceiver.ssrc);
              outbound.retransmittedPacketsSent++;
              outbound.nackCount++;
            }
          }
        }
      } else if (packet.type === 'remb') {
        this.congestion.onRemb(packet.bitrateBps);
      } else if (packet.type === 'transport-cc') {
        this.congestion.onTransportFeedback(packet, nowMs);
        this.pacer.setRate(this.congestion.pacingRateBps());
      } else if (packet.type === 'bye') {
        this.emit('remotebye', packet);
      }
    }
  }
  sendRtcp(packets) {
    if (!this.srtpSend || this.connectionState !== 'connected') return false;
    const compound = Buffer.concat(packets);
    const protectedPacket = this.srtpSend.protectRtcp(compound);
    this.sendWire(protectedPacket);
    return true;
  }
  sendPeriodicRtcp(nowMs) {
    const packets = [];
    for (const transceiver of this.transceivers) {
      if (transceiver.kind === 'application') continue;
      if (transceiver.senderTrack) {
        packets.push(transceiver.senderStats.senderReport(nowMs, []));
      }
      const blocks = [];
      for (const stats of transceiver.receiverStatsBySsrc.values()) blocks.push(stats.reportBlock(nowMs));
      if (blocks.length) {
        packets.push(encodeReceiverReport({ ssrc: transceiver.ssrc, reportBlocks: blocks }));
      }
    }
    packets.push(encodeSdes({ ssrc: this.transceivers.find((t) => t.kind !== 'application')?.ssrc || 1, cname: `${this.id}@net17` }));
    if (packets.length > 1) this.sendRtcp(packets);
    this.lastRtcpAtMs = nowMs;
  }
  sendTransportFeedback(nowMs) {
    if (!this.transportFeedbackQueue.length) return;
    const received = this.transportFeedbackQueue.splice(0, this.transportFeedbackQueue.length);
    const bySeq = new Map(received.map((p) => [p.sequenceNumber, p]));
    const seqs = received.map((p) => p.sequenceNumber);
    const packets = [];
    let current = seqs[0];
    const last = seqs[seqs.length - 1];
    let guard = 0;
    while (guard++ < 1024) {
      const entry = bySeq.get(current);
      packets.push(entry || { sequenceNumber: current, received: false, arrivalMs: null });
      if (current === last) break;
      current = (current + 1) & 0xffff;
    }
    const senderSsrc = this.transceivers.find((t) => t.kind !== 'application')?.ssrc || 1;
    const mediaSsrc = this.transceivers.find((t) => t.kind !== 'application' && t.remoteSsrc)?.remoteSsrc || senderSsrc;
    this.sendRtcp([
      encodeTransportFeedback({
        senderSsrc,
        mediaSsrc,
        packets,
        referenceTimeMs: received[0].arrivalMs,
        feedbackPacketCount: this.feedbackPacketCount++ & 0xff,
      }),
    ]);
    this.lastFeedbackAtMs = nowMs;
  }
  sendNacks(nowMs) {
    for (const transceiver of this.transceivers) {
      if (transceiver.kind === 'application' || !transceiver.remoteSsrc) continue;
      for (const [ssrc, jitter] of transceiver.jitterBySsrc) {
        const missing = jitter.missingSequenceNumbers(nowMs);
        if (missing.length) {
          this.sendRtcp([encodeNack({ senderSsrc: transceiver.ssrc, mediaSsrc: ssrc, lostSequenceNumbers: missing })]);
          const inbound = this.statsCollector.inboundRtp(transceiver.mid, ssrc);
          inbound.nackCount += missing.length;
        }
        if (jitter.waitingForKeyframe) {
          this.sendRtcp([encodePli({ senderSsrc: transceiver.ssrc, mediaSsrc: ssrc })]);
          const inbound = this.statsCollector.inboundRtp(transceiver.mid, ssrc);
          inbound.pliCount++;
          jitter.waitingForKeyframe = false;
        }
      }
    }
    this.lastNackCheckAtMs = nowMs;
  }
  generateMedia(nowMs) {
    if (this.connectionState !== 'connected' || !this.srtpSend) return 0;
    let framesSent = 0;
    const sendable = this.transceivers.filter((t) => t.kind !== 'application' && t.canSend());
    const allocations = allocateBitrate(
      this.congestion.currentBitrateBps,
      sendable.map((t) => ({
        id: t.mid,
        priority: t.kind === 'audio' ? 3 : 1,
        minBitrateBps: t.kind === 'audio' ? 24000 : 100000,
        maxBitrateBps: t.kind === 'audio' ? 64000 : 4000000,
      })),
    );
    for (const transceiver of sendable) {
      const fps = transceiver.senderTrack.fps || (transceiver.kind === 'audio' ? 50 : 30);
      const frameIntervalMs = 1000 / fps;
      if (transceiver.nextFrameAtMs === null) transceiver.nextFrameAtMs = nowMs;
      while (nowMs >= transceiver.nextFrameAtMs) {
        const captureMs = transceiver.nextFrameAtMs;
        transceiver.nextFrameAtMs += frameIntervalMs;
        if (transceiver.nextFrameAtMs < nowMs - frameIntervalMs * 4) transceiver.nextFrameAtMs = nowMs + frameIntervalMs;
        this.sendFrame(transceiver, captureMs, allocations.get(transceiver.mid) || this.congestion.currentBitrateBps);
        framesSent++;
      }
    }
    return framesSent;
  }
  sendFrame(transceiver, captureMs, allocatedBps) {
    const track = transceiver.senderTrack;
    const fps = track.fps || 30;
    let layersToSend;
    if (transceiver.kind === 'audio' || !transceiver.layers) {
      layersToSend = [
        {
          rid: null,
          layerId: 0,
          spatialLayer: 0,
          temporalLayer: 0,
          width: 0,
          height: 0,
          fps,
          maxBitrateBps: allocatedBps,
          ssrc: transceiver.ssrc,
        },
      ];
    } else if (transceiver.sendAllLayers) {
      layersToSend = transceiver.layers
        .filter((layer) => !layer.paused)
        .map((layer) => ({ ...layer, ssrc: transceiver.layerSsrcs.get(layer.rid) }));
    } else {
      const selection = transceiver.layerSelector.select(allocatedBps, captureMs);
      const layer = selection.layer || transceiver.layers[0];
      if (selection.needsKeyframe) transceiver.forceKeyframe = true;
      layersToSend = [{ ...layer, ssrc: transceiver.ssrc }];
    }
    const keyframe =
      transceiver.kind === 'audio'
        ? false
        : isKeyframeDue(transceiver.frameIndex, fps, 5, transceiver.forceKeyframe);
    if (keyframe) transceiver.forceKeyframe = false;
    for (const layer of layersToSend) {
      const effectiveBitrate = Math.min(layer.maxBitrateBps, Math.max(30000, allocatedBps));
      const sizeBytes =
        transceiver.kind === 'audio'
          ? Math.max(40, Math.round(effectiveBitrate / 8 / fps))
          : frameSizeForBitrate(effectiveBitrate, layer.fps || fps, keyframe, this.rng);
      const data = makeFramePayload({
        frameId: transceiver.frameIndex,
        layerId: layer.layerId,
        keyframe,
        captureTimeMs: Math.round(captureMs),
        width: layer.width || track.width || 0,
        height: layer.height || track.height || 0,
        spatialLayer: layer.spatialLayer || 0,
        temporalLayer: temporalLayerForFrame(transceiver.frameIndex, 3),
        fps: layer.fps || fps,
        sizeBytes,
      });
      const timestamp = (Math.round((captureMs / 1000) * transceiver.clockRate()) + transceiver.timestampOffset) >>> 0;
      const mtu = 1200;
      const maxPayload = mtu - 40;
      let offset = 0;
      const extmap = transceiver.extmap || [];
      const extId = (kind) => {
        const uriByKind = {
          mid: 'urn:ietf:params:rtp-hdrext:sdes:mid',
          rid: 'urn:ietf:params:rtp-hdrext:sdes:rtp-stream-id',
          'abs-send-time': 'http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time',
          'transport-cc': 'http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01',
        };
        const entry = extmap.find((e) => e.uri === uriByKind[kind]);
        return entry ? entry.id : null;
      };
      while (offset < data.length) {
        const chunk = data.subarray(offset, offset + maxPayload);
        const last = offset + chunk.length >= data.length;
        const transportSeq = this.congestion.registerSentPacket(chunk.length + 40, captureMs);
        const extensions = [];
        const midId = extId('mid');
        if (midId) extensions.push({ id: midId, data: makeExtensionData('mid', transceiver.mid) });
        const ridId = extId('rid');
        if (ridId && layer.rid) extensions.push({ id: ridId, data: makeExtensionData('rid', layer.rid) });
        const absId = extId('abs-send-time');
        if (absId) extensions.push({ id: absId, data: makeExtensionData('abs-send-time', captureMs) });
        const twccId = extId('transport-cc');
        if (twccId) extensions.push({ id: twccId, data: makeExtensionData('transport-cc', transportSeq) });
        const sequenceNumber = transceiver.sequenceNumber;
        transceiver.sequenceNumber = (transceiver.sequenceNumber + 1) & 0xffff;
        const plain = encodeRtpPacket({
          payloadType: transceiver.payloadType(),
          sequenceNumber,
          timestamp,
          ssrc: layer.ssrc,
          marker: last,
          payload: chunk,
          extensions,
        });
        const protectedPacket = this.srtpSend.protectRtp(plain);
        this.sentPacketHistory.set(`${layer.ssrc}:${sequenceNumber}`, protectedPacket);
        if (this.sentPacketHistory.size > 2048) {
          const oldest = this.sentPacketHistory.keys().next().value;
          this.sentPacketHistory.delete(oldest);
        }
        transceiver.senderStats.onPacket(plain, timestamp);
        this.sendWire(protectedPacket);
        offset += chunk.length;
      }
      const outbound = this.statsCollector.outboundRtp(transceiver.mid, layer.ssrc);
      outbound.kind = transceiver.kind;
      outbound.packetsSent = transceiver.senderStats.packetsSent;
      outbound.bytesSent = transceiver.senderStats.bytesSent;
      outbound.framesSent++;
      outbound.framesEncoded++;
      if (keyframe) outbound.keyFramesEncoded++;
      outbound.targetBitrate = Math.round(this.congestion.currentBitrateBps);
      outbound.rid = layer.rid;
      outbound.frameWidth = layer.width || track.width || 0;
      outbound.frameHeight = layer.height || track.height || 0;
      outbound.framesPerSecond = layer.fps || fps;
    }
    transceiver.frameIndex++;
  }
  releaseJitterFrames(nowMs) {
    let releasedCount = 0;
    for (const transceiver of this.transceivers) {
      if (transceiver.kind === 'application') continue;
      for (const [ssrc, jitter] of transceiver.jitterBySsrc) {
        const released = jitter.releaseDue(nowMs);
        for (const frame of released) {
          if (frame.dropped) {
            transceiver.droppedFrames++;
            const inbound = this.statsCollector.inboundRtp(transceiver.mid, ssrc);
            inbound.framesDropped++;
            continue;
          }
          transceiver.decodedFrames++;
          transceiver.lastFrameAtMs = nowMs;
          releasedCount++;
          const inbound = this.statsCollector.inboundRtp(transceiver.mid, ssrc);
          inbound.framesDecoded++;
          inbound.framesReceived++;
          if (frame.keyframe) inbound.keyFramesDecoded++;
          inbound.jitterBufferDelay += frame.playoutDelayMs / 1000;
          inbound.jitterBufferEmittedCount++;
          if (frame.meta) {
            inbound.frameWidth = frame.meta.width;
            inbound.frameHeight = frame.meta.height;
            inbound.framesPerSecond = frame.meta.fps;
          }
          this.statsCollector.frameTimeHistogram.record(frame.playoutDelayMs);
          this.statsCollector.jitterHistogram.record(jitter.jitterEwma.get());
          const event = {
            transceiver,
            track: transceiver.receiverTrack,
            mid: transceiver.mid,
            kind: transceiver.kind,
            frame,
            meta: frame.meta,
            rid: frame.rid,
            ssrc,
          };
          this.emit('frame', event);
          if (this.onframe) this.onframe(event);
        }
      }
    }
    return releasedCount;
  }
  tick(nowMs) {
    this.nowMs = nowMs;
    this.sctp.nowMs = nowMs;
    if (this.closed) return;
    if (this.iceAgent && (this.iceAgent.state === 'checking' || this.iceAgent.state === 'new')) {
      this.iceAgent.pumpChecks(nowMs);
    }
    if (this.iceAgent && this.iceAgent.selectedPair && nowMs - this.lastConsentAtMs > 5000) {
      this.lastConsentAtMs = nowMs;
      this.iceAgent.sendConsentCheck(nowMs);
    }
    if (this.dtls) this.dtls.tick(nowMs);
    if (this.sctp.state !== 'closed') this.sctp.tick(nowMs);
    this.generateMedia(nowMs);
    this.releaseJitterFrames(nowMs);
    if (this.connectionState === 'connected') {
      if (nowMs - this.lastFeedbackAtMs >= 100) this.sendTransportFeedback(nowMs);
      if (nowMs - this.lastNackCheckAtMs >= 50) this.sendNacks(nowMs);
      if (nowMs - this.lastRtcpAtMs >= 1000) this.sendPeriodicRtcp(nowMs);
    }
  }
  getTransceivers() {
    return [...this.transceivers];
  }
  getSenders() {
    return this.transceivers.filter((t) => t.kind !== 'application').map((t) => ({ track: t.senderTrack, transceiver: t }));
  }
  getReceivers() {
    return this.transceivers.filter((t) => t.kind !== 'application').map((t) => ({ track: t.receiverTrack, transceiver: t }));
  }
  async getStats() {
    for (const channel of this.sctp.channels.values()) this.statsCollector.updateDataChannel(channel);
    if (this.iceAgent && this.iceAgent.selectedPair) {
      this.statsCollector.setCandidatePair(this.iceAgent.selectedPair, this.iceAgent.localCandidates, this.iceAgent.remoteCandidates);
    }
    this.statsCollector.transport.dtlsState = this.dtls ? this.dtls.state : 'new';
    this.statsCollector.transport.iceState = this.iceConnectionState;
    return this.statsCollector.getStats(this.nowMs);
  }
  quality() {
    return this.statsCollector.qualitySummary(this.nowMs);
  }
  snapshot() {
    return {
      id: this.id,
      signalingState: this.signalingState,
      iceConnectionState: this.iceConnectionState,
      connectionState: this.connectionState,
      dtlsState: this.dtls ? this.dtls.state : 'new',
      dtlsRole: this.dtlsRole,
      ice: this.iceAgent ? this.iceAgent.stats() : null,
      congestion: this.congestion.snapshot(),
      sctp: this.sctp.snapshot(),
      transceivers: this.transceivers.map((t) => ({
        mid: t.mid,
        kind: t.kind,
        direction: t.direction,
        currentDirection: t.currentDirection,
        decodedFrames: t.decodedFrames || 0,
        droppedFrames: t.droppedFrames || 0,
      })),
      wire: { ...this.wireStats },
    };
  }
  close() {
    if (this.closed) return;
    if (this.connectionState === 'connected') {
      const ssrc = this.transceivers.find((t) => t.kind !== 'application')?.ssrc || 1;
      this.sendRtcp([encodeBye({ ssrcs: [ssrc], reason: 'closed' })]);
      this.sctp.shutdown();
    }
    this.closed = true;
    this.signalingState = 'closed';
    this.iceConnectionState = 'closed';
    this.connectionState = 'closed';
    if (this.iceAgent) this.iceAgent.close();
    if (this.dtls) this.dtls.close();
    for (const channel of this.sctp.channels.values()) channel.close();
    this.emitStateChanges();
  }
}

export { estimateMos, clamp };
