// PawPHP REPL: interactive shell with multiline input and meta commands.
import { Interpreter, PhpThrow, ReturnSignal } from "./interpreter.mjs";
import { parseFragment } from "./parser.mjs";
import { varDump, deref } from "./values.mjs";
export class PawRepl {
  constructor(options = {}) {
    this.interp = options.interpreter || new Interpreter(options);
    this.history = [];
    this.buffer = "";
    this.prompt = options.prompt || "pawphp> ";
    this.continuationPrompt = options.continuationPrompt || "       ... ";
    this.echoResults = options.echoResults !== false;
  }
  isComplete(source) {
    let depthParen = 0;
    let depthBrace = 0;
    let depthBracket = 0;
    let inSingle = false;
    let inDouble = false;
    let escaped = false;
    for (const ch of source) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (inSingle) {
        if (ch === "'") inSingle = false;
        continue;
      }
      if (inDouble) {
        if (ch === '"') inDouble = false;
        continue;
      }
      if (ch === "'") inSingle = true;
      else if (ch === '"') inDouble = true;
      else if (ch === "(") depthParen += 1;
      else if (ch === ")") depthParen -= 1;
      else if (ch === "{") depthBrace += 1;
      else if (ch === "}") depthBrace -= 1;
      else if (ch === "[") depthBracket += 1;
      else if (ch === "]") depthBracket -= 1;
    }
    if (inSingle || inDouble) return false;
    return depthParen <= 0 && depthBrace <= 0 && depthBracket <= 0;
  }
  feedLine(line) {
    const trimmed = String(line).trim();
    if (this.buffer === "" && trimmed.startsWith(":")) {
      return this.runMetaCommand(trimmed);
    }
    this.buffer += (this.buffer === "" ? "" : "\n") + line;
    if (!this.isComplete(this.buffer)) {
      return { complete: false, output: "", prompt: this.continuationPrompt };
    }
    const source = this.buffer;
    this.buffer = "";
    return this.evaluate(source);
  }
  evaluate(source) {
    const trimmed = String(source).trim();
    if (trimmed === "") {
      return { complete: true, output: "", value: null };
    }
    this.history.push(source);
    const outputBefore = this.interp.output.length;
    let value = null;
    let error = null;
    try {
      const code = this.prepareCode(trimmed);
      const ast = parseFragment(code);
      const gen = this.interp.execStatements(ast.body, this.interp.globalEnv);
      value = this.interp.drive(gen);
    } catch (err) {
      if (err instanceof ReturnSignal) {
        value = err.value;
      } else if (err instanceof PhpThrow) {
        const obj = err.object;
        const message = obj.getProp("message") || "";
        error = `${obj.className}: ${message}`;
      } else {
        error = err.message || String(err);
      }
    }
    let output = this.interp.output.slice(outputBefore);
    if (error) {
      output += (output === "" || output.endsWith("\n") ? "" : "\n") + error + "\n";
    } else if (this.echoResults && value !== null && value !== undefined) {
      output += varDump(value) + "\n";
    }
    const warnings = this.interp.warnings.splice(0);
    for (const warning of warnings) {
      output += `Warning: ${warning}\n`;
    }
    return { complete: true, output, value: deref(value), error };
  }
  prepareCode(trimmed) {
    let code = trimmed;
    if (code.startsWith("<?php")) code = code.slice(5).trim();
    if (code.endsWith("?>")) code = code.slice(0, -2).trim();
    const statementStarters = [
      "echo ", "if ", "if(", "while ", "while(", "for ", "for(",
      "foreach ", "foreach(", "function ", "class ", "interface ",
      "trait ", "enum ", "try ", "try{", "switch ", "switch(",
      "return", "throw ", "global ", "static ", "unset(", "do ",
      "do{", "abstract ", "final ", "namespace ", "use ", "declare",
      "print ", "print(",
    ];
    const lower = code.toLowerCase();
    const isStatement = statementStarters.some((s) => lower.startsWith(s));
    const hasSemicolon = code.endsWith(";") || code.endsWith("}");
    if (!isStatement && !hasSemicolon) {
      return `return (${code});`;
    }
    if (!hasSemicolon && !code.endsWith("}")) {
      return code + ";";
    }
    return code;
  }
  runMetaCommand(command) {
    const [name, ...rest] = command.slice(1).split(/\s+/);
    switch (name.toLowerCase()) {
      case "help":
        return {
          complete: true,
          output: [
            "PawPHP REPL commands:",
            "  :help          show this help",
            "  :vars          list defined variables",
            "  :functions     list user functions",
            "  :classes       list defined classes",
            "  :history       show input history",
            "  :reset         reset interpreter state",
            "  :quit / :exit  leave the REPL",
            "",
          ].join("\n"),
        };
      case "vars": {
        const lines = [];
        for (const [varName, cell] of this.interp.globalEnv.vars) {
          if (varName.startsWith("_")) continue;
          lines.push(`$${varName} = ${varDump(deref(cell)).split("\n")[0]}`);
        }
        return { complete: true, output: lines.join("\n") + (lines.length ? "\n" : "") };
      }
      case "functions": {
        const names = [...this.interp.functions.keys()].sort();
        return { complete: true, output: names.join("\n") + (names.length ? "\n" : "") };
      }
      case "classes": {
        const names = [...this.interp.classes.values()]
          .map((def) => def.name)
          .sort();
        return { complete: true, output: names.join("\n") + (names.length ? "\n" : "") };
      }
      case "history": {
        const lines = this.history.map((entry, idx) => `${idx + 1}: ${entry}`);
        return { complete: true, output: lines.join("\n") + (lines.length ? "\n" : "") };
      }
      case "reset":
        this.interp = new Interpreter();
        this.buffer = "";
        return { complete: true, output: "State reset.\n" };
      case "quit":
      case "exit":
        return { complete: true, output: "", quit: true };
      case "dump": {
        const varName = rest[0] ? rest[0].replace(/^\$/, "") : "";
        const value = this.interp.globalEnv.getVar(varName);
        return { complete: true, output: varDump(value ?? null) + "\n" };
      }
      default:
        return { complete: true, output: `Unknown command :${name} (try :help)\n` };
    }
  }
  runScript(lines) {
    const outputs = [];
    for (const line of lines) {
      const result = this.feedLine(line);
      if (result.output) outputs.push(result.output);
      if (result.quit) break;
    }
    return outputs.join("");
  }
}
export async function startRepl(options = {}) {
  const repl = new PawRepl(options);
  const readline = await import("node:readline");
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: repl.prompt,
  });
  process.stdout.write("PawPHP interactive shell (type :help, :quit to exit)\n");
  rl.prompt();
  rl.on("line", (line) => {
    const result = repl.feedLine(line);
    if (result.output) process.stdout.write(result.output);
    if (result.quit) {
      rl.close();
      return;
    }
    rl.setPrompt(result.complete === false ? repl.continuationPrompt : repl.prompt);
    rl.prompt();
  });
  await new Promise((resolve) => rl.on("close", resolve));
  return repl;
}
