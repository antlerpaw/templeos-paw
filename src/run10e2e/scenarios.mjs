import {
  assert,
  assertClose,
  assertDeepEqual,
  assertEqual,
  assertFinite,
  assertInRange,
  bytesToHexLocal,
  canonicalStringify,
  chunkBytes,
  concatChunks,
  digestOf,
  meanOf,
  roundTo,
  sumOf,
} from "./harness.mjs";
import {
  SkipScenario,
  pickFunction,
  requireFunction,
  requireModule,
} from "./registry.mjs";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
function mod(ctx, name) {
  return requireModule(ctx.registry, name);
}
function countOf(graph, key) {
  const value = graph[key];
  return typeof value === "function" ? value.call(graph) : value;
}
function fn(ctx, moduleName, exportName) {
  return requireFunction(mod(ctx, moduleName), moduleName, exportName);
}
export const scenarioDawToDbToNet = {
  id: "daw-midi-hash-db-net",
  title: "daw2 demo project -> midi bytes -> security2 hash -> db3 node -> net3 varint framing",
  requires: ["daw2", "security2", "db3", "net3"],
  run(ctx) {
    const daw = mod(ctx, "daw2");
    const security = mod(ctx, "security2");
    const db = mod(ctx, "db3");
    const net = mod(ctx, "net3");
    const createDemoProject = fn(ctx, "daw2", "createDemoProject");
    const exportProjectMidi = fn(ctx, "daw2", "exportProjectMidi");
    const project = createDemoProject();
    assert(project && Array.isArray(project.tracks), "demo project has tracks");
    assert(project.tracks.length >= 1, "demo project has at least one track");
    const midi = exportProjectMidi(project);
    const midiBytes = midi instanceof Uint8Array ? midi : new Uint8Array(midi);
    assert(midiBytes.length > 14, "midi export is non-trivial");
    assertEqual(decoder.decode(midiBytes.slice(0, 4)), "MThd", "midi header magic");
    const hash = security.sha256Hex(midiBytes);
    assertEqual(hash.length, 64, "sha256 hex length");
    const graph = db.createGraphDB();
    const song = graph.addNode({
      labels: ["Song"],
      props: { title: String(project.name || "demo"), midiHash: hash, bytes: midiBytes.length },
    });
    const trackNodes = project.tracks.map((track, index) => {
      const node = graph.addNode({
        labels: ["Track"],
        props: { name: String(track.name || `track-${index}`), index },
      });
      graph.addEdge({ from: song.id, to: node.id, type: "HAS_TRACK", props: { index } });
      return node;
    });
    assertEqual(countOf(graph, "nodeCount"), 1 + trackNodes.length, "graph node count");
    assertEqual(countOf(graph, "edgeCount"), trackNodes.length, "graph edge count");
    const found = graph.nodesByLabel("Song");
    assertEqual(found.length, 1, "one song node by label");
    assertEqual(found[0].props.midiHash, hash, "stored hash round-trips");
    const chunks = chunkBytes(midiBytes, 128);
    const framed = chunks.map((chunk) => {
      const lengthPrefix = net.encodeVarint(chunk.length);
      const frame = new Uint8Array(lengthPrefix.length + chunk.length);
      frame.set(lengthPrefix, 0);
      frame.set(chunk, lengthPrefix.length);
      return frame;
    });
    const decodedChunks = framed.map((frame) => {
      const header = net.decodeVarint(frame);
      assertEqual(header.value, frame.length - header.length, "varint chunk length");
      return frame.slice(header.length);
    });
    const reassembled = concatChunks(decodedChunks);
    assertDeepEqual(Array.from(reassembled), Array.from(midiBytes), "net framing reassembles midi");
    assertEqual(security.sha256Hex(reassembled), hash, "hash stable after transport");
    return {
      metrics: {
        tracks: project.tracks.length,
        midiBytes: midiBytes.length,
        chunks: chunks.length,
        midiHashPrefix: hash.slice(0, 16),
        graphNodes: countOf(graph, "nodeCount"),
      },
    };
  },
};
export const scenarioPlatformerPhysicsHashChain = {
  id: "platformer-physics-hashchain",
  title: "platformer steps + physics3 vehicle steps chained by security2 hashes",
  requires: ["platformer", "physics3", "security2"],
  run(ctx) {
    const platformer = mod(ctx, "platformer");
    const physics = mod(ctx, "physics3");
    const security = mod(ctx, "security2");
    const game = platformer.createGame();
    const vehicle = physics.createVehicle();
    if (typeof vehicle.settle === "function") vehicle.settle();
    let chain = security.sha256Hex("sata-andagi-genesis");
    const inputs = [
      { right: true },
      { right: true, jump: true },
      { right: true },
      { left: true },
      { right: true, dash: true },
    ];
    let maxSpeedKmh = 0;
    for (let frame = 0; frame < 120; frame += 1) {
      game.step(inputs[frame % inputs.length]);
      vehicle.step({ throttle: 1, steer: Math.sin(frame / 20) * 0.2, brake: 0 }, 1 / 60);
      maxSpeedKmh = Math.max(maxSpeedKmh, vehicle.speedKmh());
      if (frame % 20 === 19) {
        const snapshot = game.snapshot();
        const telemetry = vehicle.telemetry();
        chain = security.sha256Hex(
          `${chain}|${frame}|${snapshot.player.x.toFixed(4)}|${telemetry.speed.toFixed(4)}`,
        );
      }
    }
    assertEqual(game.frame, 120, "platformer advanced 120 frames");
    assertFinite(vehicle.speedKmh(), "vehicle speed finite");
    assert(maxSpeedKmh > 1, "vehicle actually moved");
    assertEqual(chain.length, 64, "hash chain digest length");
    const hud = game.hud();
    assertEqual(hud.levelId, game.snapshot().levelId, "hud matches snapshot level");
    return {
      metrics: {
        frames: game.frame,
        levelId: hud.levelId,
        score: hud.score,
        maxSpeedKmh: roundTo(maxSpeedKmh, 3),
        distanceTravelled: roundTo(vehicle.distanceTravelled || 0, 3),
        chainPrefix: chain.slice(0, 16),
      },
    };
  },
};
export const scenarioMlTokenizerToDawMelody = {
  id: "ml-tokenizer-daw-melody",
  title: "ml2 tokenizer + rng picks pitches that daw2 theory validates in scale",
  requires: ["ml2", "daw2"],
  run(ctx) {
    const ml = mod(ctx, "ml2");
    const daw = mod(ctx, "daw2");
    const corpus = "sata andagi cloud clock sata andagi";
    const tokenizer = new ml.CharTokenizer(corpus);
    const ids = tokenizer.encode("sata");
    assert(ids.length >= 4, "tokenizer encodes word");
    assertEqual(tokenizer.decode(ids), "sata", "tokenizer round-trip");
    const rng = ml.createRng(20261226);
    const scalePitches = [];
    for (let degree = 0; degree < 7; degree += 1) {
      const pitch = daw.degreeToPitch(60, "major", degree);
      if (Number.isFinite(pitch)) scalePitches.push(pitch);
    }
    assert(scalePitches.length >= 5, "daw scale yields pitches");
    const melody = [];
    for (let step = 0; step < 32; step += 1) {
      const tokenId = ids[step % ids.length];
      const jitter = Math.floor(rng.next() * scalePitches.length);
      const pitch = scalePitches[(tokenId + jitter) % scalePitches.length];
      melody.push(pitch);
      assert(daw.isInScale(pitch, 0, "major"), `pitch ${pitch} in C major`);
    }
    const chord = daw.buildChord(60, "maj");
    assertDeepEqual(chord, [60, 64, 67], "C major triad");
    const rhythm = daw.euclideanRhythm(5, 16);
    assertEqual(sumOf(rhythm), 5, "euclidean rhythm hit count");
    const gated = melody.filter((_, index) => rhythm[index % rhythm.length] === 1);
    assert(gated.length > 0, "rhythm gates some melody notes");
    return {
      metrics: {
        vocabSize: tokenizer.vocabSize ?? tokenizer.idToToken?.length ?? null,
        melodyNotes: melody.length,
        gatedNotes: gated.length,
        meanPitch: roundTo(meanOf(melody), 3),
        firstPitches: melody.slice(0, 8),
      },
    };
  },
};
export const scenarioDbGraphMlRanking = {
  id: "db-graph-ml-ranking",
  title: "db3 module dependency graph ranked by pageRank, shuffled by ml2 rng",
  requires: ["db3", "ml2"],
  run(ctx) {
    const db = mod(ctx, "db3");
    const ml = mod(ctx, "ml2");
    const names = ["daw2", "browser2", "physics3", "ml2", "db3", "net3", "platformer", "security2"];
    const graph = db.createGraphDB();
    const nodes = new Map();
    for (const name of names) {
      nodes.set(name, graph.addNode({ labels: ["Module"], props: { name } }));
    }
    const edges = [
      ["daw2", "security2"],
      ["daw2", "db3"],
      ["platformer", "physics3"],
      ["platformer", "security2"],
      ["net3", "security2"],
      ["ml2", "daw2"],
      ["browser2", "platformer"],
      ["db3", "security2"],
    ];
    for (const [from, to] of edges) {
      graph.addEdge({ from: nodes.get(from).id, to: nodes.get(to).id, type: "DEPENDS_ON", props: {} });
    }
    const ranked = graph.pageRank();
    assertEqual(ranked.length, names.length, "pageRank covers all modules");
    const totalScore = sumOf(ranked.map((entry) => entry.score));
    assertClose(totalScore, 1, 0.01, "pageRank scores sum to ~1");
    const topId = ranked[0].id;
    const topName = names.find((name) => nodes.get(name).id === topId);
    assertEqual(topName, "security2", "most depended-on module ranks first");
    const reachable = graph.reachable(nodes.get("browser2").id);
    const reachableList = reachable instanceof Set ? [...reachable] : reachable;
    const reachableIds = new Set(
      (Array.isArray(reachableList) ? reachableList : []).map((item) => item.id || item),
    );
    assert(reachableIds.size >= 1, "reachability finds neighbours");
    const rng = ml.createRng(7);
    const shuffled = rng.shuffle([...names]);
    assertDeepEqual([...shuffled].sort(), [...names].sort(), "shuffle is a permutation");
    const snapshot = graph.serializeSnapshot ? graph.serializeSnapshot() : graph.snapshot();
    assert(snapshot !== null && snapshot !== undefined, "graph snapshot exists");
    return {
      metrics: {
        modules: names.length,
        edges: countOf(graph, "edgeCount"),
        topModule: topName,
        topScore: roundTo(ranked[0].score, 4),
        reachableFromBrowser2: reachableIds.size,
      },
    };
  },
};
export const scenarioNetSecurityEncryptedTransfer = {
  id: "net-security-encrypted-transfer",
  title: "security2 chacha20-poly1305 payload carried over net3 simulated link",
  requires: ["net3", "security2"],
  run(ctx) {
    const net = mod(ctx, "net3");
    const security = mod(ctx, "security2");
    const selfCheck = net.net3SelfCheck();
    assert(selfCheck && selfCheck.ok === true, "net3 self check ok");
    const key = new Uint8Array(32);
    const nonce = new Uint8Array(12);
    for (let index = 0; index < key.length; index += 1) key[index] = index * 7 + 1;
    for (let index = 0; index < nonce.length; index += 1) nonce[index] = index * 3 + 2;
    const plaintext = encoder.encode("sata andagi over quic-like streams, run10 e2e payload");
    const sealed = security.chacha20Poly1305Encrypt(key, nonce, plaintext);
    assert(sealed.ciphertext.length === plaintext.length, "ciphertext length preserved");
    assertEqual(sealed.tag.length, 16, "poly1305 tag length");
    const wire = new Uint8Array(sealed.tag.length + sealed.ciphertext.length);
    wire.set(sealed.tag, 0);
    wire.set(sealed.ciphertext, sealed.tag.length);
    const transfer = net.simulateTransfer({ packets: 1, size: wire.length });
    assert(transfer.received >= 1, "simulated link delivered packets");
    assertEqual(transfer.stats.bytesDelivered, wire.length, "all wire bytes delivered");
    const opened = security.chacha20Poly1305Decrypt(
      key,
      nonce,
      wire.slice(16),
      wire.slice(0, 16),
    );
    assertEqual(decoder.decode(opened), decoder.decode(plaintext), "decrypt round-trip");
    let tamperRejected = false;
    const tampered = Uint8Array.from(wire);
    tampered[tampered.length - 1] ^= 0xff;
    try {
      security.chacha20Poly1305Decrypt(key, nonce, tampered.slice(16), tampered.slice(0, 16));
    } catch {
      tamperRejected = true;
    }
    assert(tamperRejected, "tampered ciphertext rejected");
    return {
      metrics: {
        plaintextBytes: plaintext.length,
        wireBytes: wire.length,
        packetsDelivered: transfer.stats.delivered,
        tamperRejected,
        ciphertextPrefix: bytesToHexLocal(sealed.ciphertext.slice(0, 8)),
      },
    };
  },
};
export const scenarioSecurityTotpDbAudit = {
  id: "security-totp-db-audit",
  title: "security2 totp + password strength audited into db3 graph",
  requires: ["security2", "db3"],
  run(ctx) {
    const security = mod(ctx, "security2");
    const db = mod(ctx, "db3");
    const secret = security.generateTotpSecret();
    const secretBytes = secret.bytes || secret;
    assert(secretBytes.length >= 16, "totp secret length");
    const nowMs = 1766790000000;
    const code = security.totp(secretBytes, { timestamp: nowMs });
    const codeText = String(code.code ?? code);
    assert(/^\d{6,8}$/.test(codeText), `totp code shape ${codeText}`);
    const verified = security.verifyTotp(secretBytes, codeText, { timestamp: nowMs });
    assert(verified === true || verified?.valid === true || verified?.ok === true, "totp verifies");
    const passwords = ["sata", "Sata-Andagi-Cloud-Clock-2026!", "password123"];
    const graph = db.createGraphDB();
    const audit = graph.addNode({ labels: ["Audit"], props: { kind: "password-review" } });
    const strengths = passwords.map((password, index) => {
      const estimate = security.estimateStrength(password);
      const bits = estimate.bits ?? estimate.entropyBits ?? estimate.score ?? 0;
      const node = graph.addNode({
        labels: ["Credential"],
        props: { index, bits: Number(bits), hashPrefix: security.sha256Hex(password).slice(0, 12) },
      });
      graph.addEdge({ from: audit.id, to: node.id, type: "REVIEWED", props: {} });
      return Number(bits);
    });
    assert(strengths[1] > strengths[0], "long passphrase stronger than short word");
    assertEqual(graph.nodesByLabel("Credential").length, 3, "audit nodes stored");
    const exported = graph.exportJSON();
    assert(String(exported).includes("Credential") || typeof exported === "object", "export works");
    return {
      metrics: {
        totpDigits: codeText.length,
        strengths: strengths.map((value) => roundTo(value, 2)),
        auditNodes: countOf(graph, "nodeCount"),
      },
    };
  },
};
export const scenarioPhysicsPlatformerDeterminism = {
  id: "physics-platformer-determinism",
  title: "same inputs twice: physics3 stateHash and platformer snapshot digest match",
  requires: ["physics3", "platformer", "security2"],
  run(ctx) {
    const physics = mod(ctx, "physics3");
    const platformer = mod(ctx, "platformer");
    const security = mod(ctx, "security2");
    function runOnce() {
      const vehicle = physics.createVehicle();
      if (typeof vehicle.settle === "function") vehicle.settle();
      for (let step = 0; step < 90; step += 1) {
        vehicle.step({ throttle: step < 60 ? 1 : 0, brake: step < 60 ? 0 : 0.5, steer: 0.05 }, 1 / 60);
      }
      const game = platformer.createGame();
      for (let frame = 0; frame < 90; frame += 1) {
        game.step({ right: frame % 3 !== 0, jump: frame === 30 });
      }
      const snapshot = game.snapshot();
      return {
        vehicleHash: String(vehicle.stateHash()),
        speedKmh: roundTo(vehicle.speedKmh(), 6),
        playerX: roundTo(snapshot.player.x, 6),
        playerY: roundTo(snapshot.player.y, 6),
        frame: game.frame,
      };
    }
    const first = runOnce();
    const second = runOnce();
    assertDeepEqual(first, second, "deterministic rerun");
    const digest = digestOf(first, security);
    assertEqual(digest, digestOf(second, security), "digest deterministic");
    assertInRange(first.speedKmh, 0, 400, "speed sane");
    return { metrics: { ...first, digestPrefix: digest.slice(0, 16) } };
  },
};
export const scenarioMlTensorDawRenderStats = {
  id: "ml-tensor-daw-render",
  title: "daw2 rendered audio statistics summarised with ml2 tensors",
  requires: ["daw2", "ml2"],
  run(ctx) {
    const daw = mod(ctx, "daw2");
    const ml = mod(ctx, "ml2");
    const project = daw.createDemoProject();
    const rendered = daw.renderProject(project);
    const samples = extractSamples(rendered);
    assert(samples.length > 100, `rendered samples ${samples.length}`);
    assert(samples.every((value) => Number.isFinite(value)), "samples finite");
    let peak = 0;
    for (const value of samples) peak = Math.max(peak, Math.abs(value));
    assertInRange(peak, 0, 4, "peak sane");
    const tensor = ml.zeros([1, 4]);
    assert(tensor && tensor.shape[1] === 4, "ml tensor shape");
    const rms = Math.sqrt(meanOf(samples.map((value) => value * value)));
    const zeroCrossings = countZeroCrossings(samples);
    const softmaxInput = [peak, rms, zeroCrossings / samples.length];
    const probabilities = softmaxLocal(softmaxInput);
    assertClose(sumOf(probabilities), 1, 1e-9, "softmax sums to one");
    if (typeof ml.softmaxRows === "function") {
      const rows = ml.softmaxRows(ml.varFromRows ? ml.varFromRows([[1, 2, 3]]) : [[1, 2, 3]]);
      assert(rows !== null && rows !== undefined, "ml softmaxRows callable");
    }
    return {
      metrics: {
        samples: samples.length,
        peak: roundTo(peak, 6),
        rms: roundTo(rms, 6),
        zeroCrossingRate: roundTo(zeroCrossings / samples.length, 6),
      },
    };
  },
};
function extractSamples(rendered) {
  if (!rendered) return [];
  if (ArrayBuffer.isView(rendered) || Array.isArray(rendered)) return Array.from(rendered);
  for (const key of ["samples", "data", "left", "mono", "buffer", "audio"]) {
    const value = rendered[key];
    if (ArrayBuffer.isView(value) || Array.isArray(value)) return Array.from(value);
    if (value && typeof value === "object") {
      const nested = extractSamples(value);
      if (nested.length > 0) return nested;
    }
  }
  if (Array.isArray(rendered.channels) && rendered.channels.length > 0) {
    return extractSamples(rendered.channels[0]);
  }
  return [];
}
function countZeroCrossings(samples) {
  let count = 0;
  for (let index = 1; index < samples.length; index += 1) {
    if ((samples[index - 1] < 0 && samples[index] >= 0) ||
        (samples[index - 1] >= 0 && samples[index] < 0)) {
      count += 1;
    }
  }
  return count;
}
function softmaxLocal(values) {
  const max = Math.max(...values);
  const exps = values.map((value) => Math.exp(value - max));
  const total = sumOf(exps);
  return exps.map((value) => value / total);
}
export const scenarioBrowser2ScriptBridge = {
  id: "browser2-script-bridge",
  title: "browser2 pawscript evaluates arithmetic that feeds platformer + daw2",
  requires: ["browser2", "platformer", "daw2"],
  run(ctx) {
    const browser = mod(ctx, "browser2");
    const platformer = mod(ctx, "platformer");
    const daw = mod(ctx, "daw2");
    const picked = pickFunction(browser, "browser2", [
      "runSource",
      "evaluate",
      "runScript",
      "run",
      "interpret",
      "evalPawScript",
      "execute",
    ]);
    const source = "let x = 6; let y = 7; x * y;";
    let result;
    try {
      result = picked.fn(source);
    } catch {
      result = picked.fn(source, {});
    }
    const value = Number(result?.value ?? result?.result ?? result);
    if (!Number.isFinite(value)) {
      throw new SkipScenario(`browser2 ${picked.name} returned non-numeric result`);
    }
    assertEqual(value, 42, "pawscript arithmetic");
    const levels = platformer.listLevelSummaries();
    const level = levels[value % levels.length];
    const pitch = daw.degreeToPitch(60, "major", value % 7);
    assert(Number.isFinite(pitch), "script result maps to pitch");
    return {
      metrics: { evaluator: picked.name, value, levelId: level.id, pitch },
    };
  },
};
export const scenarioNetVarintSecurityDigest = {
  id: "net-varint-security-digest",
  title: "net3 varint boundary values digested by security2 sha256/sha512",
  requires: ["net3", "security2"],
  run(ctx) {
    const net = mod(ctx, "net3");
    const security = mod(ctx, "security2");
    const values = [0, 1, 63, 64, 16383, 16384, 1073741823, 4294967295];
    const encoded = values.map((value) => net.encodeVarint(value));
    const decoded = encoded.map((bytes) => net.decodeVarint(bytes).value);
    assertDeepEqual(decoded, values, "varint boundary round-trip");
    const lengths = encoded.map((bytes) => bytes.length);
    assert(lengths[0] === 1 && lengths[lengths.length - 1] >= 4, "varint lengths grow");
    const joined = concatChunks(encoded);
    const digest256 = security.sha256Hex(joined);
    const digest512 = security.sha512Hex ? security.sha512Hex(joined) : null;
    assertEqual(digest256.length, 64, "sha256 length");
    if (digest512) assertEqual(digest512.length, 128, "sha512 length");
    const hmac = security.hmacSha256("run10-key", joined);
    assert(hmac.length === 32 || String(hmac).length >= 32, "hmac produced");
    return {
      metrics: {
        values: values.length,
        encodedBytes: joined.length,
        lengths,
        digestPrefix: digest256.slice(0, 16),
      },
    };
  },
};
export const scenarioPlatformerLevelsDbCatalog = {
  id: "platformer-levels-db-catalog",
  title: "platformer level catalog stored and queried in db3, themed by daw2 scale",
  requires: ["platformer", "db3", "daw2"],
  run(ctx) {
    const platformer = mod(ctx, "platformer");
    const db = mod(ctx, "db3");
    const daw = mod(ctx, "daw2");
    const levels = platformer.listLevelSummaries();
    assert(levels.length >= 3, "builtin levels exist");
    const graph = db.createGraphDB();
    let previous = null;
    levels.forEach((level, index) => {
      const node = graph.addNode({
        labels: ["Level"],
        props: {
          levelId: level.id,
          name: level.name,
          theme: level.theme,
          parTime: level.parTime,
          width: level.width,
          pitch: daw.degreeToPitch(60, "major", index % 7),
        },
      });
      if (previous) {
        graph.addEdge({ from: previous.id, to: node.id, type: "NEXT_LEVEL", props: { index } });
      }
      previous = node;
    });
    assertEqual(graph.nodesByLabel("Level").length, levels.length, "catalog stored");
    assertEqual(countOf(graph, "edgeCount"), levels.length - 1, "level chain edges");
    const first = graph.nodesByLabel("Level")[0];
    const neighbours = graph.neighbors(first.id);
    assert(Array.isArray(neighbours) && neighbours.length >= 1, "first level has neighbour");
    const totalPar = sumOf(levels.map((level) => level.parTime || 0));
    assert(totalPar > 0, "par times positive");
    return {
      metrics: {
        levels: levels.length,
        totalParTime: totalPar,
        firstLevel: levels[0].id,
        lastLevel: levels[levels.length - 1].id,
      },
    };
  },
};
export const scenarioMlRngPhysicsTrafficSeed = {
  id: "ml-rng-physics-seed",
  title: "ml2 rng seeds physics3 vehicle variants and platformer rng agrees on shape",
  requires: ["ml2", "physics3", "platformer"],
  run(ctx) {
    const ml = mod(ctx, "ml2");
    const physics = mod(ctx, "physics3");
    const platformer = mod(ctx, "platformer");
    const rng = ml.createRng(99);
    const presets = typeof physics.listPresets === "function" ? physics.listPresets() : [];
    const presetNames = presets.map((preset) => preset.name || preset.id || String(preset));
    const speeds = [];
    for (let variant = 0; variant < 3; variant += 1) {
      const throttle = 0.5 + rng.next() * 0.5;
      const vehicle = physics.createVehicle(presetNames[variant % Math.max(1, presetNames.length)]);
      if (typeof vehicle.settle === "function") vehicle.settle();
      for (let step = 0; step < 60; step += 1) {
        vehicle.step({ throttle, steer: 0 }, 1 / 60);
      }
      speeds.push(roundTo(vehicle.speedKmh(), 4));
      assertFinite(vehicle.speedKmh(), "variant speed finite");
    }
    assert(Math.max(...speeds) > 0, "at least one variant moved");
    const platformerRng = new platformer.SeededRng(99);
    const draws = [platformerRng.next(), platformerRng.next(), platformerRng.next()];
    assert(draws.every((value) => value >= 0 && value < 1), "platformer rng in [0,1)");
    const mlAgain = ml.createRng(99);
    assertEqual(mlAgain.next(), ml.createRng(99).next(), "ml rng deterministic seed");
    return {
      metrics: { presets: presetNames.slice(0, 5), speedsKmh: speeds, platformerDraws: draws.map((v) => roundTo(v, 6)) },
    };
  },
};
export const scenarioFullPipelineDigest = {
  id: "full-pipeline-digest",
  title: "all available modules contribute one canonical digest (missing ones reported)",
  requires: ["daw2", "physics3", "ml2", "db3", "net3", "platformer", "security2"],
  run(ctx) {
    const contributions = {};
    const daw = mod(ctx, "daw2");
    contributions.dawChord = daw.buildChord(65, "maj7");
    const physics = mod(ctx, "physics3");
    contributions.physicsVersion = physics.PHYSICS3_VERSION || "unknown";
    contributions.vehiclePresets = physics.listPresets().length;
    const ml = mod(ctx, "ml2");
    contributions.mlDraw = roundTo(ml.createRng(1).next(), 9);
    const db = mod(ctx, "db3");
    const graph = db.createGraphDB();
    graph.addNode({ labels: ["Run"], props: { id: "run10" } });
    contributions.dbNodes = countOf(graph, "nodeCount");
    const net = mod(ctx, "net3");
    contributions.netSelfCheck = net.net3SelfCheck().ok;
    const platformer = mod(ctx, "platformer");
    contributions.platformerLevels = platformer.listLevelSummaries().length;
    const security = mod(ctx, "security2");
    contributions.securityVersion = security.SECURITY2_VERSION || "unknown";
    const browserEntry = ctx.registry.byName.get("browser2");
    contributions.browser2Available = Boolean(browserEntry && browserEntry.ok);
    contributions.browser2Exports = browserEntry ? browserEntry.exportCount : 0;
    const canonical = canonicalStringify(contributions);
    const digest = security.sha256Hex(canonical);
    assertEqual(digest.length, 64, "pipeline digest");
    assert(contributions.netSelfCheck === true, "net ok in pipeline");
    return { metrics: { ...contributions, digestPrefix: digest.slice(0, 16) } };
  },
};
export const ALL_SCENARIOS = Object.freeze([
  scenarioDawToDbToNet,
  scenarioPlatformerPhysicsHashChain,
  scenarioMlTokenizerToDawMelody,
  scenarioDbGraphMlRanking,
  scenarioNetSecurityEncryptedTransfer,
  scenarioSecurityTotpDbAudit,
  scenarioPhysicsPlatformerDeterminism,
  scenarioMlTensorDawRenderStats,
  scenarioBrowser2ScriptBridge,
  scenarioNetVarintSecurityDigest,
  scenarioPlatformerLevelsDbCatalog,
  scenarioMlRngPhysicsTrafficSeed,
  scenarioFullPipelineDigest,
]);
export function scenarioById(id) {
  return ALL_SCENARIOS.find((scenario) => scenario.id === id) || null;
}
export function scenariosRequiring(moduleName) {
  return ALL_SCENARIOS.filter((scenario) => scenario.requires.includes(moduleName));
}
