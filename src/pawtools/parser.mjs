import { PawError, tokenizeWithTrivia, locFrom } from "./lexer.mjs";
const ASSIGN_OPS = ["=", "+=", "-=", "*=", "/=", "%=", "^=", "&=", "|="];
const BINARY_LEVELS = [
  ["or", "||"],
  ["and", "&&"],
  ["==", "!="],
  ["<", ">", "<=", ">=", "in"],
  ["..", "..<", "..="],
  ["|"],
  ["^"],
  ["&"],
  ["<<", ">>"],
  ["+", "-"],
  ["*", "/", "%"],
  ["**"],
];
export class Parser {
  constructor(tokens, comments = [], options = {}) {
    this.toks = tokens;
    this.comments = comments;
    this.options = options;
    this.pos = 0;
    this.errors = [];
    this.commentIndex = 0;
  }
  peek(k = 0) {
    return this.toks[Math.min(this.pos + k, this.toks.length - 1)];
  }
  next() {
    const tok = this.peek();
    if (this.pos < this.toks.length - 1) {
      this.pos += 1;
    }
    return tok;
  }
  prev() {
    return this.toks[Math.max(0, this.pos - 1)];
  }
  at(value) {
    const tok = this.peek();
    return (tok.type === "punct" || tok.type === "kw") && tok.value === value;
  }
  atType(type) {
    return this.peek().type === type;
  }
  eat(value) {
    if (this.at(value)) {
      this.next();
      return true;
    }
    return false;
  }
  expect(value) {
    if (!this.at(value)) {
      this.fail(`expected '${value}' but found '${this.peek().value}'`);
    }
    return this.next();
  }
  expectIdent(what = "identifier") {
    const tok = this.peek();
    if (tok.type !== "ident") {
      this.fail(`expected ${what} but found '${tok.value}'`);
    }
    return this.next();
  }
  fail(message, tok = this.peek()) {
    const error = new PawError(message, tok.loc);
    if (this.options.recover) {
      this.errors.push(error);
      return error;
    }
    throw error;
  }
  node(kind, startTok, fields) {
    const endTok = this.prev();
    return {
      kind,
      ...fields,
      loc: locFrom(startTok.loc, endTok.loc),
    };
  }
  skipSemis() {
    while (this.eat(";")) {
      continue;
    }
  }
  takeLeadingComments(beforeOffset) {
    const taken = [];
    while (this.commentIndex < this.comments.length) {
      const comment = this.comments[this.commentIndex];
      if (comment.loc.offset >= beforeOffset) {
        break;
      }
      taken.push(comment);
      this.commentIndex += 1;
    }
    return taken;
  }
  parseStatementWithComments() {
    const comments = this.takeLeadingComments(this.peek().loc.offset);
    const stmt = this.parseStatement();
    if (comments.length > 0) {
      stmt.leadingComments = comments;
    }
    return stmt;
  }
  parseProgram() {
    const start = this.peek();
    const body = [];
    this.skipSemis();
    while (!this.atType("eof")) {
      const before = this.pos;
      try {
        body.push(this.parseStatementWithComments());
      } catch (error) {
        if (!this.options.recover) {
          throw error;
        }
        this.synchronize();
        if (this.pos === before) {
          this.next();
        }
      }
      this.skipSemis();
    }
    const trailing = this.takeLeadingComments(Number.POSITIVE_INFINITY);
    const program = this.node("program", start, { body });
    if (trailing.length > 0) {
      program.trailingComments = trailing;
    }
    if (body.length === 0) {
      program.loc = {
        line: 1,
        col: 1,
        offset: 0,
        endLine: start.loc.line,
        endCol: start.loc.col,
        endOffset: start.loc.offset,
      };
    }
    return program;
  }
  synchronize() {
    while (!this.atType("eof")) {
      if (this.at(";") || this.at("}")) {
        this.next();
        return;
      }
      const tok = this.peek();
      if (tok.type === "kw" && ["let", "const", "fn", "if", "while", "for", "return"].includes(tok.value)) {
        return;
      }
      this.next();
    }
  }
  parseBlock() {
    const open = this.expect("{");
    const body = [];
    this.skipSemis();
    while (!this.at("}")) {
      if (this.atType("eof")) {
        this.fail("unterminated block, expected '}'", open);
        break;
      }
      body.push(this.parseStatementWithComments());
      this.skipSemis();
    }
    this.expect("}");
    return this.node("block", open, { body });
  }
  parseBody() {
    if (this.at("{")) {
      return this.parseBlock();
    }
    const stmt = this.parseStatement();
    return {
      kind: "block",
      body: [stmt],
      loc: stmt.loc,
      implicit: true,
    };
  }
  parseStatement() {
    const tok = this.peek();
    if (tok.type === "kw") {
      switch (tok.value) {
        case "let":
        case "const":
        case "var":
          return this.parseDecl();
        case "fn":
        case "function":
        case "async":
          if (this.isFnDeclStart()) {
            return this.parseFnDecl();
          }
          break;
        case "if":
          return this.parseIf();
        case "while":
          return this.parseWhile();
        case "loop": {
          const start = this.next();
          const body = this.parseBody();
          return this.node("loop", start, { body });
        }
        case "for":
          return this.parseFor();
        case "return":
          return this.parseReturn();
        case "break": {
          const start = this.next();
          return this.node("break", start, {});
        }
        case "continue": {
          const start = this.next();
          return this.node("continue", start, {});
        }
        case "match":
          return this.parseMatch();
        case "try":
          return this.parseTry();
        case "throw": {
          const start = this.next();
          const value = this.parseExpression();
          return this.node("throw", start, { value });
        }
        case "import":
          return this.parseImport();
        case "export":
          return this.parseExport();
        case "struct":
          return this.parseStruct();
        case "enum":
          return this.parseEnum();
        case "pub": {
          const start = this.next();
          const inner = this.parseStatement();
          inner.exported = true;
          inner.loc = locFrom(start.loc, inner.loc);
          return inner;
        }
        case "do": {
          const start = this.next();
          const body = this.parseBody();
          this.expect("while");
          const cond = this.parseCondition();
          return this.node("doWhile", start, { cond, body });
        }
        default:
          break;
      }
    }
    if (this.at("{")) {
      const key = this.peek(1);
      const after = this.peek(2);
      const objectStart = ["ident", "kw", "str", "num"].includes(key.type) && after.value === ":";
      if (!objectStart) {
        return this.parseBlock();
      }
    }
    const expr = this.parseExpression();
    return {
      kind: "exprStmt",
      expr,
      loc: expr.loc,
    };
  }
  isFnDeclStart() {
    let k = 0;
    if (this.peek(k).value === "async") {
      k += 1;
    }
    if (!["fn", "function"].includes(this.peek(k).value)) {
      return false;
    }
    return this.peek(k + 1).type === "ident";
  }
  parseDecl() {
    const kw = this.next();
    const decls = [];
    do {
      const nameTok = this.expectIdent("variable name");
      let init = null;
      if (this.eat("=")) {
        init = this.parseExpression();
      } else if (kw.value === "const") {
        this.fail(`const '${nameTok.value}' needs a value`, nameTok);
      }
      decls.push({
        name: nameTok.value,
        nameLoc: nameTok.loc,
        init,
        loc: init ? locFrom(nameTok.loc, init.loc) : nameTok.loc,
      });
    } while (this.eat(","));
    return this.node("decl", kw, {
      declKind: kw.value,
      decls,
    });
  }
  parseParams() {
    this.expect("(");
    const params = [];
    if (!this.at(")")) {
      do {
        const restTok = this.at("...") ? this.next() : null;
        const nameTok = this.expectIdent("parameter name");
        let def = null;
        if (!restTok && this.eat("=")) {
          def = this.parseExpression();
        }
        params.push({
          name: nameTok.value,
          nameLoc: nameTok.loc,
          def,
          rest: Boolean(restTok),
          loc: def ? locFrom(nameTok.loc, def.loc) : nameTok.loc,
        });
        if (restTok && !this.at(")")) {
          this.fail("rest parameter must be last", nameTok);
        }
      } while (this.eat(","));
    }
    this.expect(")");
    return params;
  }
  parseFnDecl() {
    const start = this.peek();
    const isAsync = this.eat("async");
    this.next();
    const nameTok = this.expectIdent("function name");
    const params = this.parseParams();
    let body;
    if (this.eat("=>")) {
      const expr = this.parseExpression();
      body = {
        kind: "block",
        body: [{ kind: "return", value: expr, loc: expr.loc }],
        loc: expr.loc,
        implicit: true,
        arrow: true,
      };
    } else {
      body = this.parseBlock();
    }
    return this.node("fnDecl", start, {
      name: nameTok.value,
      nameLoc: nameTok.loc,
      params,
      body,
      async: isAsync,
    });
  }
  parseCondition() {
    if (this.at("(")) {
      const save = this.pos;
      const saveComments = this.commentIndex;
      try {
        this.next();
        const cond = this.parseExpression();
        this.expect(")");
        const next = this.peek();
        const continues =
          (next.type === "punct" &&
            ["+", "-", "*", "/", "%", "==", "!=", "<", ">", "<=", ">=", "&&", "||", "..", "..<", "?", ".", "[", "(", "**", "??"].includes(next.value)) ||
          (next.type === "kw" && ["and", "or", "in"].includes(next.value));
        if (!continues) {
          return cond;
        }
        this.pos = save;
        this.commentIndex = saveComments;
      } catch (error) {
        if (this.options.recover) {
          this.pos = save;
        } else {
          throw error;
        }
      }
    }
    return this.parseExpression();
  }
  parseIf() {
    const kw = this.next();
    if (this.at("let") && this.peek(1).type === "ident" && this.peek(2).value === "=") {
      this.next();
    }
    if (this.atType("ident") && this.peek(1).value === "=" && this.peek(1).type === "punct") {
      const nameTok = this.next();
      this.next();
      const cond = this.parseCondition();
      const then = this.parseBody();
      let els = null;
      if (this.eat("else")) {
        els = this.at("if") ? this.wrapStmt(this.parseIf()) : this.parseBody();
      }
      return this.node("ifLet", kw, {
        name: nameTok.value,
        nameLoc: nameTok.loc,
        cond,
        then,
        els,
      });
    }
    const cond = this.parseCondition();
    const then = this.parseBody();
    let els = null;
    if (this.eat("else")) {
      els = this.at("if") ? this.wrapStmt(this.parseIf()) : this.parseBody();
    }
    return this.node("if", kw, { cond, then, els });
  }
  wrapStmt(stmt) {
    return {
      kind: "block",
      body: [stmt],
      loc: stmt.loc,
      implicit: true,
      elseIf: true,
    };
  }
  parseWhile() {
    const kw = this.next();
    const cond = this.parseCondition();
    const body = this.parseBody();
    return this.node("while", kw, { cond, body });
  }
  parseFor() {
    const kw = this.next();
    if (this.atType("ident") && ["in", "of"].includes(this.peek(1).value)) {
      const nameTok = this.next();
      const mode = this.next().value;
      const iterable = this.parseExpression();
      const body = this.parseBody();
      return this.node("forIn", kw, {
        name: nameTok.value,
        nameLoc: nameTok.loc,
        mode,
        iterable,
        body,
      });
    }
    if (this.at("(")) {
      const save = this.pos;
      try {
        this.next();
        if (this.atType("ident") && ["in", "of"].includes(this.peek(1).value)) {
          const nameTok = this.next();
          const mode = this.next().value;
          const iterable = this.parseExpression();
          this.expect(")");
          const body = this.parseBody();
          return this.node("forIn", kw, {
            name: nameTok.value,
            nameLoc: nameTok.loc,
            mode,
            iterable,
            body,
          });
        }
        this.pos = save;
      } catch (error) {
        this.pos = save;
        if (!this.options.recover) {
          throw error;
        }
      }
    }
    let init = null;
    if (!this.at(";")) {
      if (this.at("let") || this.at("const") || this.at("var")) {
        init = this.parseDecl();
      } else {
        const expr = this.parseExpression();
        init = { kind: "exprStmt", expr, loc: expr.loc };
      }
    }
    this.expect(";");
    let cond = null;
    if (!this.at(";")) {
      cond = this.parseExpression();
    }
    this.expect(";");
    let step = null;
    if (!this.at("{") && !this.at(")")) {
      step = this.parseExpression();
    }
    const body = this.parseBody();
    return this.node("for", kw, { init, cond, step, body });
  }
  parseReturn() {
    const kw = this.next();
    let value = null;
    const next = this.peek();
    if (next.loc.line === kw.loc.line && !this.at(";") && !this.at("}") && next.type !== "eof") {
      value = this.parseExpression();
    }
    return this.node("return", kw, { value });
  }
  parseMatch() {
    const kw = this.next();
    const subject = this.parseCondition();
    this.expect("{");
    const arms = [];
    this.skipSemis();
    while (!this.at("}")) {
      if (this.atType("eof")) {
        this.fail("unterminated match", kw);
        break;
      }
      const armStart = this.peek();
      const pattern = this.parsePattern();
      let guard = null;
      if (this.at("if")) {
        this.next();
        guard = this.parseExpression();
      }
      this.expect("=>");
      let body;
      if (this.at("{")) {
        body = this.parseBlock();
      } else {
        const stmt = this.parseStatement();
        body = { kind: "block", body: [stmt], loc: stmt.loc, implicit: true };
      }
      arms.push({
        pattern,
        guard,
        body,
        loc: locFrom(armStart.loc, body.loc),
      });
      this.eat(",");
      this.skipSemis();
    }
    this.expect("}");
    return this.node("match", kw, { subject, arms });
  }
  parsePattern() {
    const tok = this.peek();
    if (tok.type === "ident" && tok.value === "_") {
      this.next();
      return { type: "wildcard", loc: tok.loc };
    }
    if (this.at("[")) {
      const open = this.next();
      const elements = [];
      if (!this.at("]")) {
        do {
          elements.push(this.parsePattern());
        } while (this.eat(","));
      }
      this.expect("]");
      return { type: "array", elements, loc: locFrom(open.loc, this.prev().loc) };
    }
    if (tok.type === "ident" && this.peek(1).value === "(") {
      const tagTok = this.next();
      this.next();
      const binds = [];
      if (!this.at(")")) {
        do {
          binds.push(this.parsePattern());
        } while (this.eat(","));
      }
      this.expect(")");
      return {
        type: "tag",
        tag: tagTok.value,
        nameLoc: tagTok.loc,
        binds,
        loc: locFrom(tagTok.loc, this.prev().loc),
      };
    }
    if (tok.type === "ident") {
      this.next();
      return {
        type: "bind",
        name: tok.value,
        nameLoc: tok.loc,
        loc: tok.loc,
      };
    }
    const value = this.parseUnary();
    return { type: "literal", value, loc: value.loc };
  }
  parseTry() {
    const kw = this.next();
    const body = this.parseBlock();
    let catchParam = null;
    let catchBody = null;
    let finallyBody = null;
    if (this.eat("catch")) {
      if (this.eat("(")) {
        const nameTok = this.expectIdent("catch parameter");
        catchParam = { name: nameTok.value, nameLoc: nameTok.loc, loc: nameTok.loc };
        this.expect(")");
      }
      catchBody = this.parseBlock();
    }
    if (this.eat("finally")) {
      finallyBody = this.parseBlock();
    }
    if (!catchBody && !finallyBody) {
      this.fail("try needs catch or finally", kw);
    }
    return this.node("try", kw, { body, catchParam, catchBody, finallyBody });
  }
  parseImport() {
    const kw = this.next();
    const names = [];
    let source = null;
    if (this.atType("str")) {
      source = this.next().value;
      return this.node("import", kw, { names, source, sideEffect: true });
    }
    if (this.eat("{")) {
      if (!this.at("}")) {
        do {
          const nameTok = this.expectIdent("imported name");
          let alias = nameTok.value;
          let aliasLoc = nameTok.loc;
          if (this.eat("as")) {
            const aliasTok = this.expectIdent("import alias");
            alias = aliasTok.value;
            aliasLoc = aliasTok.loc;
          }
          names.push({
            name: nameTok.value,
            nameLoc: nameTok.loc,
            alias,
            aliasLoc,
          });
        } while (this.eat(","));
      }
      this.expect("}");
    } else if (this.atType("ident")) {
      const nameTok = this.next();
      names.push({
        name: "default",
        nameLoc: nameTok.loc,
        alias: nameTok.value,
        aliasLoc: nameTok.loc,
      });
    } else {
      this.fail("expected import name or string");
    }
    if (this.eat("from")) {
      const sourceTok = this.peek();
      if (sourceTok.type !== "str") {
        this.fail("expected module string after from");
      }
      source = this.next().value;
    }
    return this.node("import", kw, { names, source, sideEffect: false });
  }
  parseExport() {
    const kw = this.next();
    if (this.at("{")) {
      this.next();
      const names = [];
      if (!this.at("}")) {
        do {
          const nameTok = this.expectIdent("exported name");
          names.push({ name: nameTok.value, nameLoc: nameTok.loc });
        } while (this.eat(","));
      }
      this.expect("}");
      return this.node("export", kw, { names, declaration: null });
    }
    const declaration = this.parseStatement();
    declaration.exported = true;
    return this.node("export", kw, { names: [], declaration });
  }
  parseStruct() {
    const kw = this.next();
    const nameTok = this.expectIdent("struct name");
    this.expect("{");
    const fields = [];
    this.skipSemis();
    while (!this.at("}")) {
      const fieldTok = this.expectIdent("field name");
      let def = null;
      if (this.eat("=")) {
        def = this.parseExpression();
      }
      fields.push({
        name: fieldTok.value,
        nameLoc: fieldTok.loc,
        def,
        loc: def ? locFrom(fieldTok.loc, def.loc) : fieldTok.loc,
      });
      this.eat(",");
      this.skipSemis();
      if (this.atType("eof")) {
        this.fail("unterminated struct", kw);
        break;
      }
    }
    this.expect("}");
    return this.node("struct", kw, {
      name: nameTok.value,
      nameLoc: nameTok.loc,
      fields,
    });
  }
  parseEnum() {
    const kw = this.next();
    const nameTok = this.expectIdent("enum name");
    this.expect("{");
    const variants = [];
    this.skipSemis();
    while (!this.at("}")) {
      const variantTok = this.expectIdent("variant name");
      const params = [];
      if (this.eat("(")) {
        if (!this.at(")")) {
          do {
            const paramTok = this.expectIdent("variant field");
            params.push({ name: paramTok.value, nameLoc: paramTok.loc, loc: paramTok.loc });
          } while (this.eat(","));
        }
        this.expect(")");
      }
      let value = null;
      if (this.eat("=")) {
        value = this.parseExpression();
      }
      variants.push({
        name: variantTok.value,
        nameLoc: variantTok.loc,
        params,
        value,
        loc: variantTok.loc,
      });
      this.eat(",");
      this.skipSemis();
      if (this.atType("eof")) {
        this.fail("unterminated enum", kw);
        break;
      }
    }
    this.expect("}");
    return this.node("enum", kw, {
      name: nameTok.value,
      nameLoc: nameTok.loc,
      variants,
    });
  }
  parseExpression() {
    return this.parseAssign();
  }
  parseAssign() {
    const start = this.peek();
    if (start.type === "ident" && this.peek(1).value === "=>") {
      const nameTok = this.next();
      this.next();
      const expr = this.parseAssign();
      const body = {
        kind: "block",
        body: [{ kind: "return", value: expr, loc: expr.loc }],
        loc: expr.loc,
        implicit: true,
        arrow: true,
      };
      return this.node("fnExpr", start, {
        name: null,
        nameLoc: null,
        params: [{ name: nameTok.value, nameLoc: nameTok.loc, def: null, rest: false, loc: nameTok.loc }],
        body,
        async: false,
        arrow: true,
      });
    }
    const left = this.parseTernary();
    const tok = this.peek();
    if (tok.type === "punct" && ASSIGN_OPS.includes(tok.value)) {
      if (!["ident", "member", "index"].includes(left.kind)) {
        this.fail("invalid assignment target", tok);
      }
      this.next();
      const value = this.parseAssign();
      return {
        kind: "assign",
        op: tok.value,
        target: left,
        value,
        loc: locFrom(left.loc, value.loc),
      };
    }
    return left;
  }
  parseTernary() {
    const cond = this.parseBinary(0);
    if (this.at("?")) {
      this.next();
      const then = this.parseAssign();
      this.expect(":");
      const els = this.parseAssign();
      return {
        kind: "ternary",
        cond,
        then,
        els,
        loc: locFrom(cond.loc, els.loc),
      };
    }
    if (this.at("??")) {
      this.next();
      const els = this.parseAssign();
      return {
        kind: "binary",
        op: "??",
        left: cond,
        right: els,
        loc: locFrom(cond.loc, els.loc),
      };
    }
    return cond;
  }
  parseBinary(level) {
    if (level >= BINARY_LEVELS.length) {
      return this.parseUnary();
    }
    let left = this.parseBinary(level + 1);
    for (;;) {
      const tok = this.peek();
      const ops = BINARY_LEVELS[level];
      let op = null;
      if ((tok.type === "punct" || tok.type === "kw") && ops.includes(tok.value)) {
        op = tok.value;
        this.next();
      } else if (tok.type === "kw" && tok.value === "not" && this.peek(1).value === "in" && ops.includes("in")) {
        op = "not in";
        this.next();
        this.next();
      } else {
        break;
      }
      const right = level === 4 || op === "**" ? this.parseBinary(level) : this.parseBinary(level + 1);
      const kind = op === ".." || op === "..<" || op === "..=" ? "range" : "binary";
      left = {
        kind,
        op,
        inclusive: op === ".." || op === "..=",
        left,
        right,
        loc: locFrom(left.loc, right.loc),
      };
    }
    return left;
  }
  parseUnary() {
    const tok = this.peek();
    if ((tok.type === "punct" && ["-", "+", "!", "~", "++", "--"].includes(tok.value)) || (tok.type === "kw" && ["not", "await", "yield"].includes(tok.value))) {
      this.next();
      const operand = this.parseUnary();
      if ((tok.value === "++" || tok.value === "--") && !["ident", "member", "index"].includes(operand.kind)) {
        this.fail(`'${tok.value}' needs a variable`, tok);
      }
      return {
        kind: "unary",
        op: tok.value,
        operand,
        prefix: true,
        loc: locFrom(tok.loc, operand.loc),
      };
    }
    return this.parsePostfix();
  }
  parsePostfix() {
    let expr = this.parsePrimary();
    for (;;) {
      const tok = this.peek();
      if (this.at("(")) {
        this.next();
        const args = [];
        if (!this.at(")")) {
          do {
            const spreadTok = this.at("...") ? this.next() : null;
            const arg = this.parseAssign();
            args.push(spreadTok ? { kind: "spread", value: arg, loc: locFrom(spreadTok.loc, arg.loc) } : arg);
          } while (this.eat(","));
        }
        this.expect(")");
        expr = {
          kind: "call",
          callee: expr,
          args,
          loc: locFrom(expr.loc, this.prev().loc),
        };
        continue;
      }
      if (this.at("[")) {
        this.next();
        const index = this.parseExpression();
        this.expect("]");
        expr = {
          kind: "index",
          object: expr,
          index,
          loc: locFrom(expr.loc, this.prev().loc),
        };
        continue;
      }
      if (this.at(".") || this.at("?.")) {
        const optional = tok.value === "?.";
        this.next();
        const nameTok = this.peek();
        if (nameTok.type !== "ident" && nameTok.type !== "kw") {
          this.fail("expected property name after '.'");
        }
        this.next();
        expr = {
          kind: "member",
          object: expr,
          name: nameTok.value,
          nameLoc: nameTok.loc,
          optional,
          loc: locFrom(expr.loc, nameTok.loc),
        };
        continue;
      }
      if (this.at("++") || this.at("--")) {
        if (!["ident", "member", "index"].includes(expr.kind)) {
          this.fail(`'${tok.value}' needs a variable`, tok);
        }
        this.next();
        expr = {
          kind: "unary",
          op: tok.value,
          operand: expr,
          prefix: false,
          loc: locFrom(expr.loc, tok.loc),
        };
        continue;
      }
      break;
    }
    return expr;
  }
  parsePrimary() {
    const tok = this.peek();
    if (tok.type === "num") {
      this.next();
      return { kind: "literal", value: tok.value, raw: tok.raw, loc: tok.loc };
    }
    if (tok.type === "str") {
      this.next();
      if (!tok.parts) {
        return { kind: "literal", value: tok.value, loc: tok.loc };
      }
      const parts = tok.parts.map((part) => {
        if (part.text !== undefined) {
          return { text: part.text };
        }
        const inner = parseSource(part.expr, { recover: this.options.recover });
        const exprStmt = inner.program.body[0];
        const expr = exprStmt && exprStmt.kind === "exprStmt" ? exprStmt.expr : { kind: "literal", value: null, loc: part.loc };
        return { expr, loc: part.loc };
      });
      return { kind: "interp", parts, loc: tok.loc };
    }
    if (tok.type === "kw") {
      if (tok.value === "true" || tok.value === "false") {
        this.next();
        return { kind: "literal", value: tok.value === "true", loc: tok.loc };
      }
      if (tok.value === "null" || tok.value === "none") {
        this.next();
        return { kind: "literal", value: null, loc: tok.loc };
      }
      if (tok.value === "print") {
        this.next();
        return { kind: "ident", name: "print", nameLoc: tok.loc, loc: tok.loc };
      }
      if (tok.value === "fn" || tok.value === "function" || tok.value === "async") {
        return this.parseFnExpr();
      }
      if (tok.value === "match") {
        return this.parseMatch();
      }
      if (tok.value === "if") {
        return this.parseIf();
      }
    }
    if (tok.type === "ident") {
      this.next();
      return { kind: "ident", name: tok.value, nameLoc: tok.loc, loc: tok.loc };
    }
    if (this.at("(")) {
      return this.parseParenOrArrow();
    }
    if (this.at("[")) {
      return this.parseArray();
    }
    if (this.at("{")) {
      return this.parseObject();
    }
    this.fail(`unexpected token '${tok.value}'`, tok);
    this.next();
    return { kind: "literal", value: null, loc: tok.loc };
  }
  parseParenOrArrow() {
    const open = this.peek();
    const save = this.pos;
    try {
      const params = this.parseParams();
      if (this.eat("=>")) {
        let body;
        if (this.at("{")) {
          body = this.parseBlock();
        } else {
          const expr = this.parseAssign();
          body = {
            kind: "block",
            body: [{ kind: "return", value: expr, loc: expr.loc }],
            loc: expr.loc,
            implicit: true,
            arrow: true,
          };
        }
        return this.node("fnExpr", open, {
          name: null,
          nameLoc: null,
          params,
          body,
          async: false,
          arrow: true,
        });
      }
      this.pos = save;
    } catch (error) {
      this.pos = save;
      if (!this.options.recover && this.peek(1).type === "ident") {
        // fall through to grouped expression; real errors surface there
      }
    }
    this.expect("(");
    if (this.eat(")")) {
      return { kind: "literal", value: null, loc: locFrom(open.loc, this.prev().loc) };
    }
    const first = this.parseExpression();
    if (this.eat(",")) {
      const elements = [first];
      if (!this.at(")")) {
        do {
          elements.push(this.parseExpression());
        } while (this.eat(","));
      }
      this.expect(")");
      return {
        kind: "array",
        elements,
        tuple: true,
        loc: locFrom(open.loc, this.prev().loc),
      };
    }
    this.expect(")");
    first.parenthesized = true;
    return first;
  }
  parseFnExpr() {
    const start = this.peek();
    const isAsync = this.eat("async");
    this.next();
    let name = null;
    let nameLoc = null;
    if (this.atType("ident")) {
      const nameTok = this.next();
      name = nameTok.value;
      nameLoc = nameTok.loc;
    }
    const params = this.parseParams();
    let body;
    if (this.eat("=>")) {
      const expr = this.parseAssign();
      body = {
        kind: "block",
        body: [{ kind: "return", value: expr, loc: expr.loc }],
        loc: expr.loc,
        implicit: true,
        arrow: true,
      };
    } else {
      body = this.parseBlock();
    }
    return this.node("fnExpr", start, {
      name,
      nameLoc,
      params,
      body,
      async: isAsync,
    });
  }
  parseArray() {
    const open = this.expect("[");
    const elements = [];
    if (!this.at("]")) {
      do {
        if (this.at("]")) {
          break;
        }
        const spreadTok = this.at("...") ? this.next() : null;
        const element = this.parseAssign();
        elements.push(spreadTok ? { kind: "spread", value: element, loc: locFrom(spreadTok.loc, element.loc) } : element);
      } while (this.eat(","));
    }
    this.expect("]");
    return this.node("array", open, { elements });
  }
  parseObject() {
    const open = this.expect("{");
    const props = [];
    if (!this.at("}")) {
      do {
        if (this.at("}")) {
          break;
        }
        if (this.at("...")) {
          const spreadTok = this.next();
          const value = this.parseAssign();
          props.push({
            spread: true,
            key: null,
            keyLoc: spreadTok.loc,
            value,
            loc: locFrom(spreadTok.loc, value.loc),
          });
          continue;
        }
        const keyTok = this.peek();
        if (!["ident", "kw", "str", "num"].includes(keyTok.type)) {
          this.fail("expected object key");
        }
        this.next();
        const key = String(keyTok.value);
        let value;
        if (this.eat(":")) {
          value = this.parseAssign();
        } else if (this.at("(")) {
          const params = this.parseParams();
          const body = this.parseBlock();
          value = {
            kind: "fnExpr",
            name: key,
            nameLoc: keyTok.loc,
            params,
            body,
            async: false,
            loc: locFrom(keyTok.loc, body.loc),
          };
        } else {
          value = { kind: "ident", name: key, nameLoc: keyTok.loc, loc: keyTok.loc };
        }
        props.push({
          spread: false,
          key,
          keyLoc: keyTok.loc,
          value,
          shorthand: value.kind === "ident" && value.nameLoc === keyTok.loc,
          loc: locFrom(keyTok.loc, value.loc),
        });
      } while (this.eat(","));
    }
    this.expect("}");
    return this.node("object", open, { props });
  }
}
export function parseSource(source, options = {}) {
  const lexed = tokenizeWithTrivia(source, { recover: options.recover });
  const parser = new Parser(lexed.tokens, lexed.comments, options);
  const program = parser.parseProgram();
  return {
    program,
    tokens: lexed.tokens,
    comments: lexed.comments,
    errors: [...lexed.errors, ...parser.errors],
  };
}
export function parseExpressionSource(source) {
  const lexed = tokenizeWithTrivia(source);
  const parser = new Parser(lexed.tokens, lexed.comments);
  const expr = parser.parseExpression();
  if (!parser.atType("eof")) {
    parser.fail(`unexpected trailing token '${parser.peek().value}'`);
  }
  return expr;
}
