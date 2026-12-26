import { mulberry32 } from "./stats.mjs";

export class Rng {
  constructor(seed = 1) {
    this.seed = seed >>> 0;
    this._next = mulberry32(this.seed);
    this.draws = 0;
  }

  float() {
    this.draws++;
    return this._next();
  }

  int(min, max) {
    if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) {
      throw new RangeError(`bad int range ${min}..${max}`);
    }
    return min + Math.floor(this.float() * (max - min + 1));
  }

  bool(probability = 0.5) {
    return this.float() < probability;
  }

  pick(array) {
    if (array.length === 0) throw new RangeError("pick from empty array");
    return array[this.int(0, array.length - 1)];
  }

  shuffle(array) {
    const out = array.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  fork(label = 0) {
    return new Rng((this.seed ^ Math.imul(label + 1, 0x9e3779b9) ^ this.draws) >>> 0);
  }
}

export class Gen {
  constructor(generate, shrink = () => [], label = "gen") {
    this._generate = generate;
    this._shrink = shrink;
    this.label = label;
  }

  generate(rng, size = 10) {
    return this._generate(rng, size);
  }

  shrink(value) {
    return this._shrink(value);
  }

  map(fn, label = `${this.label}.map`) {
    return new Gen((rng, size) => fn(this.generate(rng, size)), () => [], label);
  }

  filter(predicate, label = `${this.label}.filter`, maxTries = 100) {
    const inner = this;
    return new Gen((rng, size) => {
      for (let i = 0; i < maxTries; i++) {
        const value = inner.generate(rng, size);
        if (predicate(value)) return value;
      }
      throw new Error(`generator ${label} could not satisfy filter in ${maxTries} tries`);
    }, (value) => inner.shrink(value).filter(predicate), label);
  }

  chain(fn, label = `${this.label}.chain`) {
    return new Gen((rng, size) => fn(this.generate(rng, size)).generate(rng, size), () => [], label);
  }
}

function shrinkIntToward(value, target) {
  if (value === target) return [];
  const out = [target];
  let current = value;
  while (Math.abs(current - target) > 1) {
    current = target + Math.trunc((current - target) / 2);
    if (current !== value && !out.includes(current)) out.push(current);
  }
  const step = value > target ? value - 1 : value + 1;
  if (step !== target && !out.includes(step)) out.push(step);
  return out;
}

export function intRange(min, max) {
  const target = min <= 0 && max >= 0 ? 0 : min;
  return new Gen(
    (rng) => {
      if (rng.bool(0.15)) return rng.pick([min, max, target, min + 1, max - 1].filter((v) => v >= min && v <= max));
      return rng.int(min, max);
    },
    (value) => shrinkIntToward(value, target).filter((v) => v >= min && v <= max),
    `int(${min}..${max})`,
  );
}

export function nat(max = 1000) {
  return intRange(0, max);
}

export function floatRange(min, max) {
  return new Gen(
    (rng) => {
      if (rng.bool(0.1)) return rng.pick([min, max, 0, (min + max) / 2].filter((v) => v >= min && v <= max));
      return min + rng.float() * (max - min);
    },
    (value) => {
      const out = [];
      if (value !== 0 && min <= 0 && max >= 0) out.push(0);
      let v = value;
      for (let i = 0; i < 8 && Math.abs(v) > 1e-12; i++) {
        v /= 2;
        if (v >= min && v <= max) out.push(v);
      }
      return out;
    },
    `float(${min}..${max})`,
  );
}

export function boolGen() {
  return new Gen((rng) => rng.bool(), (v) => (v ? [false] : []), "bool");
}

export function constant(value) {
  return new Gen(() => value, () => [], "constant");
}

export function oneOf(gens) {
  if (gens.length === 0) throw new RangeError("oneOf needs at least one generator");
  return new Gen(
    (rng, size) => rng.pick(gens).generate(rng, size),
    (value) => gens.flatMap((g) => {
      try {
        return g.shrink(value);
      } catch {
        return [];
      }
    }),
    `oneOf(${gens.map((g) => g.label).join("|")})`,
  );
}

