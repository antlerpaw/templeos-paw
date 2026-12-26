import { SkipScenario, scenarioAvailability } from "./registry.mjs";
export class ScenarioAssertion extends Error {
  constructor(message) {
    super(message);
    this.name = "ScenarioAssertion";
  }
}
export function assert(condition, message) {
  if (!condition) throw new ScenarioAssertion(message || "assertion failed");
  return true;
}
export function assertEqual(actual, expected, message) {
  if (!Object.is(actual, expected)) {
    throw new ScenarioAssertion(
      `${message || "values differ"}: expected ${formatValue(expected)}, got ${formatValue(actual)}`,
    );
  }
  return true;
}
export function assertDeepEqual(actual, expected, message) {
  const a = canonicalStringify(actual);
  const b = canonicalStringify(expected);
  if (a !== b) {
    throw new ScenarioAssertion(`${message || "deep values differ"}: ${a} !== ${b}`);
  }
  return true;
}
export function assertClose(actual, expected, epsilon, message) {
  const tolerance = epsilon === undefined ? 1e-9 : epsilon;
  if (!Number.isFinite(actual) || Math.abs(actual - expected) > tolerance) {
    throw new ScenarioAssertion(
      `${message || "numbers not close"}: expected ${expected} +/- ${tolerance}, got ${actual}`,
    );
  }
  return true;
}
export function assertFinite(value, message) {
  if (!Number.isFinite(value)) {
    throw new ScenarioAssertion(`${message || "not finite"}: ${value}`);
  }
  return true;
}
export function assertInRange(value, low, high, message) {
  assertFinite(value, message);
  if (value < low || value > high) {
    throw new ScenarioAssertion(
      `${message || "out of range"}: ${value} not in [${low}, ${high}]`,
    );
  }
  return true;
}
export function formatValue(value) {
  if (typeof value === "string") return JSON.stringify(value);
  if (value instanceof Uint8Array) return `Uint8Array(${value.length})`;
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text.slice(0, 200);
  } catch {
    return String(value);
  }
}
export function canonicalize(value, seen = new Set()) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return String(value);
    return Math.round(value * 1e9) / 1e9;
  }
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (value instanceof Uint8Array) return Array.from(value);
  if (ArrayBuffer.isView(value)) return Array.from(value);
  if (value instanceof Map) {
    const entries = Array.from(value.entries()).map(([key, item]) => [
      canonicalize(key, seen),
      canonicalize(item, seen),
    ]);
    entries.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    return { __map: entries };
  }
  if (value instanceof Set) {
    return Array.from(value).map((item) => canonicalize(item, seen));
  }
  if (typeof value === "object") {
    if (seen.has(value)) return "[circular]";
    seen.add(value);
    if (Array.isArray(value)) {
      const result = value.map((item) => canonicalize(item, seen));
      seen.delete(value);
      return result;
    }
    const result = {};
    for (const key of Object.keys(value).sort()) {
      if (typeof value[key] === "function") continue;
      result[key] = canonicalize(value[key], seen);
    }
    seen.delete(value);
    return result;
  }
  return String(value);
}
export function canonicalStringify(value) {
  return JSON.stringify(canonicalize(value));
}
export function fnv1aHex(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index) & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
    hash ^= (text.charCodeAt(index) >> 8) & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
export function digestOf(value, securityModule) {
  const text = typeof value === "string" ? value : canonicalStringify(value);
  if (securityModule && typeof securityModule.sha256Hex === "function") {
    try {
      return securityModule.sha256Hex(text);
    } catch {
      return fnv1aHex(text);
    }
  }
  return fnv1aHex(text);
}
export function bytesToHexLocal(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
export function hexToBytesLocal(hex) {
  const clean = String(hex).replace(/\s+/g, "");
  const bytes = new Uint8Array(clean.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(clean.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}
export function chunkBytes(bytes, size) {
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += size) {
    chunks.push(bytes.slice(offset, offset + size));
  }
  return chunks;
}
export function concatChunks(chunks) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}
export function meanOf(values) {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
export function sumOf(values) {
  return values.reduce((sum, value) => sum + value, 0);
}
export function roundTo(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
export async function runScenario(registry, scenario) {
  const started = performance.now();
  const availability = scenarioAvailability(registry, scenario);
  if (!availability.runnable) {
    return {
      id: scenario.id,
      title: scenario.title,
      status: "skipped",
      requires: availability.required,
      missing: availability.missing,
      reason: `missing modules: ${availability.missing.join(", ")}`,
      durationMs: 0,
      metrics: {},
      digest: null,
    };
  }
  try {
    const context = { registry, assert, assertEqual, assertDeepEqual };
    const output = await scenario.run(context);
    const metrics = output && output.metrics ? output.metrics : {};
    const security = registry.byName.get("security2")?.module || null;
    return {
      id: scenario.id,
      title: scenario.title,
      status: "passed",
      requires: availability.required,
      missing: [],
      reason: null,
      durationMs: roundTo(performance.now() - started, 3),
      metrics,
      digest: digestOf({ id: scenario.id, metrics }, security),
    };
  } catch (error) {
    const skipped = error instanceof SkipScenario || error?.isSkip === true;
    return {
      id: scenario.id,
      title: scenario.title,
      status: skipped ? "skipped" : "failed",
      requires: availability.required,
      missing: [],
      reason: String(error && error.message ? error.message : error),
      durationMs: roundTo(performance.now() - started, 3),
      metrics: {},
      digest: null,
    };
  }
}
export async function runScenarios(registry, scenarios) {
  const results = [];
  for (const scenario of scenarios) {
    results.push(await runScenario(registry, scenario));
  }
  return summarizeResults(results);
}
export function summarizeResults(results) {
  const passed = results.filter((result) => result.status === "passed");
  const skipped = results.filter((result) => result.status === "skipped");
  const failed = results.filter((result) => result.status === "failed");
  return {
    results,
    total: results.length,
    passed: passed.length,
    skipped: skipped.length,
    failed: failed.length,
    ok: failed.length === 0,
    totalDurationMs: roundTo(sumOf(results.map((result) => result.durationMs)), 3),
    digests: passed.map((result) => ({ id: result.id, digest: result.digest })),
  };
}
export function validateScenario(scenario) {
  assert(typeof scenario.id === "string" && scenario.id.length > 0, "scenario id");
  assert(typeof scenario.title === "string", "scenario title");
  assert(Array.isArray(scenario.requires), "scenario requires");
  assert(typeof scenario.run === "function", "scenario run");
  return scenario;
}
export function validateScenarios(scenarios) {
  const seen = new Set();
  for (const scenario of scenarios) {
    validateScenario(scenario);
    assert(!seen.has(scenario.id), `duplicate scenario id ${scenario.id}`);
    seen.add(scenario.id);
  }
  return scenarios;
}
