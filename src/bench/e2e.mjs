import { runPawLang, createInterpreter } from "../pawlang/index.mjs";
import { compile as compileWasm, runMainSync, instantiateSync, readArray, readString } from "../compiler/index.mjs";
import { runPawVM } from "../vm/index.mjs";
import { bootKernel } from "../kernel/index.mjs";
import {
  sha256Hex, hmacSha256Hex, parseJson, stringifyJson, parseCsv,
  stringifyCsv, compileRegex, deepEqual,
} from "../stdlib/index.mjs";
import { Framebuffer, createDemoMap } from "../graphics/index.mjs";
import { WavetableSynth } from "../audio/index.mjs";
import {
  createSim, stepSim, checksumState, RollbackSession, createRngState,
  rngNextInt, INPUT_NONE,
} from "../netcode/index.mjs";

export class ScenarioAssert extends Error {
  constructor(message) {
    super(message);
    this.name = "ScenarioAssert";
  }
}

export function assertOk(value, message = "expected a truthy value") {
  if (!value) throw new ScenarioAssert(message);
  return value;
}

export function assertEqual(actual, expected, message = "") {
  if (!Object.is(actual, expected)) {
    throw new ScenarioAssert(
      `${message ? `${message}: ` : ""}expected ${show(expected)}, got ${show(actual)}`,
    );
  }
  return actual;
}

export function assertDeepEqual(actual, expected, message = "") {
  if (!deepEqual(actual, expected)) {
    throw new ScenarioAssert(
      `${message ? `${message}: ` : ""}expected ${show(expected)}, got ${show(actual)}`,
    );
  }
  return actual;
}

export function assertIncludes(haystack, needle, message = "") {
  const found = Array.isArray(haystack)
    ? haystack.includes(needle)
    : String(haystack).includes(needle);
  if (!found) {
    throw new ScenarioAssert(
      `${message ? `${message}: ` : ""}${show(needle)} not found in ${show(haystack)}`,
    );
  }
}

function show(value) {
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    text = String(value);
  }
  if (text === undefined) text = String(value);
  return text.length > 200 ? `${text.slice(0, 200)}...` : text;
}

export class SkipScenario extends Error {
  constructor(reason) {
    super(reason);
    this.name = "SkipScenario";
  }
}

function scenarioBootVfs() {
  const kernel = bootKernel({ hostname: "templeos-paw-e2e" });
  assertOk(kernel.booted, "kernel reports booted");
  assertOk(kernel.dmesg(20).length > 0, "boot left a dmesg trail");
  const vfs = kernel.vfs;
  vfs.mkdirp("/home/osaka/docs");
  vfs.writeFile("/home/osaka/docs/note.txt", "hello clouds");
  vfs.appendFile("/home/osaka/docs/note.txt", "!");
  assertEqual(vfs.readText("/home/osaka/docs/note.txt"), "hello clouds!");
  vfs.rename("/home/osaka/docs/note.txt", "/home/osaka/docs/renamed.txt");
  assertOk(!vfs.exists("/home/osaka/docs/note.txt"), "rename removed the old path");
  vfs.symlink("/home/osaka/docs/renamed.txt", "/motd-link");
  assertEqual(vfs.readText("/motd-link"), "hello clouds!");
  assertEqual(vfs.realpath("/motd-link"), "/home/osaka/docs/renamed.txt");
  assertDeepEqual(vfs.readdir("/home/osaka/docs"), ["renamed.txt"]);
  assertOk(vfs.fsck().ok, "fsck is clean after file operations");
  const stats = kernel.stats();
  assertEqual(stats.hostname, "templeos-paw-e2e");
  assertOk(stats.filesystem.usedInodes > 0, "filesystem accounts inodes");
  return { dmesgLines: kernel.dmesg(100).length, usedInodes: stats.filesystem.usedInodes };
}

function scenarioKernelSnapshot() {
  const kernel = bootKernel({});
  kernel.vfs.mkdirp("/save");
  kernel.vfs.writeFile("/save/state.txt", "before snapshot");
  const envelope = kernel.snapshot({ label: "e2e" });
  assertOk(kernel.verifySnapshot(envelope), "snapshot envelope verifies");
  kernel.vfs.writeFile("/save/state.txt", "after snapshot");
  kernel.vfs.writeFile("/save/extra.txt", "should vanish on restore");
  kernel.restore(envelope);
  assertEqual(kernel.vfs.readText("/save/state.txt"), "before snapshot");
  assertOk(!kernel.vfs.exists("/save/extra.txt"), "restore rolls back new files");
  return { label: "e2e" };
}

