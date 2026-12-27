import { PawSyntaxError } from "./errors.mjs";
import { formatSolution } from "./formatter.mjs";
import { parseProgram } from "./parser.mjs";
export const REPL_HELP = [
  "PawProlog REPL commands:",
  "  ?- goal.        run a query (bare goals also work)",
  "  clause.         assert a fact or rule",
  "  ;               next solution",
  "  .               stop listing solutions",
  "  listing.        list predicates in the current module",
  "  help.           show this help",
  "  trace.          enable tracing",
  "  notrace.        disable tracing",
  "  halt.           leave the REPL",
].join("\n");
export class PawRepl {
  constructor(engine, options = {}) {
    this.engine = engine;
    this.module = options.module ?? "user";
    this.buffer = "";
    this.iterator = null;
    this.exhausted = true;
    this.halted = false;
    this.prompt = options.prompt ?? "?- ";
    this.solutionCount = 0;
  }
  banner() {
    return "PawProlog 1.0 (compiler14)\nType help. for commands.";
  }
  currentPrompt() {
    if (this.buffer.trim()) return "|    ";
    if (this.iterator && !this.exhausted) return "; ";
    return this.prompt;
  }
  feed(line) {
    const text = String(line);
    if (this.halted) return "";
    const trimmed = text.trim();
    if (!this.buffer && (trimmed === ";" || trimmed === "next")) return this.nextSolution();
    if (!this.buffer && (trimmed === "." || trimmed === "stop")) {
      this.iterator = null;
      this.exhausted = true;
      return "";
    }
    this.buffer = this.buffer ? `${this.buffer}\n${text}` : text;
    if (!looksComplete(this.buffer)) return "";
    const input = this.buffer.trim();
    this.buffer = "";
    return this.execute(input);
  }
  execute(input) {
    if (!input) return "";
    const command = input.replace(/\.$/, "").trim();
    if (command === "help") return REPL_HELP;
    if (command === "halt" || command === "exit" || command === "quit") {
      this.halted = true;
      return "bye";
    }
    if (command === "listing") return this.engine.listing(this.module) || "% no clauses";
    if (command === "trace") {
      this.engine.tracing = true;
      return "true";
    }
    if (command === "notrace") {
      this.engine.tracing = false;
      return "true";
    }
    try {
      if (input.startsWith("?-")) return this.startQuery(input);
      const items = parseProgram(input, { operators: this.engine.operators });
      if (items.length === 1 && items[0].kind === "query") return this.startQuery(input);
      if (items.length >= 1 && items.every((item) => item.kind === "clause" || item.kind === "dcg" || item.kind === "directive")) {
        const result = this.engine.consult(input, { module: this.module });
        if (result.module) this.module = result.module;
        const output = this.engine.takeOutput();
        return output ? `${output}true` : "true";
      }
      return this.startQuery(input);
    } catch (error) {
      return this.formatError(error);
    }
  }
  startQuery(input) {
    this.solutionCount = 0;
    try {
      this.iterator = this.engine.query(input, { module: this.module });
      this.exhausted = false;
      return this.nextSolution(true);
    } catch (error) {
      this.exhausted = true;
      return this.formatError(error);
    }
  }
  nextSolution(first = false) {
    if (!this.iterator || this.exhausted) return first ? "false" : "";
    try {
      const next = this.iterator.next();
      const output = this.engine.takeOutput();
      if (next.done) {
        this.exhausted = true;
        this.iterator = null;
        if (this.solutionCount === 0) return `${output}false`;
        return `${output}false`;
      }
      this.solutionCount++;
      const rendered = formatSolution(next.value.bindings, { operators: this.engine.operators });
      return `${output}${rendered}`;
    } catch (error) {
      this.exhausted = true;
      this.iterator = null;
      return this.formatError(error);
    }
  }
  allSolutions(input, limit = 100) {
    const first = this.feed(input);
    const lines = first ? [first] : [];
    while (this.iterator && !this.exhausted && lines.length < limit) {
      const line = this.feed(";");
      if (line === "false") break;
      if (line) lines.push(line);
    }
    return lines;
  }
  formatError(error) {
    if (error instanceof PawSyntaxError) return error.format();
    return `ERROR: ${this.engine.describeThrown(error)}`;
  }
  reset() {
    this.buffer = "";
    this.iterator = null;
    this.exhausted = true;
    this.halted = false;
    this.solutionCount = 0;
  }
}
export function looksComplete(text) {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (const ch of String(text)) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && (inSingle || inDouble)) {
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === "(" || ch === "[" || ch === "{") depth++;
      if (ch === ")" || ch === "]" || ch === "}") depth--;
    }
  }
  if (depth > 0 || inSingle || inDouble) return false;
  return /\.\s*$/.test(String(text).trim());
}
export function runReplScript(engine, lines) {
  const repl = new PawRepl(engine);
  const transcript = [];
  for (const line of lines) {
    transcript.push(`${repl.currentPrompt()}${line}`);
    const output = repl.feed(line);
    if (output) transcript.push(output);
    if (repl.halted) break;
  }
  return transcript.join("\n");
}
