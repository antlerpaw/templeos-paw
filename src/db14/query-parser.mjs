import { TokenStream } from "./query-lexer.mjs";
export function literal(value) {
  return { kind: "literal", value };
}
export function variableExpr(name) {
  return { kind: "variable", name };
}
export class QueryParser {
  constructor(source) {
    this.source = source;
    this.stream = new TokenStream(source);
  }
  parseQuery() {
    const clauses = [];
    while (!this.stream.atEof()) {
      if (this.stream.matchSymbol(";")) {
        continue;
      }
      clauses.push(this.parseClause());
    }
    if (clauses.length === 0) {
      throw this.stream.error("empty query");
    }
    return { kind: "query", clauses, source: this.source };
  }
  parseClause() {
    const stream = this.stream;
    if (stream.checkKeyword("OPTIONAL")) {
      stream.next();
      stream.expectKeyword("MATCH");
      return this.parseMatch(true);
    }
    if (stream.matchKeyword("MATCH")) {
      return this.parseMatch(false);
    }
    if (stream.matchKeyword("CREATE")) {
      return { kind: "create", patterns: this.parsePatternList() };
    }
    if (stream.matchKeyword("MERGE")) {
      return { kind: "merge", patterns: this.parsePatternList() };
    }
    if (stream.checkKeyword("DETACH") || stream.checkKeyword("DELETE")) {
      const detach = stream.matchKeyword("DETACH");
      stream.expectKeyword("DELETE");
      const targets = [this.parseExpression()];
      while (stream.matchSymbol(",")) {
        targets.push(this.parseExpression());
      }
      return { kind: "delete", detach, targets };
    }
    if (stream.matchKeyword("SET")) {
      return { kind: "set", assignments: this.parseSetList() };
    }
    if (stream.matchKeyword("REMOVE")) {
      return { kind: "remove", items: this.parseRemoveList() };
    }
    if (stream.matchKeyword("RETURN")) {
      return this.parseProjection("return");
    }
    if (stream.matchKeyword("WITH")) {
      const clause = this.parseProjection("with");
      if (stream.matchKeyword("WHERE")) {
        clause.where = this.parseExpression();
      }
      return clause;
    }
    if (stream.matchKeyword("UNWIND")) {
      const expr = this.parseExpression();
      stream.expectKeyword("AS");
      const alias = stream.expectIdent("UNWIND alias");
      return { kind: "unwind", expr, alias };
    }
    throw stream.error(`unexpected ${stream.peek().describe()}`);
  }
  parseMatch(optional) {
    const patterns = this.parsePatternList();
    let where = null;
    if (this.stream.matchKeyword("WHERE")) {
      where = this.parseExpression();
    }
    return { kind: "match", optional, patterns, where };
  }
  parsePatternList() {
    const patterns = [this.parsePattern()];
    while (this.stream.matchSymbol(",")) {
      patterns.push(this.parsePattern());
    }
    return patterns;
  }
  parsePattern() {
    const parts = [this.parseNodePattern()];
    while (this.stream.checkSymbol("-") || this.stream.checkSymbol("<-")) {
      parts.push(this.parseRelPattern());
      parts.push(this.parseNodePattern());
    }
    return { kind: "pattern", parts };
  }
  parseNodePattern() {
    const stream = this.stream;
    stream.expectSymbol("(");
    let variable = null;
    if (stream.peek().kind === "ident") {
      variable = stream.next().value;
    }
    const labels = [];
    while (stream.matchSymbol(":")) {
      labels.push(stream.expectIdent("label"));
      while (stream.matchSymbol("|")) {
        labels.push(stream.expectIdent("label"));
      }
    }
    let props = {};
    if (stream.checkSymbol("{")) {
      props = this.parsePropertyMap();
    }
    stream.expectSymbol(")");
    return { kind: "nodePattern", variable, labels, props };
  }
  parseRelPattern() {
    const stream = this.stream;
    let direction = "both";
    if (stream.matchSymbol("<-")) {
      direction = "in";
    } else {
      stream.expectSymbol("-");
    }
    let variable = null;
    const types = [];
    let props = {};
    let minHops = 1;
    let maxHops = 1;
    if (stream.matchSymbol("[")) {
      if (stream.peek().kind === "ident") {
        variable = stream.next().value;
      }
      if (stream.matchSymbol(":")) {
        types.push(stream.expectIdentOrKeyword("relationship type"));
        while (stream.matchSymbol("|")) {
          types.push(stream.expectIdentOrKeyword("relationship type"));
        }
      }
      if (stream.matchSymbol("*")) {
        const range = this.parseHopRange();
        minHops = range.min;
        maxHops = range.max;
      }
      if (stream.checkSymbol("{")) {
        props = this.parsePropertyMap();
      }
      stream.expectSymbol("]");
    }
    if (stream.matchSymbol("->")) {
      if (direction === "in") {
        throw stream.error("relationship cannot point both ways with arrows");
      }
      direction = "out";
    } else {
      stream.expectSymbol("-");
    }
    return {
      kind: "relPattern",
      variable,
      types,
      direction,
      props,
      minHops,
      maxHops,
    };
  }
  parseHopRange() {
    const stream = this.stream;
    let min = 1;
    let max = Infinity;
    if (stream.peek().kind === "number") {
      min = stream.next().value;
      max = min;
    }
    if (stream.matchSymbol("..")) {
      if (stream.peek().kind === "number") {
        max = stream.next().value;
      } else {
        max = Infinity;
      }
    }
    if (!Number.isInteger(min) || min < 0) {
      throw stream.error("minimum hops must be a non-negative integer");
    }
    if (max !== Infinity && (!Number.isInteger(max) || max < min)) {
      throw stream.error("maximum hops must be an integer >= minimum hops");
    }
    return { min, max };
  }
  parsePropertyMap() {
    const stream = this.stream;
    stream.expectSymbol("{");
    const props = {};
    if (!stream.checkSymbol("}")) {
      for (;;) {
        const key = stream.expectIdentOrKeyword("property key");
        stream.expectSymbol(":");
        props[key] = this.parseExpression();
        if (!stream.matchSymbol(",")) {
          break;
        }
      }
    }
    stream.expectSymbol("}");
    return props;
  }
  parseSetList() {
    const assignments = [this.parseSetItem()];
    while (this.stream.matchSymbol(",")) {
      assignments.push(this.parseSetItem());
    }
    return assignments;
  }
  parseSetItem() {
    const stream = this.stream;
    const name = stream.expectIdent("variable");
    if (stream.matchSymbol(":")) {
      const labels = [stream.expectIdent("label")];
      while (stream.matchSymbol(":")) {
        labels.push(stream.expectIdent("label"));
      }
      return { kind: "setLabels", variable: name, labels };
    }
    if (stream.matchSymbol("+=")) {
      return { kind: "mergeProps", variable: name, value: this.parseExpression() };
    }
    if (stream.matchSymbol("=")) {
      return { kind: "replaceProps", variable: name, value: this.parseExpression() };
    }
    stream.expectSymbol(".");
    const key = stream.expectIdentOrKeyword("property key");
    stream.expectSymbol("=");
    return {
      kind: "setProperty",
      variable: name,
      key,
      value: this.parseExpression(),
    };
  }
  parseRemoveList() {
    const items = [this.parseRemoveItem()];
    while (this.stream.matchSymbol(",")) {
      items.push(this.parseRemoveItem());
    }
    return items;
  }
  parseRemoveItem() {
    const stream = this.stream;
    const name = stream.expectIdent("variable");
    if (stream.matchSymbol(":")) {
      const labels = [stream.expectIdent("label")];
      while (stream.matchSymbol(":")) {
        labels.push(stream.expectIdent("label"));
      }
      return { kind: "removeLabels", variable: name, labels };
    }
    stream.expectSymbol(".");
    const key = stream.expectIdentOrKeyword("property key");
    return { kind: "removeProperty", variable: name, key };
  }
  parseProjection(kind) {
    const stream = this.stream;
    const distinct = stream.matchKeyword("DISTINCT");
    const items = [];
    if (stream.matchSymbol("*")) {
      items.push({ expr: { kind: "star" }, alias: null });
    } else {
      items.push(this.parseProjectionItem());
      while (stream.matchSymbol(",")) {
        items.push(this.parseProjectionItem());
      }
    }
    const orderBy = [];
    if (stream.matchKeyword("ORDER")) {
      stream.expectKeyword("BY");
      orderBy.push(this.parseOrderItem());
      while (stream.matchSymbol(",")) {
        orderBy.push(this.parseOrderItem());
      }
    }
    let skip = null;
    let limit = null;
    for (let round = 0; round < 2; round += 1) {
      if (skip === null && stream.matchKeyword("SKIP")) {
        skip = this.parseExpression();
        continue;
      }
      if (limit === null && stream.matchKeyword("LIMIT")) {
        limit = this.parseExpression();
        continue;
      }
      break;
    }
    return { kind, distinct, items, orderBy, skip, limit, where: null };
  }
  parseProjectionItem() {
    const expr = this.parseExpression();
    let alias = null;
    if (this.stream.matchKeyword("AS")) {
      alias = this.stream.expectIdent("alias");
    }
    return { expr, alias };
  }
  parseOrderItem() {
    const expr = this.parseExpression();
    let direction = "asc";
    if (this.stream.matchKeyword("DESC")) {
      direction = "desc";
    } else {
      this.stream.matchKeyword("ASC");
    }
    return { expr, direction };
  }
  parseExpression() {
    return this.parseOr();
  }
  parseOr() {
    let left = this.parseXor();
    while (this.stream.matchKeyword("OR")) {
      left = { kind: "binary", op: "OR", left, right: this.parseXor() };
    }
    return left;
  }
  parseXor() {
    let left = this.parseAnd();
    while (this.stream.matchKeyword("XOR")) {
      left = { kind: "binary", op: "XOR", left, right: this.parseAnd() };
    }
    return left;
  }
  parseAnd() {
    let left = this.parseNot();
    while (this.stream.matchKeyword("AND")) {
      left = { kind: "binary", op: "AND", left, right: this.parseNot() };
    }
    return left;
  }
  parseNot() {
    if (this.stream.matchKeyword("NOT")) {
      return { kind: "unary", op: "NOT", operand: this.parseNot() };
    }
    return this.parseComparison();
  }
  parseComparison() {
    let left = this.parseAdditive();
    const stream = this.stream;
    for (;;) {
      if (stream.matchKeyword("IS")) {
        const negated = stream.matchKeyword("NOT");
        stream.expectKeyword("NULL");
        left = { kind: "isNull", operand: left, negated };
        continue;
      }
      if (stream.matchKeyword("IN")) {
        left = { kind: "binary", op: "IN", left, right: this.parseAdditive() };
        continue;
      }
      if (stream.matchKeyword("STARTS")) {
        stream.expectKeyword("WITH");
        left = { kind: "binary", op: "STARTS WITH", left, right: this.parseAdditive() };
        continue;
      }
      if (stream.matchKeyword("ENDS")) {
        stream.expectKeyword("WITH");
        left = { kind: "binary", op: "ENDS WITH", left, right: this.parseAdditive() };
        continue;
      }
      if (stream.matchKeyword("CONTAINS")) {
        left = { kind: "binary", op: "CONTAINS", left, right: this.parseAdditive() };
        continue;
      }
      const token = stream.peek();
      const ops = ["=", "<>", "!=", "<", "<=", ">", ">=", "=~"];
      if (token.kind === "symbol" && ops.includes(token.value)) {
        stream.next();
        left = {
          kind: "binary",
          op: token.value,
          left,
          right: this.parseAdditive(),
        };
        continue;
      }
      break;
    }
    return left;
  }
  parseAdditive() {
    let left = this.parseMultiplicative();
    for (;;) {
      if (this.stream.matchSymbol("+")) {
        left = { kind: "binary", op: "+", left, right: this.parseMultiplicative() };
        continue;
      }
      if (this.stream.matchSymbol("-")) {
        left = { kind: "binary", op: "-", left, right: this.parseMultiplicative() };
        continue;
      }
      break;
    }
    return left;
  }
  parseMultiplicative() {
    let left = this.parseUnary();
    for (;;) {
      if (this.stream.matchSymbol("*")) {
        left = { kind: "binary", op: "*", left, right: this.parseUnary() };
        continue;
      }
      if (this.stream.matchSymbol("/")) {
        left = { kind: "binary", op: "/", left, right: this.parseUnary() };
        continue;
      }
      if (this.stream.matchSymbol("%")) {
        left = { kind: "binary", op: "%", left, right: this.parseUnary() };
        continue;
      }
      break;
    }
    return left;
  }
  parseUnary() {
    if (this.stream.matchSymbol("-")) {
      return { kind: "unary", op: "-", operand: this.parseUnary() };
    }
    if (this.stream.matchSymbol("+")) {
      return this.parseUnary();
    }
    if (this.stream.matchSymbol("!")) {
      return { kind: "unary", op: "NOT", operand: this.parseUnary() };
    }
    return this.parsePostfix();
  }
  parsePostfix() {
    let expr = this.parsePrimary();
    for (;;) {
      if (this.stream.matchSymbol(".")) {
        const key = this.stream.expectIdentOrKeyword("property key");
        expr = { kind: "property", object: expr, key };
        continue;
      }
      if (this.stream.matchSymbol("[")) {
        const index = this.parseExpression();
        this.stream.expectSymbol("]");
        expr = { kind: "index", object: expr, index };
        continue;
      }
      break;
    }
    return expr;
  }
  parsePrimary() {
    const stream = this.stream;
    const token = stream.peek();
    if (token.kind === "number" || token.kind === "string") {
      stream.next();
      return literal(token.value);
    }
    if (token.kind === "param") {
      stream.next();
      return { kind: "param", name: token.value };
    }
    if (token.isKeyword("TRUE")) {
      stream.next();
      return literal(true);
    }
    if (token.isKeyword("FALSE")) {
      stream.next();
      return literal(false);
    }
    if (token.isKeyword("NULL")) {
      stream.next();
      return literal(null);
    }
    if (token.isKeyword("CASE")) {
      return this.parseCase();
    }
    if (stream.matchSymbol("(")) {
      const expr = this.parseExpression();
      stream.expectSymbol(")");
      return expr;
    }
    if (stream.matchSymbol("[")) {
      const items = [];
      if (!stream.checkSymbol("]")) {
        items.push(this.parseExpression());
        while (stream.matchSymbol(",")) {
          items.push(this.parseExpression());
        }
      }
      stream.expectSymbol("]");
      return { kind: "list", items };
    }
    if (stream.checkSymbol("{")) {
      return { kind: "map", entries: this.parsePropertyMap() };
    }
    if (token.kind === "ident" || token.kind === "keyword") {
      const name = stream.next().value;
      if (stream.matchSymbol("(")) {
        return this.parseCall(name);
      }
      if (token.kind === "keyword") {
        throw stream.error(`keyword ${name} cannot be used as a variable`);
      }
      return variableExpr(name);
    }
    throw stream.error(`expected expression, found ${token.describe()}`);
  }
  parseCall(name) {
    const stream = this.stream;
    const distinct = stream.matchKeyword("DISTINCT");
    const args = [];
    if (stream.matchSymbol("*")) {
      args.push({ kind: "star" });
    } else if (!stream.checkSymbol(")")) {
      args.push(this.parseExpression());
      while (stream.matchSymbol(",")) {
        args.push(this.parseExpression());
      }
    }
    stream.expectSymbol(")");
    return { kind: "call", name: name.toLowerCase(), args, distinct };
  }
  parseCase() {
    const stream = this.stream;
    stream.expectKeyword("CASE");
    let subject = null;
    if (!stream.checkKeyword("WHEN")) {
      subject = this.parseExpression();
    }
    const branches = [];
    while (stream.matchKeyword("WHEN")) {
      const condition = this.parseExpression();
      stream.expectKeyword("THEN");
      const value = this.parseExpression();
      branches.push({ condition, value });
    }
    if (branches.length === 0) {
      throw stream.error("CASE needs at least one WHEN");
    }
    let elseValue = literal(null);
    if (stream.matchKeyword("ELSE")) {
      elseValue = this.parseExpression();
    }
    stream.expectKeyword("END");
    return { kind: "case", subject, branches, elseValue };
  }
}
export function parseQuery(source) {
  return new QueryParser(source).parseQuery();
}
export function collectVariables(ast) {
  const names = new Set();
  const visitExpr = (expr) => {
    if (!expr || typeof expr !== "object") {
      return;
    }
    if (expr.kind === "variable") {
      names.add(expr.name);
    }
    for (const value of Object.values(expr)) {
      if (Array.isArray(value)) {
        for (const item of value) {
          visitExpr(item);
        }
      } else if (value && typeof value === "object") {
        visitExpr(value);
      }
    }
  };
  for (const clause of ast.clauses) {
    visitExpr(clause);
  }
  return [...names];
}
export function collectPatternVariables(ast) {
  const names = [];
  for (const clause of ast.clauses) {
    for (const pattern of clause.patterns ?? []) {
      for (const part of pattern.parts) {
        if (part.variable && !names.includes(part.variable)) {
          names.push(part.variable);
        }
      }
    }
  }
  return names;
}
export function isWriteQuery(ast) {
  return ast.clauses.some((clause) =>
    ["create", "merge", "delete", "set", "remove"].includes(clause.kind),
  );
}
export function isReadQuery(ast) {
  return !isWriteQuery(ast);
}
export function expressionToString(expr) {
  if (!expr) {
    return "";
  }
  switch (expr.kind) {
    case "literal":
      return JSON.stringify(expr.value);
    case "variable":
      return expr.name;
    case "param":
      return "$" + expr.name;
    case "property":
      return `${expressionToString(expr.object)}.${expr.key}`;
    case "index":
      return `${expressionToString(expr.object)}[${expressionToString(expr.index)}]`;
    case "binary":
      return `(${expressionToString(expr.left)} ${expr.op} ${expressionToString(expr.right)})`;
    case "unary":
      return `(${expr.op} ${expressionToString(expr.operand)})`;
    case "isNull":
      return `(${expressionToString(expr.operand)} IS ${expr.negated ? "NOT " : ""}NULL)`;
    case "call":
      return `${expr.name}(${expr.args.map(expressionToString).join(", ")})`;
    case "list":
      return `[${expr.items.map(expressionToString).join(", ")}]`;
    case "map":
      return `{${Object.entries(expr.entries)
        .map(([k, v]) => `${k}: ${expressionToString(v)}`)
        .join(", ")}}`;
    case "star":
      return "*";
    case "case":
      return "CASE ... END";
    default:
      return expr.kind;
  }
}
