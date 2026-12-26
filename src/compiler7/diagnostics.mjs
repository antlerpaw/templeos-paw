export class PawDiagnostic {
  constructor(severity, message, pos, suggestion = null, code = null) {
    this.severity = severity;
    this.message = message;
    this.line = pos?.line ?? 1;
    this.col = pos?.col ?? 1;
    this.suggestion = suggestion;
    this.code = code;
  }
  format(source = null) {
    const head = `${this.severity}[${this.code ?? "PAW"}] ${this.line}:${this.col}: ${this.message}`;
    const lines = [head];
    if (source) {
      const srcLines = source.split("\n");
      const text = srcLines[this.line - 1];
      if (text !== undefined) {
        lines.push(`  ${this.line} | ${text}`);
        lines.push(`  ${" ".repeat(String(this.line).length)} | ${" ".repeat(Math.max(0, this.col - 1))}^`);
      }
    }
    if (this.suggestion) lines.push(`  hint: ${this.suggestion}`);
    return lines.join("\n");
  }
  toJSON() {
    return { severity: this.severity, message: this.message, line: this.line, col: this.col, suggestion: this.suggestion, code: this.code };
  }
}
export class PawCompileError extends Error {
  constructor(diagnostics, source = null) {
    const errors = diagnostics.filter((d) => d.severity === "error");
    super(errors.map((d) => d.format(source)).join("\n") || "compilation failed");
    this.name = "PawCompileError";
    this.diagnostics = diagnostics;
  }
}
export class PawRuntimeError extends Error {
  constructor(message, pos = null) {
    super(pos ? `${pos.line}:${pos.col}: ${message}` : message);
    this.name = "PawRuntimeError";
    this.pos = pos;
    this.pawMessage = message;
  }
}
export class DiagnosticBag {
  constructor(source = null) {
    this.source = source;
    this.items = [];
  }
  error(message, pos, suggestion = null, code = "E001") {
    const d = new PawDiagnostic("error", message, pos, suggestion, code);
    this.items.push(d);
    return d;
  }
  warn(message, pos, suggestion = null, code = "W001") {
    const d = new PawDiagnostic("warning", message, pos, suggestion, code);
    this.items.push(d);
    return d;
  }
  info(message, pos, suggestion = null, code = "I001") {
    const d = new PawDiagnostic("info", message, pos, suggestion, code);
    this.items.push(d);
    return d;
  }
  hasErrors() {
    return this.items.some((d) => d.severity === "error");
  }
  errors() {
    return this.items.filter((d) => d.severity === "error");
  }
  warnings() {
    return this.items.filter((d) => d.severity === "warning");
  }
  merge(other) {
    for (const d of other.items ?? other) this.items.push(d);
    return this;
  }
  throwIfErrors() {
    if (this.hasErrors()) throw new PawCompileError(this.items, this.source);
  }
  formatAll() {
    return this.items.map((d) => d.format(this.source)).join("\n");
  }
}
export function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  let cur = new Array(n + 1).fill(0);
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}
export function didYouMean(name, candidates) {
  let best = null;
  let bestDist = Infinity;
  for (const cand of candidates) {
    if (cand === name) continue;
    const d = levenshtein(name.toLowerCase(), String(cand).toLowerCase());
    const prefixBonus = String(cand).toLowerCase().startsWith(name.toLowerCase().slice(0, 3)) ? 1 : 0;
    const score = d - prefixBonus;
    if (score < bestDist) {
      bestDist = score;
      best = cand;
    }
  }
  const threshold = Math.max(2, Math.floor(name.length / 2));
  if (best !== null && bestDist <= threshold) return `did you mean '${best}'?`;
  return null;
}
export function posOf(node) {
  return node?.pos ?? { line: 1, col: 1 };
}
export function makePos(line, col, offset = 0) {
  return { line, col, offset };
}
export function describeExpected(expected, actual) {
  return `expected ${expected} but found ${actual}`;
}
export const ErrorCodes = {
  Lex: "E100",
  Parse: "E200",
  UnknownName: "E300",
  TypeMismatch: "E310",
  Arity: "E320",
  Nullable: "E330",
  Effect: "E340",
  Exhaustive: "E350",
  Immutable: "E360",
  Duplicate: "E370",
  Abstract: "E380",
  Return: "E390",
};
