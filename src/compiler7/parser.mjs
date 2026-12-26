import { tokenize } from "./lexer.mjs";
import { node } from "./ast.mjs";
import { DiagnosticBag, ErrorCodes } from "./diagnostics.mjs";
import { tName, tVar, tFun, tTuple, tNullable, rowOf, emptyRow, parseTypeName } from "./types.mjs";
const BIN_PREC = {
  "|>": 1, "||": 2, "&&": 3, "==": 4, "!=": 4,
  "<": 5, ">": 5, "<=": 5, ">=": 5,
  "::": 6, "++": 6, "+": 7, "-": 7, "*": 8, "/": 8, "%": 8, "->": 0,
};
const RIGHT_ASSOC = new Set(["::", "->"]);
export class Parser {
  constructor(source, bag = new DiagnosticBag(source)) {
    this.source = source;
    this.bag = bag;
    this.tokens = tokenize(source, bag);
    this.i = 0;
  }
  peek(ahead = 0) {
    return this.tokens[Math.min(this.i + ahead, this.tokens.length - 1)];
  }
  cur() {
    return this.peek(0);
  }
  next() {
    const t = this.cur();
    if (this.i < this.tokens.length - 1) this.i++;
    return t;
  }
  atEof() {
    return this.cur().type === "eof";
  }
  isOp(v) {
    return this.cur().type === "op" && this.cur().value === v;
  }
  isKw(v) {
    return this.cur().type === "keyword" && this.cur().value === v;
  }
  isIdent(v = null) {
    return this.cur().type === "ident" && (v === null || this.cur().value === v);
  }
  acceptOp(v) {
    if (this.isOp(v)) { this.next(); return true; }
    return false;
  }
  acceptKw(v) {
    if (this.isKw(v)) { this.next(); return true; }
    return false;
  }
  expectOp(v) {
    if (this.acceptOp(v)) return true;
    this.error(`expected '${v}' but found ${this.cur().describe()}`);
    return false;
  }
  expectKw(v) {
    if (this.acceptKw(v)) return true;
    this.error(`expected '${v}' but found ${this.cur().describe()}`);
    return false;
  }
  error(message, pos = null, suggestion = null) {
    this.bag.error(message, pos ?? this.cur().pos, suggestion, ErrorCodes.Parse);
  }
  skipNewlines() {
    while (this.cur().type === "newline") this.next();
  }
  skipSeparators() {
    while (this.cur().type === "newline" || this.isOp(";")) this.next();
  }
  parseProgram() {
    const pos = this.cur().pos;
    const items = [];
    this.skipSeparators();
    while (!this.atEof()) {
      const before = this.i;
      const item = this.parseTopLevel();
      if (item) items.push(item);
      this.skipSeparators();
      if (this.i === before) {
        this.error(`unexpected ${this.cur().describe()}`);
        this.next();
      }
    }
    return node("Program", { items }, pos);
  }
  parseTopLevel() {
    return this.parseStatement(true);
  }
  parseModifiers() {
    const mods = new Set();
    for (;;) {
      this.skipNewlines();
      if (this.isOp("@")) {
        this.next();
        if (this.isIdent()) this.next();
        if (this.isOp("(")) this.skipBalanced("(", ")");
        continue;
      }
      if (this.cur().type === "keyword" && ["sealed", "case", "abstract", "final", "lazy", "private", "protected", "override"].includes(this.cur().value)) {
        mods.add(this.next().value);
        continue;
      }
      break;
    }
    return mods;
  }
  skipBalanced(open, close) {
    let depth = 0;
    while (!this.atEof()) {
      if (this.isOp(open)) depth++;
      if (this.isOp(close)) {
        depth--;
        this.next();
        if (depth === 0) return;
        continue;
      }
      this.next();
    }
  }
  parseStatement(topLevel = false) {
    this.skipSeparators();
    const mods = this.parseModifiers();
    const pos = this.cur().pos;
    if (this.isKw("import")) return this.parseImport();
    if (this.isKw("effect")) return this.parseEffectDecl(mods);
    if (this.isKw("class")) return this.parseClassDecl(mods);
    if (this.isKw("trait")) return this.parseTraitDecl(mods);
    if (this.isKw("object")) return this.parseObjectDecl(mods);
    if (this.isKw("val") || this.isKw("var")) return this.parseValVar(mods);
    if (this.isKw("def")) return this.parseDefDecl(mods);
    if (this.isKw("type")) return this.parseTypeAlias();
    if (mods.size > 0) this.error(`modifiers ${[...mods].join(" ")} not allowed here`, pos);
    return this.parseExpression();
  }
  parseImport() {
    const pos = this.cur().pos;
    this.expectKw("import");
    this.skipNewlines();
    const path = [];
    let wildcard = false;
    let names = null;
    if (this.isIdent() || this.cur().type === "keyword") path.push(this.next().value);
    while (this.isOp(".")) {
      this.next();
      if (this.isOp("_")) {
        this.next();
        wildcard = true;
        break;
      }
      if (this.isOp("{")) {
        this.next();
        names = [];
        this.skipNewlines();
        while (!this.isOp("}") && !this.atEof()) {
          if (this.isIdent()) names.push(this.next().value);
          else if (this.isOp("_")) { this.next(); wildcard = true; }
          else this.next();
          this.skipNewlines();
          this.acceptOp(",");
          this.skipNewlines();
        }
        this.expectOp("}");
        break;
      }
      if (this.isIdent() || this.cur().type === "keyword") path.push(this.next().value);
      else break;
    }
    return node("ImportDecl", { path, wildcard, names }, pos);
  }
  parseTypeParams() {
    const params = [];
    if (!this.isOp("[")) return params;
    this.next();
    this.skipNewlines();
    while (!this.isOp("]") && !this.atEof()) {
      if (this.isOp("+") || this.isOp("-")) this.next();
      if (this.isIdent()) params.push(this.next().value);
      else { this.error("expected type parameter name"); this.next(); }
      if (this.isOp("<:") || this.isOp(">:")) {
        this.next();
        this.parseType();
      }
      this.skipNewlines();
      if (!this.acceptOp(",")) break;
      this.skipNewlines();
    }
    this.expectOp("]");
    return params;
  }
  parseTypeArgs() {
    const args = [];
    if (!this.isOp("[")) return args;
    this.next();
    this.skipNewlines();
    while (!this.isOp("]") && !this.atEof()) {
      args.push(this.parseType());
      this.skipNewlines();
      if (!this.acceptOp(",")) break;
      this.skipNewlines();
    }
    this.expectOp("]");
    return args;
  }
  parseEffectRow() {
    if (!this.isOp("!")) return null;
    this.next();
    const effects = [];
    let rowVar = null;
    if (this.acceptOp("{")) {
      this.skipNewlines();
      while (!this.isOp("}") && !this.atEof()) {
        if (this.isOp("..")) {
          this.next();
          if (this.isIdent()) rowVar = this.next().value;
        } else if (this.isIdent()) {
          const name = this.next().value;
          if (/^[a-z]/.test(name)) rowVar = name;
          else effects.push(name);
          if (this.isOp("[")) this.parseTypeArgs();
        } else if (this.isOp("|")) {
          this.next();
          if (this.isIdent()) rowVar = this.next().value;
        } else {
          this.next();
        }
        this.skipNewlines();
        this.acceptOp(",");
        this.skipNewlines();
      }
      this.expectOp("}");
    } else if (this.isIdent()) {
      effects.push(this.next().value);
      while (this.acceptOp(",")) {
        if (this.isIdent()) effects.push(this.next().value);
      }
    }
    return rowOf(effects, rowVar);
  }
  parseType() {
    this.skipNewlines();
    let result = this.parseTypeAtom();
    if (this.isOp("?")) {
      this.next();
      result = tNullable(result);
    }
    if (this.isOp("=>")) {
      this.next();
      const ret = this.parseType();
      const row = this.parseEffectRow() ?? emptyRow();
      const params = result.kind === "tuple" ? result.items : [result];
      result = tFun(params, ret, row);
    }
    return result;
  }
  parseTypeAtom() {
    const pos = this.cur().pos;
    if (this.isOp("(")) {
      this.next();
      this.skipNewlines();
      if (this.acceptOp(")")) return tName("Unit");
      const first = this.parseType();
      if (this.acceptOp(",")) {
        const items = [first];
        this.skipNewlines();
        while (!this.isOp(")") && !this.atEof()) {
          items.push(this.parseType());
          this.skipNewlines();
          if (!this.acceptOp(",")) break;
          this.skipNewlines();
        }
        this.expectOp(")");
        return tTuple(items);
      }
      this.expectOp(")");
      return first;
    }
    if (this.isIdent()) {
      let name = this.next().value;
      let nullable = false;
      if (name.endsWith("?")) {
        nullable = true;
        name = name.slice(0, -1);
      }
      while (this.isOp(".")) {
        const save = this.i;
        this.next();
        if (this.isIdent() && /^[A-Z]/.test(this.cur().value)) {
          name = this.next().value;
        } else {
          this.i = save;
          break;
        }
      }
      const args = this.isOp("[") ? this.parseTypeArgs() : [];
      let t = args.length ? tName(name, args) : parseTypeName(name);
      if (nullable) t = tNullable(t);
      return t;
    }
    this.error(`expected a type but found ${this.cur().describe()}`, pos, "types start with a capital letter, e.g. Int, String, List[Int]");
    if (!this.atEof()) this.next();
    return tName("Any");
  }
  parseParams(allowFieldKinds = false) {
    const params = [];
    if (!this.isOp("(")) return params;
    this.next();
    this.skipNewlines();
    while (!this.isOp(")") && !this.atEof()) {
      const pos = this.cur().pos;
      let fieldKind = null;
      if (allowFieldKinds && (this.isKw("val") || this.isKw("var"))) fieldKind = this.next().value;
      if (this.isKw("private") || this.isKw("override")) this.next();
      let name = "_";
      if (this.isIdent()) name = this.next().value;
      else if (this.isOp("_")) { this.next(); name = "_"; }
      else this.error("expected parameter name");
      let type = null;
      if (this.acceptOp(":")) type = this.parseType();
      let isVarargs = false;
      if (this.isOp("*")) { this.next(); isVarargs = true; }
      let defaultValue = null;
      if (this.isOp("=")) {
        this.next();
        this.skipNewlines();
        defaultValue = this.parseExpression();
      }
      params.push({ name, type, defaultValue, fieldKind, isVarargs, pos });
      this.skipNewlines();
      if (!this.acceptOp(",")) break;
      this.skipNewlines();
    }
    this.expectOp(")");
    return params;
  }
  parseParents() {
    const parents = [];
    if (this.acceptKw("extends")) {
      this.skipNewlines();
      parents.push(this.parseTypeAtom());
      if (this.isOp("(")) this.skipBalanced("(", ")");
      while (this.acceptKw("with")) {
        this.skipNewlines();
        parents.push(this.parseTypeAtom());
        if (this.isOp("(")) this.skipBalanced("(", ")");
      }
    }
    return parents;
  }
  parseClassBody() {
    const members = [];
    this.skipNewlines();
    if (!this.isOp("{")) return members;
    this.next();
    this.skipSeparators();
    while (!this.isOp("}") && !this.atEof()) {
      const before = this.i;
      const member = this.parseStatement(false);
      if (member) members.push(member);
      this.skipSeparators();
      if (this.i === before) this.next();
    }
    this.expectOp("}");
    return members;
  }
  parseClassDecl(mods) {
    const pos = this.cur().pos;
    this.expectKw("class");
    this.skipNewlines();
    const name = this.isIdent() ? this.next().value : "?";
    const typeParams = this.parseTypeParams();
    const params = this.parseParams(true);
    const parents = this.parseParents();
    const members = this.parseClassBody();
    return node("ClassDecl", {
      name, typeParams, params, parents, members,
      isCase: mods.has("case"), isSealed: mods.has("sealed"), isAbstract: mods.has("abstract"),
    }, pos);
  }
  parseTraitDecl(mods) {
    const pos = this.cur().pos;
    this.expectKw("trait");
    this.skipNewlines();
    const name = this.isIdent() ? this.next().value : "?";
    const typeParams = this.parseTypeParams();
    const parents = this.parseParents();
    const members = this.parseClassBody();
    return node("TraitDecl", { name, typeParams, parents, members, isSealed: mods.has("sealed") }, pos);
  }
  parseObjectDecl(mods) {
    const pos = this.cur().pos;
    this.expectKw("object");
    this.skipNewlines();
    const name = this.isIdent() ? this.next().value : "?";
    const parents = this.parseParents();
    const members = this.parseClassBody();
    return node("ObjectDecl", { name, parents, members, isCase: mods.has("case") }, pos);
  }
  parseEffectDecl(mods) {
    const pos = this.cur().pos;
    this.expectKw("effect");
    this.skipNewlines();
    const name = this.isIdent() ? this.next().value : "?";
    const typeParams = this.parseTypeParams();
    const ops = [];
    this.skipNewlines();
    if (this.acceptOp("{")) {
      this.skipSeparators();
      while (!this.isOp("}") && !this.atEof()) {
        if (this.isKw("def")) {
          const decl = this.parseDefDecl(new Set());
          ops.push({ name: decl.name, params: decl.params, returnType: decl.returnType, typeParams: decl.typeParams, pos: decl.pos });
        } else {
          this.error("effect body may only contain def operation signatures");
          this.next();
        }
        this.skipSeparators();
      }
      this.expectOp("}");
    }
    return node("EffectDecl", { name, typeParams, ops }, pos);
  }
  parseTypeAlias() {
    const pos = this.cur().pos;
    this.expectKw("type");
    this.skipNewlines();
    const name = this.isIdent() ? this.next().value : "?";
    const typeParams = this.parseTypeParams();
    let target = null;
    if (this.acceptOp("=")) target = this.parseType();
    return node("TypeAlias", { name, typeParams, target }, pos);
  }
  parseValVar(mods) {
    const pos = this.cur().pos;
    const kindTok = this.next().value;
    this.skipNewlines();
    let name = null;
    let pattern = null;
    if (this.isOp("(")) {
      pattern = this.parsePattern();
    } else if (this.isIdent()) {
      name = this.next().value;
    } else {
      this.error(`expected a name after ${kindTok}`);
    }
    let type = null;
    if (this.acceptOp(":")) type = this.parseType();
    let init = null;
    if (this.isOp("=")) {
      this.next();
      this.skipNewlines();
      init = this.parseExpression();
    } else if (kindTok === "val" && !mods.has("abstract")) {
      this.error(`val ${name ?? ""} needs an initializer`, pos, "write val x = ... or declare it abstract in a trait");
    }
    return node(kindTok === "val" ? "ValDecl" : "VarDecl", {
      name, pattern, type, init, isLazy: mods.has("lazy"), isAbstract: init === null,
    }, pos);
  }
  parseDefDecl(mods) {
    const pos = this.cur().pos;
    this.expectKw("def");
    this.skipNewlines();
    let name = "?";
    if (this.isIdent()) name = this.next().value;
    else if (this.cur().type === "op") name = this.next().value;
    else this.error("expected method name after def");
    const typeParams = this.parseTypeParams();
    let params = [];
    if (this.isOp("(")) params = this.parseParams(false);
    while (this.isOp("(") && params.length >= 0) {
      const extra = this.parseParams(false);
      params = params.concat(extra.map((p) => ({ ...p, curried: true })));
      if (!this.isOp("(")) break;
    }
    let returnType = null;
    if (this.acceptOp(":")) returnType = this.parseType();
    const effects = this.parseEffectRow();
    let body = null;
    this.skipNewlines();
    if (this.isOp("=")) {
      this.next();
      this.skipNewlines();
      body = this.parseExpression();
    } else if (this.isOp("{")) {
      body = this.parseBlock();
    }
    return node("DefDecl", {
      name, typeParams, params, returnType, effects, body,
      isAbstract: body === null, isOverride: mods.has("override"),
    }, pos);
  }
  parseBlock() {
    const pos = this.cur().pos;
    this.expectOp("{");
    const items = [];
    this.skipSeparators();
    while (!this.isOp("}") && !this.atEof()) {
      const before = this.i;
      const item = this.parseStatement(false);
      if (item) items.push(item);
      this.skipSeparators();
      if (this.i === before) {
        this.error(`unexpected ${this.cur().describe()} in block`);
        this.next();
      }
    }
    this.expectOp("}");
    return node("Block", { items }, pos);
  }
  parseExpression() {
    return this.parseAssign();
  }
  parseAssign() {
    const pos = this.cur().pos;
    const left = this.parseLambdaOrBinary(0);
    if (this.isOp("=") || this.isOp("+=") || this.isOp("-=") || this.isOp("*=") || this.isOp("/=")) {
      const op = this.next().value;
      this.skipNewlines();
      const value = this.parseExpression();
      if (op === "=") return node("Assign", { target: left, value }, pos);
      const binOp = op[0];
      const combined = node("Binary", { op: binOp, left, right: value }, pos);
      return node("Assign", { target: left, value: combined }, pos);
    }
    return left;
  }
  tryParseLambdaParams() {
    const save = this.i;
    const saveBagLen = this.bag.items.length;
    if (this.isIdent()) {
      const nameTok = this.next();
      if (this.isOp("=>")) {
        this.next();
        return [{ name: nameTok.value, type: null, pos: nameTok.pos }];
      }
      this.i = save;
      return null;
    }
    if (this.isOp("(")) {
      const params = this.parseParams(false);
      if (this.isOp("=>")) {
        this.next();
        return params;
      }
      this.i = save;
      this.bag.items.length = saveBagLen;
      return null;
    }
    return null;
  }
  parseLambdaOrBinary(minPrec) {
    if (minPrec === 0) {
      const pos = this.cur().pos;
      const lambdaParams = this.tryParseLambdaParams();
      if (lambdaParams) {
        this.skipNewlines();
        const body = this.parseExpression();
        return node("Lambda", { params: lambdaParams, body }, pos);
      }
    }
    return this.parseBinary(minPrec);
  }
  parseBinary(minPrec) {
    let left = this.parseUnary();
    for (;;) {
      const save = this.i;
      let skippedNewline = false;
      if (this.cur().type === "newline") {
        const after = this.peek(1);
        if (after.type === "op" && after.value in BIN_PREC && after.value !== "-") {
          this.next();
          skippedNewline = true;
        }
      }
      if (this.isKw("match")) {
        left = this.parseMatch(left);
        continue;
      }
      const tok = this.cur();
      if (tok.type !== "op" || !(tok.value in BIN_PREC)) {
        if (skippedNewline) this.i = save;
        break;
      }
      const prec = BIN_PREC[tok.value];
      if (prec < minPrec) {
        if (skippedNewline) this.i = save;
        break;
      }
      const op = this.next().value;
      this.skipNewlines();
      const nextMin = RIGHT_ASSOC.has(op) ? prec : prec + 1;
      const right = this.parseLambdaOrBinary(nextMin);
      left = node("Binary", { op, left, right }, tok.pos);
    }
    return left;
  }
  parseUnary() {
    const pos = this.cur().pos;
    if (this.isOp("-") || this.isOp("!") || this.isOp("+") || this.isOp("~")) {
      const op = this.next().value;
      const expr = this.parseUnary();
      return node("Unary", { op, expr }, pos);
    }
    return this.parsePostfix(this.parsePrimary());
  }
  parsePostfix(expr) {
    for (;;) {
      const save = this.i;
      if (this.cur().type === "newline" && this.peek(1).type === "op" && this.peek(1).value === ".") {
        this.next();
      }
      if (this.isOp(".")) {
        const pos = this.cur().pos;
        this.next();
        let name = null;
        if (this.isIdent()) name = this.next().value;
        else if (this.cur().type === "int") name = "_" + this.next().value;
        else if (this.cur().type === "keyword") name = this.next().value;
        else {
          this.error("expected member name after '.'");
          break;
        }
        expr = node("Select", { target: expr, name }, pos);
        expr = this.parseCallSuffix(expr);
        continue;
      }
      if (this.isOp("[")) {
        const save2 = this.i;
        const args = this.parseTypeArgs();
        if (this.isOp("(")) {
          expr = node("ApplyType", { target: expr, typeArgs: args }, expr.pos);
          expr = this.parseCallSuffix(expr);
          continue;
        }
        this.i = save2;
        break;
      }
      if (this.isOp("(")) {
        expr = this.parseCallSuffix(expr);
        continue;
      }
      if (this.isOp("{") && expr.kind === "Select") {
        const block = this.parseBlock();
        expr = node("Call", { callee: expr, args: [{ name: null, value: block }], typeArgs: [] }, expr.pos);
        continue;
      }
      if (this.i !== save && this.cur().type === "newline") this.i = save;
      break;
    }
    return expr;
  }
  parseCallSuffix(callee) {
    if (!this.isOp("(")) return callee;
    const pos = this.cur().pos;
    this.next();
    const args = [];
    this.skipNewlines();
    while (!this.isOp(")") && !this.atEof()) {
      let argName = null;
      const save = this.i;
      if (this.isIdent() && this.peek(1).type === "op" && this.peek(1).value === "=") {
        argName = this.next().value;
        this.next();
        this.skipNewlines();
      } else {
        this.i = save;
      }
      const value = this.parseExpression();
      args.push({ name: argName, value });
      this.skipNewlines();
      if (!this.acceptOp(",")) break;
      this.skipNewlines();
    }
    this.expectOp(")");
    let typeArgs = [];
    if (callee.kind === "ApplyType") {
      typeArgs = callee.typeArgs;
      callee = callee.target;
    }
    return node("Call", { callee, args, typeArgs }, pos);
  }
  parseMatch(scrutinee) {
    const pos = this.cur().pos;
    this.expectKw("match");
    this.skipNewlines();
    const cases = [];
    this.expectOp("{");
    this.skipSeparators();
    while (!this.isOp("}") && !this.atEof()) {
      if (!this.acceptKw("case")) {
        this.error("expected 'case' in match");
        this.next();
        continue;
      }
      const casePos = this.cur().pos;
      this.skipNewlines();
      const pattern = this.parsePattern();
      let guard = null;
      this.skipNewlines();
      if (this.acceptKw("if")) {
        this.skipNewlines();
        guard = this.parseExpression();
      }
      this.skipNewlines();
      this.expectOp("=>");
      this.skipNewlines();
      const body = this.parseExpression();
      cases.push(node("CaseClause", { pattern, guard, body }, casePos));
      this.skipSeparators();
    }
    this.expectOp("}");
    return node("Match", { scrutinee, cases }, pos);
  }
  parsePattern() {
    let left = this.parsePatternAtom();
    if (this.isOp("::")) {
      const pos = this.cur().pos;
      this.next();
      const tail = this.parsePattern();
      left = node("PatternCons", { head: left, tail }, pos);
    }
    if (this.isOp("|")) {
      const options = [left];
      while (this.acceptOp("|")) options.push(this.parsePatternAtom());
      return node("PatternAlt", { options }, left.pos);
    }
    return left;
  }
  parsePatternAtom() {
    const pos = this.cur().pos;
    const tok = this.cur();
    if (tok.type === "int") { this.next(); return node("PatternLit", { value: tok.value }, pos); }
    if (tok.type === "double") { this.next(); return node("PatternLit", { value: tok.value }, pos); }
    if (tok.type === "string") { this.next(); return node("PatternLit", { value: tok.value }, pos); }
    if (tok.type === "char") { this.next(); return node("PatternLit", { value: tok.value }, pos); }
    if (this.isKw("true")) { this.next(); return node("PatternLit", { value: true }, pos); }
    if (this.isKw("false")) { this.next(); return node("PatternLit", { value: false }, pos); }
    if (this.isOp("-")) {
      this.next();
      const inner = this.parsePatternAtom();
      if (inner.kind === "PatternLit" && typeof inner.value === "number") inner.value = -inner.value;
      return inner;
    }
    if (this.isOp("_")) { this.next(); return node("PatternWildcard", {}, pos); }
    if (this.isOp("(")) {
      this.next();
      this.skipNewlines();
      if (this.acceptOp(")")) return node("PatternLit", { value: null, unit: true }, pos);
      const first = this.parsePattern();
      if (this.acceptOp(",")) {
        const items = [first];
        this.skipNewlines();
        while (!this.isOp(")") && !this.atEof()) {
          items.push(this.parsePattern());
          this.skipNewlines();
          if (!this.acceptOp(",")) break;
          this.skipNewlines();
        }
        this.expectOp(")");
        return node("PatternTuple", { items }, pos);
      }
      this.expectOp(")");
      return first;
    }
    if (this.isIdent()) {
      let name = this.next().value;
      while (this.isOp(".")) {
        const save = this.i;
        this.next();
        if (this.isIdent()) name = this.next().value;
        else { this.i = save; break; }
      }
      if (this.isOp(":")) {
        this.next();
        const type = this.parseTypeAtom();
        return node("PatternTyped", { name, type }, pos);
      }
      if (this.isOp("@")) {
        this.next();
        const inner = this.parsePatternAtom();
        return node("PatternTyped", { name, type: null, inner }, pos);
      }
      if (this.isOp("(")) {
        this.next();
        const args = [];
        this.skipNewlines();
        while (!this.isOp(")") && !this.atEof()) {
          args.push(this.parsePattern());
          this.skipNewlines();
          if (!this.acceptOp(",")) break;
          this.skipNewlines();
        }
        this.expectOp(")");
        return node("PatternCtor", { name, args }, pos);
      }
      if (name === "_") return node("PatternWildcard", {}, pos);
      if (/^[A-Z]/.test(name)) return node("PatternCtor", { name, args: [] }, pos);
      return node("PatternVar", { name }, pos);
    }
    this.error(`expected a pattern but found ${this.cur().describe()}`, pos);
    if (!this.atEof()) this.next();
    return node("PatternWildcard", {}, pos);
  }
  parseForComp() {
    const pos = this.cur().pos;
    this.expectKw("for");
    this.skipNewlines();
    const open = this.isOp("{") ? "}" : ")";
    if (this.isOp("(") || this.isOp("{")) this.next();
    else this.error("expected '(' or '{' after for");
    const generators = [];
    this.skipSeparators();
    while (!this.isOp(open) && !this.atEof()) {
      const gPos = this.cur().pos;
      if (this.acceptKw("if")) {
        this.skipNewlines();
        generators.push({ kind: "guard", expr: this.parseExpression(), pos: gPos });
      } else if (this.isIdent() || this.isOp("(")) {
        const pattern = this.parsePattern();
        this.skipNewlines();
        if (this.acceptOp("<-")) {
          this.skipNewlines();
          generators.push({ kind: "gen", pattern, expr: this.parseExpression(), pos: gPos });
        } else if (this.isOp("=")) {
          this.next();
          this.skipNewlines();
          generators.push({ kind: "val", pattern, expr: this.parseExpression(), pos: gPos });
        } else {
          this.error("expected '<-' or '=' in for-comprehension", gPos);
          break;
        }
      } else {
        this.error("expected generator in for-comprehension", gPos);
        this.next();
      }
      this.skipSeparators();
    }
    this.expectOp(open);
    this.skipNewlines();
    let yieldBody = null;
    let body = null;
    if (this.acceptKw("yield")) {
      this.skipNewlines();
      yieldBody = this.parseExpression();
    } else {
      this.skipNewlines();
      body = this.parseExpression();
    }
    return node("ForComp", { generators, yieldBody, body }, pos);
  }
  parseHandle() {
    const pos = this.cur().pos;
    this.expectKw("handle");
    this.skipNewlines();
    const body = this.parseExpression();
    this.skipNewlines();
    this.expectKw("with");
    this.skipNewlines();
    let handlerExpr = null;
    let clauses = null;
    if (this.isOp("{")) {
      const save = this.i;
      const after = this.peek(1);
      const after2 = this.peek(2);
      const looksLikeClauses = after.type === "newline" || (after.type === "keyword" && after.value === "case") || (after2.type === "keyword" && after2.value === "case");
      if (looksLikeClauses) {
        clauses = this.parseHandlerClauses();
      } else {
        this.i = save;
        handlerExpr = this.parseExpression();
      }
    } else {
      handlerExpr = this.parseExpression();
    }
    return node("Handle", { body, handlerExpr, clauses }, pos);
  }
  parseHandlerClauses() {
    const clauses = [];
    this.expectOp("{");
    this.skipSeparators();
    while (!this.isOp("}") && !this.atEof()) {
      const pos = this.cur().pos;
      if (!this.acceptKw("case")) {
        this.error("expected 'case' in handler");
        this.next();
        continue;
      }
      this.skipNewlines();
      let clause;
      if (this.isIdent("return") || this.isKw("return")) {
        this.next();
        this.skipNewlines();
        let bindName = "_";
        if (this.isIdent()) bindName = this.next().value;
        else if (this.isOp("(")) {
          this.next();
          if (this.isIdent()) bindName = this.next().value;
          this.expectOp(")");
        }
        clause = { isReturn: true, effect: null, op: null, params: [bindName], pos };
      } else {
        let effect = null;
        let op = null;
        if (this.isIdent()) {
          const first = this.next().value;
          if (this.isOp(".")) {
            this.next();
            effect = first;
            op = this.isIdent() ? this.next().value : "?";
          } else {
            op = first;
          }
        } else {
          this.error("expected effect operation in handler clause", pos);
        }
        const params = [];
        if (this.isOp("(")) {
          this.next();
          this.skipNewlines();
          while (!this.isOp(")") && !this.atEof()) {
            if (this.isIdent()) params.push(this.next().value);
            else if (this.isOp("_")) { this.next(); params.push("_"); }
            else this.next();
            this.skipNewlines();
            if (!this.acceptOp(",")) break;
            this.skipNewlines();
          }
          this.expectOp(")");
        }
        clause = { isReturn: false, effect, op, params, pos };
      }
      this.skipNewlines();
      this.expectOp("=>");
      this.skipNewlines();
      clause.body = this.parseExpression();
      clauses.push(node("HandlerClause", clause, pos));
      this.skipSeparators();
    }
    this.expectOp("}");
    return clauses;
  }
  parsePerform() {
    const pos = this.cur().pos;
    this.expectKw("perform");
    this.skipNewlines();
    let effect = null;
    let op = null;
    if (this.isIdent()) {
      const first = this.next().value;
      if (this.isOp(".")) {
        this.next();
        effect = first;
        op = this.isIdent() ? this.next().value : "?";
      } else {
        op = first;
      }
    } else {
      this.error("expected Effect.op after perform", pos, "write perform State.get()");
    }
    let args = [];
    if (this.isOp("(")) {
      const call = this.parseCallSuffix(node("Ident", { name: op ?? "?" }, pos));
      args = call.args;
    }
    return node("Perform", { effect, op, args }, pos);
  }
  parseTry() {
    const pos = this.cur().pos;
    this.expectKw("try");
    this.skipNewlines();
    const body = this.parseExpression();
    this.skipNewlines();
    let catchCases = [];
    let finallyBody = null;
    if (this.acceptKw("catch")) {
      this.skipNewlines();
      if (this.isOp("{")) {
        this.next();
        this.skipSeparators();
        while (!this.isOp("}") && !this.atEof()) {
          if (!this.acceptKw("case")) { this.error("expected 'case' in catch"); this.next(); continue; }
          const casePos = this.cur().pos;
          this.skipNewlines();
          const pattern = this.parsePattern();
          let guard = null;
          if (this.acceptKw("if")) guard = this.parseExpression();
          this.skipNewlines();
          this.expectOp("=>");
          this.skipNewlines();
          const caseBody = this.parseExpression();
          catchCases.push(node("CaseClause", { pattern, guard, body: caseBody }, casePos));
          this.skipSeparators();
        }
        this.expectOp("}");
      } else {
        const caseBody = this.parseExpression();
        catchCases.push(node("CaseClause", { pattern: node("PatternWildcard", {}, pos), guard: null, body: caseBody }, pos));
      }
    }
    this.skipNewlines();
    if (this.acceptKw("finally")) {
      this.skipNewlines();
      finallyBody = this.parseExpression();
    }
    return node("Try", { body, catchCases, finallyBody }, pos);
  }
  parsePrimary() {
    const tok = this.cur();
    const pos = tok.pos;
    if (tok.type === "int") { this.next(); return node("IntLit", { value: tok.value }, pos); }
    if (tok.type === "double") { this.next(); return node("DoubleLit", { value: tok.value }, pos); }
    if (tok.type === "string") { this.next(); return node("StringLit", { value: tok.value }, pos); }
    if (tok.type === "char") { this.next(); return node("CharLit", { value: tok.value }, pos); }
    if (tok.type === "interp") {
      this.next();
      const parts = tok.value.map((part) => {
        if (part.kind === "text") return { kind: "text", value: part.value };
        const sub = new Parser(part.source, this.bag);
        sub.skipSeparators();
        const expr = sub.parseExpression();
        return { kind: "expr", expr };
      });
      return node("InterpString", { parts }, pos);
    }
    if (this.isKw("true")) { this.next(); return node("BoolLit", { value: true }, pos); }
    if (this.isKw("false")) { this.next(); return node("BoolLit", { value: false }, pos); }
    if (this.isKw("null")) { this.next(); return node("NullLit", {}, pos); }
    if (this.isKw("this")) { this.next(); return node("This", {}, pos); }
    if (this.isKw("super")) { this.next(); return node("Super", {}, pos); }
    if (this.isKw("if")) {
      this.next();
      this.skipNewlines();
      let cond;
      if (this.isOp("(")) {
        this.next();
        this.skipNewlines();
        cond = this.parseExpression();
        this.skipNewlines();
        this.expectOp(")");
      } else {
        cond = this.parseExpression();
      }
      this.skipNewlines();
      this.acceptKw("then");
      this.skipNewlines();
      const thenBranch = this.parseExpression();
      this.skipNewlines();
      let elseBranch = null;
      if (this.acceptKw("else")) {
        this.skipNewlines();
        elseBranch = this.parseExpression();
      }
      return node("If", { cond, thenBranch, elseBranch }, pos);
    }
    if (this.isKw("while")) {
      this.next();
      this.skipNewlines();
      let cond;
      if (this.isOp("(")) {
        this.next(); this.skipNewlines();
        cond = this.parseExpression();
        this.skipNewlines(); this.expectOp(")");
      } else cond = this.parseExpression();
      this.skipNewlines();
      this.acceptKw("do");
      this.skipNewlines();
      const body = this.parseExpression();
      return node("While", { cond, body }, pos);
    }
    if (this.isKw("do")) {
      this.next();
      this.skipNewlines();
      const body = this.parseExpression();
      this.skipNewlines();
      this.expectKw("while");
      this.skipNewlines();
      let cond;
      if (this.isOp("(")) {
        this.next(); this.skipNewlines();
        cond = this.parseExpression();
        this.skipNewlines(); this.expectOp(")");
      } else cond = this.parseExpression();
      return node("DoWhile", { cond, body }, pos);
    }
    if (this.isKw("for")) return this.parseForComp();
    if (this.isKw("handle")) return this.parseHandle();
    if (this.isKw("perform")) return this.parsePerform();
    if (this.isKw("try")) return this.parseTry();
    if (this.isKw("throw")) {
      this.next();
      this.skipNewlines();
      return node("Throw", { expr: this.parseExpression() }, pos);
    }
    if (this.isKw("return")) {
      this.next();
      if (this.cur().type === "newline" || this.isOp(";") || this.isOp("}") || this.atEof()) {
        return node("Return", { expr: null }, pos);
      }
      return node("Return", { expr: this.parseExpression() }, pos);
    }
    if (this.isKw("break")) { this.next(); return node("Break", {}, pos); }
    if (this.isKw("continue")) { this.next(); return node("Continue", {}, pos); }
    if (this.isKw("new")) {
      this.next();
      this.skipNewlines();
      const inner = this.parsePostfix(this.parsePrimary());
      return node("New", { expr: inner }, pos);
    }
    if (this.isOp("{")) return this.parseBlock();
    if (this.isOp("(")) {
      this.next();
      this.skipNewlines();
      if (this.acceptOp(")")) return node("UnitLit", {}, pos);
      const first = this.parseExpression();
      if (this.acceptOp(",")) {
        const items = [first];
        this.skipNewlines();
        while (!this.isOp(")") && !this.atEof()) {
          items.push(this.parseExpression());
          this.skipNewlines();
          if (!this.acceptOp(",")) break;
          this.skipNewlines();
        }
        this.expectOp(")");
        return node("TupleLit", { items }, pos);
      }
      this.expectOp(")");
      return first;
    }
    if (this.isIdent()) {
      const name = this.next().value;
      return node("Ident", { name }, pos);
    }
    if (this.isOp("_")) {
      this.next();
      return node("Ident", { name: "_" }, pos);
    }
    this.error(`expected an expression but found ${tok.describe()}`, pos);
    if (!this.atEof()) this.next();
    return node("UnitLit", {}, pos);
  }
}
export function parse(source, bag = new DiagnosticBag(source)) {
  const parser = new Parser(source, bag);
  const program = parser.parseProgram();
  return { program, diagnostics: bag };
}
export function parseExpressionSource(source, bag = new DiagnosticBag(source)) {
  const parser = new Parser(source, bag);
  parser.skipSeparators();
  const expr = parser.parseExpression();
  return { expr, diagnostics: bag };
}
