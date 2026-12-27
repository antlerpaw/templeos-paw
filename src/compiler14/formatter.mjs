import { OperatorTable } from "./parser.mjs";
import { isAtom, isCompound, isEmptyList, isListCell, isNumber, isString, isVar, properListToArray, quoteAtom, quoteString } from "./terms.mjs";
const DEFAULT_TABLE = new OperatorTable();
export function formatTerm(term, options = {}) {
  const env = options.env ?? null;
  const deref = env ? (t) => env.deref(t) : (t) => t;
  const table = options.operators ?? DEFAULT_TABLE;
  const maxDepth = options.maxDepth ?? 64;
  return formatInner(term, deref, table, options.precedence ?? 1200, 0, maxDepth, options);
}
function formatInner(term, deref, table, contextPrec, depth, maxDepth, options) {
  const resolved = deref(term);
  if (depth > maxDepth) return "...";
  if (isVar(resolved)) return formatVarName(resolved, options);
  if (isNumber(resolved)) return formatNumber(resolved.value, options);
  if (isString(resolved)) return quoteString(resolved.value);
  if (isAtom(resolved)) return quoteAtom(resolved.name);
  if (isEmptyList(resolved)) return "[]";
  if (isListCell(resolved)) return formatList(resolved, deref, table, depth, maxDepth, options);
  if (isCompound(resolved)) {
    if (resolved.functor === "{}" && resolved.args.length === 1) {
      return `{${formatInner(resolved.args[0], deref, table, 1200, depth + 1, maxDepth, options)}}`;
    }
    if (resolved.args.length === 2) {
      const infix = table.infix.get(resolved.functor);
      if (infix) {
        const leftPrec = infix.type === "yfx" || infix.type === "yfy" ? infix.prec : infix.prec - 1;
        const rightPrec = infix.type === "xfy" || infix.type === "yfy" ? infix.prec : infix.prec - 1;
        const left = formatInner(resolved.args[0], deref, table, leftPrec, depth + 1, maxDepth, options);
        const right = formatInner(resolved.args[1], deref, table, rightPrec, depth + 1, maxDepth, options);
        const text = needsSpaces(resolved.functor) ? `${left} ${resolved.functor} ${right}` : `${left}${resolved.functor}${right}`;
        return infix.prec > contextPrec ? `(${text})` : text;
      }
    }
    if (resolved.args.length === 1) {
      const prefix = table.prefix.get(resolved.functor);
      if (prefix && !isNumber(deref(resolved.args[0]))) {
        const argPrec = prefix.type === "fy" ? prefix.prec : prefix.prec - 1;
        const arg = formatInner(resolved.args[0], deref, table, argPrec, depth + 1, maxDepth, options);
        const separator = /^[a-z]/.test(resolved.functor) ? " " : "";
        const text = `${resolved.functor}${separator}${arg}`;
        return prefix.prec > contextPrec ? `(${text})` : text;
      }
      if (resolved.functor === "-" && isNumber(deref(resolved.args[0]))) {
        return formatNumber(-deref(resolved.args[0]).value, options);
      }
    }
    const args = resolved.args.map((arg) => formatInner(arg, deref, table, 999, depth + 1, maxDepth, options)).join(", ");
    return `${quoteAtom(resolved.functor)}(${args})`;
  }
  return "?";
}
function needsSpaces(operator) {
  if (/^[a-z]/.test(operator)) return true;
  return [":-", "-->", "->", "*->", ";", ",", "=", "\\=", "==", "\\==", "=:=", "=\\=", "<", ">", "=<", ">=", "=..", "@<", "@>", "@=<", "@>=", "+", "*", "//", "/\\", "\\/"].includes(operator);
}
function formatList(term, deref, table, depth, maxDepth, options) {
  const items = [];
  let current = term;
  const seen = new Set();
  while (isListCell(deref(current))) {
    const cell = deref(current);
    if (seen.has(cell)) {
      items.push("...");
      current = null;
      break;
    }
    seen.add(cell);
    items.push(formatInner(cell.args[0], deref, table, 999, depth + 1, maxDepth, options));
    current = cell.args[1];
    if (items.length > (options.maxListItems ?? 100)) {
      items.push("...");
      current = null;
      break;
    }
  }
  if (current === null) return `[${items.join(", ")}]`;
  const tail = deref(current);
  if (isEmptyList(tail)) return `[${items.join(", ")}]`;
  return `[${items.join(", ")} | ${formatInner(tail, deref, table, 999, depth + 1, maxDepth, options)}]`;
}
export function formatVarName(variable, options = {}) {
  if (options.numbervars && variable.name === "_") return "_";
  if (variable.name && variable.name !== "_") return variable.name;
  return options.anonymousWithId ? `_${variable.id}` : "_";
}
export function formatNumber(value, options = {}) {
  if (Number.isNaN(value)) return "nan";
  if (value === Infinity) return "inf";
  if (value === -Infinity) return "-inf";
  if (options.floatFormat && !Number.isInteger(value)) return value.toFixed(options.floatFormat);
  if (Number.isInteger(value)) return String(value);
  const text = String(value);
  return text.includes(".") || text.includes("e") ? text : `${text}.0`;
}
export function formatClause(clause, options = {}) {
  const head = formatTerm(clause.head, options);
  if (!clause.body || clause.body.length === 0) return `${head}.`;
  const goals = clause.body.map((goal) => formatTerm(goal, { ...options, precedence: 999 }));
  if (options.multiline && goals.length > 1) {
    return `${head} :-\n    ${goals.join(",\n    ")}.`;
  }
  return `${head} :- ${goals.join(", ")}.`;
}
export function formatSolution(bindings, options = {}) {
  const entries = bindings instanceof Map ? [...bindings.entries()] : Object.entries(bindings ?? {});
  if (entries.length === 0) return "true";
  return entries.map(([name, term]) => `${name} = ${formatTerm(term, options)}`).join(", ");
}
export function formatSolutions(solutions, options = {}) {
  return solutions.map((solution) => formatSolution(solution.bindings ?? solution, options)).join(" ;\n");
}
export function formatListing(clauses, options = {}) {
  return clauses.map((clause) => formatClause(clause, options)).join("\n");
}
export function formatPredicateIndicator(name, arity) {
  return `${quoteAtom(name)}/${arity}`;
}
export function formatErrorTerm(term, options = {}) {
  return `ERROR: ${formatTerm(term, options)}`;
}
export function formatTable(rows, headers) {
  const widths = headers.map((header, i) => Math.max(header.length, ...rows.map((row) => String(row[i] ?? "").length)));
  const renderRow = (row) => row.map((cell, i) => String(cell ?? "").padEnd(widths[i])).join(" | ");
  const separator = widths.map((width) => "-".repeat(width)).join("-+-");
  return [renderRow(headers), separator, ...rows.map(renderRow)].join("\n");
}
export function solutionsToTable(solutions, options = {}) {
  if (solutions.length === 0) return "false";
  const names = [...(solutions[0].bindings?.keys() ?? [])];
  if (names.length === 0) return "true";
  const rows = solutions.map((solution) => names.map((name) => formatTerm(solution.bindings.get(name), options)));
  return formatTable(rows, names);
}
export function truncateText(text, maxLength = 120) {
  const value = String(text);
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(0, maxLength - 3))}...`;
}
export function indentBlock(text, indent = "    ") {
  return String(text).split("\n").map((line) => indent + line).join("\n");
}
export function termToPortableString(term, options = {}) {
  return formatTerm(term, { ...options, precedence: 1200 });
}
export function isPrintableList(term, env = null) {
  const deref = env ? (t) => env.deref(t) : (t) => t;
  return properListToArray(term, deref) !== null;
}
