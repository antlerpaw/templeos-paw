import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createSim, stepSim, checksumState, cloneState, botInput, INPUT_NONE, DIR,
  createRngState, rngNextInt,
  serializeState, deserializeState, packInputs, unpackInputs, bytesEqual,
  lzCompress, lzDecompress, deltaEncode, deltaDecode,
  xorDeltaEncode, xorDeltaDecode, compressSaveState, decompressSaveState,
  SnapshotChain, rleEncode, rleDecode,
  PACKET, encodePacket, decodePacket, tryDecodePacket, crc32, PacketError,
  encodeInputPayload, decodeInputPayload, encodeHelloPayload, decodeHelloPayload,
  encodeWelcomePayload, decodeWelcomePayload, encodeChecksumPayload, decodeChecksumPayload,
  encodeInputBatchPayload, decodeInputBatchPayload, encodeLeaderboardPayload, decodeLeaderboardPayload,
  fragmentPayload, FragmentReassembler, SequenceTracker, ackCovers,
  LockstepSession, RollbackSession, RollbackTooFarError,
  ReplayRecorder, ReplayPlayer, decodeReplay, verifyReplayBytes,
  expectedScore, eloUpdate, multiplayerEloDeltas, Leaderboard, tierForRating, placementPoints,
  simulateBotMatch,
} from '../src/netcode/index.mjs';

const CONFIG = { seed: 1234, playerCount: 4, width: 32, height: 24, respawnFrames: 30 };

function botFrames(config, frames) {
  const state = createSim(config);
  const checksums = [];
  const inputs = [];
  for (let f = 0; f < frames; f++) {
    const row = state.snakes.map((s) => botInput(state, s.id));
    inputs.push(row);
    stepSim(state, row);
    checksums.push(checksumState(state));
  }
  return { state, checksums, inputs };
}

// Deterministic pseudo-random input stream for one player: mostly straight,
// occasional turns. Generated from the netcode RNG, never Math.random.
function inputStream(seed, frames) {
  const rng = createRngState(seed);
  const out = [];
  let dir = rngNextInt(rng, 4);
  for (let f = 0; f < frames; f++) {
    if (rngNextInt(rng, 8) === 0) dir = rngNextInt(rng, 4);
    out.push(rngNextInt(rng, 16) === 0 ? INPUT_NONE : dir);
  }
  return out;
}

test('determinism: same seed + inputs => identical checksum every frame', () => {
  const a = botFrames(CONFIG, 600);
  const b = botFrames(CONFIG, 600);
  assert.deepEqual(a.checksums, b.checksums);
  assert.equal(checksumState(a.state), checksumState(b.state));
});

test('determinism: different seed diverges', () => {
  const a = botFrames(CONFIG, 300);
  const b = botFrames({ ...CONFIG, seed: 9999 }, 300);
  assert.notDeepEqual(a.checksums, b.checksums);
});

test('determinism: cloned state continues identically', () => {
  const { state } = botFrames(CONFIG, 200);
  const clone = cloneState(state);
  for (let f = 0; f < 200; f++) {
    const rowA = state.snakes.map((s) => botInput(state, s.id));
    const rowB = clone.snakes.map((s) => botInput(clone, s.id));
    assert.deepEqual(rowA, rowB);
    stepSim(state, rowA);
    stepSim(clone, rowB);
    assert.equal(checksumState(state), checksumState(clone));
  }
});

test('serialize roundtrip mid-game, then identical continuation', () => {
  const { state } = botFrames({ ...CONFIG, wrapWalls: true }, 250);
  const raw = serializeState(state);
  const restored = deserializeState(raw);
  assert.equal(checksumState(restored), checksumState(state));
  assert.ok(bytesEqual(serializeState(restored), raw));
  for (let f = 0; f < 150; f++) {
    const row = state.snakes.map((s) => botInput(state, s.id));
    stepSim(state, row);
    stepSim(restored, row);
    assert.equal(checksumState(state), checksumState(restored));
  }
});

