import { ParseError } from "./errors.mjs";
import { tokenize } from "./lexer.mjs";
import { node, param, typeRef, walk } from "./ast.mjs";

const MODIFIERS = new Set([
  "public", "private", "protected", "internal", "open", "final", "abstract",
  "override", "lateinit", "const", "data", "sealed", "inner", "value",
  "enum", "annotation", "companion", "suspend", "inline", "noinline",
  "crossinline", "reified", "infix", "operator", "tailrec", "external",
  "actual", "expect", "vararg",
]);

const SOFT_KEYWORDS = new Set([
  "by", "get", "set", "field", "param", "property", "receiver", "where",
  "value", "data", "inner", "delegate", "dynamic",
]);

const INFIX_OPS = new Set([
  "to", "downTo", "until", "step", "union", "intersect", "subtract",
  "shl", "shr", "ushr", "and", "or", "xor",
]);

export class Parser {
  constructor(tokens, source = "") {
    this.tokens = tokens;
    this.source = source;
    this.i = 0;
  }
  static parse(source, file = "<input>") {
    return new Parser(tokenize(source, file), source).parseProgram();
  }
  peek(k = 0) {
    return this.tokens[Math.min(this.i + k, this.tokens.length - 1)];
  }
  current() { return this.peek(0); }
  atEof() { return this.current().type === "eof"; }
  advance() {
    const tok = this.current();
    if (this.i < this.tokens.length - 1) this.i++;
    return tok;
  }
  check(value) {
    const tok = this.current();
    return tok.value === value && (tok.type === "op" || tok.type === "keyword");
  }
  checkType(type) { return this.current().type === type; }
  match(value) {
    if (this.check(value)) { this.advance(); return true; }
    return false;
  }
  expect(value, what = null) {
    if (!this.check(value)) {
      throw new ParseError(
        `Expected ${what ?? `'${value}'`} but found ${this.current().describe()}`,
        this.current().pos,
      );
    }
    return this.advance();
  }
  expectIdent(what = "identifier") {
    const tok = this.current();
    if (tok.type === "ident") { this.advance(); return tok; }
    if (tok.type === "keyword" && SOFT_KEYWORDS.has(tok.value)) {
      this.advance();
      return tok;
    }
    throw new ParseError(`Expected ${what} but found ${tok.describe()}`, tok.pos);
  }
  isIdentLike(tok = this.current()) {
    return tok.type === "ident" || (tok.type === "keyword" && SOFT_KEYWORDS.has(tok.value));
  }
  skipNewlines() {
    while (this.checkType("newline")) this.advance();
  }
  skipSeparators() {
    while (this.checkType("newline") || this.check(";")) this.advance();
  }
  error(message, tok = this.current()) {
    throw new ParseError(message, tok.pos);
  }

