import { RedisError, SimpleString } from "./resp.mjs";
import { sha1Hex } from "./util.mjs";
export class ScriptCache {
  constructor() {
    this.scripts = new Map();
    this.functions = new Map();
    this.stats = { evals: 0, evalshaHits: 0, evalshaMisses: 0, errors: 0 };
  }
  load(source) {
    const sha = sha1Hex(source);
    this.scripts.set(sha, String(source));
    return sha;
  }
  get(sha) { return this.scripts.get(String(sha).toLowerCase()) || null; }
  exists(shas) { return shas.map((s) => (this.scripts.has(String(s).toLowerCase()) ? 1 : 0)); }
  flush() { const n = this.scripts.size; this.scripts.clear(); return n; }
  registerFunction(name, source) {
    this.functions.set(String(name), String(source));
    return String(name);
  }
  listFunctions() { return [...this.functions.keys()]; }
  deleteFunction(name) { return this.functions.delete(String(name)); }
}
function tokenize(source) {
  const tokens = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i];
    if (c === " " || c === "\t" || c === "\r" || c === "\n" || c === ";") { i++; continue; }
    if (c === "-" && source[i + 1] === "-") {
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (c === '"' || c === "'") {
      const quote = c;
      i++;
      let str = "";
      while (i < n && source[i] !== quote) {
        if (source[i] === "\\" && i + 1 < n) {
          const e = source[++i];
          if (e === "n") str += "\n";
          else if (e === "t") str += "\t";
          else if (e === "r") str += "\r";
          else str += e;
          i++;
        } else str += source[i++];
      }
      if (i >= n) throw new RedisError("ERR Error compiling script: unterminated string");
      i++;
      tokens.push({ type: "string", value: str });
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(source[i + 1] || ""))) {
      let num = "";
      while (i < n && /[0-9.eE+-]/.test(source[i])) {
        if ((source[i] === "+" || source[i] === "-") && !/[eE]/.test(source[i - 1] || "")) break;
        num += source[i++];
      }
      tokens.push({ type: "number", value: Number(num) });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let word = "";
      while (i < n && /[A-Za-z0-9_]/.test(source[i])) word += source[i++];
      tokens.push({ type: "name", value: word });
      continue;
    }
    const two = source.substr(i, 2);
    if (["==", "~=", "!=", "<=", ">=", "..", "//"].includes(two)) {
      tokens.push({ type: "op", value: two });
      i += 2;
      continue;
    }
    if ("+-*/%<>=(){}[],.".includes(c)) {
      tokens.push({ type: "op", value: c });
      i++;
      continue;
    }
    throw new RedisError(`ERR Error compiling script: unexpected character '${c}'`);
  }
  tokens.push({ type: "eof", value: null });
  return tokens;
}
class Parser {
  constructor(tokens) { this.tokens = tokens; this.pos = 0; }
  peek() { return this.tokens[this.pos]; }
  next() { return this.tokens[this.pos++]; }
  expect(value) {
    const t = this.next();
    if (t.value !== value) throw new RedisError(`ERR Error compiling script: expected '${value}' got '${t.value}'`);
    return t;
  }
  match(value) {
    if (this.peek().value === value) { this.pos++; return true; }
    return false;
  }
  isName(value) { const t = this.peek(); return t.type === "name" && t.value === value; }
  parseProgram() {
    const body = this.parseBlock([]);
    if (this.peek().type !== "eof") throw new RedisError("ERR Error compiling script: trailing tokens");
    return body;
  }
  parseBlock(stoppers) {
    const stmts = [];
    while (this.peek().type !== "eof" && !stoppers.includes(this.peek().value)) {
      stmts.push(this.parseStatement());
    }
    return stmts;
  }
  parseStatement() {
    if (this.isName("local")) {
      this.next();
      const nameTok = this.next();
      if (nameTok.type !== "name") throw new RedisError("ERR Error compiling script: expected variable name");
      this.expect("=");
      const expr = this.parseExpr();
      return { kind: "local", name: nameTok.value, expr };
    }
    if (this.isName("return")) {
      this.next();
      if (this.peek().type === "eof" || ["end", "else", "elseif"].includes(this.peek().value)) {
        return { kind: "return", expr: null };
      }
      return { kind: "return", expr: this.parseExpr() };
    }
    if (this.isName("if")) {
      this.next();
      const branches = [];
      const cond = this.parseExpr();
      if (!this.isName("then")) throw new RedisError("ERR Error compiling script: expected 'then'");
      this.next();
      branches.push({ cond, body: this.parseBlock(["elseif", "else", "end"]) });
      while (this.isName("elseif")) {
        this.next();
        const c = this.parseExpr();
        if (!this.isName("then")) throw new RedisError("ERR Error compiling script: expected 'then'");
        this.next();
        branches.push({ cond: c, body: this.parseBlock(["elseif", "else", "end"]) });
      }
      let elseBody = null;
      if (this.isName("else")) {
        this.next();
        elseBody = this.parseBlock(["end"]);
      }
      if (!this.isName("end")) throw new RedisError("ERR Error compiling script: expected 'end'");
      this.next();
      return { kind: "if", branches, elseBody };
    }
    if (this.isName("for")) {
      this.next();
      const nameTok = this.next();
      if (nameTok.type !== "name") throw new RedisError("ERR Error compiling script: expected loop variable");
      this.expect("=");
      const from = this.parseExpr();
      this.expect(",");
      const to = this.parseExpr();
      let step = null;
      if (this.match(",")) step = this.parseExpr();
      if (!this.isName("do")) throw new RedisError("ERR Error compiling script: expected 'do'");
      this.next();
      const body = this.parseBlock(["end"]);
      if (!this.isName("end")) throw new RedisError("ERR Error compiling script: expected 'end'");
      this.next();
      return { kind: "for", name: nameTok.value, from, to, step, body };
    }
    if (this.isName("while")) {
      this.next();
      const cond = this.parseExpr();
      if (!this.isName("do")) throw new RedisError("ERR Error compiling script: expected 'do'");
      this.next();
      const body = this.parseBlock(["end"]);
      if (!this.isName("end")) throw new RedisError("ERR Error compiling script: expected 'end'");
      this.next();
      return { kind: "while", cond, body };
    }
    if (this.isName("break")) { this.next(); return { kind: "break" }; }
    const expr = this.parseExpr();
    if (this.peek().value === "=" && expr.kind === "var") {
      this.next();
      const value = this.parseExpr();
      return { kind: "assign", name: expr.name, expr: value };
    }
    return { kind: "expr", expr };
  }
  parseExpr() { return this.parseOr(); }
  parseOr() {
    let left = this.parseAnd();
    while (this.isName("or")) {
      this.next();
      left = { kind: "binop", op: "or", left, right: this.parseAnd() };
    }
    return left;
  }
  parseAnd() {
    let left = this.parseCompare();
    while (this.isName("and")) {
      this.next();
      left = { kind: "binop", op: "and", left, right: this.parseCompare() };
    }
    return left;
  }
  parseCompare() {
    let left = this.parseConcat();
    while (["==", "~=", "!=", "<", ">", "<=", ">="].includes(this.peek().value)) {
      const op = this.next().value;
      left = { kind: "binop", op, left, right: this.parseConcat() };
    }
    return left;
  }
  parseConcat() {
    let left = this.parseAddSub();
    if (this.peek().value === "..") {
      this.next();
      const right = this.parseConcat();
      return { kind: "binop", op: "..", left, right };
    }
    return left;
  }
  parseAddSub() {
    let left = this.parseMulDiv();
    while (this.peek().value === "+" || this.peek().value === "-") {
      const op = this.next().value;
      left = { kind: "binop", op, left, right: this.parseMulDiv() };
    }
    return left;
  }
  parseMulDiv() {
    let left = this.parseUnary();
    while (["*", "/", "%", "//"].includes(this.peek().value)) {
      const op = this.next().value;
      left = { kind: "binop", op, left, right: this.parseUnary() };
    }
    return left;
  }
  parseUnary() {
    if (this.peek().value === "-") {
      this.next();
      return { kind: "unop", op: "-", expr: this.parseUnary() };
    }
    if (this.isName("not")) {
      this.next();
      return { kind: "unop", op: "not", expr: this.parseUnary() };
    }
    if (this.peek().value === "#") {
      this.next();
      return { kind: "unop", op: "#", expr: this.parseUnary() };
    }
    return this.parsePostfix();
  }
  parsePostfix() {
    let expr = this.parsePrimary();
    for (;;) {
      if (this.peek().value === "[") {
        this.next();
        const index = this.parseExpr();
        this.expect("]");
        expr = { kind: "index", target: expr, index };
      } else if (this.peek().value === ".") {
        this.next();
        const field = this.next();
        if (field.type !== "name") throw new RedisError("ERR Error compiling script: expected field name");
        expr = { kind: "field", target: expr, field: field.value };
      } else if (this.peek().value === "(") {
        this.next();
        const args = [];
        if (this.peek().value !== ")") {
          args.push(this.parseExpr());
          while (this.match(",")) args.push(this.parseExpr());
        }
        this.expect(")");
        expr = { kind: "call", target: expr, args };
      } else break;
    }
    return expr;
  }
  parsePrimary() {
    const t = this.next();
    if (t.type === "number") return { kind: "literal", value: t.value };
    if (t.type === "string") return { kind: "literal", value: t.value };
    if (t.type === "name") {
      if (t.value === "true") return { kind: "literal", value: true };
      if (t.value === "false") return { kind: "literal", value: false };
      if (t.value === "nil") return { kind: "literal", value: null };
      return { kind: "var", name: t.value };
    }
    if (t.value === "(") {
      const expr = this.parseExpr();
      this.expect(")");
      return expr;
    }
    if (t.value === "{") {
      const items = [];
      if (this.peek().value !== "}") {
        items.push(this.parseExpr());
        while (this.match(",")) {
          if (this.peek().value === "}") break;
          items.push(this.parseExpr());
        }
      }
      this.expect("}");
      return { kind: "table", items };
    }
    throw new RedisError(`ERR Error compiling script: unexpected token '${t.value}'`);
  }
}
class ReturnSignal { constructor(value) { this.value = value; } }
class BreakSignal {}
export class ScriptEngine {
  constructor(executeCommand) {
    this.executeCommand = executeCommand;
    this.maxSteps = 1000000;
  }
  run(source, keys, argv, ctx) {
    const ast = new Parser(tokenize(String(source))).parseProgram();
    const env = new Map();
    env.set("KEYS", keys);
    env.set("ARGV", argv);
    const state = { steps: 0, ctx, env };
    try {
      this.execBlock(ast, state);
    } catch (e) {
      if (e instanceof ReturnSignal) return luaToReply(e.value);
      throw e;
    }
    return null;
  }
  step(state) {
    if (++state.steps > this.maxSteps) throw new RedisError("ERR script exceeded step limit");
  }
  execBlock(stmts, state) {
    for (const stmt of stmts) this.execStmt(stmt, state);
  }
  execStmt(stmt, state) {
    this.step(state);
    if (stmt.kind === "local" || stmt.kind === "assign") {
      state.env.set(stmt.name, this.evalExpr(stmt.expr, state));
      return;
    }
    if (stmt.kind === "return") {
      throw new ReturnSignal(stmt.expr ? this.evalExpr(stmt.expr, state) : null);
    }
    if (stmt.kind === "expr") { this.evalExpr(stmt.expr, state); return; }
    if (stmt.kind === "break") throw new BreakSignal();
    if (stmt.kind === "if") {
      for (const branch of stmt.branches) {
        if (truthy(this.evalExpr(branch.cond, state))) {
          this.execBlock(branch.body, state);
          return;
        }
      }
      if (stmt.elseBody) this.execBlock(stmt.elseBody, state);
      return;
    }
    if (stmt.kind === "for") {
      const from = toNumber(this.evalExpr(stmt.from, state));
      const to = toNumber(this.evalExpr(stmt.to, state));
      const step = stmt.step ? toNumber(this.evalExpr(stmt.step, state)) : 1;
      if (step === 0) throw new RedisError("ERR script for loop step is zero");
      const previous = state.env.get(stmt.name);
      try {
        for (let i = from; step > 0 ? i <= to : i >= to; i += step) {
          this.step(state);
          state.env.set(stmt.name, i);
          try { this.execBlock(stmt.body, state); }
          catch (e) { if (e instanceof BreakSignal) break; throw e; }
        }
      } finally {
        if (previous === undefined) state.env.delete(stmt.name);
        else state.env.set(stmt.name, previous);
      }
      return;
    }
    if (stmt.kind === "while") {
      while (truthy(this.evalExpr(stmt.cond, state))) {
        this.step(state);
        try { this.execBlock(stmt.body, state); }
        catch (e) { if (e instanceof BreakSignal) break; throw e; }
      }
      return;
    }
    throw new RedisError(`ERR unknown statement ${stmt.kind}`);
  }
  evalExpr(expr, state) {
    this.step(state);
    if (expr.kind === "literal") return expr.value;
    if (expr.kind === "var") {
      if (state.env.has(expr.name)) return state.env.get(expr.name);
      if (expr.name === "redis") return { __redis: true };
      throw new RedisError(`ERR script attempted to access nonexistent global variable '${expr.name}'`);
    }
    if (expr.kind === "table") return expr.items.map((item) => this.evalExpr(item, state));
    if (expr.kind === "index") {
      const target = this.evalExpr(expr.target, state);
      const index = this.evalExpr(expr.index, state);
      if (Array.isArray(target)) {
        const i = toNumber(index);
        return i >= 1 && i <= target.length ? target[i - 1] : null;
      }
      if (target && typeof target === "object") return target[String(index)] ?? null;
      if (typeof target === "string") return target[toNumber(index) - 1] ?? null;
      return null;
    }
    if (expr.kind === "field") {
      const target = this.evalExpr(expr.target, state);
      if (target && target.__redis) return { __redisFn: expr.field };
      if (target && typeof target === "object") return target[expr.field] ?? null;
      return null;
    }
    if (expr.kind === "unop") {
      const v = this.evalExpr(expr.expr, state);
      if (expr.op === "-") return -toNumber(v);
      if (expr.op === "not") return !truthy(v);
      if (expr.op === "#") {
        if (Array.isArray(v) || typeof v === "string") return v.length;
        return 0;
      }
    }
    if (expr.kind === "binop") return this.evalBinop(expr, state);
    if (expr.kind === "call") return this.evalCall(expr, state);
    throw new RedisError(`ERR unknown expression ${expr.kind}`);
  }
  evalBinop(expr, state) {
    if (expr.op === "and") {
      const left = this.evalExpr(expr.left, state);
      return truthy(left) ? this.evalExpr(expr.right, state) : left;
    }
    if (expr.op === "or") {
      const left = this.evalExpr(expr.left, state);
      return truthy(left) ? left : this.evalExpr(expr.right, state);
    }
    const left = this.evalExpr(expr.left, state);
    const right = this.evalExpr(expr.right, state);
    switch (expr.op) {
      case "+": return toNumber(left) + toNumber(right);
      case "-": return toNumber(left) - toNumber(right);
      case "*": return toNumber(left) * toNumber(right);
      case "/": return toNumber(left) / toNumber(right);
      case "//": return Math.floor(toNumber(left) / toNumber(right));
      case "%": return toNumber(left) % toNumber(right);
      case "..": return toLuaString(left) + toLuaString(right);
      case "==": return luaEquals(left, right);
      case "~=": case "!=": return !luaEquals(left, right);
      case "<": return compareLua(left, right) < 0;
      case ">": return compareLua(left, right) > 0;
      case "<=": return compareLua(left, right) <= 0;
      case ">=": return compareLua(left, right) >= 0;
      default: throw new RedisError(`ERR unknown operator ${expr.op}`);
    }
  }
  evalCall(expr, state) {
    const builtin = expr.target.kind === "var" && ["tonumber", "tostring", "type", "ipairs", "pairs"].includes(expr.target.name) && !state.env.has(expr.target.name);
    const target = builtin ? null : this.evalExpr(expr.target, state);
    const args = expr.args.map((a) => this.evalExpr(a, state));
    if (target && target.__redisFn) {
      const fn = target.__redisFn;
      if (fn === "call" || fn === "pcall") {
        const flat = [];
        for (const a of args) {
          if (Array.isArray(a)) flat.push(...a.map(toLuaString));
          else flat.push(toLuaString(a));
        }
        if (flat.length === 0) throw new RedisError("ERR redis.call requires a command");
        const reply = this.executeCommand(flat, state.ctx);
        if (reply instanceof RedisError) {
          if (fn === "pcall") return { err: reply.message };
          throw reply;
        }
        return replyToLua(reply);
      }
      if (fn === "status_reply") return { ok: toLuaString(args[0]) };
      if (fn === "error_reply") return { err: toLuaString(args[0]) };
      if (fn === "log") return null;
      if (fn === "sha1hex") return sha1Hex(toLuaString(args[0]));
      throw new RedisError(`ERR unknown redis function '${fn}'`);
    }
    if (expr.target.kind === "var") {
      const name = expr.target.name;
      if (name === "tonumber") {
        const n = Number(args[0]);
        return Number.isNaN(n) ? null : n;
      }
      if (name === "tostring") return toLuaString(args[0]);
      if (name === "type") return luaType(args[0]);
      if (name === "ipairs" || name === "pairs") return args[0];
    }
    throw new RedisError("ERR script attempted to call a non-function value");
  }
}
function truthy(v) { return v !== null && v !== undefined && v !== false; }
function toNumber(v) {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  const n = Number(v);
  if (Number.isNaN(n)) throw new RedisError("ERR script arithmetic on non-number value");
  return n;
}
function toLuaString(v) {
  if (v === null || v === undefined) return "";
  if (v === true) return "1";
  if (v === false) return "0";
  if (v instanceof SimpleString) return v.value;
  if (Array.isArray(v)) return v.map(toLuaString).join(",");
  return String(v);
}
function luaEquals(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => luaEquals(v, b[i]));
  }
  return a === b || String(a) === String(b) && (typeof a === "number" || typeof b === "number");
}
function compareLua(a, b) {
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : a > b ? 1 : 0;
  const sa = toLuaString(a);
  const sb = toLuaString(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}
function luaType(v) {
  if (v === null || v === undefined) return "nil";
  if (Array.isArray(v) || typeof v === "object") return "table";
  return typeof v;
}
export function replyToLua(reply) {
  if (reply instanceof SimpleString) return { ok: reply.value };
  if (Array.isArray(reply)) return reply.map(replyToLua);
  if (reply === null || reply === undefined) return false;
  return reply;
}
export function luaToReply(value) {
  if (value === null || value === undefined || value === false) return null;
  if (value === true) return 1;
  if (typeof value === "number") return Number.isInteger(value) ? value : value;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(luaToReply);
  if (value && typeof value === "object") {
    if ("ok" in value) return new SimpleString(value.ok);
    if ("err" in value) return new RedisError(value.err);
    const entries = Object.entries(value);
    const out = [];
    for (const [k, v] of entries) out.push(k, luaToReply(v));
    return out;
  }
  return String(value);
}
