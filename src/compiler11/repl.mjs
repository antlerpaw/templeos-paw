import { Env } from "./pattern.mjs";
import { formatTerm } from "./values.mjs";
import { formatSource } from "./formatter.mjs";
export class Repl {
  constructor(vm, options = {}) {
    this.vm = vm;
    this.env = options.env || vm.replEnv || new Env();
    this.buffer = "";
    this.history = [];
    this.historyIndex = 0;
    this.prompt = options.prompt || "paw> ";
    this.continuationPrompt = options.continuationPrompt || "...> ";
    this.lastValue = undefined;
    this.commands = new Map();
    this.registerBuiltinCommands();
  }
  registerBuiltinCommands() {
    this.commands.set("help", () => this.helpText());
    this.commands.set("h", () => this.helpText());
    this.commands.set("modules", () => this.vm.moduleNames().join("\n"));
    this.commands.set("m", () => this.vm.moduleNames().join("\n"));
    this.commands.set("bindings", () => this.bindingsText());
    this.commands.set("b", () => this.bindingsText());
    this.commands.set("forget", () => {
      this.env = new Env();
      this.vm.replEnv = this.env;
      return "ok";
    });
    this.commands.set("f", () => this.commands.get("forget")());
    this.commands.set("processes", () => {
      return this.vm
        .processes()
        .map((pid) => pid.toString())
        .join("\n");
    });
    this.commands.set("regs", () => {
      return this.vm.scheduler
        .registeredNames()
        .map((name) => name.name)
        .join("\n");
    });
    this.commands.set("flush", () => {
      const messages = this.vm.drainMailbox();
      return messages.map((message) => formatTerm(message)).join("\n") || "ok";
    });
    this.commands.set("history", () => {
      return this.history.map((entry, index) => index + 1 + ": " + entry).join("\n");
    });
    this.commands.set("stats", () => JSON.stringify(this.vm.stats(), null, 2));
    this.commands.set("now", () => String(this.vm.now()));
    this.commands.set("run", () => {
      const result = this.vm.run();
      return "ok steps=" + result.steps + " now=" + result.now;
    });
    this.commands.set("output", () => this.vm.output);
    this.commands.set("clear", () => {
      this.vm.clearOutput();
      return "ok";
    });
  }
  helpText() {
    const lines = [
      "PawErlang shell",
      "  expression.        evaluate (bindings persist)",
      "  help().            this help",
      "  modules().         list modules",
      "  bindings().        show variable bindings",
      "  forget().          clear bindings",
      "  processes().       list processes",
      "  regs().            registered names",
      "  flush().           drain mailbox",
      "  history().         command history",
      "  stats().           VM statistics",
      "  run().             run scheduler to idle",
      "  format(\"...\").    format source",
      "  load(\"...\").      load module source",
      "  quit().            leave shell",
    ];
    return lines.join("\n");
  }
  bindingsText() {
    const names = this.env.names();
    if (names.length === 0) {
      return "ok";
    }
    return names
      .map((name) => name + " = " + formatTerm(this.env.get(name)))
      .join("\n");
  }
  currentPrompt() {
    return this.buffer ? this.continuationPrompt : this.prompt;
  }
  isComplete(text) {
    const trimmed = text.trim();
    if (!trimmed) return false;
    if (!trimmed.endsWith(".")) return false;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (const ch of trimmed) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\" && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') inString = !inString;
      if (inString) continue;
      if (ch === "(" || ch === "[" || ch === "{") depth += 1;
      if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    }
    return depth <= 0;
  }
  evalLine(line) {
    const text = String(line);
    if (!this.buffer && text.trim() === "") {
      return "";
    }
    this.buffer = this.buffer ? this.buffer + "\n" + text : text;
    if (!this.isComplete(this.buffer)) {
      return null;
    }
    const input = this.buffer;
    this.buffer = "";
    return this.evalInput(input);
  }
  evalInput(input) {
    const trimmed = input.trim();
    this.history.push(trimmed);
    this.historyIndex = this.history.length;
    const commandMatch = trimmed.match(/^([a-z_]+)\(\)\.$/);
    if (commandMatch && this.commands.has(commandMatch[1])) {
      return this.commands.get(commandMatch[1])();
    }
    if (trimmed === "quit()." || trimmed === "q().") {
      return "quit";
    }
    const formatMatch = trimmed.match(/^format\((.*)\)\.$/s);
    if (formatMatch) {
      try {
        const source = this.vm.eval(formatMatch[1] + ".", { env: this.env });
        return formatSource(String(source));
      } catch (error) {
        return this.errorText(error);
      }
    }
    const loadMatch = trimmed.match(/^load\((.*)\)\.$/s);
    if (loadMatch) {
      try {
        const source = this.vm.eval(loadMatch[1] + ".", { env: this.env });
        const info = this.vm.loadModule(String(source));
        return "ok " + info.module + " v" + info.version;
      } catch (error) {
        return this.errorText(error);
      }
    }
    try {
      const value = this.vm.eval(trimmed, { env: this.env });
      this.lastValue = value;
      this.env.set("V", value);
      return formatTerm(value);
    } catch (error) {
      return this.errorText(error);
    }
  }
  errorText(error) {
    const klass = error.erlangClass || "error";
    const reason = error.term !== undefined ? formatTerm(error.term) : error.message;
    return "** exception " + klass + ": " + reason;
  }
  complete(prefix) {
    const candidates = new Set();
    for (const name of this.vm.moduleNames()) {
      candidates.add(name);
      candidates.add(name + ":");
    }
    for (const command of this.commands.keys()) {
      candidates.add(command + "()");
    }
    for (const name of this.env.names()) {
      candidates.add(name);
    }
    const keywords = [
      "case", "of", "end", "receive", "after", "fun", "when", "try", "catch",
      "begin", "if", "andalso", "orelse", "div", "rem",
    ];
    for (const keyword of keywords) {
      candidates.add(keyword);
    }
    return Array.from(candidates)
      .filter((candidate) => candidate.startsWith(prefix))
      .sort();
  }
  previousHistory() {
    if (this.historyIndex > 0) {
      this.historyIndex -= 1;
    }
    return this.history[this.historyIndex] || "";
  }
  nextHistory() {
    if (this.historyIndex < this.history.length) {
      this.historyIndex += 1;
    }
    return this.history[this.historyIndex] || "";
  }
  reset() {
    this.buffer = "";
    this.env = new Env();
    this.vm.replEnv = this.env;
    this.lastValue = undefined;
  }
}
export function createRepl(vm, options = {}) {
  return new Repl(vm, options);
}
export async function runRepl(vm, input, output) {
  const repl = createRepl(vm);
  output.write(repl.currentPrompt());
  for await (const line of input) {
    const result = repl.evalLine(line);
    if (result === "quit") {
      break;
    }
    if (result !== null && result !== "") {
      output.write(result + "\n");
    }
    output.write(repl.currentPrompt());
  }
  return repl;
}