test('serialize rejects corrupt buffers', () => {
  const { state } = botFrames(CONFIG, 10);
  const raw = serializeState(state);
  const badMagic = Uint8Array.from(raw);
  badMagic[0] ^= 0xff;
  assert.throws(() => deserializeState(badMagic), /magic/);
  assert.throws(() => deserializeState(raw.subarray(0, raw.length - 3)), /end of buffer/);
});

test('input packing roundtrip', () => {
  const inputs = inputStream(7, 1000);
  const { inputs: back, bytesRead } = unpackInputs(packInputs(inputs));
  assert.deepEqual(back, inputs);
  assert.equal(bytesRead, packInputs(inputs).length);
  assert.deepEqual(unpackInputs(packInputs([])).inputs, []);
});

test('LZ77 roundtrip: empty, tiny, repetitive, pseudo-random, text', () => {
  const rng = createRngState(42);
  const random = new Uint8Array(10000);
  for (let i = 0; i < random.length; i++) random[i] = rngNextInt(rng, 256);
  const cases = [
    new Uint8Array(0),
    new Uint8Array([65]),
    new Uint8Array([1, 2, 3]),
    new Uint8Array(5000).fill(0xab),
    Uint8Array.from({ length: 8000 }, (_, i) => i % 7),
    random,
    new TextEncoder().encode('sata andagi '.repeat(500)),
  ];
  for (const data of cases) {
    const packed = lzCompress(data);
    assert.ok(bytesEqual(lzDecompress(packed), data), `roundtrip failed for ${data.length} bytes`);
  }
  const repetitive = lzCompress(new Uint8Array(5000).fill(0xab));
  assert.ok(repetitive.length < 100, `repetitive data should crush, got ${repetitive.length}`);
});

test('LZ77 rejects corruption', () => {
  const packed = lzCompress(new TextEncoder().encode('hello hello hello hello'));
  const bad = Uint8Array.from(packed);
  bad[0] = 0;
  assert.throws(() => lzDecompress(bad), /magic/);
  assert.throws(() => lzDecompress(packed, 999), /length mismatch/);
});

test('delta + xor-delta encoding roundtrip, incl. length changes', () => {
  const base = Uint8Array.from({ length: 500 }, (_, i) => (i * 37) & 0xff);
  const same = Uint8Array.from(base);
  const tweaked = Uint8Array.from(base);
  tweaked[10] ^= 0xff;
  tweaked[499] = (tweaked[499] + 1) & 0xff;
  const longer = new Uint8Array(700);
  longer.set(base);
  const shorter = base.subarray(0, 200);
  for (const current of [same, tweaked, longer, shorter, new Uint8Array(0)]) {
    assert.ok(bytesEqual(deltaDecode(base, deltaEncode(base, current)), current));
    assert.ok(bytesEqual(xorDeltaDecode(base, xorDeltaEncode(base, current)), current));
  }
  assert.throws(() => deltaDecode(new Uint8Array(3), deltaEncode(base, same)), /base length/);
});

test('compressed save-state roundtrip with and without base; chain', () => {
  const states = [];
  const state = createSim(CONFIG);
  for (let f = 0; f < 10; f++) {
    for (let i = 0; i < 30; i++) stepSim(state, state.snakes.map((s) => botInput(state, s.id)));
    states.push(serializeState(state));
  }
  assert.ok(bytesEqual(decompressSaveState(compressSaveState(states[0])), states[0]));
  for (let i = 1; i < states.length; i++) {
    const packed = compressSaveState(states[i], states[i - 1]);
    assert.ok(bytesEqual(decompressSaveState(packed, states[i - 1]), states[i]));
  }
  const chain = new SnapshotChain();
  for (const raw of states) chain.push(raw);
  assert.equal(chain.length, states.length);
  for (let i = 0; i < states.length; i++) assert.ok(bytesEqual(chain.get(i), states[i]));
  const restored = SnapshotChain.decode(chain.encode());
  assert.ok(bytesEqual(restored.get(states.length - 1), states[states.length - 1]));
  assert.ok(chain.compressionRatio() < 1, `chain should compress, ratio ${chain.compressionRatio()}`);
});

