import { Rng } from "./property.mjs";
import { parse as parsePawLang, PawError } from "../pawlang/index.mjs";
import { parseJson, parseCsv } from "../stdlib/index.mjs";

export const PAWLANG_DICTIONARY = [
  "fn ", "let ", "const ", "if ", "else ", "while ", "for ", "in ", "return ",
  "print(", "break", "continue", "true", "false", "null", "and", "or", "not",
  "{", "}", "(", ")", "[", "]", "..", "==", "!=", "<=", ">=", "+=", "-=",
  "\"sata andagi\"", "${", "}", "0", "1", "-1", "3.14", "x", "fib", ";", "\n",
];

export const JSON_DICTIONARY = [
  "{", "}", "[", "]", "\"key\"", ":", ",", "true", "false", "null",
  "0", "-1", "1e10", "3.14", "\"\\u2601\"", "\"\\n\"", "\"", "\\", " ",
];

export const CSV_DICTIONARY = [
  ",", "\n", "\r\n", "\"", "\"\"", ";", "a", "1", "sata,andagi",
  "\"quoted,field\"", " ", "\t",
];

export function mutate(input, rng, options = {}) {
  const dictionary = options.dictionary ?? [];
  const maxLength = options.maxLength ?? 4096;
  let text = String(input);
  const rounds = 1 + (rng.bool(0.3) ? rng.int(1, 3) : 0);
  for (let round = 0; round < rounds; round++) {
    const op = rng.int(0, dictionary.length > 0 ? 7 : 6);
    if (text.length === 0 && op !== 3 && op !== 7) {
      text = dictionary.length > 0 ? rng.pick(dictionary) : "a";
      continue;
    }
    switch (op) {
      case 0: {
        const start = rng.int(0, text.length - 1);
        const length = rng.int(1, Math.max(1, Math.min(16, text.length - start)));
        text = text.slice(0, start) + text.slice(start + length);
        break;
      }
      case 1: {
        const start = rng.int(0, text.length - 1);
        const length = rng.int(1, Math.max(1, Math.min(24, text.length - start)));
        const piece = text.slice(start, start + length);
        const at = rng.int(0, text.length);
        text = text.slice(0, at) + piece + text.slice(at);
        break;
      }
      case 2: {
        const at = rng.int(0, text.length - 1);
        const ch = String.fromCharCode(rng.int(9, 126));
        text = text.slice(0, at) + ch + text.slice(at + 1);
        break;
      }
      case 3: {
        const at = rng.int(0, text.length);
        const ch = String.fromCharCode(rng.int(9, 126));
        text = text.slice(0, at) + ch + text.slice(at);
        break;
      }
      case 4: {
        const at = rng.int(0, text.length - 1);
        const flipped = String.fromCharCode(text.charCodeAt(at) ^ (1 << rng.int(0, 6)));
        text = text.slice(0, at) + flipped + text.slice(at + 1);
        break;
      }
      case 5: {
        const a = rng.int(0, text.length - 1);
        const b = rng.int(0, text.length - 1);
        const chars = text.split("");
        [chars[a], chars[b]] = [chars[b], chars[a]];
        text = chars.join("");
        break;
      }
      case 6: {
        const start = rng.int(0, text.length - 1);
        const length = rng.int(1, Math.max(1, Math.min(12, text.length - start)));
        const piece = text.slice(start, start + length);
        text = text.slice(0, start) + piece.repeat(rng.int(2, 5)) + text.slice(start + length);
        break;
      }
      default: {
        const at = rng.int(0, text.length);
        text = text.slice(0, at) + rng.pick(dictionary) + text.slice(at);
        break;
      }
    }
    if (text.length > maxLength) text = text.slice(0, maxLength);
  }
  return text;
}

export function splice(a, b, rng) {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  const cutA = rng.int(0, a.length);
  const cutB = rng.int(0, b.length);
  return rng.bool() ? a.slice(0, cutA) + b.slice(cutB) : b.slice(0, cutB) + a.slice(cutA);
}

