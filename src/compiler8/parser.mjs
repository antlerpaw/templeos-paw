import { lex, PawSyntaxError } from "./lexer.mjs";
import { node } from "./ast.mjs";
import {
  basicType, namedType, sliceType, arrayType, mapType, chanType, ptrType,
  structType, interfaceType, funcType, BASIC_TYPES,
} from "./types.mjs";
const BIN_PREC = {
  "||": 1, "&&": 2,
  "==": 3, "!=": 3, "<": 3, "<=": 3, ">": 3, ">=": 3,
  "+": 4, "-": 4, "|": 4, "^": 4,
  "*": 5, "/": 5, "%": 5, "<<": 5, ">>": 5, "&": 5, "&^": 5,
};
const ASSIGN_OPS = new Set(["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="]);
export class Parser {
  constructor(source) {
    this.tokens = lex(source);
    this.pos = 0;
    this.allowComposite = true;
    this.allowIdentComposite = true;
    this.iotaCounter = 0;
  }
  cur() {
    return this.tokens[this.pos];
  }
  peek(off = 1) {
    return this.tokens[Math.min(this.pos + off, this.tokens.length - 1)];
  }
  atEof() {
    return this.cur().kind === "eof";
  }
  check(value) {
    return this.cur().value === value && this.cur().kind !== "eof";
  }
  checkKind(kind) {
    return this.cur().kind === kind;
  }
  advance() {
    const tok = this.cur();
    if (this.pos < this.tokens.length - 1) this.pos++;
    return tok;
  }
  match(value) {
    if (this.check(value)) {
      this.advance();
      return true;
    }
    return false;
  }
  expect(value) {
    if (!this.check(value)) this.fail(`expected ${JSON.stringify(value)}, got ${this.cur().describe()}`);
    return this.advance();
  }
  expectIdent(what = "identifier") {
    if (!this.checkKind("ident")) this.fail(`expected ${what}, got ${this.cur().describe()}`);
    return this.advance();
  }
  fail(message, tok = this.cur()) {
    throw new PawSyntaxError(message, tok.line, tok.col);
  }
  skipSemis() {
    while (this.match(";")) { /* separators */ }
  }
  save() {
    return { pos: this.pos, allowComposite: this.allowComposite, allowIdentComposite: this.allowIdentComposite };
  }
  restore(state) {
    this.pos = state.pos;
    this.allowComposite = state.allowComposite;
    this.allowIdentComposite = state.allowIdentComposite ?? true;
  }
  parseFile() {
    const tok = this.cur();
    let pkg = "main";
    this.skipSemis();
    if (this.match("package")) {
      pkg = this.expectIdent("package name").value;
    }
    const imports = [];
    const decls = [];
    for (;;) {
      this.skipSemis();
      if (this.atEof()) break;
      if (this.check("import")) {
        imports.push(...this.parseImport());
        continue;
      }
      decls.push(...this.parseTopDecl());
    }
    return node("File", { package: pkg, imports, decls }, tok);
  }
  parseImport() {
    this.expect("import");
    const out = [];
    const one = () => {
      let alias = null;
      if (this.checkKind("ident") || this.check("_") || this.check(".")) alias = this.advance().value;
      if (!this.checkKind("string")) this.fail("expected import path string");
      const path = this.advance().value;
      out.push(node("Import", { path, alias }));
    };
    if (this.match("(")) {
      for (;;) {
        this.skipSemis();
        if (this.match(")")) break;
        one();
      }
    } else {
      one();
    }
    return out;
  }
  parseTopDecl() {
    if (this.check("func")) return [this.parseFuncDecl()];
    if (this.check("var")) return this.parseVarDecl(false);
    if (this.check("const")) return this.parseVarDecl(true);
    if (this.check("type")) return this.parseTypeDecl();
    this.fail(`expected declaration, got ${this.cur().describe()}`);
  }
  parseTypeDecl() {
    this.expect("type");
    const out = [];
    const one = () => {
      const nameTok = this.expectIdent("type name");
      const alias = this.match("=");
      const type = this.parseType();
      out.push(node("TypeDecl", { name: nameTok.value, type, alias }, nameTok));
    };
    if (this.match("(")) {
      for (;;) {
        this.skipSemis();
        if (this.match(")")) break;
        one();
      }
    } else one();
    return out;
  }
  parseVarDecl(isConst) {
    this.advance();
    const out = [];
    const savedIota = this.iotaCounter;
    this.iotaCounter = 0;
    const one = () => {
      const names = [this.expectIdent("variable name").value];
      while (this.match(",")) names.push(this.expectIdent("variable name").value);
      let type = null;
      const bareSpec = this.check(")") || this.check(";") ||
        (isConst && this.checkKind("ident") && (this.peek().value === ")" || this.peek().value === ";"));
      if (!this.check("=") && !bareSpec) type = this.parseType();
      let values = [];
      if (this.match("=")) values = this.parseExprList();
      const kind = isConst ? "ConstDecl" : "VarDecl";
      out.push(node(kind, { names, type, values, iotaIndex: this.iotaCounter }));
      this.iotaCounter++;
    };
    if (this.match("(")) {
      for (;;) {
        this.skipSemis();
        if (this.match(")")) break;
        one();
      }
    } else one();
    this.iotaCounter = savedIota;
    return out;
  }
  parseFuncDecl() {
    const tok = this.expect("func");
    let receiver = null;
    if (this.check("(")) {
      const state = this.save();
      this.advance();
      if (this.checkKind("ident") && (this.peek().kind === "ident" || this.peek().value === "*" || this.peek().value === ")")) {
        const nameTok = this.advance();
        if (this.check(")")) {
          receiver = { name: "", type: namedType(nameTok.value) };
          this.advance();
        } else {
          const type = this.parseType();
          this.expect(")");
          receiver = { name: nameTok.value, type };
        }
      } else {
        this.restore(state);
      }
    }
    const nameTok = this.expectIdent("function name");
    const params = this.parseParams();
    const results = this.parseResults();
    let body = null;
    if (this.check("{")) body = this.parseBlock();
    const kind = receiver ? "MethodDecl" : "FuncDecl";
    return node(kind, { name: nameTok.value, receiver, params, results, body }, tok);
  }
  parseParams() {
    this.expect("(");
    const params = [];
    this.skipSemis();
    if (this.match(")")) return params;
    for (;;) {
      params.push(...this.parseParamGroup());
      this.skipSemis();
      if (this.match(")")) break;
      this.expect(",");
      this.skipSemis();
      if (this.match(")")) break;
    }
    return params;
  }
  parseParamGroup() {
    const state = this.save();
    const names = [];
    if (this.checkKind("ident")) {
      names.push(this.advance().value);
      while (this.check(",") && this.peek().kind === "ident") {
        const look = this.peek(2);
        if (look.value === "," || look.value === ")" || this.startsTypeAt(this.pos + 2)) {
          this.advance();
          names.push(this.advance().value);
        } else break;
      }
      if (this.startsType()) {
        const variadic = this.match("...");
        const type = this.parseType();
        return names.map((name) => ({ name, type, variadic }));
      }
      this.restore(state);
    }
    const variadic = this.match("...");
    const type = this.parseType();
    return [{ name: "", type, variadic }];
  }
  startsTypeAt(pos) {
    const tok = this.tokens[pos];
    if (!tok) return false;
    if (tok.kind === "ident") return true;
    return ["[", "*", "map", "chan", "struct", "interface", "func", "<-", "(", "..."].includes(tok.value);
  }
  startsType() {
    return this.startsTypeAt(this.pos);
  }
  parseResults() {
    if (this.check("{") || this.check(";") || this.atEof()) return [];
    if (this.check("(")) {
      const state = this.save();
      try {
        const params = this.parseParams();
        if (params.length && params.every((p) => p.name === "" || true)) return params;
        return params;
      } catch {
        this.restore(state);
        return [];
      }
    }
    if (this.startsType()) {
      const type = this.parseType();
      return [{ name: "", type, variadic: false }];
    }
    return [];
  }
  parseType() {
    const tok = this.cur();
    if (this.match("[")) {
      if (this.match("]")) return sliceType(this.parseType());
      if (this.match("...")) {
        this.expect("]");
        return arrayType(this.parseType(), null);
      }
      const lenExpr = this.parseExpr();
      this.expect("]");
      const length = lenExpr.kind === "IntLit" ? lenExpr.value : null;
      return arrayType(this.parseType(), length);
    }
    if (this.match("map")) {
      this.expect("[");
      const key = this.parseType();
      this.expect("]");
      return mapType(key, this.parseType());
    }
    if (this.match("chan")) {
      if (this.match("<-")) return chanType(this.parseType(), "send");
      return chanType(this.parseType(), "both");
    }
    if (this.match("<-")) {
      this.expect("chan");
      return chanType(this.parseType(), "recv");
    }
    if (this.match("*")) return ptrType(this.parseType());
    if (this.match("struct")) return this.parseStructType();
    if (this.match("interface")) return this.parseInterfaceType();
    if (this.check("func")) {
      this.advance();
      const params = this.parseParams();
      const results = this.parseResults();
      return funcType(params.map((p) => p.type), results.map((r) => r.type));
    }
    if (this.match("(")) {
      const inner = this.parseType();
      this.expect(")");
      return inner;
    }
    if (this.checkKind("ident")) {
      let name = this.advance().value;
      if (this.match(".")) {
        const member = this.expectIdent("type name after package").value;
        name = `${name}.${member}`;
        if (BASIC_TYPES.has(name)) return BASIC_TYPES.get(name);
        return namedType(name);
      }
      if (BASIC_TYPES.has(name)) return BASIC_TYPES.get(name);
      return namedType(name);
    }
    this.fail(`expected type, got ${tok.describe()}`, tok);
  }
  parseStructType() {
    this.expect("{");
    const fields = [];
    for (;;) {
      this.skipSemis();
      if (this.match("}")) break;
      if (this.check("*")) {
        this.advance();
        const t = this.parseType();
        const base = t.name ? t.name.split(".").at(-1) : "Embedded";
        fields.push({ name: base, type: ptrType(t), embedded: true });
        continue;
      }
      const first = this.expectIdent("field name");
      if (this.check(";") || this.check("}")) {
        const t = BASIC_TYPES.get(first.value) ?? namedType(first.value);
        fields.push({ name: first.value, type: t, embedded: true });
        continue;
      }
      if (this.check(".")) {
        this.advance();
        const member = this.expectIdent("embedded type").value;
        fields.push({ name: member, type: namedType(`${first.value}.${member}`), embedded: true });
        continue;
      }
      const names = [first.value];
      while (this.match(",")) names.push(this.expectIdent("field name").value);
      const type = this.parseType();
      let tag = null;
      if (this.checkKind("string")) tag = this.advance().value;
      for (const name of names) fields.push({ name, type, tag, embedded: false });
    }
    return structType(fields);
  }
  parseInterfaceType() {
    this.expect("{");
    const methods = [];
    for (;;) {
      this.skipSemis();
      if (this.match("}")) break;
      const nameTok = this.expectIdent("method name");
      if (this.check("(")) {
        const params = this.parseParams();
        const results = this.parseResults();
        methods.push({
          name: nameTok.value,
          params: params.map((p) => p.type),
          results: results.map((r) => r.type),
        });
      } else if (this.match(".")) {
        const member = this.expectIdent("embedded interface").value;
        methods.push({ name: `${nameTok.value}.${member}`, embedded: true, params: [], results: [] });
      } else {
        methods.push({ name: nameTok.value, embedded: true, params: [], results: [] });
      }
    }
    return interfaceType(methods);
  }
  parseBlock() {
    const tok = this.expect("{");
    const stmts = [];
    for (;;) {
      this.skipSemis();
      if (this.match("}")) break;
      if (this.atEof()) this.fail("unterminated block", tok);
      stmts.push(this.parseStmt());
    }
    return node("Block", { stmts }, tok);
  }
  parseStmt() {
    this.skipSemis();
    const tok = this.cur();
    if (this.check("{")) return this.parseBlock();
    if (this.match("return")) {
      if (this.check("}") || this.check(";") || this.check("case") || this.check("default") || this.atEof()) {
        return node("Return", { values: [] }, tok);
      }
      return node("Return", { values: this.parseExprList() }, tok);
    }
    if (this.check("if")) return this.parseIf();
    if (this.check("for")) return this.parseFor();
    if (this.check("switch")) return this.parseSwitch();
    if (this.check("select")) return this.parseSelect();
    if (this.match("go")) return node("Go", { call: this.parseCallExpr() }, tok);
    if (this.match("defer")) return node("Defer", { call: this.parseCallExpr() }, tok);
    if (this.match("break")) {
      const label = this.checkKind("ident") ? this.advance().value : null;
      return node("Break", { label }, tok);
    }
    if (this.match("continue")) {
      const label = this.checkKind("ident") ? this.advance().value : null;
      return node("Continue", { label }, tok);
    }
    if (this.match("fallthrough")) return node("Fallthrough", {}, tok);
    if (this.match("goto")) {
      const label = this.expectIdent("label").value;
      return node("Goto", { label }, tok);
    }
    if (this.check("var")) return this.parseVarDecl(false)[0];
    if (this.check("const")) return this.parseVarDecl(true)[0];
    if (this.check("type")) return this.parseTypeDecl()[0];
    if (this.checkKind("ident") && this.peek().value === ":") {
      const label = this.advance().value;
      this.expect(":");
      const stmt = this.parseStmt();
      return node("Labeled", { label, stmt }, tok);
    }
    return this.parseSimpleStmt();
  }
  parseCallExpr() {
    const expr = this.parseExpr();
    if (expr.kind !== "Call") this.fail("go/defer requires a function call");
    return expr;
  }
  parseSimpleStmt() {
    const tok = this.cur();
    const exprs = this.parseExprList();
    if (this.match(":=")) {
      const names = exprs.map((e) => {
        if (e.kind !== "Ident") this.fail("short declaration requires identifiers", tok);
        return e.name;
      });
      return node("ShortDecl", { names, values: this.parseExprList() }, tok);
    }
    if (ASSIGN_OPS.has(this.cur().value)) {
      const op = this.advance().value;
      return node("Assign", { targets: exprs, op, values: this.parseExprList() }, tok);
    }
    if (this.check("<-") && exprs.length === 1) {
      this.advance();
      const value = this.parseExpr();
      return node("Send", { chan: exprs[0], value }, tok);
    }
    if ((this.check("++") || this.check("--")) && exprs.length === 1) {
      const op = this.advance().value;
      return node("IncDec", { target: exprs[0], op }, tok);
    }
    if (exprs.length !== 1) this.fail("expected statement", tok);
    return node("ExprStmt", { expr: exprs[0] }, tok);
  }
  parseIf() {
    const tok = this.expect("if");
    let init = null;
    const state = this.save();
    try {
      const simple = this.parseSimpleStmtNoComposite();
      if (this.match(";")) {
        init = simple;
      } else {
        this.restore(state);
      }
    } catch {
      this.restore(state);
    }
    const cond = this.parseExprNoComposite();
    const then = this.parseBlock();
    let elseBranch = null;
    this.skipSemis();
    if (this.match("else")) {
      if (this.check("if")) elseBranch = this.parseIf();
      else elseBranch = this.parseBlock();
    }
    return node("If", { init, cond, then, else: elseBranch }, tok);
  }
  parseSimpleStmtNoComposite() {
    const saved = this.allowIdentComposite;
    this.allowIdentComposite = false;
    try {
      return this.parseSimpleStmt();
    } finally {
      this.allowIdentComposite = saved;
    }
  }
  parseExprNoComposite() {
    const saved = this.allowIdentComposite;
    this.allowIdentComposite = false;
    try {
      return this.parseExpr();
    } finally {
      this.allowIdentComposite = saved;
    }
  }
  parseFor() {
    const tok = this.expect("for");
    if (this.check("{")) {
      return node("For", { init: null, cond: null, post: null, body: this.parseBlock() }, tok);
    }
    if (this.match("range")) {
      const expr = this.parseExprNoComposite();
      return node("Range", { key: null, value: null, isDecl: true, expr, body: this.parseBlock() }, tok);
    }
    const state = this.save();
    try {
      const exprs = this.parseExprListNoComposite();
      if ((this.check(":=") || this.check("=")) && this.peek().value === "range") {
        const isDecl = this.advance().value === ":=";
        this.expect("range");
        const expr = this.parseExprNoComposite();
        const names = exprs.map((e) => (e.kind === "Ident" ? e.name : null));
        return node("Range", {
          key: names[0] ?? null, value: names[1] ?? null,
          keyExpr: exprs[0] ?? null, valueExpr: exprs[1] ?? null,
          isDecl, expr, body: this.parseBlock(),
        }, tok);
      }
      this.restore(state);
    } catch {
      this.restore(state);
    }
    let init = null;
    let cond = null;
    let post = null;
    const state2 = this.save();
    try {
      const simple = this.parseSimpleStmtNoComposite();
      if (this.match(";")) {
        init = simple;
        if (!this.check(";")) cond = this.parseExprNoComposite();
        this.expect(";");
        if (!this.check("{")) post = this.parseSimpleStmtNoComposite();
      } else {
        this.restore(state2);
        cond = this.parseExprNoComposite();
      }
    } catch (err) {
      if (init) throw err;
      this.restore(state2);
      cond = this.parseExprNoComposite();
    }
    const body = this.parseBlock();
    return node("For", { init, cond, post, body }, tok);
  }
  parseExprListNoComposite() {
    const saved = this.allowIdentComposite;
    this.allowIdentComposite = false;
    try {
      return this.parseExprList();
    } finally {
      this.allowIdentComposite = saved;
    }
  }
  parseSwitch() {
    const tok = this.expect("switch");
    let init = null;
    let tag = null;
    if (!this.check("{")) {
      const state = this.save();
      try {
        const simple = this.parseSimpleStmtNoComposite();
        if (this.match(";")) {
          init = simple;
          if (!this.check("{")) tag = this.parseExprNoComposite();
        } else if (simple.kind === "ShortDecl" || simple.kind === "Assign") {
          tag = simple;
        } else {
          this.restore(state);
          tag = this.parseExprNoComposite();
        }
      } catch {
        this.restore(state);
        tag = this.parseExprNoComposite();
      }
    }
    if (tag && tag.kind === "TypeAssert" && tag.type === null) {
      return this.parseTypeSwitchRest(tok, init, null, tag.object);
    }
    if (tag && (tag.kind === "ShortDecl" || tag.kind === "Assign")) {
      const value = tag.values && tag.values[0];
      if (value && value.kind === "TypeAssert" && value.type === null) {
        const assignName = tag.kind === "ShortDecl" ? tag.names[0] : (tag.targets[0]?.name ?? null);
        return this.parseTypeSwitchRest(tok, init, assignName, value.object);
      }
    }
    this.expect("{");
    const cases = [];
    for (;;) {
      this.skipSemis();
      if (this.match("}")) break;
      if (this.match("case")) {
        const values = this.parseExprList();
        this.expect(":");
        cases.push(node("CaseClause", { values, body: this.parseCaseBody() }));
      } else if (this.match("default")) {
        this.expect(":");
        cases.push(node("CaseClause", { values: null, body: this.parseCaseBody() }));
      } else {
        this.fail(`expected case/default in switch, got ${this.cur().describe()}`);
      }
    }
    return node("Switch", { init, tag, cases }, tok);
  }
  parseTypeSwitchRest(tok, init, assignName, expr) {
    this.expect("{");
    const cases = [];
    for (;;) {
      this.skipSemis();
      if (this.match("}")) break;
      if (this.match("case")) {
        const types = [];
        for (;;) {
          if (this.check("nil")) {
            this.advance();
            types.push(null);
          } else types.push(this.parseType());
          if (!this.match(",")) break;
        }
        this.expect(":");
        cases.push(node("CaseClause", { values: null, types, body: this.parseCaseBody() }));
      } else if (this.match("default")) {
        this.expect(":");
        cases.push(node("CaseClause", { values: null, types: null, body: this.parseCaseBody() }));
      } else this.fail("expected case/default in type switch");
    }
    return node("TypeSwitch", { init, assignName, expr, cases }, tok);
  }
  parseCaseBody() {
    const body = [];
    for (;;) {
      this.skipSemis();
      if (this.check("case") || this.check("default") || this.check("}") || this.atEof()) break;
      body.push(this.parseStmt());
    }
    return body;
  }
  parseSelect() {
    const tok = this.expect("select");
    this.expect("{");
    const cases = [];
    for (;;) {
      this.skipSemis();
      if (this.match("}")) break;
      if (this.match("case")) {
        const comm = this.parseSimpleStmt();
        this.expect(":");
        cases.push(node("CommClause", { comm, body: this.parseCaseBody() }));
      } else if (this.match("default")) {
        this.expect(":");
        cases.push(node("CommClause", { comm: null, body: this.parseCaseBody() }));
      } else this.fail(`expected case/default in select, got ${this.cur().describe()}`);
    }
    return node("Select", { cases }, tok);
  }
  parseExprList() {
    const list = [this.parseExpr()];
    while (this.match(",")) list.push(this.parseExpr());
    return list;
  }
  parseExpr() {
    return this.parseBinary(1);
  }
  parseBinary(minPrec) {
    let left = this.parseUnary();
    for (;;) {
      const op = this.cur().value;
      const prec = BIN_PREC[op];
      if (prec === undefined || prec < minPrec) return left;
      const tok = this.advance();
      const right = this.parseBinary(prec + 1);
      left = node("Binary", { op, left, right }, tok);
    }
  }
  parseUnary() {
    const tok = this.cur();
    if (["-", "!", "^", "<-", "*", "&", "+"].includes(tok.value) && tok.kind === "op") {
      this.advance();
      const expr = this.parseUnary();
      return node("Unary", { op: tok.value, expr }, tok);
    }
    return this.parsePostfix(this.parsePrimary());
  }
  parsePostfix(expr) {
    for (;;) {
      const tok = this.cur();
      if (this.match(".")) {
        if (this.match("(")) {
          if (this.match("type")) {
            this.expect(")");
            expr = node("TypeAssert", { object: expr, type: null }, tok);
          } else {
            const type = this.parseType();
            this.expect(")");
            expr = node("TypeAssert", { object: expr, type }, tok);
          }
          continue;
        }
        const name = this.expectIdent("selector name").value;
        expr = node("Selector", { object: expr, name }, tok);
        continue;
      }
      if (this.check("[")) {
        this.advance();
        if (this.match(":")) {
          let high = null;
          if (!this.check("]") && !this.check(":")) high = this.parseExpr();
          let max = null;
          if (this.match(":")) max = this.parseExpr();
          this.expect("]");
          expr = node("SliceExpr", { object: expr, low: null, high, max }, tok);
          continue;
        }
        const first = this.parseExpr();
        if (this.match(":")) {
          let high = null;
          if (!this.check("]") && !this.check(":")) high = this.parseExpr();
          let max = null;
          if (this.match(":")) max = this.parseExpr();
          this.expect("]");
          expr = node("SliceExpr", { object: expr, low: first, high, max }, tok);
          continue;
        }
        this.expect("]");
        expr = node("Index", { object: expr, index: first }, tok);
        continue;
      }
      if (this.check("(")) {
        const args = this.parseCallArgs();
        expr = node("Call", { func: expr, args: args.args, spread: args.spread }, tok);
        continue;
      }
      return expr;
    }
  }
  parseCallArgs() {
    this.expect("(");
    const args = [];
    let spread = false;
    const saved = this.allowComposite;
    const savedIdent = this.allowIdentComposite;
    this.allowComposite = true;
    this.allowIdentComposite = true;
    try {
      this.skipSemis();
      if (this.match(")")) return { args, spread };
      for (;;) {
        if (this.startsTypeOnly()) {
          const type = this.parseType();
          args.push(node("TypeExpr", { type }));
        } else {
          args.push(this.parseExpr());
        }
        if (this.match("...")) spread = true;
        this.skipSemis();
        if (this.match(")")) break;
        this.expect(",");
        this.skipSemis();
        if (this.match(")")) break;
      }
      return { args, spread };
    } finally {
      this.allowComposite = saved;
      this.allowIdentComposite = savedIdent;
    }
  }
  startsTypeOnly() {
    const tok = this.cur();
    if (["map", "chan", "struct", "interface"].includes(tok.value)) return true;
    if (tok.value === "<-" && this.peek().value === "chan") return true;
    if (tok.value === "[" && (this.peek().value === "]" || this.peek().kind === "int")) {
      const state = this.save();
      try {
        this.parseType();
        const ok = this.check(",") || this.check(")");
        this.restore(state);
        return ok;
      } catch {
        this.restore(state);
        return false;
      }
    }
    if (tok.value === "*") {
      const state = this.save();
      try {
        this.parseType();
        const ok = this.check(",") || this.check(")");
        this.restore(state);
        return ok;
      } catch {
        this.restore(state);
        return false;
      }
    }
    return false;
  }
  tryTypeCompositeOrConversion() {
    const state = this.save();
    try {
      const type = this.parseType();
      if (this.check("{") && this.allowComposite) {
        return this.parseCompositeLit(type);
      }
      if (this.check("(")) {
        const args = this.parseCallArgs();
        return node("Call", { func: node("TypeExpr", { type }), args: args.args, spread: false });
      }
      this.restore(state);
      return null;
    } catch {
      this.restore(state);
      return null;
    }
  }
  parsePrimary() {
    const tok = this.cur();
    if (tok.kind === "int") {
      this.advance();
      return node("IntLit", { value: tok.value }, tok);
    }
    if (tok.kind === "float") {
      this.advance();
      return node("FloatLit", { value: tok.value }, tok);
    }
    if (tok.kind === "string") {
      this.advance();
      return node("StringLit", { value: tok.value }, tok);
    }
    if (tok.kind === "bool") {
      this.advance();
      return node("BoolLit", { value: tok.value }, tok);
    }
    if (tok.kind === "nil") {
      this.advance();
      return node("NilLit", { value: null }, tok);
    }
    if (this.check("func")) {
      const state = this.save();
      this.advance();
      const params = this.parseParams();
      const results = this.parseResults();
      if (this.check("{")) {
        const body = this.parseBlock();
        return node("FuncLit", { params, results, body }, tok);
      }
      this.restore(state);
      const converted = this.tryTypeCompositeOrConversion();
      if (converted) return converted;
      this.fail("function type used as value", tok);
    }
    if (["[", "map", "chan", "struct", "interface"].includes(tok.value) ||
        (tok.value === "<-" && this.peek().value === "chan")) {
      const converted = this.tryTypeCompositeOrConversion();
      if (converted) return converted;
      if (tok.value === "[") this.fail("expected composite literal or conversion", tok);
    }
    if (this.match("(")) {
      const saved = this.allowComposite;
      const savedIdent = this.allowIdentComposite;
      this.allowComposite = true;
      this.allowIdentComposite = true;
      const inner = this.parseExpr();
      this.allowComposite = saved;
      this.allowIdentComposite = savedIdent;
      this.expect(")");
      return node("Paren", { expr: inner }, tok);
    }
    if (tok.kind === "ident") {
      if (this.allowComposite && this.allowIdentComposite && this.peek().value === "{") {
        const converted = this.tryTypeCompositeOrConversion();
        if (converted) return converted;
      }
      if (BASIC_TYPES.has(tok.value) && this.peek().value === "(") {
        const converted = this.tryTypeCompositeOrConversion();
        if (converted) return converted;
      }
      this.advance();
      return node("Ident", { name: tok.value }, tok);
    }
    this.fail(`expected expression, got ${tok.describe()}`, tok);
  }
  parseCompositeLit(type) {
    const tok = this.expect("{");
    const elements = [];
    for (;;) {
      this.skipSemis();
      if (this.match("}")) break;
      const state = this.save();
      let keyName = null;
      let keyExpr = null;
      if (this.checkKind("ident") && this.peek().value === ":") {
        keyName = this.advance().value;
        this.advance();
      } else if (this.checkKind("string") && this.peek().value === ":") {
        keyName = this.advance().value;
        this.advance();
      } else {
        try {
          const maybeKey = this.parseExpr();
          if (this.match(":")) keyExpr = maybeKey;
          else this.restore(state);
        } catch {
          this.restore(state);
        }
      }
      let value;
      if (this.check("{")) {
        value = this.parseCompositeLit(null);
      } else {
        value = this.parseExpr();
      }
      if (keyName !== null || keyExpr) {
        elements.push(node("KeyValue", { keyName, key: keyExpr, value }));
      } else {
        elements.push(value);
      }
      this.skipSemis();
      if (this.match("}")) break;
      this.expect(",");
    }
    return node("CompositeLit", { type, elements }, tok);
  }
}
export function parse(source) {
  return new Parser(source).parseFile();
}
export function parseExpression(source) {
  const parser = new Parser(source);
  const expr = parser.parseExpr();
  parser.skipSemis();
  if (!parser.atEof()) parser.fail(`trailing tokens after expression: ${parser.cur().describe()}`);
  return expr;
}
export function parseStatement(source) {
  const parser = new Parser(source);
  const stmt = parser.parseStmt();
  parser.skipSemis();
  if (!parser.atEof()) parser.fail(`trailing tokens after statement: ${parser.cur().describe()}`);
  return stmt;
}
export function tryParse(source) {
  try {
    return { file: parse(source), errors: [] };
  } catch (err) {
    return { file: null, errors: [err.message] };
  }
}
