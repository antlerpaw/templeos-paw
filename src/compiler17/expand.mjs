// Macro expansion: syntax-rules with ellipsis (nested), literal matching and
// binder hygiene (identifiers bound inside a template are renamed to fresh
// symbols, so they cannot capture use-site variables), explicit-renaming
// transformers, and expansion of derived forms (cond/case/do/and/or/...)
// into the core language shared by the evaluator and the bytecode compiler.
import {
  Sym, intern, gensymSym, isSym, isPair, NIL, isNil, Pair, list, cons,
  listToArray, listParts, arrayToList, SchemeError, equal, Vector, isVector,
} from "./values.mjs";
export const CORE_FORMS = new Set([
  "quote", "if", "begin", "lambda", "define", "set!", "let", "let*",
  "letrec", "letrec*", "cond", "case", "and", "or", "when", "unless",
  "do", "while", "until", "quasiquote", "define-syntax", "let-syntax",
  "letrec-syntax", "syntax-rules", "let-values", "let*-values",
  "define-values", "parameterize", "delay", "delay-force", "case-lambda",
  "define-record-type", "guard", "receive", "import", "export",
  "define-library", "include", "cond-expand", "syntax-error",
]);
export function isCoreFormName(name) {
  return CORE_FORMS.has(name);
}
export function formHead(expr) {
  if (isPair(expr) && isSym(expr.car)) {
    return expr.car.name;
  }
  return null;
}
export class SyntaxRules {
  constructor(literals, rules, ellipsisName = "...") {
    this.literals = literals;
    this.rules = rules;
    this.ellipsisName = ellipsisName;
  }
}
export function parseSyntaxRules(expr) {
  const parts = listToArray(expr, "syntax-rules");
  let index = 1;
  let ellipsisName = "...";
  if (index < parts.length && isSym(parts[index])) {
    ellipsisName = parts[index].name;
    index++;
  }
  if (index >= parts.length || !isPair(parts[index]) && !isNil(parts[index])) {
    throw new SchemeError("syntax-rules: missing literal list", [expr]);
  }
  const literals = listToArray(parts[index], "syntax-rules literals").map((s) => {
    if (!isSym(s)) throw new SchemeError("syntax-rules: literal must be a symbol", [s]);
    return s.name;
  });
  index++;
  const rules = [];
  for (; index < parts.length; index++) {
    const rule = listToArray(parts[index], "syntax-rules rule");
    if (rule.length !== 2) {
      throw new SchemeError("syntax-rules: rule must be (pattern template)", [parts[index]]);
    }
    rules.push({ pattern: rule[0], template: rule[1] });
  }
  if (rules.length === 0) {
    throw new SchemeError("syntax-rules: no rules", [expr]);
  }
  return new SyntaxRules(literals, rules, ellipsisName);
}
function isEllipsis(v, ellipsisName) {
  return isSym(v) && v.name === ellipsisName;
}
export function patternVariables(pattern, literals, ellipsisName, depth = 0, out = new Map()) {
  if (isSym(pattern)) {
    if (pattern.name !== "_" && !literals.includes(pattern.name) &&
        pattern.name !== ellipsisName) {
      out.set(pattern.name, depth);
    }
    return out;
  }
  if (isVector(pattern)) {
    patternVariables(arrayToList(pattern.items), literals, ellipsisName, depth, out);
    return out;
  }
  if (isPair(pattern)) {
    const { items, tail } = listParts(pattern);
    for (let i = 0; i < items.length; i++) {
      if (i + 1 < items.length && isEllipsis(items[i + 1], ellipsisName)) {
        patternVariables(items[i], literals, ellipsisName, depth + 1, out);
        i++;
      } else {
        patternVariables(items[i], literals, ellipsisName, depth, out);
      }
    }
    if (!isNil(tail)) {
      patternVariables(tail, literals, ellipsisName, depth, out);
    }
  }
  return out;
}
function matchPattern(pattern, datum, literals, ellipsisName, isTop = false) {
  if (isSym(pattern)) {
    if (pattern.name === "_") {
      return new Map();
    }
    if (literals.includes(pattern.name)) {
      if (isSym(datum) && datum.name === pattern.name) {
        return new Map();
      }
      return null;
    }
    return new Map([[pattern.name, datum]]);
  }
  if (isVector(pattern)) {
    if (!isVector(datum)) return null;
    return matchPattern(arrayToList(pattern.items), arrayToList(datum.items),
      literals, ellipsisName);
  }
  if (isPair(pattern)) {
    const { items, tail } = listParts(pattern);
    const startIndex = isTop ? 1 : 0;
    const matchDatum = isTop && isPair(datum) ? datum.cdr : datum;
    return matchList(items, startIndex, tail, matchDatum, literals, ellipsisName);
  }
  if (isNil(pattern)) {
    return isNil(datum) ? new Map() : null;
  }
  return equal(pattern, datum) ? new Map() : null;
}
function matchList(items, index, tail, datum, literals, ellipsisName) {
  if (index >= items.length) {
    if (isNil(tail)) {
      return isNil(datum) ? new Map() : null;
    }
    return matchPattern(tail, datum, literals, ellipsisName);
  }
  const pat = items[index];
  const followedByEllipsis = index + 1 < items.length &&
    isEllipsis(items[index + 1], ellipsisName);
  if (followedByEllipsis) {
    const restCount = countFixed(items, index + 2, ellipsisName);
    const datumItems = [];
    let cur = datum;
    while (isPair(cur)) {
      datumItems.push(cur.car);
      cur = cur.cdr;
    }
    if (!isNil(tail) || !isNil(cur)) {
      if (isNil(tail) && !isNil(cur)) return null;
    }
    const take = datumItems.length - restCount;
    if (take < 0) return null;
    const subVars = patternVariables(pat, literals, ellipsisName);
    const collected = new Map();
    for (const name of subVars.keys()) {
      collected.set(name, []);
    }
    for (let i = 0; i < take; i++) {
      const m = matchPattern(pat, datumItems[i], literals, ellipsisName);
      if (m === null) return null;
      for (const [name, value] of m) {
        if (!collected.has(name)) collected.set(name, []);
        collected.get(name).push(value);
      }
    }
    const restDatum = arrayToList(datumItems.slice(take), isNil(tail) ? NIL : cur);
    const rest = matchList(items, index + 2, tail, restDatum, literals, ellipsisName);
    if (rest === null) return null;
    for (const [name, value] of rest) {
      collected.set(name, value);
    }
    return collected;
  }
  if (!isPair(datum)) {
    return null;
  }
  const head = matchPattern(pat, datum.car, literals, ellipsisName);
  if (head === null) return null;
  const rest = matchList(items, index + 1, tail, datum.cdr, literals, ellipsisName);
  if (rest === null) return null;
  for (const [name, value] of rest) {
    head.set(name, value);
  }
  return head;
}
function countFixed(items, index, ellipsisName) {
  let n = 0;
  for (let i = index; i < items.length; i++) {
    if (isEllipsis(items[i], ellipsisName)) {
      continue;
    }
    if (i + 1 < items.length && isEllipsis(items[i + 1], ellipsisName)) {
      i++;
      continue;
    }
    n++;
  }
  return n;
}
function templateVars(template, varDepths, ellipsisName, out = new Set()) {
  if (isSym(template)) {
    if (varDepths.has(template.name)) out.add(template.name);
    return out;
  }
  if (isVector(template)) {
    for (const x of template.items) templateVars(x, varDepths, ellipsisName, out);
    return out;
  }
  if (isPair(template)) {
    const { items, tail } = listParts(template);
    for (const x of items) templateVars(x, varDepths, ellipsisName, out);
    if (!isNil(tail)) templateVars(tail, varDepths, ellipsisName, out);
  }
  return out;
}
function instantiate(template, bindings, varDepths, ellipsisName, depth = 0) {
  if (isSym(template)) {
    if (bindings.has(template.name) && (varDepths.get(template.name) || 0) === depth) {
      return bindings.get(template.name);
    }
    return template;
  }
  if (isVector(template)) {
    const inner = instantiate(arrayToList(template.items), bindings, varDepths, ellipsisName, depth);
    return new Vector(listToArray(inner, "vector template"));
  }
  if (isPair(template)) {
    const { items, tail } = listParts(template);
    if (items.length === 2 && isEllipsis(items[0], ellipsisName)) {
      return instantiateNoEllipsis(items[1], bindings, varDepths);
    }
    const out = [];
    for (let i = 0; i < items.length; i++) {
      if (i + 1 < items.length && isEllipsis(items[i + 1], ellipsisName)) {
        const sub = items[i];
        const vars = Array.from(templateVars(sub, varDepths, ellipsisName))
          .filter((name) => (varDepths.get(name) || 0) > depth);
        if (vars.length === 0) {
          throw new SchemeError("syntax-rules: ellipsis with no pattern variable", [template]);
        }
        const lengths = vars.map((name) => {
          const value = bindings.get(name);
          if (!Array.isArray(value)) {
            throw new SchemeError(`syntax-rules: ${name} is not an ellipsis variable`, [template]);
          }
          return value.length;
        });
        const count = lengths[0];
        if (!lengths.every((n) => n === count)) {
          throw new SchemeError("syntax-rules: ellipsis length mismatch", [template]);
        }
        for (let j = 0; j < count; j++) {
          const subBindings = new Map(bindings);
          for (const name of vars) {
            subBindings.set(name, bindings.get(name)[j]);
          }
          out.push(instantiate(sub, subBindings, varDepths, ellipsisName, depth + 1));
        }
        i++;
      } else {
        out.push(instantiate(items[i], bindings, varDepths, ellipsisName, depth));
      }
    }
    const newTail = isNil(tail)
      ? NIL
      : instantiate(tail, bindings, varDepths, ellipsisName, depth);
    return arrayToList(out, newTail);
  }
  return template;
}
function instantiateNoEllipsis(template, bindings, varDepths) {
  if (isSym(template)) {
    if (bindings.has(template.name) && (varDepths.get(template.name) || 0) === 0) {
      return bindings.get(template.name);
    }
    return template;
  }
  if (isPair(template)) {
    const { items, tail } = listParts(template);
    return arrayToList(
      items.map((x) => instantiateNoEllipsis(x, bindings, varDepths)),
      isNil(tail) ? NIL : instantiateNoEllipsis(tail, bindings, varDepths),
    );
  }
  if (isVector(template)) {
    return new Vector(template.items.map((x) => instantiateNoEllipsis(x, bindings, varDepths)));
  }
  return template;
}
const BINDER_FORMS = new Set(["lambda", "let", "let*", "letrec", "letrec*",
  "define", "case-lambda", "let-values", "let*-values", "do"]);