  parseProgram() {
    const start = this.current().pos;
    const items = [];
    const imports = [];
    this.skipSeparators();
    while (!this.atEof()) {
      if (this.check("package")) {
        this.advance();
        this.parseQualifiedName();
        this.skipSeparators();
        continue;
      }
      if (this.check("import")) {
        imports.push(this.parseImport());
        this.skipSeparators();
        continue;
      }
      const item = this.parseTopLevelItem();
      items.push(item);
      this.skipSeparators();
    }
    return node("Program", start, {
      items,
      imports,
      declarations: items.filter((x) => x.isDeclaration),
      statements: items.filter((x) => !x.isDeclaration),
    });
  }
  parseQualifiedName() {
    const parts = [this.expectIdent("qualified name").value];
    while (this.check(".")) {
      this.advance();
      if (this.check("*")) { this.advance(); parts.push("*"); break; }
      parts.push(this.expectIdent("qualified name segment").value);
    }
    return parts.join(".");
  }
  parseImport() {
    const start = this.expect("import").pos;
    const path = this.parseQualifiedName();
    let alias = null;
    if (this.isIdentLike() && this.current().value === "as") {
      this.advance();
      alias = this.expectIdent("import alias").value;
    } else if (this.check("as")) {
      this.advance();
      alias = this.expectIdent("import alias").value;
    }
    return node("Import", start, { path, alias });
  }
  parseAnnotations() {
    const annotations = [];
    while (this.check("@")) {
      const start = this.advance().pos;
      let target = null;
      let name = this.expectIdent("annotation name").value;
      if (this.check(":")) {
        this.advance();
        target = name;
        name = this.expectIdent("annotation name").value;
      }
      while (this.check(".")) {
        this.advance();
        name += "." + this.expectIdent("annotation name segment").value;
      }
      let args = [];
      if (this.check("(")) args = this.parseCallArgs().args;
      annotations.push({ name, target, args, pos: start });
      this.skipNewlines();
    }
    return annotations;
  }
  parseModifiers() {
    const modifiers = [];
    for (;;) {
      this.parseAnnotations();
      const tok = this.current();
      if (tok.type === "keyword" && MODIFIERS.has(tok.value)) {
        modifiers.push(tok.value);
        this.advance();
        continue;
      }
      break;
    }
    return modifiers;
  }
  looksLikeDeclaration() {
    let j = this.i;
    const tokAt = (k) => this.tokens[Math.min(k, this.tokens.length - 1)];
    while (tokAt(j).value === "@") {
      j++;
      while (tokAt(j).type === "ident" || tokAt(j).value === "." || tokAt(j).value === ":") j++;
      if (tokAt(j).value === "(") {
        let depth = 0;
        while (j < this.tokens.length) {
          if (tokAt(j).value === "(") depth++;
          if (tokAt(j).value === ")") { depth--; if (depth === 0) { j++; break; } }
          j++;
        }
      }
      while (tokAt(j).type === "newline") j++;
    }
    while (tokAt(j).type === "keyword" && MODIFIERS.has(tokAt(j).value)) j++;
    const tok = tokAt(j);
    return ["fun", "class", "interface", "object", "val", "var", "typealias", "constructor", "init"].includes(tok.value)
      && tok.type === "keyword";
  }
  parseTopLevelItem() {
    if (this.looksLikeDeclaration()) {
      const decl = this.parseDeclaration("top");
      decl.isDeclaration = ["FunDecl", "ClassDecl", "InterfaceDecl", "ObjectDecl", "PropertyDecl", "TypeAliasDecl"].includes(decl.kind);
      return decl;
    }
    return this.parseStatement();
  }
  parseDeclaration(context) {
    const annotations = this.parseAnnotations();
    const modifiers = this.parseModifiers();
    const tok = this.current();
    let decl;
    if (this.check("fun")) decl = this.parseFunDecl(modifiers);
    else if (this.check("class")) decl = this.parseClassDecl(modifiers);
    else if (this.check("interface")) decl = this.parseInterfaceDecl(modifiers);
    else if (this.check("object")) decl = this.parseObjectDecl(modifiers);
    else if ((this.check("val") || this.check("var")) && this.peek(1).value === "(") decl = this.parseLocalVariable();
    else if (this.check("val") || this.check("var")) decl = this.parsePropertyDecl(modifiers, context);
    else if (this.check("typealias")) decl = this.parseTypeAlias(modifiers);
    else if (this.check("constructor")) decl = this.parseConstructorDecl(modifiers);
    else if (this.check("init")) decl = this.parseInitBlock();
    else this.error(`Expected declaration but found ${tok.describe()}`);
    decl.annotations = annotations;
    decl.isDeclaration = true;
    return decl;
  }
  parseTypeParams() {
    const params = [];
    if (!this.check("<")) return params;
    this.advance();
    this.skipNewlines();
    for (;;) {
      if (this.check("out") || this.check("in") || this.check("reified")) this.advance();
      const nameTok = this.expectIdent("type parameter name");
      let bound = null;
      if (this.match(":")) bound = this.parseType();
      params.push({ name: nameTok.value, bound, pos: nameTok.pos });
      this.skipNewlines();
      if (this.match(",")) { this.skipNewlines(); continue; }
      break;
    }
    this.expect(">", "'>' after type parameters");
    return params;
  }
  parseFunDecl(modifiers) {
    const start = this.expect("fun").pos;
    const typeParams = this.parseTypeParams();
    this.skipNewlines();
    let receiverType = null;
    let name = null;
    const save = this.i;
    try {
      const candidate = this.parseType();
      if (this.check(".") && this.isIdentLike(this.peek(1))) {
        this.advance();
        name = this.expectIdent("function name").value;
        receiverType = candidate;
      } else {
        throw new ParseError("not extension", this.current().pos);
      }
    } catch {
      this.i = save;
      name = this.expectIdent("function name").value;
    }
    this.skipNewlines();
    const params = this.parseParams(true);
    let returnTypeRef = null;
    if (this.match(":")) {
      this.skipNewlines();
      returnTypeRef = this.parseType();
    }
    this.skipNewlines();
    let body = null;
    let exprBody = null;
    if (this.check("{")) {
      body = this.parseBlock();
    } else if (this.match("=")) {
      this.skipNewlines();
      exprBody = this.parseExpression();
    }
    return node("FunDecl", start, {
      name,
      params,
      returnTypeRef,
      body,
      exprBody,
      receiverType,
      typeParams,
      modifiers,
      suspend: modifiers.includes("suspend"),
      infix: modifiers.includes("infix"),
      operator: modifiers.includes("operator"),
    });
  }
  parseParams(allowProperty = false) {
    this.expect("(", "'(' before parameters");
    const params = [];
    this.skipNewlines();
    if (this.match(")")) return params;
    for (;;) {
      this.skipNewlines();
      const annotations = this.parseAnnotations();
      const modifiers = [];
      let property = null;
      for (;;) {
        const tok = this.current();
        if (this.check("val") || this.check("var")) {
          property = tok.value;
          this.advance();
          continue;
        }
        if (tok.type === "keyword" && MODIFIERS.has(tok.value)) {
          modifiers.push(tok.value);
          this.advance();
          continue;
        }
        break;
      }
      const nameTok = this.expectIdent("parameter name");
      let typeRefValue = null;
      if (this.match(":")) {
        this.skipNewlines();
        typeRefValue = this.parseType();
      }
      let defaultValue = null;
      if (this.match("=")) {
        this.skipNewlines();
        defaultValue = this.parseExpression();
      }
      const p = param(nameTok.value, nameTok.pos, {
        typeRef: typeRefValue,
        defaultValue,
        vararg: modifiers.includes("vararg"),
        property: allowProperty ? property : null,
        modifiers,
      });
      p.annotations = annotations;
      params.push(p);
      this.skipNewlines();
      if (this.match(",")) {
        this.skipNewlines();
        if (this.check(")")) { this.advance(); break; }
        continue;
      }
      this.expect(")", "')' after parameters");
      break;
    }
    return params;
  }
  parseClassDecl(modifiers) {
    const start = this.expect("class").pos;
    const nameTok = this.expectIdent("class name");
    const typeParams = this.parseTypeParams();
    this.skipNewlines();
    let primaryParams = [];
    if (this.check("constructor")) {
      this.advance();
      this.skipNewlines();
    }
    if (this.check("(")) primaryParams = this.parseParams(true);
    const supertypes = this.parseSupertypes();
    this.parseWhereClause();
    this.skipNewlines();
    let members = [];
    if (this.check("{")) members = this.parseClassBody();
    return node("ClassDecl", start, {
      name: nameTok.value,
      data: modifiers.includes("data"),
      sealed: modifiers.includes("sealed"),
      abstract: modifiers.includes("abstract"),
      enum: modifiers.includes("enum"),
      primaryParams,
      supertypes,
      members,
      typeParams,
      modifiers,
    });
  }
  parseInterfaceDecl(modifiers) {
    const start = this.expect("interface").pos;
    const nameTok = this.expectIdent("interface name");
    const typeParams = this.parseTypeParams();
    const supertypes = this.parseSupertypes();
    this.parseWhereClause();
    this.skipNewlines();
    let members = [];
    if (this.check("{")) members = this.parseClassBody();
    return node("InterfaceDecl", start, {
      name: nameTok.value,
      supertypes,
      members,
      typeParams,
      modifiers,
    });
  }
  parseObjectDecl(modifiers) {
    const start = this.expect("object").pos;
    let name = "Companion";
    if (this.isIdentLike()) name = this.advance().value;
    const supertypes = this.parseSupertypes();
    this.skipNewlines();
    let members = [];
    if (this.check("{")) members = this.parseClassBody();
    return node("ObjectDecl", start, {
      name,
      supertypes,
      members,
      modifiers,
      companion: modifiers.includes("companion"),
    });
  }
  parseSupertypes() {
    const supertypes = [];
    this.skipNewlines();
    if (!this.match(":")) return supertypes;
    this.skipNewlines();
    for (;;) {
      const ref = this.parseType();
      let callArgs = null;
      if (this.check("(")) callArgs = this.parseCallArgs().args;
      ref.callArgs = callArgs;
      supertypes.push(ref);
      this.skipNewlines();
      if (this.match(",")) { this.skipNewlines(); continue; }
      break;
    }
    return supertypes;
  }
  parseWhereClause() {
    if (!this.check("where")) return;
    this.advance();
    for (;;) {
      this.expectIdent("where clause type parameter");
      this.expect(":", "':' in where clause");
      this.parseType();
      if (this.match(",")) continue;
      break;
    }
  }
  parseClassBody() {
    this.expect("{", "'{' before class body");
    const members = [];
    this.skipSeparators();
    while (!this.check("}") && !this.atEof()) {
      if (this.check("companion")) {
        const save = this.i;
        const mods = this.parseModifiers();
        if (this.check("object")) {
          const obj = this.parseObjectDecl(mods);
          obj.isDeclaration = true;
          members.push(obj);
        } else {
          this.i = save;
          members.push(this.parseDeclaration("class"));
        }
      } else if (this.looksLikeDeclaration()) {
        members.push(this.parseDeclaration("class"));
      } else {
        this.error(`Expected class member but found ${this.current().describe()}`);
      }
      this.skipSeparators();
    }
    this.expect("}", "'}' after class body");
    return members;
  }
  parseInitBlock() {
    const start = this.expect("init").pos;
    this.skipNewlines();
    const body = this.parseBlock();
    return node("InitBlock", start, { body });
  }
  parseConstructorDecl(modifiers) {
    const start = this.expect("constructor").pos;
    const params = this.parseParams(false);
    let delegation = null;
    this.skipNewlines();
    if (this.match(":")) {
      this.skipNewlines();
      const kindTok = this.current();
      if (this.check("this") || this.check("super")) {
        this.advance();
        const args = this.check("(") ? this.parseCallArgs().args : [];
        delegation = { kind: kindTok.value, args, pos: kindTok.pos };
      } else {
        this.error("Expected 'this' or 'super' in constructor delegation");
      }
    }
    this.skipNewlines();
    let body = null;
    if (this.check("{")) body = this.parseBlock();
    return node("ConstructorDecl", start, { params, delegation, body, modifiers });
  }
  parsePropertyDecl(modifiers, context) {
    const kindTok = this.advance();
    const mutable = kindTok.value === "var";
    this.skipNewlines();
    let receiverType = null;
    const save = this.i;
    try {
      const candidate = this.parseType();
      if (this.check(".") && this.isIdentLike(this.peek(1))) {
        this.advance();
        receiverType = candidate;
      } else {
        throw new ParseError("not extension property", this.current().pos);
      }
    } catch {
      this.i = save;
    }
    const nameTok = this.expectIdent("property name");
    let typeRefValue = null;
    if (this.match(":")) {
      this.skipNewlines();
      typeRefValue = this.parseType();
    }
    let initializer = null;
    let delegate = null;
    if (this.check("by")) {
      this.advance();
      this.skipNewlines();
      delegate = this.parseExpression();
    } else if (this.match("=")) {
      this.skipNewlines();
      initializer = this.parseExpression();
    }
    let getter = null;
    let setter = null;
    for (let round = 0; round < 2; round++) {
      const savePos = this.i;
      this.skipNewlines();
      if (this.isIdentLike() && (this.current().value === "get" || this.current().value === "set")
        && this.peek(1).value === "(") {
        const accessor = this.parseAccessor();
        if (accessor.kind === "get") getter = accessor;
        else setter = accessor;
      } else {
        this.i = savePos;
        break;
      }
    }
    const kind = context === "class" || context === "top" ? "PropertyDecl" : mutable ? "VarDecl" : "ValDecl";
    return node(kind, kindTok.pos, {
      name: nameTok.value,
      mutable,
      typeRef: typeRefValue,
      initializer,
      delegate,
      getter,
      setter,
      receiverType,
      modifiers,
      lateinit: modifiers.includes("lateinit"),
    });
  }
  parseAccessor() {
    const nameTok = this.advance();
    const params = this.parseParams(false);
    let returnTypeRef = null;
    if (this.match(":")) returnTypeRef = this.parseType();
    this.skipNewlines();
    let body = null;
    let exprBody = null;
    if (this.check("{")) body = this.parseBlock();
    else if (this.match("=")) {
      this.skipNewlines();
      exprBody = this.parseExpression();
    }
    return { kind: nameTok.value, params, returnTypeRef, body, exprBody, pos: nameTok.pos };
  }
  parseTypeAlias(modifiers) {
    const start = this.expect("typealias").pos;
    const nameTok = this.expectIdent("typealias name");
    const typeParams = this.parseTypeParams();
    this.expect("=", "'=' in typealias");
    this.skipNewlines();
    const target = this.parseType();
    return node("TypeAliasDecl", start, { name: nameTok.value, target, typeParams, modifiers });
  }

