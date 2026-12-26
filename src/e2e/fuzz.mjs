import { SeededRng, fnv1a } from "./rng.mjs";
export function toBytes(input) {
  if (input instanceof Uint8Array) return Uint8Array.from(input);
  if (typeof input === "string") return new TextEncoder().encode(input);
  if (Array.isArray(input)) return Uint8Array.from(input);
  throw new TypeError("expected Uint8Array, string or byte array");
}
export function bytesToHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
export function hexToBytes(hex) {
  const clean = String(hex).replace(/\s+/g, "");
  if (clean.length % 2 !== 0 || /[^0-9a-f]/i.test(clean)) throw new TypeError(`invalid hex: ${hex}`);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}
export function corpusEntryId(bytes) {
  return `${fnv1a(bytesToHex(bytes))}-${bytes.length}`;
}
export class Corpus {
  constructor(seedInputs = []) {
    this.entries = new Map();
    for (const input of seedInputs) this.add(input, "seed");
  }
  add(input, origin = "mutated") {
    const bytes = toBytes(input);
    const id = corpusEntryId(bytes);
    if (this.entries.has(id)) return { id, added: false };
    this.entries.set(id, { id, bytes, origin, executions: 0, interesting: 0 });
    return { id, added: true };
  }
  has(input) {
    return this.entries.has(corpusEntryId(toBytes(input)));
  }
  pick(rng) {
    const all = [...this.entries.values()];
    if (all.length === 0) return new Uint8Array(0);
    const entry = rng.pick(all);
    entry.executions += 1;
    return Uint8Array.from(entry.bytes);
  }
  markInteresting(input) {
    const entry = this.entries.get(corpusEntryId(toBytes(input)));
    if (entry) entry.interesting += 1;
    return entry ?? null;
  }
  get size() {
    return this.entries.size;
  }
  list() {
    return [...this.entries.values()].map((entry) => ({
      id: entry.id,
      length: entry.bytes.length,
      origin: entry.origin,
      executions: entry.executions,
      interesting: entry.interesting,
      hex: bytesToHex(entry.bytes),
    }));
  }
  prune(maxEntries) {
    if (this.entries.size <= maxEntries) return 0;
    const sorted = [...this.entries.values()].sort((a, b) => b.interesting - a.interesting || a.bytes.length - b.bytes.length);
    const keep = new Set(sorted.slice(0, maxEntries).map((entry) => entry.id));
    let removed = 0;
    for (const id of [...this.entries.keys()]) {
      if (!keep.has(id)) {
        this.entries.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
  toJSON() {
    return { entries: this.list() };
  }
  static fromJSON(json) {
    const corpus = new Corpus();
    for (const entry of json.entries ?? []) corpus.add(hexToBytes(entry.hex), entry.origin ?? "imported");
    return corpus;
  }
}
export const mutators = {
  flipBit(bytes, rng) {
    if (bytes.length === 0) return Uint8Array.from([rng.nextInt(0, 255)]);
    const copy = Uint8Array.from(bytes);
    const index = rng.nextInt(0, copy.length - 1);
    copy[index] ^= 1 << rng.nextInt(0, 7);
    return copy;
  },
  flipByte(bytes, rng) {
    if (bytes.length === 0) return Uint8Array.from([rng.nextInt(0, 255)]);
    const copy = Uint8Array.from(bytes);
    copy[rng.nextInt(0, copy.length - 1)] = rng.nextInt(0, 255);
    return copy;
  },
  arithmetic(bytes, rng) {
    if (bytes.length === 0) return Uint8Array.from([rng.nextInt(0, 255)]);
    const copy = Uint8Array.from(bytes);
    const index = rng.nextInt(0, copy.length - 1);
    copy[index] = (copy[index] + rng.pick([-35, -16, -1, 1, 16, 35])) & 0xff;
    return copy;
  },
  insertByte(bytes, rng) {
    const index = rng.nextInt(0, bytes.length);
    const copy = new Uint8Array(bytes.length + 1);
    copy.set(bytes.slice(0, index), 0);
    copy[index] = rng.nextInt(0, 255);
    copy.set(bytes.slice(index), index + 1);
    return copy;
  },
  deleteByte(bytes, rng) {
    if (bytes.length <= 1) return Uint8Array.from(bytes);
    const index = rng.nextInt(0, bytes.length - 1);
    const copy = new Uint8Array(bytes.length - 1);
    copy.set(bytes.slice(0, index), 0);
    copy.set(bytes.slice(index + 1), index);
    return copy;
  },
  duplicateSlice(bytes, rng) {
    if (bytes.length === 0) return rng.bytes(rng.nextInt(1, 8));
    const start = rng.nextInt(0, bytes.length - 1);
    const end = rng.nextInt(start + 1, bytes.length);
    const slice = bytes.slice(start, end);
    const insertAt = rng.nextInt(0, bytes.length);
    const copy = new Uint8Array(bytes.length + slice.length);
    copy.set(bytes.slice(0, insertAt), 0);
    copy.set(slice, insertAt);
    copy.set(bytes.slice(insertAt), insertAt + slice.length);
    return copy;
  },
  spliceWith(other) {
    return (bytes, rng) => {
      const donor = toBytes(other);
      if (donor.length === 0) return Uint8Array.from(bytes);
      const cutA = rng.nextInt(0, bytes.length);
      const cutB = rng.nextInt(0, donor.length);
      const copy = new Uint8Array(cutA + (donor.length - cutB));
      copy.set(bytes.slice(0, cutA), 0);
      copy.set(donor.slice(cutB), cutA);
      return copy;
    };
  },
  interestingValues(bytes, rng) {
    const values = [0, 1, 0x7f, 0x80, 0xff, 0x20, 0x0a, 0x00];
    if (bytes.length === 0) return Uint8Array.from([rng.pick(values)]);
    const copy = Uint8Array.from(bytes);
    copy[rng.nextInt(0, copy.length - 1)] = rng.pick(values);
    return copy;
  },
  truncate(bytes, rng) {
    if (bytes.length <= 1) return Uint8Array.from(bytes);
    return bytes.slice(0, rng.nextInt(1, bytes.length - 1));
  },
  extendRandom(bytes, rng) {
    const extra = rng.bytes(rng.nextInt(1, 16));
    const copy = new Uint8Array(bytes.length + extra.length);
    copy.set(bytes, 0);
    copy.set(extra, bytes.length);
    return copy;
  },
};
export function mutate(bytes, rng, rounds = 1, donor = null) {
  let current = Uint8Array.from(bytes);
  const names = Object.keys(mutators).filter((name) => name !== "spliceWith");
  for (let round = 0; round < rounds; round++) {
    if (donor && rng.nextBool(0.2)) {
      current = mutators.spliceWith(donor)(current, rng);
    } else {
      current = mutators[rng.pick(names)](current, rng);
    }
    if (current.length > 65536) current = current.slice(0, 65536);
  }
  return current;
}
export class CrashFound extends Error {
  constructor(crash) {
    super(`fuzz crash at iteration ${crash.iteration}: ${crash.error?.message ?? crash.error} input=${bytesToHex(crash.input)}`);
    this.name = "CrashFound";
    this.crash = crash;
  }
}
export async function runFuzz(target, options = {}) {
  const iterations = options.iterations ?? 1000;
  const seed = options.seed ?? 1;
  const rng = new SeededRng(seed);
  const corpus = options.corpus instanceof Corpus ? options.corpus : new Corpus(options.seeds ?? ["", "a", "hello", "\x00\x01\x02"]);
  const maxInputLength = options.maxInputLength ?? 4096;
  const coverageSeen = new Set();
  const crashes = [];
  const startedAt = performance.now();
  let executions = 0;
  for (let iteration = 0; iteration < iterations; iteration++) {
    const base = corpus.pick(rng);
    const donor = corpus.size > 1 && rng.nextBool(0.3) ? corpus.pick(rng) : null;
    const rounds = 1 + rng.nextInt(0, 4);
    let input = iteration < corpus.size && options.replaySeeds ? base : mutate(base, rng, rounds, donor);
    if (input.length > maxInputLength) input = input.slice(0, maxInputLength);
    executions += 1;
    try {
      const outcome = await target(input, { iteration, rng, corpus });
      const coverageKey = typeof outcome === "string" ? outcome : outcome?.coverage;
      if (coverageKey && !coverageSeen.has(coverageKey)) {
        coverageSeen.add(coverageKey);
        corpus.add(input, "coverage");
        corpus.markInteresting(input);
      }
      if (outcome?.interesting) {
        corpus.add(input, "interesting");
        corpus.markInteresting(input);
      }
    } catch (error) {
      const crash = { iteration, input: Uint8Array.from(input), hex: bytesToHex(input), error, seed };
      crashes.push(crash);
      if (options.stopOnCrash !== false) {
        return finishFuzz({ crashes, corpus, executions, coverageSeen, startedAt, seed, stoppedEarly: true });
      }
    }
    if (options.maxCorpus && iteration % 100 === 99) corpus.prune(options.maxCorpus);
  }
  return finishFuzz({ crashes, corpus, executions, coverageSeen, startedAt, seed, stoppedEarly: false });
}
function finishFuzz(state) {
  const durationMs = performance.now() - state.startedAt;
  return {
    ok: state.crashes.length === 0,
    seed: state.seed,
    executions: state.executions,
    crashes: state.crashes,
    corpusSize: state.corpus.size,
    corpus: state.corpus,
    coveragePoints: state.coverageSeen.size,
    durationMs,
    executionsPerSecond: durationMs > 0 ? (state.executions / durationMs) * 1000 : Infinity,
    stoppedEarly: state.stoppedEarly,
  };
}
export async function crashesWith(target, input) {
  try {
    await target(Uint8Array.from(input), { minimizing: true });
    return null;
  } catch (error) {
    return error;
  }
}
export async function minimizeCrash(target, crashingInput, options = {}) {
  let current = toBytes(crashingInput);
  const initialError = await crashesWith(target, current);
  if (initialError === null) throw new Error("minimizeCrash: input does not crash the target");
  const sameFailure = options.sameFailure ?? ((error) => error?.constructor === initialError?.constructor);
  let attempts = 0;
  const budget = options.maxAttempts ?? 5000;
  async function stillCrashes(candidate) {
    if (attempts >= budget) return false;
    attempts += 1;
    const error = await crashesWith(target, candidate);
    return error !== null && sameFailure(error);
  }
  let chunk = Math.max(1, Math.floor(current.length / 2));
  while (chunk >= 1 && current.length > 0) {
    let progressed = false;
    for (let start = 0; start + chunk <= current.length; start += chunk) {
      const candidate = new Uint8Array(current.length - chunk);
      candidate.set(current.slice(0, start), 0);
      candidate.set(current.slice(start + chunk), start);
      if (await stillCrashes(candidate)) {
        current = candidate;
        progressed = true;
        break;
      }
    }
    if (!progressed) chunk = Math.floor(chunk / 2);
  }
  for (let index = 0; index < current.length; index++) {
    if (current[index] === 0) continue;
    const zeroed = Uint8Array.from(current);
    zeroed[index] = 0;
    if (await stillCrashes(zeroed)) {
      current = zeroed;
      continue;
    }
    const simplified = Uint8Array.from(current);
    simplified[index] = 0x61;
    if (current[index] !== 0x61 && (await stillCrashes(simplified))) current = simplified;
  }
  return {
    minimized: current,
    hex: bytesToHex(current),
    text: new TextDecoder("utf-8", { fatal: false }).decode(current),
    originalLength: toBytes(crashingInput).length,
    minimizedLength: current.length,
    attempts,
    error: initialError,
  };
}
export async function fuzzAndMinimize(target, options = {}) {
  const result = await runFuzz(target, options);
  if (result.ok) return { ...result, minimized: null };
  const crash = result.crashes[0];
  const minimized = await minimizeCrash(target, crash.input, options.minimize ?? {});
  return { ...result, crash, minimized };
}
export function formatFuzzReport(result) {
  const lines = [
    `fuzz seed=${result.seed} executions=${result.executions} corpus=${result.corpusSize} coverage=${result.coveragePoints}`,
    `rate=${result.executionsPerSecond.toFixed(1)} exec/s duration=${result.durationMs.toFixed(1)}ms crashes=${result.crashes.length}`,
  ];
  for (const crash of result.crashes) {
    lines.push(`  crash iter=${crash.iteration} hex=${crash.hex} error=${crash.error?.message ?? crash.error}`);
  }
  if (result.minimized) {
    lines.push(`  minimized ${result.minimized.originalLength} -> ${result.minimized.minimizedLength} bytes hex=${result.minimized.hex}`);
  }
  return lines.join("\n");
}
export function dictionaryMutator(dictionary) {
  const tokens = dictionary.map((token) => toBytes(token));
  return (bytes, rng) => {
    const token = rng.pick(tokens);
    const index = rng.nextInt(0, bytes.length);
    const copy = new Uint8Array(bytes.length + token.length);
    copy.set(bytes.slice(0, index), 0);
    copy.set(token, index);
    copy.set(bytes.slice(index), index + token.length);
    return copy;
  };
}
