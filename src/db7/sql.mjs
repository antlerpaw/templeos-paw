import { nameKey, memberKey } from "./schema.mjs";
import { MeasureStateSet } from "./aggregators.mjs";
import { matchFilter, sortRows, cubeGroupingSets, rollupGroupingSets, groupingSetsQuery } from "./cube.mjs";
export class SqlError extends Error {
  constructor(message, position = null) {
    super(position === null ? message : `${message} at ${position}`);
    this.name = "SqlError";
    this.position = position;
  }
}
export function tokenizeSql(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "-" && text[i + 1] === "-") {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let j = i + 1;
      let value = "";
      while (j < text.length) {
        if (text[j] === quote) {
          if (text[j + 1] === quote) {
            value += quote;
            j += 2;
            continue;
          }
          break;
        }
        value += text[j];
        j++;
      }
      if (j >= text.length) throw new SqlError("unterminated string", i);
      tokens.push({ type: quote === "'" ? "string" : "ident", value, pos: i });
      i = j + 1;
      continue;
    }
    if (ch === "[" || ch === "`") {
      const close = ch === "[" ? "]" : "`";
      const end = text.indexOf(close, i + 1);
      if (end === -1) throw new SqlError("unterminated quoted identifier", i);
      tokens.push({ type: "ident", value: text.slice(i + 1, end), pos: i });
      i = end + 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(text[i + 1] || ""))) {
      let j = i;
      while (j < text.length && /[0-9.eE]/.test(text[j])) j++;
      tokens.push({ type: "number", value: Number(text.slice(i, j)), pos: i });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9_$]/.test(text[j])) j++;
      tokens.push({ type: "word", value: text.slice(i, j), pos: i });
      i = j;
      continue;
    }
    const two = text.slice(i, i + 2);
    if (["<=", ">=", "<>", "!=", "||"].includes(two)) {
      tokens.push({ type: "op", value: two, pos: i });
      i += 2;
      continue;
    }
    if ("(),.*=<>+-/%".includes(ch)) {
      tokens.push({ type: ch === "*" || "=<>+-/%".includes(ch) ? "op" : "punct", value: ch, pos: i });
      if (ch === "(" || ch === ")" || ch === "," || ch === ".") {
        tokens[tokens.length - 1].type = "punct";
      }
      i++;
      continue;
    }
    if (ch === ";") {
      i++;
      continue;
    }
    throw new SqlError(`unexpected character ${ch}`, i);
  }
  tokens.push({ type: "eof", value: null, pos: text.length });
  return tokens;
}
const AGG_FUNCTIONS = {
  SUM: "sum",
  COUNT: "count",
  AVG: "avg",
  MIN: "min",
  MAX: "max",
  STDDEV: "stddev",
  VARIANCE: "variance",
  VAR: "variance",
  APPROX_COUNT_DISTINCT: "approxDistinct",
};
export class SqlParser {
  constructor(text) {
    this.text = text;
    this.tokens = tokenizeSql(text);
    this.pos = 0;
  }
  peek(offset = 0) {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }
  next() {
    return this.tokens[this.pos++];
  }
  isWord(word, offset = 0) {
    const token = this.peek(offset);
    return token.type === "word" && token.value.toUpperCase() === word;
  }
  acceptWord(word) {
    if (this.isWord(word)) {
      this.pos++;
      return true;
    }
    return false;
  }
  expectWord(word) {
    if (!this.acceptWord(word)) {
      throw new SqlError(`expected ${word}, got ${this.describe(this.peek())}`, this.peek().pos);
    }
  }
  isPunct(punct) {
    const token = this.peek();
    return token.type === "punct" && token.value === punct;
  }
  acceptPunct(punct) {
    if (this.isPunct(punct)) {
      this.pos++;
      return true;
    }
    return false;
  }
  expectPunct(punct) {
    if (!this.acceptPunct(punct)) {
      throw new SqlError(`expected '${punct}', got ${this.describe(this.peek())}`, this.peek().pos);
    }
  }
  describe(token) {
    return token.type === "eof" ? "end of input" : `${token.type} ${JSON.stringify(token.value)}`;
  }
  parseIdentifier() {
    const token = this.next();
    if (token.type !== "word" && token.type !== "ident") {
      throw new SqlError(`expected identifier, got ${this.describe(token)}`, token.pos);
    }
    let name = token.value;
    while (this.isPunct(".")) {
      this.next();
      const part = this.next();
      if (part.type === "op" && part.value === "*") {
        name += ".*";
        break;
      }
      name += `.${part.value}`;
    }
    return name;
  }
  parse() {
    this.expectWord("SELECT");
    const distinct = this.acceptWord("DISTINCT");
    const select = this.parseSelectList();
    this.expectWord("FROM");
    const from = this.parseIdentifier();
    let where = null;
    if (this.acceptWord("WHERE")) where = this.parseCondition();
    let groupBy = null;
    if (this.acceptWord("GROUP")) {
      this.expectWord("BY");
      groupBy = this.parseGroupBy();
    }
    let having = null;
    if (this.acceptWord("HAVING")) having = this.parseCondition();
    let orderBy = [];
    if (this.acceptWord("ORDER")) {
      this.expectWord("BY");
      orderBy = this.parseOrderBy();
    }
    let limit = null;
    let offset = 0;
    if (this.acceptWord("LIMIT")) {
      const token = this.next();
      if (token.type !== "number") throw new SqlError("LIMIT needs number", token.pos);
      limit = token.value;
    }
    if (this.acceptWord("OFFSET")) {
      const token = this.next();
      offset = token.value;
    }
    if (this.peek().type !== "eof") {
      throw new SqlError(`trailing input ${this.describe(this.peek())}`, this.peek().pos);
    }
    return { type: "select", distinct, select, from, where, groupBy, having, orderBy, limit, offset };
  }
  parseSelectList() {
    const items = [this.parseSelectItem()];
    while (this.acceptPunct(",")) {
      items.push(this.parseSelectItem());
    }
    return items;
  }
  parseSelectItem() {
    if (this.peek().type === "op" && this.peek().value === "*") {
      this.next();
      return { kind: "star" };
    }
    if (this.isWord("GROUPING")) {
      this.next();
      this.expectPunct("(");
      const columns = [this.parseIdentifier()];
      while (this.acceptPunct(",")) columns.push(this.parseIdentifier());
      this.expectPunct(")");
      const alias = this.parseAlias();
      return { kind: "grouping", columns, alias: alias || "grouping" };
    }
    const word = this.peek();
    if (word.type === "word" && AGG_FUNCTIONS[word.value.toUpperCase()] && this.peek(1).value === "(") {
      const func = this.next().value.toUpperCase();
      this.expectPunct("(");
      let distinct = false;
      if (this.acceptWord("DISTINCT")) distinct = true;
      let column;
      if (this.peek().type === "op" && this.peek().value === "*") {
        this.next();
        column = "*";
      } else {
        column = this.parseIdentifier();
      }
      this.expectPunct(")");
      const alias = this.parseAlias();
      let aggregation = AGG_FUNCTIONS[func];
      if (distinct && func === "COUNT") aggregation = "distinct";
      return {
        kind: "aggregate",
        func,
        aggregation,
        column,
        distinct,
        alias: alias || `${func.toLowerCase()}_${column}`,
      };
    }
    const column = this.parseIdentifier();
    if (column.endsWith(".*")) return { kind: "star", table: column.slice(0, -2) };
    const alias = this.parseAlias();
    return { kind: "column", column, alias: alias || column.split(".").at(-1) };
  }
  parseAlias() {
    if (this.acceptWord("AS")) {
      const token = this.next();
      return token.value;
    }
    const token = this.peek();
    const reserved = ["FROM", "WHERE", "GROUP", "HAVING", "ORDER", "LIMIT", "OFFSET"];
    if ((token.type === "word" && !reserved.includes(token.value.toUpperCase())) || token.type === "ident") {
      this.next();
      return token.value;
    }
    return null;
  }
  parseGroupBy() {
    if (this.acceptWord("CUBE")) {
      this.expectPunct("(");
      const columns = this.parseColumnList();
      this.expectPunct(")");
      return { kind: "cube", columns, sets: cubeGroupingSets(columns) };
    }
    if (this.acceptWord("ROLLUP")) {
      this.expectPunct("(");
      const columns = this.parseColumnList();
      this.expectPunct(")");
      return { kind: "rollup", columns, sets: rollupGroupingSets(columns) };
    }
    if (this.isWord("GROUPING")) {
      this.next();
      this.expectWord("SETS");
      this.expectPunct("(");
      const sets = [];
      do {
        if (this.acceptPunct("(")) {
          if (this.isPunct(")")) {
            this.next();
            sets.push([]);
          } else {
            const columns = this.parseColumnList();
            this.expectPunct(")");
            sets.push(columns);
          }
        } else if (this.acceptWord("CUBE")) {
          this.expectPunct("(");
          const columns = this.parseColumnList();
          this.expectPunct(")");
          sets.push(...cubeGroupingSets(columns));
        } else if (this.acceptWord("ROLLUP")) {
          this.expectPunct("(");
          const columns = this.parseColumnList();
          this.expectPunct(")");
          sets.push(...rollupGroupingSets(columns));
        } else {
          sets.push([this.parseIdentifier()]);
        }
      } while (this.acceptPunct(","));
      this.expectPunct(")");
      const columns = [...new Set(sets.flat())];
      return { kind: "groupingSets", columns, sets };
    }
    const columns = this.parseColumnList();
    return { kind: "plain", columns, sets: [columns] };
  }
  parseColumnList() {
    const columns = [this.parseIdentifier()];
    while (this.acceptPunct(",")) {
      columns.push(this.parseIdentifier());
    }
    return columns;
  }
  parseOrderBy() {
    const items = [];
    do {
      const token = this.peek();
      let key;
      if (token.type === "number") {
        this.next();
        key = token.value;
      } else {
        key = this.parseIdentifier();
      }
      let direction = "asc";
      if (this.acceptWord("DESC")) direction = "desc";
      else this.acceptWord("ASC");
      items.push({ key, direction });
    } while (this.acceptPunct(","));
    return items;
  }
  parseCondition() {
    let left = this.parseConditionTerm();
    while (this.isWord("AND") || this.isWord("OR")) {
      const op = this.next().value.toUpperCase();
      const right = this.parseConditionTerm();
      left = { kind: "logic", op, left, right };
    }
    return left;
  }
  parseConditionTerm() {
    if (this.acceptPunct("(")) {
      const inner = this.parseCondition();
      this.expectPunct(")");
      return inner;
    }
    if (this.acceptWord("NOT")) {
      return { kind: "not", condition: this.parseConditionTerm() };
    }
    const word = this.peek();
    let left;
    if (word.type === "word" && AGG_FUNCTIONS[word.value.toUpperCase()] && this.peek(1).value === "(") {
      left = this.parseSelectItem();
      left = { kind: "aggregateRef", aggregation: left.aggregation, column: left.column, func: left.func };
    } else {
      left = { kind: "columnRef", column: this.parseIdentifier() };
    }
    if (this.acceptWord("IS")) {
      const negated = this.acceptWord("NOT");
      this.expectWord("NULL");
      return { kind: "isNull", left, negated };
    }
    if (this.isWord("NOT") && this.isWord("IN", 1)) {
      this.next();
      this.next();
      this.expectPunct("(");
      const values = this.parseLiteralList();
      this.expectPunct(")");
      return { kind: "in", left, values, negated: true };
    }
    if (this.acceptWord("IN")) {
      this.expectPunct("(");
      const values = this.parseLiteralList();
      this.expectPunct(")");
      return { kind: "in", left, values, negated: false };
    }
    if (this.acceptWord("BETWEEN")) {
      const low = this.parseLiteral();
      this.expectWord("AND");
      const high = this.parseLiteral();
      return { kind: "between", left, low, high };
    }
    if (this.acceptWord("LIKE")) {
      const pattern = this.parseLiteral();
      return { kind: "compare", left, op: "like", value: pattern };
    }
    const opToken = this.next();
    if (opToken.type !== "op" || !["=", "<>", "!=", ">", ">=", "<", "<="].includes(opToken.value)) {
      throw new SqlError(`expected comparison operator, got ${this.describe(opToken)}`, opToken.pos);
    }
    const value = this.parseLiteralOrColumn();
    return { kind: "compare", left, op: opToken.value, value };
  }
  parseLiteralList() {
    const values = [this.parseLiteral()];
    while (this.acceptPunct(",")) values.push(this.parseLiteral());
    return values;
  }
  parseLiteral() {
    let sign = 1;
    if (this.peek().type === "op" && this.peek().value === "-") {
      this.next();
      sign = -1;
    }
    const token = this.next();
    if (token.type === "number") return sign * token.value;
    if (token.type === "string") return token.value;
    if (token.type === "word" && ["TRUE", "FALSE", "NULL"].includes(token.value.toUpperCase())) {
      const upper = token.value.toUpperCase();
      return upper === "NULL" ? null : upper === "TRUE";
    }
    throw new SqlError(`expected literal, got ${this.describe(token)}`, token.pos);
  }
  parseLiteralOrColumn() {
    const token = this.peek();
    if (token.type === "number" || token.type === "string") return this.parseLiteral();
    if (token.type === "op" && token.value === "-") return this.parseLiteral();
    if (token.type === "word" && ["TRUE", "FALSE", "NULL"].includes(token.value.toUpperCase())) {
      return this.parseLiteral();
    }
    return { columnRef: this.parseIdentifier() };
  }
}
export function parseSql(text) {
  return new SqlParser(text).parse();
}
export function conditionToFilters(condition) {
  if (!condition) return null;
  if (condition.kind === "logic" && condition.op === "AND") {
    const left = conditionToFilters(condition.left);
    const right = conditionToFilters(condition.right);
    if (left && right) return [...left, ...right];
    return null;
  }
  if (condition.kind === "compare" && condition.left.kind === "columnRef" && !(condition.value && condition.value.columnRef)) {
    return [{ level: condition.left.column, op: condition.op, value: condition.value }];
  }
  if (condition.kind === "in" && condition.left.kind === "columnRef") {
    return [{ level: condition.left.column, op: condition.negated ? "not in" : "in", values: condition.values }];
  }
  if (condition.kind === "between" && condition.left.kind === "columnRef") {
    return [{ level: condition.left.column, op: "between", values: [condition.low, condition.high] }];
  }
  if (condition.kind === "isNull" && condition.left.kind === "columnRef") {
    return [{ level: condition.left.column, op: condition.negated ? "is not null" : "is null" }];
  }
  return null;
}
export function evaluateCondition(condition, row, resolveAggregate = null) {
  if (!condition) return true;
  switch (condition.kind) {
    case "logic":
      return condition.op === "AND"
        ? evaluateCondition(condition.left, row, resolveAggregate) && evaluateCondition(condition.right, row, resolveAggregate)
        : evaluateCondition(condition.left, row, resolveAggregate) || evaluateCondition(condition.right, row, resolveAggregate);
    case "not":
      return !evaluateCondition(condition.condition, row, resolveAggregate);
    case "compare": {
      const left = resolveLeft(condition.left, row, resolveAggregate);
      const right = condition.value && condition.value.columnRef ? row[condition.value.columnRef.split(".").at(-1)] : condition.value;
      return matchFilter(left, { op: condition.op, value: right });
    }
    case "in": {
      const left = resolveLeft(condition.left, row, resolveAggregate);
      const found = condition.values.some((v) => memberKey(left) === memberKey(v));
      return condition.negated ? !found : found;
    }
    case "between": {
      const left = resolveLeft(condition.left, row, resolveAggregate);
      return left >= condition.low && left <= condition.high;
    }
    case "isNull": {
      const left = resolveLeft(condition.left, row, resolveAggregate);
      const isNull = left === null || left === undefined;
      return condition.negated ? !isNull : isNull;
    }
    default:
      throw new SqlError(`unknown condition kind ${condition.kind}`);
  }
}
function resolveLeft(left, row, resolveAggregate) {
  if (left.kind === "columnRef") {
    const short = left.column.split(".").at(-1);
    if (Object.hasOwn(row, left.column)) return row[left.column];
    if (Object.hasOwn(row, short)) return row[short];
    for (const key of Object.keys(row)) {
      if (nameKey(key) === nameKey(short)) return row[key];
    }
    return undefined;
  }
  if (left.kind === "aggregateRef") {
    if (resolveAggregate) return resolveAggregate(left);
    const aliasGuess = `${left.func.toLowerCase()}_${left.column}`;
    if (Object.hasOwn(row, aliasGuess)) return row[aliasGuess];
    for (const [key, value] of Object.entries(row)) {
      if (nameKey(key).startsWith(nameKey(left.func))) return value;
    }
    return undefined;
  }
  return undefined;
}
export function groupingSetsOf(ast) {
  if (!ast.groupBy) {
    const hasAggregate = ast.select.some((item) => item.kind === "aggregate");
    return hasAggregate ? [[]] : null;
  }
  return ast.groupBy.sets;
}
export function executeSql(cube, textOrAst) {
  const ast = typeof textOrAst === "string" ? parseSql(textOrAst) : textOrAst;
  const aggregates = ast.select.filter((item) => item.kind === "aggregate");
  const columns = ast.select.filter((item) => item.kind === "column");
  const groupingItems = ast.select.filter((item) => item.kind === "grouping");
  const isStar = ast.select.some((item) => item.kind === "star");
  const sets = groupingSetsOf(ast);
  const filters = conditionToFilters(ast.where);
  let sourceRows;
  if (filters) {
    const indices = cube.filteredRowIndices(filters);
    sourceRows = indices === null ? cube.rows : indices.map((i) => cube.rows[i]);
  } else if (ast.where) {
    sourceRows = cube.rows.filter((row) => evaluateCondition(ast.where, row));
  } else {
    sourceRows = cube.rows;
  }
  if (sets === null) {
    let rows = sourceRows.map((row) => {
      if (isStar) return { ...row };
      const out = {};
      for (const column of columns) {
        out[column.alias] = row[column.column.split(".").at(-1)] ?? row[column.column];
      }
      return out;
    });
    if (ast.distinct) rows = distinctRows(rows);
    rows = applyOrderLimit(rows, ast);
    return rows;
  }
  const measureSpecs = aggregates.map((agg, i) => ({
    name: `__agg${i}`,
    column: agg.column === "*" ? "*" : resolveColumnName(cube, agg.column),
    aggregation: agg.aggregation,
  }));
  const allGroupColumns = [...new Set(sets.flat())];
  const output = [];
  for (const set of sets) {
    const groups = new Map();
    for (const row of sourceRows) {
      const parts = set.map((column) => row[resolveColumnName(cube, column)] ?? null);
      const key = parts.map(memberKey).join("\u0001");
      if (!groups.has(key)) {
        groups.set(key, { parts, state: new MeasureStateSet(measureSpecs) });
      }
      groups.get(key).state.addRow(row);
    }
    if (set.length === 0 && groups.size === 0) {
      groups.set("", { parts: [], state: new MeasureStateSet(measureSpecs) });
    }
    for (const group of groups.values()) {
      const finalized = group.state.finalize();
      const out = {};
      const setShort = new Set(set.map((c) => c.split(".").at(-1)));
      for (const column of columns) {
        const short = column.column.split(".").at(-1);
        if (setShort.has(short)) {
          const index = set.findIndex((c) => c.split(".").at(-1) === short);
          out[column.alias] = group.parts[index];
        } else {
          out[column.alias] = null;
        }
      }
      aggregates.forEach((agg, i) => {
        out[agg.alias] = finalized[`__agg${i}`];
      });
      for (const item of groupingItems) {
        if (item.columns.length === 1) {
          out[item.alias] = setShort.has(item.columns[0].split(".").at(-1)) ? 0 : 1;
        } else {
          let bits = 0;
          item.columns.forEach((column, i) => {
            if (!setShort.has(column.split(".").at(-1))) {
              bits |= 1 << (item.columns.length - 1 - i);
            }
          });
          out[item.alias] = bits;
        }
      }
      out._groupingSet = [...set];
      const resolveAggregate = (ref) => {
        const index = aggregates.findIndex(
          (agg) => agg.func === ref.func && nameKey(agg.column) === nameKey(ref.column),
        );
        return index >= 0 ? out[aggregates[index].alias] : undefined;
      };
      if (ast.having && !evaluateCondition(ast.having, out, resolveAggregate)) continue;
      output.push(out);
    }
  }
  let rows = output;
  if (ast.distinct) rows = distinctRows(rows);
  rows = applyOrderLimit(rows, ast);
  return rows;
}
function resolveColumnName(cube, column) {
  const short = column.split(".").at(-1);
  try {
    const level = cube.schema.resolveLevel(column);
    return level.attribute;
  } catch {
    const measure = cube.schema.measure(short);
    if (measure) return measure.column;
    return short;
  }
}
function distinctRows(rows) {
  const seen = new Set();
  return rows.filter((row) => {
    const key = JSON.stringify(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
function applyOrderLimit(rows, ast) {
  let result = rows;
  if (ast.orderBy && ast.orderBy.length > 0) {
    const specs = ast.orderBy.map((item) => {
      if (typeof item.key === "number") {
        const keys = Object.keys(rows[0] || {}).filter((k) => !k.startsWith("_"));
        return { key: keys[item.key - 1], direction: item.direction };
      }
      return { key: item.key.split(".").at(-1), direction: item.direction };
    });
    result = sortRows(result, specs);
  }
  if (ast.offset) result = result.slice(ast.offset);
  if (ast.limit !== null && ast.limit !== undefined) result = result.slice(0, ast.limit);
  return result;
}
export function sqlToGroupingSets(text) {
  const ast = parseSql(text);
  return groupingSetsOf(ast);
}
export function translateToCubeQuery(text) {
  const ast = parseSql(text);
  const sets = groupingSetsOf(ast);
  return {
    from: ast.from,
    groupBy: ast.groupBy ? ast.groupBy.columns : [],
    groupingSets: sets,
    groupByKind: ast.groupBy ? ast.groupBy.kind : "none",
    measures: ast.select.filter((i) => i.kind === "aggregate").map((i) => ({
      func: i.func,
      column: i.column,
      alias: i.alias,
      aggregation: i.aggregation,
    })),
    filters: conditionToFilters(ast.where) || [],
    having: ast.having,
    orderBy: ast.orderBy,
    limit: ast.limit,
  };
}
export function executeGroupingSets(cube, dimensions, measures, filters) {
  return groupingSetsQuery(cube, cubeGroupingSets(dimensions), measures, filters);
}
