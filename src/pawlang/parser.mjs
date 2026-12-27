// PawLang parser — recursive descent, semicolons optional.
// Grammar summary lives in docs/pawlang.md. AST nodes: { kind, line, ... }
// Modules (rewrite): real import/export —
//   import { a, b as c } from "templeos/oracle"
//   import "templeos/oracle" as oracle      (namespace object)
//   import "templeos/oracle"                (bare, side effects only)
//   import * as oracle from "templeos/oracle"   (tolerated alias form)
//   import oracle from "templeos/oracle"    (default export if present,
//                                            otherwise the namespace)
//   export let/const/var X = ..., export fn name(...) {...}
//   export { a, b as c }   export { a } from "mod"   export * from "mod"
//   export default <expr>
//   module temple_0000      (legacy declaration line, still a no-op)
// Errors: try { ... } catch e { ... } finally { ... }, throw <expr>
import { tokenize, PawError } from "./lexer.mjs";

const ASSIGN_OPS = ["=", "+=", "-=", "*=", "/=", "%=", "^=", "&=", "|="];

export class Parser {
  constructor(tokens) { this.toks = tokens; this.pos = 0; }
  peek(k = 0) { return this.toks[Math.min(this.pos + k, this.toks.length - 1)]; }
  next() { return this.toks[this.pos++]; }
  at(value) { const t = this.peek(); return (t.type === "punct" || t.type === "kw") && t.value === value; }
  eat(value) { if (this.at(value)) { this.pos++; return true; } return false; }
  expect(value) {
    const t = this.peek();
    if (!this.at(value)) this.fail(`expected '${value}' but found '${t.value}'`);
    return this.next();
  }
  fail(msg, tok = this.peek()) { throw new PawError(msg, tok.line); }
  skipSemis() { while (this.eat(";")) { /* empty statement */ } }

  parseProgram() {
    const body = [];
    this.skipSemis();
    while (this.peek().type !== "eof") {
      body.push(this.parseStatement());
      this.skipSemis();
    }
    return { kind: "program", body, line: 1 };
  }

  parseBlock() {
    const open = this.expect("{");
    const body = [];
    this.skipSemis();
    while (!this.at("}")) {
      if (this.peek().type === "eof") this.fail("unterminated block, expected '}'", open);
      body.push(this.parseStatement());
      this.skipSemis();
    }
    this.expect("}");
    return { kind: "block", body, line: open.line };
  }

  // a block, or a single statement (for if/while bodies without braces)
  parseBody() {
    if (this.at("{")) return this.parseBlock();
    const stmt = this.parseStatement();
    return { kind: "block", body: [stmt], line: stmt.line };
  }

  parseStatement() {
    const t = this.peek();
    if (t.type === "kw") {
      switch (t.value) {
        case "let": case "const": case "var": return this.parseDecl();
        case "fn": case "function":
          if (this.peek(1).type === "ident") return this.parseFnDecl();
          break; // anonymous fn expression statement
        case "if": return this.parseIf();
        case "while": {
          this.next();
          const cond = this.parseCondition();
          const body = this.parseBody();
          return { kind: "while", cond, body, line: t.line };
        }
        case "loop": {
          this.next();
          const body = this.parseBody();
          return { kind: "loop", body, line: t.line };
        }
        case "for": return this.parseFor();
        case "return": {
          this.next();
          let value = null;
          // value only on the same line, so a bare `return` does not
          // swallow the next statement (semicolons are optional)
          if (this.peek().line === t.line && !this.at(";") && !this.at("}")
              && !this.at(",") && this.peek().type !== "eof") {
            value = this.parseExpression();
          }
          return { kind: "return", value, line: t.line };
        }
        case "break": this.next(); return { kind: "break", line: t.line };
        case "continue": this.next(); return { kind: "continue", line: t.line };
        case "match": return this.parseMatch();
        case "import": return this.parseImport();
        case "export": return this.parseExport();
        case "try": return this.parseTry();
        case "throw": {
          this.next();
          if (this.peek().line !== t.line || this.at(";") || this.at("}")
              || this.peek().type === "eof") {
            this.fail("expected a value after 'throw'", t);
          }
          return { kind: "throw", expr: this.parseExpression(), line: t.line };
        }
        case "module": {
          // legacy `module temple_0000` declaration line: still a no-op,
          // the module's real name is the one host.loadModule was asked for
          this.next();
          const arg = this.peek();
          if (arg.type === "str" && !arg.parts) this.next();
          else if (arg.type === "ident") this.next();
          else this.fail("expected a name after 'module'");
          return { kind: "noop", what: "module", name: arg.value, line: t.line };
        }
      }
    }
    if (this.at("{")) {
      // `{a: 1}` at statement start is an object literal, not a block
      const k = this.peek(1), after = this.peek(2);
      const objectStart = ["ident", "kw", "str", "num"].includes(k.type) && after.value === ":";
      if (!objectStart) return this.parseBlock();
    }
    const expr = this.parseExpression();
    return { kind: "exprStmt", expr, line: expr.line };
  }