  parseType() {
    const start = this.current().pos;
    let suspend = false;
    if (this.check("suspend")) {
      suspend = true;
      this.advance();
      this.skipNewlines();
    }
    if (this.check("(")) {
      const save = this.i;
      try {
        this.advance();
        this.skipNewlines();
        const params = [];
        if (!this.check(")")) {
          for (;;) {
            this.skipNewlines();
            if (this.isIdentLike() && this.peek(1).value === ":") {
              this.advance();
              this.advance();
            }
            params.push(this.parseType());
            this.skipNewlines();
            if (this.match(",")) continue;
            break;
          }
        }
        this.expect(")", "')' in function type");
        this.skipNewlines();
        if (this.match("->")) {
          this.skipNewlines();
          const returnType = this.parseType();
          const ref = typeRef("Function", start, { nullable: this.match("?") });
          ref.function = { params, returnType, suspend, receiver: null };
          return ref;
        }
        if (params.length === 1 && !suspend) {
          const inner = params[0];
          if (this.match("?")) inner.nullable = true;
          return inner;
        }
        throw new ParseError("not a function type", start);
      } catch (err) {
        if (suspend) throw err;
        this.i = save;
      }
    }
    if (!this.isIdentLike() && this.current().type !== "keyword") {
      this.error(`Expected type but found ${this.current().describe()}`);
    }
    let name = this.advance().value;
    while (this.check(".") && this.isIdentLike(this.peek(1))) {
      const afterName = this.peek(2);
      if (afterName.value === "(") break;
      this.advance();
      name = this.advance().value;
    }
    const args = [];
    if (this.check("<")) {
      this.advance();
      this.skipNewlines();
      for (;;) {
        this.skipNewlines();
        if (this.check("*")) {
          this.advance();
          args.push(null);
        } else {
          if (this.check("out") || this.check("in")) this.advance();
          args.push(this.parseType());
        }
        this.skipNewlines();
        if (this.match(",")) continue;
        break;
      }
      this.expect(">", "'>' after type arguments");
    }
    let nullable = false;
    if (this.check("?")) {
      this.advance();
      nullable = true;
    }
    const base = typeRef(name, start, { args, nullable });
    if (this.check(".") && this.peek(1).value === "(") {
      this.advance();
      const save = this.i;
      try {
        this.advance();
        this.skipNewlines();
        const params = [];
        if (!this.check(")")) {
          for (;;) {
            params.push(this.parseType());
            this.skipNewlines();
            if (this.match(",")) { this.skipNewlines(); continue; }
            break;
          }
        }
        this.expect(")", "')' in receiver function type");
        this.skipNewlines();
        this.expect("->", "'->' in receiver function type");
        this.skipNewlines();
        const returnType = this.parseType();
        const ref = typeRef("Function", start, { nullable: this.match("?") });
        ref.function = { params, returnType, suspend, receiver: base };
        return ref;
      } catch (err) {
        this.i = save - 1;
        throw err;
      }
    }
    if (suspend) this.error("Expected function type after 'suspend'", { pos: start });
    return base;
  }

