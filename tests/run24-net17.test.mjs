import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  DeterministicRng,
  VirtualClock,
  ByteWriter,
  ByteReader,
  crc32,
  crc32c,
  parseIp,
  formatIp,
  isPrivateIp,
  parseSdp,
  generateSdp,
  validateSdp,
  buildMediaSection,
  buildOfferSdp,
  buildAnswerSdp,
  defaultCodecsFor,
  negotiateCodecs,
  codecFromCatalog,
  summarizeSdp,
  encodeStunMessage,
  decodeStunMessage,
  isStunPacket,
  STUN_METHOD,
  STUN_CLASS,
  parseCandidate,
  formatCandidate,
  makeCandidate,
  candidatePriority,
  pairPriority,
  gatherCandidates,
  NatSim,
  StunServerSim,
  TurnServerSim,
  IceAgent,
  makeCertificate,
  DtlsEndpoint,
  fingerprintMatches,
  deriveSrtpMaterial,
  SrtpContext,
  demuxPacket,
  encodeRtpPacket,
  decodeRtpPacket,
  makeExtensionData,
  parseExtensionData,
  packetizeFrame,
  encodeSenderReport,
  encodeReceiverReport,
  encodeSdes,
  encodeBye,
  encodeNack,
  encodePli,
  encodeFir,
  encodeRemb,
  encodeTransportFeedback,
  decodeRtcpCompound,
  RtpReceiverStats,
  seqDiff,
  JitterBuffer,
  makeFramePayload,
  parseFramePayload,
  verifyFramePayload,
  CongestionController,
  DelayBasedController,
  Pacer,
  allocateBitrate,
  makeSimulcastLayers,
  makeSvcLayers,
  validateLayerGraph,
  LayerSelector,
  DynacastController,
  encodeDependencyDescriptor,
  decodeDependencyDescriptor,
  encodeSctpPacket,
  decodeSctpPacket,
  SCTP_CHUNK,
  encodeDcepOpen,
  decodeDcep,
  SctpAssociation,
  StatsCollector,
  estimateMos,
  Histogram,
  createPeerPair,
  runSimulatedCall,
  MediaTrackSim,
  NetworkSim,
} from '../src/net17/index.mjs';

describe('rng and bytes foundations', () => {
  test('deterministic rng is reproducible and bounded', () => {
    const a = new DeterministicRng(42);
    const b = new DeterministicRng(42);
    for (let i = 0; i < 100; i++) assert.equal(a.nextUint32(), b.nextUint32());
    const rng = new DeterministicRng('osaka');
    for (let i = 0; i < 200; i++) {
      const value = rng.nextInt(3, 7);
      assert.ok(value >= 3 && value <= 7);
    }
    assert.equal(rng.nextBytes(17).length, 17);
    assert.deepEqual(new DeterministicRng(1).shuffle([1, 2, 3, 4]), new DeterministicRng(1).shuffle([1, 2, 3, 4]));
  });

  test('virtual clock fires timers in order', () => {
    const clock = new VirtualClock(100);
    const fired = [];
    clock.setTimeout(() => fired.push('late'), 50);
    clock.setTimeout(() => fired.push('early'), 10);
    const interval = clock.setInterval(() => fired.push('tick'), 20);
    clock.advance(55);
    assert.deepEqual(fired, ['early', 'tick', 'tick', 'late']);
    clock.clearTimer(interval);
    clock.advance(100);
    assert.equal(fired.length, 4);
  });

  test('byte writer/reader roundtrip and crc known values', () => {
    const writer = new ByteWriter();
    writer.u8(7).u16(0xbeef).u24(0x123456).u32(0xdeadbeef).u48(0x112233445566n).varuint(300n).string('paw');
    const reader = new ByteReader(writer.toBuffer());
    assert.equal(reader.u8(), 7);
    assert.equal(reader.u16(), 0xbeef);
    assert.equal(reader.u24(), 0x123456);
    assert.equal(reader.u32(), 0xdeadbeef);
    assert.equal(reader.u48(), 0x112233445566n);
    assert.equal(reader.varuint(), 300n);
    assert.equal(reader.string(3), 'paw');
    assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
    assert.equal(crc32c(Buffer.from('123456789')), 0xe3069283);
  });

  test('ip parsing ipv4/ipv6 and private detection', () => {
    assert.equal(parseIp('192.168.0.1').text, '192.168.0.1');
    assert.equal(formatIp(parseIp('2001:db8::1').bytes), '2001:db8::1');
    assert.equal(formatIp(parseIp('::ffff:192.0.2.1').bytes), '::ffff:c000:201');
    assert.ok(isPrivateIp('10.0.0.5'));
    assert.ok(isPrivateIp('172.16.3.4'));
    assert.ok(!isPrivateIp('203.0.113.9'));
    assert.throws(() => parseIp('999.1.1.1'));
  });
});

