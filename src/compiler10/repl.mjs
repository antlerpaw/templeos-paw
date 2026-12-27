import { Interpreter } from "./interpreter.mjs";
import { PawRubyError } from "./errors.mjs";
export class PawRubyRepl {
  constructor(host = {}) {
    this.host = host || {};
    this.interpreter = new Interpreter(this.host);
    this.buffer = "";
    this.history = [];
    this.prompt = this.host.prompt || "pawruby> ";
    this.continuationPrompt = this.host.continuationPrompt || "pawruby* ";
    this.lineNumber = 0;
  }
  currentPrompt() {
    return this.buffer.length > 0 ? this.continuationPrompt : this.prompt;
  }
  isComplete(source) {
    return analyzeCompleteness(source).complete;
  }
  evalLine(line) {
    const text = String(line);
    this.history.push(text);
    this.lineNumber += 1;
    if (this.buffer.length === 0 && text.trim() === "") {
      return { complete: true, value: null, result: null, output: "", prompt: this.prompt };
    }
    const candidate = this.buffer.length > 0 ? `${this.buffer}\n${text}` : text;
    const analysis = analyzeCompleteness(candidate);
    if (!analysis.complete) {
      this.buffer = candidate;
      return {
        complete: false,
        value: null,
        result: null,
        output: "",
        prompt: this.continuationPrompt,
        reason: analysis.reason,
      };
    }
    this.buffer = "";
    return this.evalSource(candidate);
  }
  evalSource(source) {
    const runtime = this.interpreter.runtime;
    const outputBefore = runtime.outputChunks.length;
    try {
      const result = this.interpreter.run(source, "(repl)");
      const output = runtime.outputChunks.slice(outputBefore).join("");
      const inspected = runtime.inspect(result);
      runtime.globals.set("$_", result);
      return {
        complete: true,
        ok: true,
        value: runtime.toJS(result),
        result,
        inspected,
        output,
        prompt: this.prompt,
        error: null,
      };
    } catch (error) {
      const output = runtime.outputChunks.slice(outputBefore).join("");
      const message = error instanceof PawRubyError ? error.format() : String(error && error.message ? error.message : error);
      return {
        complete: true,
        ok: false,
        value: null,
        result: null,
        inspected: null,
        output,
        prompt: this.prompt,
        error,
        errorMessage: message,
      };
    }
  }
  reset() {
    this.buffer = "";
    this.history = [];
    this.interpreter = new Interpreter(this.host);
    return this;
  }
  locals() {
    const out = {};
    for (const [name, value] of Object.entries(this.interpreter.topEnv.snapshot())) {
      out[name] = this.interpreter.runtime.toJS(value);
    }
    return out;
  }
}
export function createRepl(host = {}) {
  return new PawRubyRepl(host);
}
export function analyzeCompleteness(source) {
  const text = String(source);
  const stripped = stripStringsAndComments(text);
  if (hasUnterminatedString(text)) {
    return { complete: false, reason: "unterminated string" };
  }
  const bracketDepth = countBrackets(stripped);
  if (bracketDepth > 0) {
    return { complete: false, reason: "unclosed bracket" };
  }
  if (bracketDepth < 0) {
    return { complete: true, reason: "extra closing bracket" };
  }
  const keywordDepth = countKeywordDepth(stripped);
  if (keywordDepth > 0) {
    return { complete: false, reason: "unclosed block" };
  }
  const trimmed = text.trimEnd();
  if (/[,+\-*/%<>=&|^(\\]$/.test(trimmed)) {
    return { complete: false, reason: "trailing operator" };
  }
  if (/\b(and|or|not)$/.test(trimmed)) {
    return { complete: false, reason: "trailing keyword operator" };
  }
  return { complete: true, reason: "complete" };
}
export function stripStringsAndComments(source) {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "#") {
      while (i < source.length && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += " ";
      i += 1;
      while (i < source.length) {
        const inner = source[i];
        out += inner === "\n" ? "\n" : " ";
        i += 1;
        if (inner === "\\" && i < source.length) {
          out += " ";
          i += 1;
          continue;
        }
        if (inner === quote) {
          break;
        }
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}
export function hasUnterminatedString(source) {
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "#") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let closed = false;
      while (i < source.length) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          closed = true;
          i += 1;
          break;
        }
        i += 1;
      }
      if (!closed) return true;
      continue;
    }
    i += 1;
  }
  return false;
}
export function countBrackets(stripped) {
  let depth = 0;
  for (const ch of stripped) {
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
  }
  return depth;
}
export function countKeywordDepth(stripped) {
  const openers = new Set(["def", "class", "module", "begin", "case", "for"]);
  const conditionalOpeners = new Set(["if", "unless", "while", "until"]);
  const tokens = stripped.match(/[A-Za-z_]\w*[?!]?/g) || [];
  let depth = 0;
  let previous = null;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (openers.has(token)) {
      depth += 1;
    } else if (conditionalOpeners.has(token)) {
      if (previous !== null && isModifierPosition(stripped, token)) {
        depth += 0;
      } else {
        depth += 1;
      }
    } else if (token === "do") {
      depth += 1;
    } else if (token === "end") {
      depth -= 1;
    }
    previous = token;
  }
  return depth;
}
function isModifierPosition(stripped, token) {
  const pattern = new RegExp(`\\S+\\s+${token}\\b`);
  return pattern.test(stripped) && !new RegExp(`(^|\\n|;)\\s*${token}\\b`).test(stripped);
}
