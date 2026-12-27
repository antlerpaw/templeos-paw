import { tokenize } from "./lexer.mjs";
import { PawSyntaxError } from "./errors.mjs";
import { emptyParams } from "./values.mjs";
const ASSIGN_OPS = new Set([
  "=", "+=", "-=", "*=", "/=", "%=", "**=", "||=", "&&=", "&=", "|=",
  "^=", "<<=", ">>=",
]);
const BINARY_LEVELS = [
  ["||"],
  ["&&"],
  ["==", "!=", "===", "=~", "!~", "<=>"],
  ["<", ">", "<=", ">="],
  ["|", "^"],
  ["&"],
  ["<<", ">>"],
  ["+", "-"],
  ["*", "/", "%"],
];
export class Parser {
  constructor(source, filename = "(pawruby)", lineOffset = 0) {
    this.source = String(source);
    this.filename = filename;
    this.lineOffset = lineOffset;
    this.tokens = tokenize(this.source, filename);
    this.index = 0;
    this.scopes = [new Set()];
    this.inMethod = 0;
    this.commaBarrier = 0;
  }
  current() {
    return this.tokens[this.index];
  }
  peek(offset = 1) {
    return this.tokens[this.index + offset] || this.tokens[this.tokens.length - 1];
  }
  advance() {
    const token = this.tokens[this.index];
    if (this.index < this.tokens.length - 1) {
      this.index += 1;
    }
    return token;
  }
  atEof() {
    return this.current().type === "eof";
  }
  isOp(value) {
    const token = this.current();
    return token.type === "op" && token.value === value;
  }
  isKeyword(value) {
    const token = this.current();
    return token.type === "keyword" && token.value === value;
  }
  checkOp(offset, value) {
    const token = this.peek(offset);
    return token.type === "op" && token.value === value;
  }
  matchOp(value) {
    if (this.isOp(value)) {
      this.advance();
      return true;
    }
    return false;
  }
  matchKeyword(value) {
    if (this.isKeyword(value)) {
      this.advance();
      return true;
    }
    return false;
  }
  error(message, token = this.current()) {
    return new PawSyntaxError(message, {
      line: token.line + this.lineOffset,
      column: token.column,
      source: this.source,
      filename: this.filename,
    });
  }
  expectOp(value) {
    if (!this.isOp(value)) {
      throw this.error(`expected '${value}' but found ${this.describe(this.current())}`);
    }
    return this.advance();
  }
  expectKeyword(value) {
    if (!this.isKeyword(value)) {
      throw this.error(`expected '${value}' but found ${this.describe(this.current())}`);
    }
    return this.advance();
  }
  describe(token) {
    if (token.type === "eof") return "end of input";
    if (token.type === "nl") return "newline";
    return `${token.type} ${JSON.stringify(String(token.raw ?? token.value))}`;
  }
  node(type, token, fields = {}) {
    return {
      type,
      line: (token ? token.line : 1) + this.lineOffset,
      column: token ? token.column : 1,
      ...fields,
    };
  }
  skipNewlines() {
    while (this.current().type === "nl") {
      this.advance();
    }
  }
  skipSeparators() {
    this.skipNewlines();
  }
  pushScope(names = []) {
    this.scopes.push(new Set(names));
  }
  popScope() {
    this.scopes.pop();
  }
  declareLocal(name) {
    this.scopes[this.scopes.length - 1].add(name);
  }
  isLocal(name) {
    for (let i = this.scopes.length - 1; i >= 0; i -= 1) {
      if (this.scopes[i].has(name)) {
        return true;
      }
    }
    return false;
  }
  parseProgram() {
    const body = this.parseStatements(new Set());
    this.skipNewlines();
    if (!this.atEof()) {
      throw this.error(`unexpected ${this.describe(this.current())}`);
    }
    return this.node("program", this.tokens[0], { body });
  }
  parseStatements(endKeywords) {
    const statements = [];
    this.skipSeparators();
    while (!this.atEof()) {
      const token = this.current();
      if (token.type === "keyword" && endKeywords.has(token.value)) {
        break;
      }
      if (token.type === "op" && token.value === "}") {
        break;
      }
      statements.push(this.parseStatement());
      const after = this.current();
      if (after.type === "nl") {
        this.skipSeparators();
        continue;
      }
      if (after.type === "eof") {
        break;
      }
      if (after.type === "keyword" && endKeywords.has(after.value)) {
        break;
      }
      if (after.type === "op" && after.value === "}") {
        break;
      }
      throw this.error(`expected newline but found ${this.describe(after)}`, after);
    }
    return statements;
  }
  parseStatement() {
    const token = this.current();
    if (token.type === "keyword") {
      if (token.value === "BEGIN" || token.value === "END") {
        return this.parseBeginEndBlock();
      }
      if (token.value === "alias") {
        return this.parseAlias();
      }
      if (token.value === "undef") {
        return this.parseUndef();
      }
    }
    let expr = this.parseAssignment();
    expr = this.parseModifier(expr);
    return expr;
  }
  parseModifier(expr) {
    const token = this.current();
    if (token.type !== "keyword") {
      return expr;
    }
    if (token.value === "if" || token.value === "unless") {
      this.advance();
      const condition = this.parseAssignment();
      const nodeType = token.value === "if" ? "if" : "unless";
      const wrapped = this.node(nodeType, token, {
        condition,
        thenBody: [expr],
        elsifClauses: [],
        elseBody: null,
      });
      return wrapped;
    }
    if (token.value === "while" || token.value === "until") {
      this.advance();
      const condition = this.parseAssignment();
      return this.node(token.value, token, { condition, body: [expr], post: true });
    }
    if (token.value === "rescue") {
      this.advance();
      const fallback = this.parseAssignment();
      return this.node("modifierRescue", token, { expr, fallback });
    }
    return expr;
  }
  parseBeginEndBlock() {
    const token = this.advance();
    this.expectOp("{");
    this.pushScope();
    const body = this.parseStatements(new Set());
    this.popScope();
    this.skipNewlines();
    this.expectOp("}");
    return this.node(token.value === "BEGIN" ? "beginBlock" : "endBlock", token, { body });
  }
  parseAlias() {
    const token = this.advance();
    const newName = this.parseAliasName();
    if (this.isOp(",")) {
      this.advance();
    }
    const oldName = this.parseAliasName();
    return this.node("alias", token, { newName, oldName });
  }
  parseAliasName() {
    const token = this.current();
    if (token.type === "symbol") {
      this.advance();
      return this.symbolName(token);
    }
    if (token.type === "ident" || token.type === "const" || token.type === "keyword") {
      this.advance();
      return token.value;
    }
    throw this.error("expected method name in alias", token);
  }
  parseUndef() {
    const token = this.advance();
    const names = [this.parseAliasName()];
    while (this.matchOp(",")) {
      names.push(this.parseAliasName());
    }
    return this.node("undef", token, { names });
  }
  symbolName(token) {
    const parts = token.value;
    if (parts.length === 1 && parts[0].kind === "text") {
      return parts[0].value;
    }
    return null;
  }
  parseAssignmentBarrier() {
    this.commaBarrier += 1;
    try {
      return this.parseAssignment();
    } finally {
      this.commaBarrier -= 1;
    }
  }
  parseAssignment() {
    const token = this.current();
    const left = this.parseTernaryOrRange();
    if (this.isKeyword("in")) {
      const inToken = this.current();
      const previous = this.tokens[this.index - 1];
      if (previous && inToken.line === previous.line) {
        this.advance();
        const pattern = this.parsePattern();
        return this.node("patternMatch", token, { expr: left, pattern, raiseOnFail: false });
      }
    }
    if (this.commaBarrier === 0 && this.isOp("=>")) {
      const previous = this.tokens[this.index - 1];
      const arrow = this.current();
      if (previous && arrow.line === previous.line && this.looksLikePatternStart(this.peek())) {
        this.advance();
        const pattern = this.parsePattern();
        return this.node("patternMatch", token, { expr: left, pattern, raiseOnFail: true });
      }
    }
    if (this.commaBarrier === 0 && this.isOp(",")) {
      const targets = [left];
      let splatIndex = -1;
      while (this.matchOp(",")) {
        if (this.isOp("*")) {
          const star = this.advance();
          splatIndex = targets.length;
          if (this.current().type === "ident" || this.current().type === "ivar" || this.current().type === "const") {
            targets.push(this.parseAssignmentTargetAtom());
          } else {
            targets.push(this.node("splatTarget", star, { target: null }));
          }
        } else if (this.isOp("=") || ASSIGN_OPS.has(this.current().value)) {
          break;
        } else {
          targets.push(this.parseTernaryOrRange());
        }
      }
      if (this.isOp("=")) {
        this.advance();
        for (let i = 0; i < targets.length; i += 1) {
          targets[i] = this.normalizeAssignTarget(targets[i]);
        }
        const values = this.parseAssignmentValueList();
        return this.node("multipleAssign", token, { targets, splatIndex, values });
      }
      if (targets.length === 1) {
        return targets[0];
      }
      return this.node("arrayLiteral", token, {
        elements: targets.map((item) => ({ kind: "value", expr: item })),
      });
    }
    const opToken = this.current();
    if (opToken.type === "op" && ASSIGN_OPS.has(opToken.value)) {
      if (!this.isAssignable(left)) {
        throw this.error("invalid assignment target", opToken);
      }
      this.advance();
      this.skipNewlines();
      const normalized = this.normalizeAssignTarget(left);
      let value = this.parseAssignment();
      if (this.isKeyword("rescue")) {
        const rescueToken = this.advance();
        const fallback = this.parseAssignment();
        value = this.node("modifierRescue", rescueToken, { expr: value, fallback });
      }
      if (opToken.value === "=") {
        return this.node("assign", token, { target: normalized, value });
      }
      return this.node("opAssign", token, { target: normalized, op: opToken.value, value });
    }
    return left;
  }
  parseAssignmentValueList() {
    const values = [];
    if (this.isOp("*")) {
      const star = this.advance();
      values.push({ kind: "splat", expr: this.parseTernaryOrRange(), line: star.line });
    } else {
      values.push({ kind: "value", expr: this.parseAssignmentBarrier() });
    }
    while (this.matchOp(",")) {
      if (this.isOp("*")) {
        const star = this.advance();
        values.push({ kind: "splat", expr: this.parseTernaryOrRange(), line: star.line });
      } else {
        values.push({ kind: "value", expr: this.parseTernaryOrRange() });
      }
    }
    return values;
  }
  parseAssignmentTargetAtom() {
    const token = this.advance();
    if (token.type === "ident") {
      this.declareLocal(token.value);
      return this.node("localVar", token, { name: token.value });
    }
    if (token.type === "ivar") {
      return this.node("ivar", token, { name: token.value });
    }
    if (token.type === "cvar") {
      return this.node("cvar", token, { name: token.value });
    }
    if (token.type === "gvar") {
      return this.node("gvar", token, { name: token.value });
    }
    return this.node("const", token, { name: token.value, scope: null });
  }
  normalizeAssignTarget(node) {
    if (node.type === "call" && node.bare && !node.receiver && node.args.length === 0) {
      this.declareLocal(node.name);
      return { type: "localVar", line: node.line, column: node.column, name: node.name };
    }
    if (node.type === "arrayLiteral") {
      const targets = node.elements.map((item) => this.normalizeAssignTarget(item.expr));
      return { type: "destructureTarget", line: node.line, column: node.column, targets, splatIndex: -1 };
    }
    return node;
  }
  isAssignable(node) {
    return [
      "localVar", "ivar", "cvar", "gvar", "const", "constPath",
      "index", "call", "safeCall", "destructureTarget",
    ].includes(node.type);
  }
  parseTernaryOrRange() {
    const token = this.current();
    if (this.isKeyword("not")) {
      this.advance();
      if (this.isOp("(")) {
        this.advance();
        const inner = this.parseAssignment();
        this.expectOp(")");
        return this.node("unary", token, { op: "not", expr: inner });
      }
      const inner = this.parseTernaryOrRange();
      return this.node("unary", token, { op: "not", expr: inner });
    }
    let left = this.parseWordOr();
    if (this.isOp("?")) {
      const question = this.advance();
      this.skipNewlines();
      const thenExpr = this.parseAssignment();
      this.expectOp(":");
      this.skipNewlines();
      const elseExpr = this.parseAssignment();
      return this.node("ternary", question, { condition: left, thenExpr, elseExpr });
    }
    if (this.isOp("..") || this.isOp("...")) {
      const dots = this.advance();
      let right = null;
      if (this.canStartExpression(this.current())) {
        right = this.parseWordOr();
      }
      return this.node("range", token, {
        begin: left,
        end: right,
        excludeEnd: dots.value === "...",
      });
    }
    return left;
  }
  canStartExpression(token) {
    if (token.type === "nl" || token.type === "eof") return false;
    if (token.type === "op") {
      return ["(", "[", "{", "-", "+", "!", "~", "*", "**", "&", "->", "::"].includes(token.value);
    }
    if (token.type === "keyword") {
      return !["end", "else", "elsif", "when", "rescue", "ensure", "then", "do"].includes(token.value);
    }
    return true;
  }
  parseWordOr() {
    let left = this.parseWordAnd();
    while (this.isKeyword("or")) {
      const token = this.advance();
      this.skipNewlines();
      const right = this.parseWordAnd();
      left = this.node("logical", token, { op: "or", left, right });
    }
    return left;
  }
  parseWordAnd() {
    let left = this.parseBinary(0);
    while (this.isKeyword("and")) {
      const token = this.advance();
      this.skipNewlines();
      const right = this.parseBinary(0);
      left = this.node("logical", token, { op: "and", left, right });
    }
    return left;
  }
  parseBinary(level) {
    if (level >= BINARY_LEVELS.length) {
      return this.parsePower();
    }
    let left = this.parseBinary(level + 1);
    while (true) {
      const token = this.current();
      if (token.type !== "op" || !BINARY_LEVELS[level].includes(token.value)) {
        break;
      }
      this.advance();
      this.skipNewlines();
      const right = this.parseBinary(level + 1);
      if (token.value === "&&" || token.value === "||") {
        left = this.node("logical", token, { op: token.value, left, right });
      } else {
        left = this.node("binary", token, { op: token.value, left, right });
      }
    }
    return left;
  }
  parsePower() {
    const left = this.parseUnary();
    if (this.isOp("**")) {
      const token = this.advance();
      this.skipNewlines();
      const right = this.parsePower();
      return this.node("binary", token, { op: "**", left, right });
    }
    return left;
  }
  parseUnary() {
    const token = this.current();
    if (token.type === "op" && ["!", "~", "-", "+"].includes(token.value)) {
      const next = this.peek();
      if (token.value === "-" && (next.type === "int" || next.type === "float")) {
        this.advance();
        const number = this.advance();
        return this.node(number.type === "int" ? "int" : "float", token, { value: -number.value });
      }
      this.advance();
      const expr = this.parseUnary();
      return this.node("unary", token, { op: token.value, expr });
    }
    return this.parsePostfix(this.parsePrimary());
  }
  parsePostfix(expr) {
    while (true) {
      const token = this.current();
      if (this.isOp(".") || this.isOp("&.")) {
        const safe = token.value === "&.";
        this.advance();
        const nameToken = this.current();
        let name;
        if (nameToken.type === "ident" || nameToken.type === "const" || nameToken.type === "keyword") {
          name = nameToken.value;
          this.advance();
        } else if (nameToken.type === "op" && nameToken.value === "(") {
          name = "call";
        } else {
          throw this.error("expected method name after '.'", nameToken);
        }
        if (this.isOp("(") && name === "call") {
          const args = this.parseCallArguments();
          expr = this.node(safe ? "safeCall" : "call", token, {
            receiver: expr, name, args: args.args, kwargs: args.kwargs,
            blockPass: args.blockPass, explicitReceiver: true,
          });
          expr = this.maybeAttachBlock(expr);
          continue;
        }
        expr = this.parseCallTail(expr, name, token, safe, true);
        continue;
      }
      if (this.isOp("::")) {
        const next = this.peek();
        if (next.type === "const") {
          this.advance();
          const nameToken = this.advance();
          expr = this.node("constPath", token, { scope: expr, name: nameToken.value });
          continue;
        }
        if (next.type === "ident") {
          this.advance();
          const nameToken = this.advance();
          expr = this.parseCallTail(expr, nameToken.value, token, false, true);
          continue;
        }
        break;
      }
      if (this.isOp("(") && expr.type === "constPath") {
        const parsed = this.parseCallArguments();
        let call = this.node("call", token, {
          receiver: expr.scope,
          name: expr.name,
          args: parsed.args,
          kwargs: parsed.kwargs,
          blockPass: parsed.blockPass,
          explicitReceiver: true,
          parenthesized: true,
        });
        expr = this.maybeAttachBlock(call);
        continue;
      }
      if (this.isOp("[")) {
        const bracket = this.advance();
        const args = this.parseArgumentList("]");
        expr = this.node("index", bracket, {
          receiver: expr, args: args.args, kwargs: args.kwargs,
        });
        continue;
      }
      break;
    }
    return expr;
  }
  parseCallTail(receiver, name, token, safe, explicitReceiver) {
    let args = [];
    let kwargs = [];
    let blockPass = null;
    let parenthesized = false;
    if (this.isOp("(")) {
      const parsed = this.parseCallArguments();
      args = parsed.args;
      kwargs = parsed.kwargs;
      blockPass = parsed.blockPass;
      parenthesized = true;
    } else if (this.canStartCommandArgument()) {
      const parsed = this.parseCommandArguments();
      args = parsed.args;
      kwargs = parsed.kwargs;
      blockPass = parsed.blockPass;
    }
    let call = this.node(safe ? "safeCall" : "call", token, {
      receiver,
      name,
      args,
      kwargs,
      blockPass,
      explicitReceiver,
      parenthesized,
    });
    call = this.maybeAttachBlock(call);
    return call;
  }
  canStartCommandArgument() {
    const token = this.current();
    const previous = this.tokens[this.index - 1];
    if (!previous || token.line !== previous.line) {
      return false;
    }
    if (token.type === "string" || token.type === "symbol" || token.type === "regexp") {
      return true;
    }
    if (token.type === "int" || token.type === "float") {
      return true;
    }
    if (token.type === "const" || token.type === "ivar" || token.type === "cvar" || token.type === "gvar") {
      return true;
    }
    if (token.type === "ident") {
      return true;
    }
    if (token.type === "keyword") {
      return ["true", "false", "nil", "self", "not"].includes(token.value);
    }
    if (token.type === "op") {
      if (!["[", "-", "!", "~", "*", "**", "&", "->", "::"].includes(token.value)) {
        return false;
      }
      if (["-", "*", "**", "&"].includes(token.value)) {
        const next = this.peek();
        const spaceBefore = token.column > previous.column + String(previous.raw ?? previous.value).length;
        const spaceAfter = next.line > token.line || next.column > token.column + token.value.length;
        if (spaceBefore && spaceAfter) {
          return false;
        }
      }
      return true;
    }
    return false;
  }
  parseCommandArguments() {
    const args = [];
    const kwargs = [];
    let blockPass = null;
    while (true) {
      const parsed = this.parseOneArgument();
      if (parsed.kind === "kwarg") {
        kwargs.push(parsed);
      } else if (parsed.kind === "blockPass" || parsed.kind === "anonBlockPass") {
        blockPass = parsed.kind === "anonBlockPass" ? { type: "anonBlockPass", line: parsed.line, column: parsed.column } : parsed.expr;
      } else {
        args.push(parsed);
      }
      if (this.isOp(",")) {
        const comma = this.current();
        const after = this.peek();
        if (after.type === "nl") {
          this.advance();
          this.skipNewlines();
          continue;
        }
        void comma;
        this.advance();
        continue;
      }
      break;
    }
    return { args, kwargs, blockPass };
  }
  parseCallArguments() {
    this.expectOp("(");
    this.skipNewlines();
    if (this.isOp(")")) {
      this.advance();
      return { args: [], kwargs: [], blockPass: null };
    }
    const parsed = this.parseArgumentList(")");
    return parsed;
  }
  parseArgumentList(closer) {
    const args = [];
    const kwargs = [];
    let blockPass = null;
    this.skipNewlines();
    while (!this.isOp(closer)) {
      const parsed = this.parseOneArgument();
      if (parsed.kind === "kwarg") {
        kwargs.push(parsed);
      } else if (parsed.kind === "blockPass" || parsed.kind === "anonBlockPass") {
        blockPass = parsed.kind === "anonBlockPass" ? { type: "anonBlockPass", line: parsed.line, column: parsed.column } : parsed.expr;
      } else {
        args.push(parsed);
      }
      this.skipNewlines();
      if (this.matchOp(",")) {
        this.skipNewlines();
        continue;
      }
      break;
    }
    this.skipNewlines();
    this.expectOp(closer);
    return { args, kwargs, blockPass };
  }
  parseOneArgument() {
    const token = this.current();
    if (this.isOp("*")) {
      this.advance();
      if (this.isOp(",") || this.isOp(")") || this.isOp("]")) {
        return { kind: "anonSplat", expr: null, line: token.line, column: token.column };
      }
      return { kind: "splat", expr: this.parseTernaryOrRange(), line: token.line, column: token.column };
    }
    if (this.isOp("...")) {
      this.advance();
      return { kind: "forwardAll", expr: null, line: token.line, column: token.column };
    }
    if (this.isOp("**")) {
      this.advance();
      if (this.isOp(",") || this.isOp(")") || this.isOp("]")) {
        return { kind: "anonKwSplat", expr: null, line: token.line, column: token.column };
      }
      if (this.isKeyword("nil")) {
        this.advance();
        return { kind: "kwSplatNil", expr: null, line: token.line, column: token.column };
      }
      return { kind: "kwSplat", expr: this.parseTernaryOrRange(), line: token.line, column: token.column };
    }
    if (this.isOp("&")) {
      this.advance();
      if (this.isOp(",") || this.isOp(")") || this.isOp("]")) {
        return { kind: "anonBlockPass", expr: null, line: token.line, column: token.column };
      }
      return { kind: "blockPass", expr: this.parseTernaryOrRange(), line: token.line, column: token.column };
    }
    if (token.type === "ident" && this.checkOp(1, ":") && !this.checkOp(2, ":")) {
      const name = token.value;
      this.advance();
      this.advance();
      const value = this.parseAssignmentBarrier();
      return { kind: "kwarg", name, expr: value, line: token.line, column: token.column };
    }
    if (token.type === "string" && this.checkOp(1, ":")) {
      const name = this.plainString(token);
      if (name !== null) {
        this.advance();
        this.advance();
        const value = this.parseAssignmentBarrier();
        return { kind: "kwarg", name, expr: value, line: token.line, column: token.column };
      }
    }
    const expr = this.parseAssignmentBarrier();
    if (this.isOp("=>")) {
      this.advance();
      const value = this.parseAssignmentBarrier();
      const hash = this.node("hashLiteral", token, {
        pairs: [{ kind: "pair", key: expr, value }],
      });
      return { kind: "value", expr: hash, line: token.line, column: token.column };
    }
    return { kind: "value", expr, line: token.line, column: token.column };
  }
  plainString(token) {
    const parts = token.value;
    if (parts.length === 1 && parts[0].kind === "text") {
      return parts[0].value;
    }
    if (parts.length === 0) {
      return "";
    }
    return null;
  }
  maybeAttachBlock(call) {
    const token = this.current();
    if (this.isOp("{")) {
      const block = this.parseBraceBlock();
      return { ...call, block };
    }
    if (this.isKeyword("do")) {
      const previous = this.tokens[this.index - 1];
      if (previous && token.line === previous.line) {
        const block = this.parseDoBlock();
        return { ...call, block };
      }
    }
    return call;
  }
  parseBraceBlock() {
    const token = this.expectOp("{");
    const params = this.parseBlockParams();
    this.pushScope(this.paramNames(params));
    const body = this.parseStatements(new Set());
    this.popScope();
    this.skipNewlines();
    this.expectOp("}");
    return this.node("block", token, { params, body, brace: true });
  }
  parseDoBlock() {
    const token = this.expectKeyword("do");
    const params = this.parseBlockParams();
    this.pushScope(this.paramNames(params));
    const body = this.parseStatements(new Set(["end"]));
    this.popScope();
    this.expectKeyword("end");
    return this.node("block", token, { params, body, brace: false });
  }
  parseBlockParams() {
    if (!this.isOp("|")) {
      if (this.isOp("||")) {
        this.advance();
        return emptyParams();
      }
      return emptyParams();
    }
    this.advance();
    const params = this.parseParameterList("|");
    this.expectOp("|");
    return params;
  }
  paramNames(params) {
    const names = [];
    for (const name of params.required) {
      if (typeof name === "string") names.push(name);
      else names.push(...name.names);
    }
    for (const item of params.optional) names.push(item.name);
    if (params.rest) names.push(params.rest);
    for (const name of params.post) {
      if (typeof name === "string") names.push(name);
      else names.push(...name.names);
    }
    for (const item of params.keywords) names.push(item.name);
    if (params.keywordRest) names.push(params.keywordRest);
    if (params.block) names.push(params.block);
    return names;
  }
  parseParameterList(terminator) {
    const params = emptyParams();
    let seenRest = false;
    this.skipNewlines();
    while (!this.atEof()) {
      const token = this.current();
      if (terminator && token.type === "op" && token.value === terminator) {
        break;
      }
      if (token.type === "nl") {
        break;
      }
      if (token.type === "op" && token.value === ")") {
        break;
      }
      if (this.isOp("...")) {
        this.advance();
        params.forwardAll = true;
        params.rest = "*";
        params.keywordRest = "**";
        params.block = "&";
        seenRest = true;
      } else if (this.isOp("*")) {
        this.advance();
        seenRest = true;
        if (this.current().type === "ident") {
          params.rest = this.advance().value;
        } else {
          params.rest = "*";
        }
      } else if (this.isOp("**")) {
        this.advance();
        if (this.isKeyword("nil")) {
          this.advance();
          params.noKeywords = true;
        } else if (this.current().type === "ident") {
          params.keywordRest = this.advance().value;
        } else {
          params.keywordRest = "**";
        }
      } else if (this.isOp("&")) {
        this.advance();
        if (this.current().type === "ident") {
          params.block = this.advance().value;
        } else {
          params.block = "&";
        }
      } else if (this.isOp("(")) {
        this.advance();
        const names = [];
        while (!this.isOp(")")) {
          const inner = this.current();
          if (inner.type !== "ident") {
            throw this.error("expected parameter name", inner);
          }
          names.push(this.advance().value);
          if (!this.matchOp(",")) {
            break;
          }
        }
        this.expectOp(")");
        const entry = { destructure: true, names };
        if (seenRest) params.post.push(entry);
        else params.required.push(entry);
      } else if (token.type === "ident") {
        const name = token.value;
        const after = this.peek();
        if (after.type === "op" && after.value === ":") {
          this.advance();
          this.advance();
          let defaultExpr = null;
          if (this.canStartExpression(this.current()) && !this.isOp(",") && !this.isOp(")") && !this.isOp("|")) {
            defaultExpr = this.parseAssignmentBarrier();
          }
          params.keywords.push({ name, default: defaultExpr });
        } else if (after.type === "op" && after.value === "=") {
          this.advance();
          this.advance();
          const defaultExpr = this.parseAssignmentBarrier();
          params.optional.push({ name, default: defaultExpr });
        } else {
          this.advance();
          if (seenRest) params.post.push(name);
          else params.required.push(name);
        }
      } else {
        throw this.error(`expected parameter but found ${this.describe(token)}`, token);
      }
      this.skipNewlines();
      if (this.matchOp(",")) {
        this.skipNewlines();
        continue;
      }
      break;
    }
    return params;
  }
  partsToNode(parts, token, kind) {
    const converted = parts.map((part) => {
      if (part.kind === "text") {
        return { kind: "text", value: part.value };
      }
      const sub = new Parser(part.source, this.filename, (part.line || token.line) - 1);
      for (const scope of this.scopes) {
        for (const name of scope) {
          sub.declareLocal(name);
        }
      }
      const program = sub.parseProgram();
      const expr = program.body.length === 1
        ? program.body[0]
        : sub.node("beginExpr", token, { body: program.body });
      return { kind: "expr", expr };
    });
    return this.node(kind, token, { parts: converted });
  }
  parsePrimary() {
    const token = this.current();
    if (token.type === "int") {
      this.advance();
      return this.node("int", token, { value: token.value });
    }
    if (token.type === "float") {
      this.advance();
      return this.node("float", token, { value: token.value });
    }
    if (token.type === "string") {
      this.advance();
      let expr = this.partsToNode(token.value, token, "string");
      while (this.current().type === "string") {
        const next = this.advance();
        const right = this.partsToNode(next.value, next, "string");
        expr = this.node("binary", token, { op: "+", left: expr, right });
      }
      return expr;
    }
    if (token.type === "xstring") {
      this.advance();
      const inner = this.partsToNode(token.value, token, "string");
      return this.node("xstring", token, { expr: inner });
    }
    if (token.type === "symbol") {
      this.advance();
      return this.partsToNode(token.value, token, "symbol");
    }
    if (token.type === "regexp") {
      this.advance();
      const converted = this.partsToNode(token.value.parts, token, "regexpParts");
      return this.node("regexp", token, { parts: converted.parts, flags: token.value.flags });
    }
    if (token.type === "wordArray" || token.type === "symbolArray") {
      this.advance();
      const elements = token.value.map((parts) => {
        const kind = token.type === "symbolArray" ? "symbol" : "string";
        return { kind: "value", expr: this.partsToNode(parts, token, kind) };
      });
      return this.node("arrayLiteral", token, { elements });
    }
    if (token.type === "ivar") {
      this.advance();
      return this.node("ivar", token, { name: token.value });
    }
    if (token.type === "cvar") {
      this.advance();
      return this.node("cvar", token, { name: token.value });
    }
    if (token.type === "gvar") {
      this.advance();
      return this.node("gvar", token, { name: token.value });
    }
    if (token.type === "const") {
      this.advance();
      if (this.isOp("(")) {
        const parsed = this.parseCallArguments();
        let call = this.node("call", token, {
          receiver: null,
          name: token.value,
          args: parsed.args,
          kwargs: parsed.kwargs,
          blockPass: parsed.blockPass,
          explicitReceiver: false,
          parenthesized: true,
        });
        call = this.maybeAttachBlock(call);
        return call;
      }
      return this.node("const", token, { name: token.value, scope: null });
    }
    if (token.type === "ident") {
      return this.parseIdentifierPrimary();
    }
    if (token.type === "keyword") {
      return this.parseKeywordPrimary();
    }
    if (this.isOp("(")) {
      this.advance();
      this.skipNewlines();
      if (this.isOp(")")) {
        this.advance();
        return this.node("nil", token, {});
      }
      const first = this.parseStatement();
      if (this.isOp(")")) {
        this.advance();
        return first;
      }
      const body = [first];
      this.skipSeparators();
      while (!this.isOp(")") && !this.atEof()) {
        body.push(this.parseStatement());
        this.skipSeparators();
      }
      this.expectOp(")");
      if (body.length === 1) {
        return body[0];
      }
      return this.node("beginExpr", token, { body });
    }
    if (this.isOp("[")) {
      return this.parseArrayLiteral();
    }
    if (this.isOp("{")) {
      return this.parseHashLiteral();
    }
    if (this.isOp("->")) {
      return this.parseLambdaLiteral();
    }
    if (this.isOp("::")) {
      this.advance();
      const nameToken = this.current();
      if (nameToken.type !== "const") {
        throw this.error("expected constant after ::", nameToken);
      }
      this.advance();
      return this.node("const", token, { name: nameToken.value, scope: "top" });
    }
    if (this.isOp("..") || this.isOp("...")) {
      const dots = this.advance();
      const right = this.parseWordOr();
      return this.node("range", token, {
        begin: null,
        end: right,
        excludeEnd: dots.value === "...",
      });
    }
    if (this.isOp("*")) {
      this.advance();
      const expr = this.parseTernaryOrRange();
      return this.node("splatExpr", token, { expr });
    }
    throw this.error(`unexpected ${this.describe(token)}`, token);
  }
  parseIdentifierPrimary() {
    const token = this.advance();
    const name = token.value;
    if (["private", "protected", "public", "private_class_method", "public_class_method", "module_function"].includes(name)
      && this.isKeyword("def")) {
      const defNode = this.parseDef();
      return this.node("call", token, {
        receiver: null,
        name,
        args: [{ kind: "value", expr: defNode }],
        kwargs: [],
        blockPass: null,
        explicitReceiver: false,
        parenthesized: false,
      });
    }
    if (this.isOp("(")) {
      const parsed = this.parseCallArguments();
      let call = this.node("call", token, {
        receiver: null,
        name,
        args: parsed.args,
        kwargs: parsed.kwargs,
        blockPass: parsed.blockPass,
        explicitReceiver: false,
        parenthesized: true,
      });
      call = this.maybeAttachBlock(call);
      return call;
    }
    if (this.isLocal(name) && !this.canStartCommandArgument()) {
      return this.node("localVar", token, { name });
    }
    if (this.canStartCommandArgument() && !this.isLocal(name)) {
      const parsed = this.parseCommandArguments();
      let call = this.node("call", token, {
        receiver: null,
        name,
        args: parsed.args,
        kwargs: parsed.kwargs,
        blockPass: parsed.blockPass,
        explicitReceiver: false,
        parenthesized: false,
      });
      call = this.maybeAttachBlock(call);
      return call;
    }
    if (this.isLocal(name)) {
      return this.node("localVar", token, { name });
    }
    if (this.isOp("{") || this.isKeyword("do")) {
      let call = this.node("call", token, {
        receiver: null,
        name,
        args: [],
        kwargs: [],
        blockPass: null,
        explicitReceiver: false,
        parenthesized: false,
      });
      call = this.maybeAttachBlock(call);
      return call;
    }
    return this.node("call", token, {
      receiver: null,
      name,
      args: [],
      kwargs: [],
      blockPass: null,
      explicitReceiver: false,
      parenthesized: false,
      bare: true,
    });
  }
  parseKeywordPrimary() {
    const token = this.current();
    switch (token.value) {
      case "nil":
        this.advance();
        return this.node("nil", token, {});
      case "true":
        this.advance();
        return this.node("true", token, {});
      case "false":
        this.advance();
        return this.node("false", token, {});
      case "self":
        this.advance();
        return this.node("self", token, {});
      case "__FILE__":
        this.advance();
        return this.node("string", token, { parts: [{ kind: "text", value: this.filename }] });
      case "__LINE__":
        this.advance();
        return this.node("int", token, { value: token.line + this.lineOffset });
      case "__method__":
        this.advance();
        return this.node("currentMethod", token, {});
      case "__dir__":
        this.advance();
        return this.node("string", token, { parts: [{ kind: "text", value: "." }] });
      case "if":
        return this.parseIf(false);
      case "unless":
        return this.parseIf(true);
      case "while":
        return this.parseWhile(false);
      case "until":
        return this.parseWhile(true);
      case "for":
        return this.parseFor();
      case "case":
        return this.parseCase();
      case "begin":
        return this.parseBegin();
      case "class":
        return this.parseClass(false);
      case "module":
        return this.parseClass(true);
      case "def":
        return this.parseDef();
      case "return":
        return this.parseFlowKeyword("return");
      case "break":
        return this.parseFlowKeyword("break");
      case "next":
        return this.parseFlowKeyword("next");
      case "redo":
        this.advance();
        return this.node("redo", token, {});
      case "retry":
        this.advance();
        return this.node("retry", token, {});
      case "yield":
        return this.parseYield();
      case "super":
        return this.parseSuper();
      case "defined?":
        return this.parseDefined();
      case "not":
        this.advance();
        if (this.isOp("(")) {
          this.advance();
          const inner = this.parseAssignment();
          this.expectOp(")");
          return this.node("unary", token, { op: "not", expr: inner });
        }
        return this.node("unary", token, { op: "not", expr: this.parseTernaryOrRange() });
      default:
        throw this.error(`unexpected keyword ${token.value}`, token);
    }
  }
  parseFlowKeyword(kind) {
    const token = this.advance();
    const values = [];
    if (this.canStartCommandArgument()) {
      const parsed = this.parseCommandArguments();
      for (const arg of parsed.args) {
        values.push(arg);
      }
      if (parsed.kwargs.length > 0) {
        const pairs = parsed.kwargs.map((item) => ({
          kind: "pair",
          key: this.node("symbol", token, { parts: [{ kind: "text", value: item.name }] }),
          value: item.expr,
        }));
        values.push({ kind: "value", expr: this.node("hashLiteral", token, { pairs }) });
      }
    } else if (this.isOp("(")) {
      const parsed = this.parseCallArguments();
      for (const arg of parsed.args) {
        values.push(arg);
      }
    }
    return this.node(kind, token, { values });
  }
  parseYield() {
    const token = this.advance();
    let args = [];
    let kwargs = [];
    if (this.isOp("(")) {
      const parsed = this.parseCallArguments();
      args = parsed.args;
      kwargs = parsed.kwargs;
    } else if (this.canStartCommandArgument()) {
      const parsed = this.parseCommandArguments();
      args = parsed.args;
      kwargs = parsed.kwargs;
    }
    return this.node("yield", token, { args, kwargs });
  }
  parseSuper() {
    const token = this.advance();
    let args = null;
    let kwargs = [];
    let blockPass = null;
    if (this.isOp("(")) {
      const parsed = this.parseCallArguments();
      args = parsed.args;
      kwargs = parsed.kwargs;
      blockPass = parsed.blockPass;
    } else if (this.canStartCommandArgument()) {
      const parsed = this.parseCommandArguments();
      args = parsed.args;
      kwargs = parsed.kwargs;
      blockPass = parsed.blockPass;
    }
    let call = this.node("superCall", token, { args, kwargs, blockPass });
    call = this.maybeAttachBlock(call);
    return call;
  }
  parseDefined() {
    const token = this.advance();
    let expr;
    if (this.isOp("(")) {
      this.advance();
      this.skipNewlines();
      expr = this.parseAssignment();
      this.skipNewlines();
      this.expectOp(")");
    } else {
      expr = this.parseTernaryOrRange();
    }
    return this.node("defined", token, { expr });
  }
  parseArrayLiteral() {
    const token = this.expectOp("[");
    const elements = [];
    this.skipNewlines();
    while (!this.isOp("]")) {
      if (this.isOp("*")) {
        const star = this.advance();
        elements.push({ kind: "splat", expr: this.parseAssignmentBarrier(), line: star.line });
      } else {
        const expr = this.parseAssignmentBarrier();
        if (this.isOp("=>")) {
          this.advance();
          const value = this.parseAssignmentBarrier();
          const pairs = [{ kind: "pair", key: expr, value }];
          while (this.matchOp(",")) {
            this.skipNewlines();
            if (this.isOp("]")) {
              break;
            }
            const key = this.parseAssignmentBarrier();
            this.expectOp("=>");
            const itemValue = this.parseAssignmentBarrier();
            pairs.push({ kind: "pair", key, value: itemValue });
          }
          elements.push({ kind: "value", expr: this.node("hashLiteral", token, { pairs }) });
          break;
        }
        if (expr.type === "call" && expr.bare && this.isOp(":")) {
          this.advance();
          const value = this.parseAssignmentBarrier();
          const key = this.node("symbol", token, { parts: [{ kind: "text", value: expr.name }] });
          const pairs = [{ kind: "pair", key, value }];
          while (this.isOp(",")) {
            const lookahead = this.peek();
            const after = this.peek(2);
            if (lookahead.type === "ident" && after.type === "op" && after.value === ":") {
              this.advance();
              const label = this.advance();
              this.advance();
              const itemValue = this.parseAssignmentBarrier();
              const itemKey = this.node("symbol", label, { parts: [{ kind: "text", value: label.value }] });
              pairs.push({ kind: "pair", key: itemKey, value: itemValue });
            } else {
              break;
            }
          }
          elements.push({ kind: "value", expr: this.node("hashLiteral", token, { pairs }) });
        } else {
          elements.push({ kind: "value", expr });
        }
      }
      this.skipNewlines();
      if (this.matchOp(",")) {
        this.skipNewlines();
        continue;
      }
      break;
    }
    this.skipNewlines();
    this.expectOp("]");
    return this.node("arrayLiteral", token, { elements });
  }
  parseHashLiteral() {
    const token = this.expectOp("{");
    const pairs = [];
    this.skipNewlines();
    while (!this.isOp("}")) {
      if (this.isOp("**")) {
        this.advance();
        pairs.push({ kind: "splat", expr: this.parseAssignmentBarrier() });
      } else {
        const current = this.current();
        const after = this.peek();
        if ((current.type === "ident" || current.type === "keyword") && after.type === "op" && after.value === ":") {
          this.advance();
          this.advance();
          let value;
          if (this.isOp(",") || this.isOp("}")) {
            value = this.node("localVar", current, { name: current.value });
          } else {
            value = this.parseAssignmentBarrier();
          }
          const key = this.node("symbol", current, { parts: [{ kind: "text", value: current.value }] });
          pairs.push({ kind: "pair", key, value });
        } else if (current.type === "string" && after.type === "op" && after.value === ":") {
          const name = this.plainString(current);
          if (name === null) {
            throw this.error("dynamic hash label is not supported", current);
          }
          this.advance();
          this.advance();
          const value = this.parseAssignmentBarrier();
          const key = this.node("symbol", current, { parts: [{ kind: "text", value: name }] });
          pairs.push({ kind: "pair", key, value });
        } else {
          const key = this.parseAssignmentBarrier();
          if (this.isOp("=>")) {
            this.advance();
            const value = this.parseAssignmentBarrier();
            pairs.push({ kind: "pair", key, value });
          } else if (key.type === "call" && key.bare && this.isOp(":")) {
            this.advance();
            const value = this.parseAssignmentBarrier();
            const symbolKey = this.node("symbol", current, { parts: [{ kind: "text", value: key.name }] });
            pairs.push({ kind: "pair", key: symbolKey, value });
          } else {
            throw this.error("expected '=>' in hash literal", this.current());
          }
        }
      }
      this.skipNewlines();
      if (this.matchOp(",")) {
        this.skipNewlines();
        continue;
      }
      break;
    }
    this.skipNewlines();
    this.expectOp("}");
    return this.node("hashLiteral", token, { pairs });
  }
  parseLambdaLiteral() {
    const token = this.expectOp("->");
    let params = emptyParams();
    if (this.isOp("(")) {
      this.advance();
      this.skipNewlines();
      if (!this.isOp(")")) {
        params = this.parseParameterList(")");
      }
      this.skipNewlines();
      this.expectOp(")");
    }
    this.pushScope(this.paramNames(params));
    let body;
    if (this.isOp("{")) {
      this.advance();
      body = this.parseStatements(new Set());
      this.skipNewlines();
      this.expectOp("}");
    } else if (this.isKeyword("do")) {
      this.advance();
      body = this.parseStatements(new Set(["end"]));
      this.expectKeyword("end");
    } else {
      throw this.error("expected block after ->", this.current());
    }
    this.popScope();
    return this.node("lambda", token, { params, body });
  }
  parseConditionBody(endKeywords) {
    if (this.isKeyword("then")) {
      this.advance();
    }
    if (this.isOp(";")) {
      this.advance();
    }
    this.skipSeparators();
    return this.parseStatements(endKeywords);
  }
  parseIf(isUnless) {
    const token = this.advance();
    const condition = this.parseAssignment();
    const thenBody = this.parseConditionBody(new Set(["elsif", "else", "end"]));
    const elsifClauses = [];
    while (this.isKeyword("elsif")) {
      const elsifToken = this.advance();
      const elsifCondition = this.parseAssignment();
      const elsifBody = this.parseConditionBody(new Set(["elsif", "else", "end"]));
      elsifClauses.push({ condition: elsifCondition, body: elsifBody, line: elsifToken.line });
    }
    let elseBody = null;
    if (this.isKeyword("else")) {
      this.advance();
      elseBody = this.parseConditionBody(new Set(["end"]));
    }
    this.expectKeyword("end");
    return this.node(isUnless ? "unless" : "if", token, {
      condition,
      thenBody,
      elsifClauses,
      elseBody,
    });
  }
  parseWhile(isUntil) {
    const token = this.advance();
    const condition = this.parseAssignment();
    if (this.isKeyword("do")) {
      this.advance();
    }
    const body = this.parseConditionBody(new Set(["end"]));
    this.expectKeyword("end");
    return this.node(isUntil ? "until" : "while", token, { condition, body, post: false });
  }
  parseFor() {
    const token = this.advance();
    const variables = [];
    while (true) {
      const nameToken = this.current();
      if (nameToken.type !== "ident") {
        throw this.error("expected variable in for loop", nameToken);
      }
      this.advance();
      this.declareLocal(nameToken.value);
      variables.push(nameToken.value);
      if (!this.matchOp(",")) {
        break;
      }
    }
    this.expectKeyword("in");
    const collection = this.parseAssignment();
    if (this.isKeyword("do")) {
      this.advance();
    }
    const body = this.parseConditionBody(new Set(["end"]));
    this.expectKeyword("end");
    return this.node("for", token, { variables, collection, body });
  }
  parseCase() {
    const token = this.advance();
    let subject = null;
    if (!this.current().type || this.current().type !== "nl") {
      if (!this.isKeyword("when")) {
        subject = this.parseAssignment();
      }
    }
    this.skipSeparators();
    const clauses = [];
    while (this.isKeyword("in")) {
      const inToken = this.advance();
      const pattern = this.parsePattern();
      let guard = null;
      let guardUnless = false;
      if (this.isKeyword("if") || this.isKeyword("unless")) {
        guardUnless = this.current().value === "unless";
        this.advance();
        guard = this.parseAssignment();
      }
      const body = this.parseConditionBody(new Set(["when", "in", "else", "end"]));
      clauses.push({ pattern, guard, guardUnless, body, line: inToken.line });
    }
    while (this.isKeyword("when")) {
      const whenToken = this.advance();
      const values = [];
      while (true) {
        if (this.isOp("*")) {
          const star = this.advance();
          values.push({ kind: "splat", expr: this.parseAssignmentBarrier(), line: star.line });
        } else {
          values.push({ kind: "value", expr: this.parseAssignmentBarrier() });
        }
        if (!this.matchOp(",")) {
          break;
        }
        this.skipNewlines();
      }
      const body = this.parseConditionBody(new Set(["when", "in", "else", "end"]));
      clauses.push({ values, body, line: whenToken.line });
    }
    let elseBody = null;
    if (this.isKeyword("else")) {
      this.advance();
      elseBody = this.parseConditionBody(new Set(["end"]));
    }
    this.expectKeyword("end");
    return this.node("case", token, { subject, clauses, elseBody });
  }