export function classifyRun(target, input) {
  try {
    const value = target.run(input);
    return { outcome: "ok", value, error: null, signature: target.signature ? target.signature(value) : "ok" };
  } catch (err) {
    if (target.isExpectedError && target.isExpectedError(err)) {
      return {
        outcome: "expected-error",
        value: null,
        error: err,
        signature: `err:${err.name}:${String(err.message).replace(/\d+/g, "#").slice(0, 80)}`,
      };
    }
    return { outcome: "crash", value: null, error: err, signature: `crash:${err?.name}` };
  }
}

export function minimizeInput(input, stillInteresting, options = {}) {
  let current = String(input);
  const maxChecks = options.maxChecks ?? 400;
  let checks = 0;
  const test = (candidate) => {
    if (candidate === current || checks >= maxChecks) return false;
    checks++;
    try {
      return stillInteresting(candidate);
    } catch {
      return false;
    }
  };
  let chunk = Math.ceil(current.length / 2);
  while (chunk >= 1 && checks < maxChecks) {
    let progressed = false;
    for (let start = 0; start + chunk <= current.length && checks < maxChecks; start += chunk) {
      const candidate = current.slice(0, start) + current.slice(start + chunk);
      if (test(candidate)) {
        current = candidate;
        progressed = true;
        start -= chunk;
      }
    }
    if (!progressed) {
      if (chunk === 1) break;
      chunk = Math.ceil(chunk / 2);
    }
  }
  for (let i = 0; i < current.length && checks < maxChecks; i++) {
    if (current[i] === "a") continue;
    const candidate = current.slice(0, i) + "a" + current.slice(i + 1);
    if (test(candidate)) current = candidate;
  }
  return { input: current, checks };
}

export function fuzzTarget(target, options = {}) {
  const seed = options.seed ?? 1;
  const iterations = options.iterations ?? 1000;
  const corpus = (options.corpus ?? target.corpus ?? [""]).slice();
  const dictionary = options.dictionary ?? target.dictionary ?? [];
  const maxLength = options.maxLength ?? 2048;
  const rng = new Rng(seed);
  const signatures = new Set();
  const crashes = [];
  const interesting = [];
  let ok = 0;
  let expectedErrors = 0;
  const startedAt = performance.now();

  for (const seedInput of corpus) {
    const result = classifyRun(target, seedInput);
    signatures.add(result.signature);
    if (result.outcome === "crash") {
      crashes.push({ input: seedInput, error: describeError(result.error), iteration: -1 });
    }
  }

  for (let iteration = 0; iteration < iterations; iteration++) {
    let input;
    if (corpus.length >= 2 && rng.bool(0.15)) {
      input = splice(rng.pick(corpus), rng.pick(corpus), rng);
    } else {
      input = mutate(rng.pick(corpus), rng, { dictionary, maxLength });
    }
    const result = classifyRun(target, input);
    if (result.outcome === "ok") ok++;
    else if (result.outcome === "expected-error") expectedErrors++;
    else {
      const minimized = options.minimizeCrashes === false
        ? { input, checks: 0 }
        : minimizeInput(input, (candidate) => classifyRun(target, candidate).outcome === "crash");
      crashes.push({
        input,
        minimized: minimized.input,
        error: describeError(result.error),
        iteration,
      });
      if (options.stopOnCrash) break;
      continue;
    }
    if (!signatures.has(result.signature)) {
      signatures.add(result.signature);
      interesting.push({ input, signature: result.signature, iteration });
      if (corpus.length < (options.maxCorpus ?? 64)) corpus.push(input);
    }
  }

  return {
    target: target.name,
    seed,
    iterations,
    ok,
    expectedErrors,
    crashes,
    interesting,
    signatures: signatures.size,
    corpusSize: corpus.length,
    durationMs: performance.now() - startedAt,
    clean: crashes.length === 0,
  };
}

function describeError(err) {
  return { name: err?.name ?? "Error", message: String(err?.message ?? err) };
}

