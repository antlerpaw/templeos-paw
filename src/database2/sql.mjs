import { ParseError } from "./util.mjs";

export const KEYWORDS = new Set([
  "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET",
  "DELETE", "CREATE", "TABLE", "INDEX", "DROP", "PRIMARY", "KEY", "NOT",
  "NULL", "UNIQUE", "DEFAULT", "JOIN", "LEFT", "INNER", "ON", "GROUP",
  "BY", "ORDER", "ASC", "DESC", "LIMIT", "OFFSET", "AS", "AND", "OR",
  "IN", "LIKE", "IS", "BETWEEN", "DISTINCT", "BEGIN", "COMMIT",
  "ROLLBACK", "TRANSACTION", "IF", "EXISTS", "HAVING", "COUNT", "SUM",
  "AVG", "MIN", "MAX", "TRUE", "FALSE", "CHECK", "REFERENCES",
  "AUTOINCREMENT", "VACUUM", "ANALYZE", "EXPLAIN",
]);
export const COLUMN_TYPES = new Set([
  "INTEGER", "INT", "REAL", "FLOAT", "TEXT", "VARCHAR", "BOOLEAN",
  "BOOL", "BLOB", "ANY",
]);

export function tokenize(sql) {
  const tokens = [];
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++;
      continue;
    }
    if (ch === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") {
        i++;
      }
      continue;
    }
    if (ch === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      if (end < 0) {
        throw new ParseError("unterminated block comment", i);
      }
      i = end + 2;
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      let value = "";
      while (j < sql.length) {
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") {
            value += "'";
            j += 2;
            continue;
          }
          break;
        }
        value += sql[j];
        j++;
      }
      if (j >= sql.length) {
        throw new ParseError("unterminated string literal", i);
      }
      tokens.push({ type: "string", value, position: i });
      i = j + 1;
      continue;
    }
    if (ch === '"' || ch === "`") {
      const end = sql.indexOf(ch, i + 1);
      if (end < 0) {
        throw new ParseError("unterminated quoted identifier", i);
      }
      tokens.push({
        type: "identifier",
        value: sql.slice(i + 1, end),
        position: i,
        quoted: true,
      });
      i = end + 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(sql[i + 1] ?? ""))) {
      let j = i;
      let seenDot = false;
      while (j < sql.length && /[0-9.]/.test(sql[j])) {
        if (sql[j] === ".") {
          if (seenDot) {
            break;
          }
          seenDot = true;
        }
        j++;
      }
      if (sql[j] === "e" || sql[j] === "E") {
        let k = j + 1;
        if (sql[k] === "+" || sql[k] === "-") {
          k++;
        }
        if (/[0-9]/.test(sql[k] ?? "")) {
          while (k < sql.length && /[0-9]/.test(sql[k])) {
            k++;
          }
          j = k;
        }
      }
      tokens.push({
        type: "number",
        value: Number(sql.slice(i, j)),
        position: i,
      });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) {
        j++;
      }
      const word = sql.slice(i, j);
      const upper = word.toUpperCase();
      if (KEYWORDS.has(upper) || COLUMN_TYPES.has(upper)) {
        tokens.push({ type: "keyword", value: upper, position: i });
      } else {
        tokens.push({ type: "identifier", value: word, position: i });
      }
      i = j;
      continue;
    }
    const two = sql.slice(i, i + 2);
    if (["<=", ">=", "!=", "<>", "||"].includes(two)) {
      tokens.push({ type: "operator", value: two, position: i });
      i += 2;
      continue;
    }
    if ("(),.;*=<>+-/%?".includes(ch)) {
      tokens.push({ type: "operator", value: ch, position: i });
      i++;
      continue;
    }
    throw new ParseError(`unexpected character ${JSON.stringify(ch)}`, i);
  }
  tokens.push({ type: "eof", value: null, position: sql.length });
  return tokens;
}

