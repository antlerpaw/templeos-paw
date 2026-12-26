import { createInterpreter } from "../pawlang/interpreter.mjs";
import { formatValue, typeName } from "../pawlang/stdlib.mjs";
import { OutputConsole } from "./runner.mjs";
export function bracketBalance(source) {
  const text = String(source ?? "");
  const stack = [];
  const pairs = { "(": ")", "[": "]", "{": "}" };
  const closers = new Set(Object.values(pairs));
  let quote = null;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    }
    if (pairs[ch]) stack.push(pairs[ch]);
    else if (closers.has(ch)) {
      if (stack[stack.length - 1] === ch) stack.pop();
      else return { balanced: false, depth: stack.length, error: `unmatched '${ch}'` };
    }
  }
  return { balanced: stack.length === 0 && !quote, depth: stack.length, openQuote: quote, expecting: stack[stack.length - 1] ?? null };
}
export function isIncomplete(source) {
  const balance = bracketBalance(source);
  if (balance.error) return false;
  if (!balance.balanced) return true;
  const trimmed = String(source ?? "").trimEnd();
  return /(\bif|\belse|\bwhile|\bfor|\bfn|\bmatch|\+|-|\*|\/|==|!=|<=|>=|&&|\|\||\band|\bor|,|=>|=)$/.test(trimmed);
}
export class ReplPanel {
  constructor(consoleOut = new OutputConsole(), options = {}) {
    this.console = consoleOut;
    this.options = options;
    this.history = [];
    this.historyIndex = null;
    this.pending = "";
    this.transcript = [];
    this.reset();
  }
  reset() {
    this.interpreter = createInterpreter(this.console.host({ maxSteps: this.options.maxSteps ?? 1000000 }));
    this.pending = "";
    this.console.info("pawlang repl ready — .help for commands");
    return this;
  }
  get prompt() {
    return this.pending ? "... " : "paw> ";
  }
  variables() {
    const out = {};
    for (const [name, slot] of this.interpreter.globals.vars.entries()) {
      const value = slot.value;
      if (value && typeof value === "object" && (value.__pawNative || value.__pawFn)) continue;
      out[name] = value;
    }
    return out;
  }
  functions() {
    const out = [];
    for (const [name, slot] of this.interpreter.globals.vars.entries()) {
      if (slot.value && typeof slot.value === "object" && slot.value.__pawFn) out.push(name);
    }
    return out.sort();
  }
  eval(source) {
    const text = String(source ?? "");
    if (text.trim() === "") return { ok: true, value: null, text: "", output: [], incomplete: false };
    this.history.push(text);
    this.historyIndex = null;
    if (text.trim().startsWith(".")) return this.command(text.trim());
    const combined = this.pending ? `${this.pending}\n${text}` : text;
    if (isIncomplete(combined)) {
      this.pending = combined;
      return { ok: true, value: null, text: "", output: [], incomplete: true, prompt: this.prompt };
    }
    this.pending = "";
    const before = this.console.entries.length;
    try {
      const { value, output } = this.interpreter.eval(combined);
      const shown = value === null || value === undefined ? "" : formatValue(value);
      if (shown) this.console.result(shown);
      const entry = { input: combined, ok: true, value, text: shown, type: typeName(value), output: [...output] };
      this.transcript.push(entry);
      return { ...entry, incomplete: false, prompt: this.prompt };
    } catch (error) {
      const message = String(error.message ?? error);
      this.console.error(message);
      const entry = {
        input: combined,
        ok: false,
        value: null,
        text: "",
        output: this.console.entries.slice(before).filter((e) => e.kind === "print").map((e) => e.text),
        error: { message: message.replace(/^line \d+:\s*/, ""), line: error.line ?? null },
      };
      this.transcript.push(entry);
      return { ...entry, incomplete: false, prompt: this.prompt };
    }
  }
  command(text) {
    const [name, ...rest] = text.slice(1).split(/\s+/);
    const arg = rest.join(" ");
    switch (name) {
      case "help": {
        const help = [
          ".help — this help",
          ".vars — list variables",
          ".fns — list functions",
          ".clear — clear console",
          ".reset — fresh interpreter",
          ".history — show input history",
          ".load <path> — evaluate a project file (needs project)",
          ".type <expr> — type of an expression",
        ];
        for (const line of help) this.console.info(line);
        return { ok: true, value: null, text: help.join("\n"), output: help, command: name };
      }
      case "vars": {
        const vars = this.variables();
        const lines = Object.entries(vars).map(([key, value]) => `${key} = ${formatValue(value)}`);
        for (const line of lines) this.console.info(line);
        return { ok: true, value: vars, text: lines.join("\n"), output: lines, command: name };
      }
      case "fns": {
        const fns = this.functions();
        this.console.info(fns.join(", ") || "(no functions)");
        return { ok: true, value: fns, text: fns.join(", "), output: [fns.join(", ")], command: name };
      }
      case "clear":
        this.console.clear();
        return { ok: true, value: null, text: "", output: [], command: name };
      case "reset":
        this.reset();
        return { ok: true, value: null, text: "", output: [], command: name };
      case "history": {
        const lines = this.history.map((item, index) => `${index + 1}  ${item}`);
        for (const line of lines) this.console.info(line);
        return { ok: true, value: [...this.history], text: lines.join("\n"), output: lines, command: name };
      }
      case "type": {
        const result = this.eval(arg);
        const type = typeName(result.value);
        this.console.info(type);
        return { ...result, text: type, command: name };
      }
      case "load": {
        if (!this.options.project) {
          this.console.error(".load needs a project");
          return { ok: false, value: null, text: "", output: [], command: name, error: { message: "no project" } };
        }
        try {
          const source = this.options.project.readFile(arg);
          return { ...this.eval(source), command: name };
        } catch (error) {
          this.console.error(error.message);
          return { ok: false, value: null, text: "", output: [], command: name, error: { message: error.message } };
        }
      }
      default:
        this.console.error(`unknown repl command .${name} — try .help`);
        return { ok: false, value: null, text: "", output: [], command: name, error: { message: `unknown command .${name}` } };
    }
  }
  historyUp(current = "") {
    if (this.history.length === 0) return current;
    if (this.historyIndex === null) this.historyIndex = this.history.length - 1;
    else this.historyIndex = Math.max(0, this.historyIndex - 1);
    return this.history[this.historyIndex];
  }
  historyDown() {
    if (this.historyIndex === null) return "";
    this.historyIndex++;
    if (this.historyIndex >= this.history.length) {
      this.historyIndex = null;
      return "";
    }
    return this.history[this.historyIndex];
  }
  complete(prefix) {
    const names = [
      ...Object.keys(this.variables()),
      ...this.functions(),
      "print", "beep", "len", "push", "pop", "str", "num", "abs", "floor", "ceil",
      "sqrt", "min", "max", "random", "upper", "lower", "split", "join", "type",
      "fn", "let", "const", "if", "else", "while", "for", "return", "match",
    ];
    const unique = [...new Set(names)];
    return unique.filter((name) => name.startsWith(prefix)).sort();
  }
  loadProjectFile(project, path) {
    const source = project.readFile(path);
    return this.eval(source);
  }
}
export function createRepl(consoleOut, options) {
  return new ReplPanel(consoleOut, options);
}
