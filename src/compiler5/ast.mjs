export function node(kind, fields, pos = null) {
  return { kind, ...fields, pos };
}
export const lit = (value, litType, pos) => node('lit', { value, litType }, pos);
export const varE = (name, pos) => node('var', { name }, pos);
export const lam = (pats, body, pos) => node('lam', { pats, body }, pos);
export const app = (fn, arg, pos) => node('app', { fn, arg }, pos);
export const appMany = (fn, args, pos) => args.reduce((f, a) => app(f, a, pos || a.pos), fn);
export const infix = (op, left, right, pos) => node('infix', { op, left, right }, pos);
export const ifE = (cond, then, els, pos) => node('if', { cond, then, els }, pos);
export const letE = (bindings, body, pos) => node('let', { bindings, body }, pos);
export const caseE = (scrut, alts, pos) => node('case', { scrut, alts }, pos);
export const listE = (elems, pos) => node('list', { elems }, pos);
export const tupleE = (elems, pos) => node('tuple', { elems }, pos);
export const compE = (body, quals, pos) => node('comp', { body, quals }, pos);
export const doE = (stmts, pos) => node('do', { stmts }, pos);
export const rangeE = (from, step, to, pos) => node('range', { from, step, to }, pos);
export const sectionE = (op, left, right, pos) => node('section', { op, left, right }, pos);
export const negE = (expr, pos) => node('neg', { expr }, pos);
export const annE = (expr, type, pos) => node('ann', { expr, type }, pos);
export const whereE = (expr, bindings, pos) => node('where', { expr, bindings }, pos);
export const pvar = (name, pos) => node('pvar', { name }, pos);
export const pwild = (pos) => node('pwild', {}, pos);
export const plit = (value, litType, pos) => node('plit', { value, litType }, pos);
export const pctor = (name, args, pos) => node('pctor', { name, args }, pos);
export const plist = (elems, pos) => node('plist', { elems }, pos);
export const pcons = (head, tail, pos) => node('pcons', { head, tail }, pos);
export const ptuple = (elems, pos) => node('ptuple', { elems }, pos);
export const pas = (name, pat, pos) => node('pas', { name, pat }, pos);
export const pneg = (pat, pos) => node('pneg', { pat }, pos);
export function binding(name, equations, pos) {
  return node('binding', { name, equations }, pos);
}
export function equation(pats, guard, expr, where, pos) {
  return node('equation', { pats, guard, expr, where: where || [] }, pos);
}
export function patternNames(pat, out = new Set()) {
  if (!pat) return out;
  switch (pat.kind) {
    case 'pvar':
      out.add(pat.name);
      break;
    case 'pas':
      out.add(pat.name);
      patternNames(pat.pat, out);
      break;
    case 'pctor':
      for (const a of pat.args) patternNames(a, out);
      break;
    case 'plist':
    case 'ptuple':
      for (const e of pat.elems) patternNames(e, out);
      break;
    case 'pcons':
      patternNames(pat.head, out);
      patternNames(pat.tail, out);
      break;
    case 'pneg':
      patternNames(pat.pat, out);
      break;
    default:
      break;
  }
  return out;
}
export function bindingNames(bindings) {
  const names = [];
  for (const b of bindings) {
    if (b.pat) {
      for (const n of patternNames(b.pat)) names.push(n);
    } else {
      names.push(b.name);
    }
  }
  return names;
}
export function freeVars(expr, bound = new Set(), out = new Set()) {
  if (!expr || typeof expr !== 'object') return out;
  const withBound = (names, fn) => {
    const next = new Set(bound);
    for (const n of names) next.add(n);
    fn(next);
  };
  switch (expr.kind) {
    case 'var':
      if (!bound.has(expr.name)) out.add(expr.name);
      break;
    case 'lit':
      break;
    case 'lam': {
      const names = new Set();
      for (const p of expr.pats) patternNames(p, names);
      withBound(names, (b) => freeVars(expr.body, b, out));
      break;
    }
    case 'app':
      freeVars(expr.fn, bound, out);
      freeVars(expr.arg, bound, out);
      break;
    case 'infix':
      if (!bound.has(expr.op)) out.add(expr.op);
      freeVars(expr.left, bound, out);
      freeVars(expr.right, bound, out);
      break;
    case 'if':
      freeVars(expr.cond, bound, out);
      freeVars(expr.then, bound, out);
      freeVars(expr.els, bound, out);
      break;
    case 'let':
    case 'where': {
      const names = bindingNames(expr.bindings);
      withBound(names, (b) => {
        for (const bind of expr.bindings) bindingFreeVars(bind, b, out);
        freeVars(expr.kind === 'let' ? expr.body : expr.expr, b, out);
      });
      break;
    }
    case 'case':
      freeVars(expr.scrut, bound, out);
      for (const alt of expr.alts) {
        withBound(patternNames(alt.pat), (b) => {
          if (alt.guard) freeVars(alt.guard, b, out);
          freeVars(alt.expr, b, out);
          for (const bind of alt.where || []) bindingFreeVars(bind, b, out);
        });
      }
      break;
    case 'list':
    case 'tuple':
      for (const e of expr.elems) freeVars(e, bound, out);
      break;
    case 'range':
      freeVars(expr.from, bound, out);
      if (expr.step) freeVars(expr.step, bound, out);
      if (expr.to) freeVars(expr.to, bound, out);
      break;
    case 'comp': {
      let scope = new Set(bound);
      for (const q of expr.quals) {
        if (q.kind === 'gen') {
          freeVars(q.expr, scope, out);
          scope = new Set(scope);
          for (const n of patternNames(q.pat)) scope.add(n);
        } else if (q.kind === 'guard') {
          freeVars(q.expr, scope, out);
        } else if (q.kind === 'letq') {
          const names = bindingNames(q.bindings);
          const inner = new Set(scope);
          for (const n of names) inner.add(n);
          for (const bind of q.bindings) bindingFreeVars(bind, inner, out);
          scope = inner;
        }
      }
      freeVars(expr.body, scope, out);
      break;
    }
    case 'do': {
      let scope = new Set(bound);
      for (const stmt of expr.stmts) {
        if (stmt.kind === 'bind') {
          freeVars(stmt.expr, scope, out);
          scope = new Set(scope);
          for (const n of patternNames(stmt.pat)) scope.add(n);
        } else if (stmt.kind === 'letstmt') {
          const names = bindingNames(stmt.bindings);
          const inner = new Set(scope);
          for (const n of names) inner.add(n);
          for (const bind of stmt.bindings) bindingFreeVars(bind, inner, out);
          scope = inner;
        } else {
          freeVars(stmt.expr, scope, out);
        }
      }
      break;
    }
    case 'section':
      if (!bound.has(expr.op)) out.add(expr.op);
      if (expr.left) freeVars(expr.left, bound, out);
      if (expr.right) freeVars(expr.right, bound, out);
      break;
    case 'neg':
    case 'ann':
      freeVars(expr.expr, bound, out);
      break;
    default:
      break;
  }
  return out;
}
export function bindingFreeVars(bind, bound, out = new Set()) {
  if (bind.pat) {
    return freeVars(bind.expr, bound, out);
  }
  for (const eq of bind.equations) {
    const names = new Set();
    for (const p of eq.pats) patternNames(p, names);
    const whereNames = bindingNames(eq.where || []);
    const scope = new Set(bound);
    for (const n of names) scope.add(n);
    for (const n of whereNames) scope.add(n);
    if (eq.guard) freeVars(eq.guard, scope, out);
    freeVars(eq.expr, scope, out);
    for (const wb of eq.where || []) bindingFreeVars(wb, scope, out);
  }
  return out;
}
export function declFreeVars(decl) {
  const out = new Set();
  if (decl.kind === 'bind') {
    for (const b of decl.bindings) bindingFreeVars(b, new Set(), out);
  } else if (decl.kind === 'instance') {
    for (const b of decl.methods) bindingFreeVars(b, new Set(), out);
  }
  return out;
}
export function walkExpr(expr, visit) {
  if (!expr || typeof expr !== 'object') return;
  visit(expr);
  const kids = [];
  for (const key of Object.keys(expr)) {
    const value = expr[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === 'object' && item.kind) kids.push(item);
      }
    } else if (value && typeof value === 'object' && value.kind) {
      kids.push(value);
    }
  }
  for (const kid of kids) walkExpr(kid, visit);
}
export function countNodes(expr) {
  let count = 0;
  walkExpr(expr, () => {
    count += 1;
  });
  return count;
}
export function cloneAst(value) {
  if (Array.isArray(value)) return value.map(cloneAst);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = cloneAst(v);
    return out;
  }
  return value;
}
let freshCounter = 0;
export function freshName(prefix = 'x') {
  freshCounter += 1;
  return `$${prefix}${freshCounter}`;
}
export function resetFreshNames() {
  freshCounter = 0;
}
export function isConstructorName(name) {
  return /^[A-Z]/.test(name);
}
export function isOperatorName(name) {
  return /^[^A-Za-z0-9_']+$/.test(name);
}