describe('sdp offer/answer', () => {
  function sampleOffer() {
    const rng = new DeterministicRng(7);
    const cert = makeCertificate(rng, 'alice');
    const media = [
      buildMediaSection({
        type: 'video',
        mid: '0',
        codecs: defaultCodecsFor('video'),
        fingerprint: cert.fingerprint,
        iceUfrag: 'abcd',
        icePwd: 'abcdefghijklmnopqrstuv',
        msid: 'stream1 track1',
        ssrcs: [{ ssrc: 1111, attribute: 'cname', value: 'alice@net17' }],
        rid: [
          { id: 'q', direction: 'send', restrictions: { 'max-width': 320 } },
          { id: 'f', direction: 'send', restrictions: { 'max-width': 1280 } },
        ],
        simulcast: { send: [[{ rid: 'q', paused: false }, { rid: 'f', paused: false }]], recv: [] },
      }),
      buildMediaSection({
        type: 'application',
        mid: '1',
        fingerprint: cert.fingerprint,
        iceUfrag: 'abcd',
        icePwd: 'abcdefghijklmnopqrstuv',
      }),
    ];
    return { cert, sdp: buildOfferSdp({ sessionId: '12345', sessionVersion: 2, streamId: 'stream1', media }) };
  }

  test('parse/generate roundtrip keeps codecs, rid, simulcast, fingerprint', () => {
    const { sdp } = sampleOffer();
    const parsed = parseSdp(sdp);
    assert.equal(parsed.media.length, 2);
    assert.equal(parsed.media[0].codecs[0].name, 'VP8');
    assert.deepEqual(parsed.media[0].rid.map((r) => r.id), ['q', 'f']);
    assert.equal(parsed.media[0].simulcast.send[0].length, 2);
    assert.equal(parsed.media[1].sctpPort, 5000);
    const regenerated = generateSdp(parsed);
    const reparsed = parseSdp(regenerated);
    assert.equal(reparsed.media[0].iceUfrag, 'abcd');
    assert.equal(reparsed.media[0].fingerprint, parsed.media[0].fingerprint);
    assert.ok(validateSdp(sdp).valid);
    const summary = summarizeSdp(sdp);
    assert.deepEqual(summary.bundleMids, ['0', '1']);
  });

  test('answer negotiates codec intersection and dtls setup', () => {
    const { sdp, cert } = sampleOffer();
    const answer = buildAnswerSdp(sdp, {
      sessionId: '999',
      sessionVersion: 0,
      media: [
        buildMediaSection({
          type: 'video',
          mid: '0',
          codecs: [codecFromCatalog('VP9'), codecFromCatalog('VP8')],
          fingerprint: cert.fingerprint,
          iceUfrag: 'wxyz',
          icePwd: '1234567890123456789012',
        }),
        buildMediaSection({
          type: 'application',
          mid: '1',
          fingerprint: cert.fingerprint,
          iceUfrag: 'wxyz',
          icePwd: '1234567890123456789012',
        }),
      ],
      fingerprint: cert.fingerprint,
      iceUfrag: 'wxyz',
      icePwd: '1234567890123456789012',
      dtlsRole: 'server',
    });
    const parsed = parseSdp(answer);
    assert.deepEqual(parsed.media[0].codecs.map((c) => c.name), ['VP8', 'rtx', 'VP9']);
    assert.equal(parsed.media[0].setup, 'passive');
    assert.ok(validateSdp(answer).valid);
  });

  test('codec negotiation respects h264 profile and rtx apt', () => {
    const offered = [
      { ...codecFromCatalog('H264', 102), fmtp: 'packetization-mode=1;profile-level-id=42001f' },
      { ...codecFromCatalog('rtx', 103), fmtp: 'apt=102' },
      codecFromCatalog('VP8', 96),
    ];
    const local = [
      { ...codecFromCatalog('H264', 120), fmtp: 'packetization-mode=1;profile-level-id=640032' },
      codecFromCatalog('VP8', 97),
    ];
    const accepted = negotiateCodecs(offered, local);
    assert.deepEqual(accepted.map((c) => c.name), ['VP8']);
  });

  test('validation catches missing ice credentials and duplicate mids', () => {
    const bad = 'v=0\r\no=- 1 0 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\na=rtpmap:96 VP8/90000\r\n';
    const result = validateSdp(bad);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.includes('ice-ufrag')));
    assert.ok(result.errors.some((e) => e.includes('fingerprint')));
  });
});

