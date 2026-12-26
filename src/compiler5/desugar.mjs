import * as A from './ast.mjs';
import { ParseError } from './errors.mjs';

export function desugarProgram(program) {
  return {
    kind: 'program',
    decls: program.decls.map(desugarDecl),
  };
}
export function desugarDecl(decl) {
  switch (decl.kind) {
    case 'bind':
      return { ...decl, bindings: decl.bindings.flatMap(desugarBinding) };
    case 'instance':
      return { ...decl, methods: desugarBindings(decl.methods) };
    case 'data':
    case 'typeAlias':
    case 'class':
    case 'sig':
      return decl;
    default:
      return decl;
  }
}
export function desugarBinding(bind) {
  if (bind.kind === 'patBinding') {
    const names = [...A.patternNames(bind.pat)];
    if (names.length === 0) {
      return [{
        kind: 'binding',
        name: A.freshName('pat'),
        expr: A.caseE(desugarExpr(bind.expr), [
          A.node('alt', { pat: desugarPattern(bind.pat), guard: null, expr: A.tupleE([], bind.pos), where: [] }, bind.pos),
        ], bind.pos),
        pos: bind.pos,
        patBinding: true,
      }];
    }
    return names.map((name) => ({
      kind: 'binding',
      name,
      expr: A.caseE(desugarExpr(bind.expr), [
        A.node('alt', {
          pat: desugarPattern(bind.pat),
          guard: null,
          expr: A.varE(name, bind.pos),
          where: [],
        }, bind.pos),
      ], bind.pos),
      pos: bind.pos,
      patBinding: true,
    }));
  }
  const expr = equationsToExpr(bind.name, bind.equations, bind.pos);
  return [{
    kind: 'binding',
    name: bind.name,
    expr,
    equations: bind.equations,
    pos: bind.pos,
  }];
}
export function equationsToExpr(name, equations, pos) {
  if (equations.length === 0) {
    throw new ParseError(`definition of '${name}' has no equations`, pos);
  }
  const arity = equations[0].pats.length;
  for (const eq of equations) {
    if (eq.pats.length !== arity) {
      throw new ParseError(
        `equations for '${name}' have different numbers of arguments`,
        eq.pos,
      );
    }
  }
  if (equations.length === 1) {
    const eq = equations[0];
    let body = desugarExpr(eq.expr);
    if ((eq.where || []).length > 0) {
      body = A.letE(desugarBindings(eq.where), body, eq.pos);
    }
    if (eq.guard) {
      body = A.ifE(
        desugarExpr(eq.guard),
        body,
        A.app(A.varE('error', eq.pos), A.lit(`guard failed in ${name}`, 'string', eq.pos), eq.pos),
        eq.pos,
      );
    }
    return wrapLambda(eq.pats.map(desugarPattern), body, pos);
  }
  const vars = [];
  for (let i = 0; i < arity; i += 1) vars.push(A.freshName('arg'));
  const scrut = arity === 0
    ? A.tupleE([], pos)
    : arity === 1
      ? A.varE(vars[0], pos)
      : A.tupleE(vars.map((v) => A.varE(v, pos)), pos);
  const alts = equations.map((eq) => {
    let body = desugarExpr(eq.expr);
    if ((eq.where || []).length > 0) {
      body = A.letE(desugarBindings(eq.where), body, eq.pos);
    }
    const pat = arity === 0
      ? A.ptuple([], eq.pos)
      : arity === 1
        ? desugarPattern(eq.pats[0])
        : A.ptuple(eq.pats.map(desugarPattern), eq.pos);
    return A.node('alt', {
      pat,
      guard: eq.guard ? desugarExpr(eq.guard) : null,
      expr: body,
      where: [],
    }, eq.pos);
  });
  const body = A.caseE(scrut, alts, pos);
  return wrapLambda(vars.map((v) => A.pvar(v, pos)), body, pos);
}
export function desugarBindings(bindings) {
  const merged = [];
  const byName = new Map();
  for (const bind of bindings) {
    if (bind.kind === 'binding' && byName.has(bind.name)) {
      byName.get(bind.name).equations.push(...bind.equations);
    } else if (bind.kind === 'binding') {
      const copy = { ...bind, equations: [...bind.equations] };
      byName.set(bind.name, copy);
      merged.push(copy);
    } else {
      merged.push(bind);
    }
  }
  return merged.flatMap(desugarBindingCore);
}
function desugarBindingCore(bind) {
  if (bind.kind === 'patBinding') {
    return [{
      kind: 'patBinding',
      pat: desugarPattern(bind.pat),
      expr: desugarExpr(bind.expr),
      pos: bind.pos,
    }];
  }
  return desugarBinding(bind);
}
export function wrapLambda(pats, body, pos) {
  let result = body;
  for (let i = pats.length - 1; i >= 0; i -= 1) {
    result = A.lam([pats[i]], result, pos);
  }
  return result;
}
export function desugarPattern(pat) {
  switch (pat.kind) {
    case 'plist': {
      let result = A.pctor('Nil', [], pat.pos);
      for (let i = pat.elems.length - 1; i >= 0; i -= 1) {
        result = A.pctor('Cons', [desugarPattern(pat.elems[i]), result], pat.pos);
      }
      return result;
    }
    case 'pcons':
      return A.pctor('Cons', [desugarPattern(pat.head), desugarPattern(pat.tail)], pat.pos);
    case 'pctor':
      return A.pctor(pat.name, pat.args.map(desugarPattern), pat.pos);
    case 'ptuple':
      return A.ptuple(pat.elems.map(desugarPattern), pat.pos);
    case 'pas':
      return A.pas(pat.name, desugarPattern(pat.pat), pat.pos);
    case 'pneg':
      return desugarPattern(pat.pat);
    default:
      return pat;
  }
}
export function listToCons(elems, pos) {
  let result = A.varE('Nil', pos);
  for (let i = elems.length - 1; i >= 0; i -= 1) {
    result = A.appMany(A.varE('Cons', pos), [elems[i], result], pos);
  }
  return result;
}
export function desugarExpr(expr) {
  switch (expr.kind) {
    case 'lit':
    case 'var':
      return expr;
    case 'lam':
      return wrapLambda(
        expr.pats.map(desugarPattern),
        desugarExpr(expr.body),
        expr.pos,
      );
    case 'app':
      return A.app(desugarExpr(expr.fn), desugarExpr(expr.arg), expr.pos);
    case 'infix':
      return desugarInfix(expr);
    case 'if':
      return A.ifE(
        desugarExpr(expr.cond),
        desugarExpr(expr.then),
        desugarExpr(expr.els),
        expr.pos,
      );
    case 'let':
      return A.letE(
        desugarBindings(expr.bindings),
        desugarExpr(expr.body),
        expr.pos,
      );
    case 'where':
      return A.letE(
        desugarBindings(expr.bindings),
        desugarExpr(expr.expr),
        expr.pos,
      );
    case 'case':
      return A.caseE(
        desugarExpr(expr.scrut),
        expr.alts.map((alt) => {
          let body = desugarExpr(alt.expr);
          if ((alt.where || []).length > 0) {
            body = A.letE(desugarBindings(alt.where), body, alt.pos);
          }
          return A.node('alt', {
            pat: desugarPattern(alt.pat),
            guard: alt.guard ? desugarExpr(alt.guard) : null,
            expr: body,
            where: [],
          }, alt.pos);
        }),
        expr.pos,
      );
    case 'list':
      return listToCons(expr.elems.map(desugarExpr), expr.pos);
    case 'tuple':
      return A.tupleE(expr.elems.map(desugarExpr), expr.pos);
    case 'range':
      return desugarRange(expr);
    case 'comp':
      return desugarComp(expr.body, expr.quals, expr.pos);
    case 'do':
      return desugarDo(expr.stmts, expr.pos);
    case 'section':
      return desugarSection(expr);
    case 'neg':
      return A.app(A.varE('negate', expr.pos), desugarExpr(expr.expr), expr.pos);
    case 'ann':
      return A.annE(desugarExpr(expr.expr), expr.type, expr.pos);
    default:
      return expr;
  }
}
export function desugarInfix(expr) {
  const left = desugarExpr(expr.left);
  const right = desugarExpr(expr.right);
  switch (expr.op) {
    case ':':
      return A.appMany(A.varE('Cons', expr.pos), [left, right], expr.pos);
    case '&&':
      return A.ifE(left, right, A.varE('False', expr.pos), expr.pos);
    case '||':
      return A.ifE(left, A.varE('True', expr.pos), right, expr.pos);
    case '$':
      return A.app(left, right, expr.pos);
    default:
      return A.appMany(A.varE(expr.op, expr.pos), [left, right], expr.pos);
  }
}
export function desugarSection(expr) {
  const fresh = A.freshName('sec');
  const variable = A.varE(fresh, expr.pos);
  let body;
  if (expr.left && !expr.right) {
    body = desugarInfix(A.infix(expr.op, expr.left, variable, expr.pos));
  } else if (expr.right && !expr.left) {
    body = desugarInfix(A.infix(expr.op, variable, expr.right, expr.pos));
  } else {
    body = A.varE(expr.op, expr.pos);
  }
  return A.lam([A.pvar(fresh, expr.pos)], body, expr.pos);
}
export function desugarRange(expr) {
  const from = desugarExpr(expr.from);
  if (expr.step && expr.to) {
    return A.appMany(
      A.varE('enumFromThenTo', expr.pos),
      [from, desugarExpr(expr.step), desugarExpr(expr.to)],
      expr.pos,
    );
  }
  if (expr.step) {
    return A.appMany(
      A.varE('enumFromThen', expr.pos),
      [from, desugarExpr(expr.step)],
      expr.pos,
    );
  }
  if (expr.to) {
    return A.appMany(
      A.varE('enumFromTo', expr.pos),
      [from, desugarExpr(expr.to)],
      expr.pos,
    );
  }
  return A.app(A.varE('enumFrom', expr.pos), from, expr.pos);
}
export function desugarComp(body, quals, pos) {
  if (quals.length === 0) {
    return listToCons([desugarExpr(body)], pos);
  }
  const [first, ...rest] = quals;
  if (first.kind === 'guard') {
    return A.ifE(
      desugarExpr(first.expr),
      desugarComp(body, rest, pos),
      A.varE('Nil', pos),
      pos,
    );
  }
  if (first.kind === 'letq') {
    return A.letE(
      desugarBindings(first.bindings),
      desugarComp(body, rest, pos),
      pos,
    );
  }
  if (first.kind === 'gen') {
    const pat = desugarPattern(first.pat);
    let fn;
    if (pat.kind === 'pvar' || pat.kind === 'pwild') {
      fn = A.lam([pat], desugarComp(body, rest, pos), pos);
    } else {
      const fresh = A.freshName('comp');
      fn = A.lam([A.pvar(fresh, pos)], A.caseE(A.varE(fresh, pos), [
        A.node('alt', { pat, guard: null, expr: desugarComp(body, rest, pos), where: [] }, pos),
        A.node('alt', { pat: A.pwild(pos), guard: null, expr: A.varE('Nil', pos), where: [] }, pos),
      ], pos), pos);
    }
    return A.appMany(
      A.varE('concatMap', pos),
      [fn, desugarExpr(first.expr)],
      pos,
    );
  }
  throw new ParseError(`unknown list comprehension qualifier ${first.kind}`, pos);
}
export function desugarDo(stmts, pos) {
  if (stmts.length === 0) {
    throw new ParseError('empty do block', pos);
  }
  const [first, ...rest] = stmts;
  if (rest.length === 0) {
    if (first.kind !== 'exprstmt') {
      throw new ParseError('do block must end with an expression', first.pos);
    }
    return desugarExpr(first.expr);
  }
  if (first.kind === 'letstmt') {
    return A.letE(
      desugarBindings(first.bindings),
      desugarDo(rest, pos),
      first.pos,
    );
  }
  if (first.kind === 'bind') {
    const fn = A.lam([desugarPattern(first.pat)], desugarDo(rest, pos), first.pos);
    return A.appMany(A.varE('>>=', first.pos), [desugarExpr(first.expr), fn], first.pos);
  }
  if (first.kind === 'exprstmt') {
    return A.appMany(
      A.varE('>>', first.pos),
      [desugarExpr(first.expr), desugarDo(rest, pos)],
      first.pos,
    );
  }
  throw new ParseError(`unknown do statement ${first.kind}`, first.pos);
}
export function isCoreExpr(expr) {
  const banned = new Set(['infix', 'list', 'range', 'comp', 'do', 'section', 'neg', 'where']);
  let core = true;
  A.walkExpr(expr, (node) => {
    if (banned.has(node.kind)) core = false;
  });
  return core;
}
export function collectBindingNames(decls) {
  const names = [];
  for (const decl of decls) {
    if (decl.kind === 'bind') {
      for (const b of decl.bindings) names.push(b.name);
    }
  }
  return names;
}
