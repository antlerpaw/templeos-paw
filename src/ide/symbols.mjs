import { parse } from "../pawlang/parser.mjs";
import { tokenize } from "../pawlang/lexer.mjs";
export const BUILTIN_NAMES = Object.freeze([
  "print", "beep", "draw", "oracle", "len", "push", "pop", "str", "num", "int",
  "abs", "floor", "ceil", "round", "sqrt", "pow", "min", "max", "random",
  "seed_random", "rng_seed", "rng_int", "clock", "now_ms", "upper", "lower",
  "trim", "split", "join", "type", "keys", "values", "has", "slice", "sort",
  "reverse", "range", "map", "filter", "reduce", "assert", "input",
]);
export function walkAst(node, visit, parent = null, key = null) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    node.forEach((child, index) => walkAst(child, visit, parent, index));
    return;
  }
  if (typeof node.kind === "string") visit(node, parent, key);
  for (const [childKey, value] of Object.entries(node)) {
    if (childKey === "kind" || childKey === "line") continue;
    if (value && typeof value === "object") walkAst(value, visit, node, childKey);
  }
}
export function childNodes(node) {
  const out = [];
  for (const value of Object.values(node ?? {})) {
    if (Array.isArray(value)) {
      for (const item of value) if (item && typeof item === "object" && item.kind) out.push(item);
    } else if (value && typeof value === "object" && value.kind) out.push(value);
  }
  return out;
}
function columnOfName(sourceLines, line, name, occurrence = 0) {
  const text = sourceLines[line - 1] ?? "";
  let from = 0;
  for (let i = 0; i <= occurrence; i++) {
    const index = text.indexOf(name, from);
    if (index === -1) return 1;
    if (i === occurrence) return index + 1;
    from = index + name.length;
  }
  return 1;
}
export function collectSymbols(source, path = "main.paw") {
  const text = String(source ?? "");
  const lines = text.split("\n");
  const definitions = [];
  const references = [];
  let ast = null;
  let parseError = null;
  try {
    ast = parse(text);
  } catch (error) {
    parseError = { message: error.message, line: error.line ?? null };
  }
  if (!ast) return { path, ast, parseError, definitions, references };
  const scopeStack = ["<module>"];
  const scopeName = () => scopeStack.join(".");
  const define = (name, kind, line, extra = {}) => {
    definitions.push({
      name,
      kind,
      path,
      line,
      column: columnOfName(lines, line, name),
      scope: scopeName(),
      ...extra,
    });
  };
  const visitBlock = (body) => {
    for (const stmt of body ?? []) visitNode(stmt);
  };
  function visitNode(node) {
    if (!node || typeof node !== "object" || !node.kind) return;
    switch (node.kind) {
      case "program":
      case "block":
        visitBlock(node.body);
        return;
      case "fnDecl": {
        define(node.name, "function", node.line, { params: node.params.map((p) => p.name) });
        scopeStack.push(node.name);
        for (const param of node.params) {
          define(param.name, "parameter", param.line ?? node.line);
          if (param.def) visitNode(param.def);
        }
        visitBlock(node.body.body);
        scopeStack.pop();
        return;
      }
      case "fnExpr": {
        if (node.name) define(node.name, "function", node.line, { params: node.params.map((p) => p.name) });
        scopeStack.push(node.name ?? "<anonymous>");
        for (const param of node.params) {
          define(param.name, "parameter", param.line ?? node.line);
          if (param.def) visitNode(param.def);
        }
        visitBlock(node.body.body);
        scopeStack.pop();
        return;
      }
      case "decl":
        for (const decl of node.decls) {
          if (decl.init) visitNode(decl.init);
          define(decl.name, node.declKind === "const" ? "constant" : "variable", decl.line ?? node.line);
        }
        return;
      case "forIn":
        visitNode(node.iterable);
        define(node.name, "variable", node.line);
        visitBlock(node.body.body);
        return;
      case "ifLet":
        visitNode(node.cond);
        define(node.name, "variable", node.line);
        visitBlock(node.then.body);
        if (node.els) visitBlock(node.els.body);
        return;
      case "match":
        visitNode(node.subject);
        for (const arm of node.arms) {
          if (arm.pattern.type === "bind") define(arm.pattern.name, "variable", arm.line);
          if (arm.pattern.type === "tag") {
            for (const bind of arm.pattern.binds) define(bind, "variable", arm.line);
          }
          if (arm.pattern.type === "literal") visitNode(arm.pattern.value);
          visitBlock(arm.body.body);
        }
        return;
      case "ident":
        references.push({
          name: node.name,
          path,
          line: node.line,
          column: columnOfName(lines, node.line, node.name),
          scope: scopeName(),
          builtin: BUILTIN_NAMES.includes(node.name),
        });
        return;
      case "member":
        visitNode(node.object);
        references.push({
          name: node.name,
          path,
          line: node.line,
          column: columnOfName(lines, node.line, node.name),
          scope: scopeName(),
          member: true,
          builtin: false,
        });
        return;
      case "assign":
        if (node.target.kind === "ident" && node.op === "=") {
          references.push({
            name: node.target.name,
            path,
            line: node.target.line,
            column: columnOfName(lines, node.target.line, node.target.name),
            scope: scopeName(),
            write: true,
            builtin: false,
          });
        } else {
          visitNode(node.target);
        }
        visitNode(node.value);
        return;
      default:
        for (const child of childNodes(node)) visitNode(child);
        if (node.kind === "interp") {
          for (const part of node.parts) if (part.expr) visitNode(part.expr);
        }
        if (node.kind === "call" || node.kind === "array") {
          for (const item of node.args ?? node.elements ?? []) visitNode(item.value);
        }
        if (node.kind === "object") {
          for (const prop of node.props) visitNode(prop.value);
        }
    }
  }
  visitNode(ast);
  definitions.sort((a, b) => a.line - b.line || a.column - b.column);
  references.sort((a, b) => a.line - b.line || a.column - b.column);
  return { path, ast, parseError, definitions, references };
}
export function outline(source, path = "main.paw") {
  const { definitions, parseError } = collectSymbols(source, path);
  const items = definitions
    .filter((d) => d.kind === "function" || d.scope === "<module>")
    .map((d) => ({
      name: d.name,
      kind: d.kind,
      line: d.line,
      column: d.column,
      detail: d.kind === "function" ? `fn ${d.name}(${(d.params ?? []).join(", ")})` : d.kind,
      depth: d.scope === "<module>" ? 0 : d.scope.split(".").length - 1,
    }));
  return { path, parseError, items };
}
export function wordAt(source, line, column) {
  const lines = String(source ?? "").split("\n");
  const text = lines[line - 1] ?? "";
  let index = Math.max(0, Math.min(text.length, column - 1));
  if (index >= text.length) index = text.length - 1;
  const isWord = (ch) => /[\p{L}\p{N}_$]/u.test(ch ?? "");
  if (!isWord(text[index]) && isWord(text[index - 1])) index--;
  if (!isWord(text[index])) return null;
  let start = index;
  let end = index;
  while (start > 0 && isWord(text[start - 1])) start--;
  while (end < text.length && isWord(text[end])) end++;
  return { word: text.slice(start, end), line, column: start + 1, endColumn: end + 1, start, end };
}
export class SymbolIndex {
  constructor() {
    this.files = new Map();
  }
  updateFile(path, source) {
    const result = collectSymbols(source, path);
    this.files.set(path, result);
    return result;
  }
  removeFile(path) {
    return this.files.delete(path);
  }
  clear() {
    this.files.clear();
  }
  indexProject(project) {
    this.clear();
    for (const file of project.pawFiles()) this.updateFile(file.path, file.content);
    return this.stats();
  }
  allDefinitions() {
    return [...this.files.values()].flatMap((f) => f.definitions);
  }
  allReferences() {
    return [...this.files.values()].flatMap((f) => f.references);
  }
  definitionsNamed(name) {
    return this.allDefinitions().filter((d) => d.name === name);
  }
  referencesNamed(name, options = {}) {
    return this.allReferences().filter((r) => {
      if (r.name !== name) return false;
      if (r.member && !options.includeMembers) return false;
      return true;
    });
  }
  definitionAt(path, line, column, source = null) {
    if (source !== null) this.updateFile(path, source);
    const hit = source !== null ? wordAt(source, line, column) : null;
    const name = hit?.word ?? this.nameAt(path, line, column);
    if (!name) return null;
    return this.goToDefinition(name, { fromPath: path, fromLine: line });
  }
  nameAt(path, line, column) {
    const entry = this.files.get(path);
    if (!entry) return null;
    const candidates = [...entry.definitions, ...entry.references]
      .filter((item) => item.line === line && column >= item.column && column < item.column + item.name.length)
      .sort((a, b) => b.column - a.column);
    return candidates[0]?.name ?? null;
  }
  goToDefinition(name, options = {}) {
    const candidates = this.definitionsNamed(name);
    if (candidates.length === 0) {
      if (BUILTIN_NAMES.includes(name)) {
        return { name, builtin: true, path: null, line: null, column: null, kind: "builtin" };
      }
      return null;
    }
    const scored = candidates.map((def) => {
      let score = 0;
      if (def.path === options.fromPath) score += 4;
      if (options.fromLine !== undefined && def.line <= options.fromLine) score += 2;
      if (def.kind === "function") score += 1;
      if (def.scope === "<module>") score += 1;
      const distance = options.fromLine === undefined ? 0 : Math.abs(def.line - options.fromLine);
      return { def, score, distance };
    });
    scored.sort((a, b) => b.score - a.score || a.distance - b.distance);
    return { ...scored[0].def, builtin: false, alternatives: candidates.length - 1 };
  }
  findReferences(name, options = {}) {
    const definitions = this.definitionsNamed(name);
    const references = this.referencesNamed(name, options);
    return {
      name,
      definitions,
      references,
      total: definitions.length + references.length,
      files: [...new Set([...definitions, ...references].map((x) => x.path))].sort(),
    };
  }
  unusedDefinitions() {
    const used = new Set(this.allReferences().filter((r) => !r.member).map((r) => r.name));
    return this.allDefinitions().filter((d) => {
      if (d.name.startsWith("_")) return false;
      if (d.kind === "function" && d.name === "main") return false;
      return !used.has(d.name);
    });
  }
  completions(prefix = "", options = {}) {
    const lower = String(prefix).toLowerCase();
    const seen = new Map();
    for (const def of this.allDefinitions()) {
      if (!seen.has(def.name)) {
        seen.set(def.name, {
          label: def.name,
          kind: def.kind,
          detail: def.kind === "function" ? `fn ${def.name}(${(def.params ?? []).join(", ")})` : `${def.kind} in ${def.path}`,
          path: def.path,
          line: def.line,
        });
      }
    }
    for (const name of BUILTIN_NAMES) {
      if (!seen.has(name)) seen.set(name, { label: name, kind: "builtin", detail: "pawlang builtin" });
    }
    for (const keyword of ["fn", "let", "const", "if", "else", "while", "for", "in", "loop", "return", "break", "continue", "match", "true", "false", "null", "and", "or", "not"]) {
      if (!seen.has(keyword)) seen.set(keyword, { label: keyword, kind: "keyword", detail: "keyword" });
    }
    let items = [...seen.values()];
    if (lower) items = items.filter((item) => item.label.toLowerCase().startsWith(lower));
    const rank = { function: 0, variable: 1, constant: 1, parameter: 1, builtin: 2, keyword: 3 };
    items.sort((a, b) => (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9) || a.label.localeCompare(b.label));
    return items.slice(0, options.limit ?? 50);
  }
  stats() {
    return {
      files: this.files.size,
      definitions: this.allDefinitions().length,
      references: this.allReferences().length,
      functions: this.allDefinitions().filter((d) => d.kind === "function").length,
      parseErrors: [...this.files.values()].filter((f) => f.parseError).length,
    };
  }
}
export function renameInSource(source, oldName, newName) {
  if (!/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(newName)) throw new Error(`invalid identifier: ${newName}`);
  const text = String(source ?? "");
  const lines = text.split("\n");
  const lineStarts = [];
  let offset = 0;
  for (const line of lines) {
    lineStarts.push(offset);
    offset += line.length + 1;
  }
  let tokens;
  try {
    tokens = tokenize(text);
  } catch {
    return { text, count: 0, error: "source does not tokenize" };
  }
  const edits = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type !== "ident" || token.value !== oldName) continue;
    const previous = tokens[i - 1];
    if (previous && previous.type === "punct" && previous.value === ".") continue;
    const next = tokens[i + 1];
    const isObjectKey = next && next.type === "punct" && next.value === ":"
      && previous && (previous.value === "{" || previous.value === ",");
    if (isObjectKey) continue;
    const start = lineStarts[token.line - 1] + token.col - 1;
    edits.push({ start, end: start + oldName.length, line: token.line, column: token.col });
  }
  let result = text;
  for (const edit of [...edits].reverse()) {
    result = result.slice(0, edit.start) + newName + result.slice(edit.end);
  }
  return { text: result, count: edits.length, edits };
}
export function renameInProject(project, oldName, newName) {
  const changed = [];
  let total = 0;
  for (const file of project.pawFiles()) {
    const result = renameInSource(file.content, oldName, newName);
    if (result.count > 0) {
      project.writeFile(file.path, result.text);
      changed.push({ path: file.path, count: result.count });
      total += result.count;
    }
  }
  return { oldName, newName, total, files: changed };
}