describe('ice stun turn', () => {
  test('stun binding integrity and fingerprint verify, tamper fails', () => {
    const rng = new DeterministicRng(3);
    const packet = encodeStunMessage({
      method: STUN_METHOD.BINDING,
      messageClass: STUN_CLASS.REQUEST,
      transactionId: rng.nextBytes(12),
      username: 'remote:local',
      priority: 12345,
      iceControlling: 99n,
      useCandidate: true,
      integrityKey: 'secret-password-123456',
    });
    assert.ok(isStunPacket(packet));
    const decoded = decodeStunMessage(packet, { integrityKey: 'secret-password-123456' });
    assert.equal(decoded.username, 'remote:local');
    assert.equal(decoded.useCandidate, true);
    assert.equal(decoded.integrityValid, true);
    assert.equal(decoded.fingerprintValid, true);
    const tampered = Buffer.from(packet);
    tampered[24] ^= 0xff;
    const bad = decodeStunMessage(tampered, { integrityKey: 'secret-password-123456' });
    assert.equal(bad.integrityValid, false);
  });

  test('xor mapped address roundtrip through stun server', () => {
    const server = new StunServerSim({});
    const rng = new DeterministicRng(4);
    const request = encodeStunMessage({
      transactionId: rng.nextBytes(12),
      username: 'a:b',
      integrityKey: 'pw',
    });
    const response = server.handleBindingRequest(request, { ip: '203.0.113.77', port: 62000 });
    const decoded = decodeStunMessage(response);
    assert.deepEqual(decoded.xorMappedAddress, { ip: '203.0.113.77', port: 62000, family: 4 });
  });

  test('candidate format/parse and priority ordering', () => {
    const host = makeCandidate({ type: 'host', ip: '192.168.1.10', port: 50000, ufrag: 'abcd' });
    const relay = makeCandidate({ type: 'relay', ip: '198.51.100.20', port: 50010, relatedAddress: '198.51.100.20', relatedPort: 3478 });
    assert.ok(host.priority > relay.priority);
    assert.equal(candidatePriority('host'), (126 << 24) | (65535 << 8) | 255);
    const parsed = parseCandidate(`candidate:${formatCandidate(host)}`);
    assert.equal(parsed.ip, '192.168.1.10');
    assert.equal(parsed.ufrag, 'abcd');
    assert.ok(pairPriority(100, 50) > pairPriority(50, 100));
  });

  test('gathering produces host srflx relay, relay-only policy filters', () => {
    const turn = new TurnServerSim({});
    const candidates = gatherCandidates({
      interfaces: [{ ip: '192.168.1.10' }],
      basePort: 50000,
      nat: new NatSim({ publicIp: '203.0.113.10' }),
      stunServers: [{ ip: '198.51.100.5', port: 3478 }],
      turnServer: turn,
      turnUsername: 'osaka',
      ufrag: 'abcd',
    });
    assert.deepEqual(candidates.map((c) => c.type), ['host', 'srflx', 'relay']);
    const relayOnly = gatherCandidates({
      interfaces: [{ ip: '192.168.1.10' }],
      turnServer: turn,
      turnUsername: 'osaka',
      iceTransportPolicy: 'relay',
    });
    assert.deepEqual(relayOnly.map((c) => c.type), ['relay']);
  });

  test('turn allocate permission channel relay and expiry', () => {
    const turn = new TurnServerSim({});
    const bad = turn.allocate('nobody');
    assert.equal(bad.error.code, 401);
    const { relayedAddress } = turn.allocate('osaka', 60, 0);
    assert.equal(turn.relayData(relayedAddress, { ip: '203.0.113.1', port: 9 }, Buffer.from('x'), 0).error, 'no permission for peer');
    turn.createPermission(relayedAddress, { ip: '203.0.113.1', port: 9 });
    assert.ok(turn.relayData(relayedAddress, { ip: '203.0.113.1', port: 9 }, Buffer.from('hello'), 0).ok);
    const { channelNumber } = turn.channelBind(relayedAddress, { ip: '203.0.113.1', port: 9 });
    const channelData = turn.encodeChannelData(channelNumber, Buffer.from('paw'));
    assert.equal(turn.decodeChannelData(channelData).data.toString(), 'paw');
    assert.equal(turn.expireAllocations(61000), 1);
  });

  test('two ice agents nominate a pair over in-memory wire', () => {
    const queue = [];
    const makeAgent = (role, localUfrag, localPwd, remoteUfrag, remotePwd, ip, port) =>
      new IceAgent({
        role,
        localUfrag,
        localPwd,
        remoteUfrag,
        remotePwd,
        tieBreaker: role === 'controlling' ? 100n : 50n,
        rng: new DeterministicRng(role),
        send: (packet) => queue.push({ from: role, packet, source: { ip, port } }),
      });
    const controlling = makeAgent('controlling', 'aaaa', 'password-aaaaaaaaaaaaaa', 'bbbb', 'password-bbbbbbbbbbbbbb', '192.168.1.10', 50000);
    const controlled = makeAgent('controlled', 'bbbb', 'password-bbbbbbbbbbbbbb', 'aaaa', 'password-aaaaaaaaaaaaaa', '192.168.1.11', 51000);
    controlling.addLocalCandidate(makeCandidate({ type: 'host', ip: '192.168.1.10', port: 50000 }));
    controlling.addRemoteCandidate(makeCandidate({ type: 'host', ip: '192.168.1.11', port: 51000 }));
    controlled.addLocalCandidate(makeCandidate({ type: 'host', ip: '192.168.1.11', port: 51000 }));
    controlled.addRemoteCandidate(makeCandidate({ type: 'host', ip: '192.168.1.10', port: 50000 }));
    controlling.start(0);
    controlled.start(0);
    let now = 0;
    while (queue.length && now < 5000) {
      now += 5;
      const batch = queue.splice(0, queue.length);
      for (const entry of batch) {
        const target = entry.from === 'controlling' ? controlled : controlling;
        target.handlePacket(entry.packet, now, entry.source);
      }
    }
    assert.equal(controlling.state, 'connected');
    assert.equal(controlled.state, 'connected');
    assert.equal(controlling.selectedPair.local.type, 'host');
    assert.ok(controlling.consentFresh(now));
  });
});

