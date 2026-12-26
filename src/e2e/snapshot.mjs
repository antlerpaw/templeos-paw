import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { stableStringify, fnv1a, deepEqual } from "./rng.mjs";
import { AssertionError } from "./assertx.mjs";
export function serializeValue(value, options = {}) {
  const indent = options.indent ?? 2;
  const maxDepth = options.maxDepth ?? 12;
  const redactKeys = new Set(options.redactKeys ?? []);
  const seen = new WeakMap();
  function walk(current, depth, path) {
    if (current === null) return "null";
    if (current === undefined) return "undefined";
    if (typeof current === "number") {
      if (Number.isNaN(current)) return "NaN";
      if (!Number.isFinite(current)) return current > 0 ? "Infinity" : "-Infinity";
      return String(current);
    }
    if (typeof current === "bigint") return `${current}n`;
    if (typeof current === "string") return JSON.stringify(current);
    if (typeof current === "boolean") return String(current);
    if (typeof current === "function") return `[Function ${current.name || "anonymous"}]`;
    if (typeof current === "symbol") return current.toString();
    if (current instanceof Date) return `Date(${current.toISOString()})`;
    if (current instanceof RegExp) return String(current);
    if (current instanceof Error) return `${current.name}(${JSON.stringify(current.message)})`;
    if (current instanceof Uint8Array) {
      const preview = [...current.slice(0, 64)].join(",");
      const suffix = current.length > 64 ? `,...(${current.length} bytes)` : "";
      return `Uint8Array[${preview}${suffix}]`;
    }
    if (depth > maxDepth) return "[MaxDepth]";
    if (seen.has(current)) return `[Circular -> ${seen.get(current)}]`;
    seen.set(current, path);
    const pad = " ".repeat(indent * (depth + 1));
    const closingPad = " ".repeat(indent * depth);
    if (Array.isArray(current)) {
      if (current.length === 0) return "[]";
      const items = current.map((item, index) => `${pad}${walk(item, depth + 1, `${path}[${index}]`)}`);
      return `[\n${items.join(",\n")}\n${closingPad}]`;
    }
    if (current instanceof Map) {
      if (current.size === 0) return "Map{}";
      const entries = [...current.entries()]
        .map(([key, val]) => [stableStringify(key), walk(val, depth + 1, `${path}.get(${stableStringify(key)})`)])
        .sort((a, b) => a[0].localeCompare(b[0]));
      const lines = entries.map(([key, val]) => `${pad}${key} => ${val}`);
      return `Map{\n${lines.join("\n")}\n${closingPad}}`;
    }
    if (current instanceof Set) {
      if (current.size === 0) return "Set{}";
      const items = [...current.values()].map((item) => walk(item, depth + 1, `${path}.has`)).sort();
      const lines = items.map((item) => `${pad}${item}`);
      return `Set{\n${lines.join("\n")}\n${closingPad}}`;
    }
    const keys = Object.keys(current).sort();
    if (keys.length === 0) return "{}";
    const lines = keys.map((key) => {
      const rendered = redactKeys.has(key) ? '"[redacted]"' : walk(current[key], depth + 1, `${path}.${key}`);
      return `${pad}${JSON.stringify(key)}: ${rendered}`;
    });
    const ctorName = current.constructor?.name;
    const prefix = ctorName && ctorName !== "Object" ? `${ctorName} ` : "";
    return `${prefix}{\n${lines.join(",\n")}\n${closingPad}}`;
  }
  return walk(value, 0, "$");
}
export function snapshotHash(value) {
  return fnv1a(serializeValue(value, { indent: 0 }));
}
export function diffLines(expectedText, actualText, options = {}) {
  const context = options.context ?? 2;
  const expected = String(expectedText).split("\n");
  const actual = String(actualText).split("\n");
  const rows = expected.length + 1;
  const cols = actual.length + 1;
  const table = Array.from({ length: rows }, () => new Uint32Array(cols));
  for (let i = expected.length - 1; i >= 0; i--) {
    for (let j = actual.length - 1; j >= 0; j--) {
      table[i][j] = expected[i] === actual[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < expected.length && j < actual.length) {
    if (expected[i] === actual[j]) {
      ops.push({ type: "same", text: expected[i], expectedLine: i + 1, actualLine: j + 1 });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      ops.push({ type: "remove", text: expected[i], expectedLine: i + 1, actualLine: null });
      i += 1;
    } else {
      ops.push({ type: "add", text: actual[j], expectedLine: null, actualLine: j + 1 });
      j += 1;
    }
  }
  while (i < expected.length) ops.push({ type: "remove", text: expected[i], expectedLine: i++ + 1, actualLine: null });
  while (j < actual.length) ops.push({ type: "add", text: actual[j], expectedLine: null, actualLine: j++ + 1 });
  const changedIndexes = new Set();
  ops.forEach((op, index) => {
    if (op.type !== "same") {
      for (let k = Math.max(0, index - context); k <= Math.min(ops.length - 1, index + context); k++) changedIndexes.add(k);
    }
  });
  const rendered = [];
  let skipping = false;
  ops.forEach((op, index) => {
    if (!changedIndexes.has(index)) {
      if (!skipping) rendered.push("  ...");
      skipping = true;
      return;
    }
    skipping = false;
    const sign = op.type === "add" ? "+ " : op.type === "remove" ? "- " : "  ";
    rendered.push(`${sign}${op.text}`);
  });
  return {
    identical: ops.every((op) => op.type === "same"),
    additions: ops.filter((op) => op.type === "add").length,
    removals: ops.filter((op) => op.type === "remove").length,
    ops,
    text: rendered.join("\n"),
  };
}
export function diffValues(expected, actual, options = {}) {
  return diffLines(serializeValue(expected, options), serializeValue(actual, options), options);
}
export function assertSnapshot(actual, expectedText, name = "snapshot") {
  const actualText = serializeValue(actual);
  const diff = diffLines(String(expectedText).trim(), actualText.trim());
  if (!diff.identical) {
    throw new AssertionError(`snapshot "${name}" mismatch (+${diff.additions}/-${diff.removals}):\n${diff.text}`, {
      actual: actualText,
      expected: expectedText,
      operator: "assertSnapshot",
    });
  }
  return actualText;
}
export class SnapshotStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.entries = new Map();
    this.loaded = false;
    this.dirty = false;
  }
  async load() {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw);
      this.entries = new Map(Object.entries(parsed.snapshots ?? {}));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      this.entries = new Map();
    }
    this.loaded = true;
    return this;
  }
  async save() {
    await mkdir(dirname(this.filePath), { recursive: true });
    const payload = { version: 1, snapshots: Object.fromEntries([...this.entries.entries()].sort()) };
    await writeFile(this.filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    this.dirty = false;
    return this.filePath;
  }
  check(name, value, options = {}) {
    if (!this.loaded && !options.allowUnloaded) throw new Error("SnapshotStore.check before load()");
    const serialized = serializeValue(value, options);
    const existing = this.entries.get(name);
    if (existing === undefined) {
      if (options.update || options.createMissing) {
        this.entries.set(name, serialized);
        this.dirty = true;
        return { name, status: "created", serialized };
      }
      throw new AssertionError(`missing snapshot "${name}"; rerun with update to create it`, { operator: "snapshot.missing" });
    }
    const diff = diffLines(existing, serialized, options);
    if (diff.identical) return { name, status: "matched", serialized };
    if (options.update) {
      this.entries.set(name, serialized);
      this.dirty = true;
      return { name, status: "updated", serialized, diff };
    }
    throw new AssertionError(`snapshot "${name}" mismatch:\n${diff.text}`, { operator: "snapshot.mismatch", actual: serialized, expected: existing });
  }
  prune(usedNames) {
    const used = new Set(usedNames);
    const removed = [];
    for (const name of [...this.entries.keys()]) {
      if (!used.has(name)) {
        this.entries.delete(name);
        removed.push(name);
      }
    }
    if (removed.length > 0) this.dirty = true;
    return removed;
  }
  names() {
    return [...this.entries.keys()].sort();
  }
}
export function inlineSnapshot(value) {
  return serializeValue(value);
}
export function compareSnapshots(before, after) {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const report = { added: [], removed: [], changed: [], unchanged: [] };
  for (const name of names) {
    if (!(name in before)) report.added.push(name);
    else if (!(name in after)) report.removed.push(name);
    else if (before[name] !== after[name]) report.changed.push({ name, diff: diffLines(before[name], after[name]) });
    else report.unchanged.push(name);
  }
  return report;
}
export function structuralDiff(expected, actual, path = "$", out = []) {
  if (deepEqual(expected, actual)) return out;
  if (typeof expected !== typeof actual || expected === null || actual === null || typeof expected !== "object") {
    out.push({ path, kind: "value", expected: stableStringify(expected), actual: stableStringify(actual) });
    return out;
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    const max = Math.max(expected.length, actual.length);
    for (let index = 0; index < max; index++) {
      if (index >= expected.length) out.push({ path: `${path}[${index}]`, kind: "added", actual: stableStringify(actual[index]) });
      else if (index >= actual.length) out.push({ path: `${path}[${index}]`, kind: "removed", expected: stableStringify(expected[index]) });
      else structuralDiff(expected[index], actual[index], `${path}[${index}]`, out);
    }
    return out;
  }
  const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
  for (const key of keys) {
    if (!(key in expected)) out.push({ path: `${path}.${key}`, kind: "added", actual: stableStringify(actual[key]) });
    else if (!(key in actual)) out.push({ path: `${path}.${key}`, kind: "removed", expected: stableStringify(expected[key]) });
    else structuralDiff(expected[key], actual[key], `${path}.${key}`, out);
  }
  return out;
}
export function formatStructuralDiff(diffs) {
  if (diffs.length === 0) return "no structural differences";
  return diffs
    .map((diff) => {
      if (diff.kind === "added") return `+ ${diff.path} = ${diff.actual}`;
      if (diff.kind === "removed") return `- ${diff.path} = ${diff.expected}`;
      return `~ ${diff.path}: ${diff.expected} -> ${diff.actual}`;
    })
    .join("\n");
}