export function frequency(weighted) {
  const total = weighted.reduce((acc, [w]) => acc + w, 0);
  if (total <= 0) throw new RangeError("frequency weights must sum to a positive number");
  return new Gen((rng, size) => {
    let roll = rng.float() * total;
    for (const [weight, gen] of weighted) {
      roll -= weight;
      if (roll <= 0) return gen.generate(rng, size);
    }
    return weighted[weighted.length - 1][1].generate(rng, size);
  }, () => [], "frequency");
}

const DEFAULT_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789 _-.,:;!?\"'()[]{}";

export function stringOf(options = {}) {
  const alphabet = options.alphabet ?? DEFAULT_ALPHABET;
  const minLength = options.minLength ?? 0;
  const maxLength = options.maxLength ?? 24;
  return new Gen(
    (rng, size) => {
      const cap = Math.min(maxLength, Math.max(minLength, size));
      const length = rng.int(minLength, cap);
      let out = "";
      for (let i = 0; i < length; i++) out += alphabet[rng.int(0, alphabet.length - 1)];
      return out;
    },
    (value) => shrinkString(value, minLength),
    "string",
  );
}

export function shrinkString(value, minLength = 0) {
  const out = [];
  if (value.length > minLength) out.push(value.slice(0, minLength));
  let chunk = Math.ceil(value.length / 2);
  while (chunk >= 1) {
    for (let start = 0; start + chunk <= value.length; start += chunk) {
      const candidate = value.slice(0, start) + value.slice(start + chunk);
      if (candidate.length >= minLength && candidate !== value) out.push(candidate);
    }
    if (chunk === 1) break;
    chunk = Math.ceil(chunk / 2);
  }
  for (let i = 0; i < value.length; i++) {
    if (value[i] !== "a") {
      const candidate = value.slice(0, i) + "a" + value.slice(i + 1);
      if (!out.includes(candidate)) out.push(candidate);
    }
  }
  return out;
}

export function arrayOf(elementGen, options = {}) {
  const minLength = options.minLength ?? 0;
  const maxLength = options.maxLength ?? 16;
  return new Gen(
    (rng, size) => {
      const cap = Math.min(maxLength, Math.max(minLength, size));
      const length = rng.int(minLength, cap);
      const out = [];
      for (let i = 0; i < length; i++) {
        out.push(elementGen.generate(rng, Math.max(1, Math.floor(size / 2))));
      }
      return out;
    },
    (value) => shrinkArray(value, elementGen, minLength),
    `array<${elementGen.label}>`,
  );
}

export function shrinkArray(value, elementGen, minLength = 0) {
  const out = [];
  if (value.length > minLength) out.push(value.slice(0, minLength));
  let chunk = Math.ceil(value.length / 2);
  while (chunk >= 1 && value.length > minLength) {
    for (let start = 0; start + chunk <= value.length; start += chunk) {
      const candidate = value.slice(0, start).concat(value.slice(start + chunk));
      if (candidate.length >= minLength && candidate.length < value.length) out.push(candidate);
    }
    if (chunk === 1) break;
    chunk = Math.ceil(chunk / 2);
  }
  for (let i = 0; i < value.length; i++) {
    for (const smaller of elementGen.shrink(value[i])) {
      const candidate = value.slice();
      candidate[i] = smaller;
      out.push(candidate);
    }
  }
  return out;
}

export function tupleOf(gens) {
  return new Gen(
    (rng, size) => gens.map((g) => g.generate(rng, size)),
    (value) => {
      const out = [];
      gens.forEach((g, i) => {
        for (const smaller of g.shrink(value[i])) {
          const candidate = value.slice();
          candidate[i] = smaller;
          out.push(candidate);
        }
      });
      return out;
    },
    `tuple(${gens.map((g) => g.label).join(",")})`,
  );
}

export function recordOf(shape) {
  const keys = Object.keys(shape);
  return new Gen(
    (rng, size) => {
      const out = {};
      for (const key of keys) out[key] = shape[key].generate(rng, size);
      return out;
    },
    (value) => {
      const out = [];
      for (const key of keys) {
        for (const smaller of shape[key].shrink(value[key])) {
          out.push({ ...value, [key]: smaller });
        }
      }
      return out;
    },
    `record{${keys.join(",")}}`,
  );
}

