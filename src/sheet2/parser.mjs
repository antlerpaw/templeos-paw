// Recursive-descent formula parser producing an AST, plus AST utilities:
// dependency extraction, serialization back to formula text, reference
// shifting for copy/fill, and structural (insert/delete) adjustment.
import { tokenize, describeToken } from "./lexer.mjs";
import {
  parseAddress, parseRange, formatAddress, formatRange, isCellRefText,
  shiftAddress, shiftRange, adjustAddressForInsertDelete,
  adjustRangeForInsertDelete, quoteSheetName, MAX_COL, MAX_ROW,
} from "./address.mjs";
import { FormulaError, CellError } from "./values.mjs";

const COMPARISON_OPS = ["=", "<>", "<", "<=", ">", ">="];

class Parser {
  constructor(tokens, source) {
    this.tokens = tokens;
    this.source = source;
    this.pos = 0;
  }
  peek(offset = 0) {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }
  next() {
    return this.tokens[this.pos++];
  }
  atOp(op) {
    const t = this.peek();
    return t.type === "op" && t.value === op;
  }
  eatOp(op) {
    if (this.atOp(op)) {
      this.pos++;
      return true;
    }
    return false;
  }
  expectOp(op) {
    if (!this.eatOp(op)) {
      throw new FormulaError(
        `Expected '${op}' but found ${describeToken(this.peek())}`, this.peek().pos,
      );
    }
  }
  parse() {
    const node = this.parseComparison();
    if (this.peek().type !== "eof") {
      throw new FormulaError(
        `Unexpected ${describeToken(this.peek())} after expression`, this.peek().pos,
      );
    }
    return node;
  }
  parseComparison() {
    let left = this.parseConcat();
    for (;;) {
      const t = this.peek();
      if (t.type === "op" && COMPARISON_OPS.includes(t.value)) {
        this.next();
        const right = this.parseConcat();
        left = { t: "bin", op: t.value, left, right };
      } else return left;
    }
  }
  parseConcat() {
    let left = this.parseAddSub();
    while (this.atOp("&")) {
      this.next();
      left = { t: "bin", op: "&", left, right: this.parseAddSub() };
    }
    return left;
  }
  parseAddSub() {
    let left = this.parseMulDiv();
    for (;;) {
      if (this.eatOp("+")) left = { t: "bin", op: "+", left, right: this.parseMulDiv() };
      else if (this.eatOp("-")) left = { t: "bin", op: "-", left, right: this.parseMulDiv() };
      else return left;
    }
  }
  parseMulDiv() {
    let left = this.parsePower();
    for (;;) {
      if (this.eatOp("*")) left = { t: "bin", op: "*", left, right: this.parsePower() };
      else if (this.eatOp("/")) left = { t: "bin", op: "/", left, right: this.parsePower() };
      else return left;
    }
  }
  parsePower() {
    // Excel binds unary minus tighter than ^, so -2^2 = 4, and ^ is
    // right-associative: 2^3^2 = 2^(3^2).
    const left = this.parseUnary();
    if (this.eatOp("^")) {
      return { t: "bin", op: "^", left, right: this.parsePower() };
    }
    return left;
  }
  parseUnary() {
    if (this.eatOp("-")) return { t: "un", op: "-", arg: this.parseUnary() };
    if (this.eatOp("+")) return { t: "un", op: "+", arg: this.parseUnary() };
    return this.parsePostfix();
  }
  parsePostfix() {
    let node = this.parsePrimary();
    while (this.eatOp("%")) node = { t: "pct", arg: node };
    return node;
  }
  parsePrimary() {
    const token = this.peek();
    if (token.type === "number") {
      this.next();
      return { t: "num", value: token.value };
    }
    if (token.type === "string") {
      this.next();
      return { t: "str", value: token.value };
    }
    if (token.type === "error") {
      this.next();
      return { t: "error", code: token.value };
    }
    if (this.eatOp("(")) {
      const inner = this.parseComparison();
      this.expectOp(")");
      return { t: "paren", arg: inner };
    }
    if (this.atOp("{")) return this.parseArrayConstant();
    if (token.type === "sheet") {
      this.next();
      this.expectOp("!");
      return this.parseRefTail(token.value);
    }
    if (token.type === "word") {
      const after = this.peek(1);
      if (after.type === "op" && after.value === "!") {
        this.next();
        this.next();
        return this.parseRefTail(token.value);
      }
      if (after.type === "op" && after.value === "(") {
        return this.parseCall();
      }
      this.next();
      return this.wordToNode(token.value, null, token.pos);
    }
    throw new FormulaError(`Unexpected ${describeToken(token)}`, token.pos);
  }
  parseArrayConstant() {
    this.expectOp("{");
    const rows = [];
    let row = [];
    for (;;) {
      row.push(this.parseArrayElement());
      if (this.eatOp(",")) continue;
      if (this.eatOp(";")) {
        rows.push(row);
        row = [];
        continue;
      }
      break;
    }
    rows.push(row);
    this.expectOp("}");
    const width = Math.max(...rows.map((r) => r.length));
    for (const r of rows) {
      while (r.length < width) r.push({ t: "error", code: "#N/A" });
    }
    return { t: "array", rows };
  }
  parseArrayElement() {
    if (this.eatOp("-")) {
      const inner = this.parseArrayElement();
      if (inner.t === "num") return { t: "num", value: -inner.value };
      return { t: "un", op: "-", arg: inner };
    }
    const token = this.peek();
    if (token.type === "number") { this.next(); return { t: "num", value: token.value }; }
    if (token.type === "string") { this.next(); return { t: "str", value: token.value }; }
    if (token.type === "error") { this.next(); return { t: "error", code: token.value }; }
    if (token.type === "word") {
      const upper = token.value.toUpperCase();
      if (upper === "TRUE" || upper === "FALSE") {
        this.next();
        return { t: "bool", value: upper === "TRUE" };
      }
    }
    throw new FormulaError(`Bad array constant element: ${describeToken(token)}`, token.pos);
  }
  parseCall() {
    const nameToken = this.next();
    const name = nameToken.value.toUpperCase().replace(/^\$/, "");
    this.expectOp("(");
    const args = [];
    if (!this.atOp(")")) {
      for (;;) {
        if (this.atOp(",") || this.atOp(")")) {
          args.push({ t: "empty" }); // omitted argument, e.g. IF(a,,b)
        } else {
          args.push(this.parseComparison());
        }
        if (this.eatOp(",")) continue;
        break;
      }
    }
    this.expectOp(")");
    return { t: "call", name, args };
  }
  // After "Sheet!" we expect a ref, a range or a sheet-scoped name.
  parseRefTail(sheet) {
    const token = this.peek();
    if (token.type !== "word") {
      throw new FormulaError(
        `Expected reference after sheet name, found ${describeToken(token)}`, token.pos,
      );
    }
    this.next();
    return this.wordToNode(token.value, sheet, token.pos);
  }
  wordToNode(word, sheet, pos) {
    const upper = word.toUpperCase();
    if (!sheet && (upper === "TRUE" || upper === "FALSE")) {
      return { t: "bool", value: upper === "TRUE" };
    }
    // Range: endpoint ":" endpoint (second may repeat the sheet qualifier).
    if (this.atOp(":")) {
      this.next();
      let endSheet = sheet;
      let endWord;
      const t = this.peek();
      if (t.type === "sheet") {
        this.next();
        this.expectOp("!");
        endSheet = t.value;
        endWord = this.next().value;
      } else if (t.type === "word" && this.peek(1).type === "op" && this.peek(1).value === "!") {
        endSheet = t.value;
        this.next();
        this.next();
        endWord = this.next().value;
      } else if (t.type === "word") {
        endWord = this.next().value;
      } else {
        throw new FormulaError(`Expected range end, found ${describeToken(t)}`, t.pos);
      }
      if (endSheet && sheet && endSheet.toLowerCase() !== sheet.toLowerCase()) {
        throw new FormulaError("3-D sheet ranges are not supported", pos);
      }
      const rangeText = `${word}:${endWord}`;
      try {
        const range = parseRange(rangeText);
        return { t: "range", sheet, range: { ...range, sheet } };
      } catch (err) {
        throw new FormulaError(err.message, pos);
      }
    }
    if (isCellRefText(word)) {
      const addr = parseAddress(word);
      return { t: "ref", sheet, ...addr, sheet: sheet ?? addr.sheet };
    }
    // A bare column/row word without ":" is a name, not a ref.
    return { t: "name", sheet, name: word };
  }
}