test('RLE roundtrip', () => {
  const rng = createRngState(3);
  const data = new Uint8Array(3000);
  for (let i = 0; i < data.length; i++) data[i] = rngNextInt(rng, 4) === 0 ? rngNextInt(rng, 256) : 7;
  assert.ok(bytesEqual(rleDecode(rleEncode(data)), data));
  assert.ok(bytesEqual(rleDecode(rleEncode(new Uint8Array(0))), new Uint8Array(0)));
});

test('packet encode/decode roundtrip + CRC tamper detection', () => {
  const payload = encodeInputPayload(100, [DIR.UP, DIR.UP, INPUT_NONE, DIR.LEFT]);
  const wire = encodePacket({ type: PACKET.INPUT, seq: 55, ack: 54, senderId: 2, frame: 100, payload });
  const packet = decodePacket(wire);
  assert.equal(packet.type, PACKET.INPUT);
  assert.equal(packet.seq, 55);
  assert.equal(packet.senderId, 2);
  const decoded = decodeInputPayload(packet.payload);
  assert.deepEqual(decoded.inputs, [
    { frame: 100, input: DIR.UP },
    { frame: 99, input: DIR.UP },
    { frame: 98, input: INPUT_NONE },
    { frame: 97, input: DIR.LEFT },
  ]);
  for (let i = 10; i < wire.length; i += 7) {
    const tampered = Uint8Array.from(wire);
    tampered[i] ^= 0x01;
    const result = tryDecodePacket(tampered);
    assert.equal(result.ok, false, `tamper at byte ${i} must be caught`);
  }
  assert.throws(() => decodePacket(wire.subarray(0, 5)), PacketError);
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('typed packet payloads roundtrip', () => {
  assert.deepEqual(
    decodeHelloPayload(encodeHelloPayload({ playerName: 'osaka', clientVersion: 3 })),
    { playerName: 'osaka', clientVersion: 3, wantsSpectate: false },
  );
  assert.deepEqual(
    decodeWelcomePayload(encodeWelcomePayload({ assignedId: 1, seed: 77, playerCount: 4, inputDelay: 3, tickRate: 20 })),
    { assignedId: 1, seed: 77, playerCount: 4, inputDelay: 3, tickRate: 20 },
  );
  assert.deepEqual(decodeChecksumPayload(encodeChecksumPayload(42, 0xdeadbeef)), { frame: 42, checksum: 0xdeadbeef });
  const batch = decodeInputBatchPayload(encodeInputBatchPayload(10, [[0, 1], [2, -1]]));
  assert.deepEqual(batch.frames, [
    { frame: 10, inputs: [0, 1] },
    { frame: 11, inputs: [2, -1] },
  ]);
  const board = decodeLeaderboardPayload(encodeLeaderboardPayload([{ name: 'a', rating: 1500.4, wins: 3, losses: 1 }]));
  assert.deepEqual(board, [{ name: 'a', rating: 1500, wins: 3, losses: 1 }]);
});

test('fragmentation: shuffled + duplicated fragments reassemble', () => {
  const rng = createRngState(9);
  const data = new Uint8Array(20000);
  for (let i = 0; i < data.length; i++) data[i] = rngNextInt(rng, 256);
  const fragments = fragmentPayload(123, data);
  assert.ok(fragments.length > 5);
  const reassembler = new FragmentReassembler();
  const order = fragments.map((_, i) => i).reverse();
  let result = null;
  for (const idx of order) {
    result = reassembler.push(fragments[idx], 1000) ?? result;
    if (!result) reassembler.push(fragments[idx], 1000); // duplicate must be harmless
  }
  assert.ok(result && bytesEqual(result, data));
  assert.equal(reassembler.pendingCount(), 0);
});

test('sequence tracker: dedup, ack bits, loss rate', () => {
  const tracker = new SequenceTracker();
  for (const seq of [0, 1, 2, 4, 5, 5, 3]) tracker.observe(seq);
  assert.equal(tracker.duplicates, 1);
  assert.equal(tracker.outOfOrder, 1);
  const { ack, ackBits } = tracker.ackState();
  assert.equal(ack, 5);
  for (let seq = 0; seq <= 5; seq++) assert.ok(ackCovers(ack, ackBits, seq));
  assert.ok(!ackCovers(ack, ackBits, 6));
  const lossy = new SequenceTracker();
  for (const seq of [0, 2, 4]) lossy.observe(seq);
  assert.ok(Math.abs(lossy.lossRate() - 0.4) < 1e-9);
});

test('lockstep: stalls until all inputs arrive, matches pure sim', () => {
  const delay = 3;
  const frames = 300;
  const local = inputStream(11, frames);
  const remote = [null, inputStream(12, frames + delay), inputStream(13, frames + delay), inputStream(14, frames + delay)];
  const session = new LockstepSession(CONFIG, { localPlayerId: 0, inputDelay: delay });
  // The delay window is pre-filled with INPUT_NONE for everyone by protocol.
  assert.equal(session.canAdvance(), true);
  const stalled = new LockstepSession(CONFIG, { localPlayerId: 0, inputDelay: 0 });
  assert.equal(stalled.canAdvance(), false);
  assert.deepEqual(stalled.missingPlayers(1), [0, 1, 2, 3]);
  for (let tick = 0; tick < frames - delay; tick++) {
    session.submitLocalInput(local[tick]);
    const frame = tick + delay + 1;
    for (let p = 1; p < 4; p++) session.receiveRemoteInput(p, frame, remote[p][frame]);
    session.advanceAll();
  }
  assert.equal(session.frame, frames);
  const reference = createSim(CONFIG);
  for (let f = 1; f <= frames; f++) {
    stepSim(reference, [
      f <= delay ? INPUT_NONE : local[f - delay - 1],
      f <= delay ? INPUT_NONE : remote[1][f],
      f <= delay ? INPUT_NONE : remote[2][f],
      f <= delay ? INPUT_NONE : remote[3][f],
    ]);
  }
  assert.equal(checksumState(session.state), checksumState(reference));
  assert.equal(session.checksumAt(frames), checksumState(reference));
});

test('lockstep: desync detection via remote checksum', () => {
  const session = new LockstepSession(CONFIG, { localPlayerId: 0, inputDelay: 0 });
  session.submitLocalInput(DIR.RIGHT);
  for (let p = 1; p < 4; p++) session.receiveRemoteInput(p, 1, INPUT_NONE);
  const result = session.advance();
  assert.ok(result);
  session.receiveRemoteChecksum(1, 1, result.checksum);
  assert.equal(session.desynced, false);
  session.receiveRemoteChecksum(2, 1, result.checksum ^ 0xff);
  assert.equal(session.desynced, true);
  assert.equal(session.desyncs[0].playerId, 2);
});

test('rollback: late remote inputs resimulate to the lockstep result', () => {
  const delay = 2;
  const remoteDelay = 6;
  const frames = 400;
  const local = inputStream(21, frames);
  const remote = [null, inputStream(22, frames + 1), inputStream(23, frames + 1), inputStream(24, frames + 1)];
  const session = new RollbackSession(CONFIG, { localPlayerId: 0, inputDelay: delay });
  for (let tick = 0; tick < frames; tick++) {
    session.submitLocalInput(local[tick]);
    session.advance();
    const deliverFrame = tick + 1 - remoteDelay;
    if (deliverFrame >= 1) {
      for (let p = 1; p < 4; p++) session.receiveRemoteInput(p, deliverFrame, remote[p][deliverFrame]);
    }
  }
  assert.equal(session.frame, frames);
  assert.ok(session.stats.rollbacks > 0, 'expected some rollbacks from mispredictions');
  assert.ok(session.stats.wrongPredictions > 0);
  // Flush the tail: every input becomes confirmed.
  for (let f = frames - remoteDelay + 1; f <= frames; f++) {
    for (let p = 1; p < 4; p++) session.receiveRemoteInput(p, f, remote[p][f]);
  }
  assert.equal(session.confirmedFrame, frames);
  const reference = createSim(CONFIG);
  for (let f = 1; f <= frames; f++) {
    stepSim(reference, [
      f <= delay ? INPUT_NONE : local[f - delay - 1],
      remote[1][f], remote[2][f], remote[3][f],
    ]);
  }
  assert.equal(session.currentChecksum(), checksumState(reference));
  assert.equal(session.confirmedChecksum(), checksumState(reference));
  assert.equal(checksumState(session.confirmedState()), checksumState(reference));
});

test('rollback: correct predictions do not roll back', () => {
  const session = new RollbackSession(CONFIG, { localPlayerId: 0, inputDelay: 1 });
  for (let tick = 0; tick < 20; tick++) {
    session.submitLocalInput(INPUT_NONE);
    session.advance();
  }
  // Remote players never turned: prediction INPUT_NONE was right all along.
  for (let f = 1; f <= 20; f++) {
    for (let p = 1; p < 4; p++) {
      const result = session.receiveRemoteInput(p, f, INPUT_NONE);
      assert.equal(result.rolledBack, false);
    }
  }
  assert.equal(session.stats.rollbacks, 0);
  assert.equal(session.predictionAccuracy(), 1);
  assert.equal(session.confirmedFrame, 20);
});

test('rollback: input beyond max rollback window demands resync', () => {
  const session = new RollbackSession(CONFIG, { localPlayerId: 0, inputDelay: 1, maxRollback: 10 });
  for (let tick = 0; tick < 30; tick++) {
    session.submitLocalInput(INPUT_NONE);
    session.advance();
  }
  assert.throws(() => session.receiveRemoteInput(1, 5, DIR.UP), RollbackTooFarError);
});

test('replay: record, encode, decode, verify, seek', () => {
  const recorder = new ReplayRecorder(CONFIG, {
    playerNames: ['osaka', 'cwel', 'debil', 'pedal'],
    keyframeInterval: 60,
  });
  for (let f = 0; f < 400; f++) {
    recorder.recordFrame(recorder.state.snakes.map((s) => botInput(recorder.state, s.id)));
  }
  const bytes = recorder.encode();
  const replay = decodeReplay(bytes);
  assert.equal(replay.frameCount, 400);
  assert.deepEqual(replay.playerNames, ['osaka', 'cwel', 'debil', 'pedal']);
  assert.ok(replay.keyframes.length >= 6);

  const verification = verifyReplayBytes(bytes);
  assert.equal(verification.ok, true);
  assert.equal(verification.framesChecked, 400);
  assert.equal(verification.finalChecksum, recorder.checksums[399]);

  const player = new ReplayPlayer(bytes);
  player.playAll();
  assert.equal(player.frame, 400);
  assert.equal(player.mismatches.length, 0);
  assert.equal(checksumState(player.state), recorder.checksums[399]);

  // Seek backwards and forwards; state must match recorded checksums.
  for (const target of [0, 1, 59, 60, 61, 137, 240, 399, 400, 100]) {
    const state = player.stateAt(target);
    const expected = target === 0
      ? checksumState(createSim(CONFIG))
      : recorder.checksums[target - 1];
    assert.equal(checksumState(state), expected, `seek to ${target}`);
  }
  assert.equal(player.summary().frameCount, 400);
});

test('replay: corrupt bytes are rejected, tampered inputs fail verification', () => {
  const recorder = new ReplayRecorder(CONFIG, { keyframeInterval: 0 });
  for (let f = 0; f < 60; f++) {
    recorder.recordFrame(recorder.state.snakes.map((s) => botInput(recorder.state, s.id)));
  }
  const bytes = recorder.encode();
  const corrupt = Uint8Array.from(bytes);
  corrupt[Math.floor(corrupt.length / 2)] ^= 0xff;
  assert.throws(() => decodeReplay(corrupt), /CRC/);

  const replay = decodeReplay(bytes);
  replay.frames[10][0] = replay.frames[10][0] === DIR.UP ? DIR.DOWN : DIR.UP;
  const player = new ReplayPlayer(replay);
  const result = player.verify();
  assert.equal(result.ok, false);
  assert.ok(result.mismatches.length > 0);
});

test('elo: expected score symmetry and upset reward', () => {
  assert.equal(expectedScore(1200, 1200), 0.5);
  assert.ok(Math.abs(expectedScore(1600, 1200) + expectedScore(1200, 1600) - 1) < 1e-12);
  const favouriteWins = eloUpdate(1600, 1200, 1);
  const underdogWins = eloUpdate(1600, 1200, 0);
  assert.ok(favouriteWins.deltaA > 0 && favouriteWins.deltaA < 10);
  assert.ok(underdogWins.deltaB > 20);
  const draw = eloUpdate(1600, 1200, 0.5);
  assert.ok(draw.deltaA < 0 && draw.deltaB > 0);
});

test('elo: multiplayer deltas are zero-sum for equal K and ordered', () => {
  const entrants = [0, 1, 2, 3].map((i) => ({ rating: 1200, games: 0, placement: i + 1 }));
  const deltas = multiplayerEloDeltas(entrants);
  assert.ok(deltas[0] > deltas[1] && deltas[1] > deltas[2] && deltas[2] > deltas[3]);
  assert.ok(deltas[0] > 0 && deltas[3] < 0);
  assert.ok(Math.abs(deltas.reduce((a, b) => a + b, 0)) < 1e-9);
});

test('leaderboard: matches, standings, head-to-head, persistence', () => {
  const board = new Leaderboard();
  for (let i = 0; i < 10; i++) {
    board.recordMatch([
      { name: 'osaka', placement: 1 },
      { name: 'cwel', placement: 2 },
      { name: 'debil', placement: 3 },
      { name: 'pedal', placement: 4 },
    ], i);
  }
  const standings = board.standings();
  assert.deepEqual(standings.map((s) => s.name), ['osaka', 'cwel', 'debil', 'pedal']);
  assert.equal(standings[0].wins, 10);
  assert.equal(standings[0].bestStreak, 10);
  assert.ok(standings[0].rating > 1200 && standings[3].rating < 1200);
  assert.equal(board.rankOf('debil'), 3);
  assert.deepEqual(board.headToHeadBetween('osaka', 'pedal'), { wins: 10, losses: 0, draws: 0 });
  assert.deepEqual(board.headToHeadBetween('pedal', 'osaka'), { wins: 0, losses: 10, draws: 0 });
  assert.ok(board.percentileOf('osaka') > board.percentileOf('pedal'));
  assert.ok(board.findOpponents('cwel', 2).length === 2);

  const restored = Leaderboard.fromJSON(JSON.parse(JSON.stringify(board.toJSON())));
  assert.deepEqual(restored.standings().map((s) => s.name), standings.map((s) => s.name));
  assert.equal(restored.matchesPlayed, 10);

  const beforeReset = board.getPlayer('osaka').rating;
  board.applySeasonReset(0.5);
  const afterReset = board.getPlayer('osaka').rating;
  assert.ok(afterReset < beforeReset && afterReset > 1200);
  assert.equal(tierForRating(2300), 'Sata Andagi');
  assert.equal(tierForRating(1200), 'Bronze');
  assert.ok(placementPoints(1, 4) > placementPoints(2, 4));
});

test('bot match smoke: finishes with a winner', () => {
  const result = simulateBotMatch({ seed: 42, playerCount: 4 }, 5000);
  assert.equal(result.state.finished, true);
  assert.ok(result.winner >= 0);
  assert.ok(result.frames > 10);
});