  parseDecl() {
    const kw = this.next(); // let | const | var
    const decls = [];
    do {
      const nameTok = this.peek();
      if (nameTok.type !== "ident") this.fail(`expected a variable name after '${kw.value}'`);
      this.next();
      let init = null;
      if (this.eat("=")) init = this.parseExpression();
      else if (kw.value === "const") this.fail(`const '${nameTok.value}' needs a value`, nameTok);
      decls.push({ name: nameTok.value, init, line: nameTok.line });
    } while (this.eat(","));
    return { kind: "decl", declKind: kw.value, decls, line: kw.line };
  }

  parseParams() {
    this.expect("(");
    const params = [];
    if (!this.at(")")) {
      do {
        const nameTok = this.peek();
        if (nameTok.type !== "ident") this.fail("expected a parameter name");
        this.next();
        let def = null;
        if (this.eat("=")) def = this.parseExpression();
        params.push({ name: nameTok.value, def, line: nameTok.line });
      } while (this.eat(","));
    }
    this.expect(")");
    return params;
  }

  parseFnDecl() {
    const kw = this.next();
    const nameTok = this.next(); // ident, checked by caller
    const params = this.parseParams();
    const body = this.parseBlock();
    return { kind: "fnDecl", name: nameTok.value, params, body, line: kw.line };
  }

  // condition with optional parentheses: if x { }  /  if (x) { }
  parseCondition() {
    if (this.at("(")) {
      // lookahead: parenthesised condition only if a body follows the ')'
      const save = this.pos;
      try {
        this.next();
        const cond = this.parseExpression();
        this.expect(")");
        // `(a + b) > 2 { }` — the parens were grouping, not the condition
        const n = this.peek();
        const continues = (n.type === "punct" && ["+", "-", "*", "/", "%", "==", "!=", "<",
          ">", "<=", ">=", "&&", "||", "..", "..<", "?", ".", "[", "("].includes(n.value))
          || (n.type === "kw" && ["and", "or", "in"].includes(n.value));
        if (!continues) return cond;
        this.pos = save;
      } catch { this.pos = save; }
    }
    return this.parseExpression();
  }

  parseIf() {
    const kw = this.expect("if");
    // if let d = expr { ... }  (snake.paw) — binds d when expr is truthy
    if (this.at("let") || this.at("var")) {
      this.next();
      const nameTok = this.peek();
      if (nameTok.type !== "ident") this.fail("expected a name after 'if let'");
      this.next();
      this.expect("=");
      const cond = this.parseExpression();
      const then = this.parseBody();
      let els = null;
      this.skipSemis();
      if (this.at("else")) {
        this.next();
        els = this.at("if") ? { kind: "block", body: [this.parseIf()], line: kw.line } : this.parseBody();
      }
      return { kind: "ifLet", name: nameTok.value, cond, then, els, line: kw.line };
    }
    const cond = this.parseCondition();
    const then = this.parseBody();
    let els = null;
    this.skipSemis();
    if (this.at("else")) {
      this.next();
      els = this.at("if") ? { kind: "block", body: [this.parseIf()], line: kw.line } : this.parseBody();
    }
    return { kind: "if", cond, then, els, line: kw.line };
  }

