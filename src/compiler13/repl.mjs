// Interactive read-eval-print loop for PawForth, usable from a terminal,
// a test, or any host that can feed it one line at a time.
import { tokenize } from "./lexer.mjs";
import { PawForthError, THROW_CODES } from "./errors.mjs";
import { printStack } from "./words-string-io.mjs";
import { printFloatStack } from "./words-float.mjs";
import { decompile } from "./decompiler.mjs";
import { formatForth, lintForth } from "./formatter.mjs";

export function definitionDepth(source) {
  let depth = 0;
  let tokens;
  try {
    tokens = tokenize(source);
  } catch {
    return 0;
  }
  for (const token of tokens) {
    if (token.type !== "word") continue;
    const upper = token.text.toUpperCase();
    if (upper === ":" || upper === ":NONAME" || upper === "[:") depth += 1;
    if (upper === ";" || upper === ";]") depth -= 1;
  }
  return depth;
}

export class PawForthRepl {
  constructor(vm, options = {}) {
    this.vm = vm;
    this.buffer = "";
    this.history = [];
    this.done = false;
    this.showStack = options.showStack === true;
    this.promptText = options.prompt ?? "ok";
    this.continuationPrompt = options.continuationPrompt ?? "...";
    this.bannerText = options.banner
      ?? "PawForth compiler13 - type .help for commands, .bye to leave";
  }

  banner() {
    return `${this.bannerText}\n`;
  }

  prompt() {
    if (this.done) return "";
    if (this.buffer) return `${this.continuationPrompt} `;
    if (this.showStack) return `${this.promptText} ${printStack(this.vm)}`;
    return `${this.promptText} `;
  }

  get buffering() {
    return this.buffer.length > 0;
  }

  reset() {
    this.buffer = "";
    this.done = false;
    this.vm.reset();
    return this;
  }

  command(line) {
    const trimmed = line.trim();
    const lower = trimmed.toLowerCase();
    if (lower === ".bye" || lower === "bye") {
      this.done = true;
      return { output: "bye\n", done: true };
    }
    if (lower === ".help" || lower === "help") {
      return {
        output: [
          ".help          this help",
          ".words         list dictionary words",
          ".stack         show data stack",
          ".fstack        show floating stack",
          ".see NAME      decompile a word",
          ".format SRC    format Forth source",
          ".lint SRC      lint Forth source",
          ".clear         clear stacks and output",
          ".history       show input history",
          ".bye           leave the repl",
          "",
        ].join("\n"),
      };
    }
    if (lower === ".words") {
      const names = this.vm.dictionary.wordNames();
      return { output: `${names.join(" ")}\n` };
    }
    if (lower === ".stack") {
      return { output: `${printStack(this.vm)}\n` };
    }
    if (lower === ".fstack") {
      return { output: `${printFloatStack(this.vm)}\n` };
    }
    if (lower.startsWith(".see ")) {
      const name = trimmed.slice(5).trim();
      return { output: decompile(this.vm, name) };
    }
    if (lower.startsWith(".format ")) {
      return { output: formatForth(trimmed.slice(8)) };
    }
    if (lower.startsWith(".lint ")) {
      const issues = lintForth(trimmed.slice(6));
      if (issues.length === 0) return { output: "no issues\n" };
      return {
        output: issues.map((issue) => `${issue.severity}: ${issue.message}`).join("\n") + "\n",
      };
    }
    if (lower === ".clear") {
      this.vm.clearStacks();
      this.vm.clearOutput();
      return { output: "" };
    }
    if (lower === ".history") {
      return { output: this.history.map((entry, i) => `${i + 1}  ${entry}`).join("\n") + "\n" };
    }
    return null;
  }

  feed(line) {
    const text = String(line ?? "");
    if (this.done) {
      return {
        output: "",
        stack: [...this.vm.dataStack],
        floatStack: [...this.vm.floatStack],
        prompt: "",
        done: true,
        complete: true,
        error: null,
      };
    }
    this.history.push(text);
    if (!this.buffer && text.trim().startsWith(".")) {
      try {
        const result = this.command(text);
        if (result) {
          return {
            output: result.output,
            stack: [...this.vm.dataStack],
            floatStack: [...this.vm.floatStack],
            prompt: this.prompt(),
            done: this.done,
            complete: true,
            error: null,
          };
        }
      } catch (error) {
        return this.errorResult(error, "");
      }
    }
    this.buffer = this.buffer ? `${this.buffer}\n${text}` : text;
    if (definitionDepth(this.buffer) > 0) {
      return {
        output: "",
        stack: [...this.vm.dataStack],
        floatStack: [...this.vm.floatStack],
        prompt: this.prompt(),
        done: false,
        complete: false,
        error: null,
      };
    }
    const source = this.buffer;
    this.buffer = "";
    const outputStart = this.vm.outputChunks.length;
    try {
      const output = this.vm.evaluate(source, { name: "<repl>" });
      return {
        output,
        stack: [...this.vm.dataStack],
        floatStack: [...this.vm.floatStack],
        prompt: this.prompt(),
        done: this.done,
        complete: true,
        error: null,
      };
    } catch (error) {
      const partial = this.vm.outputChunks.slice(outputStart).join("");
      if (error instanceof PawForthError && error.code === THROW_CODES.QUIT) {
        this.done = true;
        return {
          output: partial,
          stack: [...this.vm.dataStack],
          floatStack: [...this.vm.floatStack],
          prompt: "",
          done: true,
          complete: true,
          error: null,
        };
      }
      return this.errorResult(error, partial);
    }
  }

  errorResult(error, partialOutput) {
    const message = error instanceof PawForthError
      ? error.describe()
      : String(error?.message ?? error);
    return {
      output: `${partialOutput}${message}\n`,
      stack: [...this.vm.dataStack],
      floatStack: [...this.vm.floatStack],
      prompt: this.prompt(),
      done: this.done,
      complete: true,
      error,
    };
  }

  feedAll(lines) {
    const results = [];
    for (const line of lines) {
      results.push(this.feed(line));
      if (this.done) break;
    }
    return results;
  }

  transcript(lines) {
    let out = this.banner();
    for (const line of lines) {
      out += `${this.prompt()}${line}\n`;
      const result = this.feed(line);
      out += result.output;
      if (result.done) break;
    }
    return out;
  }
}

export function createRepl(vm, options = {}) {
  return new PawForthRepl(vm, options);
}