  looksLikePatternStart(token) {
    if (token.type === "ident" || token.type === "const") return true;
    if (token.type === "op" && ["[", "{", "(", "^"].includes(token.value)) return true;
    return false;
  }
  parsePattern() {
    const first = this.parsePatternAtom();
    if (!this.isOp("|")) {
      return first;
    }
    const alternatives = [first];
    while (this.matchOp("|")) {
      alternatives.push(this.parsePatternAtom());
    }
    return { type: "patternAlt", line: first.line, column: first.column, alternatives };
  }
  parsePatternAtom() {
    const token = this.current();
    if (this.isOp("^")) {
      this.advance();
      if (this.isOp("(")) {
        this.advance();
        const expr = this.parseAssignment();
        this.expectOp(")");
        return this.node("patternPin", token, { expr });
      }
      const nameToken = this.current();
      if (nameToken.type !== "ident") {
        throw this.error("expected variable after ^ in pattern", nameToken);
      }
      this.advance();
      return this.node("patternPin", token, {
        expr: this.node("localVar", nameToken, { name: nameToken.value }),
      });
    }
    if (this.isOp("[")) {
      this.advance();
      const elements = [];
      let rest = null;
      this.skipNewlines();
      while (!this.isOp("]")) {
        if (this.isOp("*")) {
          this.advance();
          if (this.current().type === "ident") {
            const name = this.advance().value;
            this.declareLocal(name);
            rest = name;
          } else {
            rest = "*";
          }
        } else if (this.isOp("...")) {
          this.advance();
          rest = "...";
        } else {
          elements.push(this.parsePattern());
        }
        this.skipNewlines();
        if (!this.matchOp(",")) break;
        this.skipNewlines();
      }
      this.skipNewlines();
      this.expectOp("]");
      return this.node("patternArray", token, { elements, rest });
    }
    if (this.isOp("{")) {
      this.advance();
      const pairs = [];
      let rest = null;
      this.skipNewlines();
      while (!this.isOp("}")) {
        if (this.isOp("**")) {
          this.advance();
          if (this.isKeyword("nil")) {
            this.advance();
            rest = "**nil";
          } else if (this.current().type === "ident") {
            const name = this.advance().value;
            this.declareLocal(name);
            rest = name;
          } else {
            rest = "**";
          }
        } else {
          const keyToken = this.current();
          if (keyToken.type !== "ident" && keyToken.type !== "keyword") {
            throw this.error("expected hash key in pattern", keyToken);
          }
          this.advance();
          this.expectOp(":");
          let valuePattern;
          if (this.isOp(",") || this.isOp("}")) {
            this.declareLocal(keyToken.value);
            valuePattern = this.node("patternBinding", keyToken, { name: keyToken.value });
          } else {
            valuePattern = this.parsePattern();
          }
          pairs.push({ key: keyToken.value, pattern: valuePattern });
        }
        this.skipNewlines();
        if (!this.matchOp(",")) break;
        this.skipNewlines();
      }
      this.skipNewlines();
      this.expectOp("}");
      return this.node("patternHash", token, { pairs, rest });
    }
    if (this.isOp("(")) {
      this.advance();
      const inner = this.parsePattern();
      this.expectOp(")");
      return inner;
    }
    if (token.type === "ident") {
      this.advance();
      if (token.value === "_") {
        return this.node("patternWildcard", token, {});
      }
      this.declareLocal(token.value);
      return this.node("patternBinding", token, { name: token.value });
    }
    if (token.type === "const") {
      const classExpr = this.parseConstantPath();
      if (this.isOp("[") || this.isOp("(")) {
        const closer = this.isOp("[") ? "]" : ")";
        this.advance();
        const elements = [];
        let hashPattern = null;
        this.skipNewlines();
        while (!this.isOp(closer)) {
          const current = this.current();
          const after = this.peek();
          if (current.type === "ident" && after.type === "op" && after.value === ":") {
            const pairs = [];
            while (true) {
              const keyToken = this.advance();
              this.advance();
              let valuePattern;
              if (this.isOp(",") || this.isOp(closer)) {
                this.declareLocal(keyToken.value);
                valuePattern = this.node("patternBinding", keyToken, { name: keyToken.value });
              } else {
                valuePattern = this.parsePattern();
              }
              pairs.push({ key: keyToken.value, pattern: valuePattern });
              if (!this.matchOp(",")) break;
              if (!(this.current().type === "ident" && this.peek().type === "op" && this.peek().value === ":")) break;
            }
            hashPattern = this.node("patternHash", token, { pairs, rest: null });
            break;
          }
          elements.push(this.parsePattern());
          this.skipNewlines();
          if (!this.matchOp(",")) break;
          this.skipNewlines();
        }
        this.skipNewlines();
        this.expectOp(closer);
        return this.node("patternClass", token, { classExpr, elements, hashPattern });
      }
      return this.node("patternValue", token, { expr: classExpr });
    }
    const expr = this.parseTernaryOrRange();
    return this.node("patternValue", token, { expr });
  }
  parseBegin() {
    const token = this.advance();
    this.skipSeparators();
    const body = this.parseStatements(new Set(["rescue", "else", "ensure", "end"]));
    const rescues = [];
    while (this.isKeyword("rescue")) {
      rescues.push(this.parseRescueClause());
    }
    let elseBody = null;
    if (this.isKeyword("else")) {
      this.advance();
      elseBody = this.parseConditionBody(new Set(["ensure", "end"]));
    }
    let ensureBody = null;
    if (this.isKeyword("ensure")) {
      this.advance();
      ensureBody = this.parseConditionBody(new Set(["end"]));
    }
    this.expectKeyword("end");
    if (rescues.length === 0 && !elseBody && !ensureBody) {
      return this.node("beginExpr", token, { body });
    }
    return this.node("beginRescue", token, { body, rescues, elseBody, ensureBody });
  }
  parseRescueClause() {
    const token = this.expectKeyword("rescue");
    const classes = [];
    let variable = null;
    if (!this.current().type || this.current().type !== "nl") {
      if (!this.isKeyword("then") && !this.isOp("=>")) {
        while (true) {
          if (this.isOp("*")) {
            const star = this.advance();
            classes.push({ kind: "splat", expr: this.parseTernaryOrRange(), line: star.line });
          } else {
            classes.push({ kind: "value", expr: this.parseTernaryOrRange() });
          }
          if (!this.matchOp(",")) {
            break;
          }
        }
      }
    }
    if (this.isOp("=>")) {
      this.advance();
      const nameToken = this.current();
      if (nameToken.type === "ident") {
        this.advance();
        this.declareLocal(nameToken.value);
        variable = nameToken.value;
      } else if (nameToken.type === "ivar" || nameToken.type === "gvar") {
        this.advance();
        variable = nameToken.value;
      } else {
        throw this.error("expected variable after rescue =>", nameToken);
      }
    }
    const body = this.parseConditionBody(new Set(["rescue", "else", "ensure", "end"]));
    return { classes, variable, body, line: token.line, column: token.column };
  }
  parseClass(isModule) {
    const token = this.advance();
    let singletonTarget = null;
    let namePath = null;
    let superclass = null;
    if (this.isOp("<<")) {
      this.advance();
      singletonTarget = this.parseTernaryOrRange();
    } else {
      namePath = this.parseConstantPath();
      if (!isModule && this.isOp("<")) {
        this.advance();
        superclass = this.parseTernaryOrRange();
      }
    }
    this.skipSeparators();
    this.pushScope();
    const body = this.parseStatements(new Set(["rescue", "else", "ensure", "end"]));
    const rescues = [];
    while (this.isKeyword("rescue")) {
      rescues.push(this.parseRescueClause());
    }
    let elseBody = null;
    if (this.isKeyword("else")) {
      this.advance();
      elseBody = this.parseConditionBody(new Set(["ensure", "end"]));
    }
    let ensureBody = null;
    if (this.isKeyword("ensure")) {
      this.advance();
      ensureBody = this.parseConditionBody(new Set(["end"]));
    }
    this.popScope();
    this.expectKeyword("end");
    return this.node(isModule ? "moduleDef" : "classDef", token, {
      namePath,
      superclass,
      singletonTarget,
      body,
      rescues,
      elseBody,
      ensureBody,
    });
  }
  parseConstantPath() {
    const token = this.current();
    let scope = null;
    if (this.isOp("::")) {
      this.advance();
      scope = "top";
    }
    const nameToken = this.current();
    if (nameToken.type !== "const") {
      throw this.error("expected constant name", nameToken);
    }
    this.advance();
    let path = this.node("const", nameToken, { name: nameToken.value, scope });
    while (this.isOp("::") && this.peek().type === "const") {
      const dots = this.advance();
      const part = this.advance();
      path = this.node("constPath", dots, { scope: path, name: part.value });
    }
    void token;
    return path;
  }
  parseDef() {
    const token = this.advance();
    let receiver = null;
    let name = null;
    const first = this.current();
    const afterFirst = this.peek();
    const receiverStart = ["ident", "const", "ivar", "gvar"].includes(first.type)
      || (first.type === "keyword" && first.value === "self")
      || (first.type === "op" && first.value === "(");
    if (receiverStart && afterFirst.type === "op" && afterFirst.value === ".") {
      if (first.type === "keyword") {
        this.advance();
        receiver = this.node("self", first, {});
      } else if (first.type === "op") {
        receiver = this.parsePrimary();
      } else {
        this.advance();
        if (first.type === "const") {
          receiver = this.node("const", first, { name: first.value, scope: null });
        } else if (first.type === "ivar") {
          receiver = this.node("ivar", first, { name: first.value });
        } else if (first.type === "gvar") {
          receiver = this.node("gvar", first, { name: first.value });
        } else if (this.isLocal(first.value)) {
          receiver = this.node("localVar", first, { name: first.value });
        } else {
          receiver = this.node("call", first, {
            receiver: null, name: first.value, args: [], kwargs: [],
            blockPass: null, explicitReceiver: false, bare: true,
          });
        }
      }
      this.expectOp(".");
      name = this.parseMethodName();
    } else {
      name = this.parseMethodName();
    }
    let params = emptyParams();
    let endlessBody = null;
    if (this.isOp("(")) {
      this.advance();
      this.skipNewlines();
      if (!this.isOp(")")) {
        params = this.parseParameterList(")");
      }
      this.skipNewlines();
      this.expectOp(")");
    } else if (this.current().type === "ident" || this.isOp("*") || this.isOp("**") || this.isOp("&")) {
      const previous = this.tokens[this.index - 1];
      if (this.current().line === previous.line) {
        params = this.parseParameterList(null);
      }
    }
    if (this.isOp("=") && !receiver) {
      const equals = this.current();
      const previous = this.tokens[this.index - 1];
      if (equals.line === previous.line && this.peek().type !== "nl") {
        this.advance();
        this.pushScope(this.paramNames(params));
        endlessBody = [this.node("return", token, {
          values: [{ kind: "value", expr: this.parseAssignment() }],
        })];
        this.popScope();
        return this.node("def", token, {
          receiver, name, params, body: endlessBody, rescues: [],
          elseBody: null, ensureBody: null, endless: true,
        });
      }
    }
    this.skipSeparators();
    this.pushScope(this.paramNames(params));
    this.inMethod += 1;
    const body = this.parseStatements(new Set(["rescue", "else", "ensure", "end"]));
    const rescues = [];
    while (this.isKeyword("rescue")) {
      rescues.push(this.parseRescueClause());
    }
    let elseBody = null;
    if (this.isKeyword("else")) {
      this.advance();
      elseBody = this.parseConditionBody(new Set(["ensure", "end"]));
    }
    let ensureBody = null;
    if (this.isKeyword("ensure")) {
      this.advance();
      ensureBody = this.parseConditionBody(new Set(["end"]));
    }
    this.inMethod -= 1;
    this.popScope();
    this.expectKeyword("end");
    return this.node("def", token, {
      receiver, name, params, body, rescues, elseBody, ensureBody, endless: false,
    });
  }
  parseMethodName() {
    const token = this.current();
    if (token.type === "ident" || token.type === "const" || token.type === "keyword") {
      this.advance();
      let name = token.value;
      if (this.isOp("=")) {
        const after = this.peek();
        if (after.type === "op" && after.value === "(") {
          name += this.advance().value;
        } else if (after.type === "ident" && after.line === token.line) {
          name += this.advance().value;
        }
      }
      return name;
    }
    if (token.type === "op") {
      const operators = ["<=>", "===", "==", "!=", "<=", ">=", "**", "<<", ">>", "=~", "!~", "+", "-", "*", "/", "%", "<", ">", "!", "~", "&", "|", "^", "`"];
      if (operators.includes(token.value)) {
        this.advance();
        return token.value;
      }
      if (token.value === "[") {
        this.advance();
        this.expectOp("]");
        if (this.isOp("=")) {
          this.advance();
          return "[]=";
        }
        return "[]";
      }
    }
    throw this.error(`expected method name but found ${this.describe(token)}`, token);
  }
}
export function parse(source, filename = "(pawruby)") {
  const parser = new Parser(source, filename);
  return parser.parseProgram();
}