  parseFor() {
    const kw = this.expect("for");
    const parenthesised = this.eat("(");
    // for x in/of expr { }   (also: for let x in expr)
    const save = this.pos;
    if (this.at("let") || this.at("const") || this.at("var")) this.next();
    if (this.peek().type === "ident" && (this.peek(1).value === "in" || this.peek(1).value === "of")
        && this.peek(1).type === "kw") {
      const name = this.next().value;
      this.next(); // in | of
      const iterable = this.parseExpression();
      if (parenthesised) this.expect(")");
      const body = this.parseBody();
      return { kind: "forIn", name, iterable, body, line: kw.line };
    }
    this.pos = save;
    // classic: for init; cond; step { }
    let init = null;
    if (!this.at(";")) {
      init = (this.at("let") || this.at("const") || this.at("var"))
        ? this.parseDecl()
        : { kind: "exprStmt", expr: this.parseExpression(), line: kw.line };
    }
    this.expect(";");
    const cond = this.at(";") ? null : this.parseExpression();
    this.expect(";");
    const step = (this.at(")") || this.at("{")) ? null : this.parseExpression();
    if (parenthesised) this.expect(")");
    const body = this.parseBody();
    return { kind: "for", init, cond, step, body, line: kw.line };
  }

  parseMatch() {
    const kw = this.expect("match");
    const subject = this.parseCondition();
    this.expect("{");
    const arms = [];
    this.skipSemis();
    while (!this.at("}")) {
      if (this.peek().type === "eof") this.fail("unterminated match, expected '}'", kw);
      const patTok = this.peek();
      let pattern;
      if (patTok.type === "ident" && patTok.value === "_") { this.next(); pattern = { type: "wildcard" }; }
      else if (patTok.type === "ident" && this.peek(1).value === "(") {
        // tag pattern from doldoc.paw: h1(t) => ...
        const tag = this.next().value;
        this.expect("(");
        const binds = [];
        if (!this.at(")")) {
          do {
            const b = this.peek();
            if (b.type !== "ident") this.fail("expected a name in match pattern");
            binds.push(this.next().value);
          } while (this.eat(","));
        }
        this.expect(")");
        pattern = { type: "tag", tag, binds };
      } else if (patTok.type === "ident" && this.peek(1).value === "=>") {
        pattern = { type: "bind", name: this.next().value };
      } else {
        pattern = { type: "literal", value: this.parseUnary() };
      }
      this.expect("=>");
      const body = this.at("{") ? this.parseBlock()
        : { kind: "block", body: [this.parseStatement()], line: patTok.line };
      arms.push({ pattern, body, line: patTok.line });
      this.eat(",");
      this.skipSemis();
    }
    this.expect("}");
    return { kind: "match", subject, arms, line: kw.line };
  }

  // ---- modules ----

  // "as" / "from" / "default" are contextual: plain identifiers that only
  // mean something in these positions.
  atWord(word) { const t = this.peek(); return t.type === "ident" && t.value === word; }
  eatWord(word) { if (this.atWord(word)) { this.pos++; return true; } return false; }
  expectWord(word, context) {
    if (!this.eatWord(word)) {
      this.fail(`expected '${word}' ${context} but found '${this.peek().value}'`);
    }
  }
  expectIdent(context) {
    const t = this.peek();
    if (t.type !== "ident") this.fail(`expected ${context} but found '${t.value}'`);
    return this.next();
  }
  // module specifier: a plain string (no ${...}), or a bare legacy name
  parseModuleName() {
    const t = this.peek();
    if (t.type === "str") {
      if (t.parts) this.fail("module name must be a plain string, no ${...}", t);
      this.next();
      return t.value;
    }
    if (t.type === "ident") { this.next(); return t.value; }
    this.fail(`expected a module name string but found '${t.value}'`);
  }
  // { a, b as c, } — names are { first, second } (second defaults to first)
  parseNameList(context) {
    this.expect("{");
    const names = [];
    if (!this.at("}")) {
      do {
        if (this.at("}")) break; // trailing comma
        const first = this.expectIdent(`a name in ${context}`).value;
        const second = this.eatWord("as")
          ? this.expectIdent("a name after 'as'").value : first;
        names.push({ first, second });
      } while (this.eat(","));
    }
    this.expect("}");
    return names;
  }

