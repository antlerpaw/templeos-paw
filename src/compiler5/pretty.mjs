import { showType, showScheme } from './types.mjs';
import { showValue } from './builtins.mjs';

export { showType, showScheme, showValue };
const PRECEDENCE = {
  '$': 0, '$!': 0, '>>=': 1, '>>': 1, '||': 2, '&&': 3,
  '==': 4, '/=': 4, '<': 4, '<=': 4, '>': 4, '>=': 4,
  '++': 5, ':': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7,
  '^': 8, '.': 9,
};
export function prettyExpr(expr, prec = 0) {
  if (!expr) return '';
  switch (expr.kind) {
    case 'lit':
      return prettyLiteral(expr);
    case 'var':
      return /^[A-Za-z_]/.test(expr.name) ? expr.name : `(${expr.name})`;
    case 'lam': {
      const pats = expr.pats.map(prettyPattern).join(' ');
      const text = `\\${pats} -> ${prettyExpr(expr.body, 0)}`;
      return prec > 0 ? `(${text})` : text;
    }
    case 'app': {
      const text = `${prettyExpr(expr.fn, 10)} ${prettyExpr(expr.arg, 11)}`;
      return prec > 10 ? `(${text})` : text;
    }
    case 'infix': {
      const opPrec = PRECEDENCE[expr.op] ?? 5;
      const text = `${prettyExpr(expr.left, opPrec)} ${expr.op} ${prettyExpr(expr.right, opPrec + 1)}`;
      return prec > opPrec ? `(${text})` : text;
    }
    case 'if': {
      const text = `if ${prettyExpr(expr.cond, 0)} then ${prettyExpr(expr.then, 0)}`
        + ` else ${prettyExpr(expr.els, 0)}`;
      return prec > 0 ? `(${text})` : text;
    }
    case 'let': {
      const bindings = expr.bindings.map(prettyBinding).join('; ');
      const text = `let { ${bindings} } in ${prettyExpr(expr.body, 0)}`;
      return prec > 0 ? `(${text})` : text;
    }
    case 'case': {
      const alts = expr.alts.map((alt) => {
        const guard = alt.guard ? ` | ${prettyExpr(alt.guard, 0)}` : '';
        return `${prettyPattern(alt.pat)}${guard} -> ${prettyExpr(alt.expr, 0)}`;
      }).join('; ');
      const text = `case ${prettyExpr(expr.scrut, 0)} of { ${alts} }`;
      return prec > 0 ? `(${text})` : text;
    }
    case 'list':
      return `[${expr.elems.map((e) => prettyExpr(e, 0)).join(', ')}]`;
    case 'tuple':
      if (expr.elems.length === 0) return '()';
      return `(${expr.elems.map((e) => prettyExpr(e, 0)).join(', ')})`;
    case 'range': {
      const from = prettyExpr(expr.from, 0);
      const step = expr.step ? `, ${prettyExpr(expr.step, 0)}` : '';
      const to = expr.to ? prettyExpr(expr.to, 0) : '';
      return `[${from}${step}..${to}]`;
    }
    case 'comp': {
      const quals = expr.quals.map(prettyQualifier).join(', ');
      return `[${prettyExpr(expr.body, 0)} | ${quals}]`;
    }
    case 'do': {
      const stmts = expr.stmts.map(prettyDoStmt).join('; ');
      const text = `do { ${stmts} }`;
      return prec > 0 ? `(${text})` : text;
    }
    case 'section': {
      if (expr.left) return `(${prettyExpr(expr.left, 0)} ${expr.op})`;
      if (expr.right) return `(${expr.op} ${prettyExpr(expr.right, 0)})`;
      return `(${expr.op})`;
    }
    case 'neg':
      return `-${prettyExpr(expr.expr, 11)}`;
    case 'ann':
      return `(${prettyExpr(expr.expr, 0)} :: ${prettyTypeExpr(expr.type)})`;
    case 'where': {
      const bindings = expr.bindings.map(prettyBinding).join('; ');
      return `${prettyExpr(expr.expr, 0)} where { ${bindings} }`;
    }
    default:
      return `<${expr.kind}>`;
  }
}
export function prettyLiteral(expr) {
  if (expr.litType === 'string') return JSON.stringify(expr.value);
  if (expr.litType === 'char') return `'${expr.value}'`;
  return String(expr.value);
}
export function prettyPattern(pat) {
  switch (pat.kind) {
    case 'pwild':
      return '_';
    case 'pvar':
      return pat.name;
    case 'plit':
      return prettyLiteral(pat);
    case 'pctor': {
      if (pat.name === 'Nil') return '[]';
      if (pat.name === 'Cons') {
        return `(${prettyPattern(pat.args[0])} : ${prettyPattern(pat.args[1])})`;
      }
      if (pat.args.length === 0) return pat.name;
      return `${pat.name} ${pat.args.map((a) => prettyPatternAtom(a)).join(' ')}`;
    }
    case 'plist':
      return `[${pat.elems.map(prettyPattern).join(', ')}]`;
    case 'pcons':
      return `(${prettyPattern(pat.head)} : ${prettyPattern(pat.tail)})`;
    case 'ptuple':
      if (pat.elems.length === 0) return '()';
      return `(${pat.elems.map(prettyPattern).join(', ')})`;
    case 'pas':
      return `${pat.name}@${prettyPatternAtom(pat.pat)}`;
    case 'pneg':
      return `-${prettyPattern(pat.pat)}`;
    default:
      return `<${pat.kind}>`;
  }
}
function prettyPatternAtom(pat) {
  const text = prettyPattern(pat);
  if (pat.kind === 'pctor' && pat.args.length > 0 && pat.name !== 'Cons') {
    return `(${text})`;
  }
  return text;
}
export function prettyBinding(bind) {
  if (bind.kind === 'patBinding') {
    return `${prettyPattern(bind.pat)} = ${prettyExpr(bind.expr, 0)}`;
  }
  if (bind.expr && !bind.equations) {
    return `${bind.name} = ${prettyExpr(bind.expr, 0)}`;
  }
  return (bind.equations || []).map((eq) => {
    const pats = eq.pats.map(prettyPatternAtom).join(' ');
    const guard = eq.guard ? ` | ${prettyExpr(eq.guard, 0)}` : '';
    const where = eq.where && eq.where.length > 0
      ? ` where { ${eq.where.map(prettyBinding).join('; ')} }`
      : '';
    return `${bind.name}${pats ? ` ${pats}` : ''}${guard} = ${prettyExpr(eq.expr, 0)}${where}`;
  }).join('; ');
}
export function prettyQualifier(qual) {
  if (qual.kind === 'gen') return `${prettyPattern(qual.pat)} <- ${prettyExpr(qual.expr, 0)}`;
  if (qual.kind === 'guard') return prettyExpr(qual.expr, 0);
  if (qual.kind === 'letq') {
    return `let { ${qual.bindings.map(prettyBinding).join('; ')} }`;
  }
  return `<${qual.kind}>`;
}
export function prettyDoStmt(stmt) {
  if (stmt.kind === 'bind') return `${prettyPattern(stmt.pat)} <- ${prettyExpr(stmt.expr, 0)}`;
  if (stmt.kind === 'letstmt') {
    return `let { ${stmt.bindings.map(prettyBinding).join('; ')} }`;
  }
  return prettyExpr(stmt.expr, 0);
}
export function prettyTypeExpr(typeExpr, prec = 0) {
  switch (typeExpr.kind) {
    case 'tvar':
      return typeExpr.name;
    case 'tcon': {
      if (typeExpr.args.length === 0) return typeExpr.name;
      const text = `${typeExpr.name} ${typeExpr.args.map((a) => prettyTypeExpr(a, 2)).join(' ')}`;
      return prec > 1 ? `(${text})` : text;
    }
    case 'tapp': {
      const text = `${prettyTypeExpr(typeExpr.fn, 2)} ${typeExpr.args.map((a) => prettyTypeExpr(a, 2)).join(' ')}`;
      return prec > 1 ? `(${text})` : text;
    }
    case 'tlist':
      return `[${prettyTypeExpr(typeExpr.elem, 0)}]`;
    case 'ttuple':
      return `(${typeExpr.elems.map((e) => prettyTypeExpr(e, 0)).join(', ')})`;
    case 'tfun': {
      const text = `${prettyTypeExpr(typeExpr.left, 1)} -> ${prettyTypeExpr(typeExpr.right, 0)}`;
      return prec > 0 ? `(${text})` : text;
    }
    case 'tconstrained': {
      const parts = typeExpr.constraints.map((c) => (
        `${c.className} ${c.args.map((a) => prettyTypeExpr(a, 2)).join(' ')}`
      ));
      const prefix = parts.length === 1 ? `${parts[0]} => ` : `(${parts.join(', ')}) => `;
      return prefix + prettyTypeExpr(typeExpr.type, 0);
    }
    default:
      return `<${typeExpr.kind}>`;
  }
}
export function prettyDecl(decl) {
  switch (decl.kind) {
    case 'data': {
      const ctors = decl.ctors.map((ctor) => {
        const fields = ctor.fields.map((f) => prettyTypeExpr(f, 2)).join(' ');
        return fields ? `${ctor.name} ${fields}` : ctor.name;
      }).join(' | ');
      const deriving = decl.deriving && decl.deriving.length > 0
        ? ` deriving (${decl.deriving.join(', ')})`
        : '';
      const params = decl.params.length > 0 ? ` ${decl.params.join(' ')}` : '';
      return `data ${decl.name}${params} = ${ctors}${deriving}`;
    }
    case 'typeAlias': {
      const params = decl.params.length > 0 ? ` ${decl.params.join(' ')}` : '';
      return `type ${decl.name}${params} = ${prettyTypeExpr(decl.type, 0)}`;
    }
    case 'class': {
      const methods = decl.methods.map((m) => `${m.name} :: ${prettyTypeExpr(m.type, 0)}`).join('; ');
      return `class ${decl.name} ${decl.params.join(' ')} where { ${methods} }`;
    }
    case 'instance': {
      const methods = decl.methods.map(prettyBinding).join('; ');
      return `instance ${decl.className} ${prettyTypeExpr(decl.type, 2)} where { ${methods} }`;
    }
    case 'sig':
      return `${decl.name} :: ${prettyTypeExpr(decl.type, 0)}`;
    case 'bind':
      return decl.bindings.map(prettyBinding).join('\n');
    default:
      return `<${decl.kind}>`;
  }
}
export function prettyProgram(program) {
  return program.decls.map(prettyDecl).join('\n');
}
export function prettyScheme(name, scheme) {
  return `${name} :: ${showScheme(scheme)}`;
}
export function formatResult(valueText, typeText) {
  return `${valueText} :: ${typeText}`;
}
