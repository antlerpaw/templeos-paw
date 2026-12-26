import { SeededRng, stableStringify } from "./rng.mjs";
export class Generator {
  constructor(generateFn, shrinkFn = () => [], describe = "generator") {
    this.generateFn = generateFn;
    this.shrinkFn = shrinkFn;
    this.describe = describe;
  }
  generate(rng, size = 10) {
    return this.generateFn(rng, size);
  }
  shrinkCandidates(value) {
    const raw = this.shrinkFn(value) ?? [];
    const seen = new Set([stableStringify(value)]);
    const unique = [];
    for (const candidate of raw) {
      const key = stableStringify(candidate);
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(candidate);
      }
    }
    return unique;
  }
  map(fn, describe) {
    return new Generator(
      (rng, size) => fn(this.generate(rng, size)),
      () => [],
      describe ?? `map(${this.describe})`,
    );
  }
  filter(predicate, describe) {
    const base = this;
    return new Generator(
      (rng, size) => {
        for (let attempt = 0; attempt < 200; attempt++) {
          const value = base.generate(rng, size);
          if (predicate(value)) return value;
        }
        throw new Error(`filter(${base.describe}) found no value in 200 attempts`);
      },
      (value) => base.shrinkCandidates(value).filter(predicate),
      describe ?? `filter(${this.describe})`,
    );
  }
  chain(fn, describe) {
    return new Generator(
      (rng, size) => fn(this.generate(rng, size)).generate(rng, size),
      () => [],
      describe ?? `chain(${this.describe})`,
    );
  }
}
function shrinkTowardZero(value) {
  if (value === 0) return [];
  const candidates = [0];
  let current = value;
  while (Math.abs(current) > 1) {
    current = Math.trunc(current / 2);
    if (current !== 0 && current !== value) candidates.push(current);
  }
  const step = value > 0 ? value - 1 : value + 1;
  if (step !== 0) candidates.push(step);
  return candidates;
}
export const gen = {
  int(min = -100, max = 100) {
    return new Generator(
      (rng, size) => {
        const bound = Math.max(1, Math.min(size * 4, Math.max(Math.abs(min), Math.abs(max))));
        const lo = Math.max(min, -bound);
        const hi = Math.min(max, bound);
        return rng.nextInt(lo, Math.max(lo, hi));
      },
      (value) => shrinkTowardZero(value).filter((candidate) => candidate >= min && candidate <= max),
      `int(${min},${max})`,
    );
  },
  nat(max = 1000) {
    return new Generator(
      (rng, size) => rng.nextInt(0, Math.min(max, Math.max(1, size * 4))),
      (value) => shrinkTowardZero(value).filter((candidate) => candidate >= 0),
      `nat(${max})`,
    );
  },
  float(min = -100, max = 100) {
    return new Generator(
      (rng) => {
        const specials = [0, -0, 1, -1, 0.5];
        if (rng.nextBool(0.15)) return rng.pick(specials.filter((v) => v >= min && v <= max).concat([min]));
        return rng.nextRange(min, max);
      },
      (value) => [0, Math.trunc(value), value / 2].filter((candidate) => candidate >= min && candidate <= max && candidate !== value),
      `float(${min},${max})`,
    );
  },
  bool() {
    return new Generator((rng) => rng.nextBool(), (value) => (value ? [false] : []), "bool");
  },
  constant(value) {
    return new Generator(() => value, () => [], `constant(${stableStringify(value)})`);
  },
  oneOf(values) {
    if (!values.length) throw new TypeError("oneOf needs values");
    return new Generator(
      (rng) => rng.pick(values),
      (value) => values.slice(0, values.indexOf(value)),
      `oneOf(${values.length})`,
    );
  },
  frequency(entries) {
    return new Generator(
      (rng, size) => {
        const picked = rng.weightedPick(entries.map(([weight, generator]) => [generator, weight]));
        return picked.generate(rng, size);
      },
      () => [],
      "frequency",
    );
  },
  char(alphabet = "abcdefghijklmnopqrstuvwxyz0123456789 _-") {
    return new Generator(
      (rng) => alphabet[rng.nextInt(0, alphabet.length - 1)],
      (value) => (value === alphabet[0] ? [] : [alphabet[0]]),
      "char",
    );
  },
  string(options = {}) {
    const maxLength = options.maxLength ?? 24;
    const alphabet = options.alphabet ?? "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 _-.,!?";
    const charGen = gen.char(alphabet);
    return new Generator(
      (rng, size) => {
        const length = rng.nextInt(0, Math.min(maxLength, size * 2));
        let out = "";
        for (let i = 0; i < length; i++) out += charGen.generate(rng, size);
        return out;
      },
      (value) => shrinkString(value),
      `string(max=${maxLength})`,
    );
  },
  asciiWord() {
    return gen.string({ maxLength: 12, alphabet: "abcdefghijklmnopqrstuvwxyz" }).filter((s) => s.length > 0, "asciiWord");
  },
  arrayOf(itemGen, options = {}) {
    const maxLength = options.maxLength ?? 16;
    const minLength = options.minLength ?? 0;
    return new Generator(
      (rng, size) => {
        const length = rng.nextInt(minLength, Math.max(minLength, Math.min(maxLength, size)));
        const values = [];
        for (let i = 0; i < length; i++) values.push(itemGen.generate(rng, Math.max(1, size - 1)));
        return values;
      },
      (value) => shrinkArray(value, itemGen, minLength),
      `arrayOf(${itemGen.describe})`,
    );
  },
  tuple(...generators) {
    return new Generator(
      (rng, size) => generators.map((generator) => generator.generate(rng, size)),
      (value) => {
        const candidates = [];
        generators.forEach((generator, index) => {
          for (const shrunk of generator.shrinkCandidates(value[index])) {
            const copy = [...value];
            copy[index] = shrunk;
            candidates.push(copy);
          }
        });
        return candidates;
      },
      `tuple(${generators.map((g) => g.describe).join(",")})`,
    );
  },
  record(shape) {
    const keys = Object.keys(shape);
    return new Generator(
      (rng, size) => {
        const object = {};
        for (const key of keys) object[key] = shape[key].generate(rng, size);
        return object;
      },
      (value) => {
        const candidates = [];
        for (const key of keys) {
          for (const shrunk of shape[key].shrinkCandidates(value[key])) {
            candidates.push({ ...value, [key]: shrunk });
          }
        }
        return candidates;
      },
      `record({${keys.join(",")}})`,
    );
  },
  optional(itemGen) {
    return new Generator(
      (rng, size) => (rng.nextBool(0.25) ? null : itemGen.generate(rng, size)),
      (value) => (value === null ? [] : [null, ...itemGen.shrinkCandidates(value)]),
      `optional(${itemGen.describe})`,
    );
  },
  setOf(itemGen, options = {}) {
    return gen.arrayOf(itemGen, options).map((values) => {
      const seen = new Set();
      return values.filter((value) => {
        const key = stableStringify(value);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }, "setOf");
  },
  jsonValue(maxDepth = 3) {
    const leaf = gen.frequency([
      [3, gen.int(-1000, 1000)],
      [2, gen.string({ maxLength: 12 })],
      [1, gen.bool()],
      [1, gen.constant(null)],
    ]);
    function build(depth) {
      if (depth <= 0) return leaf;
      return gen.frequency([
        [4, leaf],
        [2, gen.arrayOf(build(depth - 1), { maxLength: 5 })],
        [2, gen.record({ a: build(depth - 1), b: build(depth - 1) })],
      ]);
    }
    return build(maxDepth);
  },
  bytes(maxLength = 32) {
    return new Generator(
      (rng, size) => rng.bytes(rng.nextInt(0, Math.min(maxLength, size * 2))),
      (value) => shrinkBytes(value),
      `bytes(max=${maxLength})`,
    );
  },
  dateMs() {
    return gen.int(0, 4102444800000).map((ms) => new Date(ms), "dateMs");
  },
};
export function shrinkString(value) {
  if (value.length === 0) return [];
  const candidates = [""];
  const half = Math.floor(value.length / 2);
  if (half > 0) candidates.push(value.slice(0, half), value.slice(half));
  candidates.push(value.slice(0, -1), value.slice(1));
  for (let i = 0; i < value.length; i++) {
    candidates.push(value.slice(0, i) + value.slice(i + 1));
    if (value[i] !== "a") candidates.push(`${value.slice(0, i)}a${value.slice(i + 1)}`);
  }
  return candidates;
}
export function shrinkArray(value, itemGen, minLength = 0) {
  const candidates = [];
  if (value.length > minLength) candidates.push(value.slice(0, minLength));
  const half = Math.floor(value.length / 2);
  if (half >= minLength && half < value.length) candidates.push(value.slice(0, half), value.slice(half));
  for (let i = 0; i < value.length; i++) {
    if (value.length - 1 >= minLength) candidates.push([...value.slice(0, i), ...value.slice(i + 1)]);
  }
  if (itemGen) {
    value.forEach((item, index) => {
      for (const shrunk of itemGen.shrinkCandidates(item)) {
        const copy = [...value];
        copy[index] = shrunk;
        candidates.push(copy);
      }
    });
  }
  return candidates;
}
export function shrinkBytes(value) {
  if (value.length === 0) return [];
  const candidates = [new Uint8Array(0)];
  const half = Math.floor(value.length / 2);
  if (half > 0) candidates.push(value.slice(0, half), value.slice(half));
  candidates.push(value.slice(0, -1));
  const zeroed = Uint8Array.from(value);
  zeroed[zeroed.length - 1] = 0;
  candidates.push(zeroed);
  return candidates;
}
export class PropertyFailure extends Error {
  constructor(report) {
    super(
      `property "${report.name}" failed after ${report.runs} runs (seed=${report.seed})\n` +
        `  counterexample: ${stableStringify(report.counterexample)}\n` +
        `  original:       ${stableStringify(report.original)}\n` +
        `  shrinks: ${report.shrinkSteps}, error: ${report.error?.message ?? report.error}`,
    );
    this.name = "PropertyFailure";
    this.report = report;
  }
}
export async function checkProperty(name, generator, predicate, options = {}) {
  const runs = options.runs ?? 100;
  const seed = options.seed ?? 1;
  const maxShrinkSteps = options.maxShrinkSteps ?? 500;
  const rng = new SeededRng(seed);
  const startedAt = performance.now();
  for (let run = 0; run < runs; run++) {
    const size = options.size ?? Math.min(100, 1 + Math.floor((run / Math.max(1, runs)) * 50));
    const value = generator.generate(rng, size);
    let error = null;
    try {
      const outcome = await predicate(value, { run, rng, seed });
      if (outcome === false) error = new Error("predicate returned false");
    } catch (caught) {
      error = caught;
    }
    if (error !== null) {
      const shrunk = await shrinkCounterexample(generator, predicate, value, maxShrinkSteps);
      const report = {
        name,
        seed,
        runs: run + 1,
        counterexample: shrunk.value,
        original: value,
        shrinkSteps: shrunk.steps,
        shrinkAttempts: shrunk.attempts,
        error: shrunk.error ?? error,
        durationMs: performance.now() - startedAt,
      };
      if (options.throwOnFailure !== false) throw new PropertyFailure(report);
      return { ok: false, ...report };
    }
  }
  return { ok: true, name, seed, runs, durationMs: performance.now() - startedAt };
}
export async function shrinkCounterexample(generator, predicate, initial, maxSteps = 500) {
  let current = initial;
  let currentError = null;
  let steps = 0;
  let attempts = 0;
  let improved = true;
  while (improved && steps < maxSteps) {
    improved = false;
    const candidates = generator.shrinkCandidates(current);
    for (const candidate of candidates) {
      attempts += 1;
      let error = null;
      try {
        const outcome = await predicate(candidate, { shrinking: true });
        if (outcome === false) error = new Error("predicate returned false");
      } catch (caught) {
        error = caught;
      }
      if (error !== null) {
        current = candidate;
        currentError = error;
        steps += 1;
        improved = true;
        break;
      }
    }
  }
  return { value: current, error: currentError, steps, attempts };
}
export function sampleGenerator(generator, options = {}) {
  const rng = new SeededRng(options.seed ?? 42);
  const count = options.count ?? 10;
  const samples = [];
  for (let i = 0; i < count; i++) samples.push(generator.generate(rng, options.size ?? 10 + i));
  return samples;
}
export function classifySamples(samples, classifier) {
  const buckets = new Map();
  for (const sample of samples) {
    const labelText = String(classifier(sample));
    buckets.set(labelText, (buckets.get(labelText) ?? 0) + 1);
  }
  const total = samples.length || 1;
  return [...buckets.entries()]
    .map(([labelText, count]) => ({ label: labelText, count, ratio: count / total }))
    .sort((a, b) => b.count - a.count);
}
