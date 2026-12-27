import { tokenize, describeToken } from "./lexer.mjs";
import { PawError } from "./values.mjs";
export class ParseError extends PawError {
  constructor(message, token) {
    const where = token ? " at " + token.line + ":" + token.column : "";
    super("parse_error", message + where);
    this.name = "ParseError";
    this.token = token || null;
  }
}
const PRECEDENCE = {
  "!": 1,
  "=": 2,
  orelse: 3,
  andalso: 4,
  "==": 5,
  "/=": 5,
  "=<": 5,
  "<": 5,
  ">=": 5,
  ">": 5,
  "=:=": 5,
  "=/=": 5,
  "++": 6,
  "--": 6,
  "+": 7,
  "-": 7,
  bor: 7,
  bxor: 7,
  bsl: 7,
  bsr: 7,
  or: 7,
  xor: 7,
  "*": 8,
  "/": 8,
  div: 8,
  rem: 8,
  band: 8,
  and: 8,
};
const RIGHT_ASSOC = new Set(["=", "++", "--", "!"]);
export class Parser {
  constructor(source) {
    this.source = String(source);
    this.tokens = tokenize(this.source);
    this.pos = 0;
  }
  peek(offset = 0) {
    const index = Math.min(this.pos + offset, this.tokens.length - 1);
    return this.tokens[index];
  }
  next() {
    const token = this.peek();
    if (this.pos < this.tokens.length - 1) {
      this.pos += 1;
    }
    return token;
  }
  atEnd() {
    return this.peek().type === "eof";
  }
  checkOp(value) {
    const token = this.peek();
    return token.type === "op" && token.value === value;
  }
  checkKeyword(value) {
    const token = this.peek();
    return token.type === "keyword" && token.value === value;
  }
  checkAtom(value) {
    const token = this.peek();
    return token.type === "atom" && (value === undefined || token.value === value);
  }
  matchOp(value) {
    if (this.checkOp(value)) {
      this.next();
      return true;
    }
    return false;
  }
  matchKeyword(value) {
    if (this.checkKeyword(value)) {
      this.next();
      return true;
    }
    return false;
  }
  expectOp(value) {
    if (!this.matchOp(value)) {
      this.fail("expected '" + value + "' but found " + describeToken(this.peek()));
    }
  }
  expectKeyword(value) {
    if (!this.matchKeyword(value)) {
      this.fail("expected '" + value + "' but found " + describeToken(this.peek()));
    }
  }
  fail(message) {
    throw new ParseError(message, this.peek());
  }
  parseModule() {
    const mod = {
      kind: "module",
      name: null,
      exports: [],
      imports: [],
      records: {},
      attributes: {},
      functions: {},
      functionList: [],
    };
    while (!this.atEnd()) {
      if (this.checkOp("-")) {
        this.parseAttribute(mod);
      } else {
        this.parseFunctionDefinition(mod);
      }
    }
    return mod;
  }
  parseAttribute(mod) {
    this.expectOp("-");
    const nameToken = this.next();
    if (nameToken.type !== "atom") {
      this.fail("expected attribute name");
    }
    const name = nameToken.value;
    this.expectOp("(");
    if (name === "module") {
      const token = this.next();
      if (token.type !== "atom") this.fail("module name must be an atom");
      mod.name = token.value;
      this.expectOp(")");
      this.expectOp(".");
      return;
    }
    if (name === "export") {
      const list = this.parseFunctionRefList();
      mod.exports.push(...list);
      this.expectOp(")");
      this.expectOp(".");
      return;
    }
    if (name === "import") {
      const token = this.next();
      if (token.type !== "atom") this.fail("import module must be an atom");
      this.expectOp(",");
      const list = this.parseFunctionRefList();
      mod.imports.push({ module: token.value, functions: list });
      this.expectOp(")");
      this.expectOp(".");
      return;
    }
    if (name === "record") {
      const token = this.next();
      if (token.type !== "atom") this.fail("record name must be an atom");
      this.expectOp(",");
      this.expectOp("{");
      const fields = [];
      if (!this.checkOp("}")) {
        for (;;) {
          const field = this.next();
          if (field.type !== "atom") this.fail("record field must be an atom");
          let defaultValue = null;
          if (this.matchOp("=")) {
            defaultValue = this.parseExpression();
          }
          if (this.matchOp("::")) {
            this.skipType();
          }
          fields.push({ name: field.value, defaultValue });
          if (!this.matchOp(",")) break;
        }
      }
      this.expectOp("}");
      this.expectOp(")");
      this.expectOp(".");
      mod.records[token.value] = { name: token.value, fields };
      return;
    }
    if (name === "define") {
      const token = this.next();
      const macroName = token.value;
      let macroArgs = null;
      if (this.matchOp("(")) {
        macroArgs = [];
        if (!this.checkOp(")")) {
          for (;;) {
            macroArgs.push(this.next().value);
            if (!this.matchOp(",")) break;
          }
        }
        this.expectOp(")");
      }
      this.expectOp(",");
      const body = this.parseExpression();
      this.expectOp(")");
      this.expectOp(".");
      mod.attributes.define = mod.attributes.define || {};
      mod.attributes.define[macroName] = { args: macroArgs, body };
      return;
    }
    const value = this.parseTermLiteral();
    this.expectOp(")");
    this.expectOp(".");
    if (!mod.attributes[name]) {
      mod.attributes[name] = [];
    }
    mod.attributes[name].push(value);
  }
  skipType() {
    let depth = 0;
    while (!this.atEnd()) {
      const token = this.peek();
      if (depth === 0 && (this.checkOp(",") || this.checkOp("}") || this.checkOp(")"))) {
        return;
      }
      if (this.checkOp("(") || this.checkOp("[") || this.checkOp("{")) depth += 1;
      if (this.checkOp(")") || this.checkOp("]") || this.checkOp("}")) depth -= 1;
      this.next();
    }
  }
  parseFunctionRefList() {
    this.expectOp("[");
    const refs = [];
    if (!this.checkOp("]")) {
      for (;;) {
        const name = this.next();
        if (name.type !== "atom") this.fail("expected function name in list");
        this.expectOp("/");
        const arity = this.next();
        if (arity.type !== "integer") this.fail("expected arity");
        refs.push({ name: name.value, arity: arity.value });
        if (!this.matchOp(",")) break;
      }
    }
    this.expectOp("]");
    return refs;
  }
  parseTermLiteral() {
    const token = this.peek();
    if (token.type === "atom") {
      this.next();
      return { kind: "atom", value: token.value };
    }
    if (token.type === "integer" || token.type === "float" || token.type === "string") {
      this.next();
      return { kind: "literal", value: token.value };
    }
    if (this.checkOp("[")) {
      this.next();
      const items = [];
      if (!this.checkOp("]")) {
        for (;;) {
          items.push(this.parseTermLiteral());
          if (!this.matchOp(",")) break;
        }
      }
      this.expectOp("]");
      return { kind: "list", items, tail: null };
    }
    if (this.checkOp("{")) {
      this.next();
      const items = [];
      if (!this.checkOp("}")) {
        for (;;) {
          items.push(this.parseTermLiteral());
          if (!this.matchOp(",")) break;
        }
      }
      this.expectOp("}");
      return { kind: "tuple", items };
    }
    if (this.checkOp("-")) {
      this.next();
      const inner = this.parseTermLiteral();
      if (inner.kind === "literal" && typeof inner.value === "number") {
        return { kind: "literal", value: -inner.value };
      }
      return { kind: "unary", op: "-", expr: inner };
    }
    if (token.type === "variable") {
      this.next();
      return { kind: "variable", name: token.value };
    }
    return this.parseExpression();
  }
  parseFunctionDefinition(mod) {
    const nameToken = this.next();
    if (nameToken.type !== "atom") {
      this.fail("expected function name, found " + describeToken(nameToken));
    }
    const name = nameToken.value;
    const clauses = [];
    for (;;) {
      const clause = this.parseClause(name);
      clauses.push(clause);
      if (this.matchOp(";")) {
        const nextName = this.peek();
        if (nextName.type === "atom" && nextName.value === name) {
          this.next();
          continue;
        }
        this.fail("expected clause for " + name);
      }
      break;
    }
    this.expectOp(".");
    const arity = clauses[0].params.length;
    for (const clause of clauses) {
      if (clause.params.length !== arity) {
        this.fail("clauses of " + name + " have different arities");
      }
    }
    const key = name + "/" + arity;
    const definition = { kind: "function", name, arity, clauses };
    mod.functions[key] = definition;
    mod.functionList.push(definition);
    return definition;
  }
  parseClause(name) {
    this.expectOp("(");
    const params = this.parsePatternList(")");
    this.expectOp(")");
    let guard = null;
    if (this.matchKeyword("when")) {
      guard = this.parseGuard();
    }
    this.expectOp("->");
    const body = this.parseExpressionSequence();
    return { name: name || null, params, guard, body };
  }
  parseGuard() {
    let guard = this.parseExpression();
    for (;;) {
      if (this.matchOp(";")) {
        const right = this.parseExpression();
        guard = { kind: "binary", op: "orelse", left: guard, right };
        continue;
      }
      if (this.checkOp(",")) {
        const after = this.peek(1);
        if (after.type === "op" && after.value === "->") {
          break;
        }
        const saved = this.pos;
        this.next();
        try {
          const right = this.parseExpression();
          if (this.checkOp("->")) {
            guard = { kind: "binary", op: "andalso", left: guard, right };
            continue;
          }
          guard = { kind: "binary", op: "andalso", left: guard, right };
          continue;
        } catch (error) {
          this.pos = saved;
          break;
        }
      }
      break;
    }
    return guard;
  }
  parsePatternList(closer) {
    const patterns = [];
    if (this.checkOp(closer)) {
      return patterns;
    }
    for (;;) {
      patterns.push(this.parsePattern());
      if (!this.matchOp(",")) break;
    }
    return patterns;
  }
  parsePattern() {
    let left = this.parsePatternPrimary();
    if (this.checkOp("=")) {
      this.next();
      const right = this.parsePattern();
      return { kind: "patternAlias", left, right };
    }
    return left;
  }
  parsePatternPrimary() {
    const token = this.peek();
    if (this.matchOp("^")) {
      const variable = this.next();
      if (variable.type !== "variable") this.fail("expected variable after ^");
      return { kind: "pin", name: variable.value };
    }
    if (token.type === "variable") {
      this.next();
      return { kind: "variable", name: token.value };
    }
    if (token.type === "atom") {
      this.next();
      return { kind: "atom", value: token.value };
    }
    if (token.type === "integer" || token.type === "float" || token.type === "string") {
      this.next();
      return { kind: "literal", value: token.value };
    }
    if (this.checkOp("-")) {
      const saved = this.pos;
      this.next();
      const number = this.peek();
      if (number.type === "integer" || number.type === "float") {
        this.next();
        return { kind: "literal", value: -number.value };
      }
      this.pos = saved;
    }
    if (this.matchOp("{")) {
      const items = [];
      if (!this.checkOp("}")) {
        for (;;) {
          items.push(this.parsePattern());
          if (!this.matchOp(",")) break;
        }
      }
      this.expectOp("}");
      return { kind: "tuplePattern", items };
    }
    if (this.matchOp("[")) {
      const items = [];
      let tail = null;
      if (!this.checkOp("]")) {
        for (;;) {
          items.push(this.parsePattern());
          if (this.matchOp("|")) {
            tail = this.parsePattern();
            break;
          }
          if (!this.matchOp(",")) break;
        }
      }
      this.expectOp("]");
      return { kind: "listPattern", items, tail };
    }
    if (this.checkOp("#")) {
      const after = this.peek(1);
      if (after.type === "op" && after.value === "{") {
        this.next();
        this.next();
        const entries = [];
        if (!this.checkOp("}")) {
          for (;;) {
            const key = this.parseExpression();
            if (!this.matchOp(":=") && !this.matchOp("=>")) {
              this.fail("expected := in map pattern");
            }
            const value = this.parsePattern();
            entries.push({ key, value });
            if (!this.matchOp(",")) break;
          }
        }
        this.expectOp("}");
        return { kind: "mapPattern", entries };
      }
      if (after.type === "atom") {
        this.next();
        const recordName = this.next().value;
        this.expectOp("{");
        const fields = [];
        if (!this.checkOp("}")) {
          for (;;) {
            const field = this.next();
            if (field.type !== "atom") this.fail("record field must be atom");
            this.expectOp("=");
            const pattern = this.parsePattern();
            fields.push({ name: field.value, pattern });
            if (!this.matchOp(",")) break;
          }
        }
        this.expectOp("}");
        return { kind: "recordPattern", record: recordName, fields };
      }
    }
    if (this.checkOp("<<")) {
      this.next();
      const segments = [];
      if (!this.checkOp(">>")) {
        for (;;) {
          const pattern = this.parsePatternPrimary();
          let size = null;
          if (this.matchOp(":")) {
            size = this.parseExpression();
          }
          let type = null;
          if (this.matchOp("/")) {
            type = this.next().value;
            while (this.matchOp("-")) {
              type += "-" + this.next().value;
            }
          }
          segments.push({ pattern, size, type });
          if (!this.matchOp(",")) break;
        }
      }
      this.expectOp(">>");
      return { kind: "binaryPattern", segments };
    }
    if (this.matchOp("(")) {
      const inner = this.parsePattern();
      this.expectOp(")");
      return inner;
    }
    this.fail("expected pattern, found " + describeToken(token));
  }
  parseExpressionSequence() {
    const expressions = [this.parseExpression()];
    while (this.checkOp(",")) {
      const after = this.peek(1);
      if (after.type === "op" && (after.value === "->" || after.value === ".")) {
        break;
      }
      this.next();
      expressions.push(this.parseExpression());
    }
    return expressions;
  }
  parseExpression(minPrecedence = 0) {
    let left = this.parseUnary();
    for (;;) {
      const token = this.peek();
      let op = null;
      if (token.type === "op" && PRECEDENCE[token.value] !== undefined) {
        op = token.value;
      } else if (token.type === "keyword" && PRECEDENCE[token.value] !== undefined) {
        op = token.value;
      }
      if (!op) {
        break;
      }
      const precedence = PRECEDENCE[op];
      if (precedence < minPrecedence) {
        break;
      }
      this.next();
      const nextMin = RIGHT_ASSOC.has(op) ? precedence : precedence + 1;
      const right = this.parseExpression(nextMin);
      if (op === "=") {
        left = { kind: "match", pattern: expressionToPattern(left), expr: right };
      } else if (op === "!") {
        left = { kind: "send", target: left, message: right };
      } else {
        left = { kind: "binary", op, left, right };
      }
    }
    return left;
  }
  parseUnary() {
    if (this.checkOp("-") || this.checkOp("+")) {
      const op = this.next().value;
      const expr = this.parseUnary();
      return { kind: "unary", op, expr };
    }
    if (this.checkKeyword("not") || this.checkKeyword("bnot")) {
      const op = this.next().value;
      const expr = this.parseUnary();
      return { kind: "unary", op, expr };
    }
    if (this.checkOp("?")) {
      this.next();
      const name = this.next();
      let args = null;
      if (this.matchOp("(")) {
        args = this.parseArgumentList();
        this.expectOp(")");
      }
      return { kind: "macro", name: name.value, args };
    }
    return this.parsePostfix(this.parsePrimary());
  }
  parsePostfix(expr) {
    for (;;) {
      if (this.checkOp("#")) {
        const after = this.peek(1);
        if (after.type === "atom") {
          const saved = this.pos;
          this.next();
          const recordName = this.next().value;
          if (this.matchOp(".")) {
            const field = this.next();
            if (field.type !== "atom") this.fail("record field must be atom");
            expr = { kind: "recordAccess", expr, record: recordName, field: field.value };
            continue;
          }
          if (this.checkOp("{")) {
            this.next();
            const fields = this.parseRecordFields();
            this.expectOp("}");
            expr = { kind: "recordUpdate", expr, record: recordName, fields };
            continue;
          }
          this.pos = saved;
          break;
        }
        if (after.type === "op" && after.value === "{") {
          this.next();
          this.next();
          const entries = this.parseMapEntries();
          this.expectOp("}");
          expr = { kind: "mapUpdate", expr, entries };
          continue;
        }
        break;
      }
      break;
    }
    return expr;
  }
  parseRecordFields() {
    const fields = [];
    if (this.checkOp("}")) {
      return fields;
    }
    for (;;) {
      const field = this.next();
      if (field.type !== "atom") this.fail("record field must be atom");
      this.expectOp("=");
      const value = this.parseExpression();
      fields.push({ name: field.value, value });
      if (!this.matchOp(",")) break;
    }
    return fields;
  }
  parseMapEntries() {
    const entries = [];
    if (this.checkOp("}")) {
      return entries;
    }
    for (;;) {
      const key = this.parseExpression();
      let mode = "=>";
      if (this.matchOp(":=")) {
        mode = ":=";
      } else if (this.matchOp("=>")) {
        mode = "=>";
      } else {
        this.fail("expected => or := in map");
      }
      const value = this.parseExpression();
      entries.push({ key, value, mode });
      if (!this.matchOp(",")) break;
    }
    return entries;
  }
  parseArgumentList() {
    const args = [];
    if (this.checkOp(")")) {
      return args;
    }
    for (;;) {
      args.push(this.parseExpression());
      if (!this.matchOp(",")) break;
    }
    return args;
  }
  parsePrimary() {
    const token = this.peek();
    if (token.type === "integer" || token.type === "float" || token.type === "string") {
      this.next();
      return { kind: "literal", value: token.value };
    }
    if (token.type === "variable") {
      this.next();
      const variable = { kind: "variable", name: token.value };
      if (this.checkOp("(")) {
        this.next();
        const args = this.parseArgumentList();
        this.expectOp(")");
        return { kind: "callVariable", callee: variable, args };
      }
      if (this.checkOp(":")) {
        this.next();
        const funExpr = this.parsePrimary();
        this.expectOp("(");
        const args = this.parseArgumentList();
        this.expectOp(")");
        return { kind: "remoteCall", module: variable, func: funExpr, args };
      }
      return variable;
    }
    if (token.type === "atom") {
      this.next();
      const name = token.value;
      if (this.checkOp(":")) {
        this.next();
        const funToken = this.peek();
        let func;
        if (funToken.type === "atom") {
          this.next();
          func = { kind: "atom", value: funToken.value };
        } else {
          func = this.parsePrimary();
        }
        this.expectOp("(");
        const args = this.parseArgumentList();
        this.expectOp(")");
        return {
          kind: "remoteCall",
          module: { kind: "atom", value: name },
          func,
          args,
        };
      }
      if (this.checkOp("(")) {
        this.next();
        const args = this.parseArgumentList();
        this.expectOp(")");
        return { kind: "call", name, args };
      }
      return { kind: "atom", value: name };
    }
    if (this.checkKeyword("case")) {
      return this.parseCase();
    }
    if (this.checkKeyword("if")) {
      return this.parseIf();
    }
    if (this.checkKeyword("receive")) {
      return this.parseReceive();
    }
    if (this.checkKeyword("try")) {
      return this.parseTry();
    }
    if (this.checkKeyword("begin")) {
      this.next();
      const body = this.parseExpressionSequence();
      this.expectKeyword("end");
      return { kind: "begin", body };
    }
    if (this.checkKeyword("fun")) {
      return this.parseFun();
    }
    if (this.checkKeyword("maybe")) {
      return this.parseMaybe();
    }
    if (this.matchOp("(")) {
      const inner = this.parseExpression();
      if (this.checkOp(",")) {
        const items = [inner];
        while (this.matchOp(",")) {
          items.push(this.parseExpression());
        }
        this.expectOp(")");
        return { kind: "tuple", items };
      }
      this.expectOp(")");
      return inner;
    }
    if (this.matchOp("{")) {
      const items = [];
      if (!this.checkOp("}")) {
        for (;;) {
          items.push(this.parseExpression());
          if (!this.matchOp(",")) break;
        }
      }
      this.expectOp("}");
      return { kind: "tuple", items };
    }
    if (this.checkOp("[")) {
      return this.parseList();
    }
    if (this.checkOp("#")) {
      const after = this.peek(1);
      if (after.type === "op" && after.value === "{") {
        this.next();
        this.next();
        if (this.checkOp("}")) {
          this.next();
          return { kind: "map", entries: [] };
        }
        const saved = this.pos;
        try {
          const key = this.parseExpression();
          this.expectOp("=>");
          const value = this.parseExpression();
          if (this.matchOp("||")) {
            const qualifiers = this.parseQualifiers();
            this.expectOp("}");
            return { kind: "mapComprehension", key, value, qualifiers };
          }
          this.pos = saved;
        } catch (error) {
          this.pos = saved;
        }
        const entries = this.parseMapEntries();
        this.expectOp("}");
        return { kind: "map", entries };
      }
      if (after.type === "atom") {
        this.next();
        const recordName = this.next().value;
        this.expectOp("{");
        const fields = this.parseRecordFields();
        this.expectOp("}");
        return { kind: "recordCreate", record: recordName, fields };
      }
    }
    if (this.checkOp("<<")) {
      this.next();
      const segments = [];
      if (!this.checkOp(">>")) {
        for (;;) {
          const expr = this.parseExpression(9);
          let size = null;
          if (this.matchOp(":")) {
            size = this.parseExpression(9);
          }
          let type = null;
          if (this.matchOp("/")) {
            type = String(this.next().value);
            while (this.matchOp("-")) {
              type += "-" + String(this.next().value);
            }
          }
          segments.push({ expr, size, type });
          if (!this.matchOp(",")) break;
        }
      }
      this.expectOp(">>");
      return { kind: "binary", segments };
    }
    this.fail("unexpected " + describeToken(token));
  }
  parseList() {
    this.expectOp("[");
    if (this.checkOp("]")) {
      this.next();
      return { kind: "list", items: [], tail: null };
    }
    const first = this.parseExpression();
    if (this.matchOp("||")) {
      const qualifiers = this.parseQualifiers();
      this.expectOp("]");
      return { kind: "listComprehension", expr: first, qualifiers };
    }
    const items = [first];
    let tail = null;
    while (this.matchOp(",")) {
      items.push(this.parseExpression());
    }
    if (this.matchOp("|")) {
      tail = this.parseExpression();
    }
    this.expectOp("]");
    return { kind: "list", items, tail };
  }
  parseQualifiers() {
    const qualifiers = [];
    for (;;) {
      const saved = this.pos;
      try {
        const pattern = this.parsePattern();
        if (this.matchOp("<-")) {
          const source = this.parseExpression();
          qualifiers.push({ kind: "generator", pattern, source });
        } else if (this.matchOp("<=")) {
          const source = this.parseExpression();
          qualifiers.push({ kind: "binaryGenerator", pattern, source });
        } else {
          this.pos = saved;
          const filter = this.parseExpression();
          qualifiers.push({ kind: "filter", expr: filter });
        }
      } catch (error) {
        this.pos = saved;
        const filter = this.parseExpression();
        qualifiers.push({ kind: "filter", expr: filter });
      }
      if (!this.matchOp(",")) break;
    }
    return qualifiers;
  }
  parseCase() {
    this.expectKeyword("case");
    const expr = this.parseExpression();
    this.expectKeyword("of");
    const clauses = this.parseClauses();
    this.expectKeyword("end");
    return { kind: "case", expr, clauses };
  }
  parseClauses() {
    const clauses = [];
    for (;;) {
      const pattern = this.parsePattern();
      let guard = null;
      if (this.matchKeyword("when")) {
        guard = this.parseGuard();
      }
      this.expectOp("->");
      const body = this.parseExpressionSequence();
      clauses.push({ pattern, guard, body });
      if (this.matchOp(";")) {
        continue;
      }
      break;
    }
    return clauses;
  }
  parseIf() {
    this.expectKeyword("if");
    const clauses = [];
    for (;;) {
      const guard = this.parseGuard();
      this.expectOp("->");
      const body = this.parseExpressionSequence();
      clauses.push({ guard, body });
      if (this.matchOp(";")) {
        continue;
      }
      break;
    }
    this.expectKeyword("end");
    return { kind: "if", clauses };
  }
  parseReceive() {
    this.expectKeyword("receive");
    let clauses = [];
    let afterTimeout = null;
    let afterBody = null;
    if (!this.checkKeyword("after")) {
      clauses = this.parseClauses();
    }
    if (this.matchKeyword("after")) {
      afterTimeout = this.parseExpression();
      this.expectOp("->");
      afterBody = this.parseExpressionSequence();
    }
    this.expectKeyword("end");
    return { kind: "receive", clauses, afterTimeout, afterBody };
  }
  parseTry() {
    this.expectKeyword("try");
    const body = this.parseExpressionSequence();
    let ofClauses = null;
    let catchClauses = [];
    let afterBody = null;
    if (this.matchKeyword("of")) {
      ofClauses = this.parseClauses();
    }
    if (this.matchKeyword("catch")) {
      for (;;) {
        let errorClass = null;
        const saved = this.pos;
        const first = this.peek();
        if (first.type === "atom" && this.peek(1).type === "op" && this.peek(1).value === ":") {
          errorClass = this.next().value;
          this.next();
        } else if (first.type === "variable" && this.peek(1).type === "op" && this.peek(1).value === ":") {
          errorClass = { variable: this.next().value };
          this.next();
        } else {
          this.pos = saved;
        }
        const pattern = this.parsePattern();
        let stackVariable = null;
        if (this.checkOp(":")) {
          const after = this.peek(1);
          if (after.type === "variable") {
            this.next();
            stackVariable = this.next().value;
          }
        }
        let guard = null;
        if (this.matchKeyword("when")) {
          guard = this.parseGuard();
        }
        this.expectOp("->");
        const clauseBody = this.parseExpressionSequence();
        catchClauses.push({ errorClass, pattern, stackVariable, guard, body: clauseBody });
        if (this.matchOp(";")) {
          if (this.checkKeyword("after") || this.checkKeyword("end")) break;
          continue;
        }
        break;
      }
    }
    if (this.matchKeyword("after")) {
      afterBody = this.parseExpressionSequence();
    }
    this.expectKeyword("end");
    return { kind: "try", body, ofClauses, catchClauses, afterBody };
  }
  parseMaybe() {
    this.expectKeyword("maybe");
    const body = this.parseExpressionSequence();
    let elseClauses = [];
    if (this.matchKeyword("else")) {
      elseClauses = this.parseClauses();
    }
    this.expectKeyword("end");
    return { kind: "maybe", body, elseClauses };
  }
  parseFun() {
    this.expectKeyword("fun");
    const token = this.peek();
    if (token.type === "atom" && this.peek(1).type === "op" && this.peek(1).value === "/") {
      const name = this.next().value;
      this.next();
      const arity = this.next();
      if (arity.type !== "integer") this.fail("expected arity after /");
      return { kind: "funRef", module: null, name, arity: arity.value };
    }
    if (token.type === "atom" && this.peek(1).type === "op" && this.peek(1).value === ":") {
      const moduleName = this.next().value;
      this.next();
      const nameToken = this.next();
      if (nameToken.type !== "atom") this.fail("expected function name");
      this.expectOp("/");
      const arity = this.next();
      if (arity.type !== "integer") this.fail("expected arity after /");
      return { kind: "funRef", module: moduleName, name: nameToken.value, arity: arity.value };
    }
    let selfName = null;
    if (token.type === "variable") {
      const after = this.peek(1);
      if (after.type === "op" && after.value === "(") {
        selfName = this.next().value;
      }
    }
    const clauses = [];
    for (;;) {
      this.expectOp("(");
      const params = this.parsePatternList(")");
      this.expectOp(")");
      let guard = null;
      if (this.matchKeyword("when")) {
        guard = this.parseGuard();
      }
      this.expectOp("->");
      const body = this.parseExpressionSequence();
      clauses.push({ params, guard, body });
      if (this.matchOp(";")) {
        continue;
      }
      break;
    }
    this.expectKeyword("end");
    return { kind: "fun", selfName, clauses };
  }
  parseExpressionTop() {
    const expressions = this.parseExpressionSequence();
    this.matchOp(".");
    if (!this.atEnd()) {
      this.fail("trailing tokens: " + describeToken(this.peek()));
    }
    return expressions;
  }
}
export function expressionToPattern(expr) {
  switch (expr.kind) {
    case "variable":
    case "atom":
    case "literal":
    case "pin":
      return expr;
    case "tuple":
      return { kind: "tuplePattern", items: expr.items.map(expressionToPattern) };
    case "list":
      return {
        kind: "listPattern",
        items: expr.items.map(expressionToPattern),
        tail: expr.tail ? expressionToPattern(expr.tail) : null,
      };
    case "map":
      return {
        kind: "mapPattern",
        entries: expr.entries.map((entry) => ({
          key: entry.key,
          value: expressionToPattern(entry.value),
        })),
      };
    case "unary":
      if (expr.op === "-" && expr.expr.kind === "literal") {
        return { kind: "literal", value: -expr.expr.value };
      }
      throw new PawError("bad_pattern", "unary expression is not a pattern");
    case "match":
      return {
        kind: "patternAlias",
        left: expr.pattern,
        right: expressionToPattern(expr.expr),
      };
    case "binary":
      return {
        kind: "binaryPattern",
        segments: expr.segments.map((segment) => ({
          pattern: expressionToPattern(segment.expr),
          size: segment.size,
          type: segment.type,
        })),
      };
    case "recordCreate":
      return {
        kind: "recordPattern",
        record: expr.record,
        fields: expr.fields.map((field) => ({
          name: field.name,
          pattern: expressionToPattern(field.value),
        })),
      };
    default:
      throw new PawError("bad_pattern", "not a pattern: " + expr.kind);
  }
}
export function parseModule(source) {
  return new Parser(source).parseModule();
}
export function parseExpression(source) {
  const expressions = new Parser(source).parseExpressionTop();
  if (expressions.length === 1) {
    return expressions[0];
  }
  return { kind: "begin", body: expressions };
}
export function parseExpressions(source) {
  return new Parser(source).parseExpressionTop();
}
export function collectVariables(node, out = new Set()) {
  if (!node || typeof node !== "object") {
    return out;
  }
  if (node.kind === "variable" && node.name !== "_") {
    out.add(node.name);
  }
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        collectVariables(item, out);
      }
    } else if (value && typeof value === "object") {
      collectVariables(value, out);
    }
  }
  return out;
}
export function astStats(node) {
  const counts = {};
  const walk = (current) => {
    if (!current || typeof current !== "object") return;
    if (current.kind) {
      counts[current.kind] = (counts[current.kind] || 0) + 1;
    }
    for (const value of Object.values(current)) {
      if (Array.isArray(value)) {
        for (const item of value) walk(item);
      } else if (value && typeof value === "object") {
        walk(value);
      }
    }
  };
  walk(node);
  return counts;
}
