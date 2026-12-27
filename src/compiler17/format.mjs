// Code formatter (width-aware pretty printer with special-form indentation
// rules) and an interactive REPL core: multiline input accumulation,
// ,commands, history and result printing. The REPL is transport-agnostic:
// feed it lines, it returns output text.
import {
  intern, isSym, isPair, NIL, isNil, listParts, writeDatum, SchemeError, VOID,
  Values,
} from "./values.mjs";
import { parseAll, isCompleteInput } from "./reader.mjs";
import { formHead } from "./expand.mjs";
const BODY_FORMS = new Set([
  "lambda", "let", "let*", "letrec", "letrec*", "define", "begin", "when",
  "unless", "cond", "case", "do", "guard", "parameterize", "let-values",
  "let*-values", "define-record-type", "case-lambda", "let-syntax",
  "letrec-syntax", "while", "until", "define-library",
]);
const DEFINE_LIKE = new Set(["define", "define-syntax", "define-values",
  "define-record-type"]);
export function formatDatum(expr, opts = {}) {
  const width = opts.width || 72;
  const indent = opts.indent || 0;
  const flat = writeDatum(expr);
  if (indent + flat.length <= width || !isPair(expr)) {
    return flat;
  }
  const head = formHead(expr);
  const { items, tail } = listParts(expr);
  if (head !== null && BODY_FORMS.has(head)) {
    return formatBodyForm(expr, items, indent, width, head);
  }
  if (head === "if" && items.length >= 3) {
    const lines = [`(if ${formatDatum(items[1], { width, indent: indent + 4 })}`];
    lines.push(`${spaces(indent + 4)}${formatDatum(items[2], { width, indent: indent + 4 })}`);
    if (items.length === 4) {
      lines.push(`${spaces(indent + 4)}${formatDatum(items[3], { width, indent: indent + 4 })})`);
    } else {
      lines[lines.length - 1] += ")";
    }
    return lines.join("\n");
  }
  if (head === "quote" || head === "quasiquote") {
    const prefix = head === "quote" ? "'" : "`";
    return prefix + formatDatum(items[1], { width, indent: indent + 1 });
  }
  const parts = items.map((item, i) =>
    formatDatum(item, { width, indent: indent + (i === 0 ? 1 : 2) }));
  let out = `(${parts[0]}`;
  for (const part of parts.slice(1)) {
    out += `\n${spaces(indent + 2)}${part}`;
  }
  if (!isNil(tail)) {
    out += `\n${spaces(indent + 2)}. ${formatDatum(tail, { width, indent: indent + 4 })}`;
  }
  return out + ")";
}
function spaces(n) {
  return " ".repeat(n);
}
function formatBodyForm(expr, items, indent, width, head) {
  let headerCount = 1;
  if (head === "lambda" || head === "define" || head === "define-syntax" ||
      head === "define-values" || head === "define-record-type") {
    headerCount = 2;
  } else if (head === "let" || head === "let*" || head === "letrec" ||
             head === "letrec*" || head === "let-values" || head === "let*-values" ||
             head === "parameterize" || head === "guard" || head === "do" ||
             head === "let-syntax" || head === "letrec-syntax") {
    headerCount = isSym(items[1]) ? 3 : 2;
  } else if (head === "when" || head === "unless" || head === "while" ||
             head === "until" || head === "case") {
    headerCount = 2;
  }
  const header = items.slice(0, headerCount)
    .map((item) => formatDatum(item, { width, indent: indent + 2 }))
    .join(" ");
  const bodyIndent = indent + 2;
  const lines = [`(${header}`];
  const body = items.slice(headerCount);
  body.forEach((form, i) => {
    const rendered = formatDatum(form, { width, indent: bodyIndent });
    const prefix = spaces(bodyIndent);
    const suffix = i === body.length - 1 ? ")" : "";
    lines.push(prefix + rendered + suffix);
  });
  if (body.length === 0) {
    lines[0] += ")";
  }
  return lines.join("\n");
}
export function formatSource(source, opts = {}) {
  const forms = parseAll(source);
  return forms.map((form) => formatDatum(form, opts)).join("\n\n") + "\n";
}
export function computeIndent(source) {
  const lines = source.split("\n");
  let depth = 0;
  let lastHead = null;
  let inString = false;
  for (const line of lines) {
    let i = 0;
    while (i < line.length) {
      const ch = line[i];
      if (inString) {
        if (ch === "\\") i++;
        else if (ch === '"') inString = false;
        i++;
        continue;
      }
      if (ch === ";") break;
      if (ch === '"') inString = true;
      else if (ch === "(" || ch === "[") {
        depth++;
        const rest = line.slice(i + 1).trimStart();
        const match = /^[A-Za-z!$%&*+\-./:<=>?@^_~][\w!$%&*+\-./:<=>?@^_~]*/.exec(rest);
        lastHead = match === null ? null : match[0];
      } else if (ch === ")" || ch === "]") {
        depth = Math.max(0, depth - 1);
      }
      i++;
    }
  }
  if (depth === 0) return 0;
  if (lastHead !== null && BODY_FORMS.has(lastHead)) {
    return depth * 2;
  }
  if (lastHead === "if") {
    return depth * 2 + 2;
  }
  return depth * 2;
}
export class Repl {
  constructor(interp, opts = {}) {
    this.interp = interp;
    this.prompt = opts.prompt || "paw> ";
    this.continuationPrompt = opts.continuationPrompt || "  .. ";
    this.buffer = "";
    this.history = [];
    this.done = false;
    this.lastValue = VOID;
    this.showVoid = opts.showVoid === true;
    this.takeOutput();
  }
  banner() {
    return "PawScheme 24.0 (TempleOS-paw) - ,help for commands\n";
  }
  currentPrompt() {
    return this.buffer === "" ? this.prompt : this.continuationPrompt;
  }
  feed(line) {
    if (this.done) {
      return { output: "", done: true };
    }
    const trimmed = line.trim();
    if (this.buffer === "" && trimmed.startsWith(",")) {
      return this.command(trimmed);
    }
    this.buffer = this.buffer === "" ? line : `${this.buffer}\n${line}`;
    if (!isCompleteInput(this.buffer)) {
      return { output: "", done: false, prompt: this.continuationPrompt };
    }
    const source = this.buffer;
    this.buffer = "";
    if (source.trim() === "") {
      return { output: "", done: false, prompt: this.prompt };
    }
    this.history.push(source);
    try {
      const results = this.interp.runAll(source);
      const lines = [];
      for (const value of results) {
        this.lastValue = value;
        this.interp.globalEnv.define(intern("_"), value);
        if (value !== VOID || this.showVoid) {
          lines.push(printResult(value));
        }
      }
      const output = lines.length === 0 ? "" : lines.join("\n") + "\n";
      this.drainOutput();
      return { output: this.takeOutput() + output, done: false, prompt: this.prompt };
    } catch (err) {
      const output = this.takeOutput() + `error: ${err.message}\n`;
      return { output, done: false, prompt: this.prompt, error: err };
    }
  }
  drainOutput() {}
  takeOutput() {
    const port = this.interp.currentOutput;
    if (port !== null && typeof port.getString === "function" &&
        typeof port.chunks !== "undefined") {
      const text = port.getString();
      port.chunks = [];
      return text;
    }
    return "";
  }
  command(line) {
    const [name, ...rest] = line.slice(1).split(/\s+/);
    const arg = rest.join(" ");
    switch (name) {
      case "quit":
      case "exit":
      case "q":
        this.done = true;
        return { output: "bye\n", done: true };
      case "help":
        return {
          output: [
            ",help          this text",
            ",quit          leave the REPL",
            ",env [prefix]  list bindings",
            ",format <expr> pretty-print an expression",
            ",history       show input history",
            ",load <file>   load a virtual file",
            ",features      list features",
            "",
          ].join("\n"),
          done: false,
          prompt: this.prompt,
        };
      case "env": {
        const names = this.interp.globalEnv.allNames()
          .filter((n) => arg === "" || n.startsWith(arg));
        return { output: names.join(" ") + "\n", done: false, prompt: this.prompt };
      }
      case "format": {
        try {
          return { output: formatSource(arg), done: false, prompt: this.prompt };
        } catch (err) {
          return { output: `error: ${err.message}\n`, done: false, prompt: this.prompt };
        }
      }
      case "history":
        return {
          output: this.history.map((h, i) => `${i + 1}: ${h}`).join("\n") + "\n",
          done: false,
          prompt: this.prompt,
        };
      case "load": {
        try {
          this.interp.run(`(load "${arg.replace(/"/g, "")}")`);
          return { output: this.takeOutput(), done: false, prompt: this.prompt };
        } catch (err) {
          return { output: `error: ${err.message}\n`, done: false, prompt: this.prompt };
        }
      }
      case "features":
        return {
          output: Array.from(this.interp.features).join(" ") + "\n",
          done: false,
          prompt: this.prompt,
        };
      default:
        return {
          output: `unknown command: ,${name} (try ,help)\n`,
          done: false,
          prompt: this.prompt,
        };
    }
  }
  runScript(lines) {
    let output = "";
    for (const line of lines) {
      const result = this.feed(line);
      output += result.output;
      if (result.done) break;
    }
    return output;
  }
}
export function printResult(value) {
  if (value instanceof Values) {
    return value.vals.map((v) => writeDatum(v)).join("\n");
  }
  return writeDatum(value);
}
export { SchemeError, NIL };
