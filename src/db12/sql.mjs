import { QueryError } from "./errors.mjs";
import { clone, compareValues, getPath, stableStringify } from "./util.mjs";
import { createAggregator } from "./aggregations.mjs";
import { createWindowAssigner } from "./windows.mjs";
import { extractTimestamp } from "./time.mjs";

const KEYWORDS = new Set([
  "SELECT", "FROM", "WHERE", "GROUP", "BY", "HAVING", "ORDER", "LIMIT", "OFFSET",
  "AS", "AND", "OR", "NOT", "IN", "IS", "NULL", "LIKE", "BETWEEN", "CASE", "WHEN",
  "THEN", "ELSE", "END", "ASC", "DESC", "DISTINCT", "TRUE", "FALSE",
]);
export function tokenizeSql(sql) {
  const tokens = [];
  let i = 0;
  const push = (type, value, pos) => tokens.push({ type, value, pos });
  while (i < sql.length) {
    const ch = sql[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      if (end === -1) throw new QueryError("unterminated block comment", { pos: i });
      i = end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let j = i + 1;
      let value = "";
      while (j < sql.length) {
        if (sql[j] === quote) {
          if (sql[j + 1] === quote) {
            value += quote;
            j += 2;
            continue;
          }
          break;
        }
        if (sql[j] === "\\" && j + 1 < sql.length) {
          value += sql[j + 1];
          j += 2;
          continue;
        }
        value += sql[j];
        j++;
      }
      if (j >= sql.length) throw new QueryError("unterminated string literal", { pos: i });
      push(quote === "'" ? "string" : "ident", value, i);
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(sql[i + 1] ?? ""))) {
      let j = i;
      let seenDot = false;
      while (j < sql.length && (/[0-9]/.test(sql[j]) || sql[j] === ".")) {
        if (sql[j] === ".") {
          if (seenDot) break;
          seenDot = true;
        }
        j++;
      }
      if (sql[j] === "e" || sql[j] === "E") {
        let k = j + 1;
        if (sql[k] === "+" || sql[k] === "-") k++;
        while (k < sql.length && /[0-9]/.test(sql[k])) k++;
        j = k;
      }
      push("number", Number(sql.slice(i, j)), i);
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) j++;
      const word = sql.slice(i, j);
      const upper = word.toUpperCase();
      if (KEYWORDS.has(upper)) push("keyword", upper, i);
      else push("ident", word, i);
      i = j;
      continue;
    }
    const two = sql.slice(i, i + 2);
    if (["<=", ">=", "<>", "!=", "||"].includes(two)) {
      push("op", two, i);
      i += 2;
      continue;
    }
    if ("(),.*+-/%<>=;".includes(ch)) {
      push(ch === "(" || ch === ")" || ch === "," || ch === "." || ch === ";" ? "punct" : "op", ch, i);
      i++;
      continue;
    }
    throw new QueryError(`unexpected character '${ch}' in SQL`, { pos: i });
  }
  push("eof", null, sql.length);
  return tokens;
}
class Parser {
  constructor(tokens) {
    this.tokens = tokens;
    this.pos = 0;
  }
  peek() { return this.tokens[this.pos]; }
  next() { return this.tokens[this.pos++]; }
  atKeyword(word) {
    const t = this.peek();
    return t.type === "keyword" && t.value === word;
  }
  atPunct(value) {
    const t = this.peek();
    return t.type === "punct" && t.value === value;
  }
  atOp(value) {
    const t = this.peek();
    return t.type === "op" && t.value === value;
  }
  expectKeyword(word) {
    if (!this.atKeyword(word)) throw new QueryError(`expected ${word}, got ${this.peek().value}`, { pos: this.peek().pos });
    return this.next();
  }
  expectPunct(value) {
    if (!this.atPunct(value)) throw new QueryError(`expected '${value}', got ${this.peek().value}`, { pos: this.peek().pos });
    return this.next();
  }
  matchKeyword(word) {
    if (this.atKeyword(word)) {
      this.next();
      return true;
    }
    return false;
  }
  parseQuery() {
    this.expectKeyword("SELECT");
    const distinct = this.matchKeyword("DISTINCT");
    const select = this.parseSelectList();
    this.expectKeyword("FROM");
    const fromToken = this.next();
    if (fromToken.type !== "ident") throw new QueryError("expected stream name after FROM", { pos: fromToken.pos });
    const query = { type: "select", distinct, select, from: fromToken.value, where: null, groupBy: [], window: null, having: null, orderBy: [], limit: null, offset: 0 };
    if (this.matchKeyword("WHERE")) query.where = this.parseExpression();
    if (this.atKeyword("GROUP")) {
      this.next();
      this.expectKeyword("BY");
      this.parseGroupBy(query);
    }
    if (this.matchKeyword("HAVING")) query.having = this.parseExpression();
    if (this.atKeyword("ORDER")) {
      this.next();
      this.expectKeyword("BY");
      query.orderBy = this.parseOrderBy();
    }
    if (this.matchKeyword("LIMIT")) {
      const token = this.next();
      if (token.type !== "number") throw new QueryError("LIMIT requires a number");
      query.limit = token.value;
    }
    if (this.matchKeyword("OFFSET")) {
      const token = this.next();
      if (token.type !== "number") throw new QueryError("OFFSET requires a number");
      query.offset = token.value;
    }
    if (this.atPunct(";")) this.next();
    if (this.peek().type !== "eof") throw new QueryError(`unexpected trailing token ${this.peek().value}`, { pos: this.peek().pos });
    return query;
  }
  parseSelectList() {
    const items = [];
    for (;;) {
      if (this.atOp("*")) {
        this.next();
        items.push({ expr: { type: "star" }, alias: null });
      } else {
        const expr = this.parseExpression();
        let alias = null;
        if (this.matchKeyword("AS")) {
          const token = this.next();
          if (token.type !== "ident") throw new QueryError("expected alias after AS");
          alias = token.value;
        } else if (this.peek().type === "ident") {
          alias = this.next().value;
        }
        items.push({ expr, alias });
      }
      if (!this.atPunct(",")) break;
      this.next();
    }
    return items;
  }
  parseGroupBy(query) {
    for (;;) {
      const token = this.peek();
      if (token.type === "ident" && ["TUMBLE", "HOP", "SESSION", "TUMBLING", "SLIDING"].includes(token.value.toUpperCase())) {
        const name = this.next().value.toUpperCase();
        this.expectPunct("(");
        const args = [];
        for (;;) {
          const argToken = this.next();
          if (argToken.type === "number") args.push(argToken.value);
          else if (argToken.type === "ident") args.push(argToken.value);
          else throw new QueryError("window function arguments must be numbers or identifiers");
          if (this.atPunct(",")) {
            this.next();
            continue;
          }
          break;
        }
        this.expectPunct(")");
        query.window = { kind: name, args };
      } else {
        query.groupBy.push(this.parseExpression());
      }
      if (!this.atPunct(",")) break;
      this.next();
    }
  }
  parseOrderBy() {
    const items = [];
    for (;;) {
      const expr = this.parseExpression();
      let direction = "asc";
      if (this.matchKeyword("DESC")) direction = "desc";
      else this.matchKeyword("ASC");
      items.push({ expr, direction });
      if (!this.atPunct(",")) break;
      this.next();
    }
    return items;
  }
  parseExpression() { return this.parseOr(); }
  parseOr() {
    let left = this.parseAnd();
    while (this.matchKeyword("OR")) {
      const right = this.parseAnd();
      left = { type: "binary", op: "OR", left, right };
    }
    return left;
  }
  parseAnd() {
    let left = this.parseNot();
    while (this.matchKeyword("AND")) {
      const right = this.parseNot();
      left = { type: "binary", op: "AND", left, right };
    }
    return left;
  }
  parseNot() {
    if (this.matchKeyword("NOT")) return { type: "unary", op: "NOT", operand: this.parseNot() };
    return this.parseComparison();
  }
  parseComparison() {
    const left = this.parseAdditive();
    if (this.matchKeyword("IS")) {
      const negated = this.matchKeyword("NOT");
      this.expectKeyword("NULL");
      return { type: "isNull", operand: left, negated };
    }
    if (this.matchKeyword("IN")) {
      this.expectPunct("(");
      const values = [];
      for (;;) {
        values.push(this.parseExpression());
        if (!this.atPunct(",")) break;
        this.next();
      }
      this.expectPunct(")");
      return { type: "in", operand: left, values };
    }
    if (this.matchKeyword("LIKE")) {
      return { type: "like", operand: left, pattern: this.parseAdditive() };
    }
    if (this.matchKeyword("BETWEEN")) {
      const low = this.parseAdditive();
      this.expectKeyword("AND");
      const high = this.parseAdditive();
      return { type: "between", operand: left, low, high };
    }
    const token = this.peek();
    if (token.type === "op" && ["=", "<>", "!=", "<", "<=", ">", ">="].includes(token.value)) {
      this.next();
      const right = this.parseAdditive();
      return { type: "binary", op: token.value, left, right };
    }
    return left;
  }
  parseAdditive() {
    let left = this.parseMultiplicative();
    for (;;) {
      if (this.atOp("+") || this.atOp("-") || this.atOp("||")) {
        const op = this.next().value;
        const right = this.parseMultiplicative();
        left = { type: "binary", op, left, right };
      } else break;
    }
    return left;
  }
  parseMultiplicative() {
    let left = this.parseUnary();
    for (;;) {
      if (this.atOp("*") || this.atOp("/") || this.atOp("%")) {
        const op = this.next().value;
        const right = this.parseUnary();
        left = { type: "binary", op, left, right };
      } else break;
    }
    return left;
  }
  parseUnary() {
    if (this.atOp("-")) {
      this.next();
      return { type: "unary", op: "-", operand: this.parseUnary() };
    }
    if (this.atOp("+")) {
      this.next();
      return this.parseUnary();
    }
    return this.parsePrimary();
  }
  parsePrimary() {
    const token = this.peek();
    if (token.type === "number" || token.type === "string") {
      this.next();
      return { type: "literal", value: token.value };
    }
    if (this.atKeyword("TRUE")) { this.next(); return { type: "literal", value: true }; }
    if (this.atKeyword("FALSE")) { this.next(); return { type: "literal", value: false }; }
    if (this.atKeyword("NULL")) { this.next(); return { type: "literal", value: null }; }
    if (this.atKeyword("CASE")) return this.parseCase();
    if (this.atPunct("(")) {
      this.next();
      const expr = this.parseExpression();
      this.expectPunct(")");
      return expr;
    }
    if (token.type === "ident") {
      const name = this.next().value;
      if (this.atPunct("(")) {
        this.next();
        const args = [];
        let star = false;
        if (this.atOp("*")) {
          this.next();
          star = true;
        } else if (!this.atPunct(")")) {
          for (;;) {
            args.push(this.parseExpression());
            if (!this.atPunct(",")) break;
            this.next();
          }
        }
        this.expectPunct(")");
        return { type: "call", name: name.toUpperCase(), args, star };
      }
      let path = name;
      while (this.atPunct(".")) {
        this.next();
        const part = this.next();
        if (part.type !== "ident") throw new QueryError("expected field name after '.'");
        path += `.${part.value}`;
      }
      return { type: "column", name: path };
    }
    throw new QueryError(`unexpected token ${token.value}`, { pos: token.pos });
  }
  parseCase() {
    this.expectKeyword("CASE");
    const branches = [];
    let elseExpr = { type: "literal", value: null };
    while (this.matchKeyword("WHEN")) {
      const condition = this.parseExpression();
      this.expectKeyword("THEN");
      const value = this.parseExpression();
      branches.push({ condition, value });
    }
    if (this.matchKeyword("ELSE")) elseExpr = this.parseExpression();
    this.expectKeyword("END");
    if (branches.length === 0) throw new QueryError("CASE requires at least one WHEN");
    return { type: "case", branches, else: elseExpr };
  }
}
export function parseSql(sql) {
  if (typeof sql !== "string" || sql.trim().length === 0) throw new QueryError("SQL must be a non-empty string");
  return new Parser(tokenizeSql(sql)).parseQuery();
}
const AGGREGATE_NAMES = new Set(["COUNT", "SUM", "AVG", "MIN", "MAX", "STDDEV", "VARIANCE", "FIRST", "LAST", "COLLECT"]);
export function isAggregateCall(expr) {
  return expr && expr.type === "call" && AGGREGATE_NAMES.has(expr.name);
}
export function containsAggregate(expr) {
  if (!expr || typeof expr !== "object") return false;
  if (isAggregateCall(expr)) return true;
  for (const value of Object.values(expr)) {
    if (Array.isArray(value)) {
      if (value.some((item) => containsAggregate(item))) return true;
    } else if (value && typeof value === "object" && containsAggregate(value)) return true;
  }
  return false;
}
function truthy(value) {
  return value === true;
}
export function evaluateExpression(expr, row, context = {}) {
  switch (expr.type) {
    case "literal": return expr.value;
    case "column": {
      if (context.columns && Object.prototype.hasOwnProperty.call(context.columns, expr.name)) {
        return context.columns[expr.name];
      }
      const value = getPath(row, expr.name);
      return value === undefined ? null : value;
    }
    case "star": return row;
    case "unary": {
      const value = evaluateExpression(expr.operand, row, context);
      if (expr.op === "NOT") return value === null ? null : !truthy(value);
      if (expr.op === "-") return value === null ? null : -value;
      throw new QueryError(`unknown unary operator ${expr.op}`);
    }
    case "binary": return evaluateBinary(expr, row, context);
    case "isNull": {
      const value = evaluateExpression(expr.operand, row, context);
      const isNull = value === null || value === undefined;
      return expr.negated ? !isNull : isNull;
    }
    case "in": {
      const value = evaluateExpression(expr.operand, row, context);
      return expr.values.some((candidate) => evaluateExpression(candidate, row, context) === value);
    }
    case "like": {
      const value = evaluateExpression(expr.operand, row, context);
      const pattern = evaluateExpression(expr.pattern, row, context);
      if (value === null || pattern === null) return null;
      const regex = new RegExp(`^${String(pattern).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".")}$`);
      return regex.test(String(value));
    }
    case "between": {
      const value = evaluateExpression(expr.operand, row, context);
      const low = evaluateExpression(expr.low, row, context);
      const high = evaluateExpression(expr.high, row, context);
      if (value === null || low === null || high === null) return null;
      return compareValues(value, low) >= 0 && compareValues(value, high) <= 0;
    }
    case "case": {
      for (const branch of expr.branches) {
        if (truthy(evaluateExpression(branch.condition, row, context))) {
          return evaluateExpression(branch.value, row, context);
        }
      }
      return evaluateExpression(expr.else, row, context);
    }
    case "call": return evaluateScalarCall(expr, row, context);
    default: throw new QueryError(`cannot evaluate expression type ${expr.type}`);
  }
}
function evaluateBinary(expr, row, context) {
  if (expr.op === "AND") {
    const left = evaluateExpression(expr.left, row, context);
    if (left === false) return false;
    const right = evaluateExpression(expr.right, row, context);
    if (right === false) return false;
    if (left === null || right === null) return null;
    return truthy(left) && truthy(right);
  }
  if (expr.op === "OR") {
    const left = evaluateExpression(expr.left, row, context);
    if (left === true) return true;
    const right = evaluateExpression(expr.right, row, context);
    if (right === true) return true;
    if (left === null || right === null) return null;
    return false;
  }
  const left = evaluateExpression(expr.left, row, context);
  const right = evaluateExpression(expr.right, row, context);
  if (left === null || right === null) return null;
  switch (expr.op) {
    case "+": return left + right;
    case "-": return left - right;
    case "*": return left * right;
    case "/": return right === 0 ? null : left / right;
    case "%": return right === 0 ? null : left % right;
    case "||": return String(left) + String(right);
    case "=": return left === right;
    case "<>": case "!=": return left !== right;
    case "<": return compareValues(left, right) < 0;
    case "<=": return compareValues(left, right) <= 0;
    case ">": return compareValues(left, right) > 0;
    case ">=": return compareValues(left, right) >= 0;
    default: throw new QueryError(`unknown binary operator ${expr.op}`);
  }
}
function evaluateScalarCall(expr, row, context) {
  const args = expr.args.map((arg) => evaluateExpression(arg, row, context));
  switch (expr.name) {
    case "ABS": return args[0] === null ? null : Math.abs(args[0]);
    case "CEIL": case "CEILING": return args[0] === null ? null : Math.ceil(args[0]);
    case "FLOOR": return args[0] === null ? null : Math.floor(args[0]);
    case "ROUND": return args[0] === null ? null : Math.round(args[0] * 10 ** (args[1] ?? 0)) / 10 ** (args[1] ?? 0);
    case "SQRT": return args[0] === null || args[0] < 0 ? null : Math.sqrt(args[0]);
    case "POWER": case "POW": return Math.pow(args[0], args[1]);
    case "LENGTH": case "LEN": return args[0] === null ? null : String(args[0]).length;
    case "UPPER": return args[0] === null ? null : String(args[0]).toUpperCase();
    case "LOWER": return args[0] === null ? null : String(args[0]).toLowerCase();
    case "TRIM": return args[0] === null ? null : String(args[0]).trim();
    case "COALESCE": {
      for (const arg of args) if (arg !== null && arg !== undefined) return arg;
      return null;
    }
    case "NULLIF": return args[0] === args[1] ? null : args[0];
    case "CONCAT": return args.map((a) => (a === null ? "" : String(a))).join("");
    case "SUBSTRING": case "SUBSTR": {
      if (args[0] === null) return null;
      const start = Math.max(0, (args[1] ?? 1) - 1);
      return args[2] === undefined ? String(args[0]).slice(start) : String(args[0]).slice(start, start + args[2]);
    }
    case "WINDOW_START": return context.window ? context.window.start : null;
    case "WINDOW_END": return context.window ? context.window.end : null;
    default:
      if (AGGREGATE_NAMES.has(expr.name)) throw new QueryError(`aggregate ${expr.name} used outside aggregation context`);
      throw new QueryError(`unknown function ${expr.name}`);
  }
}
function aggregateSpecFor(call) {
  const field = call.star ? undefined : call.args[0]?.type === "column" ? call.args[0].name : undefined;
  const kind = call.name.toLowerCase();
  return { kind, field };
}
function defaultAlias(expr) {
  if (expr.type === "column") return expr.name.split(".").pop();
  if (expr.type === "call") return expr.name.toLowerCase();
  return "expr";
}
export class CompiledQuery {
  constructor(sql) {
    this.sql = sql;
    this.ast = parseSql(sql);
  }
  get from() { return this.ast.from; }
  get isAggregating() {
    return this.ast.groupBy.length > 0 || this.ast.window !== null || this.ast.select.some((item) => containsAggregate(item.expr));
  }
  windowAssigner() {
    const win = this.ast.window;
    if (!win) return null;
    const numericArgs = win.args.filter((a) => typeof a === "number");
    if (win.kind === "TUMBLE" || win.kind === "TUMBLING") return createWindowAssigner({ kind: "tumbling", size: numericArgs[0] });
    if (win.kind === "HOP" || win.kind === "SLIDING") return createWindowAssigner({ kind: "sliding", size: numericArgs[1] ?? numericArgs[0], slide: numericArgs[0] });
    if (win.kind === "SESSION") return createWindowAssigner({ kind: "session", gap: numericArgs[0] });
    throw new QueryError(`unknown window function ${win.kind}`);
  }
  matches(event) {
    if (!this.ast.where) return true;
    return truthy(evaluateExpression(this.ast.where, event));
  }
  project(event, context = {}) {
    const out = {};
    for (const item of this.ast.select) {
      if (item.expr.type === "star") {
        Object.assign(out, clone(event));
        continue;
      }
      const alias = item.alias ?? defaultAlias(item.expr);
      out[alias] = evaluateExpression(item.expr, event, context);
    }
    return out;
  }
  execute(events, options = {}) {
    const filtered = events.filter((event) => this.matches(event));
    let rows;
    if (this.isAggregating) rows = this._executeAggregating(filtered, options);
    else rows = filtered.map((event) => this.project(event));
    if (this.ast.distinct) {
      const seen = new Set();
      rows = rows.filter((row) => {
        const key = stableStringify(row);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    if (this.ast.orderBy.length > 0) {
      rows = [...rows].sort((a, b) => {
        for (const item of this.ast.orderBy) {
          const cmp = compareValues(evaluateExpression(item.expr, a), evaluateExpression(item.expr, b));
          if (cmp !== 0) return item.direction === "desc" ? -cmp : cmp;
        }
        return 0;
      });
    }
    if (this.ast.offset > 0) rows = rows.slice(this.ast.offset);
    if (this.ast.limit !== null) rows = rows.slice(0, this.ast.limit);
    return rows;
  }
  _executeAggregating(events, options) {
    const assigner = this.windowAssigner();
    const timestampExtractor = options.timestampExtractor;
    const groups = new Map();
    const aggregateItems = this.ast.select.filter((item) => containsAggregate(item.expr));
    const plainItems = this.ast.select.filter((item) => !containsAggregate(item.expr) && item.expr.type !== "star");
    for (const event of events) {
      const ts = assigner ? extractTimestamp(event, timestampExtractor) : 0;
      const windows = assigner ? assigner.assignWindows(ts, event) : [null];
      const groupValues = this.ast.groupBy.map((expr) => evaluateExpression(expr, event));
      for (const window of windows) {
        const key = stableStringify({ groupValues, window: window ? [window.start, window.end] : null });
        if (!groups.has(key)) {
          const aggregators = new Map();
          for (const item of aggregateItems) {
            const alias = item.alias ?? defaultAlias(item.expr);
            aggregators.set(alias, { item, agg: createAggregator(aggregateSpecFor(item.expr)), acc: null });
            aggregators.get(alias).acc = aggregators.get(alias).agg.create();
          }
          groups.set(key, { groupValues, window, firstEvent: event, aggregators, count: 0 });
        }
        const group = groups.get(key);
        group.count++;
        for (const entry of group.aggregators.values()) {
          entry.acc = entry.agg.add(entry.acc, event, ts);
        }
      }
    }
    if (groups.size === 0 && this.ast.groupBy.length === 0 && !assigner) {
      const aggregators = new Map();
      for (const item of aggregateItems) {
        const alias = item.alias ?? defaultAlias(item.expr);
        const agg = createAggregator(aggregateSpecFor(item.expr));
        aggregators.set(alias, { item, agg, acc: agg.create() });
      }
      groups.set("__empty__", { groupValues: [], window: null, firstEvent: {}, aggregators, count: 0 });
    }
    const rows = [];
    for (const group of groups.values()) {
      const row = {};
      const columns = {};
      this.ast.groupBy.forEach((expr, idx) => {
        if (expr.type === "column") columns[expr.name] = group.groupValues[idx];
      });
      for (const item of plainItems) {
        const alias = item.alias ?? defaultAlias(item.expr);
        row[alias] = evaluateExpression(item.expr, group.firstEvent, { window: group.window, columns });
      }
      for (const [alias, entry] of group.aggregators) row[alias] = entry.agg.result(entry.acc);
      if (group.window && !("window_start" in row)) {
        row.window_start = group.window.start;
        row.window_end = group.window.end;
      }
      if (this.ast.having && !truthy(evaluateExpression(this.ast.having, row))) continue;
      rows.push(row);
    }
    rows.sort((a, b) => compareValues(a.window_start ?? 0, b.window_start ?? 0));
    return rows;
  }
  describe() {
    return {
      sql: this.sql,
      from: this.ast.from,
      aggregating: this.isAggregating,
      groupBy: this.ast.groupBy.length,
      window: this.ast.window,
      hasWhere: this.ast.where !== null,
      hasHaving: this.ast.having !== null,
    };
  }
}
export function compileQuery(sql) {
  return new CompiledQuery(sql);
}
export function executeSql(sql, events, options) {
  return compileQuery(sql).execute(events, options);
}