describe('dtls and srtp', () => {
  function dtlsPair(expectedFingerprintOverride) {
    const rng = new DeterministicRng(11);
    const clientCert = makeCertificate(rng.fork('c'), 'client');
    const serverCert = makeCertificate(rng.fork('s'), 'server');
    const queue = [];
    const received = { client: [], server: [] };
    const client = new DtlsEndpoint({
      role: 'client',
      rng: rng.fork('client'),
      certificate: clientCert,
      expectedRemoteFingerprint: expectedFingerprintOverride || serverCert.fingerprint,
      send: (packet) => queue.push({ to: 'server', packet }),
      onApplicationData: (data) => received.client.push(data.toString()),
    });
    const server = new DtlsEndpoint({
      role: 'server',
      rng: rng.fork('server'),
      certificate: serverCert,
      expectedRemoteFingerprint: clientCert.fingerprint,
      send: (packet) => queue.push({ to: 'client', packet }),
      onApplicationData: (data) => received.server.push(data.toString()),
    });
    return { client, server, queue, received, clientCert, serverCert };
  }

  test('handshake with cookie, fingerprint, app data both ways', () => {
    const { client, server, queue, received } = dtlsPair();
    server.start(0);
    client.start(0);
    let now = 0;
    while (queue.length && now < 5000) {
      now += 5;
      for (const entry of queue.splice(0, queue.length)) {
        (entry.to === 'server' ? server : client).handlePacket(entry.packet, now, '192.168.1.10:50000');
      }
    }
    assert.equal(client.state, 'connected');
    assert.equal(server.state, 'connected');
    assert.ok(client.srtpExporter.equals(server.srtpExporter));
    client.sendApplicationData(Buffer.from('hello dtls'));
    server.sendApplicationData(Buffer.from('hello back'));
    while (queue.length) {
      for (const entry of queue.splice(0, queue.length)) {
        (entry.to === 'server' ? server : client).handlePacket(entry.packet, now, 'x');
      }
    }
    assert.deepEqual(received.server, ['hello dtls']);
    assert.deepEqual(received.client, ['hello back']);
  });

  test('fingerprint mismatch fails handshake', () => {
    const rng = new DeterministicRng(12);
    const other = makeCertificate(rng, 'other');
    const { client, server, queue } = dtlsPair(other.fingerprint);
    server.start(0);
    client.start(0);
    let now = 0;
    while (queue.length && now < 5000) {
      now += 5;
      for (const entry of queue.splice(0, queue.length)) {
        (entry.to === 'server' ? server : client).handlePacket(entry.packet, now, 'src');
      }
    }
    assert.equal(client.state, 'failed');
    assert.ok(fingerprintMatches(other.fingerprint, other.der));
  });

  test('srtp protect/unprotect, tamper and replay detection, srtcp', () => {
    const exporter = new DeterministicRng(5).nextBytes(60);
    const clientMaterial = deriveSrtpMaterial(exporter, true);
    const serverMaterial = deriveSrtpMaterial(exporter, false);
    const send = new SrtpContext({ masterKey: clientMaterial.sendKey, masterSalt: clientMaterial.sendSalt });
    const recv = new SrtpContext({ masterKey: serverMaterial.recvKey, masterSalt: serverMaterial.recvSalt });
    const plain = encodeRtpPacket({
      payloadType: 96,
      sequenceNumber: 100,
      timestamp: 9000,
      ssrc: 4242,
      marker: true,
      payload: Buffer.from('secret frame bytes'),
    });
    const protectedPacket = send.protectRtp(plain);
    assert.ok(!protectedPacket.includes(Buffer.from('secret frame')));
    assert.ok(recv.unprotectRtp(protectedPacket).equals(plain));
    assert.throws(() => recv.unprotectRtp(protectedPacket), /replay/);
    const plain2 = encodeRtpPacket({ payloadType: 96, sequenceNumber: 101, timestamp: 12000, ssrc: 4242, payload: Buffer.from('second') });
    const tampered = Buffer.from(send.protectRtp(plain2));
    tampered[14] ^= 1;
    assert.throws(() => recv.unprotectRtp(tampered), /authentication/);
    const rtcp = encodeReceiverReport({ ssrc: 4242, reportBlocks: [] });
    const protectedRtcp = send.protectRtcp(rtcp);
    assert.ok(recv.unprotectRtcp(protectedRtcp).equals(rtcp));
    assert.equal(demuxPacket(protectedPacket), 'rtp');
    assert.equal(demuxPacket(protectedRtcp), 'rtcp');
  });
});

