// PawPHP parser: recursive descent + Pratt expression parsing.
import { Lexer, tokenize } from "./lexer.mjs";
export class ParseError extends Error {
  constructor(message, token) {
    super(`Parse error: ${message} on line ${token ? token.line : "?"}`);
    this.token = token;
    this.line = token ? token.line : 0;
  }
}
const CAST_TYPES = new Set([
  "int", "integer", "float", "double", "real", "string", "bool",
  "boolean", "array", "object", "unset", "binary",
]);
const VISIBILITY = new Set(["public", "private", "protected"]);
const MODIFIERS = new Set([
  "public", "private", "protected", "static", "abstract", "final",
  "readonly", "var",
]);
export class Parser {
  constructor(tokens) {
    this.tokens = tokens;
    this.pos = 0;
  }
  peek(offset = 0) {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }
  current() {
    return this.peek(0);
  }
  advance() {
    const tok = this.current();
    if (this.pos < this.tokens.length - 1) this.pos += 1;
    return tok;
  }
  atEof() {
    return this.current().type === "eof";
  }
  isOp(op) {
    const t = this.current();
    return t.type === "op" && t.value === op;
  }
  isIdent(word) {
    const t = this.current();
    return t.type === "ident" && t.value.toLowerCase() === word.toLowerCase();
  }
  peekIsOp(offset, op) {
    const t = this.peek(offset);
    return t.type === "op" && t.value === op;
  }
  peekIsIdent(offset, word) {
    const t = this.peek(offset);
    return t.type === "ident" && t.value.toLowerCase() === word.toLowerCase();
  }
  matchOp(op) {
    if (this.isOp(op)) {
      this.advance();
      return true;
    }
    return false;
  }
  matchIdent(word) {
    if (this.isIdent(word)) {
      this.advance();
      return true;
    }
    return false;
  }
  expectOp(op) {
    if (!this.isOp(op)) {
      this.fail(`expected '${op}', got ${this.describe(this.current())}`);
    }
    return this.advance();
  }
  expectIdent(word) {
    if (word && !this.isIdent(word)) {
      this.fail(`expected '${word}', got ${this.describe(this.current())}`);
    }
    if (this.current().type !== "ident") {
      this.fail(`expected identifier, got ${this.describe(this.current())}`);
    }
    return this.advance();
  }
  describe(tok) {
    if (!tok) return "end of file";
    if (tok.type === "eof") return "end of file";
    return `'${tok.value}'`;
  }
  fail(message) {
    throw new ParseError(message, this.current());
  }
  parseProgram() {
    const body = [];
    while (!this.atEof()) {
      const stmt = this.parseTopLevel();
      if (stmt) {
        if (Array.isArray(stmt)) body.push(...stmt);
        else body.push(stmt);
      }
    }
    return { kind: "program", body, line: 1 };
  }
  parseTopLevel() {
    const tok = this.current();
    if (tok.type === "html") {
      this.advance();
      if (tok.value === "") return null;
      return { kind: "html", value: tok.value, line: tok.line };
    }
    if (tok.type === "open_tag") {
      this.advance();
      return null;
    }
    if (tok.type === "close_tag") {
      this.advance();
      return null;
    }
    if (tok.type === "open_echo") {
      this.advance();
      const exprs = [this.parseExpression()];
      while (this.matchOp(",")) exprs.push(this.parseExpression());
      if (this.isOp(";")) this.advance();
      return { kind: "echo", exprs, line: tok.line };
    }
    return this.parseStatement();
  }
  parseBlock() {
    const tok = this.expectOp("{");
    const body = [];
    while (!this.isOp("}") && !this.atEof()) {
      const stmt = this.parseTopLevelInBlock();
      if (stmt) {
        if (Array.isArray(stmt)) body.push(...stmt);
        else body.push(stmt);
      }
    }
    this.expectOp("}");
    return { kind: "block", body, line: tok.line };
  }
  parseTopLevelInBlock() {
    const tok = this.current();
    if (tok.type === "html") {
      this.advance();
      return { kind: "html", value: tok.value, line: tok.line };
    }
    if (tok.type === "open_tag" || tok.type === "close_tag") {
      this.advance();
      return null;
    }
    if (tok.type === "open_echo") {
      this.advance();
      const exprs = [this.parseExpression()];
      while (this.matchOp(",")) exprs.push(this.parseExpression());
      if (this.isOp(";")) this.advance();
      return { kind: "echo", exprs, line: tok.line };
    }
    return this.parseStatement();
  }
  parseStatementOrBlock() {
    if (this.isOp("{")) return this.parseBlock();
    if (this.isOp(":")) {
      this.fail("alternative syntax is not supported here");
    }
    const stmt = this.parseStatement();
    return stmt;
  }
  asBody(node) {
    if (!node) return [];
    if (node.kind === "block") return node.body;
    return [node];
  }
  optionalSemicolon() {
    if (this.isOp(";")) {
      this.advance();
      return;
    }
    if (this.current().type === "close_tag") return;
    if (this.isOp("}")) return;
    if (this.atEof()) return;
    this.fail(`expected ';', got ${this.describe(this.current())}`);
  }
  parseStatement() {
    const tok = this.current();
    if (this.isOp(";")) {
      this.advance();
      return { kind: "empty", line: tok.line };
    }
    if (this.isOp("{")) {
      return this.parseBlock();
    }
    if (tok.type === "ident") {
      const word = tok.value.toLowerCase();
      switch (word) {
        case "echo": {
          this.advance();
          const exprs = [this.parseExpression()];
          while (this.matchOp(",")) exprs.push(this.parseExpression());
          this.optionalSemicolon();
          return { kind: "echo", exprs, line: tok.line };
        }
        case "if":
          return this.parseIf();
        case "while":
          return this.parseWhile();
        case "do":
          return this.parseDoWhile();
        case "for":
          return this.parseFor();
        case "foreach":
          return this.parseForeach();
        case "switch":
          return this.parseSwitch();
        case "try":
          return this.parseTry();
        case "throw": {
          this.advance();
          const expr = this.parseExpression();
          this.optionalSemicolon();
          return { kind: "throw", expr, line: tok.line };
        }
        case "return": {
          this.advance();
          let expr = null;
          if (!this.isOp(";") && !this.isOp("}") && this.current().type !== "close_tag") {
            expr = this.parseExpression();
          }
          this.optionalSemicolon();
          return { kind: "return", expr, line: tok.line };
        }
        case "break":
        case "continue": {
          this.advance();
          let level = 1;
          if (this.current().type === "number") {
            level = this.advance().value;
          }
          this.optionalSemicolon();
          return { kind: word, level, line: tok.line };
        }
        case "function": {
          if (this.peek(1).type === "ident" || this.peekIsOp(1, "&")) {
            return this.parseFunctionDecl();
          }
          break;
        }
        case "class":
        case "abstract":
        case "final":
        case "readonly": {
          const look = this.lookaheadClassDecl();
          if (look) return this.parseClassDecl();
          break;
        }
        case "interface":
          return this.parseInterfaceDecl();
        case "trait":
          return this.parseTraitDecl();
        case "enum":
          return this.parseEnumDecl();
        case "global": {
          this.advance();
          const vars = [];
          do {
            const v = this.current();
            if (v.type !== "var") this.fail("expected variable after global");
            this.advance();
            vars.push(v.value);
          } while (this.matchOp(","));
          this.optionalSemicolon();
          return { kind: "global", vars, line: tok.line };
        }
        case "static": {
          if (this.peek(1).type === "var") {
            return this.parseStaticVar();
          }
          if (this.peekIsIdent(1, "function")) break;
          if (this.peekIsIdent(1, "fn")) break;
          break;
        }
        case "unset": {
          this.advance();
          this.expectOp("(");
          const targets = [this.parseExpression()];
          while (this.matchOp(",")) targets.push(this.parseExpression());
          this.expectOp(")");
          this.optionalSemicolon();
          return { kind: "unset", targets, line: tok.line };
        }
        case "declare": {
          this.advance();
          if (this.matchOp("(")) {
            let depth = 1;
            while (depth > 0 && !this.atEof()) {
              if (this.isOp("(")) depth += 1;
              if (this.isOp(")")) depth -= 1;
              this.advance();
            }
          }
          if (this.isOp("{")) return this.parseBlock();
          this.optionalSemicolon();
          return { kind: "empty", line: tok.line };
        }
        case "namespace": {
          this.advance();
          let name = "";
          while (this.current().type === "ident" || this.isOp("\\")) {
            name += this.advance().value;
          }
          if (this.isOp("{")) {
            const block = this.parseBlock();
            return { kind: "namespace", name, body: block.body, line: tok.line };
          }
          this.optionalSemicolon();
          return { kind: "namespace", name, body: null, line: tok.line };
        }
        case "use": {
          this.advance();
          if (this.matchIdent("function") || this.matchIdent("const")) {
            void 0;
          }
          const aliases = [];
          for (;;) {
            let path = "";
            if (this.isOp("\\")) this.advance();
            while (this.current().type === "ident" || this.isOp("\\")) {
              path += this.advance().value;
            }
            let alias = path.split("\\").pop();
            if (this.matchIdent("as")) {
              alias = this.expectIdent().value;
            }
            aliases.push({ path, alias });
            if (!this.matchOp(",")) break;
          }
          this.optionalSemicolon();
          return { kind: "use_import", aliases, line: tok.line };
        }
        case "goto": {
          this.advance();
          const label = this.expectIdent().value;
          this.optionalSemicolon();
          return { kind: "goto", label, line: tok.line };
        }
        default:
          break;
      }
      if (this.peekIsOp(1, ":") && !this.peekIsOp(1, "::")) {
        const label = this.advance().value;
        this.advance();
        return { kind: "label", label, line: tok.line };
      }
    }
    const expr = this.parseExpression();
    this.optionalSemicolon();
    return { kind: "expr_stmt", expr, line: tok.line };
  }
  lookaheadClassDecl() {
    let i = 0;
    while (true) {
      const t = this.peek(i);
      if (t.type === "ident" && ["abstract", "final", "readonly"].includes(t.value.toLowerCase())) {
        i += 1;
        continue;
      }
      break;
    }
    const t = this.peek(i);
    return t.type === "ident" && t.value.toLowerCase() === "class";
  }
  parseIf() {
    const tok = this.expectIdent("if");
    this.expectOp("(");
    const cond = this.parseExpression();
    this.expectOp(")");
    if (this.isOp(":")) {
      this.advance();
      const thenBody = this.parseAltBody(["elseif", "else", "endif"]);
      const branches = [{ cond, body: thenBody }];
      let elseBody = null;
      while (this.isIdent("elseif")) {
        this.advance();
        this.expectOp("(");
        const c = this.parseExpression();
        this.expectOp(")");
        this.expectOp(":");
        branches.push({ cond: c, body: this.parseAltBody(["elseif", "else", "endif"]) });
      }
      if (this.matchIdent("else")) {
        this.expectOp(":");
        elseBody = this.parseAltBody(["endif"]);
      }
      this.expectIdent("endif");
      this.optionalSemicolon();
      return { kind: "if", branches, elseBody, line: tok.line };
    }
    const thenBody = this.asBody(this.parseStatementOrBlock());
    const branches = [{ cond, body: thenBody }];
    let elseBody = null;
    while (this.isIdent("elseif")) {
      this.advance();
      this.expectOp("(");
      const c = this.parseExpression();
      this.expectOp(")");
      branches.push({ cond: c, body: this.asBody(this.parseStatementOrBlock()) });
    }
    if (this.matchIdent("else")) {
      if (this.isIdent("if")) {
        elseBody = [this.parseIf()];
      } else {
        elseBody = this.asBody(this.parseStatementOrBlock());
      }
    }
    return { kind: "if", branches, elseBody, line: tok.line };
  }
  parseAltBody(stopWords) {
    const body = [];
    while (!this.atEof()) {
      const t = this.current();
      if (t.type === "ident" && stopWords.includes(t.value.toLowerCase())) break;
      const stmt = this.parseTopLevelInBlock();
      if (stmt) body.push(stmt);
    }
    return body;
  }
  parseWhile() {
    const tok = this.expectIdent("while");
    this.expectOp("(");
    const cond = this.parseExpression();
    this.expectOp(")");
    if (this.isOp(":")) {
      this.advance();
      const body = this.parseAltBody(["endwhile"]);
      this.expectIdent("endwhile");
      this.optionalSemicolon();
      return { kind: "while", cond, body, line: tok.line };
    }
    const body = this.asBody(this.parseStatementOrBlock());
    return { kind: "while", cond, body, line: tok.line };
  }
  parseDoWhile() {
    const tok = this.expectIdent("do");
    const body = this.asBody(this.parseStatementOrBlock());
    this.expectIdent("while");
    this.expectOp("(");
    const cond = this.parseExpression();
    this.expectOp(")");
    this.optionalSemicolon();
    return { kind: "do_while", cond, body, line: tok.line };
  }
  parseExprList(endOp) {
    const list = [];
    if (this.isOp(endOp)) return list;
    list.push(this.parseExpression());
    while (this.matchOp(",")) {
      if (this.isOp(endOp)) break;
      list.push(this.parseExpression());
    }
    return list;
  }
  parseFor() {
    const tok = this.expectIdent("for");
    this.expectOp("(");
    const init = this.parseExprList(";");
    this.expectOp(";");
    const cond = this.parseExprList(";");
    this.expectOp(";");
    const loop = this.parseExprList(")");
    this.expectOp(")");
    if (this.isOp(":")) {
      this.advance();
      const body = this.parseAltBody(["endfor"]);
      this.expectIdent("endfor");
      this.optionalSemicolon();
      return { kind: "for", init, cond, loop, body, line: tok.line };
    }
    const body = this.asBody(this.parseStatementOrBlock());
    return { kind: "for", init, cond, loop, body, line: tok.line };
  }
  parseForeach() {
    const tok = this.expectIdent("foreach");
    this.expectOp("(");
    const source = this.parseExpression();
    this.expectIdent("as");
    let byRef = false;
    if (this.matchOp("&")) byRef = true;
    const first = this.parseForeachTarget();
    let keyTarget = null;
    let valueTarget = first;
    if (this.matchOp("=>")) {
      keyTarget = first;
      if (this.matchOp("&")) byRef = true;
      valueTarget = this.parseForeachTarget();
    }
    this.expectOp(")");
    if (this.isOp(":")) {
      this.advance();
      const body = this.parseAltBody(["endforeach"]);
      this.expectIdent("endforeach");
      this.optionalSemicolon();
      return { kind: "foreach", source, keyTarget, valueTarget, byRef, body, line: tok.line };
    }
    const body = this.asBody(this.parseStatementOrBlock());
    return { kind: "foreach", source, keyTarget, valueTarget, byRef, body, line: tok.line };
  }
  parseForeachTarget() {
    if (this.isOp("[") || this.isIdent("list")) {
      return this.parsePrimary();
    }
    const tok = this.current();
    if (tok.type === "var") {
      this.advance();
      let node = { kind: "var", name: tok.value, dollars: tok.dollars || 1, line: tok.line };
      node = this.parsePostfix(node);
      return node;
    }
    return this.parseExpression();
  }
  parseSwitch() {
    const tok = this.expectIdent("switch");
    this.expectOp("(");
    const subject = this.parseExpression();
    this.expectOp(")");
    if (this.isOp(":")) this.advance();
    else this.expectOp("{");
    const cases = [];
    let currentCase = null;
    while (!this.isOp("}") && !this.isIdent("endswitch") && !this.atEof()) {
      if (this.matchIdent("case")) {
        const value = this.parseExpression();
        if (!this.matchOp(":") && !this.matchOp(";")) this.fail("expected ':' after case");
        currentCase = { value, body: [] };
        cases.push(currentCase);
        continue;
      }
      if (this.matchIdent("default")) {
        if (!this.matchOp(":") && !this.matchOp(";")) this.fail("expected ':' after default");
        currentCase = { value: null, body: [] };
        cases.push(currentCase);
        continue;
      }
      const stmt = this.parseTopLevelInBlock();
      if (stmt && currentCase) currentCase.body.push(stmt);
      else if (stmt && !currentCase) {
        currentCase = { value: null, body: [stmt], implicit: true };
        cases.push(currentCase);
      }
    }
    if (this.isIdent("endswitch")) {
      this.advance();
      this.optionalSemicolon();
    } else {
      this.expectOp("}");
    }
    return { kind: "switch", subject, cases, line: tok.line };
  }
  parseTry() {
    const tok = this.expectIdent("try");
    const body = this.asBody(this.parseBlock());
    const catches = [];
    while (this.isIdent("catch")) {
      this.advance();
      this.expectOp("(");
      const types = [this.parseClassName()];
      while (this.matchOp("|")) types.push(this.parseClassName());
      let varName = null;
      if (this.current().type === "var") {
        varName = this.advance().value;
      }
      this.expectOp(")");
      const catchBody = this.asBody(this.parseBlock());
      catches.push({ types, varName, body: catchBody });
    }
    let finallyBody = null;
    if (this.matchIdent("finally")) {
      finallyBody = this.asBody(this.parseBlock());
    }
    if (catches.length === 0 && !finallyBody) {
      this.fail("try must have catch or finally");
    }
    return { kind: "try", body, catches, finallyBody, line: tok.line };
  }
  parseStaticVar() {
    const tok = this.expectIdent("static");
    const decls = [];
    do {
      const v = this.current();
      if (v.type !== "var") this.fail("expected variable in static declaration");
      this.advance();
      let init = null;
      if (this.matchOp("=")) init = this.parseExpression();
      decls.push({ name: v.value, init });
    } while (this.matchOp(","));
    this.optionalSemicolon();
    return { kind: "static_var", decls, line: tok.line };
  }
  parseClassName() {
    let name = "";
    if (this.isOp("\\")) {
      this.advance();
      name = "\\";
    }
    const first = this.current();
    if (first.type !== "ident") this.fail("expected class name");
    name += this.advance().value;
    while (this.isOp("\\") && this.peek(1).type === "ident") {
      this.advance();
      name += "\\" + this.advance().value;
    }
    return name;
  }
  parseTypeHint() {
    const parts = [];
    if (this.matchOp("?")) parts.push("?");
    if (this.matchOp("(")) {
      const inner = this.parseTypeHint();
      this.expectOp(")");
      parts.push(inner);
    } else {
      if (this.current().type === "ident") {
        parts.push(this.parseClassName());
      }
    }
    while (this.isOp("|") || this.isOp("&")) {
      const sep = this.advance().value;
      parts.push(sep);
      parts.push(this.parseClassName());
    }
    return parts.join("");
  }
  tryParseTypeHint() {
    const save = this.pos;
    try {
      const type = this.parseTypeHint();
      const t = this.current();
      if (t.type === "var" || this.isOp("...") || this.isOp("&") || this.isOp(")")) {
        return type;
      }
      this.pos = save;
      return null;
    } catch {
      this.pos = save;
      return null;
    }
  }
  parseParams() {
    this.expectOp("(");
    const params = [];
    if (!this.isOp(")")) {
      for (;;) {
        params.push(this.parseParam());
        if (!this.matchOp(",")) break;
        if (this.isOp(")")) break;
      }
    }
    this.expectOp(")");
    return params;
  }
  parseParam() {
    const modifiers = [];
    while (this.current().type === "ident" &&
      ["public", "private", "protected", "readonly"].includes(this.current().value.toLowerCase())) {
      modifiers.push(this.advance().value.toLowerCase());
    }
    let type = null;
    const t = this.current();
    if (t.type === "ident" || this.isOp("?") || this.isOp("\\")) {
      type = this.tryParseTypeHint();
    }
    let byRef = false;
    if (this.matchOp("&")) byRef = true;
    let variadic = false;
    if (this.matchOp("...")) variadic = true;
    const varTok = this.current();
    if (varTok.type !== "var") {
      this.fail(`expected parameter variable, got ${this.describe(varTok)}`);
    }
    this.advance();
    let defaultValue = null;
    if (this.matchOp("=")) {
      defaultValue = this.parseExpression();
    }
    return {
      name: varTok.value,
      type,
      byRef,
      variadic,
      defaultValue,
      modifiers,
      line: varTok.line,
    };
  }
  parseReturnType() {
    if (!this.matchOp(":")) return null;
    return this.parseTypeHint();
  }
  parseFunctionDecl() {
    const tok = this.expectIdent("function");
    let byRefReturn = false;
    if (this.matchOp("&")) byRefReturn = true;
    const name = this.expectIdent().value;
    const params = this.parseParams();
    const returnType = this.parseReturnType();
    const block = this.parseBlock();
    return {
      kind: "function_decl", name, params, returnType, byRefReturn,
      body: block.body, line: tok.line,
    };
  }
  parseModifiers() {
    const mods = new Set();
    while (this.current().type === "ident" &&
      MODIFIERS.has(this.current().value.toLowerCase())) {
      mods.add(this.advance().value.toLowerCase());
    }
    return mods;
  }
  parseClassDecl() {
    const startTok = this.current();
    const mods = this.parseModifiers();
    this.expectIdent("class");
    const name = this.expectIdent().value;
    let parent = null;
    const interfaces = [];
    if (this.matchIdent("extends")) {
      parent = this.parseClassName();
    }
    if (this.matchIdent("implements")) {
      interfaces.push(this.parseClassName());
      while (this.matchOp(",")) interfaces.push(this.parseClassName());
    }
    const members = this.parseClassBody();
    return {
      kind: "class_decl", name, parent, interfaces, members,
      abstract: mods.has("abstract"), final: mods.has("final"),
      readonly: mods.has("readonly"), line: startTok.line,
    };
  }
  parseInterfaceDecl() {
    const tok = this.expectIdent("interface");
    const name = this.expectIdent().value;
    const parents = [];
    if (this.matchIdent("extends")) {
      parents.push(this.parseClassName());
      while (this.matchOp(",")) parents.push(this.parseClassName());
    }
    const members = this.parseClassBody();
    return { kind: "interface_decl", name, parents, members, line: tok.line };
  }
  parseTraitDecl() {
    const tok = this.expectIdent("trait");
    const name = this.expectIdent().value;
    const members = this.parseClassBody();
    return { kind: "trait_decl", name, members, line: tok.line };
  }
  parseEnumDecl() {
    const tok = this.expectIdent("enum");
    const name = this.expectIdent().value;
    let backing = null;
    if (this.matchOp(":")) backing = this.expectIdent().value;
    const interfaces = [];
    if (this.matchIdent("implements")) {
      interfaces.push(this.parseClassName());
      while (this.matchOp(",")) interfaces.push(this.parseClassName());
    }
    this.expectOp("{");
    const cases = [];
    const members = [];
    while (!this.isOp("}") && !this.atEof()) {
      if (this.isIdent("case")) {
        this.advance();
        const caseName = this.expectIdent().value;
        let value = null;
        if (this.matchOp("=")) value = this.parseExpression();
        this.optionalSemicolon();
        cases.push({ name: caseName, value });
        continue;
      }
      const member = this.parseClassMember();
      if (member) members.push(member);
    }
    this.expectOp("}");
    return { kind: "enum_decl", name, backing, interfaces, cases, members, line: tok.line };
  }
  parseClassBody() {
    this.expectOp("{");
    const members = [];
    while (!this.isOp("}") && !this.atEof()) {
      if (this.isOp(";")) {
        this.advance();
        continue;
      }
      const member = this.parseClassMember();
      if (member) {
        if (Array.isArray(member)) members.push(...member);
        else members.push(member);
      }
    }
    this.expectOp("}");
    return members;
  }
  parseClassMember() {
    const tok = this.current();
    if (this.isIdent("use")) {
      this.advance();
      const traits = [this.parseClassName()];
      while (this.matchOp(",")) traits.push(this.parseClassName());
      const adaptations = [];
      if (this.isOp("{")) {
        this.advance();
        while (!this.isOp("}") && !this.atEof()) {
          adaptations.push(this.parseTraitAdaptation());
        }
        this.expectOp("}");
      } else {
        this.optionalSemicolon();
      }
      return { kind: "trait_use", traits, adaptations, line: tok.line };
    }
    const mods = this.parseModifiers();
    if (this.isIdent("const")) {
      this.advance();
      let type = null;
      const save = this.pos;
      if (this.current().type === "ident" && this.peek(1).type === "ident") {
        type = this.parseTypeHint();
      } else {
        this.pos = save;
      }
      const consts = [];
      do {
        const constName = this.expectIdent().value;
        this.expectOp("=");
        const value = this.parseExpression();
        consts.push({ name: constName, value });
      } while (this.matchOp(","));
      this.optionalSemicolon();
      return {
        kind: "class_const", consts, type,
        visibility: this.visibilityOf(mods), line: tok.line,
      };
    }
    if (this.isIdent("function")) {
      this.advance();
      let byRefReturn = false;
      if (this.matchOp("&")) byRefReturn = true;
      let methodName;
      if (this.current().type === "ident") {
        methodName = this.advance().value;
      } else {
        this.fail("expected method name");
      }
      const params = this.parseParams();
      const returnType = this.parseReturnType();
      let body = null;
      if (this.isOp(";")) {
        this.advance();
      } else {
        body = this.parseBlock().body;
      }
      return {
        kind: "method", name: methodName, params, returnType, body,
        visibility: this.visibilityOf(mods),
        static: mods.has("static"),
        abstract: mods.has("abstract") || body === null,
        final: mods.has("final"),
        byRefReturn, line: tok.line,
      };
    }
    let type = null;
    if (this.current().type === "ident" || this.isOp("?")) {
      const save = this.pos;
      const candidate = this.tryParseTypeHint();
      if (candidate && this.current().type === "var") {
        type = candidate;
      } else {
        this.pos = save;
      }
    }
    const props = [];
    do {
      const varTok = this.current();
      if (varTok.type !== "var") {
        this.fail(`expected property, got ${this.describe(varTok)}`);
      }
      this.advance();
      let init = null;
      if (this.matchOp("=")) init = this.parseExpression();
      props.push({ name: varTok.value, init });
    } while (this.matchOp(","));
    this.optionalSemicolon();
    return {
      kind: "property", props, type,
      visibility: this.visibilityOf(mods),
      static: mods.has("static"),
      readonly: mods.has("readonly"),
      line: tok.line,
    };
  }
  visibilityOf(mods) {
    for (const v of VISIBILITY) {
      if (mods.has(v)) return v;
    }
    return "public";
  }
  parseTraitAdaptation() {
    const first = this.parseClassName();
    if (this.isOp("::")) {
      this.advance();
      const method = this.expectIdent().value;
      if (this.matchIdent("insteadof")) {
        const others = [this.parseClassName()];
        while (this.matchOp(",")) others.push(this.parseClassName());
        this.optionalSemicolon();
        return { kind: "insteadof", trait: first, method, others };
      }
      if (this.matchIdent("as")) {
        let visibility = null;
        let alias = null;
        if (this.current().type === "ident" &&
          VISIBILITY.has(this.current().value.toLowerCase())) {
          visibility = this.advance().value.toLowerCase();
        }
        if (this.current().type === "ident") {
          alias = this.advance().value;
        }
        this.optionalSemicolon();
        return { kind: "alias", trait: first, method, visibility, alias };
      }
      this.fail("expected insteadof or as in trait adaptation");
    }
    if (this.matchIdent("as")) {
      let visibility = null;
      let alias = null;
      if (this.current().type === "ident" &&
        VISIBILITY.has(this.current().value.toLowerCase())) {
        visibility = this.advance().value.toLowerCase();
      }
      if (this.current().type === "ident") {
        alias = this.advance().value;
      }
      this.optionalSemicolon();
      return { kind: "alias", trait: null, method: first, visibility, alias };
    }
    this.fail("invalid trait adaptation");
    return null;
  }
  parseExpression() {
    return this.parseAssignment();
  }
  parseAssignment() {
    const left = this.parseTernary();
    const tok = this.current();
    if (tok.type === "op" && tok.value === "=") {
      this.advance();
      let byRef = false;
      if (this.matchOp("&")) byRef = true;
      const value = this.parseAssignment();
      return { kind: "assign", op: "=", target: left, value, byRef, line: tok.line };
    }
    const compound = ["+=", "-=", "*=", "/=", "%=", ".=", "**=", "&=", "|=", "^=", "<<=", ">>=", "??="];
    if (tok.type === "op" && compound.includes(tok.value)) {
      this.advance();
      const value = this.parseAssignment();
      return { kind: "assign", op: tok.value, target: left, value, line: tok.line };
    }
    return left;
  }
  parseTernary() {
    const cond = this.parseCoalesce();
    if (this.isOp("?")) {
      const tok = this.advance();
      let thenExpr = null;
      if (!this.isOp(":")) {
        thenExpr = this.parseExpression();
      }
      this.expectOp(":");
      const elseExpr = this.parseTernary();
      return { kind: "ternary", cond, thenExpr, elseExpr, line: tok.line };
    }
    return cond;
  }
  parseCoalesce() {
    let left = this.parseOr();
    while (this.isOp("??")) {
      const tok = this.advance();
      const right = this.parseCoalesce();
      left = { kind: "coalesce", left, right, line: tok.line };
    }
    return left;
  }
  binaryLevel(nextMethod, ops, identOps = []) {
    let left = this[nextMethod]();
    for (;;) {
      const tok = this.current();
      let op = null;
      if (tok.type === "op" && ops.includes(tok.value)) op = tok.value;
      if (tok.type === "ident" && identOps.includes(tok.value.toLowerCase())) {
        op = tok.value.toLowerCase();
      }
      if (!op) break;
      this.advance();
      const right = this[nextMethod]();
      left = { kind: "binary", op, left, right, line: tok.line };
    }
    return left;
  }
  parseOr() {
    let left = this.binaryLevel("parseAnd", ["||"]);
    while (this.isIdent("or")) {
      const tok = this.advance();
      const right = this.binaryLevel("parseAnd", ["||"]);
      left = { kind: "binary", op: "or", left, right, line: tok.line };
    }
    return left;
  }
  parseAnd() {
    let left = this.binaryLevel("parseBitOr", ["&&"]);
    while (this.isIdent("and")) {
      const tok = this.advance();
      const right = this.binaryLevel("parseBitOr", ["&&"]);
      left = { kind: "binary", op: "and", left, right, line: tok.line };
    }
    while (this.isIdent("xor")) {
      const tok = this.advance();
      const right = this.binaryLevel("parseBitOr", ["&&"]);
      left = { kind: "binary", op: "xor", left, right, line: tok.line };
    }
    return left;
  }
  parseBitOr() {
    return this.binaryLevel("parseBitXor", ["|"]);
  }
  parseBitXor() {
    return this.binaryLevel("parseBitAnd", ["^"]);
  }
  parseBitAnd() {
    return this.binaryLevel("parseEquality", ["&"]);
  }
  parseEquality() {
    return this.binaryLevel("parseComparison", ["==", "!=", "<>", "===", "!=="]);
  }
  parseComparison() {
    let left = this.parseConcat();
    for (;;) {
      const tok = this.current();
      if (tok.type === "op" && ["<", ">", "<=", ">=", "<=>"].includes(tok.value)) {
        this.advance();
        const right = this.parseConcat();
        left = { kind: "binary", op: tok.value, left, right, line: tok.line };
        continue;
      }
      if (this.isIdent("instanceof")) {
        this.advance();
        let classExpr;
        if (this.current().type === "var") {
          const v = this.advance();
          classExpr = { kind: "var", name: v.value, line: v.line };
        } else if (this.isOp("(")) {
          this.advance();
          classExpr = this.parseExpression();
          this.expectOp(")");
        } else {
          classExpr = { kind: "const", name: this.parseClassName(), line: tok.line };
        }
        left = { kind: "instanceof", expr: left, classExpr, line: tok.line };
        continue;
      }
      break;
    }
    return left;
  }
  parseConcat() {
    return this.binaryLevel("parseShift", ["."]);
  }
  parseShift() {
    return this.binaryLevel("parseAddSub", ["<<", ">>"]);
  }
  parseAddSub() {
    return this.binaryLevel("parseMulDiv", ["+", "-"]);
  }
  parseMulDiv() {
    return this.binaryLevel("parseUnary", ["*", "/", "%"]);
  }
  parseUnary() {
    const tok = this.current();
    if (tok.type === "op" && ["!", "-", "+", "~", "@"].includes(tok.value)) {
      this.advance();
      const expr = this.parseUnary();
      return { kind: "unary", op: tok.value, expr, line: tok.line };
    }
    if (tok.type === "op" && (tok.value === "++" || tok.value === "--")) {
      this.advance();
      const expr = this.parseUnary();
      return { kind: "pre_incdec", op: tok.value, expr, line: tok.line };
    }
    if (this.isOp("(")) {
      const save = this.pos;
      this.advance();
      if (this.current().type === "ident" &&
        CAST_TYPES.has(this.current().value.toLowerCase()) &&
        this.peekIsOp(1, ")")) {
        const castType = this.advance().value.toLowerCase();
        this.advance();
        const expr = this.parseUnary();
        return { kind: "cast", castType, expr, line: tok.line };
      }
      this.pos = save;
    }
    if (this.isIdent("print")) {
      this.advance();
      const expr = this.parseUnary();
      return { kind: "print_expr", expr, line: tok.line };
    }
    if (this.isIdent("yield")) {
      this.advance();
      if (this.matchIdent("from")) {
        const expr = this.parseUnary();
        return { kind: "yield_from", expr, line: tok.line };
      }
      if (this.isOp(";") || this.isOp(")") || this.isOp(",") || this.isOp("]")) {
        return { kind: "yield", key: null, value: null, line: tok.line };
      }
      const first = this.parseAssignment();
      if (this.matchOp("=>")) {
        const value = this.parseAssignment();
        return { kind: "yield", key: first, value, line: tok.line };
      }
      return { kind: "yield", key: null, value: first, line: tok.line };
    }
    if (this.isIdent("throw")) {
      this.advance();
      const expr = this.parseUnary();
      return { kind: "throw_expr", expr, line: tok.line };
    }
    return this.parsePower();
  }
  parsePower() {
    const left = this.parsePostfix(this.parsePrimary());
    if (this.isOp("**")) {
      const tok = this.advance();
      const right = this.parseUnary();
      return { kind: "binary", op: "**", left, right, line: tok.line };
    }
    return left;
  }
  parsePostfix(node) {
    let current = node;
    for (;;) {
      const tok = this.current();
      if (this.isOp("[")) {
        this.advance();
        let index = null;
        if (!this.isOp("]")) index = this.parseExpression();
        this.expectOp("]");
        current = { kind: "index", target: current, index, line: tok.line };
        continue;
      }
      if (this.isOp("{")) {
        const save = this.pos;
        this.advance();
        if (this.isOp("}") || this.current().type === "number" || this.current().type === "var") {
          let index = null;
          if (!this.isOp("}")) index = this.parseExpression();
          this.expectOp("}");
          current = { kind: "index", target: current, index, line: tok.line };
          continue;
        }
        this.pos = save;
        break;
      }
      if (this.isOp("->") || this.isOp("?->")) {
        const nullsafe = tok.value === "?->";
        this.advance();
        let name;
        let dynamic = false;
        if (this.current().type === "ident") {
          name = this.advance().value;
        } else if (this.current().type === "var") {
          name = this.advance().value;
          dynamic = true;
        } else if (this.isOp("{")) {
          this.advance();
          const expr = this.parseExpression();
          this.expectOp("}");
          current = this.finishMember(current, expr, true, nullsafe, tok);
          continue;
        } else {
          this.fail("expected property or method name after ->");
        }
        current = this.finishMember(
          current,
          dynamic ? { kind: "var", name, line: tok.line } : name,
          dynamic, nullsafe, tok,
        );
        continue;
      }
      if (this.isOp("::")) {
        this.advance();
        let name;
        let dynamic = false;
        let isVar = false;
        if (this.current().type === "ident") {
          name = this.advance().value;
        } else if (this.current().type === "var") {
          name = this.advance().value;
          isVar = true;
        } else if (this.isOp("{")) {
          this.advance();
          const expr = this.parseExpression();
          this.expectOp("}");
          name = expr;
          dynamic = true;
        } else if (this.isIdent("class")) {
          name = "class";
          this.advance();
        } else {
          this.fail("expected name after ::");
        }
        if (this.isOp("(")) {
          const args = this.parseArgs();
          current = {
            kind: "static_call", target: current, name, dynamic,
            args, line: tok.line,
          };
        } else if (isVar) {
          current = {
            kind: "static_prop", target: current, name, line: tok.line,
          };
        } else {
          current = {
            kind: "class_const_access", target: current, name, dynamic,
            line: tok.line,
          };
        }
        continue;
      }
      if (this.isOp("(")) {
        const args = this.parseArgs();
        current = { kind: "call", callee: current, args, line: tok.line };
        continue;
      }
      if (this.isOp("++") || this.isOp("--")) {
        this.advance();
        current = { kind: "post_incdec", op: tok.value, expr: current, line: tok.line };
        continue;
      }
      break;
    }
    return current;
  }
  finishMember(target, name, dynamic, nullsafe, tok) {
    if (this.isOp("(")) {
      const args = this.parseArgs();
      return {
        kind: "method_call", target, name, dynamic, nullsafe, args,
        line: tok.line,
      };
    }
    return {
      kind: "prop", target, name, dynamic, nullsafe, line: tok.line,
    };
  }
  parseArgs() {
    this.expectOp("(");
    const args = [];
    if (!this.isOp(")")) {
      for (;;) {
        let spread = false;
        if (this.matchOp("...")) spread = true;
        let named = null;
        if (this.current().type === "ident" && this.peekIsOp(1, ":") &&
          !this.peekIsOp(1, "::")) {
          named = this.advance().value;
          this.advance();
        }
        const expr = this.parseExpression();
        args.push({ expr, spread, named });
        if (!this.matchOp(",")) break;
        if (this.isOp(")")) break;
      }
    }
    this.expectOp(")");
    return args;
  }
  parseArrayLiteral(open, close) {
    const tok = this.current();
    this.expectOp(open);
    const items = [];
    if (!this.isOp(close)) {
      for (;;) {
        let byRef = false;
        let spread = false;
        if (this.matchOp("...")) spread = true;
        if (this.matchOp("&")) byRef = true;
        const first = this.parseExpression();
        if (this.matchOp("=>")) {
          let valueByRef = false;
          if (this.matchOp("&")) valueByRef = true;
          const value = this.parseExpression();
          items.push({ key: first, value, byRef: valueByRef, spread: false });
        } else {
          items.push({ key: null, value: first, byRef, spread });
        }
        if (!this.matchOp(",")) break;
        if (this.isOp(close)) break;
      }
    }
    this.expectOp(close);
    return { kind: "array", items, line: tok.line };
  }
  parsePrimary() {
    const tok = this.current();
    if (tok.type === "number") {
      this.advance();
      return { kind: "number", value: tok.value, line: tok.line };
    }
    if (tok.type === "string") {
      this.advance();
      return { kind: "string", value: tok.value, line: tok.line };
    }
    if (tok.type === "interp") {
      this.advance();
      return { kind: "interp", parts: this.compileInterpParts(tok.value), line: tok.line };
    }
    if (tok.type === "backtick") {
      this.advance();
      return { kind: "backtick", parts: this.compileInterpParts(tok.value), line: tok.line };
    }
    if (tok.type === "var") {
      this.advance();
      return { kind: "var", name: tok.value, dollars: tok.dollars || 1, line: tok.line };
    }
    if (tok.type === "var_expr") {
      this.advance();
      const inner = parseExpressionString(tok.value);
      return { kind: "var_expr", expr: inner, dollars: tok.dollars || 1, line: tok.line };
    }
    if (this.isOp("(")) {
      this.advance();
      const expr = this.parseExpression();
      this.expectOp(")");
      return expr;
    }
    if (this.isOp("[")) {
      return this.parseArrayLiteral("[", "]");
    }
    if (tok.type === "ident") {
      const word = tok.value.toLowerCase();
      if (word === "true") {
        this.advance();
        return { kind: "bool", value: true, line: tok.line };
      }
      if (word === "false") {
        this.advance();
        return { kind: "bool", value: false, line: tok.line };
      }
      if (word === "null") {
        this.advance();
        return { kind: "null", line: tok.line };
      }
      if (word === "array" && this.peekIsOp(1, "(")) {
        this.advance();
        return this.parseArrayLiteral("(", ")");
      }
      if (word === "list" && this.peekIsOp(1, "(")) {
        this.advance();
        return this.parseArrayLiteral("(", ")");
      }
      if (word === "function" || (word === "static" && this.peekIsIdent(1, "function"))) {
        return this.parseClosure();
      }
      if (word === "fn" || (word === "static" && this.peekIsIdent(1, "fn"))) {
        return this.parseArrowFunction();
      }
      if (word === "new") {
        return this.parseNew();
      }
      if (word === "clone") {
        this.advance();
        const expr = this.parseUnary();
        return { kind: "clone", expr, line: tok.line };
      }
      if (word === "isset" || word === "empty") {
        this.advance();
        this.expectOp("(");
        const args = [this.parseExpression()];
        while (this.matchOp(",")) args.push(this.parseExpression());
        this.expectOp(")");
        return { kind: word, args, line: tok.line };
      }
      if (word === "exit" || word === "die") {
        this.advance();
        let args = [];
        if (this.isOp("(")) args = this.parseArgs();
        return { kind: "func_call", name: word, args, line: tok.line };
      }
      if (word === "eval") {
        this.advance();
        this.expectOp("(");
        const expr = this.parseExpression();
        this.expectOp(")");
        return { kind: "eval", expr, line: tok.line };
      }
      if (["include", "include_once", "require", "require_once"].includes(word)) {
        this.advance();
        const expr = this.parseUnary();
        return { kind: "include", mode: word, expr, line: tok.line };
      }
      if (word === "match") {
        return this.parseMatch();
      }
      if (word === "class" && this.peekIsOp(1, "(")) {
        this.fail("anonymous class needs new");
      }
      const name = this.parseClassName();
      if (this.isOp("(")) {
        const args = this.parseArgs();
        return { kind: "func_call", name, args, line: tok.line };
      }
      return { kind: "const", name, line: tok.line };
    }
    if (this.isOp("\\")) {
      const name = this.parseClassName();
      if (this.isOp("(")) {
        const args = this.parseArgs();
        return { kind: "func_call", name, args, line: tok.line };
      }
      return { kind: "const", name, line: tok.line };
    }
    this.fail(`unexpected ${this.describe(tok)}`);
    return null;
  }
  compileInterpParts(parts) {
    return parts.map((part) => {
      if (part.kind === "lit") return part;
      if (part.kind === "expr") {
        return { kind: "expr", expr: parseExpressionString(part.source) };
      }
      if (part.kind === "var") {
        let node = { kind: "var", name: part.name, line: 0 };
        if (part.index) {
          const indexNode = part.index.kind === "var"
            ? { kind: "var", name: part.index.name, line: 0 }
            : { kind: "literal_key", value: part.index.value, line: 0 };
          node = { kind: "index", target: node, index: indexNode, line: 0 };
        }
        if (part.prop) {
          node = { kind: "prop", target: node, name: part.prop, line: 0 };
        }
        return { kind: "expr", expr: node };
      }
      return part;
    });
  }
  parseClosure() {
    const tok = this.current();
    let isStatic = false;
    if (this.matchIdent("static")) isStatic = true;
    this.expectIdent("function");
    let byRefReturn = false;
    if (this.matchOp("&")) byRefReturn = true;
    const params = this.parseParams();
    const useVars = [];
    if (this.matchIdent("use")) {
      this.expectOp("(");
      if (!this.isOp(")")) {
        for (;;) {
          let byRef = false;
          if (this.matchOp("&")) byRef = true;
          const v = this.current();
          if (v.type !== "var") this.fail("expected variable in use()");
          this.advance();
          useVars.push({ name: v.value, byRef });
          if (!this.matchOp(",")) break;
        }
      }
      this.expectOp(")");
    }
    const returnType = this.parseReturnType();
    const block = this.parseBlock();
    return {
      kind: "closure", params, useVars, returnType, body: block.body,
      isStatic, byRefReturn, line: tok.line,
    };
  }
  parseArrowFunction() {
    const tok = this.current();
    let isStatic = false;
    if (this.matchIdent("static")) isStatic = true;
    this.expectIdent("fn");
    let byRefReturn = false;
    if (this.matchOp("&")) byRefReturn = true;
    const params = this.parseParams();
    const returnType = this.parseReturnType();
    this.expectOp("=>");
    const expr = this.parseAssignment();
    return {
      kind: "arrow", params, returnType, expr, isStatic, byRefReturn,
      line: tok.line,
    };
  }
  parseNew() {
    const tok = this.expectIdent("new");
    if (this.isIdent("class")) {
      this.advance();
      let args = [];
      if (this.isOp("(")) args = this.parseArgs();
      let parent = null;
      const interfaces = [];
      if (this.matchIdent("extends")) parent = this.parseClassName();
      if (this.matchIdent("implements")) {
        interfaces.push(this.parseClassName());
        while (this.matchOp(",")) interfaces.push(this.parseClassName());
      }
      const members = this.parseClassBody();
      return {
        kind: "new_anon", args, parent, interfaces, members, line: tok.line,
      };
    }
    let classExpr;
    if (this.current().type === "var") {
      const v = this.advance();
      classExpr = { kind: "var", name: v.value, line: v.line };
      classExpr = this.parsePostfix(classExpr);
      if (classExpr.kind === "call") {
        return { kind: "new_dynamic", classExpr: classExpr.callee, args: classExpr.args, line: tok.line };
      }
    } else if (this.isOp("(")) {
      this.advance();
      classExpr = this.parseExpression();
      this.expectOp(")");
    } else {
      classExpr = { kind: "const", name: this.parseClassName(), line: tok.line };
    }
    let args = [];
    if (this.isOp("(")) args = this.parseArgs();
    return { kind: "new", classExpr, args, line: tok.line };
  }
  parseMatch() {
    const tok = this.expectIdent("match");
    this.expectOp("(");
    const subject = this.parseExpression();
    this.expectOp(")");
    this.expectOp("{");
    const arms = [];
    while (!this.isOp("}") && !this.atEof()) {
      if (this.matchIdent("default")) {
        this.expectOp("=>");
        const value = this.parseExpression();
        arms.push({ conds: null, value });
      } else {
        const conds = [this.parseExpression()];
        while (this.matchOp(",")) {
          if (this.isOp("=>")) break;
          conds.push(this.parseExpression());
        }
        this.expectOp("=>");
        const value = this.parseExpression();
        arms.push({ conds, value });
      }
      if (!this.matchOp(",")) break;
    }
    this.expectOp("}");
    return { kind: "match", subject, arms, line: tok.line };
  }
}
export function parse(source, options = {}) {
  const hasTag = String(source).includes("<?php") || String(source).includes("<?=");
  const tokens = tokenize(source, { startInPhp: !hasTag && !options.html });
  const parser = new Parser(tokens);
  return parser.parseProgram();
}
export function parseExpressionString(source) {
  const tokens = tokenize(source, { startInPhp: true });
  const parser = new Parser(tokens);
  const expr = parser.parseExpression();
  return expr;
}
export function parseFragment(source) {
  const tokens = tokenize(source, { startInPhp: true });
  const parser = new Parser(tokens);
  const body = [];
  while (!parser.atEof()) {
    const stmt = parser.parseStatement();
    if (stmt) body.push(stmt);
  }
  return { kind: "program", body, line: 1 };
}
export { Lexer };
