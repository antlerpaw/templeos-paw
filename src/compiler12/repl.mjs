import { NIL, PawLispError, sym } from "./values.mjs";
import { parenBalance, readAll } from "./reader.mjs";
import { printValue, prettyPrint } from "./printer.mjs";
export class Repl {
  constructor(interp, options = {}) {
    this.interp = interp;
    this.prompt = options.prompt ?? "pawlisp> ";
    this.continuationPrompt = options.continuationPrompt ?? "......> ";
    this.buffer = "";
    this.history = [];
    this.historyIndex = 0;
    this.lastResult = NIL;
    this.resultCounter = 0;
    this.quitRequested = false;
  }
  currentPrompt() {
    return this.buffer.trim() ? this.continuationPrompt : this.prompt;
  }
  banner() {
    return "PawLisp 19.0 (compiler12) — sata andagi edition\nType :help for commands, :quit to exit.";
  }
  helpText() {
    return [
      ":help              show this help",
      ":quit / :exit      leave the REPL",
      ":env               list global bindings",
      ":classes           list defined classes",
      ":macroexpand FORM  show macro expansion",
      ":dis FORM          show bytecode disassembly",
      ":history           show input history",
      ":clear             clear pending input",
      "Any other input is evaluated as PawLisp.",
    ].join("\n");
  }
  feedLine(line) {
    const text = String(line);
    if (!this.buffer.trim() && text.trim().startsWith(":")) {
      return this.handleCommand(text.trim());
    }
    this.buffer += (this.buffer ? "\n" : "") + text;
    const balance = parenBalance(this.buffer);
    if (!balance.complete) {
      return { complete: false, output: "", prompt: this.continuationPrompt };
    }
    const source = this.buffer;
    this.buffer = "";
    if (!source.trim()) return { complete: true, output: "", prompt: this.prompt };
    this.history.push(source);
    this.historyIndex = this.history.length;
    return this.evaluateSource(source);
  }
  evaluateSource(source) {
    const outputBefore = this.interp.outputText().length;
    try {
      const forms = readAll(source);
      let result = NIL;
      for (const form of forms) result = this.interp.eval(form);
      this.lastResult = result;
      this.resultCounter++;
      this.interp.global.define(sym("*last-result*"), result);
      this.interp.global.define(sym("_"), result);
      const printedOutput = this.interp.outputText().slice(outputBefore);
      const rendered = result === NIL && forms.length === 0 ? "" : printValue(this.interp.primary(result));
      const output = (printedOutput ? printedOutput : "") + (rendered ? rendered + "\n" : "");
      return { complete: true, output, value: result, prompt: this.prompt, error: null };
    } catch (err) {
      const message = err instanceof PawLispError ? err.toString() : String(err && err.message ? err.message : err);
      return { complete: true, output: `; error: ${message}\n`, value: null, prompt: this.prompt, error: err };
    }
  }
  handleCommand(commandLine) {
    const spaceIndex = commandLine.indexOf(" ");
    const command = spaceIndex === -1 ? commandLine : commandLine.slice(0, spaceIndex);
    const rest = spaceIndex === -1 ? "" : commandLine.slice(spaceIndex + 1).trim();
    this.history.push(commandLine);
    if (command === ":quit" || command === ":exit" || command === ":q") {
      this.quitRequested = true;
      return { complete: true, output: "bye, cloud clock keeps ticking\n", quit: true, prompt: this.prompt };
    }
    if (command === ":help" || command === ":h") {
      return { complete: true, output: this.helpText() + "\n", prompt: this.prompt };
    }
    if (command === ":env") {
      const names = this.interp.global.ownNames();
      return { complete: true, output: names.join(" ") + "\n", prompt: this.prompt };
    }
    if (command === ":classes") {
      const names = [...this.interp.classes.keys()].sort();
      return { complete: true, output: (names.join(" ") || "(no classes)") + "\n", prompt: this.prompt };
    }
    if (command === ":history") {
      const lines = this.history.map((entry, index) => `${index + 1}: ${entry}`);
      return { complete: true, output: lines.join("\n") + "\n", prompt: this.prompt };
    }
    if (command === ":clear") {
      this.buffer = "";
      return { complete: true, output: "", prompt: this.prompt };
    }
    if (command === ":macroexpand") {
      if (!rest) return { complete: true, output: "; usage: :macroexpand FORM\n", prompt: this.prompt };
      try {
        const forms = readAll(rest);
        const expanded = this.interp.macroexpand(forms[0]);
        return { complete: true, output: prettyPrint(expanded) + "\n", prompt: this.prompt };
      } catch (err) {
        return { complete: true, output: `; error: ${err.message}\n`, prompt: this.prompt, error: err };
      }
    }
    if (command === ":dis") {
      return { complete: true, output: "; use compileToBytecode() from the API for disassembly\n", prompt: this.prompt };
    }
    return { complete: true, output: `; unknown command ${command}, try :help\n`, prompt: this.prompt };
  }
  previousHistory() {
    if (this.historyIndex > 0) this.historyIndex--;
    return this.history[this.historyIndex] ?? "";
  }
  nextHistory() {
    if (this.historyIndex < this.history.length) this.historyIndex++;
    return this.history[this.historyIndex] ?? "";
  }
  reset() {
    this.buffer = "";
    this.quitRequested = false;
    this.lastResult = NIL;
  }
}
export function createRepl(interp, options) {
  return new Repl(interp, options);
}
export async function runRepl(interp, options = {}) {
  const repl = new Repl(interp, options);
  const write = options.write ?? ((text) => process.stdout.write(text));
  const input = options.input ?? process.stdin;
  write(repl.banner() + "\n");
  write(repl.currentPrompt());
  let pending = "";
  for await (const chunk of input) {
    pending += chunk.toString();
    let newlineIndex = pending.indexOf("\n");
    while (newlineIndex !== -1) {
      const line = pending.slice(0, newlineIndex);
      pending = pending.slice(newlineIndex + 1);
      const result = repl.feedLine(line);
      if (result.output) write(result.output);
      if (result.quit || repl.quitRequested) return repl;
      write(repl.currentPrompt());
      newlineIndex = pending.indexOf("\n");
    }
  }
  if (pending.trim()) {
    const result = repl.feedLine(pending);
    if (result.output) write(result.output);
  }
  return repl;
}
export function replEvalLines(interp, lines) {
  const repl = new Repl(interp);
  const outputs = [];
  for (const line of lines) {
    const result = repl.feedLine(line);
    if (result.output) outputs.push(result.output);
    if (result.quit) break;
  }
  return { repl, output: outputs.join("") };
}