function scenarioKernelProgram() {
  const kernel = bootKernel({});
  kernel.registerProgram("greeter", function* greeter(ctx) {
    yield ctx.syscall("write", { fd: 1, data: "ohayo " });
    yield ctx.sleep(3);
    yield ctx.syscall("write", { fd: 1, data: "sekai" });
    return 7;
  });
  const proc = kernel.spawn("greeter", { program: "greeter" });
  const result = kernel.runUntilIdle(200);
  assertOk(result.idle, "kernel reaches idle after the program exits");
  const pcb = kernel.scheduler.get(proc.pid);
  assertOk(["zombie", "terminated"].includes(pcb.state), `process finished, state=${pcb.state}`);
  assertEqual(pcb.exitCode, 7);
  return { pid: proc.pid, exitCode: pcb.exitCode };
}

function scenarioPawlangStdlib() {
  const program = `
seed_random(7)
let dice = [random(1, 6), random(1, 6), random(1, 6)]
let words = split("sata andagi cloud", " ")
print(join(words, "-"))
print(upper(words[0]))
print(len(words))
print(dice[0] + dice[1] + dice[2])
let total = 0
for i in range(1, 11) { total += i }
print(total)
`;
  const first = runPawLang(program);
  const second = runPawLang(program);
  assertDeepEqual(first.output, second.output, "seeded program is deterministic");
  assertEqual(first.output[0], "sata-andagi-cloud");
  assertEqual(first.output[1], "SATA");
  assertEqual(first.output[2], "3");
  assertEqual(first.output[4], "55");
  const repl = createInterpreter({});
  repl.eval("let x = 40");
  const answer = repl.eval("x + 2");
  assertEqual(answer.value, 42, "interpreter keeps its environment between evals");
  return { output: first.output };
}

export const DIFFERENTIAL_PROGRAMS = [
  {
    name: "fib-recursion",
    source: "fn fib(n) { if n < 2 { return n } return fib(n - 1) + fib(n - 2) }\nprint(fib(15))",
  },
  {
    name: "loop-sum",
    source: "let s = 0\nfor i in 1..100 { s += i }\nprint(s)",
  },
  {
    name: "string-build",
    source: "let out = \"\"\nfor i in 0..5 { out += \"paw\" }\nprint(out)\nprint(len(out))",
  },
  {
    name: "array-index",
    source: "let xs = [10, 20, 30, 40]\nprint(xs[0] + xs[3])\nprint(len(xs))",
  },
  {
    name: "branching",
    source: "fn classify(n) { if n < 0 { return \"neg\" } if n == 0 { return \"zero\" } return \"pos\" }\nprint(classify(-3))\nprint(classify(0))\nprint(classify(9))",
  },
  {
    name: "factorial-loop",
    source: "fn fact(n) { let r = 1\n for i in 1..n { r *= i }\n return r }\nprint(fact(10))",
  },
];

function scenarioDifferential() {
  const checked = [];
  for (const program of DIFFERENTIAL_PROGRAMS) {
    const interpreted = runPawLang(program.source).output;
    const vm = runPawVM(program.source).output;
    const compiled = compileWasm(program.source);
    const wasm = runMainSync(compiled.wasm).output;
    assertDeepEqual(vm, interpreted, `${program.name}: VM vs interpreter`);
    assertDeepEqual(wasm, interpreted, `${program.name}: wasm compiler vs interpreter`);
    checked.push({ name: program.name, output: interpreted });
  }
  return { programs: checked };
}

function scenarioCompilerExports() {
  const compiled = compileWasm(`
fn fib(n) { if n < 2 { return n } return fib(n - 1) + fib(n - 2) }
fn make() { return [10, 20, 30] }
fn label() { return "sata andagi" }
`);
  assertIncludes(compiled.exports, "fib");
  const { exports } = instantiateSync(compiled.wasm);
  assertEqual(exports.fib(15), 610);
  assertDeepEqual(readArray(exports.memory, exports.make()), [10, 20, 30]);
  assertEqual(readString(exports.memory, exports.label()), "sata andagi");
  return { exports: compiled.exports };
}

