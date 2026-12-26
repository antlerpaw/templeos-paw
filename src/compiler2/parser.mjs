import { describeToken, tokenize } from "./lexer.mjs";
import { PawSyntaxError } from "./errors.mjs";
import { node } from "./ast.mjs";
const ASSIGN_OPS = new Set([
  "=",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "**=",
  "&=",
  "|=",
  "^=",
  "<<=",
  ">>=",
  "??=",
  "&&=",
  "||=",
]);
const BINARY_PRECEDENCE = new Map([
  ["??", 1],
  ["||", 2],
  ["or", 2],
  ["&&", 3],
  ["and", 3],
  ["|", 4],
  ["^", 5],
  ["&", 6],
  ["==", 7],
  ["!=", 7],
  ["<", 8],
  ["<=", 8],
  [">", 8],
  [">=", 8],
  ["instanceof", 8],
  ["in", 8],
  ["<<", 9],
  [">>", 9],
  ["+", 10],
  ["-", 10],
  ["*", 11],
  ["/", 11],
  ["%", 11],
  ["**", 12],
]);
const RIGHT_ASSOCIATIVE = new Set(["**", "??"]);
export class Parser {
  constructor(tokens, sourceName = null, source = "") {
    this.toks = tokens;
    this.pos = 0;
    this.sourceName = sourceName;
    this.source = source;
    this.functionDepth = 0;
    this.asyncDepth = 0;
    this.loopDepth = 0;
    this.classDepth = 0;
    this.inConstructor = false;
  }
  peek(offset = 0) {
    const index = Math.min(this.pos + offset, this.toks.length - 1);
    return this.toks[index];
  }
  next() {
    const token = this.toks[this.pos];
    if (this.pos < this.toks.length - 1) {
      this.pos += 1;
    }
    return token;
  }
  at(value) {
    const token = this.peek();
    return (token.type === "punct" || token.type === "kw") && token.value === value;
  }
  atType(type) {
    return this.peek().type === type;
  }
  eat(value) {
    if (this.at(value)) {
      this.pos += 1;
      return true;
    }
    return false;
  }
  expect(value) {
    if (!this.at(value)) {
      this.fail(`expected '${value}' but found ${describeToken(this.peek())}`);
    }
    return this.next();
  }
  expectIdent(what = "identifier") {
    const token = this.peek();
    if (token.type !== "ident") {
      this.fail(`expected ${what} but found ${describeToken(token)}`);
    }
    return this.next();
  }
  fail(message, token = this.peek()) {
    throw new PawSyntaxError(message, token.line, token.col, this.sourceName);
  }
  skipSemis() {
    while (this.eat(";")) {
      continue;
    }
  }
  parseProgram() {
    const body = [];
    this.skipSemis();
    while (!this.atType("eof")) {
      body.push(this.parseStatement(true));
      this.skipSemis();
    }
    return node("program", 1, 1, { body, sourceName: this.sourceName });
  }
  parseBlock() {
    const open = this.expect("{");
    const body = [];
    this.skipSemis();
    while (!this.at("}")) {
      if (this.atType("eof")) {
        this.fail("unterminated block, expected '}'", open);
      }
      body.push(this.parseStatement(false));
      this.skipSemis();
    }
    this.expect("}");
    return node("block", open.line, open.col, { body });
  }
  parseBody() {
    if (this.at("{")) {
      return this.parseBlock();
    }
    const statement = this.parseStatement(false);
    return node("block", statement.line, statement.col, { body: [statement] });
  }
  parseStatement(topLevel = false) {
    const token = this.peek();
    if (token.type === "kw") {
      switch (token.value) {
        case "let":
        case "const":
        case "var":
          return this.parseDecl();
        case "async":
          if (this.peek(1).value === "fn" || this.peek(1).value === "function") {
            return this.parseFnDecl();
          }
          break;
        case "fn":
        case "function":
          if (this.peek(1).type === "ident") {
            return this.parseFnDecl();
          }
          break;
        case "class":
          return this.parseClassDecl();
        case "if":
          return this.parseIf();
        case "while":
          return this.parseWhile();
        case "loop":
          return this.parseLoop();
        case "for":
          return this.parseFor();
        case "return":
          return this.parseReturn();
        case "break":
          return this.parseBreakContinue("break");
        case "continue":
          return this.parseBreakContinue("continue");
        case "try":
          return this.parseTry();
        case "throw":
          return this.parseThrow();
        case "import":
          if (!topLevel) {
            this.fail("import is only allowed at module top level", token);
          }
          return this.parseImport();
        case "export":
          if (!topLevel) {
            this.fail("export is only allowed at module top level", token);
          }
          return this.parseExport();
        case "print":
          if (this.peek(1).value === "(") {
            break;
          }
          return this.parsePrint();
        default:
          break;
      }
    }
    if (this.at("{")) {
      return this.parseBlock();
    }
    if (this.eat(";")) {
      return node("empty", token.line, token.col, {});
    }
    const expr = this.parseExpression();
    this.eat(";");
    return node("exprStmt", expr.line, expr.col, { expr });
  }
  parsePrint() {
    const token = this.next();
    const args = [];
    if (this.peek().line === token.line && !this.at(";") && !this.at("}")) {
      args.push(this.parseExpression());
      while (this.eat(",")) {
        args.push(this.parseExpression());
      }
    }
    this.eat(";");
    const callee = node("ident", token.line, token.col, { name: "print" });
    const call = node("call", token.line, token.col, { callee, args, typeArgs: null });
    return node("exprStmt", token.line, token.col, { expr: call });
  }
  parseDecl() {
    const keyword = this.next();
    const declarations = [];
    while (true) {
      const nameToken = this.expectIdent("variable name");
      let typeAnn = null;
      if (this.eat(":")) {
        typeAnn = this.parseType();
      }
      let init = null;
      if (this.eat("=")) {
        init = this.parseExpression();
      } else if (keyword.value === "const") {
        this.fail(`const '${nameToken.value}' requires an initializer`, nameToken);
      }
      declarations.push({
        name: nameToken.value,
        typeAnn,
        init,
        line: nameToken.line,
        col: nameToken.col,
      });
      if (!this.eat(",")) {
        break;
      }
    }
    this.eat(";");
    return node("decl", keyword.line, keyword.col, {
      declKind: keyword.value,
      declarations,
    });
  }
  parseTypeParams() {
    if (!this.at("<")) {
      return [];
    }
    this.next();
    const params = [];
    while (true) {
      const nameToken = this.expectIdent("type parameter name");
      let constraint = null;
      if (this.eat("extends")) {
        constraint = this.parseType();
      }
      let defaultType = null;
      if (this.eat("=")) {
        defaultType = this.parseType();
      }
      params.push({
        name: nameToken.value,
        constraint,
        defaultType,
        line: nameToken.line,
        col: nameToken.col,
      });
      if (!this.eat(",")) {
        break;
      }
    }
    this.expect(">");
    return params;
  }
  parseParams() {
    this.expect("(");
    const params = [];
    if (!this.at(")")) {
      while (true) {
        const param = this.parseParam();
        params.push(param);
        if (!this.eat(",")) {
          break;
        }
        if (this.at(")")) {
          break;
        }
      }
    }
    this.expect(")");
    return params;
  }
  parseParam() {
    const start = this.peek();
    let rest = false;
    if (this.eat("...")) {
      rest = true;
    }
    const nameToken = this.expectIdent("parameter name");
    let typeAnn = null;
    if (this.eat(":")) {
      typeAnn = this.parseType();
    }
    let defaultValue = null;
    if (this.eat("=")) {
      defaultValue = this.parseExpression();
    }
    if (rest && defaultValue !== null) {
      this.fail("rest parameter cannot have a default value", start);
    }
    return {
      name: nameToken.value,
      typeAnn,
      defaultValue,
      rest,
      line: nameToken.line,
      col: nameToken.col,
    };
  }
  parseFnDecl() {
    const start = this.peek();
    let isAsync = false;
    if (this.eat("async")) {
      isAsync = true;
    }
    this.next();
    const nameToken = this.expectIdent("function name");
    const typeParams = this.parseTypeParams();
    const params = this.parseParams();
    let returnType = null;
    if (this.eat(":")) {
      returnType = this.parseType();
    }
    const body = this.parseFunctionBody(isAsync);
    return node("fnDecl", start.line, start.col, {
      name: nameToken.value,
      typeParams,
      params,
      returnType,
      body,
      isAsync,
    });
  }
  parseFunctionBody(isAsync) {
    this.functionDepth += 1;
    const previousAsync = this.asyncDepth;
    const previousLoop = this.loopDepth;
    const previousConstructor = this.inConstructor;
    this.asyncDepth = isAsync ? this.asyncDepth + 1 : 0;
    this.loopDepth = 0;
    this.inConstructor = false;
    try {
      return this.parseBlock();
    } finally {
      this.functionDepth -= 1;
      this.asyncDepth = previousAsync;
      this.loopDepth = previousLoop;
      this.inConstructor = previousConstructor;
    }
  }
  parseClassDecl() {
    const start = this.expect("class");
    const nameToken = this.expectIdent("class name");
    const typeParams = this.parseTypeParams();
    let superclass = null;
    if (this.eat("extends")) {
      superclass = this.parsePostfixExpression();
    }
    this.expect("{");
    const members = [];
    this.classDepth += 1;
    try {
      this.skipSemis();
      while (!this.at("}")) {
        if (this.atType("eof")) {
          this.fail(`unterminated class '${nameToken.value}'`, start);
        }
        members.push(this.parseClassMember());
        this.skipSemis();
      }
    } finally {
      this.classDepth -= 1;
    }
    this.expect("}");
    return node("classDecl", start.line, start.col, {
      name: nameToken.value,
      typeParams,
      superclass,
      members,
    });
  }
  parseClassMember() {
    const start = this.peek();
    let isStatic = false;
    let isAsync = false;
    if (this.at("static") && this.peek(1).value !== "(" && this.peek(1).value !== "=") {
      this.next();
      isStatic = true;
    }
    if (this.at("async") && this.peek(1).type === "ident") {
      this.next();
      isAsync = true;
    }
    if (this.at("constructor")) {
      const token = this.next();
      if (isStatic) {
        this.fail("constructor cannot be static", token);
      }
      if (isAsync) {
        this.fail("constructor cannot be async", token);
      }
      const params = this.parseParams();
      this.inConstructor = true;
      let body;
      try {
        body = this.parseFunctionBody(false);
      } finally {
        this.inConstructor = false;
      }
      return {
        memberKind: "constructor",
        name: "constructor",
        params,
        body,
        isStatic: false,
        isAsync: false,
        typeParams: [],
        returnType: null,
        line: token.line,
        col: token.col,
      };
    }
    const nameToken = this.peek();
    if (nameToken.type !== "ident" && nameToken.type !== "kw") {
      this.fail(`expected class member name but found ${describeToken(nameToken)}`);
    }
    this.next();
    const typeParams = this.parseTypeParams();
    if (this.at("(")) {
      const params = this.parseParams();
      let returnType = null;
      if (this.eat(":")) {
        returnType = this.parseType();
      }
      const body = this.parseFunctionBody(isAsync);
      return {
        memberKind: "method",
        name: nameToken.value,
        params,
        body,
        isStatic,
        isAsync,
        typeParams,
        returnType,
        line: nameToken.line,
        col: nameToken.col,
      };
    }
    if (typeParams.length > 0) {
      this.fail("fields cannot declare type parameters", nameToken);
    }
    let typeAnn = null;
    if (this.eat(":")) {
      typeAnn = this.parseType();
    }
    let init = null;
    if (this.eat("=")) {
      init = this.parseExpression();
    }
    this.eat(";");
    return {
      memberKind: "field",
      name: nameToken.value,
      typeAnn,
      init,
      isStatic,
      isAsync: false,
      line: start.line,
      col: start.col,
    };
  }
  parseIf() {
    const start = this.expect("if");
    this.expect("(");
    const test = this.parseExpression();
    this.expect(")");
    const consequent = this.parseBody();
    let alternate = null;
    if (this.eat("else")) {
      if (this.at("if")) {
        const nested = this.parseIf();
        alternate = node("block", nested.line, nested.col, { body: [nested] });
      } else {
        alternate = this.parseBody();
      }
    }
    return node("if", start.line, start.col, { test, consequent, alternate });
  }
  parseWhile() {
    const start = this.expect("while");
    this.expect("(");
    const test = this.parseExpression();
    this.expect(")");
    this.loopDepth += 1;
    let body;
    try {
      body = this.parseBody();
    } finally {
      this.loopDepth -= 1;
    }
    return node("while", start.line, start.col, { test, body });
  }
  parseLoop() {
    const start = this.expect("loop");
    this.loopDepth += 1;
    let body;
    try {
      body = this.parseBody();
    } finally {
      this.loopDepth -= 1;
    }
    const truth = node("bool", start.line, start.col, { value: true });
    return node("while", start.line, start.col, { test: truth, body });
  }
  parseFor() {
    const start = this.expect("for");
    this.expect("(");
    if (this.at("let") || this.at("const") || this.at("var")) {
      const keyword = this.peek();
      const nameToken = this.peek(1);
      const afterName = this.peek(2);
      if (
        nameToken.type === "ident" &&
        (afterName.value === "of" || afterName.value === "in")
      ) {
        this.next();
        this.next();
        const operator = this.next().value;
        const iterable = this.parseExpression();
        this.expect(")");
        this.loopDepth += 1;
        let body;
        try {
          body = this.parseBody();
        } finally {
          this.loopDepth -= 1;
        }
        const kind = operator === "of" ? "forOf" : "forIn";
        return node(kind, start.line, start.col, {
          declKind: keyword.value,
          name: nameToken.value,
          iterable,
          body,
        });
      }
    }
    let init = null;
    let initConsumedSemi = false;
    if (!this.at(";")) {
      if (this.at("let") || this.at("const") || this.at("var")) {
        init = this.parseDecl();
        initConsumedSemi = true;
      } else {
        const expr = this.parseExpression();
        init = node("exprStmt", expr.line, expr.col, { expr });
      }
    }
    if (!initConsumedSemi) {
      this.expect(";");
    }
    let test = null;
    if (!this.at(";")) {
      test = this.parseExpression();
    }
    this.expect(";");
    let update = null;
    if (!this.at(")")) {
      update = this.parseExpression();
    }
    this.expect(")");
    this.loopDepth += 1;
    let body;
    try {
      body = this.parseBody();
    } finally {
      this.loopDepth -= 1;
    }
    return node("for", start.line, start.col, { init, test, update, body });
  }
  parseReturn() {
    const start = this.expect("return");
    let value = null;
    const next = this.peek();
    if (
      next.line === start.line &&
      !this.at(";") &&
      !this.at("}") &&
      next.type !== "eof"
    ) {
      value = this.parseExpression();
    }
    this.eat(";");
    return node("return", start.line, start.col, { value });
  }
  parseBreakContinue(kind) {
    const start = this.next();
    if (this.loopDepth === 0) {
      this.fail(`'${kind}' outside of a loop`, start);
    }
    this.eat(";");
    return node(kind, start.line, start.col, {});
  }
  parseTry() {
    const start = this.expect("try");
    const block = this.parseBlock();
    let handler = null;
    let finalizer = null;
    if (this.eat("catch")) {
      let param = null;
      if (this.eat("(")) {
        const nameToken = this.expectIdent("catch parameter");
        param = nameToken.value;
        if (this.eat(":")) {
          this.parseType();
        }
        this.expect(")");
      }
      const body = this.parseBlock();
      handler = { param, body, line: start.line, col: start.col };
    }
    if (this.eat("finally")) {
      finalizer = this.parseBlock();
    }
    if (handler === null && finalizer === null) {
      this.fail("try requires a catch or finally block", start);
    }
    return node("try", start.line, start.col, { block, handler, finalizer });
  }
  parseThrow() {
    const start = this.expect("throw");
    const value = this.parseExpression();
    this.eat(";");
    return node("throw", start.line, start.col, { value });
  }
  parseImport() {
    const start = this.expect("import");
    const specifiers = [];
    if (this.atType("str")) {
      const sourceToken = this.next();
      this.eat(";");
      return node("import", start.line, start.col, {
        source: sourceToken.value,
        specifiers,
      });
    }
    if (this.atType("ident")) {
      const defaultToken = this.next();
      specifiers.push({ imported: "default", local: defaultToken.value });
      this.eat(",");
    }
    if (this.eat("*")) {
      this.expect("as");
      const namespaceToken = this.expectIdent("namespace import name");
      specifiers.push({ imported: "*", local: namespaceToken.value });
    } else if (this.eat("{")) {
      while (!this.at("}")) {
        const importedToken = this.expectIdent("imported name");
        let local = importedToken.value;
        if (this.eat("as")) {
          local = this.expectIdent("local import name").value;
        }
        specifiers.push({ imported: importedToken.value, local });
        if (!this.eat(",")) {
          break;
        }
      }
      this.expect("}");
    }
    this.expect("from");
    const sourceToken = this.peek();
    if (sourceToken.type !== "str" || sourceToken.parts) {
      this.fail("import source must be a plain string literal");
    }
    this.next();
    this.eat(";");
    return node("import", start.line, start.col, {
      source: sourceToken.value,
      specifiers,
    });
  }
  parseExport() {
    const start = this.expect("export");
    if (this.eat("{")) {
      const specifiers = [];
      while (!this.at("}")) {
        const localToken = this.expectIdent("exported name");
        let exported = localToken.value;
        if (this.eat("as")) {
          exported = this.expectIdent("export alias").value;
        }
        specifiers.push({ local: localToken.value, exported });
        if (!this.eat(",")) {
          break;
        }
      }
      this.expect("}");
      this.eat(";");
      return node("exportList", start.line, start.col, { specifiers });
    }
    let declaration;
    if (this.at("let") || this.at("const") || this.at("var")) {
      declaration = this.parseDecl();
    } else if (this.at("class")) {
      declaration = this.parseClassDecl();
    } else if (
      this.at("fn") ||
      this.at("function") ||
      (this.at("async") && this.peek(1).value === "fn")
    ) {
      declaration = this.parseFnDecl();
    } else {
      this.fail("export must be followed by a declaration or { ... }");
    }
    return node("exportDecl", start.line, start.col, { declaration });
  }
  parseType() {
    const first = this.parseTypePostfix();
    if (!this.at("|")) {
      return first;
    }
    const members = [first];
    while (this.eat("|")) {
      members.push(this.parseTypePostfix());
    }
    return {
      typeKind: "union",
      members,
      line: first.line,
      col: first.col,
    };
  }
  parseTypePostfix() {
    let type = this.parseTypePrimary();
    while (true) {
      if (this.at("[") && this.peek(1).value === "]") {
        this.next();
        this.next();
        type = {
          typeKind: "array",
          element: type,
          line: type.line,
          col: type.col,
        };
        continue;
      }
      if (this.eat("?")) {
        type = {
          typeKind: "nullable",
          inner: type,
          line: type.line,
          col: type.col,
        };
        continue;
      }
      return type;
    }
  }
  parseTypePrimary() {
    const token = this.peek();
    if (this.eat("(")) {
      const inner = this.parseType();
      if (this.eat(",")) {
        const members = [inner];
        while (true) {
          members.push(this.parseType());
          if (!this.eat(",")) {
            break;
          }
        }
        this.expect(")");
        return {
          typeKind: "tuple",
          members,
          line: token.line,
          col: token.col,
        };
      }
      this.expect(")");
      if (this.eat("=>")) {
        const returnType = this.parseType();
        return {
          typeKind: "fn",
          params: [inner],
          returnType,
          line: token.line,
          col: token.col,
        };
      }
      return inner;
    }
    if (this.at("fn") || this.at("function")) {
      this.next();
      const typeParams = this.parseTypeParams();
      this.expect("(");
      const params = [];
      if (!this.at(")")) {
        while (true) {
          if (this.atType("ident") && this.peek(1).value === ":") {
            this.next();
            this.next();
          }
          params.push(this.parseType());
          if (!this.eat(",")) {
            break;
          }
        }
      }
      this.expect(")");
      let returnType = null;
      if (this.eat("->") || this.eat("=>") || this.eat(":")) {
        returnType = this.parseType();
      }
      return {
        typeKind: "fn",
        typeParams,
        params,
        returnType,
        line: token.line,
        col: token.col,
      };
    }
    if (this.eat("{")) {
      const fields = [];
      while (!this.at("}")) {
        const nameToken = this.expectIdent("object type field");
        let optional = false;
        if (this.eat("?")) {
          optional = true;
        }
        this.expect(":");
        const fieldType = this.parseType();
        fields.push({ name: nameToken.value, type: fieldType, optional });
        if (!this.eat(",") && !this.eat(";")) {
          break;
        }
      }
      this.expect("}");
      return {
        typeKind: "object",
        fields,
        line: token.line,
        col: token.col,
      };
    }
    if (this.eat("[")) {
      const members = [];
      if (!this.at("]")) {
        while (true) {
          members.push(this.parseType());
          if (!this.eat(",")) {
            break;
          }
        }
      }
      this.expect("]");
      return {
        typeKind: "tuple",
        members,
        line: token.line,
        col: token.col,
      };
    }
    if (token.type === "str") {
      this.next();
      return {
        typeKind: "literal",
        value: token.value,
        line: token.line,
        col: token.col,
      };
    }
    if (token.type !== "ident" && token.type !== "kw") {
      this.fail(`expected a type but found ${describeToken(token)}`);
    }
    this.next();
    const name = token.value;
    let typeArgs = [];
    if (this.at("<")) {
      typeArgs = this.parseTypeArgs();
    }
    if (name === "Array" && typeArgs.length === 1) {
      return {
        typeKind: "array",
        element: typeArgs[0],
        line: token.line,
        col: token.col,
      };
    }
    if (name === "Promise" && typeArgs.length === 1) {
      return {
        typeKind: "promise",
        inner: typeArgs[0],
        line: token.line,
        col: token.col,
      };
    }
    return {
      typeKind: "named",
      name,
      typeArgs,
      line: token.line,
      col: token.col,
    };
  }
  parseTypeArgs() {
    this.expect("<");
    const args = [];
    while (true) {
      args.push(this.parseType());
      if (!this.eat(",")) {
        break;
      }
    }
    this.expect(">");
    return args;
  }
  tryParseTypeArgs() {
    const saved = this.pos;
    try {
      return this.parseTypeArgs();
    } catch {
      this.pos = saved;
      return null;
    }
  }
  parseExpression() {
    return this.parseAssignment();
  }
  parseAssignment() {
    const left = this.parseTernary();
    const token = this.peek();
    if (token.type === "punct" && ASSIGN_OPS.has(token.value)) {
      this.next();
      if (
        left.kind !== "ident" &&
        left.kind !== "member" &&
        left.kind !== "index"
      ) {
        this.fail("invalid assignment target", token);
      }
      const value = this.parseAssignment();
      return node("assign", token.line, token.col, {
        op: token.value,
        target: left,
        value,
      });
    }
    return left;
  }
  parseTernary() {
    const test = this.parseBinary(1);
    if (!this.at("?")) {
      return test;
    }
    const token = this.next();
    const consequent = this.parseAssignment();
    this.expect(":");
    const alternate = this.parseAssignment();
    return node("ternary", token.line, token.col, {
      test,
      consequent,
      alternate,
    });
  }
  binaryOperator() {
    const token = this.peek();
    if (token.type === "punct" && BINARY_PRECEDENCE.has(token.value)) {
      return token.value;
    }
    if (token.type === "kw" && BINARY_PRECEDENCE.has(token.value)) {
      return token.value;
    }
    return null;
  }
  parseBinary(minPrecedence) {
    let left = this.parseUnary();
    while (true) {
      const op = this.binaryOperator();
      if (op === null) {
        return left;
      }
      const precedence = BINARY_PRECEDENCE.get(op);
      if (precedence < minPrecedence) {
        return left;
      }
      const token = this.next();
      const nextMin = RIGHT_ASSOCIATIVE.has(op) ? precedence : precedence + 1;
      const right = this.parseBinary(nextMin);
      const logical = op === "&&" || op === "||" || op === "and" || op === "or" || op === "??";
      left = node(logical ? "logical" : "binary", token.line, token.col, {
        op,
        left,
        right,
      });
    }
  }
  parseUnary() {
    const token = this.peek();
    if (token.type === "kw" && token.value === "await") {
      this.next();
      if (this.asyncDepth === 0 && this.functionDepth > 0) {
        this.fail("await is only allowed inside an async function", token);
      }
      const argument = this.parseUnary();
      return node("await", token.line, token.col, { argument });
    }
    if (token.type === "kw" && token.value === "typeof") {
      this.next();
      const argument = this.parseUnary();
      return node("unary", token.line, token.col, { op: "typeof", argument });
    }
    if (token.type === "kw" && token.value === "not") {
      this.next();
      const argument = this.parseUnary();
      return node("unary", token.line, token.col, { op: "!", argument });
    }
    if (token.type === "punct" && ["!", "-", "+", "~"].includes(token.value)) {
      this.next();
      const argument = this.parseUnary();
      return node("unary", token.line, token.col, { op: token.value, argument });
    }
    if (token.type === "punct" && (token.value === "++" || token.value === "--")) {
      this.next();
      const argument = this.parseUnary();
      if (
        argument.kind !== "ident" &&
        argument.kind !== "member" &&
        argument.kind !== "index"
      ) {
        this.fail("invalid increment target", token);
      }
      return node("update", token.line, token.col, {
        op: token.value,
        argument,
        prefix: true,
      });
    }
    if (token.type === "kw" && token.value === "new") {
      return this.parseNew();
    }
    return this.parsePostfixExpression();
  }
  parseNew() {
    const start = this.expect("new");
    let callee = this.parsePrimary();
    let typeArgs = null;
    if (this.at("<")) {
      typeArgs = this.tryParseTypeArgs();
    }
    callee = this.parseMemberSuffixes(callee, false);
    let args = [];
    if (this.at("(")) {
      args = this.parseArguments();
    }
    const created = node("new", start.line, start.col, { callee, args, typeArgs });
    return this.parseMemberSuffixes(created, true);
  }
  parseArguments() {
    this.expect("(");
    const args = [];
    if (!this.at(")")) {
      while (true) {
        if (this.at("...")) {
          const token = this.next();
          const argument = this.parseExpression();
          args.push(node("spread", token.line, token.col, { argument }));
        } else {
          args.push(this.parseExpression());
        }
        if (!this.eat(",")) {
          break;
        }
        if (this.at(")")) {
          break;
        }
      }
    }
    this.expect(")");
    return args;
  }
  parsePostfixExpression() {
    let expr = this.parsePrimary();
    expr = this.parseMemberSuffixes(expr, true);
    return expr;
  }
  parseMemberSuffixes(expr, allowCalls) {
    while (true) {
      const token = this.peek();
      if (this.at(".") || this.at("?.")) {
        const optional = this.at("?.");
        this.next();
        const nameToken = this.peek();
        if (nameToken.type !== "ident" && nameToken.type !== "kw") {
          this.fail(`expected member name but found ${describeToken(nameToken)}`);
        }
        this.next();
        expr = node("member", token.line, token.col, {
          object: expr,
          property: nameToken.value,
          optional,
        });
        continue;
      }
      if (this.at("[")) {
        this.next();
        const index = this.parseExpression();
        this.expect("]");
        expr = node("index", token.line, token.col, { object: expr, index });
        continue;
      }
      if (allowCalls && this.at("<") && (expr.kind === "ident" || expr.kind === "member")) {
        const saved = this.pos;
        const typeArgs = this.tryParseTypeArgs();
        if (typeArgs !== null && this.at("(")) {
          const args = this.parseArguments();
          expr = node("call", token.line, token.col, {
            callee: expr,
            args,
            typeArgs,
          });
          continue;
        }
        this.pos = saved;
      }
      if (allowCalls && this.at("(")) {
        const args = this.parseArguments();
        expr = node("call", expr.line, expr.col, {
          callee: expr,
          args,
          typeArgs: null,
        });
        continue;
      }
      if (this.at("++") || this.at("--")) {
        const updateToken = this.next();
        if (
          expr.kind !== "ident" &&
          expr.kind !== "member" &&
          expr.kind !== "index"
        ) {
          this.fail("invalid increment target", updateToken);
        }
        expr = node("update", updateToken.line, updateToken.col, {
          op: updateToken.value,
          argument: expr,
          prefix: false,
        });
        continue;
      }
      return expr;
    }
  }
  parsePrimary() {
    const token = this.peek();
    if (token.type === "num") {
      this.next();
      return node("num", token.line, token.col, { value: token.value });
    }
    if (token.type === "str") {
      this.next();
      return this.stringNode(token);
    }
    if (token.type === "ident") {
      if (this.peek(1).value === "=>") {
        return this.parseArrow(false);
      }
      this.next();
      return node("ident", token.line, token.col, { name: token.value });
    }
    if (token.type === "kw") {
      switch (token.value) {
        case "true":
          this.next();
          return node("bool", token.line, token.col, { value: true });
        case "false":
          this.next();
          return node("bool", token.line, token.col, { value: false });
        case "null":
        case "none":
          this.next();
          return node("null", token.line, token.col, { value: null });
        case "print":
          this.next();
          return node("ident", token.line, token.col, { name: "print" });
        case "this":
          this.next();
          return node("this", token.line, token.col, {});
        case "super":
          return this.parseSuper();
        case "async":
          return this.parseAsyncPrimary();
        case "fn":
        case "function":
          return this.parseFnExpr(false);
        case "class":
          this.fail("class expressions are not supported, use a class declaration", token);
          break;
        default:
          break;
      }
    }
    if (this.at("(")) {
      return this.parseParenOrArrow();
    }
    if (this.at("[")) {
      return this.parseArrayLiteral();
    }
    if (this.at("{")) {
      return this.parseObjectLiteral();
    }
    this.fail(`unexpected ${describeToken(token)}`);
    return null;
  }
  stringNode(token) {
    if (!token.parts) {
      return node("str", token.line, token.col, { value: token.value });
    }
    const parts = [];
    for (const part of token.parts) {
      if (part.text !== undefined) {
        parts.push({ text: part.text });
      } else {
        const subParser = new Parser(
          tokenize(part.expr, this.sourceName),
          this.sourceName,
          part.expr,
        );
        subParser.functionDepth = this.functionDepth;
        subParser.asyncDepth = this.asyncDepth;
        subParser.classDepth = this.classDepth;
        const expr = subParser.parseExpression();
        if (!subParser.atType("eof")) {
          subParser.fail("unexpected token in string interpolation");
        }
        adjustPositions(expr, part.line - 1, part.col + 1);
        parts.push({ expr });
      }
    }
    return node("interp", token.line, token.col, { parts });
  }
  parseSuper() {
    const token = this.expect("super");
    if (this.classDepth === 0) {
      this.fail("super is only allowed inside a class", token);
    }
    if (this.at("(")) {
      const args = this.parseArguments();
      return node("superCall", token.line, token.col, { args });
    }
    if (this.eat(".")) {
      const nameToken = this.peek();
      if (nameToken.type !== "ident" && nameToken.type !== "kw") {
        this.fail("expected method name after super.");
      }
      this.next();
      return node("superMember", token.line, token.col, {
        property: nameToken.value,
      });
    }
    this.fail("expected '(' or '.' after super", token);
    return null;
  }
  parseAsyncPrimary() {
    const token = this.peek();
    if (this.peek(1).value === "fn" || this.peek(1).value === "function") {
      return this.parseFnExpr(true);
    }
    if (this.peek(1).type === "ident" && this.peek(2).value === "=>") {
      this.next();
      return this.parseArrow(true);
    }
    if (this.peek(1).value === "(") {
      const saved = this.pos;
      this.next();
      try {
        const arrow = this.tryParseParenArrow(true);
        if (arrow !== null) {
          return arrow;
        }
      } catch {
        this.pos = saved;
      }
      this.pos = saved;
    }
    this.fail("async must be followed by fn or an arrow function", token);
    return null;
  }
  parseFnExpr(isAsync) {
    const start = this.peek();
    if (isAsync) {
      this.expect("async");
    }
    this.next();
    let name = null;
    if (this.atType("ident")) {
      name = this.next().value;
    }
    const typeParams = this.parseTypeParams();
    const params = this.parseParams();
    let returnType = null;
    if (this.eat(":")) {
      returnType = this.parseType();
    }
    const body = this.parseFunctionBody(isAsync);
    return node("fnExpr", start.line, start.col, {
      name,
      typeParams,
      params,
      returnType,
      body,
      isAsync,
    });
  }
  parseArrow(isAsync) {
    const nameToken = this.expectIdent("arrow parameter");
    this.expect("=>");
    return this.finishArrow(
      [
        {
          name: nameToken.value,
          typeAnn: null,
          defaultValue: null,
          rest: false,
          line: nameToken.line,
          col: nameToken.col,
        },
      ],
      isAsync,
      nameToken,
    );
  }
  parseParenOrArrow() {
    const arrow = this.tryParseParenArrow(false);
    if (arrow !== null) {
      return arrow;
    }
    this.expect("(");
    const expr = this.parseExpression();
    this.expect(")");
    return expr;
  }
  tryParseParenArrow(isAsync) {
    const saved = this.pos;
    const start = this.peek();
    try {
      const params = this.parseParams();
      let returnType = null;
      if (this.eat(":")) {
        returnType = this.parseType();
      }
      if (!this.at("=>")) {
        this.pos = saved;
        return null;
      }
      this.next();
      return this.finishArrow(params, isAsync, start, returnType);
    } catch {
      this.pos = saved;
      return null;
    }
  }
  finishArrow(params, isAsync, start, returnType = null) {
    let body;
    let expressionBody = false;
    if (this.at("{")) {
      body = this.parseFunctionBody(isAsync);
    } else {
      expressionBody = true;
      this.functionDepth += 1;
      const previousAsync = this.asyncDepth;
      this.asyncDepth = isAsync ? this.asyncDepth + 1 : 0;
      let expr;
      try {
        expr = this.parseAssignment();
      } finally {
        this.functionDepth -= 1;
        this.asyncDepth = previousAsync;
      }
      const returnNode = node("return", expr.line, expr.col, { value: expr });
      body = node("block", expr.line, expr.col, { body: [returnNode] });
    }
    return node("arrow", start.line, start.col, {
      name: null,
      typeParams: [],
      params,
      returnType,
      body,
      isAsync,
      expressionBody,
    });
  }
  parseArrayLiteral() {
    const start = this.expect("[");
    const elements = [];
    if (!this.at("]")) {
      while (true) {
        if (this.at("...")) {
          const token = this.next();
          const argument = this.parseExpression();
          elements.push(node("spread", token.line, token.col, { argument }));
        } else {
          elements.push(this.parseExpression());
        }
        if (!this.eat(",")) {
          break;
        }
        if (this.at("]")) {
          break;
        }
      }
    }
    this.expect("]");
    return node("array", start.line, start.col, { elements });
  }
  parseObjectLiteral() {
    const start = this.expect("{");
    const properties = [];
    if (!this.at("}")) {
      while (true) {
        properties.push(this.parseObjectProperty());
        if (!this.eat(",")) {
          break;
        }
        if (this.at("}")) {
          break;
        }
      }
    }
    this.expect("}");
    return node("object", start.line, start.col, { properties });
  }
  parseObjectProperty() {
    const token = this.peek();
    if (this.at("...")) {
      this.next();
      const argument = this.parseExpression();
      return {
        key: null,
        value: node("spread", token.line, token.col, { argument }),
        line: token.line,
        col: token.col,
      };
    }
    let isAsync = false;
    if (this.at("async") && this.peek(1).type === "ident" && this.peek(2).value === "(") {
      this.next();
      isAsync = true;
    }
    const keyToken = this.peek();
    let key;
    let computed = false;
    if (this.eat("[")) {
      key = this.parseExpression();
      computed = true;
      this.expect("]");
    } else if (keyToken.type === "ident" || keyToken.type === "kw") {
      this.next();
      key = keyToken.value;
    } else if (keyToken.type === "str" || keyToken.type === "num") {
      this.next();
      key = String(keyToken.value);
    } else {
      this.fail(`expected object key but found ${describeToken(keyToken)}`);
    }
    if (!computed && this.at("(")) {
      const params = this.parseParams();
      const body = this.parseFunctionBody(isAsync);
      const method = node("fnExpr", keyToken.line, keyToken.col, {
        name: key,
        typeParams: [],
        params,
        returnType: null,
        body,
        isAsync,
      });
      return { key, value: method, line: keyToken.line, col: keyToken.col };
    }
    if (this.eat(":")) {
      const value = this.parseExpression();
      return { key, value, computed, line: token.line, col: token.col };
    }
    if (typeof key !== "string") {
      this.fail("computed object key requires a value", token);
    }
    const shorthand = node("ident", keyToken.line, keyToken.col, { name: key });
    return { key, value: shorthand, line: keyToken.line, col: keyToken.col };
  }
}
export function adjustPositions(value, lineDelta, colDelta) {
  if (!value || typeof value !== "object") {
    return;
  }
  if (typeof value.line === "number") {
    if (value.line === 1 && typeof value.col === "number") {
      value.col += colDelta;
    }
    value.line += lineDelta;
  }
  for (const field of Object.values(value)) {
    if (Array.isArray(field)) {
      for (const item of field) {
        adjustPositions(item, lineDelta, colDelta);
      }
    } else if (field && typeof field === "object") {
      adjustPositions(field, lineDelta, colDelta);
    }
  }
}
export function parse(source, sourceName = null) {
  const tokens = tokenize(source, sourceName);
  const parser = new Parser(tokens, sourceName, source);
  return parser.parseProgram();
}
