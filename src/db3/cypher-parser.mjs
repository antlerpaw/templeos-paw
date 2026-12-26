import { TokenStream } from "./cypher-lexer.mjs";
export const AGGREGATE_FUNCTIONS = new Set(["count", "sum", "avg", "min", "max", "collect", "stdev"]);
export function parseQuery(source) {
  const parser = new CypherParser(source);
  return parser.parse();
}
export class CypherParser {
  constructor(source) {
    this.stream = new TokenStream(source);
    this.source = source;
  }
  parse() {
    const clauses = [];
    while (!this.stream.atEnd()) {
      clauses.push(this.parseClause());
    }
    if (clauses.length === 0) {
      throw this.stream.error("empty query");
    }
    return { kind: "query", clauses, source: this.source };
  }
  parseClause() {
    if (this.stream.checkKeyword("MATCH")) {
      return this.parseMatch(false);
    }
    if (this.stream.checkKeyword("OPTIONAL")) {
      this.stream.next();
      return this.parseMatch(true);
    }
    if (this.stream.checkKeyword("CREATE")) {
      this.stream.next();
      return { kind: "create", patterns: this.parsePatternList() };
    }
    if (this.stream.checkKeyword("MERGE")) {
      return this.parseMerge();
    }
    if (this.stream.checkKeyword("SET")) {
      return this.parseSet();
    }
    if (this.stream.checkKeyword("REMOVE")) {
      return this.parseRemove();
    }
    if (this.stream.checkKeyword("DELETE") || this.stream.checkKeyword("DETACH")) {
      return this.parseDelete();
    }
    if (this.stream.checkKeyword("RETURN")) {
      return this.parseReturnLike("return");
    }
    if (this.stream.checkKeyword("WITH")) {
      return this.parseReturnLike("with");
    }
    if (this.stream.checkKeyword("UNWIND")) {
      this.stream.next();
      const expr = this.parseExpression();
      this.stream.expectKeyword("AS");
      const variable = this.stream.expect("IDENT").value;
      return { kind: "unwind", expr, variable };
    }
    throw this.stream.error(`unexpected token ${this.stream.peek().raw || this.stream.peek().type}`);
  }
  parseMatch(optional) {
    this.stream.expectKeyword("MATCH");
    const patterns = this.parsePatternList();
    let where = null;
    if (this.stream.matchKeyword("WHERE")) {
      where = this.parseExpression();
    }
    return { kind: "match", optional, patterns, where };
  }
  parseMerge() {
    this.stream.expectKeyword("MERGE");
    const patterns = this.parsePatternList();
    let onCreate = [];
    let onMatch = [];
    while (this.stream.checkKeyword("ON")) {
      this.stream.next();
      if (this.stream.matchKeyword("CREATE")) {
        this.stream.expectKeyword("SET");
        onCreate = this.parseSetItems();
      } else if (this.stream.matchKeyword("MATCH")) {
        this.stream.expectKeyword("SET");
        onMatch = this.parseSetItems();
      } else {
        throw this.stream.error("expected CREATE or MATCH after ON");
      }
    }
    return { kind: "merge", patterns, onCreate, onMatch };
  }
  parseSet() {
    this.stream.expectKeyword("SET");
    return { kind: "set", items: this.parseSetItems() };
  }
  parseSetItems() {
    const items = [];
    for (;;) {
      const variable = this.stream.expect("IDENT").value;
      if (this.stream.matchSymbol("+=")) {
        items.push({ kind: "mergeProps", variable, expr: this.parseExpression() });
      } else if (this.stream.checkSymbol(":")) {
        const labels = [];
        while (this.stream.matchSymbol(":")) {
          labels.push(this.parseName("label"));
        }
        items.push({ kind: "addLabels", variable, labels });
      } else if (this.stream.matchSymbol(".")) {
        const prop = this.parseName("property");
        this.stream.expectSymbol("=");
        items.push({ kind: "setProp", variable, prop, expr: this.parseExpression() });
      } else if (this.stream.matchSymbol("=")) {
        items.push({ kind: "setProps", variable, expr: this.parseExpression() });
      } else {
        throw this.stream.error("expected ., : , += or = in SET item");
      }
      if (!this.stream.matchSymbol(",")) {
        break;
      }
    }
    return items;
  }
  parseRemove() {
    this.stream.expectKeyword("REMOVE");
    const items = [];
    for (;;) {
      const variable = this.stream.expect("IDENT").value;
      if (this.stream.matchSymbol(".")) {
        items.push({ kind: "removeProp", variable, prop: this.parseName("property") });
      } else if (this.stream.checkSymbol(":")) {
        const labels = [];
        while (this.stream.matchSymbol(":")) {
          labels.push(this.parseName("label"));
        }
        items.push({ kind: "removeLabels", variable, labels });
      } else {
        throw this.stream.error("expected . or : in REMOVE item");
      }
      if (!this.stream.matchSymbol(",")) {
        break;
      }
    }
    return { kind: "remove", items };
  }
  parseDelete() {
    let detach = false;
    if (this.stream.matchKeyword("DETACH")) {
      detach = true;
    }
    this.stream.expectKeyword("DELETE");
    const variables = [];
    for (;;) {
      variables.push(this.stream.expect("IDENT").value);
      if (!this.stream.matchSymbol(",")) {
        break;
      }
    }
    return { kind: "delete", detach, variables };
  }
  parseReturnLike(kind) {
    this.stream.expectKeyword(kind.toUpperCase());
    const distinct = Boolean(this.stream.matchKeyword("DISTINCT"));
    const items = [];
    if (this.stream.matchSymbol("*")) {
      items.push({ expr: { kind: "star" }, alias: null });
    } else {
      for (;;) {
        const expr = this.parseExpression();
        let alias = null;
        if (this.stream.matchKeyword("AS")) {
          alias = this.stream.expect("IDENT").value;
        }
        items.push({ expr, alias });
        if (!this.stream.matchSymbol(",")) {
          break;
        }
      }
    }
    let where = null;
    if (kind === "with" && this.stream.matchKeyword("WHERE")) {
      where = this.parseExpression();
    }
    const orderBy = [];
    if (this.stream.matchKeyword("ORDER")) {
      this.stream.expectKeyword("BY");
      for (;;) {
        const expr = this.parseExpression();
        let descending = false;
        if (this.stream.matchKeyword("DESC") || this.stream.matchKeyword("DESCENDING")) {
          descending = true;
        } else {
          this.stream.matchKeyword("ASC");
          this.stream.matchKeyword("ASCENDING");
        }
        orderBy.push({ expr, descending });
        if (!this.stream.matchSymbol(",")) {
          break;
        }
      }
    }
    let skip = null;
    let limit = null;
    for (let guard = 0; guard < 2; guard++) {
      if (this.stream.matchKeyword("SKIP")) {
        skip = this.parseExpression();
      } else if (this.stream.matchKeyword("LIMIT")) {
        limit = this.parseExpression();
      } else {
        break;
      }
    }
    return { kind, distinct, items, where, orderBy, skip, limit };
  }
  parsePatternList() {
    const patterns = [this.parsePattern()];
    while (this.stream.matchSymbol(",")) {
      patterns.push(this.parsePattern());
    }
    return patterns;
  }
  parsePattern() {
    let pathVariable = null;
    if (this.stream.check("IDENT") && this.stream.peek(1).type === "SYMBOL" && this.stream.peek(1).value === "=") {
      pathVariable = this.stream.next().value;
      this.stream.next();
    }
    const elements = [this.parseNodePattern()];
    while (this.stream.checkSymbol("-") || this.stream.checkSymbol("<-")) {
      elements.push(this.parseRelPattern());
      elements.push(this.parseNodePattern());
    }
    return { kind: "pattern", pathVariable, elements };
  }
  parseNodePattern() {
    this.stream.expectSymbol("(");
    let variable = null;
    if (this.stream.check("IDENT")) {
      variable = this.stream.next().value;
    }
    const labels = [];
    while (this.stream.matchSymbol(":")) {
      labels.push(this.parseName("label"));
    }
    let props = null;
    if (this.stream.checkSymbol("{")) {
      props = this.parseMapLiteral();
    }
    this.stream.expectSymbol(")");
    return { kind: "node", variable, labels, props };
  }
  parseRelPattern() {
    let direction = "both";
    if (this.stream.matchSymbol("<-")) {
      direction = "in";
    } else {
      this.stream.expectSymbol("-");
    }
    let variable = null;
    let types = [];
    let props = null;
    let minHops = 1;
    let maxHops = 1;
    let variableLength = false;
    if (this.stream.matchSymbol("[")) {
      if (this.stream.check("IDENT")) {
        variable = this.stream.next().value;
      }
      if (this.stream.matchSymbol(":")) {
        types.push(this.parseName("relationship type"));
        while (this.stream.matchSymbol("|")) {
          this.stream.matchSymbol(":");
          types.push(this.parseName("relationship type"));
        }
      }
      if (this.stream.checkSymbol("{")) {
        props = this.parseMapLiteral();
      }
      if (this.stream.matchSymbol("*")) {
        variableLength = true;
        minHops = 1;
        maxHops = null;
        if (this.stream.check("NUMBER")) {
          minHops = this.stream.next().value;
          maxHops = minHops;
        }
        if (this.stream.matchSymbol("..")) {
          if (this.stream.check("NUMBER")) {
            maxHops = this.stream.next().value;
          } else {
            maxHops = null;
          }
        }
      }
      this.stream.expectSymbol("]");
    }
    if (this.stream.matchSymbol("->")) {
      if (direction === "in") {
        throw this.stream.error("relationship cannot point both ways");
      }
      direction = "out";
    } else {
      this.stream.expectSymbol("-");
      if (direction !== "in") {
        direction = "both";
      }
    }
    return {
      kind: "rel",
      variable,
      types,
      props,
      direction,
      variableLength,
      minHops,
      maxHops,
    };
  }
  parseName(what) {
    const token = this.stream.peek();
    if (token.type === "IDENT") {
      return this.stream.next().value;
    }
    if (token.type === "KEYWORD") {
      return this.stream.next().raw;
    }
    throw this.stream.error(`expected ${what} name`);
  }
  parseMapLiteral() {
    this.stream.expectSymbol("{");
    const entries = [];
    if (!this.stream.checkSymbol("}")) {
      for (;;) {
        const key = this.parseName("property key");
        this.stream.expectSymbol(":");
        entries.push({ key, expr: this.parseExpression() });
        if (!this.stream.matchSymbol(",")) {
          break;
        }
      }
    }
    this.stream.expectSymbol("}");
    return { kind: "map", entries };
  }
  parseExpression() {
    return this.parseOr();
  }
  parseOr() {
    let left = this.parseAnd();
    while (this.stream.matchKeyword("OR")) {
      left = { kind: "binary", op: "OR", left, right: this.parseAnd() };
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
      return { kind: "unary", op: "NOT", expr: this.parseNot() };
    }
    return this.parseComparison();
  }
  parseComparison() {
    let left = this.parseAdditive();
    for (;;) {
      if (this.stream.matchKeyword("IS")) {
        const negated = Boolean(this.stream.matchKeyword("NOT"));
        this.stream.expectKeyword("NULL");
        left = { kind: "isNull", expr: left, negated };
        continue;
      }
      if (this.stream.matchKeyword("IN")) {
        left = { kind: "binary", op: "IN", left, right: this.parseAdditive() };
        continue;
      }
      if (this.stream.matchKeyword("CONTAINS")) {
        left = { kind: "binary", op: "CONTAINS", left, right: this.parseAdditive() };
        continue;
      }
      if (this.stream.matchKeyword("STARTS")) {
        this.stream.expectKeyword("WITH");
        left = { kind: "binary", op: "STARTS WITH", left, right: this.parseAdditive() };
        continue;
      }
      if (this.stream.matchKeyword("ENDS")) {
        this.stream.expectKeyword("WITH");
        left = { kind: "binary", op: "ENDS WITH", left, right: this.parseAdditive() };
        continue;
      }
      const token = this.stream.peek();
      if (token.type === "SYMBOL" && ["=", "<>", "!=", "<", ">", "<=", ">=", "=~"].includes(token.value)) {
        this.stream.next();
        left = { kind: "binary", op: token.value, left, right: this.parseAdditive() };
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
      } else if (this.stream.checkSymbol("-")) {
        const next = this.stream.peek(1);
        if (next.type === "SYMBOL" && (next.value === "[" || next.value === "(")) {
          break;
        }
        this.stream.next();
        left = { kind: "binary", op: "-", left, right: this.parseMultiplicative() };
      } else {
        break;
      }
    }
    return left;
  }
  parseMultiplicative() {
    let left = this.parseUnary();
    for (;;) {
      if (this.stream.matchSymbol("*")) {
        left = { kind: "binary", op: "*", left, right: this.parseUnary() };
      } else if (this.stream.matchSymbol("/")) {
        left = { kind: "binary", op: "/", left, right: this.parseUnary() };
      } else if (this.stream.matchSymbol("%")) {
        left = { kind: "binary", op: "%", left, right: this.parseUnary() };
      } else {
        break;
      }
    }
    return left;
  }
  parseUnary() {
    if (this.stream.checkSymbol("-")) {
      const next = this.stream.peek(1);
      if (next.type === "NUMBER" || next.type === "IDENT" || next.type === "PARAM") {
        this.stream.next();
        return { kind: "unary", op: "-", expr: this.parseUnary() };
      }
    }
    if (this.stream.matchSymbol("+")) {
      return this.parseUnary();
    }
    return this.parsePrimary();
  }
  parsePrimary() {
    const token = this.stream.peek();
    if (token.type === "NUMBER" || token.type === "STRING") {
      this.stream.next();
      return { kind: "literal", value: token.value };
    }
    if (token.type === "PARAM") {
      this.stream.next();
      return { kind: "param", name: token.value };
    }
    if (this.stream.matchKeyword("TRUE")) {
      return { kind: "literal", value: true };
    }
    if (this.stream.matchKeyword("FALSE")) {
      return { kind: "literal", value: false };
    }
    if (this.stream.matchKeyword("NULL")) {
      return { kind: "literal", value: null };
    }
    if (this.stream.matchKeyword("CASE")) {
      return this.parseCase();
    }
    if (this.stream.matchSymbol("(")) {
      const expr = this.parseExpression();
      this.stream.expectSymbol(")");
      return this.parsePostfix(expr);
    }
    if (this.stream.matchSymbol("[")) {
      const items = [];
      if (!this.stream.checkSymbol("]")) {
        for (;;) {
          items.push(this.parseExpression());
          if (!this.stream.matchSymbol(",")) {
            break;
          }
        }
      }
      this.stream.expectSymbol("]");
      return this.parsePostfix({ kind: "list", items });
    }
    if (this.stream.checkSymbol("{")) {
      return this.parseMapLiteral();
    }
    if (token.type === "IDENT") {
      const name = this.stream.next().value;
      if (this.stream.matchSymbol("(")) {
        const args = [];
        let distinct = false;
        if (this.stream.matchKeyword("DISTINCT")) {
          distinct = true;
        }
        if (this.stream.matchSymbol("*")) {
          args.push({ kind: "star" });
        } else if (!this.stream.checkSymbol(")")) {
          for (;;) {
            args.push(this.parseExpression());
            if (!this.stream.matchSymbol(",")) {
              break;
            }
          }
        }
        this.stream.expectSymbol(")");
        const call = { kind: "call", name: name.toLowerCase(), args, distinct };
        return this.parsePostfix(call);
      }
      return this.parsePostfix({ kind: "variable", name });
    }
    throw this.stream.error(`unexpected ${token.raw || token.type} in expression`);
  }
  parseCase() {
    let subject = null;
    if (!this.stream.checkKeyword("WHEN")) {
      subject = this.parseExpression();
    }
    const branches = [];
    while (this.stream.matchKeyword("WHEN")) {
      const condition = this.parseExpression();
      this.stream.expectKeyword("THEN");
      branches.push({ condition, value: this.parseExpression() });
    }
    let otherwise = null;
    if (this.stream.matchKeyword("ELSE")) {
      otherwise = this.parseExpression();
    }
    this.stream.expectKeyword("END");
    return { kind: "case", subject, branches, otherwise };
  }
  parsePostfix(expr) {
    let current = expr;
    for (;;) {
      if (this.stream.matchSymbol(".")) {
        current = { kind: "prop", object: current, prop: this.parseName("property") };
        continue;
      }
      if (this.stream.matchSymbol("[")) {
        const index = this.parseExpression();
        this.stream.expectSymbol("]");
        current = { kind: "index", object: current, index };
        continue;
      }
      break;
    }
    return current;
  }
}
export function expressionToString(expr) {
  if (!expr) {
    return "";
  }
  switch (expr.kind) {
    case "literal":
      return typeof expr.value === "string" ? `'${expr.value}'` : String(expr.value);
    case "variable":
      return expr.name;
    case "param":
      return `$${expr.name}`;
    case "prop":
      return `${expressionToString(expr.object)}.${expr.prop}`;
    case "call":
      return `${expr.name}(${expr.args.map(expressionToString).join(", ")})`;
    case "binary":
      return `${expressionToString(expr.left)} ${expr.op} ${expressionToString(expr.right)}`;
    case "unary":
      return `${expr.op} ${expressionToString(expr.expr)}`;
    case "list":
      return `[${expr.items.map(expressionToString).join(", ")}]`;
    case "map":
      return `{${expr.entries.map((e) => `${e.key}: ${expressionToString(e.expr)}`).join(", ")}}`;
    case "star":
      return "*";
    case "isNull":
      return `${expressionToString(expr.expr)} IS ${expr.negated ? "NOT " : ""}NULL`;
    case "index":
      return `${expressionToString(expr.object)}[${expressionToString(expr.index)}]`;
    case "case":
      return "CASE ... END";
    default:
      return expr.kind;
  }
}
export function collectVariables(expr, into = new Set()) {
  if (!expr || typeof expr !== "object") {
    return into;
  }
  if (expr.kind === "variable") {
    into.add(expr.name);
  }
  for (const value of Object.values(expr)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        collectVariables(item, into);
      }
    } else if (value && typeof value === "object") {
      collectVariables(value, into);
    }
  }
  return into;
}
export function containsAggregate(expr) {
  if (!expr || typeof expr !== "object") {
    return false;
  }
  if (expr.kind === "call" && AGGREGATE_FUNCTIONS.has(expr.name)) {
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