export class Parser {
  constructor(sql, params = []) {
    this.sql = sql;
    this.tokens = tokenize(sql);
    this.index = 0;
    this.params = params;
    this.paramIndex = 0;
  }
  peek() {
    return this.tokens[this.index];
  }
  advance() {
    return this.tokens[this.index++];
  }
  atEof() {
    return this.peek().type === "eof";
  }
  isKeyword(word) {
    const token = this.peek();
    return token.type === "keyword" && token.value === word;
  }
  acceptKeyword(word) {
    if (this.isKeyword(word)) {
      this.advance();
      return true;
    }
    return false;
  }
  expectKeyword(word) {
    if (!this.acceptKeyword(word)) {
      throw this.error(`expected ${word}`);
    }
  }
  isOperator(op) {
    const token = this.peek();
    return token.type === "operator" && token.value === op;
  }
  acceptOperator(op) {
    if (this.isOperator(op)) {
      this.advance();
      return true;
    }
    return false;
  }
  expectOperator(op) {
    if (!this.acceptOperator(op)) {
      throw this.error(`expected '${op}'`);
    }
  }
  error(message) {
    const token = this.peek();
    return new ParseError(
      `${message} near ${JSON.stringify(token.value)}`,
      token.position,
    );
  }
  parseIdentifier() {
    const token = this.peek();
    if (token.type === "identifier") {
      this.advance();
      return token.value;
    }
    if (token.type === "keyword" && COLUMN_TYPES.has(token.value)) {
      this.advance();
      return token.value.toLowerCase();
    }
    throw this.error("expected identifier");
  }
  parseQualifiedName() {
    const first = this.parseIdentifier();
    if (this.acceptOperator(".")) {
      if (this.acceptOperator("*")) {
        return { table: first, column: "*" };
      }
      const column = this.parseIdentifier();
      return { table: first, column };
    }
    return { table: null, column: first };
  }
  parseStatement() {
    let explain = false;
    if (this.acceptKeyword("EXPLAIN")) {
      explain = true;
    }
    let statement;
    if (this.isKeyword("CREATE")) {
      statement = this.parseCreate();
    } else if (this.isKeyword("DROP")) {
      statement = this.parseDrop();
    } else if (this.isKeyword("INSERT")) {
      statement = this.parseInsert();
    } else if (this.isKeyword("SELECT")) {
      statement = this.parseSelect();
    } else if (this.isKeyword("UPDATE")) {
      statement = this.parseUpdate();
    } else if (this.isKeyword("DELETE")) {
      statement = this.parseDelete();
    } else if (this.isKeyword("BEGIN")) {
      this.advance();
      this.acceptKeyword("TRANSACTION");
      statement = { kind: "begin" };
    } else if (this.isKeyword("COMMIT")) {
      this.advance();
      this.acceptKeyword("TRANSACTION");
      statement = { kind: "commit" };
    } else if (this.isKeyword("ROLLBACK")) {
      this.advance();
      this.acceptKeyword("TRANSACTION");
      statement = { kind: "rollback" };
    } else if (this.isKeyword("VACUUM")) {
      this.advance();
      statement = { kind: "vacuum" };
    } else if (this.isKeyword("ANALYZE")) {
      this.advance();
      statement = { kind: "analyze" };
    } else {
      throw this.error("unsupported statement");
    }
    this.acceptOperator(";");
    if (!this.atEof()) {
      throw this.error("unexpected trailing tokens");
    }
    statement.explain = explain;
    return statement;
  }
  parseCreate() {
    this.expectKeyword("CREATE");
    let unique = false;
    if (this.acceptKeyword("UNIQUE")) {
      unique = true;
    }
    if (this.acceptKeyword("TABLE")) {
      if (unique) {
        throw this.error("UNIQUE TABLE is not valid");
      }
      return this.parseCreateTable();
    }
    if (this.acceptKeyword("INDEX")) {
      return this.parseCreateIndex(unique);
    }
    throw this.error("expected TABLE or INDEX after CREATE");
  }
  parseIfNotExists() {
    if (!this.acceptKeyword("IF")) {
      return false;
    }
    this.expectKeyword("NOT");
    this.expectKeyword("EXISTS");
    return true;
  }
  parseIfExists() {
    if (!this.acceptKeyword("IF")) {
      return false;
    }
    this.expectKeyword("EXISTS");
    return true;
  }
  parseCreateTable() {
    const ifNotExists = this.parseIfNotExists();
    const name = this.parseIdentifier();
    this.expectOperator("(");
    const columns = [];
    const tableConstraints = [];
    while (true) {
      if (this.isKeyword("PRIMARY")) {
        this.advance();
        this.expectKeyword("KEY");
        this.expectOperator("(");
        const cols = this.parseIdentifierList();
        this.expectOperator(")");
        tableConstraints.push({ type: "primaryKey", columns: cols });
      } else if (this.isKeyword("UNIQUE")) {
        this.advance();
        this.expectOperator("(");
        const cols = this.parseIdentifierList();
        this.expectOperator(")");
        tableConstraints.push({ type: "unique", columns: cols });
      } else if (this.isKeyword("CHECK")) {
        this.advance();
        this.expectOperator("(");
        const expr = this.parseExpression();
        this.expectOperator(")");
        tableConstraints.push({ type: "check", expr });
      } else {
        columns.push(this.parseColumnDefinition());
      }
      if (!this.acceptOperator(",")) {
        break;
      }
    }
    this.expectOperator(")");
    if (columns.length === 0) {
      throw this.error("table must have at least one column");
    }
    return { kind: "createTable", name, ifNotExists, columns, tableConstraints };
  }
  parseColumnDefinition() {
    const name = this.parseIdentifier();
    let type = "ANY";
    const token = this.peek();
    if (token.type === "keyword" && COLUMN_TYPES.has(token.value)) {
      type = this.advance().value;
      if (this.acceptOperator("(")) {
        const size = this.advance();
        if (size.type !== "number") {
          throw this.error("expected type size");
        }
        this.expectOperator(")");
      }
    }
    const column = {
      name,
      type: normalizeType(type),
      primaryKey: false,
      notNull: false,
      unique: false,
      autoincrement: false,
      defaultValue: undefined,
      check: null,
    };
    while (true) {
      if (this.acceptKeyword("PRIMARY")) {
        this.expectKeyword("KEY");
        column.primaryKey = true;
        column.notNull = true;
        continue;
      }
      if (this.acceptKeyword("NOT")) {
        this.expectKeyword("NULL");
        column.notNull = true;
        continue;
      }
      if (this.acceptKeyword("UNIQUE")) {
        column.unique = true;
        continue;
      }
      if (this.acceptKeyword("AUTOINCREMENT")) {
        column.autoincrement = true;
        continue;
      }
      if (this.acceptKeyword("DEFAULT")) {
        column.defaultValue = this.parseLiteralValue();
        continue;
      }
      if (this.acceptKeyword("CHECK")) {
        this.expectOperator("(");
        column.check = this.parseExpression();
        this.expectOperator(")");
        continue;
      }
      if (this.acceptKeyword("REFERENCES")) {
        column.references = this.parseIdentifier();
        this.expectOperator("(");
        column.referencesColumn = this.parseIdentifier();
        this.expectOperator(")");
        continue;
      }
      break;
    }
    return column;
  }
  parseLiteralValue() {
    const token = this.peek();
    if (token.type === "number" || token.type === "string") {
      this.advance();
      return token.value;
    }
    if (this.acceptKeyword("NULL")) {
      return null;
    }
    if (this.acceptKeyword("TRUE")) {
      return true;
    }
    if (this.acceptKeyword("FALSE")) {
      return false;
    }
    if (this.acceptOperator("-")) {
      const number = this.advance();
      if (number.type !== "number") {
        throw this.error("expected number after -");
      }
      return -number.value;
    }
    throw this.error("expected literal");
  }
  parseCreateIndex(unique) {
    const ifNotExists = this.parseIfNotExists();
    const name = this.parseIdentifier();
    this.expectKeyword("ON");
    const table = this.parseIdentifier();
    this.expectOperator("(");
    const columns = this.parseIdentifierList();
    this.expectOperator(")");
    return { kind: "createIndex", name, table, columns, unique, ifNotExists };
  }
  parseDrop() {
    this.expectKeyword("DROP");
    if (this.acceptKeyword("TABLE")) {
      const ifExists = this.parseIfExists();
      const name = this.parseIdentifier();
      return { kind: "dropTable", name, ifExists };
    }
    if (this.acceptKeyword("INDEX")) {
      const ifExists = this.parseIfExists();
      const name = this.parseIdentifier();
      return { kind: "dropIndex", name, ifExists };
    }
    throw this.error("expected TABLE or INDEX after DROP");
  }
  parseIdentifierList() {
    const names = [this.parseIdentifier()];
    while (this.acceptOperator(",")) {
      names.push(this.parseIdentifier());
    }
    return names;
  }
  parseInsert() {
    this.expectKeyword("INSERT");
    this.expectKeyword("INTO");
    const table = this.parseIdentifier();
    let columns = null;
    if (this.acceptOperator("(")) {
      columns = this.parseIdentifierList();
      this.expectOperator(")");
    }
    this.expectKeyword("VALUES");
    const rows = [];
    while (true) {
      this.expectOperator("(");
      const values = [this.parseExpression()];
      while (this.acceptOperator(",")) {
        values.push(this.parseExpression());
      }
      this.expectOperator(")");
      rows.push(values);
      if (!this.acceptOperator(",")) {
        break;
      }
    }
    return { kind: "insert", table, columns, rows };
  }
  parseSelect() {
    this.expectKeyword("SELECT");
    const distinct = this.acceptKeyword("DISTINCT");
    const projections = this.parseProjections();
    this.expectKeyword("FROM");
    const from = this.parseTableReference();
    const joins = [];
    while (this.isKeyword("JOIN") || this.isKeyword("LEFT") || this.isKeyword("INNER")) {
      joins.push(this.parseJoin());
    }
    let where = null;
    if (this.acceptKeyword("WHERE")) {
      where = this.parseExpression();
    }
    const groupBy = [];
    if (this.acceptKeyword("GROUP")) {
      this.expectKeyword("BY");
      groupBy.push(this.parseExpression());
      while (this.acceptOperator(",")) {
        groupBy.push(this.parseExpression());
      }
    }
    let having = null;
    if (this.acceptKeyword("HAVING")) {
      having = this.parseExpression();
    }
    const orderBy = [];
    if (this.acceptKeyword("ORDER")) {
      this.expectKeyword("BY");
      while (true) {
        const expr = this.parseExpression();
        let direction = "asc";
        if (this.acceptKeyword("DESC")) {
          direction = "desc";
        } else {
          this.acceptKeyword("ASC");
        }
        orderBy.push({ expr, direction });
        if (!this.acceptOperator(",")) {
          break;
        }
      }
    }
    let limit = null;
    let offset = 0;
    if (this.acceptKeyword("LIMIT")) {
      limit = this.parseNonNegativeInteger("LIMIT");
    }
    if (this.acceptKeyword("OFFSET")) {
      offset = this.parseNonNegativeInteger("OFFSET");
    }
    return {
      kind: "select",
      distinct,
      projections,
      from,
      joins,
      where,
      groupBy,
      having,
      orderBy,
      limit,
      offset,
    };
  }
  parseNonNegativeInteger(label) {
    const token = this.advance();
    if (token.type === "operator" && token.value === "?") {
      const value = this.nextParam();
      if (!Number.isInteger(value) || value < 0) {
        throw this.error(`${label} parameter must be a non-negative integer`);
      }
      return value;
    }
    if (token.type !== "number" || !Number.isInteger(token.value) || token.value < 0) {
      throw this.error(`${label} must be a non-negative integer`);
    }
    return token.value;
  }
  parseProjections() {
    const projections = [];
    while (true) {
      if (this.acceptOperator("*")) {
        projections.push({ expr: { type: "star", table: null }, alias: null });
      } else {
        const expr = this.parseExpression();
        let alias = null;
        if (this.acceptKeyword("AS")) {
          alias = this.parseIdentifier();
        } else if (this.peek().type === "identifier") {
          alias = this.advance().value;
        }
        projections.push({ expr, alias });
      }
      if (!this.acceptOperator(",")) {
        break;
      }
    }
    return projections;
  }
  parseTableReference() {
    const name = this.parseIdentifier();
    let alias = name;
    if (this.acceptKeyword("AS")) {
      alias = this.parseIdentifier();
    } else if (this.peek().type === "identifier") {
      alias = this.advance().value;
    }
    return { name, alias };
  }
  parseJoin() {
    let joinType = "inner";
    if (this.acceptKeyword("LEFT")) {
      joinType = "left";
      this.acceptKeyword("JOIN");
    } else {
      this.acceptKeyword("INNER");
      this.expectKeyword("JOIN");
    }
    const table = this.parseTableReference();
    this.expectKeyword("ON");
    const on = this.parseExpression();
    return { joinType, table, on };
  }
  parseUpdate() {
    this.expectKeyword("UPDATE");
    const table = this.parseIdentifier();
    this.expectKeyword("SET");
    const assignments = [];
    while (true) {
      const column = this.parseIdentifier();
      this.expectOperator("=");
      const expr = this.parseExpression();
      assignments.push({ column, expr });
      if (!this.acceptOperator(",")) {
        break;
      }
    }
    let where = null;
    if (this.acceptKeyword("WHERE")) {
      where = this.parseExpression();
    }
    return { kind: "update", table, assignments, where };
  }
  parseDelete() {
    this.expectKeyword("DELETE");
    this.expectKeyword("FROM");
    const table = this.parseIdentifier();
    let where = null;
    if (this.acceptKeyword("WHERE")) {
      where = this.parseExpression();
    }
    return { kind: "delete", table, where };
  }
  nextParam() {
    if (this.paramIndex >= this.params.length) {
      throw this.error("not enough parameters supplied");
    }
    return this.params[this.paramIndex++];
  }
  parseExpression() {
    return this.parseOr();
  }
  parseOr() {
    let left = this.parseAnd();
    while (this.acceptKeyword("OR")) {
      const right = this.parseAnd();
      left = { type: "binary", op: "OR", left, right };
    }
    return left;
  }
  parseAnd() {
    let left = this.parseNot();
    while (this.acceptKeyword("AND")) {
      const right = this.parseNot();
      left = { type: "binary", op: "AND", left, right };
    }
    return left;
  }
  parseNot() {
    if (this.acceptKeyword("NOT")) {
      return { type: "unary", op: "NOT", operand: this.parseNot() };
    }
    return this.parseComparison();
  }
  parseComparison() {
    let left = this.parseAdditive();
    while (true) {
      if (this.acceptKeyword("IS")) {
        const negated = this.acceptKeyword("NOT");
        this.expectKeyword("NULL");
        left = { type: "isNull", operand: left, negated };
        continue;
      }
      if (this.isKeyword("NOT")) {
        const saved = this.index;
        this.advance();
        if (this.acceptKeyword("IN")) {
          left = this.parseIn(left, true);
          continue;
        }
        if (this.acceptKeyword("LIKE")) {
          const pattern = this.parseAdditive();
          left = { type: "like", operand: left, pattern, negated: true };
          continue;
        }
        if (this.acceptKeyword("BETWEEN")) {
          left = this.parseBetween(left, true);
          continue;
        }
        this.index = saved;
        break;
      }
      if (this.acceptKeyword("IN")) {
        left = this.parseIn(left, false);
        continue;
      }
      if (this.acceptKeyword("LIKE")) {
        const pattern = this.parseAdditive();
        left = { type: "like", operand: left, pattern, negated: false };
        continue;
      }
      if (this.acceptKeyword("BETWEEN")) {
        left = this.parseBetween(left, false);
        continue;
      }
      const token = this.peek();
      if (
        token.type === "operator" &&
        ["=", "!=", "<>", "<", "<=", ">", ">="].includes(token.value)
      ) {
        this.advance();
        const right = this.parseAdditive();
        left = { type: "binary", op: token.value, left, right };
        continue;
      }
      break;
    }
    return left;
  }
  parseIn(left, negated) {
    this.expectOperator("(");
    const values = [];
    if (!this.isOperator(")")) {
      values.push(this.parseExpression());
      while (this.acceptOperator(",")) {
        values.push(this.parseExpression());
      }
    }
    this.expectOperator(")");
    return { type: "in", operand: left, values, negated };
  }
  parseBetween(left, negated) {
    const low = this.parseAdditive();
    this.expectKeyword("AND");
    const high = this.parseAdditive();
    return { type: "between", operand: left, low, high, negated };
  }
  parseAdditive() {
    let left = this.parseMultiplicative();
    while (this.isOperator("+") || this.isOperator("-") || this.isOperator("||")) {
      const op = this.advance().value;
      const right = this.parseMultiplicative();
      left = { type: "binary", op, left, right };
    }
    return left;
  }
  parseMultiplicative() {
    let left = this.parseUnary();
    while (this.isOperator("*") || this.isOperator("/") || this.isOperator("%")) {
      const op = this.advance().value;
      const right = this.parseUnary();
      left = { type: "binary", op, left, right };
    }
    return left;
  }
  parseUnary() {
    if (this.acceptOperator("-")) {
      return { type: "unary", op: "-", operand: this.parseUnary() };
    }
    if (this.acceptOperator("+")) {
      return this.parseUnary();
    }
    return this.parsePrimary();
  }
  parsePrimary() {
    const token = this.peek();
    if (token.type === "number" || token.type === "string") {
      this.advance();
      return { type: "literal", value: token.value };
    }
    if (this.acceptKeyword("NULL")) {
      return { type: "literal", value: null };
    }
    if (this.acceptKeyword("TRUE")) {
      return { type: "literal", value: true };
    }
    if (this.acceptKeyword("FALSE")) {
      return { type: "literal", value: false };
    }
    if (this.acceptOperator("?")) {
      return { type: "literal", value: this.nextParam(), parameter: true };
    }
    if (this.acceptOperator("(")) {
      const expr = this.parseExpression();
      this.expectOperator(")");
      return expr;
    }
    if (
      token.type === "keyword" &&
      ["COUNT", "SUM", "AVG", "MIN", "MAX"].includes(token.value)
    ) {
      const name = this.advance().value;
      this.expectOperator("(");
      let argument;
      if (this.acceptOperator("*")) {
        argument = { type: "star", table: null };
      } else {
        argument = this.parseExpression();
      }
      this.expectOperator(")");
      return { type: "aggregate", name, argument };
    }
    if (token.type === "identifier") {
      const saved = this.index;
      const name = this.advance().value;
      if (this.isOperator("(")) {
        this.advance();
        const args = [];
        if (!this.isOperator(")")) {
          args.push(this.parseExpression());
          while (this.acceptOperator(",")) {
            args.push(this.parseExpression());
          }
        }
        this.expectOperator(")");
        return { type: "call", name: name.toLowerCase(), args };
      }
      this.index = saved;
      const qualified = this.parseQualifiedName();
      if (qualified.column === "*") {
        return { type: "star", table: qualified.table };
      }
      return {
        type: "column",
        table: qualified.table,
        column: qualified.column,
      };
    }
    throw this.error("expected expression");
  }
}
export function normalizeType(type) {
  const upper = String(type).toUpperCase();
  if (upper === "INT") {
    return "INTEGER";
  }
  if (upper === "FLOAT") {
    return "REAL";
  }
  if (upper === "VARCHAR") {
    return "TEXT";
  }
  if (upper === "BOOL") {
    return "BOOLEAN";
  }
  return upper;
}
export function parseSql(sql, params = []) {
  const parser = new Parser(sql, params);
  const statement = parser.parseStatement();
  if (parser.paramIndex !== params.length) {
    throw new ParseError(
      `expected ${parser.paramIndex} parameters, got ${params.length}`,
    );
  }
  return statement;
}
export function collectColumns(expr, out = []) {
  if (!expr || typeof expr !== "object") {
    return out;
  }
  if (expr.type === "column") {
    out.push(expr);
  }
  for (const value of Object.values(expr)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        collectColumns(item, out);
      }
    } else if (value && typeof value === "object") {
      collectColumns(value, out);
    }
  }
  return out;
}
export function containsAggregate(expr) {
  if (!expr || typeof expr !== "object") {
    return false;
  }
  if (expr.type === "aggregate") {
    return true;
  }
  for (const value of Object.values(expr)) {
    if (Array.isArray(value)) {
      if (value.some((item) => containsAggregate(item))) {
        return true;
      }
    } else if (value && typeof value === "object") {
      if (containsAggregate(value)) {
        return true;
      }
    }
  }
  return false;
}
export function expressionToString(expr) {
  if (!expr) {
    return "";
  }
  switch (expr.type) {
    case "literal":
      return JSON.stringify(expr.value);
    case "column":
      return expr.table ? `${expr.table}.${expr.column}` : expr.column;
    case "star":
      return expr.table ? `${expr.table}.*` : "*";
    case "binary":
      return `(${expressionToString(expr.left)} ${expr.op} ${expressionToString(expr.right)})`;
    case "unary":
      return `(${expr.op} ${expressionToString(expr.operand)})`;
    case "aggregate":
      return `${expr.name}(${expressionToString(expr.argument)})`;
    case "call":
      return `${expr.name}(${expr.args.map(expressionToString).join(", ")})`;
    case "isNull":
      return `${expressionToString(expr.operand)} IS ${expr.negated ? "NOT " : ""}NULL`;
    case "in":
      return `${expressionToString(expr.operand)} IN (${expr.values.map(expressionToString).join(", ")})`;
    case "like":
      return `${expressionToString(expr.operand)} LIKE ${expressionToString(expr.pattern)}`;
    case "between":
      return `${expressionToString(expr.operand)} BETWEEN ${expressionToString(expr.low)} AND ${expressionToString(expr.high)}`;
    default:
      return expr.type;
  }
}
