import { runPawLang, createInterpreter } from "../pawlang/index.mjs";
import { normalizePath } from "../kernel/vfs.mjs";
export function pawStringLiteral(value) {
  return JSON.stringify(String(value));
}
export function pawValueLiteral(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return pawStringLiteral(value);
  if (Array.isArray(value)) return `[${value.map(pawValueLiteral).join(", ")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value)
      .map(([key, val]) => `${pawStringLiteral(key)}: ${pawValueLiteral(val)}`);
    return `{${entries.join(", ")}}`;
  }
  return pawStringLiteral(String(value));
}
export function buildEnvPrelude(env, args, cwd) {
  const lines = [];
  lines.push(`let env = ${pawValueLiteral(env)}`);
  lines.push(`let args = ${pawValueLiteral(args)}`);
  lines.push(`let argv = ${pawValueLiteral(args)}`);
  lines.push(`let cwd = ${pawStringLiteral(cwd)}`);
  for (const [name, value] of Object.entries(env)) {
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
      && !["env", "args", "argv", "cwd", "print", "len", "str", "num"].includes(name)) {
      lines.push(`let ${name} = ${pawStringLiteral(value)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}
export function stripShebang(source) {
  if (source.startsWith("#!")) {
    const newline = source.indexOf("\n");
    return newline < 0 ? "" : source.slice(newline + 1);
  }
  return source;
}
export function exitCodeFromPawValue(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.min(255, Math.trunc(value)));
  }
  if (value === false) return 1;
  return 0;
}
export class PawScriptRunner {
  constructor(shell) {
    this.shell = shell;
    this.repl = null;
  }
  host() {
    const shell = this.shell;
    return {
      print: () => {},
      beep: (freq, ms) => { shell.beeps.push({ freq, ms }); },
      clock: () => shell.scheduler.tickCount,
    };
  }
  runSource(source, args = [], opts = {}) {
    const shell = this.shell;
    const env = { ...shell.env, ...(opts.env ?? {}) };
    const prelude = buildEnvPrelude(env, args, shell.cwd);
    const body = stripShebang(String(source));
    try {
      const result = runPawLang(`${prelude}${body}`, this.host());
      const stdout = result.output.length ? `${result.output.join("\n")}\n` : "";
      return {
        stdout,
        stderr: "",
        exitCode: exitCodeFromPawValue(result.value),
        value: result.value,
      };
    } catch (error) {
      const line = error.line ? ` line ${error.line}` : "";
      return {
        stdout: "",
        stderr: `paw:${line} ${error.message}\n`,
        exitCode: 1,
        value: null,
        error,
      };
    }
  }
  runFile(path, args = [], opts = {}) {
    const shell = this.shell;
    const normalized = normalizePath(path, shell.cwd);
    if (!shell.vfs.exists(normalized)) {
      return { stdout: "", stderr: `paw: ${path}: no such file\n`, exitCode: 127, value: null };
    }
    let source;
    try {
      source = shell.vfs.readText(normalized);
    } catch (error) {
      return { stdout: "", stderr: `paw: ${path}: ${error.message}\n`, exitCode: 1, value: null };
    }
    const result = this.runSource(source, args, opts);
    if (result.stderr) result.stderr = result.stderr.replace(/^paw:/, `paw: ${normalized}:`);
    return { ...result, path: normalized };
  }
  evalInline(source, args = []) {
    return this.runSource(source, args);
  }
  replEval(source) {
    if (!this.repl) {
      this.repl = createInterpreter(this.host());
      const prelude = buildEnvPrelude(this.shell.env, this.shell.positional, this.shell.cwd);
      try { this.repl.eval(prelude); } catch { void 0; }
    }
    try {
      const result = this.repl.eval(stripShebang(String(source)));
      return {
        stdout: result.output.length ? `${result.output.join("\n")}\n` : "",
        stderr: "",
        exitCode: exitCodeFromPawValue(result.value),
        value: result.value,
      };
    } catch (error) {
      return { stdout: "", stderr: `paw: ${error.message}\n`, exitCode: 1, value: null, error };
    }
  }
  resetRepl() {
    this.repl = null;
  }
}
export function isPawScript(path, content = null) {
  if (path.endsWith(".paw")) return true;
  if (content !== null && content.startsWith("#!")) {
    return /paw(lang)?/.test(content.split("\n")[0]);
  }
  return false;
}
