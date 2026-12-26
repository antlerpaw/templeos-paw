import { parse } from "../pawlang/parser.mjs";
import { tokenize } from "../pawlang/lexer.mjs";
import { checkSource } from "../compiler/compiler.mjs";
import { collectSymbols, walkAst, BUILTIN_NAMES } from "./symbols.mjs";
export const SEVERITY_ORDER = Object.freeze({ error: 0, warning: 1, info: 2, hint: 3 });
function makeDiagnostic(fields) {
  return {
    path: fields.path ?? "main.paw",
    line: fields.line ?? 1,
    column: fields.column ?? 1,
    endLine: fields.endLine ?? fields.line ?? 1,
    endColumn: fields.endColumn ?? (fields.column ?? 1) + 1,
    severity: fields.severity ?? "error",
    source: fields.source ?? "pawlang",
    code: fields.code ?? "paw/error",
    message: fields.message,
  };
}
export function sortDiagnostics(diagnostics) {
  return [...diagnostics].sort((a, b) => {
    return String(a.path).localeCompare(String(b.path))
      || a.line - b.line
      || a.column - b.column
      || (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9)
      || a.message.localeCompare(b.message);
  });
}
export function columnForMessage(source, line, message) {
  const lines = String(source ?? "").split("\n");
  const text = lines[(line ?? 1) - 1] ?? "";
  const quoted = /'([^']+)'/.exec(message ?? "");
  if (quoted) {
    const index = text.indexOf(quoted[1]);
    if (index !== -1) return index + 1;
  }
  const firstNonSpace = text.search(/\S/);
  return firstNonSpace === -1 ? 1 : firstNonSpace + 1;
}
function stripLinePrefix(message) {
  return String(message ?? "").replace(/^line \d+:\s*/, "");
}
export function parseDiagnostics(source, path = "main.paw") {
  const text = String(source ?? "");
  try {
    tokenize(text);
  } catch (error) {
    const line = error.line ?? 1;
    return [makeDiagnostic({
      path,
      line,
      column: columnForMessage(text, line, error.message),
      source: "lexer",
      code: "paw/lex",
      message: stripLinePrefix(error.message),
    })];
  }
  try {
    parse(text);
    return [];
  } catch (error) {
    const line = error.line ?? 1;
    return [makeDiagnostic({
      path,
      line,
      column: columnForMessage(text, line, error.message),
      source: "parser",
      code: "paw/parse",
      message: stripLinePrefix(error.message),
    })];
  }
}
export function typeDiagnostics(source, path = "main.paw") {
  const text = String(source ?? "");
  let checked;
  try {
    checked = checkSource(text);
  } catch (error) {
    const line = error.line ?? 1;
    return {
      diagnostics: [makeDiagnostic({
        path,
        line,
        column: columnForMessage(text, line, error.message),
        source: "typechecker",
        code: "paw/type",
        message: stripLinePrefix(error.message),
      })],
      signatures: {},
    };
  }
  const diagnostics = (checked.diagnostics ?? []).map((diag) => makeDiagnostic({
    path,
    line: diag.line ?? 1,
    column: columnForMessage(text, diag.line ?? 1, diag.message),
    severity: diag.severity ?? "error",
    source: "typechecker",
    code: "paw/type",
    message: diag.message,
  }));
  return { diagnostics, signatures: checked.signatures ?? {} };
}
function lintBlock(body, path, source, out) {
  let terminated = false;
  for (const stmt of body ?? []) {
    if (terminated) {
      out.push(makeDiagnostic({
        path,
        line: stmt.line ?? 1,
        column: columnForMessage(source, stmt.line ?? 1, ""),
        severity: "warning",
        source: "lint",
        code: "paw/unreachable",
        message: "unreachable statement after return/break/continue",
      }));
      break;
    }
    if (["return", "break", "continue"].includes(stmt.kind)) terminated = true;
    lintNode(stmt, path, source, out);
  }
}
function lintNode(node, path, source, out) {
  if (!node || typeof node !== "object" || !node.kind) return;
  if (node.kind === "block" || node.kind === "program") {
    if (node.kind === "block" && node.body.length === 0) {
      out.push(makeDiagnostic({
        path,
        line: node.line ?? 1,
        column: columnForMessage(source, node.line ?? 1, "{"),
        severity: "hint",
        source: "lint",
        code: "paw/empty-block",
        message: "empty block",
      }));
    }
    lintBlock(node.body, path, source, out);
    return;
  }
  if (node.kind === "fnDecl" || node.kind === "fnExpr") {
    lintBlock(node.body.body, path, source, out);
    return;
  }
  if (node.kind === "if" || node.kind === "ifLet") {
    lintBlock(node.then.body, path, source, out);
    if (node.els) lintBlock(node.els.body, path, source, out);
    return;
  }
  if (node.kind === "while" || node.kind === "loop" || node.kind === "for" || node.kind === "forIn") {
    lintBlock(node.body.body, path, source, out);
    return;
  }
  if (node.kind === "match") {
    for (const arm of node.arms) lintBlock(arm.body.body, path, source, out);
    return;
  }
  if (node.kind === "binary" && (node.op === "==" || node.op === "!=")) {
    const literalSide = [node.left, node.right].find((side) => side.kind === "literal");
    if (literalSide && typeof literalSide.value === "boolean") {
      out.push(makeDiagnostic({
        path,
        line: node.line ?? 1,
        column: columnForMessage(source, node.line ?? 1, node.op),
        severity: "hint",
        source: "lint",
        code: "paw/compare-bool",
        message: `comparing with ${literalSide.value} is redundant`,
      }));
    }
  }
  if (node.kind === "binary" && node.op === "/" && node.right.kind === "literal" && node.right.value === 0) {
    out.push(makeDiagnostic({
      path,
      line: node.line ?? 1,
      column: columnForMessage(source, node.line ?? 1, "/"),
      severity: "warning",
      source: "lint",
      code: "paw/div-zero",
      message: "division by literal zero",
    }));
  }
}
export function lintDiagnostics(source, path = "main.paw") {
  const text = String(source ?? "");
  const out = [];
  let ast;
  try {
    ast = parse(text);
  } catch {
    return out;
  }
  lintNode(ast, path, text, out);
  const symbols = collectSymbols(text, path);
  const usedNames = new Set(symbols.references.filter((r) => !r.member).map((r) => r.name));
  const definedNames = new Set(symbols.definitions.map((d) => d.name));
  for (const def of symbols.definitions) {
    if (def.name.startsWith("_")) continue;
    if (def.kind === "function" && def.name === "main") continue;
    if (!usedNames.has(def.name)) {
      out.push(makeDiagnostic({
        path,
        line: def.line,
        column: def.column,
        endColumn: def.column + def.name.length,
        severity: def.kind === "parameter" ? "hint" : "warning",
        source: "lint",
        code: "paw/unused",
        message: `'${def.name}' is defined but never used`,
      }));
    }
  }
  const seenUndefined = new Set();
  for (const ref of symbols.references) {
    if (ref.member || ref.builtin) continue;
    if (definedNames.has(ref.name) || BUILTIN_NAMES.includes(ref.name)) continue;
    const key = `${ref.name}@${ref.line}`;
    if (seenUndefined.has(key)) continue;
    seenUndefined.add(key);
    out.push(makeDiagnostic({
      path,
      line: ref.line,
      column: ref.column,
      endColumn: ref.column + ref.name.length,
      severity: "warning",
      source: "lint",
      code: "paw/maybe-undefined",
      message: `'${ref.name}' is not defined in this file (may come from another file or the host)`,
    }));
  }
  const shadowed = new Map();
  for (const def of symbols.definitions) {
    const previous = shadowed.get(def.name);
    if (previous && previous.scope !== def.scope && def.scope !== "<module>") {
      out.push(makeDiagnostic({
        path,
        line: def.line,
        column: def.column,
        severity: "hint",
        source: "lint",
        code: "paw/shadow",
        message: `'${def.name}' shadows the definition on line ${previous.line}`,
      }));
    }
    if (!previous || def.scope === "<module>") shadowed.set(def.name, def);
  }
  const lines = text.split("\n");
  lines.forEach((lineText, index) => {
    if (lineText.length > 120) {
      out.push(makeDiagnostic({
        path,
        line: index + 1,
        column: 121,
        severity: "hint",
        source: "lint",
        code: "paw/long-line",
        message: `line is ${lineText.length} characters long`,
      }));
    }
    if (/[ \t]+$/.test(lineText)) {
      out.push(makeDiagnostic({
        path,
        line: index + 1,
        column: lineText.replace(/[ \t]+$/, "").length + 1,
        severity: "hint",
        source: "lint",
        code: "paw/trailing-space",
        message: "trailing whitespace",
      }));
    }
  });
  walkAst(ast, (node) => {
    if (node.kind === "call" && node.callee.kind === "ident" && node.callee.name === "print" && node.args.length === 0) {
      out.push(makeDiagnostic({
        path,
        line: node.line ?? 1,
        column: columnForMessage(text, node.line ?? 1, "print"),
        severity: "hint",
        source: "lint",
        code: "paw/empty-print",
        message: "print() with no arguments prints an empty line",
      }));
    }
  });
  return out;
}
export function diagnoseSource(source, path = "main.paw", options = {}) {
  const text = String(source ?? "");
  const parseDiags = parseDiagnostics(text, path);
  if (parseDiags.length > 0) {
    return { path, diagnostics: sortDiagnostics(parseDiags), signatures: {}, ok: false };
  }
  const typed = options.typecheck === false ? { diagnostics: [], signatures: {} } : typeDiagnostics(text, path);
  const lint = options.lint === false ? [] : lintDiagnostics(text, path);
  const deduped = [];
  const seen = new Set();
  for (const diag of [...typed.diagnostics, ...lint]) {
    const key = `${diag.line}:${diag.column}:${diag.code}:${diag.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(diag);
  }
  const diagnostics = sortDiagnostics(deduped);
  return {
    path,
    diagnostics,
    signatures: typed.signatures,
    ok: !diagnostics.some((d) => d.severity === "error"),
  };
}
export class DiagnosticsStore {
  constructor() {
    this.byFile = new Map();
  }
  update(path, source, options = {}) {
    const result = diagnoseSource(source, path, options);
    this.byFile.set(path, result);
    return result;
  }
  remove(path) {
    return this.byFile.delete(path);
  }
  clear() {
    this.byFile.clear();
  }
  forFile(path) {
    return this.byFile.get(path)?.diagnostics ?? [];
  }
  forLine(path, line) {
    return this.forFile(path).filter((d) => d.line === line);
  }
  all() {
    return sortDiagnostics([...this.byFile.values()].flatMap((r) => r.diagnostics));
  }
  errors() {
    return this.all().filter((d) => d.severity === "error");
  }
  summary() {
    const all = this.all();
    const counts = { error: 0, warning: 0, info: 0, hint: 0 };
    for (const diag of all) counts[diag.severity] = (counts[diag.severity] ?? 0) + 1;
    return {
      total: all.length,
      ...counts,
      files: this.byFile.size,
      filesWithErrors: [...this.byFile.values()].filter((r) => !r.ok).length,
      ok: counts.error === 0,
    };
  }
  diagnoseProject(project, options = {}) {
    const present = new Set();
    for (const file of project.pawFiles()) {
      present.add(file.path);
      this.update(file.path, file.content, options);
    }
    for (const path of [...this.byFile.keys()]) {
      if (!present.has(path)) this.byFile.delete(path);
    }
    return this.summary();
  }
  format(diagnostics = this.all()) {
    return diagnostics.map((d) => `${d.path}:${d.line}:${d.column} ${d.severity} [${d.code}] ${d.message}`).join("\n");
  }
}