describe('rtp rtcp', () => {
  test('rtp header extensions roundtrip', () => {
    const packet = encodeRtpPacket({
      payloadType: 111,
      sequenceNumber: 65535,
      timestamp: 123456,
      ssrc: 777,
      marker: true,
      payload: Buffer.from('audio'),
      extensions: [
        { id: 1, data: makeExtensionData('mid', '0') },
        { id: 5, data: makeExtensionData('transport-cc', 42) },
        { id: 4, data: makeExtensionData('abs-send-time', 1234) },
        { id: 6, data: makeExtensionData('audio-level', { voice: true, level: 30 }) },
      ],
    });
    const decoded = decodeRtpPacket(packet);
    assert.equal(decoded.sequenceNumber, 65535);
    assert.equal(decoded.marker, true);
    assert.equal(decoded.payload.toString(), 'audio');
    const byId = new Map(decoded.extensions.map((e) => [e.id, e.data]));
    assert.equal(parseExtensionData('mid', byId.get(1)), '0');
    assert.equal(parseExtensionData('transport-cc', byId.get(5)), 42);
    assert.ok(Math.abs(parseExtensionData('abs-send-time', byId.get(4)) - 1234) < 1);
    assert.deepEqual(parseExtensionData('audio-level', byId.get(6)), { voice: true, level: 30 });
    assert.equal(seqDiff(1, 65535), 2);
  });

  test('packetize frame fragments with marker on last', () => {
    const data = Buffer.alloc(3000, 0x61);
    const { packets, nextSequenceNumber } = packetizeFrame({
      data,
      mtu: 1200,
      payloadType: 96,
      sequenceNumber: 10,
      timestamp: 90000,
      ssrc: 1,
    });
    assert.equal(packets.length, 3);
    assert.equal(nextSequenceNumber, 13);
    const decoded = packets.map(decodeRtpPacket);
    assert.deepEqual(decoded.map((p) => p.marker), [false, false, true]);
    assert.equal(Buffer.concat(decoded.map((p) => p.payload)).length, 3000);
  });

  test('rtcp compound sr rr sdes bye nack pli fir remb twcc', () => {
    const compound = Buffer.concat([
      encodeSenderReport({ ssrc: 111, ntpTimeMs: 1700000000000, rtpTimestamp: 90000, packetCount: 10, octetCount: 12000 }),
      encodeReceiverReport({
        ssrc: 222,
        reportBlocks: [{ ssrc: 111, fractionLost: 0.05, cumulativeLost: 3, extendedHighestSeq: 1000, jitter: 450, lastSr: 123, delaySinceLastSr: 6553 }],
      }),
      encodeSdes({ ssrc: 111, cname: 'alice@net17' }),
      encodeNack({ senderSsrc: 222, mediaSsrc: 111, lostSequenceNumbers: [10, 11, 13, 30] }),
      encodePli({ senderSsrc: 222, mediaSsrc: 111 }),
      encodeFir({ senderSsrc: 222, mediaSsrc: 111, sequenceNumber: 7 }),
      encodeRemb({ senderSsrc: 222, bitrateBps: 1500000, ssrcs: [111] }),
      encodeTransportFeedback({
        senderSsrc: 222,
        mediaSsrc: 111,
        referenceTimeMs: 1000,
        feedbackPacketCount: 3,
        packets: [
          { sequenceNumber: 50, received: true, arrivalMs: 1000 },
          { sequenceNumber: 51, received: false, arrivalMs: null },
          { sequenceNumber: 52, received: true, arrivalMs: 1010 },
        ],
      }),
      encodeBye({ ssrcs: [111], reason: 'done' }),
    ]);
    const packets = decodeRtcpCompound(compound);
    assert.deepEqual(packets.map((p) => p.type), ['sr', 'rr', 'sdes', 'nack', 'pli', 'fir', 'remb', 'transport-cc', 'bye']);
    assert.equal(packets[1].reportBlocks[0].cumulativeLost, 3);
    assert.deepEqual(packets[3].lostSequenceNumbers, [10, 11, 13, 30]);
    assert.ok(Math.abs(packets[6].bitrateBps - 1500000) < 10000);
    assert.deepEqual(packets[7].packets.map((p) => p.received), [true, false, true]);
    assert.equal(packets[8].reason, 'done');
  });

  test('receiver stats loss jitter and report block', () => {
    const stats = new RtpReceiverStats(111, 90000);
    for (let seq = 0; seq < 10; seq++) {
      if (seq === 4) continue;
      stats.onPacket({ sequenceNumber: seq, timestamp: seq * 3000, payload: Buffer.alloc(100), rawLength: 112 }, seq * 33.333);
    }
    assert.equal(stats.cumulativeLost(), 1);
    const block = stats.reportBlock(1000);
    assert.equal(block.extendedHighestSeq, 9);
    assert.ok(block.fractionLost > 0);
    assert.ok(stats.snapshot().jitterMs < 5);
  });
});

