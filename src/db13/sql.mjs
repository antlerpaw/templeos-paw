import { ParseError } from "./types.mjs";
const KEYWORDS = new Set(["SELECT","FROM","WHERE","INSERT","INTO","VALUES","UPDATE","SET","DELETE","CREATE","TABLE","DROP","INDEX","UNIQUE","PRIMARY","KEY","NOT","NULL","AND","OR","IS","IN","BETWEEN","LIKE","ORDER","BY","GROUP","HAVING","LIMIT","OFFSET","JOIN","LEFT","RIGHT","INNER","OUTER","ON","AS","DISTINCT","BEGIN","COMMIT","ROLLBACK","TRANSACTION","CHECKPOINT","VACUUM","ANALYZE","EXPLAIN","DEFAULT","REFERENCES","CHECK","ASC","DESC","HASH","BTREE","USING","IF","EXISTS","SAVEPOINT","TO","RELEASE","TRUE","FALSE"]);
export function tokenize(sql) {
  const tokens = [];
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === "-" && sql[i + 1] === "-") { while (i < n && sql[i] !== "\n") i++; continue; }
    if (ch === "/" && sql[i + 1] === "*") { const end = sql.indexOf("*/", i + 2); if (end < 0) throw new ParseError("unterminated comment", i); i = end + 2; continue; }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let j = i + 1;
      let value = "";
      while (j < n) {
        if (sql[j] === quote) {
          if (sql[j + 1] === quote) { value += quote; j += 2; continue; }
          break;
        }
        if (sql[j] === "\\" && j + 1 < n) { value += sql[j + 1]; j += 2; continue; }
        value += sql[j++];
      }
      if (j >= n) throw new ParseError("unterminated string", i);
      tokens.push({ type: quote === "'" ? "string" : "ident", value, pos: i });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(sql[i + 1] || ""))) {
      let j = i;
      let dot = false;
      while (j < n && (/[0-9]/.test(sql[j]) || sql[j] === ".")) { if (sql[j] === ".") { if (dot) break; dot = true; } j++; }
      if (j < n && (sql[j] === "e" || sql[j] === "E")) {
        let k = j + 1;
        if (sql[k] === "+" || sql[k] === "-") k++;
        if (/[0-9]/.test(sql[k] || "")) { while (k < n && /[0-9]/.test(sql[k])) k++; j = k; dot = true; }
      }
      tokens.push({ type: "number", value: dot ? parseFloat(sql.slice(i, j)) : parseInt(sql.slice(i, j), 10), pos: i });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_$]/.test(sql[j])) j++;
      const word = sql.slice(i, j);
      const upper = word.toUpperCase();
      tokens.push(KEYWORDS.has(upper) ? { type: "keyword", value: upper, pos: i } : { type: "ident", value: word, pos: i });
      i = j;
      continue;
    }
    const two = sql.slice(i, i + 2);
    if (["<=", ">=", "!=", "<>", "=="].includes(two)) { tokens.push({ type: "op", value: two, pos: i }); i += 2; continue; }
    if ("(),.;=<>+-*/%?".includes(ch)) { tokens.push({ type: ch === "?" ? "param" : "op", value: ch, pos: i }); i++; continue; }
    throw new ParseError(`unexpected character '${ch}'`, i);
  }
  tokens.push({ type: "eof", value: null, pos: n });
  return tokens;
}
export class Parser {
  constructor(sql, params = []) {
    this.sql = sql;
    this.tokens = tokenize(sql);
    this.pos = 0;
    this.params = params;
    this.paramIndex = 0;
  }
  peek() { return this.tokens[this.pos]; }
  next() { return this.tokens[this.pos++]; }
  isKeyword(kw) { const t = this.peek(); return t.type === "keyword" && t.value === kw; }
  acceptKeyword(kw) { if (this.isKeyword(kw)) { this.pos++; return true; } return false; }
  expectKeyword(kw) { if (!this.acceptKeyword(kw)) throw new ParseError(`expected ${kw}, got ${this.describe(this.peek())}`, this.peek().pos); }
  isOp(op) { const t = this.peek(); return t.type === "op" && t.value === op; }
  acceptOp(op) { if (this.isOp(op)) { this.pos++; return true; } return false; }
  expectOp(op) { if (!this.acceptOp(op)) throw new ParseError(`expected '${op}', got ${this.describe(this.peek())}`, this.peek().pos); }
  describe(t) { return t.type === "eof" ? "end of input" : `'${t.value}'`; }
  expectIdent() {
    const t = this.next();
    if (t.type === "ident") return t.value;
    if (t.type === "keyword" && ["HASH", "BTREE"].includes(t.value)) return t.value.toLowerCase();
    throw new ParseError(`expected identifier, got ${this.describe(t)}`, t.pos);
  }
  parseStatement() {
    let explain = false;
    if (this.acceptKeyword("EXPLAIN")) explain = true;
    let stmt;
    if (this.isKeyword("SELECT")) stmt = this.parseSelect();
    else if (this.isKeyword("INSERT")) stmt = this.parseInsert();
    else if (this.isKeyword("UPDATE")) stmt = this.parseUpdate();
    else if (this.isKeyword("DELETE")) stmt = this.parseDelete();
    else if (this.isKeyword("CREATE")) stmt = this.parseCreate();
    else if (this.isKeyword("DROP")) stmt = this.parseDrop();
    else if (this.isKeyword("BEGIN")) { this.next(); this.acceptKeyword("TRANSACTION"); stmt = { kind: "begin" }; }
    else if (this.isKeyword("COMMIT")) { this.next(); stmt = { kind: "commit" }; }
    else if (this.isKeyword("ROLLBACK")) {
      this.next();
      if (this.acceptKeyword("TO")) { this.acceptKeyword("SAVEPOINT"); stmt = { kind: "rollbackTo", name: this.expectIdent() }; }
      else stmt = { kind: "rollback" };
    }
    else if (this.isKeyword("SAVEPOINT")) { this.next(); stmt = { kind: "savepoint", name: this.expectIdent() }; }
    else if (this.isKeyword("RELEASE")) { this.next(); this.acceptKeyword("SAVEPOINT"); stmt = { kind: "releaseSavepoint", name: this.expectIdent() }; }
    else if (this.isKeyword("CHECKPOINT")) { this.next(); stmt = { kind: "checkpoint" }; }
    else if (this.isKeyword("VACUUM")) { this.next(); stmt = { kind: "vacuum", table: this.peek().type === "ident" ? this.next().value : null }; }
    else if (this.isKeyword("ANALYZE")) { this.next(); stmt = { kind: "analyze", table: this.peek().type === "ident" ? this.next().value : null }; }
    else throw new ParseError(`unexpected ${this.describe(this.peek())}`, this.peek().pos);
    this.acceptOp(";");
    if (this.peek().type !== "eof") throw new ParseError(`trailing input ${this.describe(this.peek())}`, this.peek().pos);
    if (explain) return { kind: "explain", statement: stmt };
    return stmt;
  }
  parseSelect() {
    this.expectKeyword("SELECT");
    const distinct = this.acceptKeyword("DISTINCT");
    const projections = [];
    do {
      if (this.acceptOp("*")) { projections.push({ kind: "star" }); continue; }
      const expr = this.parseExpr();
      let alias = null;
      if (this.acceptKeyword("AS")) alias = this.expectIdent();
      else if (this.peek().type === "ident") alias = this.next().value;
      projections.push({ kind: "expr", expr, alias });
    } while (this.acceptOp(","));
    this.expectKeyword("FROM");
    const from = this.parseTableRef();
    const joins = [];
    while (true) {
      let joinType = null;
      if (this.acceptKeyword("JOIN") || (this.acceptKeyword("INNER") && this.acceptKeyword("JOIN"))) joinType = "inner";
      else if (this.acceptKeyword("LEFT")) { this.acceptKeyword("OUTER"); this.expectKeyword("JOIN"); joinType = "left"; }
      else if (this.acceptKeyword("RIGHT")) { this.acceptKeyword("OUTER"); this.expectKeyword("JOIN"); joinType = "right"; }
      else break;
      const table = this.parseTableRef();
      this.expectKeyword("ON");
      const on = this.parseExpr();
      joins.push({ joinType, table, on });
    }
    let where = null;
    if (this.acceptKeyword("WHERE")) where = this.parseExpr();
    const groupBy = [];
    if (this.acceptKeyword("GROUP")) {
      this.expectKeyword("BY");
      do { groupBy.push(this.parseExpr()); } while (this.acceptOp(","));
    }
    let having = null;
    if (this.acceptKeyword("HAVING")) having = this.parseExpr();
    const orderBy = [];
    if (this.acceptKeyword("ORDER")) {
      this.expectKeyword("BY");
      do {
        const expr = this.parseExpr();
        let dir = "asc";
        if (this.acceptKeyword("DESC")) dir = "desc"; else this.acceptKeyword("ASC");
        orderBy.push({ expr, dir });
      } while (this.acceptOp(","));
    }
    let limit = null;
    let offset = 0;
    if (this.acceptKeyword("LIMIT")) {
      const t = this.next();
      if (t.type !== "number" || !Number.isInteger(t.value) || t.value < 0) throw new ParseError("LIMIT needs non-negative integer", t.pos);
      limit = t.value;
    }
    if (this.acceptKeyword("OFFSET")) {
      const t = this.next();
      if (t.type !== "number" || !Number.isInteger(t.value) || t.value < 0) throw new ParseError("OFFSET needs non-negative integer", t.pos);
      offset = t.value;
    }
    return { kind: "select", distinct, projections, from, joins, where, groupBy, having, orderBy, limit, offset };
  }
  parseTableRef() {
    const name = this.expectIdent();
    let alias = null;
    if (this.acceptKeyword("AS")) alias = this.expectIdent();
    else if (this.peek().type === "ident") alias = this.next().value;
    return { name, alias: alias || name };
  }
  parseInsert() {
    this.expectKeyword("INSERT");
    this.expectKeyword("INTO");
    const table = this.expectIdent();
    let columns = null;
    if (this.acceptOp("(")) {
      columns = [];
      do { columns.push(this.expectIdent()); } while (this.acceptOp(","));
      this.expectOp(")");
    }
    this.expectKeyword("VALUES");
    const rows = [];
    do {
      this.expectOp("(");
      const values = [];
      if (!this.isOp(")")) do { values.push(this.parseExpr()); } while (this.acceptOp(","));
      this.expectOp(")");
      rows.push(values);
    } while (this.acceptOp(","));
    return { kind: "insert", table, columns, rows };
  }
  parseUpdate() {
    this.expectKeyword("UPDATE");
    const table = this.expectIdent();
    this.expectKeyword("SET");
    const assignments = [];
    do {
      const column = this.expectIdent();
      this.expectOp("=");
      assignments.push({ column, expr: this.parseExpr() });
    } while (this.acceptOp(","));
    let where = null;
    if (this.acceptKeyword("WHERE")) where = this.parseExpr();
    return { kind: "update", table, assignments, where };
  }
  parseDelete() {
    this.expectKeyword("DELETE");
    this.expectKeyword("FROM");
    const table = this.expectIdent();
    let where = null;
    if (this.acceptKeyword("WHERE")) where = this.parseExpr();
    return { kind: "delete", table, where };
  }
  parseCreate() {
    this.expectKeyword("CREATE");
    const unique = this.acceptKeyword("UNIQUE");
    if (this.acceptKeyword("INDEX")) {
      const name = this.expectIdent();
      this.expectKeyword("ON");
      const table = this.expectIdent();
      let kind = "btree";
      if (this.acceptKeyword("USING")) {
        if (this.acceptKeyword("HASH")) kind = "hash";
        else if (this.acceptKeyword("BTREE")) kind = "btree";
        else throw new ParseError("index kind must be HASH or BTREE", this.peek().pos);
      }
      this.expectOp("(");
      const column = this.expectIdent();
      this.expectOp(")");
      return { kind: "createIndex", name, table, column, indexKind: kind, unique };
    }
    if (unique) throw new ParseError("UNIQUE only valid for INDEX here", this.peek().pos);
    this.expectKeyword("TABLE");
    let ifNotExists = false;
    if (this.acceptKeyword("IF")) { this.expectKeyword("NOT"); this.expectKeyword("EXISTS"); ifNotExists = true; }
    const name = this.expectIdent();
    this.expectOp("(");
    const columns = [];
    const tableConstraints = [];
    do {
      if (this.isKeyword("PRIMARY")) {
        this.next(); this.expectKeyword("KEY"); this.expectOp("(");
        const cols = [];
        do { cols.push(this.expectIdent()); } while (this.acceptOp(","));
        this.expectOp(")");
        tableConstraints.push({ kind: "primaryKey", columns: cols });
        continue;
      }
      if (this.isKeyword("UNIQUE")) {
        this.next(); this.expectOp("(");
        const cols = [];
        do { cols.push(this.expectIdent()); } while (this.acceptOp(","));
        this.expectOp(")");
        tableConstraints.push({ kind: "unique", columns: cols });
        continue;
      }
      if (this.isKeyword("CHECK")) {
        this.next(); this.expectOp("(");
        const expr = this.parseExpr();
        this.expectOp(")");
        tableConstraints.push({ kind: "check", expr });
        continue;
      }
      const colName = this.expectIdent();
      const typeTok = this.next();
      if (typeTok.type !== "ident" && typeTok.type !== "keyword") throw new ParseError(`expected type for column ${colName}`, typeTok.pos);
      const col = { name: colName, type: String(typeTok.value).toUpperCase(), primaryKey: false, unique: false, notNull: false, default: undefined, references: null, check: null };
      if (this.acceptOp("(")) { const n = this.next(); if (n.type !== "number") throw new ParseError("type size must be number", n.pos); this.expectOp(")"); }
      let more = true;
      while (more) {
        if (this.acceptKeyword("PRIMARY")) { this.expectKeyword("KEY"); col.primaryKey = true; col.notNull = true; }
        else if (this.acceptKeyword("UNIQUE")) col.unique = true;
        else if (this.acceptKeyword("NOT")) { this.expectKeyword("NULL"); col.notNull = true; }
        else if (this.acceptKeyword("NULL")) col.notNull = false;
        else if (this.acceptKeyword("DEFAULT")) col.default = this.parsePrimary();
        else if (this.acceptKeyword("REFERENCES")) {
          const refTable = this.expectIdent();
          this.expectOp("(");
          const refColumn = this.expectIdent();
          this.expectOp(")");
          col.references = { table: refTable, column: refColumn };
        }
        else if (this.acceptKeyword("CHECK")) { this.expectOp("("); col.check = this.parseExpr(); this.expectOp(")"); }
        else more = false;
      }
      columns.push(col);
    } while (this.acceptOp(","));
    this.expectOp(")");
    return { kind: "createTable", name, columns, tableConstraints, ifNotExists };
  }
  parseDrop() {
    this.expectKeyword("DROP");
    if (this.acceptKeyword("TABLE")) {
      let ifExists = false;
      if (this.acceptKeyword("IF")) { this.expectKeyword("EXISTS"); ifExists = true; }
      return { kind: "dropTable", name: this.expectIdent(), ifExists };
    }
    if (this.acceptKeyword("INDEX")) {
      let ifExists = false;
      if (this.acceptKeyword("IF")) { this.expectKeyword("EXISTS"); ifExists = true; }
      return { kind: "dropIndex", name: this.expectIdent(), ifExists };
    }
    throw new ParseError("DROP TABLE or DROP INDEX expected", this.peek().pos);
  }
  parseExpr() { return this.parseOr(); }
  parseOr() {
    let left = this.parseAnd();
    while (this.acceptKeyword("OR")) left = { kind: "or", left, right: this.parseAnd() };
    return left;
  }
  parseAnd() {
    let left = this.parseNot();
    while (this.acceptKeyword("AND")) left = { kind: "and", left, right: this.parseNot() };
    return left;
  }
  parseNot() {
    if (this.acceptKeyword("NOT")) return { kind: "not", expr: this.parseNot() };
    return this.parseComparison();
  }
  parseComparison() {
    let left = this.parseAdditive();
    while (true) {
      if (this.acceptKeyword("IS")) {
        const negated = this.acceptKeyword("NOT");
        this.expectKeyword("NULL");
        left = { kind: "isNull", expr: left, negated };
        continue;
      }
      let negated = false;
      if (this.isKeyword("NOT")) {
        const save = this.pos;
        this.next();
        if (this.isKeyword("IN") || this.isKeyword("BETWEEN") || this.isKeyword("LIKE")) negated = true;
        else { this.pos = save; break; }
      }
      if (this.acceptKeyword("IN")) {
        this.expectOp("(");
        const list = [];
        if (!this.isOp(")")) do { list.push(this.parseExpr()); } while (this.acceptOp(","));
        this.expectOp(")");
        left = { kind: "in", expr: left, list, negated };
        continue;
      }
      if (this.acceptKeyword("BETWEEN")) {
        const lo = this.parseAdditive();
        this.expectKeyword("AND");
        const hi = this.parseAdditive();
        left = { kind: "between", expr: left, lo, hi, negated };
        continue;
      }
      if (this.acceptKeyword("LIKE")) {
        left = { kind: "like", expr: left, pattern: this.parseAdditive(), negated };
        continue;
      }
      if (negated) throw new ParseError("NOT must precede IN/BETWEEN/LIKE here", this.peek().pos);
      const t = this.peek();
      if (t.type === "op" && ["=", "==", "!=", "<>", "<", "<=", ">", ">="].includes(t.value)) {
        this.next();
        left = { kind: "compare", op: t.value, left, right: this.parseAdditive() };
        continue;
      }
      break;
    }
    return left;
  }
  parseAdditive() {
    let left = this.parseMultiplicative();
    while (this.isOp("+") || this.isOp("-")) {
      const op = this.next().value;
      left = { kind: "arith", op, left, right: this.parseMultiplicative() };
    }
    return left;
  }
  parseMultiplicative() {
    let left = this.parseUnary();
    while (this.isOp("*") || this.isOp("/") || this.isOp("%")) {
      const op = this.next().value;
      left = { kind: "arith", op, left, right: this.parseUnary() };
    }
    return left;
  }
  parseUnary() {
    if (this.acceptOp("-")) return { kind: "neg", expr: this.parseUnary() };
    if (this.acceptOp("+")) return this.parseUnary();
    return this.parsePrimary();
  }
  parsePrimary() {
    const t = this.next();
    if (t.type === "number" || t.type === "string") return { kind: "literal", value: t.value };
    if (t.type === "param") {
      if (this.paramIndex >= this.params.length) throw new ParseError("not enough parameters", t.pos);
      return { kind: "literal", value: this.params[this.paramIndex++] };
    }
    if (t.type === "keyword") {
      if (t.value === "NULL") return { kind: "literal", value: null };
      if (t.value === "TRUE") return { kind: "literal", value: true };
      if (t.value === "FALSE") return { kind: "literal", value: false };
      throw new ParseError(`unexpected keyword ${t.value}`, t.pos);
    }
    if (t.type === "op" && t.value === "(") {
      const expr = this.parseExpr();
      this.expectOp(")");
      return expr;
    }
    if (t.type === "ident") {
      if (this.acceptOp("(")) {
        const args = [];
        let star = false;
        const distinct = this.acceptKeyword("DISTINCT");
        if (this.acceptOp("*")) star = true;
        else if (!this.isOp(")")) do { args.push(this.parseExpr()); } while (this.acceptOp(","));
        this.expectOp(")");
        return { kind: "call", name: t.value.toUpperCase(), args, star, distinct };
      }
      if (this.acceptOp(".")) {
        if (this.acceptOp("*")) return { kind: "qualifiedStar", table: t.value };
        const col = this.expectIdent();
        return { kind: "column", table: t.value, name: col };
      }
      return { kind: "column", table: null, name: t.value };
    }
    throw new ParseError(`unexpected ${this.describe(t)}`, t.pos);
  }
}
export function parseSql(sql, params = []) { return new Parser(sql, params).parseStatement(); }
export const AGGREGATES = new Set(["COUNT", "SUM", "AVG", "MIN", "MAX"]);
export function exprContainsAggregate(expr) {
  if (!expr || typeof expr !== "object") return false;
  if (expr.kind === "call" && AGGREGATES.has(expr.name)) return true;
  for (const v of Object.values(expr)) {
    if (Array.isArray(v)) { if (v.some(exprContainsAggregate)) return true; }
    else if (v && typeof v === "object" && exprContainsAggregate(v)) return true;
  }
  return false;
}
export function collectColumns(expr, out = []) {
  if (!expr || typeof expr !== "object") return out;
  if (expr.kind === "column") out.push(expr);
  for (const v of Object.values(expr)) {
    if (Array.isArray(v)) for (const item of v) collectColumns(item, out);
    else if (v && typeof v === "object") collectColumns(v, out);
  }
  return out;
}
export function exprToString(expr) {
  if (!expr) return "";
  switch (expr.kind) {
    case "literal": return expr.value === null ? "NULL" : typeof expr.value === "string" ? `'${expr.value}'` : String(expr.value);
    case "column": return expr.table ? `${expr.table}.${expr.name}` : expr.name;
    case "compare": return `${exprToString(expr.left)} ${expr.op} ${exprToString(expr.right)}`;
    case "and": return `(${exprToString(expr.left)} AND ${exprToString(expr.right)})`;
    case "or": return `(${exprToString(expr.left)} OR ${exprToString(expr.right)})`;
    case "not": return `(NOT ${exprToString(expr.expr)})`;
    case "arith": return `(${exprToString(expr.left)} ${expr.op} ${exprToString(expr.right)})`;
    case "neg": return `(-${exprToString(expr.expr)})`;
    case "isNull": return `${exprToString(expr.expr)} IS ${expr.negated ? "NOT " : ""}NULL`;
    case "in": return `${exprToString(expr.expr)} ${expr.negated ? "NOT " : ""}IN (${expr.list.map(exprToString).join(", ")})`;
    case "between": return `${exprToString(expr.expr)} ${expr.negated ? "NOT " : ""}BETWEEN ${exprToString(expr.lo)} AND ${exprToString(expr.hi)}`;
    case "like": return `${exprToString(expr.expr)} ${expr.negated ? "NOT " : ""}LIKE ${exprToString(expr.pattern)}`;
    case "call": return `${expr.name}(${expr.star ? "*" : expr.args.map(exprToString).join(", ")})`;
    default: return expr.kind;
  }
}