  parseImport() {
    const kw = this.expect("import");
    const node = {
      kind: "import", source: null, names: [], namespace: null,
      defaultLocal: null, line: kw.line,
    };
    if (this.peek().type === "str" || (this.peek().type === "ident"
        && !["from", ","].includes(this.peek(1).value))) {
      // import "mod"  /  import "mod" as ns  /  legacy import oracle
      node.source = this.parseModuleName();
      if (this.eatWord("as")) {
        node.namespace = this.expectIdent("a namespace name after 'as'").value;
      }
      return node;
    }
    if (this.eat("*")) {
      this.expectWord("as", "after 'import *'");
      node.namespace = this.expectIdent("a namespace name after 'as'").value;
    } else {
      if (this.peek().type === "ident") {
        node.defaultLocal = this.next().value;
        if (this.eat(",")) {
          if (this.eat("*")) {
            this.expectWord("as", "after 'import name, *'");
            node.namespace = this.expectIdent("a namespace name after 'as'").value;
          } else {
            node.names = this.parseNameList("import { ... }")
              .map(({ first, second }) => ({ imported: first, local: second }));
          }
        }
      } else if (this.at("{")) {
        node.names = this.parseNameList("import { ... }")
          .map(({ first, second }) => ({ imported: first, local: second }));
      } else {
        this.fail("expected a module name, '{' or '*' after 'import'");
      }
    }
    this.expectWord("from", "in import statement");
    node.source = this.parseModuleName();
    return node;
  }

  parseExport() {
    const kw = this.expect("export");
    const t = this.peek();
    if (t.type === "kw" && ["let", "const", "var"].includes(t.value)) {
      return { kind: "exportDecl", decl: this.parseDecl(), line: kw.line };
    }
    if (t.type === "kw" && (t.value === "fn" || t.value === "function")) {
      if (this.peek(1).type !== "ident") this.fail("expected a function name after 'export fn'");
      return { kind: "exportDecl", decl: this.parseFnDecl(), line: kw.line };
    }
    if (this.at("{")) {
      const names = this.parseNameList("export { ... }")
        .map(({ first, second }) => ({ local: first, exported: second }));
      const source = this.eatWord("from") ? this.parseModuleName() : null;
      return { kind: "exportList", names, source, line: kw.line };
    }
    if (this.eat("*")) {
      this.expectWord("from", "after 'export *'");
      return { kind: "exportAll", source: this.parseModuleName(), line: kw.line };
    }
    if (this.eatWord("default")) {
      return { kind: "exportDefault", expr: this.parseExpression(), line: kw.line };
    }
    this.fail("expected 'let', 'const', 'var', 'fn', '{', '*' or 'default' after 'export'");
  }

  parseTry() {
    const kw = this.expect("try");
    const body = this.parseBlock();
    let catchName = null, catchBody = null, finallyBody = null;
    this.skipSemis();
    if (this.at("catch")) {
      this.next();
      if (this.eat("(")) {
        catchName = this.expectIdent("a name in 'catch (e)'").value;
        this.expect(")");
      } else if (this.peek().type === "ident") {
        catchName = this.next().value;
      }
      catchBody = this.parseBlock();
      this.skipSemis();
    }
    if (this.at("finally")) {
      this.next();
      finallyBody = this.parseBlock();
    }
    if (!catchBody && !finallyBody) this.fail("'try' needs a 'catch' or 'finally'", kw);
    return { kind: "try", body, catchName, catchBody, finallyBody, line: kw.line };
  }

  // ---- expressions ----
  parseExpression() { return this.parseAssign(); }

  parseAssign() {
    const left = this.parseTernary();
    const t = this.peek();
    if (t.type === "punct" && ASSIGN_OPS.includes(t.value)) {
      if (!["ident", "member", "index"].includes(left.kind)) {
        this.fail("invalid assignment target", t);
      }
      this.next();
      const value = this.parseAssign();
      return { kind: "assign", op: t.value, target: left, value, line: t.line };
    }
    return left;
  }

