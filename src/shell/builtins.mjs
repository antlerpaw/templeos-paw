import { normalizePath, joinPath, dirname, basename } from "../kernel/vfs.mjs";
import { formatMode, parseMode, applySymbolicMode } from "../kernel/permissions.mjs";
import { checksumHex } from "../kernel/checksum.mjs";
import { sha256Hex } from "../stdlib/crypto.mjs";
import { matchGlob } from "./expand.mjs";
import { normalizeSignal } from "./jobs.mjs";
import { initRepo, findRepoRoot, readRepoState, renderPrompt } from "./prompt.mjs";
export function ok(stdout = "", exitCode = 0) {
  return { stdout, stderr: "", exitCode };
}
export function fail(message, exitCode = 1) {
  return { stdout: "", stderr: message.endsWith("\n") ? message : `${message}\n`, exitCode };
}
export function linesOf(text) {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}
export function joinLines(lines) {
  return lines.length ? `${lines.join("\n")}\n` : "";
}
export function parseFlags(args, spec) {
  const valueFlags = new Set();
  const boolFlags = new Set();
  for (let i = 0; i < spec.length; i++) {
    if (spec[i + 1] === ":") { valueFlags.add(spec[i]); i++; }
    else boolFlags.add(spec[i]);
  }
  const flags = new Map();
  const rest = [];
  let noMoreFlags = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (noMoreFlags || arg === "-" || !arg.startsWith("-") || /^-\d+$/.test(arg)) {
      rest.push(arg);
      continue;
    }
    if (arg === "--") { noMoreFlags = true; continue; }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const name = eq < 0 ? arg.slice(2) : arg.slice(2, eq);
      flags.set(name, eq < 0 ? true : arg.slice(eq + 1));
      continue;
    }
    for (let j = 1; j < arg.length; j++) {
      const letter = arg[j];
      if (valueFlags.has(letter)) {
        const inline = arg.slice(j + 1);
        if (inline !== "") flags.set(letter, inline);
        else if (i + 1 < args.length) flags.set(letter, args[++i]);
        else return { flags, rest, error: `option -${letter} needs an argument` };
        break;
      }
      if (!boolFlags.has(letter) && spec !== "*") {
        return { flags, rest, error: `unknown option -${letter}` };
      }
      flags.set(letter, true);
    }
  }
  return { flags, rest, error: null };
}
export function humanSize(bytes) {
  const units = ["B", "K", "M", "G", "T"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return unit === 0 ? `${bytes}` : `${value.toFixed(1)}${units[unit]}`;
}
function resolve(shell, path) {
  return normalizePath(path, shell.cwd);
}
function readInput(shell, files, stdin, command) {
  const chunks = [];
  let stderr = "";
  let exitCode = 0;
  if (files.length === 0) {
    chunks.push({ name: null, text: stdin });
    return { chunks, stderr, exitCode };
  }
  for (const file of files) {
    if (file === "-") {
      chunks.push({ name: "-", text: stdin });
      continue;
    }
    try {
      chunks.push({ name: file, text: shell.vfs.readText(resolve(shell, file)) });
    } catch (error) {
      stderr += `${command}: ${file}: ${error.code ?? error.message}\n`;
      exitCode = 1;
    }
  }
  return { chunks, stderr, exitCode };
}
function copyRecursive(shell, source, target) {
  const stat = shell.vfs.lstat(source);
  if (stat.type === "symlink") {
    if (shell.vfs.lexists(target)) shell.vfs.rmRecursive(target);
    shell.vfs.symlink(shell.vfs.readlink(source), target);
    return 1;
  }
  if (stat.type === "file") {
    const parent = dirname(target);
    if (!shell.vfs.exists(parent)) shell.vfs.mkdirp(parent);
    shell.vfs.copyFile(source, target);
    return 1;
  }
  if (!shell.vfs.exists(target)) shell.vfs.mkdirp(target);
  let count = 1;
  for (const name of shell.vfs.readdir(source)) {
    count += copyRecursive(shell, joinPath(source, name), joinPath(target, name));
  }
  return count;
}
function formatLong(shell, path, name, human) {
  const stat = shell.vfs.lstat(path);
  const typeChar = stat.type === "dir" ? "d" : stat.type === "symlink" ? "l" : "-";
  const size = human ? humanSize(stat.size) : String(stat.size);
  let display = name;
  if (stat.type === "symlink") display += ` -> ${shell.vfs.readlink(path)}`;
  return `${typeChar}${formatMode(stat.mode)} ${stat.linkCount} ${stat.ownerUid} ${stat.groupGid} ${size.padStart(6)} ${stat.modifiedAt} ${display}`;
}
const HELP = {
  cd: "cd [dir] - change directory (cd - goes back, bare cd goes home)",
  ls: "ls [-laR1htSr] [path...] - list directory entries",
  cat: "cat [-nb] [file...] - concatenate files or stdin",
  echo: "echo [-ne] [text...] - print text",
  grep: "grep [-ivncrFl] pattern [file...] - search lines",
  find: "find [path] [-name glob] [-type f|d|l] [-maxdepth n] [-empty]",
  paw: "paw [-e code] [file.paw] [args...] - run PawLang",
  pkg: "pkg list|search|info|install|remove|verify|outdated [name] [range]",
  jobs: "jobs - list background jobs; fg/bg/kill/wait control them",
  history: "history [n] | history -c | history -d n | history search <text>",
  export: "export NAME=value | export NAME | export -p",
  alias: "alias [name=value] - define or show aliases",
  chmod: "chmod mode path... - octal (755) or symbolic (u+x)",
  tree: "tree [-L depth] [path] - show directory tree",
  ps: "ps - list scheduler processes",
  test: "test expr - file/string/numeric tests, also [ expr ]",
  source: "source file - run shell or .paw script in this shell",
};
export function createBuiltins() {
  const builtins = new Map();
  const define = (name, fn) => builtins.set(name, fn);
  define("cd", ({ shell, args }) => {
    const target = args[0] ?? shell.env.HOME;
    let destination;
    if (target === "-") destination = shell.env.OLDPWD ?? shell.cwd;
    else destination = resolve(shell, target.replace(/^~/, shell.env.HOME));
    try {
      const stat = shell.vfs.stat(destination);
      if (stat.type !== "dir") return fail(`cd: not a directory: ${target}`);
    } catch (error) {
      return fail(`cd: ${target}: ${error.code ?? error.message}`);
    }
    shell.env.OLDPWD = shell.cwd;
    shell.cwd = destination;
    shell.env.PWD = destination;
    return target === "-" ? ok(`${destination}\n`) : ok();
  });
  define("pwd", ({ shell, args }) => {
    if (args.includes("-P")) return ok(`${shell.vfs.realpath(shell.cwd)}\n`);
    return ok(`${shell.cwd}\n`);
  });
  define("pushd", ({ shell, args }) => {
    const target = args[0] ?? shell.env.HOME;
    const destination = resolve(shell, target);
    try {
      if (!shell.vfs.isDirectory(destination)) return fail(`pushd: not a directory: ${target}`);
    } catch (error) {
      return fail(`pushd: ${target}: ${error.code ?? error.message}`);
    }
    shell.dirStack.push(shell.cwd);
    shell.env.OLDPWD = shell.cwd;
    shell.cwd = destination;
    shell.env.PWD = destination;
    return ok(`${[shell.cwd, ...[...shell.dirStack].reverse()].join(" ")}\n`);
  });
  define("popd", ({ shell }) => {
    if (shell.dirStack.length === 0) return fail("popd: directory stack empty");
    shell.env.OLDPWD = shell.cwd;
    shell.cwd = shell.dirStack.pop();
    shell.env.PWD = shell.cwd;
    return ok(`${[shell.cwd, ...[...shell.dirStack].reverse()].join(" ")}\n`);
  });
  define("dirs", ({ shell }) => ok(`${[shell.cwd, ...[...shell.dirStack].reverse()].join(" ")}\n`));
  define("ls", ({ shell, args }) => {
    const { flags, rest, error } = parseFlags(args, "laR1htSr");
    if (error) return fail(`ls: ${error}`, 2);
    const targets = rest.length ? rest : ["."];
    const out = [];
    let stderr = "";
    let exitCode = 0;
    const listDir = (path, display, depth) => {
      let names = shell.vfs.readdir(path);
      if (!flags.has("a")) names = names.filter((name) => !name.startsWith("."));
      if (flags.has("a")) names = [".", "..", ...names];
      const entries = names.map((name) => {
        const childPath = name === "." ? path : name === ".." ? dirname(path) : joinPath(path, name);
        let stat = null;
        try { stat = shell.vfs.lstat(childPath); } catch { stat = null; }
        return { name, path: childPath, stat };
      });
      if (flags.has("t")) entries.sort((a, b) => (b.stat?.modifiedAt ?? 0) - (a.stat?.modifiedAt ?? 0));
      if (flags.has("S")) entries.sort((a, b) => (b.stat?.size ?? 0) - (a.stat?.size ?? 0));
      if (flags.has("r")) entries.reverse();
      if (targets.length > 1 || flags.has("R")) out.push(`${display}:`);
      for (const entry of entries) {
        if (flags.has("l")) out.push(formatLong(shell, entry.path, entry.name, flags.has("h")));
        else {
          const suffix = entry.stat?.type === "dir" ? "/" : entry.stat?.type === "symlink" ? "@" : "";
          out.push(`${entry.name}${suffix}`);
        }
      }
      if (flags.has("R")) {
        for (const entry of entries) {
          if (entry.stat?.type === "dir" && entry.name !== "." && entry.name !== "..") {
            out.push("");
            listDir(entry.path, joinPath(display, entry.name), depth + 1);
          }
        }
      }
      void depth;
    };
    for (const target of targets) {
      const path = resolve(shell, target);
      try {
        const stat = shell.vfs.lstat(path);
        if (stat.type === "dir") listDir(path, target, 0);
        else if (flags.has("l")) out.push(formatLong(shell, path, target, flags.has("h")));
        else out.push(target);
      } catch (err) {
        stderr += `ls: ${target}: ${err.code ?? err.message}\n`;
        exitCode = 1;
      }
      if (targets.length > 1) out.push("");
    }
    while (out.length && out[out.length - 1] === "") out.pop();
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("cat", ({ shell, args, stdin }) => {
    const { flags, rest, error } = parseFlags(args, "nb");
    if (error) return fail(`cat: ${error}`, 2);
    const { chunks, stderr, exitCode } = readInput(shell, rest, stdin, "cat");
    const text = chunks.map((chunk) => chunk.text).join("");
    if (!flags.has("n") && !flags.has("b")) return { stdout: text, stderr, exitCode };
    let number = 0;
    const numbered = linesOf(text).map((line) => {
      if (flags.has("b") && line === "") return line;
      number++;
      return `${String(number).padStart(6)}\t${line}`;
    });
    return { stdout: joinLines(numbered), stderr, exitCode };
  });
  define("echo", ({ args }) => {
    let newline = true;
    let escapes = false;
    const rest = [...args];
    while (rest.length && /^-[neE]+$/.test(rest[0])) {
      if (rest[0].includes("n")) newline = false;
      if (rest[0].includes("e")) escapes = true;
      if (rest[0].includes("E")) escapes = false;
      rest.shift();
    }
    let text = rest.join(" ");
    if (escapes) {
      text = text.replace(/\\(n|t|r|\\|0)/g, (_, code) =>
        ({ n: "\n", t: "\t", r: "\r", "\\": "\\", 0: "\0" })[code]);
    }
    return ok(newline ? `${text}\n` : text);
  });
  define("printf", ({ args }) => {
    if (args.length === 0) return fail("printf: missing format", 2);
    const format = args[0]
      .replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\r/g, "\r").replace(/\\\\/g, "\\");
    const values = args.slice(1);
    let out = "";
    let index = 0;
    let rounds = 0;
    do {
      let consumed = 0;
      out += format.replace(/%([-+0 #]*)(\d+)?(?:\.(\d+))?([sdfxXoc%])/g,
        (whole, flagText, widthText, precisionText, conversion) => {
          if (conversion === "%") return "%";
          const raw = values[index] ?? "";
          index++;
          consumed++;
          let rendered;
          if (conversion === "s") {
            rendered = precisionText === undefined ? raw : raw.slice(0, Number(precisionText));
          } else if (conversion === "d" || conversion === "i") {
            rendered = String(Math.trunc(Number(raw) || 0));
          } else if (conversion === "f") {
            rendered = (Number(raw) || 0).toFixed(precisionText === undefined ? 6 : Number(precisionText));
          } else if (conversion === "x" || conversion === "X") {
            rendered = Math.trunc(Number(raw) || 0).toString(16);
            if (conversion === "X") rendered = rendered.toUpperCase();
          } else if (conversion === "o") {
            rendered = Math.trunc(Number(raw) || 0).toString(8);
          } else if (conversion === "c") {
            rendered = raw.slice(0, 1);
          } else rendered = whole;
          const width = widthText === undefined ? 0 : Number(widthText);
          if (rendered.length < width) {
            const padChar = flagText.includes("0") && !flagText.includes("-") && conversion !== "s" ? "0" : " ";
            const padding = padChar.repeat(width - rendered.length);
            rendered = flagText.includes("-") ? rendered + padding : padding + rendered;
          }
          return rendered;
        });
      rounds++;
      if (consumed === 0) break;
    } while (index < values.length && rounds < 1000);
    return ok(out);
  });
  define("mkdir", ({ shell, args }) => {
    const { flags, rest, error } = parseFlags(args, "pv");
    if (error) return fail(`mkdir: ${error}`, 2);
    if (rest.length === 0) return fail("mkdir: missing operand", 2);
    const out = [];
    let stderr = "";
    let exitCode = 0;
    for (const target of rest) {
      try {
        const path = resolve(shell, target);
        if (flags.has("p")) shell.vfs.mkdirp(path);
        else shell.vfs.mkdir(path);
        if (flags.has("v")) out.push(`mkdir: created directory '${target}'`);
      } catch (err) {
        stderr += `mkdir: ${target}: ${err.code ?? err.message}\n`;
        exitCode = 1;
      }
    }
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("rmdir", ({ shell, args }) => {
    let stderr = "";
    let exitCode = 0;
    for (const target of args) {
      try { shell.vfs.rmdir(resolve(shell, target)); }
      catch (err) { stderr += `rmdir: ${target}: ${err.code ?? err.message}\n`; exitCode = 1; }
    }
    return { stdout: "", stderr, exitCode };
  });
  define("rm", ({ shell, args }) => {
    const { flags, rest, error } = parseFlags(args, "rfv");
    if (error) return fail(`rm: ${error}`, 2);
    if (rest.length === 0) return flags.has("f") ? ok() : fail("rm: missing operand", 2);
    const out = [];
    let stderr = "";
    let exitCode = 0;
    for (const target of rest) {
      const path = resolve(shell, target);
      if (path === "/") {
        stderr += "rm: refusing to remove /\n";
        exitCode = 1;
        continue;
      }
      try {
        const stat = shell.vfs.lstat(path);
        if (stat.type === "dir" && !flags.has("r")) {
          stderr += `rm: ${target}: is a directory\n`;
          exitCode = 1;
          continue;
        }
        if (flags.has("r")) shell.vfs.rmRecursive(path);
        else shell.vfs.unlink(path);
        if (flags.has("v")) out.push(`removed '${target}'`);
      } catch (err) {
        if (flags.has("f") && err.code === "ENOENT") continue;
        stderr += `rm: ${target}: ${err.code ?? err.message}\n`;
        exitCode = 1;
      }
    }
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("cp", ({ shell, args }) => {
    const { flags, rest, error } = parseFlags(args, "rvf");
    if (error) return fail(`cp: ${error}`, 2);
    if (rest.length < 2) return fail("cp: missing destination", 2);
    const destination = resolve(shell, rest[rest.length - 1]);
    const sources = rest.slice(0, -1);
    const destIsDir = shell.vfs.exists(destination) && shell.vfs.isDirectory(destination);
    if (sources.length > 1 && !destIsDir) return fail("cp: target is not a directory");
    const out = [];
    let stderr = "";
    let exitCode = 0;
    for (const sourceName of sources) {
      try {
        const source = resolve(shell, sourceName);
        const stat = shell.vfs.lstat(source);
        if (stat.type === "dir" && !flags.has("r")) {
          stderr += `cp: ${sourceName}: is a directory (use -r)\n`;
          exitCode = 1;
          continue;
        }
        const target = destIsDir ? joinPath(destination, basename(source)) : destination;
        copyRecursive(shell, source, target);
        if (flags.has("v")) out.push(`'${sourceName}' -> '${target}'`);
      } catch (err) {
        stderr += `cp: ${sourceName}: ${err.code ?? err.message}\n`;
        exitCode = 1;
      }
    }
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("mv", ({ shell, args }) => {
    const { flags, rest, error } = parseFlags(args, "vf");
    if (error) return fail(`mv: ${error}`, 2);
    if (rest.length < 2) return fail("mv: missing destination", 2);
    const destination = resolve(shell, rest[rest.length - 1]);
    const sources = rest.slice(0, -1);
    const destIsDir = shell.vfs.exists(destination) && shell.vfs.isDirectory(destination);
    if (sources.length > 1 && !destIsDir) return fail("mv: target is not a directory");
    const out = [];
    let stderr = "";
    let exitCode = 0;
    for (const sourceName of sources) {
      try {
        const source = resolve(shell, sourceName);
        const target = destIsDir ? joinPath(destination, basename(source)) : destination;
        shell.vfs.rename(source, target);
        if (flags.has("v")) out.push(`'${sourceName}' -> '${target}'`);
      } catch (err) {
        stderr += `mv: ${sourceName}: ${err.code ?? err.message}\n`;
        exitCode = 1;
      }
    }
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("touch", ({ shell, args }) => {
    if (args.length === 0) return fail("touch: missing operand", 2);
    let stderr = "";
    let exitCode = 0;
    for (const target of args) {
      try { shell.vfs.touch(resolve(shell, target)); }
      catch (err) { stderr += `touch: ${target}: ${err.code ?? err.message}\n`; exitCode = 1; }
    }
    return { stdout: "", stderr, exitCode };
  });
  define("ln", ({ shell, args }) => {
    const { flags, rest, error } = parseFlags(args, "sfv");
    if (error) return fail(`ln: ${error}`, 2);
    if (rest.length < 2) return fail("ln: missing operand", 2);
    const [target, linkName] = rest;
    const linkPath = resolve(shell, linkName);
    try {
      if (flags.has("f") && shell.vfs.lexists(linkPath)) shell.vfs.rmRecursive(linkPath);
      if (flags.has("s")) shell.vfs.symlink(target, linkPath);
      else shell.vfs.copyFile(resolve(shell, target), linkPath);
      return ok(flags.has("v") ? `'${linkName}' -> '${target}'\n` : "");
    } catch (err) {
      return fail(`ln: ${linkName}: ${err.code ?? err.message}`);
    }
  });
  return { builtins, define, HELP };
}
export { HELP, readInput, copyRecursive, formatLong, resolve };
export function addTextBuiltins(builtins) {
  const define = (name, fn) => builtins.set(name, fn);
  define("grep", ({ shell, args, stdin }) => {
    const { flags, rest, error } = parseFlags(args, "ivncrFlE");
    if (error) return fail(`grep: ${error}`, 2);
    if (rest.length === 0) return fail("grep: missing pattern", 2);
    const pattern = rest[0];
    let regex;
    try {
      const source = flags.has("F") ? pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : pattern;
      regex = new RegExp(source, flags.has("i") ? "i" : "");
    } catch (err) {
      return fail(`grep: bad pattern: ${err.message}`, 2);
    }
    let files = rest.slice(1);
    let stderr = "";
    if (flags.has("r")) {
      const roots = files.length ? files : ["."];
      files = [];
      for (const root of roots) {
        try {
          for (const entry of shell.vfs.walk(resolve(shell, root))) {
            if (entry.type === "file") files.push(entry.path);
          }
        } catch (err) {
          stderr += `grep: ${root}: ${err.code ?? err.message}\n`;
        }
      }
    }
    const { chunks, stderr: readErrors } = readInput(shell, files, stdin, "grep");
    stderr += readErrors;
    const showName = files.length > 1 || flags.has("r");
    const out = [];
    let anyMatch = false;
    for (const chunk of chunks) {
      const lines = linesOf(chunk.text);
      let count = 0;
      lines.forEach((line, index) => {
        const matched = regex.test(line) !== flags.has("v");
        if (!matched) return;
        anyMatch = true;
        count++;
        if (flags.has("c") || flags.has("l")) return;
        let prefix = "";
        if (showName && chunk.name) prefix += `${chunk.name}:`;
        if (flags.has("n")) prefix += `${index + 1}:`;
        out.push(`${prefix}${line}`);
      });
      if (flags.has("l") && count > 0) out.push(chunk.name ?? "(stdin)");
      if (flags.has("c")) out.push(showName && chunk.name ? `${chunk.name}:${count}` : String(count));
    }
    return { stdout: joinLines(out), stderr, exitCode: anyMatch ? 0 : 1 };
  });
  define("find", ({ shell, args }) => {
    let root = ".";
    let index = 0;
    if (args.length && !args[0].startsWith("-")) {
      root = args[0];
      index = 1;
    }
    let namePattern = null;
    let pathPattern = null;
    let typeFilter = null;
    let maxDepth = Infinity;
    let minDepth = 0;
    let sizeFilter = null;
    let emptyOnly = false;
    for (; index < args.length; index++) {
      const arg = args[index];
      if (arg === "-name") namePattern = args[++index];
      else if (arg === "-path") pathPattern = args[++index];
      else if (arg === "-type") typeFilter = args[++index];
      else if (arg === "-maxdepth") maxDepth = Number(args[++index]);
      else if (arg === "-mindepth") minDepth = Number(args[++index]);
      else if (arg === "-size") sizeFilter = args[++index];
      else if (arg === "-empty") emptyOnly = true;
      else if (arg === "-print") void 0;
      else return fail(`find: unknown predicate ${arg}`, 2);
    }
    const rootPath = resolve(shell, root);
    const out = [];
    try {
      for (const entry of shell.vfs.walk(rootPath)) {
        const relative = entry.path === rootPath ? "."
          : entry.path.slice(rootPath === "/" ? 1 : rootPath.length + 1);
        const depth = relative === "." ? 0 : relative.split("/").length;
        if (depth > maxDepth || depth < minDepth) continue;
        if (namePattern !== null && !matchGlob(namePattern, basename(entry.path))) continue;
        if (pathPattern !== null && !matchGlob(pathPattern, entry.path)) continue;
        if (typeFilter !== null) {
          const wanted = { f: "file", d: "dir", l: "symlink" }[typeFilter];
          if (!wanted) return fail(`find: bad -type ${typeFilter}`, 2);
          if (entry.type !== wanted) continue;
        }
        if (sizeFilter !== null) {
          const match = String(sizeFilter).match(/^([+-]?)(\d+)([cKM]?)$/);
          if (!match) return fail(`find: bad -size ${sizeFilter}`, 2);
          const multiplier = match[3] === "K" ? 1024 : match[3] === "M" ? 1024 * 1024 : 1;
          const limit = Number(match[2]) * multiplier;
          if (match[1] === "+" && !(entry.size > limit)) continue;
          if (match[1] === "-" && !(entry.size < limit)) continue;
          if (match[1] === "" && entry.size !== limit) continue;
        }
        if (emptyOnly) {
          if (entry.type === "file" && entry.size !== 0) continue;
          if (entry.type === "dir" && shell.vfs.readdir(entry.path).length !== 0) continue;
          if (entry.type === "symlink") continue;
        }
        out.push(root === "." ? (relative === "." ? "." : `./${relative}`)
          : relative === "." ? root : joinPath(root, relative));
      }
    } catch (err) {
      return fail(`find: ${root}: ${err.code ?? err.message}`);
    }
    return ok(joinLines(out));
  });
  define("wc", ({ shell, args, stdin }) => {
    const { flags, rest, error } = parseFlags(args, "lwcmL");
    if (error) return fail(`wc: ${error}`, 2);
    const showAll = flags.size === 0;
    const { chunks, stderr, exitCode } = readInput(shell, rest, stdin, "wc");
    const totals = { lines: 0, words: 0, bytes: 0, chars: 0, longest: 0 };
    const out = [];
    for (const chunk of chunks) {
      const lines = chunk.text === "" ? 0 : linesOf(chunk.text).length;
      const words = chunk.text.split(/\s+/).filter(Boolean).length;
      const bytes = new TextEncoder().encode(chunk.text).length;
      const longest = linesOf(chunk.text).reduce((max, line) => Math.max(max, line.length), 0);
      totals.lines += lines;
      totals.words += words;
      totals.bytes += bytes;
      totals.chars += chunk.text.length;
      totals.longest = Math.max(totals.longest, longest);
      const columns = [];
      if (showAll || flags.has("l")) columns.push(lines);
      if (showAll || flags.has("w")) columns.push(words);
      if (flags.has("m")) columns.push(chunk.text.length);
      if (showAll || flags.has("c")) columns.push(bytes);
      if (flags.has("L")) columns.push(longest);
      out.push(columns.join(" ") + (chunk.name ? ` ${chunk.name}` : ""));
    }
    if (chunks.length > 1) {
      const columns = [];
      if (showAll || flags.has("l")) columns.push(totals.lines);
      if (showAll || flags.has("w")) columns.push(totals.words);
      if (flags.has("m")) columns.push(totals.chars);
      if (showAll || flags.has("c")) columns.push(totals.bytes);
      if (flags.has("L")) columns.push(totals.longest);
      out.push(`${columns.join(" ")} total`);
    }
    return { stdout: joinLines(out), stderr, exitCode };
  });
  const headTail = (isHead) => ({ shell, args, stdin }) => {
    const name = isHead ? "head" : "tail";
    let count = 10;
    let bytes = null;
    let fromLine = null;
    const files = [];
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "-n") {
        const value = args[++i] ?? "";
        if (value.startsWith("+")) fromLine = Number(value.slice(1));
        else count = Number(value);
      } else if (/^-n\d+$/.test(arg)) count = Number(arg.slice(2));
      else if (/^-\d+$/.test(arg)) count = Number(arg.slice(1));
      else if (arg === "-c") bytes = Number(args[++i]);
      else if (/^-c\d+$/.test(arg)) bytes = Number(arg.slice(2));
      else files.push(arg);
    }
    if (Number.isNaN(count) || count < 0) return fail(`${name}: bad count`, 2);
    const { chunks, stderr, exitCode } = readInput(shell, files, stdin, name);
    const out = [];
    for (const chunk of chunks) {
      if (chunks.length > 1) out.push(`==> ${chunk.name} <==`);
      if (bytes !== null) {
        out.push(isHead ? chunk.text.slice(0, bytes) : chunk.text.slice(-bytes));
        continue;
      }
      const lines = linesOf(chunk.text);
      const selected = isHead ? lines.slice(0, count)
        : fromLine !== null ? lines.slice(Math.max(0, fromLine - 1))
        : count === 0 ? [] : lines.slice(-count);
      out.push(joinLines(selected));
    }
    return { stdout: out.join(chunks.length > 1 ? "\n" : ""), stderr, exitCode };
  };
  define("head", headTail(true));
  define("tail", headTail(false));
  define("sort", ({ shell, args, stdin }) => {
    const { flags, rest, error } = parseFlags(args, "rnufk:t:");
    if (error) return fail(`sort: ${error}`, 2);
    const { chunks, stderr, exitCode } = readInput(shell, rest, stdin, "sort");
    let lines = chunks.flatMap((chunk) => linesOf(chunk.text));
    const keyIndex = flags.has("k") ? Number(String(flags.get("k")).split(",")[0]) - 1 : null;
    const separator = flags.get("t") ?? null;
    const keyOf = (line) => {
      if (keyIndex === null || Number.isNaN(keyIndex)) return line;
      const fields = separator ? line.split(separator) : line.trim().split(/\s+/);
      return fields[keyIndex] ?? "";
    };
    lines.sort((a, b) => {
      const ka = keyOf(a);
      const kb = keyOf(b);
      let cmp;
      if (flags.has("n")) cmp = (parseFloat(ka) || 0) - (parseFloat(kb) || 0);
      else if (flags.has("f")) cmp = ka.toLowerCase().localeCompare(kb.toLowerCase());
      else cmp = ka < kb ? -1 : ka > kb ? 1 : 0;
      if (cmp === 0) cmp = a < b ? -1 : a > b ? 1 : 0;
      return flags.has("r") ? -cmp : cmp;
    });
    if (flags.has("u")) lines = [...new Set(lines)];
    return { stdout: joinLines(lines), stderr, exitCode };
  });
  define("uniq", ({ shell, args, stdin }) => {
    const { flags, rest, error } = parseFlags(args, "cdui");
    if (error) return fail(`uniq: ${error}`, 2);
    const { chunks, stderr, exitCode } = readInput(shell, rest, stdin, "uniq");
    const lines = chunks.flatMap((chunk) => linesOf(chunk.text));
    const groups = [];
    for (const line of lines) {
      const key = flags.has("i") ? line.toLowerCase() : line;
      const last = groups[groups.length - 1];
      if (last && last.key === key) last.count++;
      else groups.push({ key, line, count: 1 });
    }
    const out = [];
    for (const group of groups) {
      if (flags.has("d") && group.count < 2) continue;
      if (flags.has("u") && group.count !== 1) continue;
      out.push(flags.has("c") ? `${String(group.count).padStart(7)} ${group.line}` : group.line);
    }
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("cut", ({ shell, args, stdin }) => {
    const { flags, rest, error } = parseFlags(args, "d:f:c:");
    if (error) return fail(`cut: ${error}`, 2);
    const delimiter = flags.get("d") ?? "\t";
    const fieldSpec = flags.get("f");
    const charSpec = flags.get("c");
    if (!fieldSpec && !charSpec) return fail("cut: specify -f or -c", 2);
    const parseSpec = (spec) => {
      const indexes = new Set();
      for (const part of String(spec).split(",")) {
        const range = part.match(/^(\d+)-(\d*)$/);
        if (range) {
          const hi = range[2] === "" ? 10000 : Number(range[2]);
          for (let i = Number(range[1]); i <= hi; i++) indexes.add(i - 1);
        } else if (/^\d+$/.test(part)) indexes.add(Number(part) - 1);
        else return null;
      }
      return [...indexes].sort((a, b) => a - b);
    };
    const indexes = parseSpec(fieldSpec ?? charSpec);
    if (!indexes) return fail("cut: bad list", 2);
    const { chunks, stderr, exitCode } = readInput(shell, rest, stdin, "cut");
    const out = [];
    for (const chunk of chunks) {
      for (const line of linesOf(chunk.text)) {
        if (charSpec) out.push(indexes.map((i) => line[i] ?? "").join(""));
        else if (!line.includes(delimiter)) out.push(line);
        else {
          const fields = line.split(delimiter);
          out.push(indexes.filter((i) => i < fields.length).map((i) => fields[i]).join(delimiter));
        }
      }
    }
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("tr", ({ args, stdin }) => {
    const { flags, rest, error } = parseFlags(args, "ds");
    if (error) return fail(`tr: ${error}`, 2);
    const expandSet = (spec) => {
      const chars = [];
      const text = String(spec).replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\\\/g, "\\");
      for (let i = 0; i < text.length; i++) {
        if (text[i + 1] === "-" && i + 2 < text.length) {
          const lo = text.codePointAt(i);
          const hi = text.codePointAt(i + 2);
          for (let code = Math.min(lo, hi); code <= Math.max(lo, hi); code++) {
            chars.push(String.fromCodePoint(code));
          }
          i += 2;
        } else chars.push(text[i]);
      }
      return chars;
    };
    if (rest.length === 0) return fail("tr: missing operand", 2);
    const from = expandSet(rest[0]);
    let out = "";
    if (flags.has("d")) {
      const drop = new Set(from);
      out = [...stdin].filter((ch) => !drop.has(ch)).join("");
    } else {
      if (rest.length < 2) return fail("tr: missing replacement set", 2);
      const to = expandSet(rest[1]);
      const map = new Map(from.map((ch, i) => [ch, to[Math.min(i, to.length - 1)] ?? ""]));
      out = [...stdin].map((ch) => map.get(ch) ?? ch).join("");
    }
    if (flags.has("s")) {
      const squeeze = new Set(expandSet(rest[rest.length - 1]));
      let squeezed = "";
      for (const ch of out) {
        if (squeeze.has(ch) && squeezed.endsWith(ch)) continue;
        squeezed += ch;
      }
      out = squeezed;
    }
    return ok(out);
  });
  define("rev", ({ shell, args, stdin }) => {
    const { chunks, stderr, exitCode } = readInput(shell, args, stdin, "rev");
    const out = chunks.flatMap((chunk) => linesOf(chunk.text))
      .map((line) => [...line].reverse().join(""));
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("tac", ({ shell, args, stdin }) => {
    const { chunks, stderr, exitCode } = readInput(shell, args, stdin, "tac");
    const out = chunks.flatMap((chunk) => linesOf(chunk.text)).reverse();
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("nl", ({ shell, args, stdin }) => {
    const { chunks, stderr, exitCode } = readInput(shell, args, stdin, "nl");
    const out = chunks.flatMap((chunk) => linesOf(chunk.text))
      .map((line, i) => `${String(i + 1).padStart(6)}\t${line}`);
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("tee", ({ shell, args, stdin }) => {
    const { flags, rest, error } = parseFlags(args, "a");
    if (error) return fail(`tee: ${error}`, 2);
    let stderr = "";
    let exitCode = 0;
    for (const target of rest) {
      try {
        const path = resolve(shell, target);
        if (flags.has("a")) shell.vfs.appendFile(path, stdin);
        else shell.vfs.writeFile(path, stdin);
      } catch (err) {
        stderr += `tee: ${target}: ${err.code ?? err.message}\n`;
        exitCode = 1;
      }
    }
    return { stdout: stdin, stderr, exitCode };
  });
  define("seq", ({ args }) => {
    const numbers = args.map(Number);
    if (numbers.length === 0 || numbers.some(Number.isNaN)) return fail("seq: bad numbers", 2);
    const [first, step, last] = numbers.length === 1 ? [1, 1, numbers[0]]
      : numbers.length === 2 ? [numbers[0], numbers[0] <= numbers[1] ? 1 : -1, numbers[1]]
      : numbers;
    if (step === 0) return fail("seq: step cannot be zero", 2);
    const out = [];
    if (step > 0) for (let n = first; n <= last && out.length < 100000; n += step) out.push(formatSeq(n));
    else for (let n = first; n >= last && out.length < 100000; n += step) out.push(formatSeq(n));
    return ok(joinLines(out));
  });
  define("yes", ({ args }) => ok(joinLines(Array.from({ length: 10 }, () => args.join(" ") || "y"))));
  define("basename", ({ args }) => {
    if (args.length === 0) return fail("basename: missing operand", 2);
    let name = basename(normalizePath(args[0].startsWith("/") ? args[0] : `/${args[0]}`));
    if (args[1] && name.endsWith(args[1]) && name !== args[1]) name = name.slice(0, -args[1].length);
    return ok(`${name}\n`);
  });
  define("dirname", ({ args }) => {
    if (args.length === 0) return fail("dirname: missing operand", 2);
    const path = args[0].replace(/\/+$/, "");
    const slash = path.lastIndexOf("/");
    return ok(`${slash < 0 ? "." : slash === 0 ? "/" : path.slice(0, slash)}\n`);
  });
  define("realpath", ({ shell, args }) => {
    const out = [];
    let stderr = "";
    let exitCode = 0;
    for (const target of args) {
      try { out.push(shell.vfs.realpath(resolve(shell, target))); }
      catch (err) { stderr += `realpath: ${target}: ${err.code ?? err.message}\n`; exitCode = 1; }
    }
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("stat", ({ shell, args }) => {
    const out = [];
    let stderr = "";
    let exitCode = 0;
    for (const target of args) {
      try {
        const path = resolve(shell, target);
        const stat = shell.vfs.lstat(path);
        out.push(`  File: ${path}`);
        out.push(`  Size: ${stat.size}\tType: ${stat.type}\tInode: ${stat.inode}`);
        out.push(`Access: (${(stat.mode & 0o7777).toString(8).padStart(4, "0")}/${formatMode(stat.mode)}) Uid: ${stat.ownerUid} Gid: ${stat.groupGid}`);
        out.push(`Modify: tick ${stat.modifiedAt}`);
        if (stat.type === "symlink") out.push(`  Link: ${shell.vfs.readlink(path)}`);
      } catch (err) {
        stderr += `stat: ${target}: ${err.code ?? err.message}\n`;
        exitCode = 1;
      }
    }
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("file", ({ shell, args }) => {
    const out = [];
    let stderr = "";
    let exitCode = 0;
    for (const target of args) {
      try {
        const path = resolve(shell, target);
        const stat = shell.vfs.lstat(path);
        if (stat.type === "dir") out.push(`${target}: directory`);
        else if (stat.type === "symlink") out.push(`${target}: symbolic link to ${shell.vfs.readlink(path)}`);
        else {
          const content = shell.vfs.readText(path);
          if (content === "") out.push(`${target}: empty`);
          else if (content.startsWith("#!")) out.push(`${target}: script, ${content.split("\n")[0].slice(2)}`);
          else if (target.endsWith(".paw")) out.push(`${target}: PawLang source`);
          else if (target.endsWith(".json")) out.push(`${target}: JSON data`);
          else if (/[\0-\x08\x0e-\x1f]/.test(content)) out.push(`${target}: data`);
          else out.push(`${target}: ASCII text`);
        }
      } catch (err) {
        stderr += `file: ${target}: ${err.code ?? err.message}\n`;
        exitCode = 1;
      }
    }
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("diff", ({ shell, args }) => {
    if (args.length < 2) return fail("diff: need two files", 2);
    try {
      const left = linesOf(shell.vfs.readText(resolve(shell, args[0])));
      const right = linesOf(shell.vfs.readText(resolve(shell, args[1])));
      const out = [];
      const max = Math.max(left.length, right.length);
      let different = false;
      for (let i = 0; i < max; i++) {
        if (left[i] === right[i]) continue;
        different = true;
        if (left[i] !== undefined) out.push(`< ${left[i]}`);
        if (right[i] !== undefined) out.push(`> ${right[i]}`);
      }
      return { stdout: joinLines(out), stderr: "", exitCode: different ? 1 : 0 };
    } catch (err) {
      return fail(`diff: ${err.code ?? err.message}`, 2);
    }
  });
  define("sha256sum", ({ shell, args, stdin }) => {
    const { chunks, stderr, exitCode } = readInput(shell, args, stdin, "sha256sum");
    const out = chunks.map((chunk) => `${sha256Hex(chunk.text)}  ${chunk.name ?? "-"}`);
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("cksum", ({ shell, args, stdin }) => {
    const { chunks, stderr, exitCode } = readInput(shell, args, stdin, "cksum");
    const out = chunks.map((chunk) => `${checksumHex(chunk.text)} ${chunk.text.length} ${chunk.name ?? "-"}`);
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("xargs", ({ shell, args, stdin }) => {
    const command = args.length ? args : ["echo"];
    const items = stdin.split(/\s+/).filter(Boolean);
    if (items.length === 0) return ok();
    const line = [...command, ...items].map((part) => shell.quote(part)).join(" ");
    return shell.exec(line, { recordHistory: false, nested: true });
  });
  return builtins;
}
function formatSeq(n) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1e10) / 1e10);
}
export function addSystemBuiltins(builtins) {
  const define = (name, fn) => builtins.set(name, fn);
  define("env", ({ shell, args }) => {
    if (args.length === 0) {
      return ok(joinLines(Object.keys(shell.env).sort().map((key) => `${key}=${shell.env[key]}`)));
    }
    const overrides = {};
    let index = 0;
    while (index < args.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(args[index])) {
      const eq = args[index].indexOf("=");
      overrides[args[index].slice(0, eq)] = args[index].slice(eq + 1);
      index++;
    }
    if (index >= args.length) {
      const merged = { ...shell.env, ...overrides };
      return ok(joinLines(Object.keys(merged).sort().map((key) => `${key}=${merged[key]}`)));
    }
    const line = args.slice(index).map((part) => shell.quote(part)).join(" ");
    return shell.withEnv(overrides, () => shell.exec(line, { recordHistory: false, nested: true }));
  });
  define("printenv", ({ shell, args }) => {
    if (args.length === 0) {
      return ok(joinLines(Object.keys(shell.env).sort().map((key) => `${key}=${shell.env[key]}`)));
    }
    const out = [];
    let exitCode = 0;
    for (const name of args) {
      if (shell.env[name] === undefined) exitCode = 1;
      else out.push(shell.env[name]);
    }
    return { stdout: joinLines(out), stderr: "", exitCode };
  });
  define("export", ({ shell, args }) => {
    if (args.length === 0 || args.includes("-p")) {
      return ok(joinLines(Object.keys(shell.env).sort()
        .map((key) => `export ${key}=${shell.quote(shell.env[key])}`)));
    }
    let stderr = "";
    let exitCode = 0;
    for (const arg of args) {
      const match = arg.match(/^([A-Za-z_][A-Za-z0-9_]*)(?:=(.*))?$/s);
      if (!match) {
        stderr += `export: ${arg}: not a valid identifier\n`;
        exitCode = 1;
        continue;
      }
      if (match[2] !== undefined) shell.env[match[1]] = match[2];
      else if (shell.env[match[1]] === undefined) shell.env[match[1]] = "";
      shell.exported.add(match[1]);
    }
    return { stdout: "", stderr, exitCode };
  });
  define("unset", ({ shell, args }) => {
    for (const name of args) {
      delete shell.env[name];
      shell.exported.delete(name);
      shell.aliases.delete(name);
    }
    return ok();
  });
  define("set", ({ shell, args }) => {
    if (args.length === 0) {
      return ok(joinLines(Object.keys(shell.env).sort().map((key) => `${key}=${shell.quote(shell.env[key])}`)));
    }
    let stderr = "";
    let exitCode = 0;
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "-o" || arg === "+o") {
        const option = args[++i];
        if (!option) {
          const lines = Object.entries(shell.options)
            .map(([name, value]) => `${name}\t${value ? "on" : "off"}`);
          return ok(joinLines(lines));
        }
        if (!(option in shell.options)) {
          stderr += `set: unknown option ${option}\n`;
          exitCode = 2;
        } else shell.options[option] = arg === "-o";
      } else if (arg === "-e") shell.options.errexit = true;
      else if (arg === "+e") shell.options.errexit = false;
      else if (arg === "-x") shell.options.xtrace = true;
      else if (arg === "+x") shell.options.xtrace = false;
      else if (arg === "-u") shell.options.nounset = true;
      else if (arg === "+u") shell.options.nounset = false;
      else if (arg === "--") shell.positional = args.slice(i + 1);
      else {
        shell.positional = args.slice(i);
        break;
      }
      if (arg === "--") break;
    }
    return { stdout: "", stderr, exitCode };
  });
  define("shift", ({ shell, args }) => {
    const count = args.length ? Number(args[0]) : 1;
    if (Number.isNaN(count) || count < 0 || count > shell.positional.length) {
      return fail("shift: bad count");
    }
    shell.positional.splice(0, count);
    return ok();
  });
  define("alias", ({ shell, args }) => {
    if (args.length === 0) {
      return ok(joinLines([...shell.aliases.entries()].sort()
        .map(([name, value]) => `alias ${name}=${shell.quote(value)}`)));
    }
    const out = [];
    let stderr = "";
    let exitCode = 0;
    for (const arg of args) {
      const eq = arg.indexOf("=");
      if (eq > 0) shell.aliases.set(arg.slice(0, eq), arg.slice(eq + 1));
      else if (shell.aliases.has(arg)) out.push(`alias ${arg}=${shell.quote(shell.aliases.get(arg))}`);
      else {
        stderr += `alias: ${arg}: not found\n`;
        exitCode = 1;
      }
    }
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("unalias", ({ shell, args }) => {
    if (args.includes("-a")) {
      shell.aliases.clear();
      return ok();
    }
    let exitCode = 0;
    let stderr = "";
    for (const name of args) {
      if (!shell.aliases.delete(name)) {
        stderr += `unalias: ${name}: not found\n`;
        exitCode = 1;
      }
    }
    return { stdout: "", stderr, exitCode };
  });
  define("history", ({ shell, args }) => {
    if (args.includes("-c")) {
      shell.history.clear();
      return ok();
    }
    if (args[0] === "-d") {
      const removed = shell.history.delete(Number(args[1]));
      return removed === null ? fail("history: no such entry") : ok();
    }
    if (args[0] === "-w") {
      shell.history.save();
      return ok();
    }
    if (args[0] === "-r") {
      shell.history.load();
      return ok();
    }
    if (args[0] === "search") {
      const matches = shell.history.search(args.slice(1).join(" "));
      return ok(joinLines(matches.map((m) => `${String(m.index).padStart(5)}  ${m.command}`)));
    }
    if (args[0] === "--stats") {
      const stats = shell.history.stats();
      const lines = [`total ${stats.total}`, `unique ${stats.unique}`];
      for (const item of stats.top) lines.push(`${item.count} ${item.command}`);
      return ok(joinLines(lines));
    }
    const limit = args.length && /^\d+$/.test(args[0]) ? Number(args[0]) : null;
    const entries = shell.history.list(limit);
    return ok(joinLines(entries.map((e) => `${String(e.index).padStart(5)}  ${e.command}`)));
  });
  define("jobs", ({ shell, args }) => {
    if (args.includes("-p")) {
      return ok(joinLines(shell.jobs.list().map((job) => String(job.pid))));
    }
    if (args.includes("-l")) return ok(joinLines(shell.jobs.formatAll()));
    return ok(joinLines(shell.jobs.formatAll()));
  });
  define("fg", ({ shell, args }) => {
    const job = shell.jobs.foreground(args[0]);
    if (!job) return fail(`fg: ${args[0] ?? "no current job"}: no such job`);
    return { stdout: job.stdout, stderr: job.stderr, exitCode: job.exitCode ?? 0 };
  });
  define("bg", ({ shell, args }) => {
    const job = shell.jobs.background(args[0]);
    if (!job) return fail(`bg: ${args[0] ?? "no current job"}: no such job`);
    return ok(`[${job.id}] ${job.command} &\n`);
  });
  define("wait", ({ shell, args }) => {
    const jobs = shell.jobs.wait(args[0]);
    if (jobs === null) return fail(`wait: ${args[0]}: no such job`, 127);
    const stdout = jobs.map((job) => job.stdout).join("");
    const stderr = jobs.map((job) => job.stderr).join("");
    const exitCode = jobs.length ? (jobs[jobs.length - 1].exitCode ?? 0) : 0;
    return { stdout, stderr, exitCode };
  });
  define("kill", ({ shell, args }) => {
    let signal = "SIGTERM";
    const targets = [];
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "-l") {
        return ok("HUP INT QUIT KILL TERM CONT STOP TSTP\n");
      }
      if (arg === "-s") signal = normalizeSignal(args[++i] ?? "");
      else if (/^-[A-Za-z]+$/.test(arg) || /^-\d+$/.test(arg)) signal = normalizeSignal(arg.slice(1));
      else targets.push(arg);
    }
    if (!signal) return fail("kill: bad signal", 2);
    if (targets.length === 0) return fail("kill: missing pid or job", 2);
    let stderr = "";
    let exitCode = 0;
    for (const target of targets) {
      if (target.startsWith("%")) {
        const job = shell.jobs.kill(target, signal);
        if (!job) { stderr += `kill: ${target}: no such job\n`; exitCode = 1; }
      } else if (/^\d+$/.test(target)) {
        const pid = Number(target);
        const job = [...shell.jobs.jobs.values()].find((candidate) => candidate.pid === pid);
        if (job) shell.jobs.kill(`%${job.id}`, signal);
        else {
          try { shell.scheduler.kill(pid, signal); }
          catch (err) { stderr += `kill: ${pid}: ${err.code ?? err.message}\n`; exitCode = 1; }
        }
      } else {
        stderr += `kill: ${target}: bad pid\n`;
        exitCode = 1;
      }
    }
    return { stdout: "", stderr, exitCode };
  });
  define("ps", ({ shell, args }) => {
    const rows = shell.scheduler.ps();
    const showAll = args.some((arg) => arg.includes("a") || arg.includes("e"));
    const visible = showAll ? rows : rows.filter((row) => row.ownerUid === shell.uid || row.pid === shell.pid);
    const lines = ["  PID  PPID STATE PRI  CPU WAIT COMMAND"];
    for (const row of visible) {
      lines.push(
        `${String(row.pid).padStart(5)} ${String(row.ppid ?? 0).padStart(5)} ${row.state.padEnd(8)}`
        + `${String(row.pri).padStart(3)} ${String(row.cpu).padStart(4)} ${String(row.wait).padStart(4)} ${row.name}`,
      );
    }
    return ok(joinLines(lines));
  });
  define("sleep", ({ shell, args }) => {
    const seconds = Number(args[0] ?? 0);
    if (Number.isNaN(seconds) || seconds < 0) return fail("sleep: bad interval", 2);
    const ticks = Math.max(0, Math.round(seconds));
    if (ticks > 0) shell.tick(ticks);
    return ok();
  });
  define("df", ({ shell, args }) => {
    const human = args.includes("-h");
    const info = shell.vfs.df();
    const format = (value) => human ? humanSize(value) : String(Math.ceil(value / 1024));
    const lines = [
      "Filesystem     1K-blocks    Used Available Use% Mounted on",
      `pawfs ${format(info.totalBytes).padStart(12)} ${format(info.usedBytes).padStart(8)} `
        + `${format(info.freeBytes).padStart(9)} ${String(Math.round(info.usePercent)).padStart(3)}% /`,
      `inodes total=${info.totalInodes} used=${info.usedInodes} free=${info.freeInodes}`,
    ];
    return ok(joinLines(lines));
  });
  define("du", ({ shell, args }) => {
    const { flags, rest, error } = parseFlags(args, "hsac");
    if (error) return fail(`du: ${error}`, 2);
    const targets = rest.length ? rest : ["."];
    const out = [];
    let stderr = "";
    let exitCode = 0;
    let grandTotal = 0;
    for (const target of targets) {
      try {
        const path = resolve(shell, target);
        if (flags.has("a")) {
          for (const entry of shell.vfs.walk(path)) {
            if (entry.type === "file") {
              out.push(`${flags.has("h") ? humanSize(entry.size) : Math.ceil(entry.size / 1024)}\t${entry.path}`);
            }
          }
        }
        const usage = shell.vfs.du(path);
        grandTotal += usage.bytes;
        out.push(`${flags.has("h") ? humanSize(usage.bytes) : Math.ceil(usage.bytes / 1024)}\t${target}`);
      } catch (err) {
        stderr += `du: ${target}: ${err.code ?? err.message}\n`;
        exitCode = 1;
      }
    }
    if (flags.has("c")) out.push(`${flags.has("h") ? humanSize(grandTotal) : Math.ceil(grandTotal / 1024)}\ttotal`);
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("tree", ({ shell, args }) => {
    let maxDepth = Infinity;
    const targets = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === "-L") maxDepth = Number(args[++i]);
      else if (/^-L\d+$/.test(args[i])) maxDepth = Number(args[i].slice(2));
      else targets.push(args[i]);
    }
    const rootName = targets[0] ?? ".";
    const rootPath = resolve(shell, rootName);
    const lines = [rootName];
    let dirs = 0;
    let files = 0;
    const walk = (path, prefix, depth) => {
      if (depth > maxDepth) return;
      const names = shell.vfs.readdir(path).filter((name) => !name.startsWith("."));
      names.forEach((name, index) => {
        const child = joinPath(path, name);
        const stat = shell.vfs.lstat(child);
        const last = index === names.length - 1;
        const branch = last ? "└── " : "├── ";
        const suffix = stat.type === "dir" ? "/" : stat.type === "symlink" ? ` -> ${shell.vfs.readlink(child)}` : "";
        lines.push(`${prefix}${branch}${name}${suffix}`);
        if (stat.type === "dir") {
          dirs++;
          walk(child, `${prefix}${last ? "    " : "│   "}`, depth + 1);
        } else files++;
      });
    };
    try {
      if (!shell.vfs.isDirectory(rootPath)) return ok(`${rootName}\n\n0 directories, 1 file\n`);
      walk(rootPath, "", 1);
    } catch (err) {
      return fail(`tree: ${rootName}: ${err.code ?? err.message}`);
    }
    lines.push("");
    lines.push(`${dirs} directories, ${files} files`);
    return ok(joinLines(lines));
  });
  define("chmod", ({ shell, args }) => {
    const { flags, rest, error } = parseFlags(args, "Rv");
    if (error) return fail(`chmod: ${error}`, 2);
    if (rest.length < 2) return fail("chmod: missing operand", 2);
    const [modeSpec, ...targets] = rest;
    const out = [];
    let stderr = "";
    let exitCode = 0;
    const applyTo = (path) => {
      const current = shell.vfs.stat(path).mode;
      const next = /^[0-7]{3,4}$/.test(modeSpec)
        ? parseMode(modeSpec) : applySymbolicMode(current, modeSpec);
      shell.vfs.chmod(path, next);
      if (flags.has("v")) out.push(`mode of '${path}' changed to ${(next & 0o777).toString(8)}`);
    };
    for (const target of targets) {
      try {
        const path = resolve(shell, target);
        if (flags.has("R")) {
          for (const entry of shell.vfs.walk(path)) applyTo(entry.path);
        } else applyTo(path);
      } catch (err) {
        stderr += `chmod: ${target}: ${err.code ?? err.message}\n`;
        exitCode = 1;
      }
    }
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("chown", ({ shell, args }) => {
    if (args.length < 2) return fail("chown: missing operand", 2);
    const [owner, ...targets] = args;
    const [uidText, gidText] = owner.split(":");
    const uid = uidText === "" ? undefined : Number(uidText);
    const gid = gidText === undefined || gidText === "" ? undefined : Number(gidText);
    if ((uid !== undefined && Number.isNaN(uid)) || (gid !== undefined && Number.isNaN(gid))) {
      return fail("chown: numeric uid:gid expected in pawsh", 2);
    }
    let stderr = "";
    let exitCode = 0;
    for (const target of targets) {
      try { shell.vfs.chown(resolve(shell, target), uid, gid); }
      catch (err) { stderr += `chown: ${target}: ${err.code ?? err.message}\n`; exitCode = 1; }
    }
    return { stdout: "", stderr, exitCode };
  });
  define("whoami", ({ shell }) => ok(`${shell.env.USER}\n`));
  define("hostname", ({ shell }) => ok(`${shell.hostname}\n`));
  define("id", ({ shell }) => ok(
    `uid=${shell.uid}(${shell.env.USER}) gid=${shell.gid}(${shell.env.USER}) groups=${shell.gid}(${shell.env.USER})\n`,
  ));
  define("date", ({ shell }) => ok(`tick ${shell.scheduler.tickCount} templeos-paw\n`));
  define("clear", () => ok("\x1b[2J\x1b[H"));
  define("true", () => ok());
  define("false", () => ({ stdout: "", stderr: "", exitCode: 1 }));
  define(":", () => ok());
  define("test", ({ shell, args }) => evaluateTest(shell, args));
  define("[", ({ shell, args }) => {
    if (args[args.length - 1] !== "]") return fail("[: missing ]", 2);
    return evaluateTest(shell, args.slice(0, -1));
  });
  define("which", ({ shell, args }) => {
    const out = [];
    let exitCode = 0;
    for (const name of args) {
      const found = shell.lookupCommand(name);
      if (found) out.push(found);
      else exitCode = 1;
    }
    return { stdout: joinLines(out), stderr: "", exitCode };
  });
  define("type", ({ shell, args }) => {
    const out = [];
    let stderr = "";
    let exitCode = 0;
    for (const name of args) {
      if (shell.aliases.has(name)) out.push(`${name} is aliased to \`${shell.aliases.get(name)}'`);
      else if (builtins.has(name)) out.push(`${name} is a shell builtin`);
      else {
        const found = shell.lookupCommand(name);
        if (found) out.push(`${name} is ${found}`);
        else { stderr += `type: ${name}: not found\n`; exitCode = 1; }
      }
    }
    return { stdout: joinLines(out), stderr, exitCode };
  });
  define("command", ({ shell, args }) => {
    if (args[0] === "-v") {
      const found = shell.lookupCommand(args[1] ?? "")
        ?? (builtins.has(args[1]) ? args[1] : null);
      return found ? ok(`${found}\n`) : { stdout: "", stderr: "", exitCode: 1 };
    }
    if (args.length === 0) return ok();
    const line = args.map((part) => shell.quote(part)).join(" ");
    return shell.exec(line, { recordHistory: false, nested: true, skipAlias: true });
  });
  define("help", ({ args }) => {
    if (args.length === 0) {
      const names = [...builtins.keys()].sort();
      const lines = ["pawsh builtins:", ...names.map((name) => `  ${HELP[name] ?? name}`)];
      return ok(joinLines(lines));
    }
    const lines = args.map((name) => HELP[name] ?? (builtins.has(name) ? name : `help: no help for ${name}`));
    return ok(joinLines(lines));
  });
  define("umask", ({ shell, args }) => {
    if (args.length === 0) return ok(`${shell.umask.toString(8).padStart(4, "0")}\n`);
    const value = parseInt(args[0], 8);
    if (Number.isNaN(value)) return fail("umask: bad mask", 2);
    shell.umask = value & 0o777;
    return ok();
  });
  define("read", ({ shell, args, stdin }) => {
    const names = args.filter((arg) => !arg.startsWith("-"));
    const line = linesOf(stdin)[0] ?? "";
    if (names.length === 0) {
      shell.env.REPLY = line;
      return line === "" && stdin === "" ? { stdout: "", stderr: "", exitCode: 1 } : ok();
    }
    const fields = line.split(/\s+/).filter(Boolean);
    names.forEach((name, index) => {
      shell.env[name] = index === names.length - 1
        ? fields.slice(index).join(" ") : (fields[index] ?? "");
    });
    return stdin === "" ? { stdout: "", stderr: "", exitCode: 1 } : ok();
  });
  define("eval", ({ shell, args }) => {
    if (args.length === 0) return ok();
    return shell.exec(args.join(" "), { recordHistory: false, nested: true });
  });
  define("exec", ({ shell, args }) => {
    if (args.length === 0) return ok();
    const line = args.map((part) => shell.quote(part)).join(" ");
    return shell.exec(line, { recordHistory: false, nested: true });
  });
  define("exit", ({ shell, args }) => {
    const code = args.length ? Number(args[0]) : shell.lastExitCode;
    shell.shouldExit = true;
    shell.exitCode = Number.isNaN(code) ? 2 : Math.max(0, Math.min(255, Math.trunc(code)));
    return { stdout: "", stderr: "", exitCode: shell.exitCode };
  });
  define("prompt", ({ shell }) => ok(`${renderPrompt(shell)}\n`));
  define("git", ({ shell, args }) => {
    const subcommand = args[0] ?? "status";
    if (subcommand === "init") {
      const root = resolve(shell, args[1] ?? ".");
      if (!shell.vfs.exists(root)) shell.vfs.mkdirp(root);
      const result = initRepo(shell.vfs, root);
      return ok(`initialized pawgit repository in ${result.root}/.pawgit (${result.tracked} files tracked)\n`);
    }
    if (subcommand === "status") {
      const root = findRepoRoot(shell.vfs, shell.cwd);
      if (!root) return fail("git: not a pawgit repository");
      const state = readRepoState(shell.vfs, root);
      const lines = [`on branch ${state.branch}`, `root ${state.root}`];
      lines.push(state.dirty ? "working tree dirty" : "working tree clean");
      if (state.untracked) lines.push(`untracked ${state.untracked}`);
      if (state.staged) lines.push(`staged ${state.staged}`);
      return ok(joinLines(lines));
    }
    if (subcommand === "branch") {
      const root = findRepoRoot(shell.vfs, shell.cwd);
      if (!root) return fail("git: not a pawgit repository");
      return ok(`* ${readRepoState(shell.vfs, root).branch}\n`);
    }
    return fail(`git: unknown subcommand ${subcommand}`, 2);
  });
  return builtins;
}
export function evaluateTest(shell, args) {
  const result = (value) => ({ stdout: "", stderr: "", exitCode: value ? 0 : 1 });
  if (args.length === 0) return result(false);
  if (args[0] === "!") {
    const inner = evaluateTest(shell, args.slice(1));
    return result(inner.exitCode !== 0);
  }
  const orIndex = args.indexOf("-o");
  if (orIndex > 0) {
    return result(evaluateTest(shell, args.slice(0, orIndex)).exitCode === 0
      || evaluateTest(shell, args.slice(orIndex + 1)).exitCode === 0);
  }
  const andIndex = args.indexOf("-a");
  if (andIndex > 0) {
    return result(evaluateTest(shell, args.slice(0, andIndex)).exitCode === 0
      && evaluateTest(shell, args.slice(andIndex + 1)).exitCode === 0);
  }
  if (args.length === 1) return result(args[0] !== "");
  if (args.length === 2) {
    const [op, operand] = args;
    if (op === "-z") return result(operand === "");
    if (op === "-n") return result(operand !== "");
    const path = resolve(shell, operand);
    if (op === "-e") return result(shell.vfs.lexists(path));
    if (op === "-f") return result(shell.vfs.exists(path) && shell.vfs.isFile(path));
    if (op === "-d") return result(shell.vfs.exists(path) && shell.vfs.isDirectory(path));
    if (op === "-L" || op === "-h") {
      return result(shell.vfs.lexists(path) && shell.vfs.lstat(path).type === "symlink");
    }
    if (op === "-s") return result(shell.vfs.exists(path) && shell.vfs.stat(path).size > 0);
    if (op === "-r" || op === "-w" || op === "-x") {
      if (!shell.vfs.exists(path)) return result(false);
      const mode = shell.vfs.stat(path).mode;
      const bit = op === "-r" ? 0o444 : op === "-w" ? 0o222 : 0o111;
      return result((mode & bit) !== 0);
    }
    return fail(`test: unknown operator ${op}`, 2);
  }
  if (args.length === 3) {
    const [left, op, right] = args;
    if (op === "=" || op === "==") return result(left === right);
    if (op === "!=") return result(left !== right);
    if (op === "-eq") return result(Number(left) === Number(right));
    if (op === "-ne") return result(Number(left) !== Number(right));
    if (op === "-lt") return result(Number(left) < Number(right));
    if (op === "-le") return result(Number(left) <= Number(right));
    if (op === "-gt") return result(Number(left) > Number(right));
    if (op === "-ge") return result(Number(left) >= Number(right));
    return fail(`test: unknown operator ${op}`, 2);
  }
  return fail("test: too many arguments", 2);
}