  parseBlock() {
    const start = this.expect("{", "'{'").pos;
    const statements = [];
    this.skipSeparators();
    while (!this.check("}") && !this.atEof()) {
      statements.push(this.parseStatementOrDeclaration());
      this.skipSeparators();
    }
    this.expect("}", "'}' after block");
    return node("Block", start, { statements });
  }
  parseStatementOrDeclaration() {
    if (this.looksLikeDeclaration()) {
      const decl = this.parseDeclaration("local");
      return decl;
    }
    return this.parseStatement();
  }
  parseStatement() {
    this.skipSeparators();
    const tok = this.current();
    if (this.isIdentLike() && this.peek(1).value === "@"
      && ["for", "while", "do"].includes(this.peek(2).value)) {
      const label = this.advance().value;
      this.advance();
      const stmt = this.parseStatement();
      stmt.label = label;
      return stmt;
    }
    if (this.check("val") || this.check("var")) return this.parseLocalVariable();
    if (this.check("for")) return this.parseFor();
    if (this.check("while")) return this.parseWhile();
    if (this.check("do")) return this.parseDoWhile();
    if (this.check("return")) return this.parseReturn();
    if (this.check("break") || this.check("continue")) {
      const kw = this.advance();
      let label = null;
      if (this.check("@")) {
        this.advance();
        label = this.expectIdent("label name").value;
      }
      return node(kw.value === "break" ? "Break" : "Continue", kw.pos, { label });
    }
    if (this.check("throw")) {
      const kw = this.advance();
      this.skipNewlines();
      const value = this.parseExpression();
      return node("Throw", kw.pos, { value });
    }
    if (this.check("{")) {
      const save = this.i;
      const block = this.parseBlock();
      return block;
    }
    const expr = this.parseExpression();
    return node("ExprStmt", expr.pos, { expr });
  }
  parseLocalVariable() {
    const kindTok = this.advance();
    const mutable = kindTok.value === "var";
    this.skipNewlines();
    if (this.check("(")) {
      this.advance();
      this.skipNewlines();
      const names = [];
      for (;;) {
        this.skipNewlines();
        const nameTok = this.expectIdent("destructured name");
        let typeRefValue = null;
        if (this.match(":")) typeRefValue = this.parseType();
        names.push({ name: nameTok.value, typeRef: typeRefValue, pos: nameTok.pos });
        this.skipNewlines();
        if (this.match(",")) continue;
        break;
      }
      this.expect(")", "')' after destructuring declaration");
      this.expect("=", "'=' in destructuring declaration");
      this.skipNewlines();
      const initializer = this.parseExpression();
      return node("DestructureDecl", kindTok.pos, { names, mutable, initializer });
    }
    const decl = this.parsePropertyRest(kindTok, mutable);
    decl.kind = mutable ? "VarDecl" : "ValDecl";
    decl.isDeclaration = false;
    return decl;
  }
  parsePropertyRest(kindTok, mutable) {
    const nameTok = this.expectIdent("variable name");
    let typeRefValue = null;
    if (this.match(":")) {
      this.skipNewlines();
      typeRefValue = this.parseType();
    }
    let initializer = null;
    let delegate = null;
    if (this.check("by")) {
      this.advance();
      this.skipNewlines();
      delegate = this.parseExpression();
    } else if (this.match("=")) {
      this.skipNewlines();
      initializer = this.parseExpression();
    }
    return node(mutable ? "VarDecl" : "ValDecl", kindTok.pos, {
      name: nameTok.value,
      mutable,
      typeRef: typeRefValue,
      initializer,
      delegate,
      getter: null,
      setter: null,
      modifiers: [],
    });
  }
  parseReturn() {
    const kw = this.expect("return").pos;
    let label = null;
    if (this.check("@")) {
      this.advance();
      label = this.expectIdent("return label").value;
    }
    if (this.checkType("newline") || this.check(";") || this.check("}") || this.atEof()) {
      return node("Return", kw, { value: null, label });
    }
    const value = this.parseExpression();
    return node("Return", kw, { value, label });
  }
  parseFor() {
    const start = this.expect("for").pos;
    this.skipNewlines();
    this.expect("(", "'(' after for");
    this.skipNewlines();
    let variable = null;
    let destructuring = null;
    if (this.check("(")) {
      this.advance();
      destructuring = [];
      for (;;) {
        this.skipNewlines();
        destructuring.push(this.expectIdent("destructured loop variable").value);
        this.skipNewlines();
        if (this.match(",")) continue;
        break;
      }
      this.expect(")", "')' after destructured loop variables");
    } else {
      variable = this.expectIdent("loop variable").value;
      if (this.match(":")) this.parseType();
    }
    this.skipNewlines();
    this.expect("in", "'in' in for loop");
    this.skipNewlines();
    const iterable = this.parseExpression();
    this.skipNewlines();
    this.expect(")", "')' after for loop header");
    this.skipNewlines();
    const body = this.parseLoopBody();
    return node("For", start, { variable, destructuring, iterable, body, label: null });
  }
  parseWhile() {
    const start = this.expect("while").pos;
    this.skipNewlines();
    this.expect("(", "'(' after while");
    this.skipNewlines();
    const condition = this.parseExpression();
    this.skipNewlines();
    this.expect(")", "')' after while condition");
    this.skipNewlines();
    const body = this.parseLoopBody();
    return node("While", start, { condition, body, label: null });
  }
  parseDoWhile() {
    const start = this.expect("do").pos;
    this.skipNewlines();
    const body = this.parseLoopBody();
    this.skipNewlines();
    this.expect("while", "'while' after do block");
    this.skipNewlines();
    this.expect("(", "'(' after while");
    this.skipNewlines();
    const condition = this.parseExpression();
    this.skipNewlines();
    this.expect(")", "')' after do-while condition");
    return node("DoWhile", start, { condition, body, label: null });
  }
  parseLoopBody() {
    if (this.check("{")) return this.parseBlock();
    const stmt = this.parseStatementOrDeclaration();
    return node("Block", stmt.pos, { statements: [stmt] });
  }
  parseIf() {
    const start = this.expect("if").pos;
    this.skipNewlines();
    this.expect("(", "'(' after if");
    this.skipNewlines();
    const condition = this.parseExpression();
    this.skipNewlines();
    this.expect(")", "')' after if condition");
    this.skipNewlines();
    let thenBranch;
    if (this.check("{")) thenBranch = this.parseBlock();
    else thenBranch = this.parseStatementOrDeclaration();
    const save = this.i;
    this.skipSeparators();
    let elseBranch = null;
    if (this.check("else")) {
      this.advance();
      this.skipNewlines();
      if (this.check("if")) elseBranch = this.parseIf();
      else if (this.check("{")) elseBranch = this.parseBlock();
      else elseBranch = this.parseStatementOrDeclaration();
    } else {
      this.i = save;
    }
    return node("If", start, { condition, thenBranch, elseBranch });
  }
  parseWhen() {
    const start = this.expect("when").pos;
    this.skipNewlines();
    let subject = null;
    let subjectDecl = null;
    if (this.check("(")) {
      this.advance();
      this.skipNewlines();
      if (this.check("val") || this.check("var")) {
        subjectDecl = this.parseLocalVariable();
        subject = node("Ident", subjectDecl.pos, { name: subjectDecl.name });
      } else {
        subject = this.parseExpression();
      }
      this.skipNewlines();
      this.expect(")", "')' after when subject");
    }
    this.skipNewlines();
    this.expect("{", "'{' before when branches");
    const branches = [];
    this.skipSeparators();
    while (!this.check("}") && !this.atEof()) {
      const branchStart = this.current().pos;
      let isElse = false;
      const conditions = [];
      if (this.check("else")) {
        this.advance();
        isElse = true;
      } else {
        for (;;) {
          this.skipNewlines();
          if (this.check("in") || (this.check("!") && this.peek(1).value === "in")) {
            let negated = false;
            if (this.check("!")) { this.advance(); negated = true; }
            this.expect("in");
            this.skipNewlines();
            conditions.push({ kind: "in", expr: this.parseExpression(), negated });
          } else if (this.check("is") || (this.check("!") && this.peek(1).value === "is")) {
            let negated = false;
            if (this.check("!")) { this.advance(); negated = true; }
            this.expect("is");
            this.skipNewlines();
            conditions.push({ kind: "is", typeRef: this.parseType(), negated });
          } else {
            conditions.push({ kind: "value", expr: this.parseExpression() });
          }
          this.skipNewlines();
          if (this.match(",")) continue;
          break;
        }
      }
      this.skipNewlines();
      this.expect("->", "'->' in when branch");
      this.skipNewlines();
      let body;
      if (this.check("{")) body = this.parseBlock();
      else body = this.parseStatementOrDeclaration();
      branches.push(node("WhenBranch", branchStart, { conditions, body, isElse }));
      this.skipSeparators();
    }
    this.expect("}", "'}' after when branches");
    return node("When", start, { subject, subjectDecl, branches });
  }
  parseTry() {
    const start = this.expect("try").pos;
    this.skipNewlines();
    const block = this.parseBlock();
    const catches = [];
    let finallyBlock = null;
    for (;;) {
      const save = this.i;
      this.skipNewlines();
      if (this.check("catch")) {
        const catchStart = this.advance().pos;
        this.skipNewlines();
        this.expect("(", "'(' after catch");
        this.skipNewlines();
        const nameTok = this.expectIdent("exception variable");
        let typeRefValue = null;
        if (this.match(":")) {
          this.skipNewlines();
          typeRefValue = this.parseType();
        }
        this.skipNewlines();
        this.expect(")", "')' after catch parameter");
        this.skipNewlines();
        const catchBlock = this.parseBlock();
        catches.push(node("CatchClause", catchStart, {
          name: nameTok.value,
          typeRef: typeRefValue,
          block: catchBlock,
        }));
        continue;
      }
      if (this.check("finally")) {
        this.advance();
        this.skipNewlines();
        finallyBlock = this.parseBlock();
        break;
      }
      this.i = save;
      break;
    }
    if (catches.length === 0 && !finallyBlock) {
      this.error("try must have at least one catch or finally block", { pos: start });
    }
    return node("Try", start, { block, catches, finallyBlock });
  }

