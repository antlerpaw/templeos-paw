import { DiagnosticBag, Codes, spanJoin } from "./diagnostics.mjs";
import { tokenize } from "./lexer.mjs";
export class ParseError extends Error {
  constructor(message, span) {
    super(message);
    this.span = span;
  }
}
export class Parser {
  constructor(source, bag) {
    this.source = String(source);
    this.bag = bag || new DiagnosticBag();
    const lexed = tokenize(this.source, this.bag);
    this.tokens = lexed.tokens;
    this.pos = 0;
    this.noStructLit = 0;
  }
  peek(offset) {
    const i = Math.min(this.pos + (offset || 0), this.tokens.length - 1);
    return this.tokens[i];
  }
  current() {
    return this.peek(0);
  }
  atEof() {
    return this.current().kind === "eof";
  }
  advance() {
    const token = this.current();
    if (this.pos < this.tokens.length - 1) {
      this.pos += 1;
    }
    return token;
  }
  check(text) {
    return this.current().text === text;
  }
  checkKind(kind) {
    return this.current().kind === kind;
  }
  match(text) {
    if (this.check(text)) {
      this.advance();
      return true;
    }
    return false;
  }
  expect(text) {
    if (this.check(text)) {
      return this.advance();
    }
    const token = this.current();
    const message = "expected `" + text + "`, found " + token.describe();
    this.bag.error(Codes.ParseExpected, message, token.span);
    throw new ParseError(message, token.span);
  }
  expectIdent(what) {
    const token = this.current();
    if (token.kind === "ident") {
      this.advance();
      return token;
    }
    if (token.text === "self" || token.text === "Self") {
      this.advance();
      return token;
    }
    const message = "expected " + (what || "identifier") + ", found " + token.describe();
    this.bag.error(Codes.ParseExpected, message, token.span);
    throw new ParseError(message, token.span);
  }
  synchronize() {
    while (!this.atEof()) {
      if (this.check(";")) {
        this.advance();
        return;
      }
      if (this.check("}")) {
        return;
      }
      const text = this.current().text;
      if (["fn", "struct", "enum", "impl", "trait", "pub"].includes(text)) {
        return;
      }
      this.advance();
    }
  }
  parseProgram() {
    const items = [];
    const start = this.current().span;
    while (!this.atEof()) {
      try {
        const item = this.parseItem();
        if (item) {
          items.push(item);
        }
      } catch (err) {
        if (!(err instanceof ParseError)) {
          throw err;
        }
        this.synchronize();
        if (this.check("}")) {
          this.advance();
        }
      }
    }
    return { kind: "Program", items, span: spanJoin(start, this.current().span) };
  }
  parseAttributes() {
    const attrs = [];
    while (this.check("#")) {
      const start = this.advance().span;
      this.expect("[");
      const nameTok = this.expectIdent("attribute name");
      const args = [];
      if (this.match("(")) {
        while (!this.check(")") && !this.atEof()) {
          if (this.current().kind === "ident") {
            args.push(this.advance().text);
          } else {
            args.push(this.advance().text);
          }
          if (!this.match(",")) {
            break;
          }
        }
        this.expect(")");
      }
      this.expect("]");
      attrs.push({ name: nameTok.text, args, span: spanJoin(start, nameTok.span) });
    }
    return attrs;
  }
  parseItem() {
    const attrs = this.parseAttributes();
    let isPub = false;
    if (this.match("pub")) {
      isPub = true;
      if (this.match("(")) {
        while (!this.check(")") && !this.atEof()) {
          this.advance();
        }
        this.expect(")");
      }
    }
    this.match("unsafe");
    this.match("async");
    this.match("const");
    this.match("extern");
    if (this.check("use")) {
      return this.parseUse(attrs);
    }
    if (this.check("fn")) {
      const fn = this.parseFn(attrs);
      fn.isPub = isPub;
      return fn;
    }
    if (this.check("struct")) {
      const decl = this.parseStruct(attrs);
      decl.isPub = isPub;
      return decl;
    }
    if (this.check("enum")) {
      const decl = this.parseEnum(attrs);
      decl.isPub = isPub;
      return decl;
    }
    if (this.check("impl")) {
      return this.parseImpl(attrs);
    }
    if (this.check("trait")) {
      return this.parseTrait(attrs);
    }
    if (this.check("type")) {
      return this.parseTypeAlias(attrs);
    }
    if (this.check("const") || this.check("static")) {
      return this.parseConstItem(attrs);
    }
    if (this.check("mod")) {
      return this.parseMod(attrs);
    }
    if (this.match(";")) {
      return null;
    }
    const token = this.current();
    const message = "expected item, found " + token.describe();
    this.bag.error(Codes.ParseUnexpected, message, token.span);
    throw new ParseError(message, token.span);
  }
  parseUse(attrs) {
    const start = this.expect("use").span;
    const parts = [];
    while (!this.check(";") && !this.atEof()) {
      parts.push(this.advance().text);
    }
    this.expect(";");
    return { kind: "Use", parts, attrs, span: start };
  }
  parseMod(attrs) {
    const start = this.expect("mod").span;
    const name = this.expectIdent("module name").text;
    if (this.match(";")) {
      return { kind: "Mod", name, items: [], attrs, span: start };
    }
    this.expect("{");
    const items = [];
    while (!this.check("}") && !this.atEof()) {
      const item = this.parseItem();
      if (item) {
        items.push(item);
      }
    }
    const end = this.expect("}").span;
    return { kind: "Mod", name, items, attrs, span: spanJoin(start, end) };
  }
  parseTypeAlias(attrs) {
    const start = this.expect("type").span;
    const name = this.expectIdent("type alias name").text;
    const generics = this.parseGenerics();
    this.expect("=");
    const target = this.parseType();
    this.expect(";");
    return { kind: "TypeAlias", name, generics, target, attrs, span: start };
  }
  parseConstItem(attrs) {
    const startTok = this.advance();
    const isMut = this.match("mut");
    const name = this.expectIdent("constant name").text;
    this.expect(":");
    const typeNode = this.parseType();
    this.expect("=");
    const value = this.parseExpr();
    this.expect(";");
    return {
      kind: "Const",
      name,
      mut: isMut,
      typeNode,
      value,
      attrs,
      span: startTok.span,
    };
  }
  parseGenerics() {
    const generics = [];
    if (!this.check("<")) {
      return generics;
    }
    const save = this.pos;
    this.advance();
    let ok = true;
    while (!this.check(">") && !this.atEof()) {
      if (this.current().kind === "lifetime") {
        const lt = this.advance();
        generics.push({ name: lt.text, lifetime: true, bounds: [], span: lt.span });
      } else if (this.current().kind === "ident") {
        const nameTok = this.advance();
        const bounds = [];
        if (this.match(":")) {
          bounds.push(this.parseType());
          while (this.match("+")) {
            bounds.push(this.parseType());
          }
        }
        if (this.match("=")) {
          this.parseType();
        }
        generics.push({ name: nameTok.text, lifetime: false, bounds, span: nameTok.span });
      } else {
        ok = false;
        break;
      }
      if (!this.match(",")) {
        break;
      }
      if (this.check(">")) {
        break;
      }
    }
    if (!ok || !this.check(">")) {
      this.pos = save;
      return [];
    }
    this.advance();
    return generics;
  }
  parseWhereClause() {
    const clauses = [];
    if (!this.match("where")) {
      return clauses;
    }
    while (!this.check("{") && !this.check(";") && !this.atEof()) {
      const target = this.parseType();
      this.expect(":");
      const bounds = [this.parseType()];
      while (this.match("+")) {
        bounds.push(this.parseType());
      }
      clauses.push({ target, bounds });
      if (!this.match(",")) {
        break;
      }
    }
    return clauses;
  }
  parseFn(attrs) {
    const start = this.expect("fn").span;
    const nameTok = this.expectIdent("function name");
    const generics = this.parseGenerics();
    this.expect("(");
    const params = [];
    while (!this.check(")") && !this.atEof()) {
      params.push(this.parseParam());
      if (!this.match(",")) {
        break;
      }
      if (this.check(")")) {
        break;
      }
    }
    this.expect(")");
    let returnType = null;
    if (this.match("->")) {
      returnType = this.parseType();
    }
    const where = this.parseWhereClause();
    let body = null;
    if (this.check("{")) {
      body = this.parseBlock();
    } else {
      this.expect(";");
    }
    const lifetimes = generics.filter((g) => g.lifetime).map((g) => g.name.slice(1));
    return {
      kind: "Fn",
      name: nameTok.text,
      generics: generics.filter((g) => !g.lifetime),
      lifetimes,
      params,
      returnType,
      where,
      body,
      attrs: attrs || [],
      isPub: false,
      span: spanJoin(start, nameTok.span),
      nameSpan: nameTok.span,
    };
  }
  parseParam() {
    const start = this.current().span;
    if (this.check("&")) {
      this.advance();
      let lifetime = null;
      if (this.current().kind === "lifetime") {
        lifetime = this.advance().value;
      }
      const isMut = this.match("mut");
      if (this.check("self")) {
        this.advance();
        return {
          name: "self",
          isSelf: true,
          selfRef: true,
          selfMut: isMut,
          lifetime,
          mut: false,
          typeNode: null,
          span: start,
        };
      }
      const nameTok = this.expectIdent("parameter name");
      this.expect(":");
      const typeNode = this.parseType();
      return { name: nameTok.text, isSelf: false, mut: false, typeNode, span: start };
    }
    if (this.check("self")) {
      this.advance();
      if (this.match(":")) {
        const typeNode = this.parseType();
        return {
          name: "self",
          isSelf: true,
          selfRef: false,
          selfMut: false,
          mut: false,
          typeNode,
          span: start,
        };
      }
      return {
        name: "self",
        isSelf: true,
        selfRef: false,
        selfMut: false,
        mut: false,
        typeNode: null,
        span: start,
      };
    }
    const isMut = this.match("mut");
    if (this.check("self")) {
      this.advance();
      return {
        name: "self",
        isSelf: true,
        selfRef: false,
        selfMut: isMut,
        mut: isMut,
        typeNode: null,
        span: start,
      };
    }
    const pattern = this.parsePattern();
    let typeNode = null;
    if (this.match(":")) {
      typeNode = this.parseType();
    }
    let name = "_";
    if (pattern.kind === "Binding") {
      name = pattern.name;
    }
    return {
      name,
      pattern,
      isSelf: false,
      mut: isMut || Boolean(pattern.mut),
      typeNode,
      span: start,
    };
  }
  parseStruct(attrs) {
    const start = this.expect("struct").span;
    const nameTok = this.expectIdent("struct name");
    const generics = this.parseGenerics();
    const where = this.parseWhereClause();
    let fields = [];
    let tupleFields = null;
    if (this.match(";")) {
      fields = [];
    } else if (this.check("(")) {
      this.advance();
      tupleFields = [];
      while (!this.check(")") && !this.atEof()) {
        this.match("pub");
        tupleFields.push(this.parseType());
        if (!this.match(",")) {
          break;
        }
      }
      this.expect(")");
      this.expect(";");
      fields = tupleFields.map((typeNode, index) => {
        return { name: String(index), typeNode, span: typeNode.span };
      });
    } else {
      this.expect("{");
      while (!this.check("}") && !this.atEof()) {
        this.parseAttributes();
        this.match("pub");
        const fieldTok = this.expectIdent("field name");
        this.expect(":");
        const typeNode = this.parseType();
        fields.push({ name: fieldTok.text, typeNode, span: fieldTok.span });
        if (!this.match(",")) {
          break;
        }
        if (this.check("}")) {
          break;
        }
      }
      this.expect("}");
    }
    return {
      kind: "Struct",
      name: nameTok.text,
      generics: generics.filter((g) => !g.lifetime),
      lifetimes: generics.filter((g) => g.lifetime).map((g) => g.name.slice(1)),
      fields,
      tupleFields,
      where,
      attrs: attrs || [],
      derives: deriveNames(attrs),
      span: spanJoin(start, nameTok.span),
      nameSpan: nameTok.span,
    };
  }
  parseEnum(attrs) {
    const start = this.expect("enum").span;
    const nameTok = this.expectIdent("enum name");
    const generics = this.parseGenerics();
    const where = this.parseWhereClause();
    this.expect("{");
    const variants = [];
    while (!this.check("}") && !this.atEof()) {
      this.parseAttributes();
      const variantTok = this.expectIdent("variant name");
      let fields = [];
      let namedFields = null;
      if (this.match("(")) {
        while (!this.check(")") && !this.atEof()) {
          fields.push(this.parseType());
          if (!this.match(",")) {
            break;
          }
          if (this.check(")")) {
            break;
          }
        }
        this.expect(")");
      } else if (this.match("{")) {
        namedFields = [];
        while (!this.check("}") && !this.atEof()) {
          const fieldTok = this.expectIdent("variant field name");
          this.expect(":");
          const typeNode = this.parseType();
          namedFields.push({ name: fieldTok.text, typeNode, span: fieldTok.span });
          fields.push(typeNode);
          if (!this.match(",")) {
            break;
          }
          if (this.check("}")) {
            break;
          }
        }
        this.expect("}");
      }
      if (this.match("=")) {
        this.parseExpr();
      }
      variants.push({
        name: variantTok.text,
        fields,
        namedFields,
        span: variantTok.span,
      });
      if (!this.match(",")) {
        break;
      }
      if (this.check("}")) {
        break;
      }
    }
    this.expect("}");
    return {
      kind: "Enum",
      name: nameTok.text,
      generics: generics.filter((g) => !g.lifetime),
      lifetimes: generics.filter((g) => g.lifetime).map((g) => g.name.slice(1)),
      variants,
      where,
      attrs: attrs || [],
      derives: deriveNames(attrs),
      span: spanJoin(start, nameTok.span),
      nameSpan: nameTok.span,
    };
  }
  parseImpl(attrs) {
    const start = this.expect("impl").span;
    const generics = this.parseGenerics();
    const firstType = this.parseType();
    let traitName = null;
    let typeNode = firstType;
    if (this.match("for")) {
      traitName = typeBaseName(firstType);
      typeNode = this.parseType();
    }
    const where = this.parseWhereClause();
    this.expect("{");
    const methods = [];
    const assocTypes = [];
    while (!this.check("}") && !this.atEof()) {
      const methodAttrs = this.parseAttributes();
      this.match("pub");
      this.match("unsafe");
      this.match("async");
      this.match("const");
      this.match("default");
      if (this.check("fn")) {
        methods.push(this.parseFn(methodAttrs));
      } else if (this.check("type")) {
        assocTypes.push(this.parseTypeAlias(methodAttrs));
      } else if (this.check("const")) {
        assocTypes.push(this.parseConstItem(methodAttrs));
      } else {
        const token = this.current();
        this.bag.error(
          Codes.ParseUnexpected,
          "expected method in impl block, found " + token.describe(),
          token.span,
        );
        this.advance();
      }
    }
    const end = this.expect("}").span;
    return {
      kind: "Impl",
      traitName,
      typeNode,
      typeName: typeBaseName(typeNode),
      generics: generics.filter((g) => !g.lifetime),
      lifetimes: generics.filter((g) => g.lifetime).map((g) => g.name.slice(1)),
      methods,
      assocTypes,
      where,
      attrs: attrs || [],
      span: spanJoin(start, end),
    };
  }
  parseTrait(attrs) {
    const start = this.expect("trait").span;
    const nameTok = this.expectIdent("trait name");
    const generics = this.parseGenerics();
    const superTraits = [];
    if (this.match(":")) {
      superTraits.push(this.parseType());
      while (this.match("+")) {
        superTraits.push(this.parseType());
      }
    }
    const where = this.parseWhereClause();
    this.expect("{");
    const methods = [];
    const assocTypes = [];
    while (!this.check("}") && !this.atEof()) {
      const methodAttrs = this.parseAttributes();
      this.match("pub");
      if (this.check("fn")) {
        methods.push(this.parseFn(methodAttrs));
      } else if (this.check("type")) {
        const aliasStart = this.advance().span;
        const aliasName = this.expectIdent("associated type name").text;
        if (this.match(":")) {
          this.parseType();
          while (this.match("+")) {
            this.parseType();
          }
        }
        if (this.match("=")) {
          this.parseType();
        }
        this.expect(";");
        assocTypes.push({ kind: "AssocType", name: aliasName, span: aliasStart });
      } else {
        const token = this.current();
        this.bag.error(
          Codes.ParseUnexpected,
          "expected trait method, found " + token.describe(),
          token.span,
        );
        this.advance();
      }
    }
    const end = this.expect("}").span;
    return {
      kind: "Trait",
      name: nameTok.text,
      generics: generics.filter((g) => !g.lifetime),
      lifetimes: generics.filter((g) => g.lifetime).map((g) => g.name.slice(1)),
      superTraits,
      methods,
      assocTypes,
      where,
      attrs: attrs || [],
      span: spanJoin(start, end),
      nameSpan: nameTok.span,
    };
  }
  parseType() {
    const start = this.current().span;
    if (this.check("&")) {
      this.advance();
      let lifetime = null;
      if (this.current().kind === "lifetime") {
        lifetime = this.advance().value;
      }
      const isMut = this.match("mut");
      const inner = this.parseType();
      return {
        form: "ref",
        mut: isMut,
        lifetime,
        inner,
        span: spanJoin(start, inner.span),
      };
    }
    if (this.match("*")) {
      const isMut = this.match("mut");
      this.match("const");
      const inner = this.parseType();
      return { form: "ref", mut: isMut, lifetime: null, inner, span: start };
    }
    if (this.check("!")) {
      this.advance();
      return { form: "never", span: start };
    }
    if (this.check("(")) {
      this.advance();
      if (this.match(")")) {
        return { form: "unit", span: start };
      }
      const items = [this.parseType()];
      let isTuple = false;
      while (this.match(",")) {
        if (this.check(")")) {
          isTuple = true;
          break;
        }
        isTuple = true;
        items.push(this.parseType());
      }
      this.expect(")");
      if (!isTuple && items.length === 1) {
        return items[0];
      }
      return { form: "tuple", items, span: start };
    }
    if (this.check("[")) {
      this.advance();
      const inner = this.parseType();
      if (this.match(";")) {
        this.parseExpr();
      }
      this.expect("]");
      return { form: "array", inner, span: start };
    }
    if (this.check("dyn") || this.check("impl")) {
      this.advance();
      const inner = this.parseType();
      while (this.match("+")) {
        this.parseType();
      }
      return inner;
    }
    if (this.check("fn")) {
      this.advance();
      this.expect("(");
      const params = [];
      while (!this.check(")") && !this.atEof()) {
        params.push(this.parseType());
        if (!this.match(",")) {
          break;
        }
      }
      this.expect(")");
      let ret = { form: "unit", span: start };
      if (this.match("->")) {
        ret = this.parseType();
      }
      return { form: "fn", params, ret, span: start };
    }
    const parts = [];
    let nameTok = null;
    while (true) {
      if (this.current().kind === "ident" || this.check("Self") || this.check("self")) {
        nameTok = this.advance();
        parts.push(nameTok.text);
      } else {
        const token = this.current();
        const message = "expected type, found " + token.describe();
        this.bag.error(Codes.ParseExpected, message, token.span);
        throw new ParseError(message, token.span);
      }
      if (this.check("::") && this.peek(1).kind === "ident") {
        this.advance();
        continue;
      }
      break;
    }
    let args = [];
    if (this.check("<")) {
      args = this.parseTypeArgs();
    }
    const name = parts[parts.length - 1];
    return {
      form: "path",
      name,
      parts,
      args,
      span: spanJoin(start, nameTok.span),
    };
  }
  parseTypeArgs() {
    const args = [];
    this.expect("<");
    while (!this.check(">") && !this.atEof()) {
      if (this.current().kind === "lifetime") {
        this.advance();
      } else if (this.current().kind === "ident" && this.peek(1).text === "=") {
        this.advance();
        this.advance();
        args.push(this.parseType());
      } else {
        args.push(this.parseType());
      }
      if (!this.match(",")) {
        break;
      }
      if (this.check(">")) {
        break;
      }
    }
    if (!this.match(">")) {
      const token = this.current();
      this.bag.error(Codes.ParseExpected, "expected `>` in generic arguments", token.span);
    }
    return args;
  }
  parseBlock() {
    const start = this.expect("{").span;
    const stmts = [];
    let expr = null;
    while (!this.check("}") && !this.atEof()) {
      if (this.check("let")) {
        stmts.push(this.parseLet());
        continue;
      }
      if (this.isItemStart()) {
        const item = this.parseItem();
        if (item) {
          stmts.push({ kind: "ItemStmt", item, span: item.span });
        }
        continue;
      }
      const stmtStart = this.current().span;
      const parsed = this.parseExpr();
      if (this.match(";")) {
        stmts.push({ kind: "ExprStmt", expr: parsed, semi: true, span: stmtStart });
        continue;
      }
      if (this.check("}")) {
        expr = parsed;
        break;
      }
      if (isBlockLike(parsed)) {
        stmts.push({ kind: "ExprStmt", expr: parsed, semi: false, span: stmtStart });
        continue;
      }
      const token = this.current();
      this.bag.error(
        Codes.ParseExpected,
        "expected `;`, found " + token.describe(),
        token.span,
      );
      stmts.push({ kind: "ExprStmt", expr: parsed, semi: true, span: stmtStart });
    }
    const end = this.expect("}").span;
    return { kind: "Block", stmts, expr, span: spanJoin(start, end) };
  }
  isItemStart() {
    const text = this.current().text;
    if (["fn", "struct", "enum", "impl", "trait"].includes(text)) {
      return true;
    }
    if (text === "pub") {
      const next = this.peek(1).text;
      return ["fn", "struct", "enum", "impl", "trait"].includes(next);
    }
    if (text === "#") {
      return true;
    }
    return false;
  }
  parseLet() {
    const start = this.expect("let").span;
    const pattern = this.parsePattern();
    let typeNode = null;
    if (this.match(":")) {
      typeNode = this.parseType();
    }
    let init = null;
    if (this.match("=")) {
      init = this.parseExpr();
    }
    if (this.match("else")) {
      this.parseBlock();
    }
    this.expect(";");
    return { kind: "Let", pattern, typeNode, init, span: start };
  }
  parsePattern() {
    const first = this.parsePatternAtom();
    if (this.check("|") && this.peek(1).text !== "|") {
      const alternatives = [first];
      while (this.match("|")) {
        alternatives.push(this.parsePatternAtom());
      }
      return { kind: "OrPat", alternatives, span: first.span };
    }
    return first;
  }
  parsePatternAtom() {
    const start = this.current().span;
    if (this.match("_")) {
      return { kind: "Wildcard", span: start };
    }
    if (this.check("&")) {
      this.advance();
      const isMut = this.match("mut");
      const inner = this.parsePatternAtom();
      return { kind: "RefPat", mut: isMut, inner, span: start };
    }
    const isMut = this.match("mut");
    const isRef = this.match("ref");
    if (this.current().kind === "int" || this.current().kind === "float") {
      const token = this.advance();
      return { kind: "LiteralPat", value: token.value, span: token.span };
    }
    if (this.current().kind === "string" || this.current().kind === "char") {
      const token = this.advance();
      return { kind: "LiteralPat", value: token.value, span: token.span };
    }
    if (this.current().kind === "bool") {
      const token = this.advance();
      return { kind: "LiteralPat", value: token.value, span: token.span };
    }
    if (this.check("-") && this.peek(1).kind === "int") {
      this.advance();
      const token = this.advance();
      return { kind: "LiteralPat", value: -token.value, span: start };
    }
    if (this.check("(")) {
      this.advance();
      if (this.match(")")) {
        return { kind: "LiteralPat", value: null, span: start };
      }
      const items = [this.parsePattern()];
      while (this.match(",")) {
        if (this.check(")")) {
          break;
        }
        items.push(this.parsePattern());
      }
      this.expect(")");
      if (items.length === 1) {
        return items[0];
      }
      return { kind: "TuplePat", items, span: start };
    }
    if (this.check("[")) {
      this.advance();
      const items = [];
      while (!this.check("]") && !this.atEof()) {
        items.push(this.parsePattern());
        if (!this.match(",")) {
          break;
        }
      }
      this.expect("]");
      return { kind: "ArrayPat", items, span: start };
    }
    if (this.current().kind === "ident") {
      const parts = [this.advance().text];
      while (this.check("::") && this.peek(1).kind === "ident") {
        this.advance();
        parts.push(this.advance().text);
      }
      if (this.check("(")) {
        this.advance();
        const args = [];
        while (!this.check(")") && !this.atEof()) {
          args.push(this.parsePattern());
          if (!this.match(",")) {
            break;
          }
          if (this.check(")")) {
            break;
          }
        }
        this.expect(")");
        return { kind: "EnumPat", parts, name: parts[parts.length - 1], args, span: start };
      }
      if (this.check("{")) {
        this.advance();
        const fields = [];
        let rest = false;
        while (!this.check("}") && !this.atEof()) {
          if (this.match("..")) {
            rest = true;
            if (this.match(",")) {
              continue;
            }
            break;
          }
          const fieldTok = this.expectIdent("pattern field name");
          let pattern = null;
          if (this.match(":")) {
            pattern = this.parsePattern();
          } else {
            pattern = {
              kind: "Binding",
              name: fieldTok.text,
              mut: false,
              ref: false,
              span: fieldTok.span,
            };
          }
          fields.push({ name: fieldTok.text, pattern, span: fieldTok.span });
          if (!this.match(",")) {
            break;
          }
          if (this.check("}")) {
            break;
          }
        }
        this.expect("}");
        return {
          kind: "StructPat",
          parts,
          name: parts[parts.length - 1],
          fields,
          rest,
          span: start,
        };
      }
      if (this.match("@")) {
        const inner = this.parsePatternAtom();
        return {
          kind: "Binding",
          name: parts[0],
          mut: isMut,
          ref: isRef,
          sub: inner,
          span: start,
        };
      }
      if (parts.length > 1) {
        return { kind: "EnumPat", parts, name: parts[parts.length - 1], args: [], span: start };
      }
      const name = parts[0];
      if (/^[A-Z]/.test(name)) {
        return { kind: "EnumPat", parts, name, args: [], span: start };
      }
      return { kind: "Binding", name, mut: isMut, ref: isRef, span: start };
    }
    const token = this.current();
    const message = "expected pattern, found " + token.describe();
    this.bag.error(Codes.ParseExpected, message, token.span);
    throw new ParseError(message, token.span);
  }
  parseExpr() {
    return this.parseAssign();
  }
  parseAssign() {
    const left = this.parseRange();
    const ops = ["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="];
    if (ops.includes(this.current().text)) {
      const op = this.advance().text;
      const value = this.parseAssign();
      return {
        kind: "Assign",
        target: left,
        op,
        value,
        span: spanJoin(left.span, value.span),
      };
    }
    return left;
  }
  parseRange() {
    const left = this.parseOr();
    if (this.check("..") || this.check("..=")) {
      const op = this.advance().text;
      let right = null;
      if (!this.check("{") && !this.check(")") && !this.check("]") && !this.check(";") && !this.check(",")) {
        right = this.parseOr();
      }
      return {
        kind: "Range",
        start: left,
        end: right,
        inclusive: op === "..=",
        span: left.span,
      };
    }
    return left;
  }
  parseBinaryLevel(nextMethod, ops) {
    let left = this[nextMethod]();
    while (ops.includes(this.current().text)) {
      const opTok = this.advance();
      const right = this[nextMethod]();
      left = {
        kind: "Binary",
        op: opTok.text,
        left,
        right,
        span: spanJoin(left.span, right.span),
        opSpan: opTok.span,
      };
    }
    return left;
  }
  parseOr() {
    return this.parseBinaryLevel("parseAnd", ["||"]);
  }
  parseAnd() {
    return this.parseBinaryLevel("parseEquality", ["&&"]);
  }
  parseEquality() {
    return this.parseBinaryLevel("parseComparison", ["==", "!="]);
  }
  parseComparison() {
    return this.parseBinaryLevel("parseBitOr", ["<", "<=", ">", ">="]);
  }
  parseBitOr() {
    return this.parseBinaryLevel("parseBitXor", ["|"]);
  }
  parseBitXor() {
    return this.parseBinaryLevel("parseBitAnd", ["^"]);
  }
  parseBitAnd() {
    return this.parseBinaryLevel("parseShift", ["&"]);
  }
  parseShift() {
    return this.parseBinaryLevel("parseAdd", ["<<", ">>"]);
  }
  parseAdd() {
    return this.parseBinaryLevel("parseMul", ["+", "-"]);
  }
  parseMul() {
    return this.parseBinaryLevel("parseCast", ["*", "/", "%"]);
  }
  parseCast() {
    let expr = this.parseUnary();
    while (this.check("as")) {
      this.advance();
      const typeNode = this.parseType();
      expr = { kind: "Cast", expr, typeNode, span: expr.span };
    }
    return expr;
  }
  parseUnary() {
    const start = this.current().span;
    if (this.check("-") || this.check("!") || this.check("*")) {
      const op = this.advance().text;
      const expr = this.parseUnary();
      if (op === "*") {
        return { kind: "Deref", expr, span: spanJoin(start, expr.span) };
      }
      return { kind: "Unary", op, expr, span: spanJoin(start, expr.span) };
    }
    if (this.check("&")) {
      this.advance();
      let lifetime = null;
      if (this.current().kind === "lifetime") {
        lifetime = this.advance().value;
      }
      const isMut = this.match("mut");
      const expr = this.parseUnary();
      return {
        kind: "Ref",
        mut: isMut,
        lifetime,
        expr,
        span: spanJoin(start, expr.span),
      };
    }
    if (this.check("move")) {
      this.advance();
      if (this.check("|") || this.check("||")) {
        return this.parseClosure(true);
      }
      return this.parseUnary();
    }
    if (this.check("return")) {
      this.advance();
      let value = null;
      if (!this.check(";") && !this.check("}") && !this.check(")") && !this.check(",")) {
        value = this.parseExpr();
      }
      return { kind: "Return", value, span: start };
    }
    if (this.check("break")) {
      this.advance();
      let value = null;
      if (!this.check(";") && !this.check("}") && !this.check(")")) {
        const save = this.pos;
        try {
          value = this.parseExpr();
        } catch (err) {
          this.pos = save;
          value = null;
        }
      }
      return { kind: "Break", value, span: start };
    }
    if (this.check("continue")) {
      this.advance();
      return { kind: "Continue", span: start };
    }
    return this.parsePostfix();
  }
  parseClosure(isMove) {
    const start = this.current().span;
    const params = [];
    if (this.match("||")) {
      params.length = 0;
    } else {
      this.expect("|");
      while (!this.check("|") && !this.atEof()) {
        const paramStart = this.current().span;
        const pattern = this.parsePatternAtom();
        let typeNode = null;
        if (this.match(":")) {
          typeNode = this.parseType();
        }
        let name = "_";
        if (pattern.kind === "Binding") {
          name = pattern.name;
        }
        params.push({ name, pattern, mut: Boolean(pattern.mut), typeNode, span: paramStart });
        if (!this.match(",")) {
          break;
        }
        if (this.check("|")) {
          break;
        }
      }
      this.expect("|");
    }
    let returnType = null;
    if (this.match("->")) {
      returnType = this.parseType();
    }
    let body = null;
    if (this.check("{")) {
      body = this.parseBlock();
    } else {
      const expr = this.parseExpr();
      body = { kind: "Block", stmts: [], expr, span: expr.span };
    }
    return {
      kind: "Closure",
      params,
      returnType,
      body,
      move: Boolean(isMove),
      span: start,
    };
  }
  parsePostfix() {
    let expr = this.parsePrimary();
    while (true) {
      if (this.check("(")) {
        const args = this.parseCallArgs();
        expr = { kind: "Call", callee: expr, args, span: expr.span };
        continue;
      }
      if (this.check(".")) {
        const dotSpan = this.advance().span;
        if (this.current().kind === "int") {
          const index = this.advance().value;
          expr = { kind: "TupleIndex", obj: expr, index, span: dotSpan };
          continue;
        }
        const nameTok = this.expectIdent("field or method name");
        if (this.check("::") && this.peek(1).text === "<") {
          this.advance();
          this.parseTypeArgs();
        }
        if (this.check("(")) {
          const args = this.parseCallArgs();
          expr = {
            kind: "MethodCall",
            obj: expr,
            name: nameTok.text,
            nameSpan: nameTok.span,
            args,
            span: spanJoin(expr.span, nameTok.span),
          };
        } else {
          expr = {
            kind: "Field",
            obj: expr,
            name: nameTok.text,
            nameSpan: nameTok.span,
            span: spanJoin(expr.span, nameTok.span),
          };
        }
        continue;
      }
      if (this.check("[")) {
        this.advance();
        const index = this.parseExpr();
        this.expect("]");
        expr = { kind: "Index", obj: expr, index, span: expr.span };
        continue;
      }
      if (this.check("?")) {
        this.advance();
        expr = { kind: "Try", expr, span: expr.span };
        continue;
      }
      if (this.check("!") && expr.kind === "Ident") {
        const next = this.peek(1).text;
        if (next === "(" || next === "[" || next === "{") {
          this.advance();
          const args = this.parseMacroArgs();
          expr = { kind: "MacroCall", name: expr.name, args, span: expr.span };
          continue;
        }
      }
      break;
    }
    return expr;
  }
  parseCallArgs() {
    this.expect("(");
    const args = [];
    while (!this.check(")") && !this.atEof()) {
      args.push(this.parseExpr());
      if (!this.match(",")) {
        break;
      }
      if (this.check(")")) {
        break;
      }
    }
    this.expect(")");
    return args;
  }
  parseMacroArgs() {
    const open = this.current().text;
    const close = open === "(" ? ")" : open === "[" ? "]" : "}";
    this.advance();
    const args = [];
    if (this.check(close)) {
      this.advance();
      return args;
    }
    while (!this.atEof()) {
      const save = this.pos;
      try {
        args.push(this.parseExpr());
      } catch (err) {
        this.pos = save;
        const token = this.advance();
        args.push({ kind: "String", value: token.text, span: token.span });
      }
      if (this.match(",")) {
        if (this.check(close)) {
          break;
        }
        continue;
      }
      break;
    }
    if (this.check(close)) {
      this.advance();
    }
    return args;
  }
  parseCondExpr() {
    this.noStructLit += 1;
    try {
      return this.parseExpr();
    } finally {
      this.noStructLit -= 1;
    }
  }
  parsePrimary() {
    const token = this.current();
    if (token.kind === "int") {
      this.advance();
      return { kind: "Int", value: token.value, text: token.text, span: token.span };
    }
    if (token.kind === "float") {
      this.advance();
      return { kind: "Float", value: token.value, text: token.text, span: token.span };
    }
    if (token.kind === "string") {
      this.advance();
      return { kind: "String", value: token.value, span: token.span };
    }
    if (token.kind === "char") {
      this.advance();
      return { kind: "Char", value: token.value, span: token.span };
    }
    if (token.kind === "bool") {
      this.advance();
      return { kind: "Bool", value: token.value, span: token.span };
    }
    if (this.check("if")) {
      return this.parseIf();
    }
    if (this.check("match")) {
      return this.parseMatch();
    }
    if (this.check("while")) {
      return this.parseWhile();
    }
    if (this.check("loop")) {
      return this.parseLoop();
    }
    if (this.check("for")) {
      return this.parseFor();
    }
    if (this.check("|") || this.check("||")) {
      return this.parseClosure(false);
    }
    if (this.check("{")) {
      const block = this.parseBlock();
      return { kind: "BlockExpr", block, span: block.span };
    }
    if (this.check("(")) {
      this.advance();
      if (this.match(")")) {
        return { kind: "Unit", span: token.span };
      }
      const first = this.parseExpr();
      if (this.match(",")) {
        const items = [first];
        while (!this.check(")") && !this.atEof()) {
          items.push(this.parseExpr());
          if (!this.match(",")) {
            break;
          }
          if (this.check(")")) {
            break;
          }
        }
        this.expect(")");
        return { kind: "TupleLit", items, span: token.span };
      }
      this.expect(")");
      return first;
    }
    if (this.check("[")) {
      this.advance();
      const items = [];
      let repeat = null;
      if (!this.check("]")) {
        const first = this.parseExpr();
        items.push(first);
        if (this.match(";")) {
          repeat = this.parseExpr();
        } else {
          while (this.match(",")) {
            if (this.check("]")) {
              break;
            }
            items.push(this.parseExpr());
          }
        }
      }
      this.expect("]");
      return { kind: "ArrayLit", items, repeat, span: token.span };
    }
    if (token.kind === "ident" || this.check("self") || this.check("Self")) {
      const parts = [this.advance().text];
      while (this.check("::") && (this.peek(1).kind === "ident" || this.peek(1).text === "<")) {
        if (this.peek(1).text === "<") {
          break;
        }
        this.advance();
        parts.push(this.advance().text);
      }
      if (this.check("::") && this.peek(1).text === "<") {
        this.advance();
        this.parseTypeArgs();
      }
      if (parts.length === 1 && this.check("{") && this.noStructLit === 0) {
        const save = this.pos;
        const structLit = this.tryParseStructLit(parts[0], token.span);
        if (structLit) {
          return structLit;
        }
        this.pos = save;
      }
      if (parts.length === 1) {
        return { kind: "Ident", name: parts[0], span: token.span };
      }
      return { kind: "Path", parts, span: token.span };
    }
    const message = "expected expression, found " + token.describe();
    this.bag.error(Codes.ParseExpected, message, token.span);
    throw new ParseError(message, token.span);
  }
  tryParseStructLit(name, span) {
    if (!/^[A-Z]/.test(name)) {
      return null;
    }
    this.expect("{");
    const fields = [];
    let rest = null;
    if (this.check("}")) {
      this.advance();
      return { kind: "StructLit", name, fields, rest, span };
    }
    while (!this.check("}") && !this.atEof()) {
      if (this.match("..")) {
        rest = this.parseExpr();
        if (this.match(",")) {
          continue;
        }
        break;
      }
      if (this.current().kind !== "ident") {
        return null;
      }
      const fieldTok = this.advance();
      let value = null;
      if (this.match(":")) {
        value = this.parseExpr();
      } else {
        value = { kind: "Ident", name: fieldTok.text, span: fieldTok.span };
      }
      fields.push({ name: fieldTok.text, value, span: fieldTok.span });
      if (!this.match(",")) {
        break;
      }
      if (this.check("}")) {
        break;
      }
    }
    if (!this.check("}")) {
      return null;
    }
    this.advance();
    return { kind: "StructLit", name, fields, rest, span };
  }
  parseIf() {
    const start = this.expect("if").span;
    if (this.check("let")) {
      this.advance();
      const pattern = this.parsePattern();
      this.expect("=");
      const scrutinee = this.parseCondExpr();
      const thenBlock = this.parseBlock();
      let elseBlock = null;
      if (this.match("else")) {
        if (this.check("if")) {
          const nested = this.parseIf();
          elseBlock = {
            kind: "Block",
            stmts: [],
            expr: nested,
            span: nested.span,
          };
        } else {
          elseBlock = this.parseBlock();
        }
      }
      return {
        kind: "IfLet",
        pattern,
        scrutinee,
        thenBlock,
        elseBlock,
        span: start,
      };
    }
    const cond = this.parseCondExpr();
    const thenBlock = this.parseBlock();
    let elseBlock = null;
    if (this.match("else")) {
      if (this.check("if")) {
        const nested = this.parseIf();
        elseBlock = { kind: "Block", stmts: [], expr: nested, span: nested.span };
      } else {
        elseBlock = this.parseBlock();
      }
    }
    return { kind: "If", cond, thenBlock, elseBlock, span: start };
  }
  parseMatch() {
    const start = this.expect("match").span;
    const scrutinee = this.parseCondExpr();
    this.expect("{");
    const arms = [];
    while (!this.check("}") && !this.atEof()) {
      const pattern = this.parsePattern();
      let guard = null;
      if (this.match("if")) {
        guard = this.parseCondExpr();
      }
      this.expect("=>");
      let body = null;
      if (this.check("{")) {
        const block = this.parseBlock();
        body = { kind: "BlockExpr", block, span: block.span };
      } else {
        body = this.parseExpr();
      }
      arms.push({ pattern, guard, body, span: pattern.span });
      this.match(",");
    }
    this.expect("}");
    return { kind: "Match", scrutinee, arms, span: start };
  }
  parseWhile() {
    const start = this.expect("while").span;
    if (this.check("let")) {
      this.advance();
      const pattern = this.parsePattern();
      this.expect("=");
      const scrutinee = this.parseCondExpr();
      const body = this.parseBlock();
      return { kind: "WhileLet", pattern, scrutinee, body, span: start };
    }
    const cond = this.parseCondExpr();
    const body = this.parseBlock();
    return { kind: "While", cond, body, span: start };
  }
  parseLoop() {
    const start = this.expect("loop").span;
    const body = this.parseBlock();
    return { kind: "Loop", body, span: start };
  }
  parseFor() {
    const start = this.expect("for").span;
    const pattern = this.parsePattern();
    this.expect("in");
    const iter = this.parseCondExpr();
    const body = this.parseBlock();
    return { kind: "For", pattern, iter, body, span: start };
  }
}
export function deriveNames(attrs) {
  const names = [];
  for (const attr of attrs || []) {
    if (attr.name === "derive") {
      for (const arg of attr.args) {
        names.push(arg);
      }
    }
  }
  return names;
}
export function typeBaseName(typeNode) {
  if (!typeNode) {
    return null;
  }
  if (typeNode.form === "path") {
    return typeNode.name;
  }
  if (typeNode.form === "ref") {
    return typeBaseName(typeNode.inner);
  }
  if (typeNode.form === "array") {
    return "Vec";
  }
  return null;
}
export function isBlockLike(expr) {
  const kinds = ["If", "IfLet", "Match", "While", "WhileLet", "Loop", "For", "BlockExpr"];
  return kinds.includes(expr.kind);
}
export function parse(source, bag) {
  const parser = new Parser(source, bag);
  const ast = parser.parseProgram();
  return { ast, diagnostics: parser.bag, tokens: parser.tokens };
}
export function walkAst(node, visitor) {
  if (!node || typeof node !== "object") {
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      walkAst(item, visitor);
    }
    return;
  }
  if (node.kind) {
    visitor(node);
  }
  for (const key of Object.keys(node)) {
    if (key === "span" || key === "nameSpan" || key === "opSpan" || key === "ty") {
      continue;
    }
    const value = node[key];
    if (value && typeof value === "object") {
      walkAst(value, visitor);
    }
  }
}
export function collectIdents(node, out) {
  const acc = out || new Set();
  walkAst(node, (child) => {
    if (child.kind === "Ident") {
      acc.add(child.name);
    }
  });
  return acc;
}