describe('jitter buffer', () => {
  function framePackets(frameId, timestamp, seqStart, size = 2400) {
    const data = makeFramePayload({ frameId, layerId: 1, keyframe: frameId === 0, captureTimeMs: frameId * 33, width: 640, height: 360, fps: 30, sizeBytes: size });
    const { packets } = packetizeFrame({ data, mtu: 1200, payloadType: 96, sequenceNumber: seqStart, timestamp, ssrc: 555 });
    return packets.map(decodeRtpPacket);
  }

  test('reorders packets, assembles frame, verifies payload', () => {
    const jitter = new JitterBuffer({ initialDelayMs: 50 });
    const packets = framePackets(0, 0, 100);
    for (const packet of [...packets].reverse()) jitter.insert(packet, 10);
    const released = jitter.releaseDue(100);
    assert.equal(released.length, 1);
    assert.equal(released[0].meta.frameId, 0);
    assert.ok(verifyFramePayload(released[0].data));
    assert.equal(parseFramePayload(released[0].data).width, 640);
  });

  test('missing packet generates nack and deadline drop needs keyframe', () => {
    const jitter = new JitterBuffer({ initialDelayMs: 20, maxDelayMs: 100 });
    const packets = framePackets(1, 3000, 200);
    jitter.insert(packets[0], 0);
    jitter.insert(packets[2], 1);
    assert.deepEqual(jitter.missingSequenceNumbers(50), [201]);
    const released = jitter.releaseDue(200);
    assert.equal(released.length, 1);
    assert.equal(released[0].dropped, true);
    assert.equal(released[0].needsKeyframe, true);
    assert.equal(jitter.snapshot().framesDropped, 1);
  });
});

describe('congestion and layers', () => {
  test('delay controller detects overuse from growing delay', () => {
    const controller = new DelayBasedController({});
    let result;
    for (let i = 0; i < 60; i++) {
      result = controller.onPacket(i * 10, i * 10 + i * i * 0.08, 1200);
    }
    assert.equal(result.state, 'overuse');
  });

  test('congestion controller increases on clean feedback, decreases on loss', () => {
    const controller = new CongestionController({ initialBitrateBps: 500000 });
    const cleanPackets = [];
    for (let i = 0; i < 20; i++) {
      const seq = controller.registerSentPacket(1200, i * 10);
      cleanPackets.push({ sequenceNumber: seq, received: true, arrivalMs: i * 10 + 20 });
    }
    const before = controller.currentBitrateBps;
    controller.onTransportFeedback({ packets: cleanPackets }, 300);
    assert.ok(controller.currentBitrateBps > before);
    const lossPackets = [];
    for (let i = 0; i < 20; i++) {
      const seq = controller.registerSentPacket(1200, 400 + i * 10);
      lossPackets.push({ sequenceNumber: seq, received: i % 2 === 0, arrivalMs: 420 + i * 10 });
    }
    const beforeLoss = controller.currentBitrateBps;
    controller.onTransportFeedback({ packets: lossPackets }, 700);
    assert.ok(controller.currentBitrateBps < beforeLoss);
    controller.onRemb(200000);
    assert.ok(controller.currentBitrateBps <= 200000);
  });

  test('pacer token bucket and bitrate allocation', () => {
    const pacer = new Pacer({ rateBps: 800000, burstBytes: 2000 });
    pacer.enqueue(Buffer.alloc(1500), 0);
    pacer.enqueue(Buffer.alloc(1500), 0);
    assert.equal(pacer.dequeueDue(0).length, 1);
    assert.equal(pacer.dequeueDue(20).length, 1);
    const allocations = allocateBitrate(1000000, [
      { id: 'audio', priority: 3, minBitrateBps: 32000, maxBitrateBps: 64000 },
      { id: 'video', priority: 1, minBitrateBps: 100000, maxBitrateBps: 4000000 },
    ]);
    assert.equal(allocations.get('audio'), 64000);
    assert.ok(allocations.get('video') > 900000);
  });

  test('simulcast and svc layers, selector hysteresis, dynacast', () => {
    const layers = makeSimulcastLayers(1280, 720);
    assert.deepEqual(layers.map((l) => l.rid), ['q', 'h', 'f']);
    assert.ok(layers[2].maxBitrateBps > layers[0].maxBitrateBps);
    const selector = new LayerSelector(layers, { initialRid: 'q', switchUpHoldMs: 1000 });
    assert.equal(selector.select(3000000, 0).layer.rid, 'q');
    const switched = selector.select(3000000, 1500);
    assert.equal(switched.layer.rid, 'f');
    assert.equal(switched.needsKeyframe, true);
    assert.equal(selector.select(100000, 1600).layer.rid, 'q');
    const svc = makeSvcLayers(3, 3);
    assert.equal(svc.length, 9);
    assert.ok(validateLayerGraph(svc).valid);
    const dynacast = new DynacastController(layers);
    dynacast.subscribe('h');
    assert.deepEqual(dynacast.activeRids(), ['h']);
    assert.ok(dynacast.savedBitrateBps() > 0);
    const descriptor = decodeDependencyDescriptor(
      encodeDependencyDescriptor({ spatialLayer: 2, temporalLayer: 1, frameId: 42, dependsOn: [40, 41], decodeTargetIndications: [1, 2] }),
    );
    assert.deepEqual(descriptor.dependsOn, [40, 41]);
  });
});

