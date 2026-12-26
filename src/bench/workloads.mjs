import { runPawLang, parse as parsePawLang } from "../pawlang/index.mjs";
import { compile as compileWasm, runMainSync } from "../compiler/index.mjs";
import { runPawVM, compile as compileBytecode } from "../vm/index.mjs";
import { bootKernel, VFS, Scheduler } from "../kernel/index.mjs";
import {
  sha256Hex, hmacSha256Hex, pbkdf2Sha256, parseJson, stringifyJson,
  parseCsv, stringifyCsv, compileRegex,
} from "../stdlib/index.mjs";
import {
  Framebuffer, createDemoMap, gaussianBlur, floydSteinberg, invert,
} from "../graphics/index.mjs";
import { WavetableSynth, renderDemoStereo } from "../audio/index.mjs";
import {
  createSim, stepSim, botInput, checksumState, RollbackSession,
  createRngState, rngNextInt, INPUT_NONE, makeSnapshotPacket,
  applySnapshotPacket,
} from "../netcode/index.mjs";
import { BenchSuite } from "./framework.mjs";
import { checksumValue } from "./stats.mjs";

export const FIB_PROGRAM = `
fn fib(n) {
  if n < 2 { return n }
  return fib(n - 1) + fib(n - 2)
}
print(fib(18))
`;

export const SORT_PROGRAM = `
seed_random(42)
let xs = []
for i in 0..139 {
  xs.push(random(0, 10000))
}
let n = len(xs)
for i in 0..(n - 2) {
  for j in 0..(n - i - 2) {
    if xs[j] > xs[j + 1] {
      let tmp = xs[j]
      xs[j] = xs[j + 1]
      xs[j + 1] = tmp
    }
  }
}
let total = 0
for x in xs { total += x }
print(total)
print(xs[0])
print(xs[n - 1])
`;

export const STRING_PROGRAM = `
let words = []
for i in 0..300 {
  words.push("cloud" + str(i % 17))
}
let joined = join(words, "-")
let parts = split(joined, "-")
let shout = upper(joined)
print(len(joined))
print(len(parts))
print(len(shout))
`;

export const LOOP_PROGRAM = `
let total = 0
for i in 1..20000 {
  if i % 3 == 0 { total += i }
  if i % 7 == 0 { total -= 1 }
}
print(total)
`;

function outputChecksum(result) {
  return checksumValue(result.output.join("\n"));
}

function seededInputs(seed, frames) {
  const rng = createRngState(seed);
  const out = [];
  let dir = rngNextInt(rng, 4);
  for (let f = 0; f < frames; f++) {
    if (rngNextInt(rng, 8) === 0) dir = rngNextInt(rng, 4);
    out.push(rngNextInt(rng, 16) === 0 ? INPUT_NONE : dir);
  }
  return out;
}

function makeJsonDocument(rows) {
  const doc = { name: "templeos-paw", version: 2, players: [], meta: { soft: true, clouds: rows } };
  for (let i = 0; i < rows; i++) {
    doc.players.push({
      id: i,
      name: `player-${i}`,
      score: (i * 37) % 1000,
      tags: ["paw", `lane-${i % 4}`],
      alive: i % 3 !== 0,
      pos: { x: i % 32, y: (i * 7) % 24 },
    });
  }
  return doc;
}

function makeCsvText(rows) {
  const lines = ["id,name,score,note"];
  for (let i = 0; i < rows; i++) {
    lines.push(`${i},"player, ${i}",${(i * 53) % 500},"note ""${i % 9}"""`);
  }
  return lines.join("\n");
}

function makeTextCorpus(paragraphs) {
  const sentence = "osaka watched the clouds drift over the paw temple while sata andagi cooled nearby. ";
  return sentence.repeat(paragraphs);
}