export function parseFormula(input) {
  let source = String(input).trim();
  if (source.startsWith("=")) source = source.slice(1);
  if (source === "") throw new FormulaError("Empty formula", 0);
  const tokens = tokenize(source);
  return new Parser(tokens, source).parse();
}

export function tryParseFormula(input) {
  try {
    return { ast: parseFormula(input), error: null };
  } catch (err) {
    return { ast: null, error: err };
  }
}

export function walkAst(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  switch (node.t) {
    case "bin":
      walkAst(node.left, visit);
      walkAst(node.right, visit);
      break;
    case "un":
    case "pct":
    case "paren":
      walkAst(node.arg, visit);
      break;
    case "call":
      for (const arg of node.args) walkAst(arg, visit);
      break;
    case "array":
      for (const row of node.rows) for (const el of row) walkAst(el, visit);
      break;
    default:
      break;
  }
}

// Collect direct precedents. Ranges stay whole; the caller decides how to
// expand them. Named ranges are reported separately for resolution.
export function collectPrecedents(ast) {
  const refs = [];
  const ranges = [];
  const names = [];
  const calls = [];
  walkAst(ast, (node) => {
    if (node.t === "ref") refs.push(node);
    else if (node.t === "range") ranges.push(node);
    else if (node.t === "name") names.push(node);
    else if (node.t === "call") calls.push(node.name);
  });
  return { refs, ranges, names, calls };
}