export function jsonValueGen(maxDepth = 3) {
  const leaf = oneOf([
    intRange(-100000, 100000),
    floatRange(-1000, 1000).map((v) => Math.round(v * 1000) / 1000),
    stringOf({ maxLength: 12 }),
    boolGen(),
    constant(null),
  ]);
  const build = (depth) => {
    if (depth <= 0) return leaf;
    return frequency([
      [5, leaf],
      [2, arrayOf(build(depth - 1), { maxLength: 6 })],
      [2, new Gen((rng, size) => {
        const out = {};
        const count = rng.int(0, 4);
        for (let i = 0; i < count; i++) {
          out[`k${rng.int(0, 20)}_${i}`] = build(depth - 1).generate(rng, size);
        }
        return out;
      }, () => [], "jsonObject")],
    ]);
  };
  return build(maxDepth);
}

export function pathGen() {
  const segment = stringOf({ alphabet: "abcdefghijklmnopqrstuvwxyz0123456789_-", minLength: 1, maxLength: 8 });
  return arrayOf(segment, { minLength: 1, maxLength: 4 })
    .map((parts) => `/${parts.join("/")}`, "path");
}

function tryProperty(property, value) {
  try {
    const result = property(value);
    if (result === false) return { ok: false, error: new Error("property returned false") };
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err };
  }
}

export function shrinkCounterexample(gen, property, value, maxSteps = 200) {
  let current = value;
  let steps = 0;
  let improved = true;
  while (improved && steps < maxSteps) {
    improved = false;
    for (const candidate of gen.shrink(current)) {
      if (steps >= maxSteps) break;
      steps++;
      if (!tryProperty(property, candidate).ok) {
        current = candidate;
        improved = true;
        break;
      }
    }
  }
  return { value: current, steps };
}

export function forAll(gen, property, options = {}) {
  const seed = options.seed ?? 1;
  const runs = options.runs ?? 100;
  const maxSize = options.maxSize ?? 24;
  const maxShrinks = options.maxShrinks ?? 200;
  const rng = new Rng(seed);
  for (let run = 0; run < runs; run++) {
    const size = Math.min(maxSize, 1 + Math.floor((run / Math.max(1, runs)) * maxSize));
    const value = gen.generate(rng, size);
    const outcome = tryProperty(property, value);
    if (!outcome.ok) {
      const shrunk = options.shrink === false
        ? { value, steps: 0 }
        : shrinkCounterexample(gen, property, value, maxShrinks);
      const shrunkOutcome = tryProperty(property, shrunk.value);
      return {
        ok: false,
        seed,
        runs: run + 1,
        failedAtRun: run,
        counterexample: value,
        shrunk: shrunk.value,
        shrinkSteps: shrunk.steps,
        error: shrunkOutcome.error ?? outcome.error,
        generator: gen.label,
      };
    }
  }
  return {
    ok: true,
    seed,
    runs,
    failedAtRun: null,
    counterexample: null,
    shrunk: null,
    shrinkSteps: 0,
    error: null,
    generator: gen.label,
  };
}

export function assertProperty(gen, property, options = {}) {
  const result = forAll(gen, property, options);
  if (!result.ok) {
    const shown = safeShow(result.shrunk);
    const err = new Error(
      `property failed (seed=${result.seed}, run=${result.failedAtRun}, ` +
      `generator=${result.generator})\n  counterexample: ${shown}\n  ` +
      `original: ${safeShow(result.counterexample)}\n  cause: ${result.error?.message ?? result.error}`,
    );
    err.name = "PropertyFailure";
    err.result = result;
    throw err;
  }
  return result;
}

export function safeShow(value, limit = 240) {
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    text = String(value);
  }
  if (text === undefined) text = String(value);
  return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

export function sample(gen, count = 10, seed = 1, size = 12) {
  const rng = new Rng(seed);
  const out = [];
  for (let i = 0; i < count; i++) out.push(gen.generate(rng, size));
  return out;
}