export const pawlangParseTarget = {
  name: "pawlang-parse",
  dictionary: PAWLANG_DICTIONARY,
  corpus: [
    "print(1 + 2)",
    "fn fib(n) { if n < 2 { return n } return fib(n - 1) + fib(n - 2) }\nprint(fib(10))",
    "let xs = [1, 2, 3]\nfor x in xs { print(x) }",
    "let s = \"sata ${1 + 1} andagi\"\nprint(s)",
    "while true { break }",
    "let o = {a: 1, b: [true, null]}\nprint(o.a)",
  ],
  run(input) {
    const ast = parsePawLang(input);
    return ast;
  },
  isExpectedError(err) {
    return err instanceof PawError || err?.name === "PawError";
  },
  signature(ast) {
    const kinds = new Set();
    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      if (typeof node.type === "string") kinds.add(node.type);
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === "object") walk(value);
      }
    };
    walk(ast);
    return `ast:${[...kinds].sort().join(",")}`;
  },
};

export const jsonParseTarget = {
  name: "json-parse",
  dictionary: JSON_DICTIONARY,
  corpus: [
    "{\"paw\": [1, 2.5, true, null], \"cloud\": {\"soft\": \"yes\"}}",
    "[1, [2, [3, [4]]], \"sata\"]",
    "\"\\u2601 andagi\"",
    "-12.5e3",
    "{\"a\":1,\"b\":2,\"c\":[{},[]]}",
  ],
  run(input) {
    return parseJson(input);
  },
  isExpectedError(err) {
    return err?.name === "JsonParseError" || err instanceof SyntaxError;
  },
  signature(value) {
    return `json:${shapeOf(value)}`;
  },
};

export const csvParseTarget = {
  name: "csv-parse",
  dictionary: CSV_DICTIONARY,
  corpus: [
    "name,score\nosaka,10\ncwel,9\n",
    "\"sata, andagi\",\"cloud \"\"soft\"\"\"\n1,2\n",
    "a;b;c\n1;2;3",
    "single",
    "x,y\r\n\"multi\nline\",2\r\n",
  ],
  run(input) {
    return parseCsv(input);
  },
  isExpectedError(err) {
    return err instanceof SyntaxError || /csv/i.test(String(err?.message ?? ""));
  },
  signature(rows) {
    const widths = rows.map((r) => r.length).join(".");
    return `csv:${rows.length}x${widths}`;
  },
};

function shapeOf(value, depth = 0) {
  if (value === null) return "null";
  if (Array.isArray(value)) {
    if (depth > 3) return "array";
    return `array<${[...new Set(value.map((v) => shapeOf(v, depth + 1)))].sort().join("|")}>`;
  }
  if (typeof value === "object") {
    if (depth > 3) return "object";
    return `object{${Object.keys(value).sort().map((k) => `${k}:${shapeOf(value[k], depth + 1)}`).join(",")}}`;
  }
  return typeof value;
}

export const FUZZ_TARGETS = [pawlangParseTarget, jsonParseTarget, csvParseTarget];

export function fuzzAllParsers(options = {}) {
  return FUZZ_TARGETS.map((target, i) => fuzzTarget(target, {
    ...options,
    seed: (options.seed ?? 1) + i * 7919,
  }));
}

export function renderFuzzReport(results) {
  const lines = [];
  for (const r of results) {
    lines.push(
      `${r.target}: ${r.iterations} iterations (seed ${r.seed}), ` +
      `${r.ok} ok, ${r.expectedErrors} expected errors, ` +
      `${r.crashes.length} crashes, ${r.signatures} signatures, ` +
      `corpus ${r.corpusSize}, ${r.durationMs.toFixed(1)}ms`,
    );
    for (const crash of r.crashes) {
      lines.push(`  CRASH at iteration ${crash.iteration}: ${crash.error.name}: ${crash.error.message}`);
      lines.push(`    minimized: ${JSON.stringify(crash.minimized ?? crash.input)}`);
    }
  }
  return lines.join("\n");
}
