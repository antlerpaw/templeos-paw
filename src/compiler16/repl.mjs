import { PawError } from "./errors.mjs";
import {
  createWorkspace, evaluate, functionToString, isFunctionValue,
} from "./evaluator.mjs";
import { formatValue } from "./formatter.mjs";
import { isCompleteSource } from "./parser.mjs";
import { PRIMITIVE_INFO } from "./primitives.mjs";
import { EXAMPLES, STDLIB_NAMES, installStdlib } from "./stdlib.mjs";

// PawAPL REPL core. The host supplies lines (terminal, test, chat) and
// receives output text; multiline dfns and traditional functions are
// buffered until their braces / ∇ balance. System commands start with
// ) in the APL tradition: )help )vars )fns )clear )off )io )pp )seed
// )time )examples )glyphs )erase )stdlib.
export class PawRepl {
  constructor(options = {}) {
    this.workspace = options.workspace ?? createWorkspace(options);
    if (options.stdlib !== false && !options.workspace) {
      installStdlib(this.workspace);
    }
    this.buffer = "";
    this.done = false;
    this.history = [];
    this.prompt = options.prompt ?? "      ";
    this.continuationPrompt = options.continuationPrompt ?? "  ... ";
  }
  banner() {
    return [
      "PawAPL — an APL-like array language (TempleOS-paw compiler16)",
      "Type )help for commands, )examples for a tour, )off to leave.",
    ].join("\n");
  }
  feed(line) {
    if (this.done) return { output: "", done: true, prompt: "" };
    const text = String(line);
    if (this.buffer === "" && text.trim().startsWith(")")) {
      return this.command(text.trim());
    }
    this.buffer = this.buffer === "" ? text : this.buffer + "\n" + text;
    if (!isCompleteSource(this.buffer)) {
      return { output: "", done: false, prompt: this.continuationPrompt };
    }
    const source = this.buffer;
    this.buffer = "";
    if (source.trim() === "") {
      return { output: "", done: false, prompt: this.prompt };
    }
    this.history.push(source);
    try {
      const result = evaluate(source, this.workspace);
      const parts = [...result.outputs];
      if (result.hasValue && !result.shy) {
        parts.push(this.display(result.value));
      }
      return { output: parts.join("\n"), done: false, prompt: this.prompt };
    } catch (error) {
      return {
        output: this.describeError(error, source),
        done: false,
        prompt: this.prompt,
      };
    }
  }
  display(value) {
    if (isFunctionValue(value)) return functionToString(value);
    return formatValue(value, { pp: this.workspace.pp });
  }
  describeError(error, source) {
    if (error instanceof PawError) return error.describe(source);
    return "ERROR: " + (error?.message ?? String(error));
  }
  command(text) {
    const match = text.match(/^\)(\w+)\s*(.*)$/);
    if (!match) {
      return { output: "unknown command; try )help", done: false, prompt: this.prompt };
    }
    const [, name, rest] = match;
    const arg = rest.trim();
    switch (name.toLowerCase()) {
      case "off":
      case "exit":
      case "quit":
        this.done = true;
        return { output: "paw paw 🐾", done: true, prompt: "" };
      case "help":
        return { output: helpText(), done: false, prompt: this.prompt };
      case "vars":
        return { output: this.listNames(false), done: false, prompt: this.prompt };
      case "fns":
        return { output: this.listNames(true), done: false, prompt: this.prompt };
      case "clear": {
        const fresh = createWorkspace({
          io: this.workspace.io,
          pp: this.workspace.pp,
          seed: this.workspace.rl,
        });
        installStdlib(fresh);
        this.workspace = fresh;
        this.buffer = "";
        return { output: "workspace cleared (stdlib reloaded)", done: false, prompt: this.prompt };
      }
      case "io": {
        if (arg === "") {
          return { output: "⎕IO is " + this.workspace.io, done: false, prompt: this.prompt };
        }
        try {
          evaluate("⎕IO←" + arg, this.workspace);
          return { output: "⎕IO is " + this.workspace.io, done: false, prompt: this.prompt };
        } catch (error) {
          return { output: this.describeError(error, arg), done: false, prompt: this.prompt };
        }
      }
      case "pp": {
        if (arg === "") {
          return { output: "⎕PP is " + this.workspace.pp, done: false, prompt: this.prompt };
        }
        try {
          evaluate("⎕PP←" + arg, this.workspace);
          return { output: "⎕PP is " + this.workspace.pp, done: false, prompt: this.prompt };
        } catch (error) {
          return { output: this.describeError(error, arg), done: false, prompt: this.prompt };
        }
      }
      case "seed": {
        if (arg !== "") this.workspace.setSeed(Number(arg) | 0);
        return { output: "⎕RL is " + this.workspace.rl, done: false, prompt: this.prompt };
      }
      case "time": {
        const started = Date.now();
        const reply = this.feed(arg);
        const elapsed = Date.now() - started;
        return {
          output: (reply.output ? reply.output + "\n" : "") + elapsed + " ms",
          done: reply.done,
          prompt: reply.prompt,
        };
      }
      case "examples":
        return {
          output: EXAMPLES.map(
            (example, i) => (i + 1) + ". " + example.title + "\n   " + example.source,
          ).join("\n"),
          done: false,
          prompt: this.prompt,
        };
      case "glyphs":
        return {
          output: PRIMITIVE_INFO.map(
            ([glyph, label]) => glyph + "  " + label,
          ).join("\n"),
          done: false,
          prompt: this.prompt,
        };
      case "stdlib":
        return { output: STDLIB_NAMES.join(" "), done: false, prompt: this.prompt };
      case "erase": {
        if (!arg) return { output: ")erase needs a name", done: false, prompt: this.prompt };
        const erased = this.workspace.globalEnv.erase(arg);
        return {
          output: erased ? "erased " + arg : "no such name: " + arg,
          done: false,
          prompt: this.prompt,
        };
      }
      case "history":
        return {
          output: this.history.map((entry, i) => (i + 1) + "  " + entry).join("\n"),
          done: false,
          prompt: this.prompt,
        };
      default:
        return {
          output: "unknown command )" + name + "; try )help",
          done: false,
          prompt: this.prompt,
        };
    }
  }
  listNames(functions) {
    const env = this.workspace.globalEnv;
    const names = env.names().filter((name) => {
      const value = env.lookup(name);
      return functions ? isFunctionValue(value) : !isFunctionValue(value);
    });
    names.sort();
    return names.length ? names.join(" ") : "(none)";
  }
  run(lines) {
    const outputs = [];
    for (const line of lines) {
      const reply = this.feed(line);
      if (reply.output) outputs.push(reply.output);
      if (reply.done) break;
    }
    return outputs;
  }
}

export function helpText() {
  return [
    "PawAPL quick help",
    "  1+2×3            right-to-left: 7",
    "  +/⍳10            reduce iota: 55",
    "  mean←{(+/⍵)÷≢⍵}  dfn with ⍵ (right) and ⍺ (left)",
    "  2 3⍴⍳6           reshape into a matrix",
    "  (⍳5)∘.×⍳5        outer product table",
    "  a+.×b            inner product (matrix multiply)",
    "  ASCII digraphs: i. ⍳  r. ⍴  <- ←  <= ≤  e. ∈  t. ⍉",
    "Commands: )help )vars )fns )clear )io )pp )seed )time",
    "          )examples )glyphs )stdlib )erase NAME )history )off",
  ].join("\n");
}

export function createRepl(options = {}) {
  return new PawRepl(options);
}