  parseTernary() {
    const cond = this.parseOr();
    if (this.eat("?")) {
      const then = this.parseAssign();
      this.expect(":");
      const els = this.parseAssign();
      return { kind: "ternary", cond, then, els, line: cond.line };
    }
    return cond;
  }

  binaryLevel(nextLevel, ops) {
    let left = this[nextLevel]();
    for (;;) {
      const t = this.peek();
      const isOp = (t.type === "punct" || t.type === "kw") && ops.includes(t.value);
      // `not in` is a two-word operator
      if (t.type === "kw" && t.value === "not" && this.peek(1).value === "in" && ops.includes("not in")) {
        this.next(); this.next();
        const right = this[nextLevel]();
        left = { kind: "binary", op: "not in", left, right, line: t.line };
        continue;
      }
      if (!isOp) return left;
      this.next();
      const right = this[nextLevel]();
      left = { kind: "binary", op: t.value, left, right, line: t.line };
    }
  }

  parseOr() { return this.binaryLevel("parseAnd", ["or", "||"]); }
  parseAnd() { return this.binaryLevel("parseEquality", ["and", "&&"]); }
  parseEquality() { return this.binaryLevel("parseComparison", ["==", "!="]); }
  parseComparison() { return this.binaryLevel("parseBitwise", ["<", ">", "<=", ">=", "in", "not in"]); }
  parseBitwise() { return this.binaryLevel("parseRange", ["&", "|", "^"]); }
  parseRange() {
    const left = this.parseShift();
    const t = this.peek();
    if (t.type === "punct" && (t.value === ".." || t.value === "..<")) {
      this.next();
      const right = this.parseShift();
      return { kind: "range", inclusive: t.value === "..", left, right, line: t.line };
    }
    return left;
  }
  parseShift() { return this.binaryLevel("parseAdditive", ["<<", ">>"]); }
  parseAdditive() { return this.binaryLevel("parseMultiplicative", ["+", "-"]); }
  parseMultiplicative() { return this.binaryLevel("parseUnary", ["*", "/", "%"]); }

  parseUnary() {
    const t = this.peek();
    if ((t.type === "punct" && ["-", "+", "!", "++", "--"].includes(t.value))
        || (t.type === "kw" && t.value === "not")) {
      this.next();
      const operand = this.parseUnary();
      if ((t.value === "++" || t.value === "--")
          && !["ident", "member", "index"].includes(operand.kind)) {
        this.fail(`'${t.value}' needs a variable`, t);
      }
      return { kind: "unary", op: t.value, operand, prefix: true, line: t.line };
    }
    return this.parsePostfix();
  }

  parsePostfix() {
    let expr = this.parsePrimary();
    for (;;) {
      const t = this.peek();
      if (this.at("(")) {
        const args = this.parseArgs();
        expr = { kind: "call", callee: expr, args, line: t.line };
      } else if (this.at("[")) {
        this.next();
        const index = this.parseExpression();
        this.expect("]");
        expr = { kind: "index", object: expr, index, line: t.line };
      } else if (this.at(".")) {
        this.next();
        const nameTok = this.peek();
        if (nameTok.type !== "ident" && nameTok.type !== "kw") this.fail("expected a name after '.'");
        this.next();
        expr = { kind: "member", object: expr, name: nameTok.value, line: t.line };
      } else if (t.type === "punct" && (t.value === "++" || t.value === "--")
          && t.line === this.toks[this.pos - 1].line) {
        // postfix only on the same line, so `i++\n++i` stays two statements
        if (!["ident", "member", "index"].includes(expr.kind)) this.fail(`'${t.value}' needs a variable`, t);
        this.next();
        expr = { kind: "unary", op: t.value, operand: expr, prefix: false, line: t.line };
      } else return expr;
    }
  }

  parseArgs() {
    this.expect("(");
    const args = [];
    if (!this.at(")")) {
      do {
        if (this.eat("...")) {
          args.push({ spread: true, value: this.parseExpression() });
        } else if (this.peek().type === "ident" && this.peek(1).value === "="
            && this.peek(1).type === "punct") {
          // named argument, pawlang style: beep(freq = 880, ms = 40)
          const name = this.next().value;
          this.next(); // =
          args.push({ name, value: this.parseExpression() });
        } else {
          args.push({ value: this.parseExpression() });
        }
      } while (this.eat(","));
    }
    this.expect(")");
    return args;
  }