export function createWorkloads(scale = 1) {
  const s = (n) => Math.max(1, Math.round(n * scale));
  const workloads = [];
  const add = (group, name, description, fn, options = {}) => {
    workloads.push({ group, name, description, fn, ...options });
  };

  add("pawlang", "pawlang/fib18-interpreter", "recursive fib(18) in the tree-walking interpreter", () => {
    return outputChecksum(runPawLang(FIB_PROGRAM));
  });
  add("pawlang", "pawlang/bubble-sort", "seeded bubble sort of 140 elements in PawLang", () => {
    return outputChecksum(runPawLang(SORT_PROGRAM));
  });
  add("pawlang", "pawlang/strings", "build, join, split and uppercase 300 words in PawLang", () => {
    return outputChecksum(runPawLang(STRING_PROGRAM));
  });
  add("pawlang", "pawlang/parse", "lex and parse the sort program without running it", () => {
    const ast = parsePawLang(SORT_PROGRAM);
    return checksumValue(JSON.stringify(ast).length);
  });

  add("compiler", "compiler/compile-fib", "typecheck, optimize and emit wasm for fib", () => {
    const compiled = compileWasm(FIB_PROGRAM);
    return checksumValue(compiled.wasm.length) ^ checksumValue(compiled.exports);
  });
  add("compiler", "compiler/compile-and-run", "compile fib to wasm and run main", () => {
    const compiled = compileWasm(FIB_PROGRAM);
    return outputChecksum(runMainSync(compiled.wasm));
  });
  add("compiler", "compiler/wasm-run-precompiled", "run precompiled fib wasm (compile excluded)", (ctx) => {
    return outputChecksum(runMainSync(ctx.wasm));
  }, { setup: () => ({ wasm: compileWasm(FIB_PROGRAM).wasm }) });
  add("compiler", "compiler/loop-wasm", "compile and run a 20000-iteration loop as wasm", () => {
    const compiled = compileWasm(LOOP_PROGRAM);
    return outputChecksum(runMainSync(compiled.wasm));
  });

  add("vm", "vm/fib18-bytecode", "recursive fib(18) on the bytecode VM", () => {
    return outputChecksum(runPawVM(FIB_PROGRAM));
  }, { samples: 7, warmupIterations: 1, warmupMs: 0 });
  add("vm", "vm/loop-bytecode", "20000-iteration loop on the bytecode VM", () => {
    return outputChecksum(runPawVM(LOOP_PROGRAM));
  }, { samples: 7, warmupIterations: 1, warmupMs: 0 });
  add("vm", "vm/compile-bytecode", "compile the sort program to bytecode without running", () => {
    const proto = compileBytecode(SORT_PROGRAM);
    return checksumValue(proto.code.length) ^ checksumValue(proto.constants.length);
  });

  add("kernel", "kernel/boot", "boot a fresh kernel (permissions, VFS, scheduler, allocator)", () => {
    const kernel = bootKernel({});
    return checksumValue(kernel.stats().filesystem.totalInodes) ^ kernel.dmesg(100).length;
  }, { samples: 9, warmupIterations: 1, warmupMs: 0 });
  add("kernel", "kernel/vfs-file-ops", `create, write, read and stat ${s(200)} files`, () => {
    const vfs = new VFS({});
    vfs.mkdirp("/home/osaka/bench");
    let acc = 0;
    for (let i = 0; i < s(200); i++) {
      const path = `/home/osaka/bench/file-${i}.txt`;
      vfs.writeFile(path, `sata andagi number ${i}\n`.repeat(4));
      acc ^= checksumValue(vfs.readText(path));
      acc ^= vfs.stat(path).size;
    }
    acc ^= vfs.readdir("/home/osaka/bench").length;
    return acc >>> 0;
  });
  add("kernel", "kernel/vfs-tree-walk", "build a directory tree and fsck it", () => {
    const vfs = new VFS({});
    for (let d = 0; d < s(24); d++) {
      vfs.mkdirp(`/tree/branch-${d}/leaf`);
      for (let f = 0; f < 8; f++) {
        vfs.writeFile(`/tree/branch-${d}/leaf/f${f}.paw`, `print(${d * 8 + f})`);
      }
      vfs.symlink(`/tree/branch-${d}/leaf/f0.paw`, `/tree/branch-${d}/first`);
    }
    const report = vfs.fsck();
    return checksumValue(report.ok) ^ vfs.readdir("/tree").length;
  });
  add("kernel", "kernel/scheduler", `spawn ${s(64)} processes and tick the scheduler`, () => {
    const scheduler = new Scheduler({ baseQuantum: 2 });
    for (let i = 0; i < s(64); i++) {
      scheduler.spawn(`task-${i}`, { priority: (i % 21) - 10 });
    }
    const trace = scheduler.tick(s(800));
    return checksumValue(trace.length) ^ scheduler.contextSwitches;
  });

  const hashInput = "sata-andagi-cloud-".repeat(s(3600));
  add("stdlib", "stdlib/sha256", `sha256 of ${hashInput.length} bytes`, () => {
    return checksumValue(sha256Hex(hashInput));
  });
  add("stdlib", "stdlib/hmac-pbkdf2", "hmac-sha256 plus pbkdf2 with 2000 iterations", () => {
    const mac = hmacSha256Hex("cloud-key", hashInput.slice(0, 4096));
    const key = pbkdf2Sha256("osaka", "salt-of-paws", 2000, 32);
    return checksumValue(mac) ^ checksumValue(key);
  });
  const jsonText = stringifyJson(makeJsonDocument(s(240)));
  add("stdlib", "stdlib/json-parse", `parse ${jsonText.length} bytes of JSON`, () => {
    const doc = parseJson(jsonText);
    return checksumValue(doc.players.length) ^ doc.players[17].score;
  });
  add("stdlib", "stdlib/json-stringify", "stringify a 240-player document", (ctx) => {
    return checksumValue(stringifyJson(ctx.doc).length);
  }, { setup: () => ({ doc: makeJsonDocument(s(240)) }) });
  const csvText = makeCsvText(s(400));
  add("stdlib", "stdlib/csv-parse", `parse ${s(400)} CSV rows with quoted fields`, () => {
    const rows = parseCsv(csvText);
    return checksumValue(rows.length) ^ checksumValue(rows[rows.length - 1][1]);
  });
  add("stdlib", "stdlib/csv-roundtrip", "parse then re-stringify CSV", () => {
    const rows = parseCsv(csvText);
    return checksumValue(stringifyCsv(rows).length);
  });
  const corpus = makeTextCorpus(s(160));
  add("stdlib", "stdlib/regex-scan", "regex exec across a text corpus", () => {
    const re = compileRegex("clouds?|sata andagi|paw temple");
    let count = 0;
    let at = 0;
    for (;;) {
      const match = re.exec(corpus, at);
      if (!match) break;
      count++;
      at = match.end > at ? match.end : at + 1;
    }
    return count;
  });
  add("stdlib", "stdlib/regex-replace", "regex replace across a text corpus", () => {
    const re = compileRegex("cloud", "g");
    return checksumValue(re.replace(corpus, "kumo").length);
  });

  add("graphics", "graphics/raycaster-frame", "render one 320x200 raycaster frame with floor and ceiling", (ctx) => {
    ctx.angle += 0.05;
    const depth = ctx.raycaster.render(ctx.fb, { x: 2.5, y: 2.5, angle: ctx.angle }, {
      floorTexture: "checker",
      ceilingTexture: "stars",
    });
    return checksumValue(depth[160]) ^ new Set(ctx.fb.pixels).size;
  }, {
    samples: 7, warmupIterations: 1, warmupMs: 0,
    setup: () => ({
      raycaster: createDemoMap(),
      fb: new Framebuffer(320, 200, 0),
      angle: 0,
    }),
  });
  add("graphics", "graphics/filters", "gaussian blur, floyd-steinberg and invert on 320x200", (ctx) => {
    const fb = new Framebuffer(320, 200, 0);
    fb.pixels.set(ctx.pixels);
    gaussianBlur(fb);
    floydSteinberg(fb);
    invert(fb);
    let acc = 0;
    for (let i = 0; i < fb.pixels.length; i += 97) acc = (acc * 31 + fb.pixels[i]) >>> 0;
    return acc;
  }, {
    samples: 7, warmupIterations: 1, warmupMs: 0,
    setup: () => {
      const fb = new Framebuffer(320, 200, 0);
      const raycaster = createDemoMap();
      raycaster.render(fb, { x: 2.5, y: 2.5, angle: 0.3 }, { floorTexture: "checker" });
      return { pixels: Uint8Array.from(fb.pixels) };
    },
  });

  add("audio", "audio/synth-render-1s", "render one second of a four-note synth chord", () => {
    const synth = new WavetableSynth({
      sampleRate: 44100,
      waveform: "sawtooth",
      cutoff: 2800,
      envelope: { attack: 0.01, decay: 0.2, sustain: 0.6, release: 0.3 },
    });
    for (const midi of [60, 64, 67, 72]) synth.noteOn(midi, 90);
    const samples = synth.render(44100);
    let peak = 0;
    let energy = 0;
    for (let i = 0; i < samples.length; i += 13) {
      peak = Math.max(peak, Math.abs(samples[i]));
      energy += samples[i] * samples[i];
    }
    return checksumValue(peak) ^ checksumValue(energy);
  });
  add("audio", "audio/demo-stereo-mix", "render the demo chord through reverb and delay buses", () => {
    const { left, right } = renderDemoStereo({ sampleRate: 22050 });
    let acc = 0;
    for (let i = 0; i < left.length; i += 29) {
      acc = checksumValue(left[i] + right[i], acc);
    }
    return acc ^ left.length;
  });

  const netConfig = { seed: 1234, playerCount: 4, width: 32, height: 24, respawnFrames: 30 };
  add("netcode", "netcode/sim-bots", `simulate ${s(1000)} bot-vs-bot frames`, () => {
    const state = createSim(netConfig);
    for (let f = 0; f < s(1000) && !state.finished; f++) {
      stepSim(state, state.snakes.map((snake) => botInput(state, snake.id)));
    }
    return checksumState(state) >>> 0;
  });
  add("netcode", "netcode/rollback-resim", "300 frames with remote inputs arriving 6 frames late", () => {
    const delay = 2;
    const remoteDelay = 6;
    const frames = s(300);
    const local = seededInputs(21, frames);
    const remote = [null, seededInputs(22, frames + 1), seededInputs(23, frames + 1), seededInputs(24, frames + 1)];
    const session = new RollbackSession(netConfig, { localPlayerId: 0, inputDelay: delay });
    for (let tick = 0; tick < frames; tick++) {
      session.submitLocalInput(local[tick]);
      session.advance();
      const deliverFrame = tick + 1 - remoteDelay;
      if (deliverFrame >= 1) {
        for (let p = 1; p < 4; p++) session.receiveRemoteInput(p, deliverFrame, remote[p][deliverFrame]);
      }
    }
    return (session.currentChecksum() ^ session.stats.rollbacks) >>> 0;
  });
  add("netcode", "netcode/snapshot-roundtrip", "serialize, compress, decompress and restore a mid-game state", (ctx) => {
    const packet = makeSnapshotPacket(ctx.state);
    const restored = applySnapshotPacket(packet.packed);
    return (restored.checksum ^ packet.raw.length) >>> 0;
  }, {
    setup: () => {
      const state = createSim(netConfig);
      for (let f = 0; f < 240 && !state.finished; f++) {
        stepSim(state, state.snakes.map((snake) => botInput(state, snake.id)));
      }
      return { state };
    },
  });

  return workloads;
}

export function createWorkloadSuite(scale = 1, suiteName = "templeos-paw run2 benchmarks") {
  const suite = new BenchSuite(suiteName);
  for (const workload of createWorkloads(scale)) suite.addDef(workload);
  return suite;
}

export async function runWorkloadBenchmarks(options = {}) {
  const suite = createWorkloadSuite(options.scale ?? 1, options.suiteName);
  return suite.run(options);
}

export function workloadGroups(scale = 1) {
  const groups = new Map();
  for (const workload of createWorkloads(scale)) {
    if (!groups.has(workload.group)) groups.set(workload.group, []);
    groups.get(workload.group).push(workload.name);
  }
  return Object.fromEntries(groups);
}