describe('sctp data channels', () => {
  test('chunk encode/decode and dcep', () => {
    const packet = encodeSctpPacket({
      sourcePort: 5000,
      destinationPort: 5000,
      verificationTag: 123,
      chunks: [
        { type: SCTP_CHUNK.DATA, flags: 0x03, tsn: 10, streamId: 0, streamSequence: 0, ppid: 51, data: Buffer.from('hi') },
        { type: SCTP_CHUNK.SACK, cumulativeTsn: 9, advertisedRwnd: 1000, gapBlocks: [{ start: 2, end: 3 }], duplicateTsns: [] },
      ],
    });
    const decoded = decodeSctpPacket(packet);
    assert.equal(decoded.chunks[0].data.toString(), 'hi');
    assert.deepEqual(decoded.chunks[1].gapBlocks, [{ start: 2, end: 3 }]);
    const open = decodeDcep(encodeDcepOpen({ label: 'chat', protocol: 'paw', unordered: true, maxRetransmits: 3 }));
    assert.equal(open.label, 'chat');
    assert.equal(open.unordered, true);
    assert.equal(open.maxRetransmits, 3);
  });

  function sctpPair() {
    const queue = [];
    const client = new SctpAssociation({
      role: 'client',
      rng: new DeterministicRng('sctp-client'),
      sendPacket: (packet) => queue.push({ to: 'server', packet }),
    });
    const server = new SctpAssociation({
      role: 'server',
      rng: new DeterministicRng('sctp-server'),
      sendPacket: (packet) => queue.push({ to: 'client', packet }),
    });
    const pump = (now = 0) => {
      let guard = 0;
      while (queue.length && guard++ < 1000) {
        for (const entry of queue.splice(0, queue.length)) {
          (entry.to === 'server' ? server : client).handlePacket(entry.packet, now);
        }
      }
    };
    return { client, server, queue, pump };
  }

  test('association handshake, ordered messages, fragmentation', () => {
    const { client, server, pump } = sctpPair();
    const received = [];
    server.on('datachannel', (channel) => channel.on('message', (event) => received.push(event.data)));
    const channel = client.createDataChannel('chat', { ordered: true });
    client.connect(0);
    pump(10);
    assert.equal(client.state, 'established');
    assert.equal(server.state, 'established');
    assert.equal(channel.readyState, 'open');
    channel.send('first');
    channel.send('x'.repeat(5000));
    channel.send(Buffer.from([1, 2, 3]));
    pump(20);
    assert.equal(received[0], 'first');
    assert.equal(received[1].length, 5000);
    assert.deepEqual([...received[2]], [1, 2, 3]);
  });

  test('unordered channel and retransmit after drop', () => {
    const { client, server, queue, pump } = sctpPair();
    const received = [];
    server.on('datachannel', (channel) => channel.on('message', (event) => received.push(event.data)));
    const channel = client.createDataChannel('game', { ordered: false });
    client.connect(0);
    pump(10);
    channel.send('reliable-ish');
    queue.length = 0;
    client.tick(5000);
    pump(5010);
    assert.deepEqual(received, ['reliable-ish']);
    assert.ok(client.stats.retransmits >= 1);
  });
});

describe('stats', () => {
  test('collector reports and mos estimate', () => {
    const collector = new StatsCollector('alice');
    collector.registerCodec('0', codecFromCatalog('VP8'));
    const outbound = collector.outboundRtp('0', 111);
    outbound.packetsSent = 100;
    outbound.bytesSent = 120000;
    const inbound = collector.inboundRtp('0', 222);
    inbound.packetsReceived = 98;
    inbound.packetsLost = 2;
    collector.recordTransportSent(120000);
    collector.recordTransportReceived(110000);
    const stats = collector.getStats(1000);
    assert.ok(stats.byType('codec').length === 1);
    assert.ok(stats.byType('transport').length === 1);
    assert.ok(stats.get('outbound-rtp-0-111'));
    const good = estimateMos({ lossRate: 0, jitterMs: 2, rttMs: 30, bitrateBps: 2000000 });
    const bad = estimateMos({ lossRate: 0.2, jitterMs: 80, rttMs: 600, bitrateBps: 100000 });
    assert.ok(good.mos > bad.mos);
    assert.equal(good.category, 'excellent');
    const histogram = new Histogram();
    for (const value of [1, 2, 3, 100]) histogram.record(value);
    assert.equal(histogram.percentile(50), 3);
  });
});

