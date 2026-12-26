import { normalizePath, joinPath, dirname, basename } from "../kernel/vfs.mjs";
export function commonPrefix(strings) {
  if (strings.length === 0) return "";
  let prefix = strings[0];
  for (const value of strings.slice(1)) {
    while (!value.startsWith(prefix)) prefix = prefix.slice(0, -1);
    if (prefix === "") break;
  }
  return prefix;
}
export function splitCompletionContext(line, cursor = line.length) {
  const before = line.slice(0, cursor);
  let quote = null;
  let wordStart = 0;
  let commandIndex = 0;
  let seenWord = false;
  for (let i = 0; i < before.length; i++) {
    const ch = before[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === "\\") { i++; continue; }
    if (/\s/.test(ch)) {
      if (seenWord) commandIndex++;
      seenWord = false;
      wordStart = i + 1;
      continue;
    }
    if ("|;&".includes(ch)) {
      commandIndex = 0;
      seenWord = false;
      wordStart = i + 1;
      if (before[i + 1] === ch) i++;
      continue;
    }
    seenWord = true;
  }
  const currentWord = before.slice(wordStart);
  const isFirstWord = commandIndex === 0 && !before.slice(0, wordStart).trim().endsWith("|");
  return { before, currentWord, wordStart, isFirstWord, quote };
}
export class Completer {
  constructor(shell, builtinNames) {
    this.shell = shell;
    this.builtinNames = builtinNames;
  }
  commandCandidates() {
    const shell = this.shell;
    const names = new Set(this.builtinNames());
    for (const alias of shell.aliases.keys()) names.add(alias);
    for (const dir of String(shell.env.PATH ?? "").split(":").filter(Boolean)) {
      try {
        if (!shell.vfs.exists(dir)) continue;
        for (const name of shell.vfs.readdir(dir)) names.add(name.replace(/\.paw$/, ""));
      } catch { void 0; }
    }
    return [...names].sort();
  }
  completeCommand(prefix) {
    return this.commandCandidates().filter((name) => name.startsWith(prefix));
  }
  completeVariable(prefix) {
    const names = new Set(Object.keys(this.shell.env));
    for (const special of ["?", "#", "$", "HOME", "PWD", "OLDPWD", "USER", "PATH", "SHELL"]) names.add(special);
    return [...names].sort()
      .filter((name) => name.startsWith(prefix))
      .map((name) => `$${name}`);
  }
  completePath(prefix, { dirsOnly = false } = {}) {
    const shell = this.shell;
    let displayDir = "";
    let partial = prefix;
    if (prefix.includes("/")) {
      const slash = prefix.lastIndexOf("/");
      displayDir = prefix.slice(0, slash + 1);
      partial = prefix.slice(slash + 1);
    }
    const searchDir = displayDir === ""
      ? shell.cwd
      : normalizePath(displayDir.startsWith("~")
        ? displayDir.replace(/^~/, shell.env.HOME ?? "/")
        : displayDir, shell.cwd);
    let entries = [];
    try {
      entries = shell.vfs.readdir(searchDir, { withTypes: true });
    } catch {
      return [];
    }
    const out = [];
    for (const entry of entries) {
      if (!entry.name.startsWith(partial)) continue;
      if (!partial.startsWith(".") && entry.name.startsWith(".")) continue;
      let type = entry.type;
      if (type === "symlink") {
        try { type = shell.vfs.stat(joinPath(searchDir, entry.name)).type; } catch { type = "file"; }
      }
      if (dirsOnly && type !== "dir") continue;
      out.push(`${displayDir}${entry.name}${type === "dir" ? "/" : ""}`);
    }
    return out.sort();
  }
  complete(line, cursor = line.length) {
    const context = splitCompletionContext(line, cursor);
    const word = context.currentWord;
    let candidates = [];
    let kind = "path";
    if (word.startsWith("$")) {
      const brace = word.startsWith("${");
      const prefix = word.replace(/^\$\{?/, "");
      candidates = this.completeVariable(prefix)
        .map((candidate) => brace ? `\${${candidate.slice(1)}}` : candidate);
      kind = "variable";
    } else if (context.isFirstWord && !word.includes("/")) {
      candidates = this.completeCommand(word);
      kind = "command";
      if (candidates.length === 0) candidates = this.completePath(word);
    } else {
      const command = line.trim().split(/\s+/)[0];
      candidates = this.completePath(word, { dirsOnly: command === "cd" || command === "pushd" });
      kind = "path";
    }
    const prefix = commonPrefix(candidates);
    const completedWord = candidates.length === 1 ? candidates[0] : (prefix.length > word.length ? prefix : word);
    return {
      candidates,
      kind,
      currentWord: word,
      completedLine: line.slice(0, context.wordStart) + completedWord + line.slice(cursor),
      completedWord,
    };
  }
}
export function describePathForCompletion(vfs, path, cwd) {
  const normalized = normalizePath(path, cwd);
  const stat = vfs.lstat(normalized);
  return {
    path: normalized,
    name: basename(normalized),
    parent: dirname(normalized),
    type: stat.type,
    isDirectory: stat.type === "dir",
  };
}