  parseExpression() {
    return this.parseAssignment();
  }
  parseAssignment() {
    const left = this.parseElvis();
    const tok = this.current();
    if (["=", "+=", "-=", "*=", "/=", "%="].includes(tok.value) && tok.type === "op") {
      if (!["Ident", "Member", "Index"].includes(left.kind)) {
        this.error("Invalid assignment target", tok);
      }
      this.advance();
      this.skipNewlines();
      const value = this.parseAssignment();
      return node("Assign", left.pos, { target: left, value, op: tok.value });
    }
    return left;
  }
  parseElvis() {
    const left = this.parseInfix();
    if (this.check("?:")) {
      const op = this.advance();
      this.skipNewlines();
      const right = this.parseElvis();
      return node("Binary", left.pos, { op: "?:", left, right });
    }
    return left;
  }
  parseInfix() {
    let left = this.parseOr();
    for (;;) {
      const tok = this.current();
      if (tok.type === "ident" && INFIX_OPS.has(tok.value)) {
        this.advance();
        this.skipNewlines();
        const right = this.parseOr();
        left = node("Binary", left.pos, { op: tok.value, left, right });
        continue;
      }
      break;
    }
    return left;
  }
  parseOr() {
    let left = this.parseAnd();
    while (this.check("||")) {
      this.advance();
      this.skipNewlines();
      const right = this.parseAnd();
      left = node("Binary", left.pos, { op: "||", left, right });
    }
    return left;
  }
  parseAnd() {
    let left = this.parseEquality();
    while (this.check("&&")) {
      this.advance();
      this.skipNewlines();
      const right = this.parseEquality();
      left = node("Binary", left.pos, { op: "&&", left, right });
    }
    return left;
  }
  parseEquality() {
    let left = this.parseComparison();
    for (;;) {
      const tok = this.current();
      if (["==", "!=", "===", "!=="].includes(tok.value) && tok.type === "op") {
        this.advance();
        this.skipNewlines();
        const right = this.parseComparison();
        left = node("Binary", left.pos, { op: tok.value, left, right });
        continue;
      }
      break;
    }
    return left;
  }
  parseComparison() {
    let left = this.parseRange();
    for (;;) {
      const tok = this.current();
      if (["<", ">", "<=", ">="].includes(tok.value) && tok.type === "op") {
        this.advance();
        this.skipNewlines();
        const right = this.parseRange();
        left = node("Binary", left.pos, { op: tok.value, left, right });
        continue;
      }
      if (this.check("in")) {
        this.advance();
        this.skipNewlines();
        const right = this.parseRange();
        left = node("Binary", left.pos, { op: "in", left, right });
        continue;
      }
      if (this.check("!") && this.peek(1).value === "in") {
        this.advance();
        this.advance();
        this.skipNewlines();
        const right = this.parseRange();
        left = node("Binary", left.pos, { op: "!in", left, right });
        continue;
      }
      if (this.check("is")) {
        this.advance();
        this.skipNewlines();
        const typeRefValue = this.parseType();
        left = node("IsCheck", left.pos, { expr: left, typeRef: typeRefValue, negated: false });
        continue;
      }
      if (this.check("!") && this.peek(1).value === "is") {
        this.advance();
        this.advance();
        this.skipNewlines();
        const typeRefValue = this.parseType();
        left = node("IsCheck", left.pos, { expr: left, typeRef: typeRefValue, negated: true });
        continue;
      }
      if (this.check("as")) {
        this.advance();
        let safe = false;
        if (this.check("?")) { this.advance(); safe = true; }
        this.skipNewlines();
        const typeRefValue = this.parseType();
        left = node("Cast", left.pos, { expr: left, typeRef: typeRefValue, safe });
        continue;
      }
      break;
    }
    return left;
  }
  parseRange() {
    let left = this.parseAdditive();
    for (;;) {
      if (this.check("..") || this.check("..<")) {
        const op = this.advance().value;
        this.skipNewlines();
        const right = this.parseAdditive();
        left = node("Binary", left.pos, { op, left, right });
        continue;
      }
      break;
    }
    return left;
  }
  parseAdditive() {
    let left = this.parseMultiplicative();
    for (;;) {
      const tok = this.current();
      if ((tok.value === "+" || tok.value === "-") && tok.type === "op") {
        this.advance();
        this.skipNewlines();
        const right = this.parseMultiplicative();
        left = node("Binary", left.pos, { op: tok.value, left, right });
        continue;
      }
      break;
    }
    return left;
  }
  parseMultiplicative() {
    let left = this.parseUnary();
    for (;;) {
      const tok = this.current();
      if (["*", "/", "%"].includes(tok.value) && tok.type === "op") {
        this.advance();
        this.skipNewlines();
        const right = this.parseUnary();
        left = node("Binary", left.pos, { op: tok.value, left, right });
        continue;
      }
      break;
    }
    return left;
  }
  parseUnary() {
    const tok = this.current();
    if (["-", "+", "!", "++", "--"].includes(tok.value) && tok.type === "op") {
      this.advance();
      const operand = this.parseUnary();
      return node("Unary", tok.pos, { op: tok.value, operand, prefix: true });
    }
    if (this.check("throw")) {
      const kw = this.advance();
      this.skipNewlines();
      return node("Throw", kw.pos, { value: this.parseExpression() });
    }
    return this.parsePostfix();
  }
  parsePostfix() {
    let expr = this.parsePrimary();
    for (;;) {
      const tok = this.current();
      if (this.check("!!")) {
        this.advance();
        expr = node("NotNullAssert", expr.pos, { expr });
        continue;
      }
      if (this.check("++") || this.check("--")) {
        const op = this.advance().value;
        expr = node("Postfix", expr.pos, { op, operand: expr });
        continue;
      }
      if (this.check(".") || this.check("?.")) {
        const safe = tok.value === "?.";
        this.advance();
        this.skipNewlines();
        if (this.check("::")) {
          this.advance();
          const name = this.expectIdent("callable reference name").value;
          expr = node("CallableRef", expr.pos, { receiver: expr, name });
          continue;
        }
        const nameTok = this.current();
        if (!this.isIdentLike() && nameTok.type !== "keyword") {
          this.error(`Expected member name but found ${nameTok.describe()}`);
        }
        this.advance();
        expr = node("Member", expr.pos, { object: expr, name: nameTok.value, safe });
        continue;
      }
      if (this.checkType("newline")) {
        const save = this.i;
        this.skipNewlines();
        if (this.check(".") || this.check("?.")) continue;
        this.i = save;
      }
      if (this.check("[")) {
        this.advance();
        this.skipNewlines();
        const indices = [];
        for (;;) {
          indices.push(this.parseExpression());
          this.skipNewlines();
          if (this.match(",")) { this.skipNewlines(); continue; }
          break;
        }
        this.expect("]", "']' after index");
        expr = node("Index", expr.pos, { object: expr, indices, safe: false });
        continue;
      }
      if (this.check("<") && (expr.kind === "Ident" || expr.kind === "Member")) {
        const save = this.i;
        try {
          const typeArgs = this.parseTypeArguments();
          if (this.check("(") || this.check("{")) {
            expr = this.parseCallRest(expr, typeArgs);
            continue;
          }
          throw new ParseError("not generic call", tok.pos);
        } catch {
          this.i = save;
        }
      }
      if (this.check("(")) {
        expr = this.parseCallRest(expr, []);
        continue;
      }
      if (this.check("{") && (expr.kind === "Ident" || expr.kind === "Member" || expr.kind === "Call")) {
        const lambda = this.parseLambda();
        if (expr.kind === "Call") {
          expr.args.push({ name: null, value: lambda, spread: false, trailing: true });
        } else {
          expr = node("Call", expr.pos, {
            callee: expr,
            args: [{ name: null, value: lambda, spread: false, trailing: true }],
            typeArgs: [],
          });
        }
        continue;
      }
      break;
    }
    return expr;
  }
  parseTypeArguments() {
    this.expect("<");
    const args = [];
    this.skipNewlines();
    for (;;) {
      this.skipNewlines();
      if (this.check("*")) {
        this.advance();
        args.push(null);
      } else {
        if (this.check("out") || this.check("in")) this.advance();
        args.push(this.parseType());
      }
      this.skipNewlines();
      if (this.match(",")) continue;
      break;
    }
    this.expect(">", "'>' after type arguments");
    return args;
  }
  parseCallArgs() {
    this.expect("(", "'(' before arguments");
    const args = [];
    this.skipNewlines();
    if (this.match(")")) return { args };
    for (;;) {
      this.skipNewlines();
      let spread = false;
      if (this.check("*")) {
        this.advance();
        spread = true;
      }
      let name = null;
      if (this.isIdentLike() && this.peek(1).value === "=" && this.peek(1).type === "op") {
        name = this.advance().value;
        this.advance();
        this.skipNewlines();
      }
      const value = this.parseExpression();
      args.push({ name, value, spread, trailing: false });
      this.skipNewlines();
      if (this.match(",")) {
        this.skipNewlines();
        if (this.check(")")) { this.advance(); break; }
        continue;
      }
      this.expect(")", "')' after arguments");
      break;
    }
    return { args };
  }
  parseCallRest(callee, typeArgs) {
    let args = [];
    if (this.check("(")) args = this.parseCallArgs().args;
    const call = node("Call", callee.pos, { callee, args, typeArgs });
    if (this.check("{")) {
      const lambda = this.parseLambda();
      call.args.push({ name: null, value: lambda, spread: false, trailing: true });
    }
    return call;
  }
  parseLambda() {
    const start = this.expect("{", "'{' before lambda").pos;
    this.skipSeparators();
    let params = null;
    const save = this.i;
    try {
      const candidate = this.tryParseLambdaParams();
      if (candidate !== null) params = candidate;
      else this.i = save;
    } catch {
      this.i = save;
      params = null;
    }
    const statements = [];
    this.skipSeparators();
    while (!this.check("}") && !this.atEof()) {
      statements.push(this.parseStatementOrDeclaration());
      this.skipSeparators();
    }
    this.expect("}", "'}' after lambda");
    return node("Lambda", start, {
      params,
      body: node("Block", start, { statements }),
    });
  }
  tryParseLambdaParams() {
    if (this.check("->")) {
      this.advance();
      return [];
    }
    const params = [];
    for (;;) {
      this.skipNewlines();
      if (this.check("(")) {
        this.advance();
        const names = [];
        for (;;) {
          this.skipNewlines();
          names.push(this.expectIdent("destructured lambda parameter").value);
          this.skipNewlines();
          if (this.match(",")) continue;
          break;
        }
        this.expect(")", "')' after destructured lambda parameter");
        let typeRefValue = null;
        if (this.match(":")) typeRefValue = this.parseType();
        params.push({ destructuring: names, typeRef: typeRefValue, pos: this.current().pos });
      } else if (this.isIdentLike() || this.check("_")) {
        const nameTok = this.advance();
        let typeRefValue = null;
        if (this.match(":")) {
          this.skipNewlines();
          typeRefValue = this.parseType();
        }
        params.push(param(nameTok.value, nameTok.pos, { typeRef: typeRefValue }));
      } else {
        return null;
      }
      this.skipNewlines();
      if (this.match(",")) continue;
      break;
    }
    this.skipNewlines();
    if (!this.check("->")) return null;
    this.advance();
    return params;
  }
  parsePrimary() {
    const tok = this.current();
    if (tok.type === "int") {
      this.advance();
      return node("IntLit", tok.pos, { value: tok.value, isLong: Boolean(tok.isLong) });
    }
    if (tok.type === "double") {
      this.advance();
      return node("DoubleLit", tok.pos, { value: tok.value });
    }
    if (tok.type === "char") {
      this.advance();
      return node("CharLit", tok.pos, { value: tok.value });
    }
    if (tok.type === "string") {
      this.advance();
      return node("StringLit", tok.pos, { parts: this.convertStringParts(tok) });
    }
    if (this.check("true") || this.check("false")) {
      this.advance();
      return node("BoolLit", tok.pos, { value: tok.value === "true" });
    }
    if (this.check("null")) {
      this.advance();
      return node("NullLit", tok.pos, {});
    }
    if (this.check("if")) return this.parseIf();
    if (this.check("when")) return this.parseWhen();
    if (this.check("try")) return this.parseTry();
    if (this.check("this")) {
      this.advance();
      let label = null;
      if (this.check("@")) {
        this.advance();
        label = this.expectIdent("this label").value;
      }
      return node("This", tok.pos, { label });
    }
    if (this.check("super")) {
      this.advance();
      let label = null;
      if (this.check("@")) {
        this.advance();
        label = this.expectIdent("super label").value;
      }
      return node("Super", tok.pos, { label });
    }
    if (this.check("object")) {
      const modifiers = [];
      const start = this.advance().pos;
      const supertypes = this.parseSupertypes();
      this.skipNewlines();
      let members = [];
      if (this.check("{")) members = this.parseClassBody();
      return node("ObjectExpr", start, { supertypes, members, modifiers });
    }
    if (this.check("suspend") && this.peek(1).value === "fun") {
      this.advance();
      return this.parseAnonFun(true);
    }
    if (this.check("fun")) return this.parseAnonFun(false);
    if (this.check("::")) {
      this.advance();
      const name = this.expectIdent("callable reference name").value;
      return node("CallableRef", tok.pos, { receiver: null, name });
    }
    if (this.check("(")) {
      this.advance();
      this.skipNewlines();
      const expr = this.parseExpression();
      this.skipNewlines();
      this.expect(")", "')' after expression");
      return expr;
    }
    if (this.check("{")) return this.parseLambda();
    if (this.isIdentLike()) {
      this.advance();
      return node("Ident", tok.pos, { name: tok.value });
    }
    if (tok.type === "keyword" && ["it"].includes(tok.value)) {
      this.advance();
      return node("Ident", tok.pos, { name: tok.value });
    }
    this.error(`Expected expression but found ${tok.describe()}`);
    return null;
  }
  parseAnonFun(suspend) {
    const start = this.expect("fun").pos;
    this.skipNewlines();
    const params = this.parseParams(false);
    let returnTypeRef = null;
    if (this.match(":")) {
      this.skipNewlines();
      returnTypeRef = this.parseType();
    }
    this.skipNewlines();
    let body = null;
    let exprBody = null;
    if (this.check("{")) body = this.parseBlock();
    else if (this.match("=")) {
      this.skipNewlines();
      exprBody = this.parseExpression();
    } else {
      this.error("Anonymous function must have a body");
    }
    return node("AnonFun", start, { params, returnTypeRef, body, exprBody, suspend });
  }
  convertStringParts(tok) {
    const parts = [];
    for (const part of tok.value) {
      if (part.kind === "text") {
        parts.push({ kind: "text", value: part.value });
      } else if (part.kind === "name") {
        parts.push({ kind: "expr", expr: node("Ident", part.pos, { name: part.name }) });
      } else if (part.kind === "expr") {
        const sub = new Parser(tokenize(part.source, tok.pos.file), part.source);
        sub.skipSeparators();
        const expr = sub.parseExpression();
        walk(expr, (n) => {
          if (n.pos) {
            if (n.pos.line === 1) n.pos.column += part.pos.column + 1;
            n.pos.line += part.pos.line - 1;
          }
        });
        parts.push({ kind: "expr", expr });
      }
    }
    return parts;
  }
}

export function parse(source, file = "<input>") {
  return Parser.parse(source, file);
}
