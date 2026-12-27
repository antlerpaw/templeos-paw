import { Lexer, describeToken } from "./lexer.mjs";
import { EMPTY_LIST, makeAtom, makeCompound, makeList, makeNumber, makeString, makeVar } from "./terms.mjs";
export const DEFAULT_OPERATORS = [
  [1200, "xfx", ":-"],
  [1200, "xfx", "-->"],
  [1200, "fx", ":-"],
  [1200, "fx", "?-"],
  [1150, "fy", "dynamic"],
  [1150, "fy", "discontiguous"],
  [1150, "fy", "multifile"],
  [1150, "fy", "volatile"],
  [1150, "fy", "thread_local"],
  [1150, "fy", "public"],
  [1100, "xfy", ";"],
  [1100, "xfy", "|"],
  [1050, "xfy", "->"],
  [1050, "xfy", "*->"],
  [1000, "xfy", ","],
  [900, "fy", "\\+"],
  [900, "fy", "not"],
  [700, "xfx", "="],
  [700, "xfx", "\\="],
  [700, "xfx", "=="],
  [700, "xfx", "\\=="],
  [700, "xfx", "=:="],
  [700, "xfx", "=\\="],
  [700, "xfx", "<"],
  [700, "xfx", ">"],
  [700, "xfx", "=<"],
  [700, "xfx", ">="],
  [700, "xfx", "is"],
  [700, "xfx", "=.."],
  [700, "xfx", "@<"],
  [700, "xfx", "@>"],
  [700, "xfx", "@=<"],
  [700, "xfx", "@>="],
  [600, "xfy", ":"],
  [500, "yfx", "+"],
  [500, "yfx", "-"],
  [500, "yfx", "/\\"],
  [500, "yfx", "\\/"],
  [500, "yfx", "xor"],
  [400, "yfx", "*"],
  [400, "yfx", "/"],
  [400, "yfx", "//"],
  [400, "yfx", "div"],
  [400, "yfx", "mod"],
  [400, "yfx", "rem"],
  [400, "yfx", "<<"],
  [400, "yfx", ">>"],
  [200, "xfx", "**"],
  [200, "xfy", "^"],
  [200, "fy", "-"],
  [200, "fy", "+"],
  [200, "fy", "\\"],
];
export class OperatorTable {
  constructor() {
    this.infix = new Map();
    this.prefix = new Map();
    this.postfix = new Map();
    for (const [prec, type, name] of DEFAULT_OPERATORS) this.define(prec, type, name);
  }
  define(prec, type, name) {
    const entry = { prec, type, name };
    if (type === "xfx" || type === "xfy" || type === "yfx" || type === "yfy") this.infix.set(name, entry);
    else if (type === "fx" || type === "fy") this.prefix.set(name, entry);
    else if (type === "xf" || type === "yf") this.postfix.set(name, entry);
    else throw new Error(`Invalid operator type ${type}`);
    return entry;
  }
  remove(name, type) {
    if (type === "xfx" || type === "xfy" || type === "yfx") this.infix.delete(name);
    else if (type === "fx" || type === "fy") this.prefix.delete(name);
    else if (type === "xf" || type === "yf") this.postfix.delete(name);
  }
  clone() {
    const copy = new OperatorTable();
    copy.infix = new Map(this.infix);
    copy.prefix = new Map(this.prefix);
    copy.postfix = new Map(this.postfix);
    return copy;
  }
  list() {
    return [...this.prefix.values(), ...this.infix.values(), ...this.postfix.values()].sort((a, b) => b.prec - a.prec || a.name.localeCompare(b.name));
  }
}
export class Parser {
  constructor(source, options = {}) {
    this.source = String(source);
    this.lexer = new Lexer(this.source);
    this.operators = options.operators ?? new OperatorTable();
    this.vars = new Map();
    this.anonymousCount = 0;
  }
  resetVars() {
    this.vars = new Map();
    this.anonymousCount = 0;
  }
  namedVars() {
    return [...this.vars.values()];
  }
  variableFor(name) {
    if (name === "_") {
      this.anonymousCount++;
      return makeVar("_");
    }
    if (!this.vars.has(name)) this.vars.set(name, makeVar(name));
    return this.vars.get(name);
  }
  error(message, token = this.lexer.peek()) {
    return this.lexer.error(message, token.line, token.column, token.offset);
  }
  peek() {
    return this.lexer.peek();
  }
  next() {
    return this.lexer.next();
  }
  isPunct(value) {
    const token = this.peek();
    return token.type === "punct" && token.value === value;
  }
  acceptPunct(value) {
    if (!this.isPunct(value)) return false;
    this.next();
    return true;
  }
  expectPunct(value) {
    if (!this.acceptPunct(value)) throw this.error(`Expected '${value}' but found ${describeToken(this.peek())}`);
  }
  parseProgram() {
    const items = [];
    for (;;) {
      const item = this.parseNextItem();
      if (!item) return items;
      items.push(item);
    }
  }
  parseNextItem() {
    if (this.lexer.atEof()) return null;
    this.resetVars();
    const start = this.peek();
    const term = this.parseTerm(1200);
    this.expectPunct(".");
    return this.classifyTopLevel(term, start);
  }
  classifyTopLevel(term, token) {
    const vars = this.namedVars();
    if (term.type === "compound" && term.functor === ":-" && term.args.length === 1) {
      return { kind: "directive", goal: term.args[0], term, vars, line: token.line };
    }
    if (term.type === "compound" && term.functor === "?-" && term.args.length === 1) {
      return { kind: "query", goals: flattenConjunction(term.args[0]), term, vars, line: token.line };
    }
    if (term.type === "compound" && term.functor === ":-" && term.args.length === 2) {
      assertCallableHead(term.args[0], (msg) => this.error(msg, token));
      return { kind: "clause", head: term.args[0], body: flattenConjunction(term.args[1]), term, vars, line: token.line };
    }
    if (term.type === "compound" && term.functor === "-->" && term.args.length === 2) {
      assertCallableHead(term.args[0], (msg) => this.error(msg, token));
      return { kind: "dcg", head: term.args[0], bodyTerm: term.args[1], term, vars, line: token.line };
    }
    assertCallableHead(term, (msg) => this.error(msg, token));
    return { kind: "clause", head: term, body: [], term, vars, line: token.line };
  }
  parseSingleTerm() {
    this.resetVars();
    const term = this.parseTerm(1200);
    this.acceptPunct(".");
    if (!this.lexer.atEof()) throw this.error(`Unexpected trailing input ${describeToken(this.peek())}`);
    return { term, vars: this.namedVars() };
  }
  parseQuery() {
    this.resetVars();
    let term;
    const token = this.peek();
    if (token.type === "atom" && token.value === "?-") {
      this.next();
      term = this.parseTerm(1199);
    } else {
      term = this.parseTerm(1200);
      if (term.type === "compound" && term.functor === "?-" && term.args.length === 1) term = term.args[0];
    }
    this.acceptPunct(".");
    if (!this.lexer.atEof()) throw this.error(`Unexpected trailing input ${describeToken(this.peek())}`);
    return { term, goals: flattenConjunction(term), vars: this.namedVars() };
  }
  parseTerm(maxPrec) {
    let left = this.parsePrefixOrPrimary(maxPrec);
    for (;;) {
      const token = this.peek();
      let opName = null;
      if (token.type === "atom") opName = token.value;
      if (token.type === "punct" && token.value === ",") opName = ",";
      if (token.type === "punct" && token.value === "|") opName = "|";
      if (opName === null) break;
      const postfix = this.operators.postfix.get(opName);
      if (postfix && postfix.prec <= maxPrec && token.type === "atom") {
        this.next();
        left = makeCompound(opName, [left]);
        continue;
      }
      const infix = this.operators.infix.get(opName);
      if (!infix || infix.prec > maxPrec) break;
      if (opName === "," && maxPrec < 1000) break;
      this.next();
      const rightPrec = infix.type === "xfy" || infix.type === "yfy" ? infix.prec : infix.prec - 1;
      const right = this.parseTerm(rightPrec);
      left = makeCompound(opName === "|" ? ";" : opName, [left, right]);
    }
    return left;
  }
  parsePrefixOrPrimary(maxPrec) {
    const token = this.peek();
    if (token.type === "atom") {
      const prefix = this.operators.prefix.get(token.value);
      const following = this.lexer.peek(1);
      const isCompoundCall = following.type === "punct" && following.value === "(" && following.offset === token.offset + token.value.length;
      const afterPrefix = this.lexer.peek(1);
      const operatorAsAtom = afterPrefix.type === "punct" && [",", ")", "]", "|"].includes(afterPrefix.value);
      if (prefix && prefix.prec <= maxPrec && !isCompoundCall && !operatorAsAtom) {
        if (token.value === "-" && following.type === "number") {
          this.next();
          const number = this.next();
          return makeNumber(-number.value);
        }
        if (token.value === "+" && following.type === "number") {
          this.next();
          const number = this.next();
          return makeNumber(number.value);
        }
        this.next();
        const argPrec = prefix.type === "fy" ? prefix.prec : prefix.prec - 1;
        const arg = this.parseTerm(argPrec);
        return makeCompound(token.value, [arg]);
      }
    }
    return this.parsePrimary();
  }
  parsePrimary() {
    const token = this.next();
    if (token.type === "var") return this.variableFor(token.value);
    if (token.type === "number") return makeNumber(token.value);
    if (token.type === "string") return makeString(token.value);
    if (token.type === "punct" && token.value === "(") {
      const term = this.parseTerm(1200);
      this.expectPunct(")");
      return term;
    }
    if (token.type === "punct" && token.value === "[") return this.parseListRest();
    if (token.type === "punct" && token.value === "{") {
      if (this.acceptPunct("}")) return makeAtom("{}");
      const term = this.parseTerm(1200);
      this.expectPunct("}");
      return makeCompound("{}", [term]);
    }
    if (token.type === "atom") {
      const following = this.peek();
      if (following.type === "punct" && following.value === "(" && following.offset === token.offset + rawAtomLength(token)) {
        this.next();
        const args = [];
        if (!this.isPunct(")")) {
          for (;;) {
            args.push(this.parseTerm(999));
            if (!this.acceptPunct(",")) break;
          }
        }
        this.expectPunct(")");
        return makeCompound(token.value, args);
      }
      return makeAtom(token.value);
    }
    throw this.error(`Expected a term but found ${describeToken(token)}`, token);
  }
  parseListRest() {
    if (this.acceptPunct("]")) return EMPTY_LIST;
    const items = [];
    for (;;) {
      items.push(this.parseTerm(999));
      if (this.acceptPunct(",")) continue;
      if (this.acceptPunct("|")) {
        const tail = this.parseTerm(999);
        this.expectPunct("]");
        return makeList(items, tail);
      }
      this.expectPunct("]");
      return makeList(items);
    }
  }
}
function rawAtomLength(token) {
  if (token.quoted) return token.value.length + 2;
  return token.value.length;
}
export function assertCallableHead(term, makeError) {
  const target = term?.type === "compound" && term.functor === ":" && term.args.length === 2 ? term.args[1] : term;
  if (!target || (target.type !== "atom" && target.type !== "compound")) {
    throw makeError ? makeError("Clause head must be an atom or compound term") : new Error("Clause head must be an atom or compound term");
  }
  if (target.type === "compound" && [",", ";", ":-", "-->", "->"].includes(target.functor)) {
    throw makeError ? makeError(`Clause head cannot use ${target.functor}`) : new Error("Invalid clause head");
  }
  return true;
}
export function flattenConjunction(term) {
  if (term?.type === "compound" && term.functor === "," && term.args.length === 2) {
    return [...flattenConjunction(term.args[0]), ...flattenConjunction(term.args[1])];
  }
  return [term];
}
export function conjunctionTerm(goals) {
  if (goals.length === 0) return makeAtom("true");
  let result = goals[goals.length - 1];
  for (let i = goals.length - 2; i >= 0; i--) result = makeCompound(",", [goals[i], result]);
  return result;
}
export function parseProgram(source, options = {}) {
  return new Parser(source, options).parseProgram();
}
export function parseTermString(source, options = {}) {
  return new Parser(source, options).parseSingleTerm();
}
export function parseQueryString(source, options = {}) {
  return new Parser(source, options).parseQuery();
}
export function parseClauseString(source, options = {}) {
  const items = parseProgram(source, options);
  if (items.length !== 1) throw new Error(`Expected exactly one clause, got ${items.length}`);
  return items[0];
}