export function renameTemplate(template, patternVarNames, literals) {
  const rename = (expr, scope) => {
    if (isSym(expr)) {
      if (patternVarNames.has(expr.name) || literals.includes(expr.name)) {
        return expr;
      }
      return scope.get(expr.name) || expr;
    }
    if (isVector(expr)) {
      return new Vector(expr.items.map((x) => rename(x, scope)));
    }
    if (!isPair(expr)) {
      return expr;
    }
    const head = formHead(expr);
    if (head === "quote") {
      return expr;
    }
    if (head === "lambda" || head === "case-lambda") {
      return renameLambdaLike(expr, scope, head);
    }
    if (head === "let" || head === "let*" || head === "letrec" || head === "letrec*") {
      return renameLetLike(expr, scope, head);
    }
    if (head === "define" || head === "define-values") {
      return renameDefine(expr, scope);
    }
    const { items, tail } = listParts(expr);
    return arrayToList(
      items.map((x) => rename(x, scope)),
      isNil(tail) ? NIL : rename(tail, scope),
    );
  };
  const freshFor = (sym, scope) => {
    if (!isSym(sym) || patternVarNames.has(sym.name)) {
      return [sym, scope];
    }
    const fresh = gensymSym(sym.name);
    const next = new Map(scope);
    next.set(sym.name, fresh);
    return [fresh, next];
  };
  const renameParams = (params, scope) => {
    if (isSym(params)) {
      return freshFor(params, scope);
    }
    const { items, tail } = listParts(params);
    let current = scope;
    const renamed = items.map((p) => {
      const [fresh, next] = freshFor(p, current);
      current = next;
      return fresh;
    });
    let newTail = tail;
    if (isSym(tail)) {
      const [fresh, next] = freshFor(tail, current);
      newTail = fresh;
      current = next;
    }
    return [arrayToList(renamed, isNil(newTail) ? NIL : newTail), current];
  };
  const renameLambdaLike = (expr, scope, head) => {
    const parts = listToArray(expr, head);
    if (head === "lambda") {
      const [params, inner] = renameParams(parts[1], scope);
      const body = parts.slice(2).map((x) => rename(x, inner));
      return arrayToList([parts[0], params, ...body]);
    }
    const clauses = parts.slice(1).map((clause) => {
      const clauseParts = listToArray(clause, "case-lambda clause");
      const [params, inner] = renameParams(clauseParts[0], scope);
      const body = clauseParts.slice(1).map((x) => rename(x, inner));
      return arrayToList([params, ...body]);
    });
    return arrayToList([parts[0], ...clauses]);
  };
  const renameLetLike = (expr, scope, head) => {
    const parts = listToArray(expr, head);
    let index = 1;
    let loopName = null;
    let outerScope = scope;
    if (head === "let" && isSym(parts[1])) {
      const [fresh, next] = freshFor(parts[1], scope);
      loopName = fresh;
      outerScope = next;
      index = 2;
    }
    const bindings = listToArray(parts[index], head);
    let inner = outerScope;
    const binders = [];
    for (const binding of bindings) {
      const pair = listToArray(binding, "let binding");
      const [fresh, next] = freshFor(pair[0], inner);
      binders.push(fresh);
      inner = next;
    }
    const renamedBindings = bindings.map((binding, i) => {
      const pair = listToArray(binding, "let binding");
      const initScope = head === "let" ? scope : inner;
      return list(binders[i], rename(pair[1], initScope));
    });
    const body = parts.slice(index + 1).map((x) => rename(x, inner));
    const headParts = loopName === null ? [parts[0]] : [parts[0], loopName];
    return arrayToList([...headParts, arrayToList(renamedBindings), ...body]);
  };
  const renameDefine = (expr, scope) => {
    const parts = listToArray(expr, "define");
    if (isPair(parts[1])) {
      const sig = listParts(parts[1]);
      const [freshName, scope1] = freshFor(sig.items[0], scope);
      const [params, inner] = renameParams(arrayToList(sig.items.slice(1), sig.tail), scope1);
      const paramParts = listParts(params);
      const newSig = arrayToList([freshName, ...paramParts.items], paramParts.tail);
      const body = parts.slice(2).map((x) => rename(x, inner));
      return arrayToList([parts[0], newSig, ...body]);
    }
    const [fresh, inner] = freshFor(parts[1], scope);
    const rest = parts.slice(2).map((x) => rename(x, inner));
    return arrayToList([parts[0], fresh, ...rest]);
  };
  return rename(template, new Map());
}
export function expandSyntaxRules(syntaxRules, expr) {
  for (const rule of syntaxRules.rules) {
    const bindings = matchPattern(rule.pattern, expr, syntaxRules.literals,
      syntaxRules.ellipsisName, true);
    if (bindings !== null) {
      const varDepths = patternVariables(rule.pattern, syntaxRules.literals,
        syntaxRules.ellipsisName);
      const patternVarNames = new Set(varDepths.keys());
      const renamed = renameTemplate(rule.template, patternVarNames, syntaxRules.literals);
      return instantiate(renamed, bindings, varDepths, syntaxRules.ellipsisName);
    }
  }
  throw new SchemeError(`syntax-rules: no rule matches ${formHead(expr) || "form"}`, [expr]);
}
export function makeRename() {
  const cache = new Map();
  return (sym) => {
    if (!isSym(sym)) {
      throw new SchemeError("rename: not a symbol", [sym]);
    }
    let fresh = cache.get(sym.name);
    if (fresh === undefined) {
      fresh = gensymSym(sym.name);
      cache.set(sym.name, fresh);
    }
    return fresh;
  };
}
export function makeCompare() {
  return (a, b) => isSym(a) && isSym(b) && a.name === b.name;
}
function isDefineForm(expr) {
  const head = formHead(expr);
  return head === "define" || head === "define-values";
}
function defineTargetNames(expr) {
  const parts = listToArray(expr, "define");
  if (formHead(expr) === "define-values") {
    const { items, tail } = listParts(parts[1]);
    const names = items.slice();
    if (isSym(tail)) names.push(tail);
    return names;
  }
  if (isPair(parts[1])) {
    return [parts[1].car];
  }
  if (isSym(parts[1])) {
    return [parts[1]];
  }
  throw new SchemeError("define: bad target", [expr]);
}
export function scanInternalDefines(body) {
  const defines = [];
  const syntaxDefines = [];
  let index = 0;
  while (index < body.length) {
    const head = formHead(body[index]);
    if (head === "define-syntax") {
      syntaxDefines.push(body[index]);
      index++;
    } else if (isDefineForm(body[index])) {
      defines.push(body[index]);
      index++;
    } else if (head === "begin") {
      const inner = listToArray(body[index], "begin").slice(1);
      if (inner.length > 0 && inner.every((x) => isDefineForm(x) || formHead(x) === "define-syntax")) {
        for (const x of inner) {
          if (formHead(x) === "define-syntax") syntaxDefines.push(x);
          else defines.push(x);
        }
        index++;
      } else {
        break;
      }
    } else {
      break;
    }
  }
  if (defines.length === 0 && syntaxDefines.length === 0) {
    return null;
  }
  const rest = body.slice(index);
  let transformed = rest.length === 0 ? [list(intern("begin"))] : rest;
  if (defines.length > 0) {
    const names = [];
    const assignments = [];
    for (const def of defines) {
      const parts = listToArray(def, "define");
      if (formHead(def) === "define-values") {
        const targets = defineTargetNames(def);
        names.push(...targets);
        assignments.push(list(intern("call-with-values"),
          list(intern("lambda"), NIL, parts[2]),
          list(intern("lambda"), parts[1],
            ...targets.map((t) => list(intern("set!"), t, t)))));
      } else if (isPair(parts[1])) {
        const sig = listParts(parts[1]);
        const params = arrayToList(sig.items.slice(1), sig.tail);
        names.push(sig.items[0]);
        assignments.push(list(intern("set!"), sig.items[0],
          arrayToList([intern("lambda"), params, ...parts.slice(2)])));
      } else {
        names.push(parts[1]);
        const init = parts.length > 2 ? parts[2] : list(intern("void"));
        assignments.push(list(intern("set!"), parts[1], init));
      }
    }
    const bindings = arrayToList(names.map((n) => list(n, list(intern("void")))));
    transformed = [arrayToList([intern("let"), bindings, ...assignments, ...transformed])];
  }
  if (syntaxDefines.length > 0) {
    const bindings = arrayToList(syntaxDefines.map((def) => {
      const parts = listToArray(def, "define-syntax");
      return list(parts[1], parts[2]);
    }));
    transformed = [arrayToList([intern("letrec-syntax"), bindings, ...transformed])];
  }
  return transformed;
}
export function expandDerived(expr) {
  const head = formHead(expr);
  const parts = isPair(expr) ? listParts(expr).items : [];
  switch (head) {
    case "and": {
      if (parts.length === 1) return true;
      if (parts.length === 2) return parts[1];
      return list(intern("if"), parts[1],
        expandDerived(arrayToList([intern("and"), ...parts.slice(2)])), false);
    }
    case "or": {
      if (parts.length === 1) return false;
      if (parts.length === 2) return parts[1];
      const tmp = gensymSym("or-tmp");
      return list(intern("let"), list(list(tmp, parts[1])),
        list(intern("if"), tmp, tmp,
          expandDerived(arrayToList([intern("or"), ...parts.slice(2)]))));
    }
    case "when": {
      return list(intern("if"), parts[1],
        arrayToList([intern("begin"), ...parts.slice(2)]), list(intern("void")));
    }
    case "unless": {
      return list(intern("if"), parts[1], list(intern("void")),
        arrayToList([intern("begin"), ...parts.slice(2)]));
    }
    case "cond":
      return expandCond(parts.slice(1));
    case "case":
      return expandCase(parts);
    case "let*": {
      const bindings = listToArray(parts[1], "let*");
      if (bindings.length === 0) {
        return arrayToList([intern("let"), NIL, ...parts.slice(2)]);
      }
      const first = bindings[0];
      const rest = bindings.slice(1);
      const inner = rest.length === 0
        ? parts.slice(2)
        : [expandDerived(arrayToList([intern("let*"), arrayToList(rest), ...parts.slice(2)]))];
      return arrayToList([intern("let"), list(first), ...inner]);
    }
    case "do":
      return expandDo(parts);
    case "while": {
      const loop = gensymSym("while-loop");
      return list(intern("letrec"),
        list(list(loop, list(intern("lambda"), NIL,
          list(intern("if"), parts[1],
            arrayToList([intern("begin"), ...parts.slice(2), list(loop)]),
            list(intern("void")))))),
        list(loop));
    }
    case "until": {
      return expandDerived(arrayToList([intern("while"),
        list(intern("not"), parts[1]), ...parts.slice(2)]));
    }
    case "receive": {
      return list(intern("call-with-values"),
        list(intern("lambda"), NIL, parts[2]),
        arrayToList([intern("lambda"), parts[1], ...parts.slice(3)]));
    }
    case "delay": {
      return list(intern("make-promise"), list(intern("lambda"), NIL, parts[1]));
    }
    case "delay-force": {
      return list(intern("make-lazy-promise"), list(intern("lambda"), NIL, parts[1]));
    }
    default:
      return null;
  }
}
function expandCond(clauses) {
  if (clauses.length === 0) {
    return list(intern("void"));
  }
  const clause = listToArray(clauses[0], "cond clause");
  const rest = expandCond(clauses.slice(1));
  if (isSym(clause[0]) && clause[0].name === "else") {
    if (clause.length >= 3 && isSym(clause[1]) && clause[1].name === "=>") {
      return list(clause[2], true);
    }
    return arrayToList([intern("begin"), ...clause.slice(1)]);
  }
  if (clause.length === 1) {
    const tmp = gensymSym("cond-tmp");
    return list(intern("let"), list(list(tmp, clause[0])),
      list(intern("if"), tmp, tmp, rest));
  }
  if (clause.length === 3 && isSym(clause[1]) && clause[1].name === "=>") {
    const tmp = gensymSym("cond-tmp");
    return list(intern("let"), list(list(tmp, clause[0])),
      list(intern("if"), tmp, list(clause[2], tmp), rest));
  }
  return list(intern("if"), clause[0],
    arrayToList([intern("begin"), ...clause.slice(1)]), rest);
}
function expandCase(parts) {
  const tmp = gensymSym("case-tmp");
  const clauses = parts.slice(2);
  const build = (index) => {
    if (index >= clauses.length) {
      return list(intern("void"));
    }
    const clause = listToArray(clauses[index], "case clause");
    if (isSym(clause[0]) && clause[0].name === "else") {
      if (clause.length >= 3 && isSym(clause[1]) && clause[1].name === "=>") {
        return list(clause[2], tmp);
      }
      return arrayToList([intern("begin"), ...clause.slice(1)]);
    }
    const datums = listToArray(clause[0], "case datums");
    const test = datums.length === 1
      ? list(intern("eqv?"), tmp, list(intern("quote"), datums[0]))
      : list(intern("memv"), tmp, list(intern("quote"), clause[0]));
    if (clause.length >= 3 && isSym(clause[1]) && clause[1].name === "=>") {
      return list(intern("if"), test, list(clause[2], tmp), build(index + 1));
    }
    return list(intern("if"), test,
      arrayToList([intern("begin"), ...clause.slice(1)]), build(index + 1));
  };
  return list(intern("let"), list(list(tmp, parts[1])), build(0));
}
function expandDo(parts) {
  const bindings = listToArray(parts[1], "do bindings").map((b) => listToArray(b, "do binding"));
  const testClause = listToArray(parts[2], "do test");
  const loop = gensymSym("do-loop");
  const vars = bindings.map((b) => b[0]);
  const inits = bindings.map((b) => b[1]);
  const steps = bindings.map((b) => (b.length > 2 ? b[2] : b[0]));
  const result = testClause.length > 1
    ? arrayToList([intern("begin"), ...testClause.slice(1)])
    : list(intern("void"));
  const body = parts.slice(3);
  return list(intern("letrec"),
    list(list(loop, arrayToList([intern("lambda"), arrayToList(vars),
      list(intern("if"), testClause[0], result,
        arrayToList([intern("begin"), ...body, arrayToList([loop, ...steps])]))]))),
    arrayToList([loop, ...inits]));
}
export function quasiquoteExpand(expr, depth = 1) {
  if (isVector(expr)) {
    return list(intern("list->vector"),
      quasiquoteExpand(arrayToList(expr.items), depth));
  }
  if (!isPair(expr)) {
    return list(intern("quote"), expr);
  }
  const head = formHead(expr);
  if (head === "unquote") {
    const parts = listToArray(expr, "unquote");
    if (depth === 1) {
      return parts[1];
    }
    return list(intern("list"), list(intern("quote"), intern("unquote")),
      quasiquoteExpand(parts[1], depth - 1));
  }
  if (head === "quasiquote") {
    const parts = listToArray(expr, "quasiquote");
    return list(intern("list"), list(intern("quote"), intern("quasiquote")),
      quasiquoteExpand(parts[1], depth + 1));
  }
  const { items, tail } = listParts(expr);
  const segments = [];
  for (const item of items) {
    if (isPair(item) && formHead(item) === "unquote-splicing" && depth === 1) {
      segments.push(listToArray(item, "unquote-splicing")[1]);
    } else {
      segments.push(list(intern("list"), quasiquoteExpand(item, depth)));
    }
  }
  if (!isNil(tail)) {
    if (isPair(tail) && formHead(tail) === "unquote") {
      segments.push(quasiquoteExpand(tail, depth));
    } else {
      segments.push(list(intern("quote"), tail));
    }
  }
  if (segments.length === 0) {
    return list(intern("quote"), NIL);
  }
  if (segments.length === 1) {
    return segments[0];
  }
  return arrayToList([intern("append"), ...segments]);
}
export function freeVariables(expr, bound = new Set(), out = new Set()) {
  if (isSym(expr)) {
    if (!bound.has(expr.name)) out.add(expr.name);
    return out;
  }
  if (!isPair(expr)) {
    return out;
  }
  const head = formHead(expr);
  const parts = listParts(expr).items;
  if (head === "quote") {
    return out;
  }
  if (head === "lambda") {
    const inner = new Set(bound);
    const params = listParts(parts[1]);
    for (const p of params.items) if (isSym(p)) inner.add(p.name);
    if (isSym(params.tail)) inner.add(params.tail.name);
    if (isSym(parts[1])) inner.add(parts[1].name);
    for (const bodyExpr of parts.slice(2)) freeVariables(bodyExpr, inner, out);
    return out;
  }
  if (head === "let" || head === "letrec" || head === "let*") {
    const index = isSym(parts[1]) ? 2 : 1;
    const bindings = listToArray(parts[index], head);
    const inner = new Set(bound);
    for (const b of bindings) {
      const pair = listToArray(b, "binding");
      if (isSym(pair[0])) inner.add(pair[0].name);
    }
    for (const b of bindings) {
      const pair = listToArray(b, "binding");
      freeVariables(pair[1], head === "let" ? bound : inner, out);
    }
    for (const bodyExpr of parts.slice(index + 1)) freeVariables(bodyExpr, inner, out);
    return out;
  }
  for (const part of parts) {
    freeVariables(part, bound, out);
  }
  const tail = listParts(expr).tail;
  if (!isNil(tail)) freeVariables(tail, bound, out);
  return out;
}
export { Sym, cons };