export function cloneAst(ast) {
  return JSON.parse(JSON.stringify(ast));
}

const PRECEDENCE = {
  "=": 1, "<>": 1, "<": 1, "<=": 1, ">": 1, ">=": 1,
  "&": 2, "+": 3, "-": 3, "*": 4, "/": 4, "^": 5,
};

export function astToFormula(node, parentPrecedence = 0) {
  switch (node.t) {
    case "num":
      return formatFormulaNumber(node.value);
    case "str":
      return '"' + node.value.replace(/"/g, '""') + '"';
    case "bool":
      return node.value ? "TRUE" : "FALSE";
    case "error":
      return node.code;
    case "empty":
      return "";
    case "ref":
      return formatAddress(node, { sheet: node.sheet });
    case "range":
      return formatRange(node.range, { sheet: node.sheet });
    case "name":
      return (node.sheet ? quoteSheetName(node.sheet) + "!" : "") + node.name;
    case "array":
      return "{" + node.rows.map((row) => row.map((el) => astToFormula(el)).join(",")).join(";") + "}";
    case "call":
      return node.name + "(" + node.args.map((a) => astToFormula(a)).join(",") + ")";
    case "paren":
      return "(" + astToFormula(node.arg) + ")";
    case "pct":
      return astToFormula(node.arg, 7) + "%";
    case "un": {
      const inner = astToFormula(node.arg, 6);
      return node.op + inner;
    }
    case "bin": {
      const prec = PRECEDENCE[node.op] ?? 0;
      const left = astToFormula(node.left, prec);
      // ^ is right-associative, the rest left-associative.
      const right = astToFormula(node.right, node.op === "^" ? prec : prec + 1);
      const text = left + node.op + right;
      return prec < parentPrecedence ? "(" + text + ")" : text;
    }
    default:
      throw new FormulaError(`Cannot serialize AST node: ${node.t}`);
  }
}

function formatFormulaNumber(n) {
  if (Object.is(n, -0)) return "0";
  return String(n);
}

// Copy/fill shifting: relative parts move, absolute parts stay. Refs that
// fall off the sheet become #REF!. `onlySheet` limits shifting to refs that
// point at that sheet (null = unqualified refs only, i.e. same sheet).
export function shiftAstRefs(ast, dCol, dRow, { fromSheet = null } = {}) {
  const copy = cloneAst(ast);
  const applies = (sheet) => {
    if (fromSheet === null) return sheet === null || sheet === undefined;
    return sheet === null || sheet === undefined ||
      sheet.toLowerCase() === fromSheet.toLowerCase();
  };
  const transform = (node) => {
    if (node.t === "ref" && applies(node.sheet)) {
      const shifted = shiftAddress(node, dCol, dRow);
      if (!shifted) return { t: "error", code: "#REF!" };
      return { ...node, col: shifted.col, row: shifted.row };
    }
    if (node.t === "range" && applies(node.sheet)) {
      const shifted = shiftRange(node.range, dCol, dRow);
      if (!shifted) return { t: "error", code: "#REF!" };
      return { ...node, range: shifted };
    }
    if (node.t === "bin") return { ...node, left: transform(node.left), right: transform(node.right) };
    if (node.t === "un" || node.t === "pct" || node.t === "paren") {
      return { ...node, arg: transform(node.arg) };
    }
    if (node.t === "call") return { ...node, args: node.args.map(transform) };
    if (node.t === "array") {
      return { ...node, rows: node.rows.map((row) => row.map(transform)) };
    }
    return node;
  };
  return transform(copy);
}

// Insert/delete rows or columns on `sheet`: refs into that sheet move,
// refs into other sheets are untouched. Deleted refs become #REF!.
export function adjustAstForInsertDelete(ast, sheet, axis, index, delta, ownSheet) {
  const copy = cloneAst(ast);
  const applies = (refSheet) => {
    const target = refSheet ?? ownSheet;
    return target !== null && target !== undefined &&
      target.toLowerCase() === sheet.toLowerCase();
  };
  const transform = (node) => {
    if (node.t === "ref" && applies(node.sheet)) {
      const adjusted = adjustAddressForInsertDelete(node, axis, index, delta);
      if (!adjusted) return { t: "error", code: "#REF!" };
      return { ...node, col: adjusted.col, row: adjusted.row };
    }
    if (node.t === "range" && applies(node.sheet)) {
      const adjusted = adjustRangeForInsertDelete(node.range, axis, index, delta);
      if (!adjusted) return { t: "error", code: "#REF!" };
      return { ...node, range: adjusted };
    }
    if (node.t === "bin") return { ...node, left: transform(node.left), right: transform(node.right) };
    if (node.t === "un" || node.t === "pct" || node.t === "paren") {
      return { ...node, arg: transform(node.arg) };
    }
    if (node.t === "call") return { ...node, args: node.args.map(transform) };
    if (node.t === "array") {
      return { ...node, rows: node.rows.map((row) => row.map(transform)) };
    }
    return node;
  };
  return transform(copy);
}

export function renameSheetInAst(ast, oldName, newName) {
  const copy = cloneAst(ast);
  walkAst(copy, (node) => {
    if ((node.t === "ref" || node.t === "range" || node.t === "name") &&
        node.sheet && node.sheet.toLowerCase() === oldName.toLowerCase()) {
      node.sheet = newName;
      if (node.range) node.range.sheet = newName;
    }
  });
  return copy;
}

export function astUsesVolatile(ast) {
  let volatile = false;
  walkAst(ast, (node) => {
    if (node.t === "call" && ["RAND", "RANDBETWEEN", "NOW", "TODAY", "OFFSET", "INDIRECT"].includes(node.name)) {
      volatile = true;
    }
  });
  return volatile;
}

export function errorFromCode(code) {
  return new CellError(code);
}

export { MAX_COL, MAX_ROW };
