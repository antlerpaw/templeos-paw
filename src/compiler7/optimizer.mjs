import { node, literalValue, makeLiteral, isPure, collectIdents, walk } from "./ast.mjs";
export class Optimizer {
  constructor(options = {}) {
    this.foldConstants = options.foldConstants !== false;
    this.deadCode = options.deadCode !== false;
    this.inlineVals = options.inlineVals !== false;
    this.betaReduce = options.betaReduce !== false;
    this.stats = { folded: 0, deadRemoved: 0, inlined: 0, betaReduced: 0, identities: 0 };
  }
  optimize(program) {
    let current = program;
    for (let pass = 0; pass < 3; pass++) {
      const before = JSON.stringify(current);
      current = this.optimizeNode(current, new Map());
      if (JSON.stringify(current) === before) break;
    }
    return { program: current, stats: { ...this.stats } };
  }
  optimizeNode(n, env) {
    if (!n || typeof n !== "object" || !n.kind) return n;
    switch (n.kind) {
      case "Program":
        return { ...n, items: this.optimizeItems(n.items, env) };
      case "Block":
        return { ...n, items: this.optimizeItems(n.items, new Map(env)) };
      case "Binary": return this.optimizeBinary(n, env);
      case "Unary": return this.optimizeUnary(n, env);
      case "If": return this.optimizeIf(n, env);
      case "Call": return this.optimizeCall(n, env);
      case "Ident": {
        if (this.inlineVals && env.has(n.name)) {
          this.stats.inlined++;
          return env.get(n.name);
        }
        return n;
      }
      case "Lambda":
        return { ...n, body: this.optimizeNode(n.body, this.withoutParams(env, n.params)) };
      case "DefDecl": {
        if (!n.body) return n;
        const bodyEnv = this.withoutParams(new Map(env), n.params);
        bodyEnv.delete(n.name);
        return {
          ...n,
          params: n.params.map((p) => ({ ...p, defaultValue: p.defaultValue ? this.optimizeNode(p.defaultValue, env) : null })),
          body: this.optimizeNode(n.body, bodyEnv),
        };
      }
      case "ValDecl": case "VarDecl": {
        const init = n.init ? this.optimizeNode(n.init, env) : null;
        return { ...n, init };
      }
      case "Match":
        return {
          ...n,
          scrutinee: this.optimizeNode(n.scrutinee, env),
          cases: n.cases.map((c) => ({
            ...c,
            guard: c.guard ? this.optimizeNode(c.guard, env) : null,
            body: this.optimizeNode(c.body, env),
          })),
        };
      case "Handle":
        return {
          ...n,
          body: this.optimizeNode(n.body, env),
          handlerExpr: n.handlerExpr ? this.optimizeNode(n.handlerExpr, env) : null,
          clauses: n.clauses ? n.clauses.map((c) => ({ ...c, body: this.optimizeNode(c.body, env) })) : null,
        };
      case "ForComp":
        return {
          ...n,
          generators: n.generators.map((g) => ({ ...g, expr: this.optimizeNode(g.expr, env) })),
          yieldBody: n.yieldBody ? this.optimizeNode(n.yieldBody, env) : null,
          body: n.body ? this.optimizeNode(n.body, env) : null,
        };
      case "ClassDecl": case "TraitDecl": case "ObjectDecl":
        return { ...n, members: this.optimizeItems(n.members, new Map(env)) };
      default:
        return this.optimizeGeneric(n, env);
    }
  }
  withoutParams(env, params) {
    const copy = new Map(env);
    for (const p of params ?? []) copy.delete(p.name);
    return copy;
  }
  optimizeGeneric(n, env) {
    const copy = { ...n };
    for (const key of Object.keys(copy)) {
      if (key === "pos" || key === "id" || key === "kind") continue;
      const v = copy[key];
      if (Array.isArray(v)) {
        copy[key] = v.map((item) => {
          if (item && typeof item === "object" && item.kind) return this.optimizeNode(item, env);
          if (item && typeof item === "object" && item.value?.kind) return { ...item, value: this.optimizeNode(item.value, env) };
          if (item && typeof item === "object" && item.expr?.kind) return { ...item, expr: this.optimizeNode(item.expr, env) };
          return item;
        });
      } else if (v && typeof v === "object" && v.kind) {
        copy[key] = this.optimizeNode(v, env);
      }
    }
    return copy;
  }
  optimizeItems(items, env) {
    const out = [];
    let terminated = false;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (terminated && this.deadCode) {
        this.stats.deadRemoved++;
        continue;
      }
      if ((item.kind === "ValDecl") && item.name && item.init && this.inlineVals) {
        const optimizedInit = this.optimizeNode(item.init, env);
        const lit = literalValue(optimizedInit);
        const rest = items.slice(i + 1);
        const usedLater = rest.some((x) => collectIdents(x).has(item.name));
        if (lit.isLiteral && !lit.unit) {
          env.set(item.name, optimizedInit);
          if (!usedLater && this.deadCode) {
            this.stats.deadRemoved++;
            continue;
          }
          out.push({ ...item, init: optimizedInit });
          continue;
        }
        if (!usedLater && isPure(optimizedInit) && this.deadCode && i < items.length - 1) {
          this.stats.deadRemoved++;
          continue;
        }
        out.push({ ...item, init: optimizedInit });
        continue;
      }
      const optimized = this.optimizeNode(item, env);
      out.push(optimized);
      if (["Return", "Throw", "Break", "Continue"].includes(item.kind)) terminated = true;
    }
    return out;
  }
  optimizeBinary(n, env) {
    const left = this.optimizeNode(n.left, env);
    const right = this.optimizeNode(n.right, env);
    const rebuilt = { ...n, left, right };
    if (!this.foldConstants) return rebuilt;
    if (n.op === "&&") {
      const l = literalValue(left);
      if (l.isLiteral && l.value === false) { this.stats.folded++; return makeLiteral(false, n.pos); }
      if (l.isLiteral && l.value === true) { this.stats.identities++; return right; }
    }
    if (n.op === "||") {
      const l = literalValue(left);
      if (l.isLiteral && l.value === true) { this.stats.folded++; return makeLiteral(true, n.pos); }
      if (l.isLiteral && l.value === false) { this.stats.identities++; return right; }
    }
    const l = literalValue(left);
    const r = literalValue(right);
    if (l.isLiteral && r.isLiteral && !l.unit && !r.unit) {
      const folded = this.foldBinary(n.op, l.value, r.value, n.pos);
      if (folded) {
        this.stats.folded++;
        return folded;
      }
    }
    if (n.op === "+" && r.isLiteral && r.value === 0 && isPure(left)) { this.stats.identities++; return left; }
    if (n.op === "+" && l.isLiteral && l.value === 0 && isPure(right)) { this.stats.identities++; return right; }
    if (n.op === "-" && r.isLiteral && r.value === 0) { this.stats.identities++; return left; }
    if (n.op === "*" && r.isLiteral && r.value === 1) { this.stats.identities++; return left; }
    if (n.op === "*" && l.isLiteral && l.value === 1) { this.stats.identities++; return right; }
    if (n.op === "*" && r.isLiteral && r.value === 0 && isPure(left)) { this.stats.identities++; return makeLiteral(0, n.pos); }
    if (n.op === "*" && l.isLiteral && l.value === 0 && isPure(right)) { this.stats.identities++; return makeLiteral(0, n.pos); }
    if (n.op === "/" && r.isLiteral && r.value === 1) { this.stats.identities++; return left; }
    if (n.op === "++" && left.kind === "Call" && left.callee.kind === "Ident" && left.callee.name === "List" && left.args.length === 0) {
      this.stats.identities++;
      return right;
    }
    if (n.op === "++" && right.kind === "Call" && right.callee.kind === "Ident" && right.callee.name === "List" && right.args.length === 0) {
      this.stats.identities++;
      return left;
    }
    return rebuilt;
  }
  foldBinary(op, a, b, pos) {
    switch (op) {
      case "+":
        if (typeof a === "string" || typeof b === "string") return makeLiteral(String(a) + String(b), pos);
        if (typeof a === "number" && typeof b === "number") return makeLiteral(a + b, pos);
        return null;
      case "-": return typeof a === "number" && typeof b === "number" ? makeLiteral(a - b, pos) : null;
      case "*": return typeof a === "number" && typeof b === "number" ? makeLiteral(a * b, pos) : null;
      case "/":
        if (typeof a !== "number" || typeof b !== "number" || b === 0) return null;
        return makeLiteral(Number.isInteger(a) && Number.isInteger(b) ? Math.trunc(a / b) : a / b, pos);
      case "%":
        if (typeof a !== "number" || typeof b !== "number" || b === 0) return null;
        return makeLiteral(a % b, pos);
      case "==": return makeLiteral(a === b, pos);
      case "!=": return makeLiteral(a !== b, pos);
      case "<": return makeLiteral(a < b, pos);
      case ">": return makeLiteral(a > b, pos);
      case "<=": return makeLiteral(a <= b, pos);
      case ">=": return makeLiteral(a >= b, pos);
      case "&&": return makeLiteral(Boolean(a && b), pos);
      case "||": return makeLiteral(Boolean(a || b), pos);
      case "++":
        if (typeof a === "string" && typeof b === "string") return makeLiteral(a + b, pos);
        return null;
      default: return null;
    }
  }
  optimizeUnary(n, env) {
    const expr = this.optimizeNode(n.expr, env);
    const lit = literalValue(expr);
    if (this.foldConstants && lit.isLiteral && !lit.unit) {
      if (n.op === "-" && typeof lit.value === "number") { this.stats.folded++; return makeLiteral(-lit.value, n.pos); }
      if (n.op === "!" && typeof lit.value === "boolean") { this.stats.folded++; return makeLiteral(!lit.value, n.pos); }
      if (n.op === "+" && typeof lit.value === "number") { this.stats.folded++; return makeLiteral(lit.value, n.pos); }
    }
    if (n.op === "!" && expr.kind === "Unary" && expr.op === "!") {
      this.stats.identities++;
      return expr.expr;
    }
    if (n.op === "-" && expr.kind === "Unary" && expr.op === "-") {
      this.stats.identities++;
      return expr.expr;
    }
    return { ...n, expr };
  }
  optimizeIf(n, env) {
    const cond = this.optimizeNode(n.cond, env);
    const lit = literalValue(cond);
    if (this.deadCode && lit.isLiteral && typeof lit.value === "boolean") {
      this.stats.deadRemoved++;
      if (lit.value) return this.optimizeNode(n.thenBranch, env);
      if (n.elseBranch) return this.optimizeNode(n.elseBranch, env);
      return node("UnitLit", {}, n.pos);
    }
    return {
      ...n,
      cond,
      thenBranch: this.optimizeNode(n.thenBranch, env),
      elseBranch: n.elseBranch ? this.optimizeNode(n.elseBranch, env) : null,
    };
  }
  optimizeCall(n, env) {
    const callee = this.optimizeNode(n.callee, env);
    const args = n.args.map((a) => ({ ...a, value: this.optimizeNode(a.value, env) }));
    if (this.betaReduce && callee.kind === "Lambda" && callee.params.length === args.length) {
      const allPure = args.every((a) => isPure(a.value));
      const paramUses = callee.params.map((p) => {
        let count = 0;
        walk(callee.body, (x) => { if (x.kind === "Ident" && x.name === p.name) count++; });
        return count;
      });
      if (allPure && paramUses.every((c) => c <= 1)) {
        const substEnv = new Map(env);
        callee.params.forEach((p, i) => substEnv.set(p.name, args[i].value));
        this.stats.betaReduced++;
        return this.optimizeNode(callee.body, substEnv);
      }
    }
    if (callee.kind === "Select" && callee.name === "length") {
      const target = callee.target;
      if (target.kind === "Call" && target.callee.kind === "Ident" && target.callee.name === "List") {
        this.stats.folded++;
        return makeLiteral(target.args.length, n.pos);
      }
      const lit = literalValue(target);
      if (lit.isLiteral && typeof lit.value === "string") {
        this.stats.folded++;
        return makeLiteral(lit.value.length, n.pos);
      }
    }
    return { ...n, callee, args };
  }
}
export function optimize(program, options = {}) {
  return new Optimizer(options).optimize(program);
}
