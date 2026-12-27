export * from './rng.mjs';
export * from './bytes.mjs';
export * from './sdp.mjs';
export * from './ice.mjs';
export * from './dtls.mjs';
export * from './srtp.mjs';
export * from './rtp.mjs';
export * from './jitter.mjs';
export * from './congestion.mjs';
export * from './layers.mjs';
export * from './sctp.mjs';
export * from './stats.mjs';
export * from './peer.mjs';

import { PeerConnectionSim, NetworkSim, MediaTrackSim } from './peer.mjs';
import { DeterministicRng } from './rng.mjs';

export function collectCandidates(peer) {
  const candidates = [];
  peer.on('icecandidate', (init) => candidates.push(init));
  return candidates;
}

export function deliverCandidates(candidates, targetPeer) {
  let delivered = 0;
  for (const init of candidates) {
    targetPeer.addIceCandidate(init.candidate ? init : null);
    delivered++;
  }
  candidates.length = 0;
  return delivered;
}

export function createPeerPair(options = {}) {
  const link = new NetworkSim({
    seed: options.networkSeed ?? 4242,
    profile: options.profile || 'lan',
    profileOverrides: options.profileOverrides,
  });
  const alice = new PeerConnectionSim({
    id: options.aliceId || 'alice',
    seed: options.aliceSeed ?? 'alice-seed',
    localIp: '192.168.1.10',
    basePort: 50000,
    publicIp: '203.0.113.10',
    turnServer: options.turnServer || null,
    iceTransportPolicy: options.iceTransportPolicy,
    initialBitrateBps: options.initialBitrateBps,
  });
  const bob = new PeerConnectionSim({
    id: options.bobId || 'bob',
    seed: options.bobSeed ?? 'bob-seed',
    localIp: '192.168.1.11',
    basePort: 51000,
    publicIp: '203.0.113.11',
    turnServer: options.turnServer || null,
    iceTransportPolicy: options.iceTransportPolicy,
    initialBitrateBps: options.initialBitrateBps,
  });
  link.attach(alice);
  link.attach(bob);
  const aliceCandidates = collectCandidates(alice);
  const bobCandidates = collectCandidates(bob);
  let nowMs = options.startMs ?? 0;
  const pair = {
    alice,
    bob,
    link,
    aliceCandidates,
    bobCandidates,
    get nowMs() {
      return nowMs;
    },
    setNowMs(value) {
      nowMs = value;
      alice.nowMs = value;
      bob.nowMs = value;
    },
    addDefaultTracks(trackOptions = {}) {
      const aliceVideo = new MediaTrackSim({ id: 'alice-video', kind: 'video', width: 1280, height: 720, fps: 30 });
      const aliceAudio = new MediaTrackSim({ id: 'alice-audio', kind: 'audio', fps: 50 });
      const bobVideo = new MediaTrackSim({ id: 'bob-video', kind: 'video', width: 1280, height: 720, fps: 30 });
      const bobAudio = new MediaTrackSim({ id: 'bob-audio', kind: 'audio', fps: 50 });
      alice.addTrack(aliceVideo, trackOptions);
      alice.addTrack(aliceAudio, trackOptions);
      bob.addTrack(bobVideo, trackOptions);
      bob.addTrack(bobAudio, trackOptions);
      return { aliceVideo, aliceAudio, bobVideo, bobAudio };
    },
    negotiate(negotiateOptions = {}) {
      const offerer = negotiateOptions.offerer || alice;
      const answerer = offerer === alice ? bob : alice;
      const offererCandidates = offerer === alice ? aliceCandidates : bobCandidates;
      const answererCandidates = offerer === alice ? bobCandidates : aliceCandidates;
      const offer = offerer.createOffer({ iceRestart: negotiateOptions.iceRestart || false });
      offerer.setLocalDescription(offer);
      answerer.setRemoteDescription(offer);
      const answer = answerer.createAnswer();
      answerer.setLocalDescription(answer);
      offerer.setRemoteDescription(answer);
      deliverCandidates(offererCandidates, answerer);
      deliverCandidates(answererCandidates, offerer);
      return { offer, answer };
    },
    pump(durationMs, stepMs = 5) {
      const endMs = nowMs + durationMs;
      while (nowMs < endMs) {
        nowMs = Math.min(endMs, nowMs + stepMs);
        alice.nowMs = nowMs;
        bob.nowMs = nowMs;
        link.tick(nowMs);
        alice.tick(nowMs);
        bob.tick(nowMs);
        link.tick(nowMs);
      }
      return nowMs;
    },
    pumpUntil(predicate, maxDurationMs = 10000, stepMs = 5) {
      const deadline = nowMs + maxDurationMs;
      while (nowMs < deadline) {
        if (predicate(pair)) return true;
        pair.pump(stepMs, stepMs);
      }
      return predicate(pair);
    },
    connected() {
      return alice.connectionState === 'connected' && bob.connectionState === 'connected';
    },
    dataChannelsOpen() {
      const channels = [...alice.getDataChannels(), ...bob.getDataChannels()];
      return channels.length > 0 && channels.every((channel) => channel.readyState === 'open');
    },
    summary() {
      return {
        nowMs,
        alice: alice.snapshot(),
        bob: bob.snapshot(),
        link: link.snapshot(),
      };
    },
    close() {
      alice.close();
      bob.close();
      pair.pump(50, 5);
    },
  };
  return pair;
}

export function runSimulatedCall(options = {}) {
  const pair = createPeerPair(options);
  const tracks = pair.addDefaultTracks();
  const channel = pair.alice.createDataChannel('chat', { ordered: true });
  const receivedMessages = [];
  pair.bob.on('datachannel', (remoteChannel) => {
    remoteChannel.on('message', (event) => receivedMessages.push(event.data));
  });
  const frames = { alice: 0, bob: 0 };
  pair.alice.on('frame', () => frames.alice++);
  pair.bob.on('frame', () => frames.bob++);
  const { offer, answer } = pair.negotiate();
  const connected = pair.pumpUntil(() => pair.connected() && pair.dataChannelsOpen(), options.connectTimeoutMs ?? 10000);
  if (connected && options.message !== null) {
    channel.send(options.message ?? 'sata andagi');
  }
  pair.pump(options.durationMs ?? 3000, options.stepMs ?? 5);
  const summary = pair.summary();
  return {
    pair,
    tracks,
    channel,
    offer,
    answer,
    connected,
    receivedMessages,
    frames,
    summary,
    rng: new DeterministicRng(options.seed ?? 1),
  };
}