  parsePrimary() {
    const t = this.peek();
    if (t.type === "num") { this.next(); return { kind: "literal", value: t.value, line: t.line }; }
    if (t.type === "str") {
      this.next();
      if (!t.parts) return { kind: "literal", value: t.value, line: t.line };
      const parts = t.parts.map((p) => {
        if (p.text !== undefined) return { text: p.text };
        const sub = new Parser(tokenize(p.expr));
        const expr = sub.parseExpression();
        if (sub.peek().type !== "eof") sub.fail("unexpected token in ${...} interpolation");
        shiftLines(expr, p.line - 1);
        return { expr };
      });
      return { kind: "interp", parts, line: t.line };
    }
    if (t.type === "kw") {
      if (t.value === "true") { this.next(); return { kind: "literal", value: true, line: t.line }; }
      if (t.value === "false") { this.next(); return { kind: "literal", value: false, line: t.line }; }
      if (t.value === "null" || t.value === "none") { this.next(); return { kind: "literal", value: null, line: t.line }; }
      if (t.value === "print") { this.next(); return { kind: "ident", name: "print", line: t.line }; }
      if (t.value === "fn" || t.value === "function") {
        this.next();
        let name = null;
        if (this.peek().type === "ident") name = this.next().value;
        const params = this.parseParams();
        const body = this.parseBlock();
        return { kind: "fnExpr", name, params, body, line: t.line };
      }
      this.fail(`unexpected '${t.value}'`);
    }
    if (t.type === "ident") { this.next(); return { kind: "ident", name: t.value, line: t.line }; }
    if (this.at("[")) {
      this.next();
      const elements = [];
      if (!this.at("]")) {
        do {
          if (this.at("]")) break; // trailing comma
          if (this.eat("...")) elements.push({ spread: true, value: this.parseExpression() });
          else elements.push({ value: this.parseExpression() });
        } while (this.eat(","));
      }
      this.expect("]");
      return { kind: "array", elements, line: t.line };
    }
    if (this.at("{")) {
      this.next();
      const props = [];
      if (!this.at("}")) {
        do {
          if (this.at("}")) break; // trailing comma
          const keyTok = this.peek();
          let key;
          if (keyTok.type === "ident" || keyTok.type === "kw" || keyTok.type === "str") {
            key = String(this.next().value);
          } else if (keyTok.type === "num") {
            key = String(this.next().value);
          } else this.fail("expected an object key");
          let value;
          if (this.eat(":")) value = this.parseExpression();
          else if (this.eat("=")) value = this.parseExpression(); // {x = 1} tolerance
          else value = { kind: "ident", name: key, line: keyTok.line }; // shorthand {x}
          props.push({ key, value, line: keyTok.line });
        } while (this.eat(","));
      }
      this.expect("}");
      return { kind: "object", props, line: t.line };
    }
    if (this.at("(")) {
      this.next();
      if (this.eat(")")) return { kind: "literal", value: null, line: t.line };
      const first = this.parseExpression();
      if (this.eat(",")) {
        // tuple (16, 12) — a plain array in pawlang
        const elements = [{ value: first }];
        if (!this.at(")")) {
          do {
            if (this.at(")")) break;
            elements.push({ value: this.parseExpression() });
          } while (this.eat(","));
        }
        this.expect(")");
        return { kind: "array", elements, line: t.line };
      }
      this.expect(")");
      return first;
    }
    this.fail(`unexpected '${t.value}'`);
  }
}

function shiftLines(node, delta) {
  if (!node || typeof node !== "object" || delta === 0) return;
  if (typeof node.line === "number") node.line += delta;
  for (const v of Object.values(node)) {
    if (Array.isArray(v)) v.forEach((x) => shiftLines(x, delta));
    else if (v && typeof v === "object") shiftLines(v, delta);
  }
}

export function parse(source) {
  return new Parser(tokenize(source)).parseProgram();
}