function scenarioStdlibRoundtrips() {
  const doc = { paw: [1, 2.5, true, null], cloud: { soft: "yes" }, n: -12 };
  assertDeepEqual(parseJson(stringifyJson(doc)), doc, "JSON roundtrip");
  const rows = [["name", "note"], ["osaka", "sata, andagi"], ["cwel", "said \"hi\""]];
  assertDeepEqual(parseCsv(stringifyCsv(rows)), rows, "CSV roundtrip with quoting");
  assertEqual(
    sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    "sha256 known vector",
  );
  const macA = hmacSha256Hex("key", "message");
  const macB = hmacSha256Hex("key", "message!");
  assertOk(macA !== macB, "hmac changes with the message");
  const match = compileRegex("p(w+)").exec("a pwww b");
  assertOk(match, "regex matched");
  assertEqual(match.groups[0], "www");
  assertEqual(compileRegex("cloud", "g").replace("cloud cloud", "kumo"), "kumo kumo");
  return { sha256: sha256Hex("abc").slice(0, 12) };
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

function scenarioNetcodeRollback() {
  const config = { seed: 99, playerCount: 4, width: 32, height: 24, respawnFrames: 30 };
  const delay = 2;
  const remoteDelay = 6;
  const frames = 240;
  const local = seededInputs(31, frames);
  const remote = [null, seededInputs(32, frames + 1), seededInputs(33, frames + 1), seededInputs(34, frames + 1)];
  const session = new RollbackSession(config, { localPlayerId: 0, inputDelay: delay });
  for (let tick = 0; tick < frames; tick++) {
    session.submitLocalInput(local[tick]);
    session.advance();
    const deliverFrame = tick + 1 - remoteDelay;
    if (deliverFrame >= 1) {
      for (let p = 1; p < 4; p++) session.receiveRemoteInput(p, deliverFrame, remote[p][deliverFrame]);
    }
  }
  for (let f = frames - remoteDelay + 1; f <= frames; f++) {
    for (let p = 1; p < 4; p++) session.receiveRemoteInput(p, f, remote[p][f]);
  }
  assertEqual(session.confirmedFrame, frames);
  assertOk(session.stats.rollbacks > 0, "mispredictions actually rolled back");
  const reference = createSim(config);
  for (let f = 1; f <= frames; f++) {
    stepSim(reference, [
      f <= delay ? INPUT_NONE : local[f - delay - 1],
      remote[1][f], remote[2][f], remote[3][f],
    ]);
  }
  assertEqual(session.currentChecksum(), checksumState(reference), "rollback converges to lockstep");
  return { rollbacks: session.stats.rollbacks, checksum: session.currentChecksum() };
}

function scenarioGraphicsAudio() {
  const raycaster = createDemoMap();
  const fb = new Framebuffer(320, 200, 0);
  const depth = raycaster.render(fb, { x: 2.5, y: 2.5, angle: 0 }, {
    floorTexture: "checker",
    ceilingTexture: "stars",
  });
  assertEqual(depth.length, 320);
  assertOk(depth[160] > 0 && depth[160] < 20, `center depth sane: ${depth[160]}`);
  const colors = new Set(fb.pixels);
  assertOk(colors.size >= 6, `frame uses ${colors.size} colors`);
  const synth = new WavetableSynth({ sampleRate: 44100, waveform: "sawtooth" });
  synth.noteOn(69, 100);
  const samples = synth.render(22050);
  let peak = 0;
  let crossings = 0;
  for (let i = 0; i < samples.length; i++) {
    peak = Math.max(peak, Math.abs(samples[i]));
    if (i > 0 && (samples[i - 1] < 0) !== (samples[i] < 0)) crossings++;
  }
  assertOk(peak > 0.05 && peak <= 1.5, `synth peak sane: ${peak}`);
  assertOk(crossings > 100, `440Hz tone crosses zero often: ${crossings}`);
  return { colors: colors.size, peak, crossings };
}

async function scenarioSnakeWasm(options = {}) {
  let fs;
  let url;
  try {
    fs = await import("node:fs");
    url = await import("node:url");
  } catch {
    throw new SkipScenario("node:fs unavailable in this runtime");
  }
  const here = url.fileURLToPath(new URL(".", import.meta.url));
  const candidates = options.snakeWasmDir
    ? [options.snakeWasmDir]
    : [`${here}../../wasm`, `${here}../wasm`, `${here}../../templeos-full/wasm`];
  let dir = null;
  for (const candidate of candidates) {
    if (fs.existsSync(`${candidate}/snake.wasm`) && fs.existsSync(`${candidate}/loader.mjs`)) {
      dir = candidate;
      break;
    }
  }
  if (!dir) {
    throw new SkipScenario(`snake.wasm not found (looked in ${candidates.join(", ")})`);
  }
  const { loadSnake } = await import(url.pathToFileURL(`${dir}/loader.mjs`).href);
  const bytes = new Uint8Array(fs.readFileSync(`${dir}/snake.wasm`));
  const play = async () => {
    const snake = await loadSnake(bytes);
    snake.init(42);
    const dirs = [1, 1, 2, 1, 0, 1, 2, 2, 3, 2];
    let status = 0;
    for (let step = 0; step < 60; step++) {
      if (step % 6 === 0) snake.setDir(dirs[(step / 6) % dirs.length]);
      status = snake.step();
      if (status === 1) break;
    }
    return { status, state: snake.state() };
  };
  const first = await play();
  const second = await play();
  assertEqual(first.state.width, 32);
  assertEqual(first.state.height, 24);
  assertOk(first.state.length >= 4, "snake keeps its body");
  assertDeepEqual(
    { score: first.state.score, length: first.state.length, tick: first.state.tick },
    { score: second.state.score, length: second.state.length, tick: second.state.tick },
    "same seed and inputs give the same game",
  );
  return { dir, status: first.status, score: first.state.score, tick: first.state.tick };
}

export const E2E_SCENARIOS = [
  { name: "boot-kernel-vfs", description: "boot, VFS write/read/rename/symlink, fsck, stats", run: scenarioBootVfs },
  { name: "kernel-snapshot-restore", description: "snapshot, mutate, restore rolls the VFS back", run: scenarioKernelSnapshot },
  { name: "kernel-program-lifecycle", description: "register, spawn and run a generator program to exit", run: scenarioKernelProgram },
  { name: "pawlang-stdlib-program", description: "PawLang program using stdlib builtins, seeded determinism, REPL env", run: scenarioPawlangStdlib },
  { name: "differential-three-engines", description: "interpreter vs bytecode VM vs wasm compiler outputs", run: scenarioDifferential },
  { name: "compiler-host-exports", description: "call compiled functions from the host, read array and string", run: scenarioCompilerExports },
  { name: "stdlib-roundtrips", description: "JSON/CSV roundtrips, sha256 vector, hmac, regex", run: scenarioStdlibRoundtrips },
  { name: "netcode-rollback-converges", description: "late remote inputs resimulate to the lockstep checksum", run: scenarioNetcodeRollback },
  { name: "graphics-audio-smoke", description: "raycaster frame colors/depth and synth tone shape", run: scenarioGraphicsAudio },
  { name: "snake-wasm", description: "load snake.wasm if present, play deterministically", run: scenarioSnakeWasm },
];

export async function runE2eScenarios(options = {}) {
  const selected = E2E_SCENARIOS.filter((scenario) => {
    if (options.only && !options.only.includes(scenario.name)) return false;
    if (options.exclude && options.exclude.includes(scenario.name)) return false;
    if (options.pattern && !new RegExp(options.pattern).test(scenario.name)) return false;
    return true;
  });
  const results = [];
  for (const scenario of selected) {
    const start = performance.now();
    try {
      const details = await scenario.run(options);
      results.push({
        name: scenario.name,
        description: scenario.description,
        status: "pass",
        durationMs: performance.now() - start,
        details: details ?? null,
        error: null,
      });
    } catch (err) {
      const skipped = err instanceof SkipScenario;
      results.push({
        name: scenario.name,
        description: scenario.description,
        status: skipped ? "skip" : "fail",
        durationMs: performance.now() - start,
        details: null,
        error: { name: err?.name ?? "Error", message: String(err?.message ?? err) },
      });
      if (options.bail && !skipped) break;
    }
  }
  const passed = results.filter((r) => r.status === "pass").length;
  const failed = results.filter((r) => r.status === "fail").length;
  const skippedCount = results.filter((r) => r.status === "skip").length;
  return {
    results,
    passed,
    failed,
    skipped: skippedCount,
    ok: failed === 0,
    durationMs: results.reduce((acc, r) => acc + r.durationMs, 0),
  };
}

export function renderE2eReport(report) {
  const lines = [];
  for (const r of report.results) {
    const mark = r.status === "pass" ? "ok  " : r.status === "skip" ? "skip" : "FAIL";
    lines.push(`${mark} ${r.name} (${r.durationMs.toFixed(1)}ms) - ${r.description}`);
    if (r.error && r.status !== "skip") lines.push(`     ${r.error.name}: ${r.error.message}`);
    if (r.error && r.status === "skip") lines.push(`     ${r.error.message}`);
  }
  lines.push(`${report.passed} passed, ${report.failed} failed, ${report.skipped} skipped`);
  return lines.join("\n");
}