describe('two peers end to end', () => {
  test('call connects, media frames decode both ways, data channel message', async () => {
    const result = runSimulatedCall({ durationMs: 3000, profile: 'lan' });
    assert.equal(result.connected, true);
    assert.deepEqual(result.receivedMessages, ['sata andagi']);
    assert.ok(result.frames.alice > 100, `alice frames ${result.frames.alice}`);
    assert.ok(result.frames.bob > 100, `bob frames ${result.frames.bob}`);
    assert.equal(result.pair.alice.iceConnectionState, 'completed');
    assert.equal(result.pair.bob.connectionState, 'connected');
    const stats = await result.pair.bob.getStats();
    assert.ok(stats.byType('inbound-rtp').some((r) => r.framesDecoded > 50));
    assert.ok(stats.byType('candidate-pair').length === 1);
    assert.ok(stats.byType('data-channel').some((r) => r.state === 'open'));
    const quality = result.pair.bob.quality();
    assert.ok(quality.mos > 3);
  });

  test('deterministic: same seeds produce same frame counts', () => {
    const first = runSimulatedCall({ durationMs: 1500 });
    const second = runSimulatedCall({ durationMs: 1500 });
    assert.equal(first.frames.alice, second.frames.alice);
    assert.equal(first.frames.bob, second.frames.bob);
    assert.equal(first.summary.link.sent, second.summary.link.sent);
  });

  test('renegotiation adds a track after connect', () => {
    const pair = createPeerPair({});
    pair.addDefaultTracks();
    pair.negotiate();
    assert.ok(pair.pumpUntil(() => pair.connected(), 5000));
    pair.pump(500);
    const extra = new MediaTrackSim({ id: 'alice-screen', kind: 'video', width: 1920, height: 1080, fps: 15 });
    pair.alice.addTrack(extra);
    assert.equal(pair.alice.negotiationNeeded, true);
    pair.negotiate();
    pair.pump(1500);
    assert.equal(pair.alice.signalingState, 'stable');
    assert.equal(pair.bob.signalingState, 'stable');
    assert.ok(pair.connected());
    const bobTransceivers = pair.bob.getTransceivers().filter((t) => t.kind === 'video');
    assert.equal(bobTransceivers.length, 2);
    const decoded = bobTransceivers.reduce((sum, t) => sum + (t.decodedFrames || 0), 0);
    assert.ok(decoded > 20);
  });

  test('ice restart renegotiates with new ufrag and reconnects', () => {
    const pair = createPeerPair({});
    pair.addDefaultTracks();
    const channel = pair.alice.createDataChannel('chat');
    const received = [];
    pair.bob.on('datachannel', (remote) => remote.on('message', (event) => received.push(event.data)));
    pair.negotiate();
    assert.ok(pair.pumpUntil(() => pair.connected() && pair.dataChannelsOpen(), 5000));
    const oldUfrag = pair.alice.iceUfrag;
    pair.negotiate({ iceRestart: true });
    assert.notEqual(pair.alice.iceUfrag, oldUfrag);
    pair.pump(2000);
    assert.ok(pair.connected());
    channel.send('after restart');
    pair.pump(500);
    assert.deepEqual(received, ['after restart']);
  });

  test('lossy poor network still connects and delivers data', () => {
    const pair = createPeerPair({ profile: 'poor' });
    pair.addDefaultTracks();
    const channel = pair.alice.createDataChannel('chat');
    const received = [];
    pair.bob.on('datachannel', (remote) => remote.on('message', (event) => received.push(event.data)));
    let frames = 0;
    pair.bob.on('frame', () => frames++);
    pair.negotiate();
    const connected = pair.pumpUntil(() => pair.connected() && pair.dataChannelsOpen(), 20000, 5);
    assert.ok(connected, `alice=${pair.alice.connectionState} bob=${pair.bob.connectionState}`);
    channel.send('through the storm');
    pair.pump(5000);
    assert.deepEqual(received, ['through the storm']);
    assert.ok(frames > 10, `frames ${frames}`);
  });

  test('turn relay-only peers connect through relay candidates', () => {
    const turn = new TurnServerSim({});
    const pair = createPeerPair({ turnServer: turn, iceTransportPolicy: 'relay' });
    pair.addDefaultTracks();
    pair.negotiate();
    assert.ok(pair.pumpUntil(() => pair.connected(), 10000));
    assert.equal(pair.alice.iceAgent.selectedPair.local.type, 'relay');
    assert.ok(turn.stats.allocations >= 2);
  });

  test('partition blocks, heal plus ice restart recovers', () => {
    const pair = createPeerPair({});
    pair.addDefaultTracks();
    pair.negotiate();
    assert.ok(pair.pumpUntil(() => pair.connected(), 5000));
    pair.link.partition();
    pair.pump(500);
    const sentBefore = pair.link.stats.delivered;
    pair.pump(500);
    assert.equal(pair.link.stats.delivered, sentBefore);
    pair.link.heal();
    pair.negotiate({ iceRestart: true });
    pair.pump(2000);
    assert.ok(pair.connected());
  });

  test('network sim profiles and stats', () => {
    const network = new NetworkSim({ profile: 'satellite', seed: 1 });
    assert.equal(network.profile.delayMs, 280);
    network.setProfile('lan');
    assert.equal(network.profile.delayMs, 3);
    assert.equal(network.snapshot().pending, 0);
  });
});
