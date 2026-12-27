import { evaluateArithmetic, evaluateComparison } from "./arithmetic.mjs";
import { clauseRefTerm, clauseToTerm, splitIndicator } from "./database.mjs";
import { expandDCG } from "./dcg.mjs";
import { PrologThrow, domainError, existenceError, instantiationError, permissionError, typeError } from "./errors.mjs";
import { formatClause, formatTerm } from "./formatter.mjs";
import { flattenConjunction, parseTermString } from "./parser.mjs";
import { LIBRARIES, docsFor } from "./stdlib.mjs";
import {
  EMPTY_LIST, charsListToString, cloneTerm, codesListToString, collectVars, compareTerms, dedupeSortedTerms,
  functorOf, indicator, indicatorTerm, instantiateBound, isAtom, isAtomic, isCompound, isEmptyList, isGround, isIntegerTerm,
  isListCell, isNumber, isProperList, isString, isVar, listToArray, makeAtom, makeCompound, makeList,
  makeNumber, makeString, makeVar, numberVarsTerm, properListToArray, sortTerms, stringToCharsList,
  stringToCodesList, termIndicator, termToJS, variantOf,
} from "./terms.mjs";
import { unify, unifiable } from "./unify.mjs";
export const BUILTINS = new Map();
function register(name, arity, fn) {
  BUILTINS.set(indicator(name, arity), fn);
}
export function isBuiltin(name, arity) {
  return BUILTINS.has(indicator(name, arity));
}
export function builtinIndicators() {
  return [...BUILTINS.keys()].sort();
}
export function getBuiltin(name, arity) {
  return BUILTINS.get(indicator(name, arity)) ?? null;
}
function deref(ctx, term) {
  return ctx.env.deref(term);
}
function needBound(ctx, term) {
  const resolved = deref(ctx, term);
  if (isVar(resolved)) instantiationError();
  return resolved;
}
function needAtom(ctx, term) {
  const resolved = needBound(ctx, term);
  if (isAtom(resolved)) return resolved.name;
  if (isString(resolved)) return resolved.value;
  typeError("atom", resolved);
}
function needNumber(ctx, term) {
  const resolved = needBound(ctx, term);
  if (!isNumber(resolved)) typeError("number", resolved);
  return resolved.value;
}
function needInteger(ctx, term) {
  const value = needNumber(ctx, term);
  if (!Number.isInteger(value)) typeError("integer", makeNumber(value));
  return value;
}
function needList(ctx, term) {
  const resolved = deref(ctx, term);
  const items = properListToArray(resolved, (t) => ctx.env.deref(t));
  if (!items) typeError("list", resolved);
  return items;
}
function needCallable(ctx, term) {
  const resolved = needBound(ctx, term);
  if (!isAtom(resolved) && !isCompound(resolved)) typeError("callable", resolved);
  return resolved;
}
function* unifyYield(ctx, left, right, options = {}) {
  const mark = ctx.env.mark();
  if (unify(left, right, ctx.env, options)) yield true;
  ctx.env.undo(mark);
}
function* succeedIf(condition) {
  if (condition) yield true;
}
function goalWithExtraArgs(goal, extraArgs) {
  if (isAtom(goal)) return makeCompound(goal.name, extraArgs);
  if (isCompound(goal)) return makeCompound(goal.functor, [...goal.args, ...extraArgs]);
  typeError("callable", goal);
}
function splitModuleGoal(ctx, term) {
  const resolved = deref(ctx, term);
  if (isCompound(resolved) && resolved.functor === ":" && resolved.args.length === 2) {
    return { module: needAtom(ctx, resolved.args[0]), goal: resolved.args[1] };
  }
  return { module: ctx.module, goal: term };
}
function clauseFromTerm(ctx, term) {
  const { module, goal } = splitModuleGoal(ctx, term);
  const resolved = deref(ctx, goal);
  if (isCompound(resolved) && resolved.functor === ":-" && resolved.args.length === 2) {
    return { module, head: resolved.args[0], body: flattenConjunction(resolved.args[1]) };
  }
  if (isCompound(resolved) && resolved.functor === "-->" && resolved.args.length === 2) {
    const expanded = expandDCG(resolved.args[0], resolved.args[1]);
    return { module, head: expanded.head, body: expanded.body };
  }
  needCallable(ctx, resolved);
  return { module, head: resolved, body: [] };
}
function indicatorFromTerm(ctx, term) {
  const resolved = deref(ctx, term);
  if (isCompound(resolved) && resolved.functor === "/" && resolved.args.length === 2) {
    return { name: needAtom(ctx, resolved.args[0]), arity: needInteger(ctx, resolved.args[1]) };
  }
  if (isCompound(resolved) && resolved.functor === ":" && resolved.args.length === 2) {
    const inner = indicatorFromTerm(ctx, resolved.args[1]);
    return { ...inner, module: needAtom(ctx, resolved.args[0]) };
  }
  typeError("predicate_indicator", resolved);
}
register("true", 0, function* () {
  yield true;
});
register("fail", 0, function* () {});
register("false", 0, function* () {});
register("!", 0, function* (ctx) {
  ctx.cutToken.cut = true;
  yield true;
});
register("repeat", 0, function* (ctx) {
  while (!ctx.cutToken.cut) yield true;
});
register("call", 1, function* (ctx, args) {
  yield* ctx.solveTerm(needCallable(ctx, args[0]), ctx.module, ctx.cutToken, ctx.depth + 1);
});
for (let extra = 1; extra <= 7; extra++) {
  register("call", extra + 1, function* (ctx, args) {
    const goal = goalWithExtraArgs(needCallable(ctx, args[0]), args.slice(1));
    yield* ctx.solveTerm(goal, ctx.module, ctx.cutToken, ctx.depth + 1);
  });
}
register("once", 1, function* (ctx, args) {
  const token = { cut: false };
  const iterator = ctx.solveTerm(needCallable(ctx, args[0]), ctx.module, token, ctx.depth + 1);
  const first = iterator.next();
  if (!first.done) yield true;
});
register("ignore", 1, function* (ctx, args) {
  const mark = ctx.env.mark();
  const token = { cut: false };
  const iterator = ctx.solveTerm(needCallable(ctx, args[0]), ctx.module, token, ctx.depth + 1);
  iterator.next();
  ctx.env.undo(mark);
  yield true;
});
register("\\+", 1, function* (ctx, args) {
  const mark = ctx.env.mark();
  const token = { cut: false };
  let found = false;
  const iterator = ctx.solveTerm(needCallable(ctx, args[0]), ctx.module, token, ctx.depth + 1);
  const first = iterator.next();
  found = !first.done;
  ctx.env.undo(mark);
  if (!found) yield true;
});
register("not", 1, function* (ctx, args) {
  yield* BUILTINS.get("\\+/1")(ctx, args);
});
register("forall", 2, function* (ctx, args) {
  const mark = ctx.env.mark();
  let ok = true;
  for (const _ of ctx.solveTerm(needCallable(ctx, args[0]), ctx.module, { cut: false }, ctx.depth + 1)) {
    const actionMark = ctx.env.mark();
    const action = ctx.solveTerm(needCallable(ctx, args[1]), ctx.module, { cut: false }, ctx.depth + 1);
    if (action.next().done) ok = false;
    ctx.env.undo(actionMark);
    if (!ok) break;
  }
  ctx.env.undo(mark);
  if (ok) yield true;
});
register("catch", 3, function* (ctx, args) {
  const mark = ctx.env.mark();
  try {
    yield* ctx.solveTerm(needCallable(ctx, args[0]), ctx.module, { cut: false }, ctx.depth + 1);
  } catch (error) {
    if (!(error instanceof PrologThrow)) throw error;
    ctx.env.undo(mark);
    const catchMark = ctx.env.mark();
    if (unify(args[1], error.term, ctx.env)) {
      yield* ctx.solveTerm(needCallable(ctx, args[2]), ctx.module, ctx.cutToken, ctx.depth + 1);
      ctx.env.undo(catchMark);
    } else {
      ctx.env.undo(catchMark);
      throw error;
    }
  }
});
register("throw", 1, function* (ctx, args) {
  const term = ctx.env.instantiate(needBound(ctx, args[0]));
  throw new PrologThrow(term);
  yield true;
});
register("=", 2, function* (ctx, args) {
  yield* unifyYield(ctx, args[0], args[1]);
});
register("unify_with_occurs_check", 2, function* (ctx, args) {
  yield* unifyYield(ctx, args[0], args[1], { occursCheck: true });
});
register("\\=", 2, function* (ctx, args) {
  yield* succeedIf(!unifiable(args[0], args[1], ctx.env));
});
register("==", 2, function* (ctx, args) {
  yield* succeedIf(compareTerms(args[0], args[1], (t) => ctx.env.deref(t)) === 0 && sameIdentity(ctx, args[0], args[1]));
});
register("\\==", 2, function* (ctx, args) {
  yield* succeedIf(!sameIdentity(ctx, args[0], args[1]));
});
function sameIdentity(ctx, left, right) {
  const a = deref(ctx, left);
  const b = deref(ctx, right);
  if (isVar(a) || isVar(b)) return isVar(a) && isVar(b) && a.id === b.id;
  if (a.type !== b.type) return false;
  if (isAtom(a)) return a.name === b.name;
  if (isNumber(a)) return a.value === b.value;
  if (isString(a)) return a.value === b.value;
  if (isCompound(a)) return a.functor === b.functor && a.args.length === b.args.length && a.args.every((arg, i) => sameIdentity(ctx, arg, b.args[i]));
  return false;
}
register("@<", 2, function* (ctx, args) {
  yield* succeedIf(compareTerms(args[0], args[1], (t) => ctx.env.deref(t)) < 0);
});
register("@>", 2, function* (ctx, args) {
  yield* succeedIf(compareTerms(args[0], args[1], (t) => ctx.env.deref(t)) > 0);
});
register("@=<", 2, function* (ctx, args) {
  yield* succeedIf(compareTerms(args[0], args[1], (t) => ctx.env.deref(t)) <= 0);
});
register("@>=", 2, function* (ctx, args) {
  yield* succeedIf(compareTerms(args[0], args[1], (t) => ctx.env.deref(t)) >= 0);
});
register("compare", 3, function* (ctx, args) {
  const diff = compareTerms(args[1], args[2], (t) => ctx.env.deref(t));
  const symbol = diff < 0 ? "<" : diff > 0 ? ">" : "=";
  yield* unifyYield(ctx, args[0], makeAtom(symbol));
});
register("is", 2, function* (ctx, args) {
  const value = evaluateArithmetic(args[1], ctx.env);
  yield* unifyYield(ctx, args[0], makeNumber(value));
});
for (const operator of ["=:=", "=\\=", "<", ">", "=<", ">="]) {
  register(operator, 2, function* (ctx, args) {
    yield* succeedIf(evaluateComparison(operator, args[0], args[1], ctx.env));
  });
}
const TYPE_CHECKS = [
  ["var", (ctx, term) => isVar(deref(ctx, term))],
  ["nonvar", (ctx, term) => !isVar(deref(ctx, term))],
  ["atom", (ctx, term) => isAtom(deref(ctx, term))],
  ["number", (ctx, term) => isNumber(deref(ctx, term))],
  ["integer", (ctx, term) => isIntegerTerm(deref(ctx, term))],
  ["float", (ctx, term) => isNumber(deref(ctx, term)) && !Number.isInteger(deref(ctx, term).value)],
  ["compound", (ctx, term) => isCompound(deref(ctx, term))],
  ["atomic", (ctx, term) => isAtomic(deref(ctx, term))],
  ["ground", (ctx, term) => isGround(term, (t) => ctx.env.deref(t))],
  ["callable", (ctx, term) => isAtom(deref(ctx, term)) || isCompound(deref(ctx, term))],
  ["is_list", (ctx, term) => isProperList(term, (t) => ctx.env.deref(t))],
  ["string", (ctx, term) => isString(deref(ctx, term))],
  ["acyclic_term", () => true],
];
for (const [name, check] of TYPE_CHECKS) {
  if (name === "is_list") continue;
  register(name, 1, function* (ctx, args) {
    yield* succeedIf(check(ctx, args[0]));
  });
}
register("functor", 3, function* (ctx, args) {
  const term = deref(ctx, args[0]);
  const mark = ctx.env.mark();
  let ok = false;
  if (!isVar(term)) {
    const f = functorOf(term);
    if (f) ok = unify(args[1], isNumber(term) ? makeNumber(term.value) : makeAtom(f.name), ctx.env) && unify(args[2], makeNumber(f.arity), ctx.env);
  } else {
    const nameTerm = deref(ctx, args[1]);
    const arity = needInteger(ctx, args[2]);
    if (arity < 0) domainError("not_less_than_zero", makeNumber(arity));
    if (arity === 0) {
      ok = unify(args[0], isNumber(nameTerm) ? nameTerm : makeAtom(needAtom(ctx, args[1])), ctx.env);
    } else {
      const freshArgs = Array.from({ length: arity }, () => makeVar("_"));
      ok = unify(args[0], makeCompound(needAtom(ctx, args[1]), freshArgs), ctx.env);
    }
  }
  if (ok) yield true;
  ctx.env.undo(mark);
});
register("arg", 3, function* (ctx, args) {
  const term = needBound(ctx, args[1]);
  if (!isCompound(term)) typeError("compound", term);
  const indexTerm = deref(ctx, args[0]);
  if (isVar(indexTerm)) {
    for (let i = 0; i < term.args.length; i++) {
      const mark = ctx.env.mark();
      if (unify(args[0], makeNumber(i + 1), ctx.env) && unify(args[2], term.args[i], ctx.env)) yield true;
      ctx.env.undo(mark);
      if (ctx.cutToken.cut) break;
    }
    return;
  }
  const index = needInteger(ctx, args[0]);
  if (index < 1 || index > term.args.length) return;
  yield* unifyYield(ctx, args[2], term.args[index - 1]);
});
register("=..", 2, function* (ctx, args) {
  const term = deref(ctx, args[0]);
  const mark = ctx.env.mark();
  let ok = false;
  if (!isVar(term)) {
    if (isAtom(term) || isNumber(term) || isString(term)) ok = unify(args[1], makeList([cloneTerm(term)]), ctx.env);
    else if (isCompound(term)) ok = unify(args[1], makeList([makeAtom(term.functor), ...term.args]), ctx.env);
  } else {
    const items = needList(ctx, args[1]);
    if (items.length === 0) domainError("non_empty_list", EMPTY_LIST);
    if (items.length === 1) ok = unify(args[0], items[0], ctx.env);
    else ok = unify(args[0], makeCompound(needAtom(ctx, items[0]), items.slice(1)), ctx.env);
  }
  if (ok) yield true;
  ctx.env.undo(mark);
});
register("copy_term", 2, function* (ctx, args) {
  const copy = cloneTerm(ctx.env.instantiate(args[0]));
  yield* unifyYield(ctx, args[1], copy);
});
register("term_variables", 2, function* (ctx, args) {
  const vars = collectVars(args[0], (t) => ctx.env.deref(t));
  yield* unifyYield(ctx, args[1], makeList(vars));
});
register("numbervars", 3, function* (ctx, args) {
  const start = needInteger(ctx, args[1]);
  const { term, count } = numberVarsTerm(ctx.env.instantiate(args[0]), start);
  const mark = ctx.env.mark();
  if (unify(args[0], term, ctx.env) && unify(args[2], makeNumber(start + count), ctx.env)) yield true;
  ctx.env.undo(mark);
});
register("variant", 2, function* (ctx, args) {
  yield* succeedIf(variantOf(args[0], args[1], (t) => ctx.env.deref(t)));
});
register("subsumes_term", 2, function* (ctx, args) {
  const mark = ctx.env.mark();
  const copy = cloneTerm(ctx.env.instantiate(args[1]));
  const ok = unify(args[0], copy, ctx.env);
  ctx.env.undo(mark);
  yield* succeedIf(ok);
});
function collectSolutions(ctx, template, goal) {
  const results = [];
  const mark = ctx.env.mark();
  for (const _ of ctx.solveTerm(needCallable(ctx, goal), ctx.module, { cut: false }, ctx.depth + 1)) {
    results.push(ctx.env.instantiate(template));
  }
  ctx.env.undo(mark);
  return results;
}
register("findall", 3, function* (ctx, args) {
  const results = collectSolutions(ctx, args[0], args[1]);
  yield* unifyYield(ctx, args[2], makeList(results));
});
register("findall", 4, function* (ctx, args) {
  const results = collectSolutions(ctx, args[0], args[1]);
  yield* unifyYield(ctx, args[2], makeList(results, args[3]));
});
function existentialVars(goal) {
  const vars = [];
  const collect = (term) => {
    if (isCompound(term) && term.functor === "^" && term.args.length === 2) {
      vars.push(...collectVars(term.args[0]));
      collect(term.args[1]);
    }
  };
  collect(goal);
  return vars;
}
function stripExistential(goal) {
  let current = goal;
  while (isCompound(current) && current.functor === "^" && current.args.length === 2) current = current.args[1];
  return current;
}
function* bagofLike(ctx, args, sorted) {
  const template = args[0];
  const goalTerm = deref(ctx, args[1]);
  const goal = stripExistential(goalTerm);
  const existential = new Set(existentialVars(goalTerm).map((v) => v.id));
  const templateVarIds = new Set(collectVars(template, (t) => ctx.env.deref(t)).map((v) => v.id));
  const freeVars = collectVars(goal, (t) => ctx.env.deref(t)).filter((v) => !templateVarIds.has(v.id) && !existential.has(v.id) && isVar(deref(ctx, v)));
  const groups = new Map();
  const mark = ctx.env.mark();
  for (const _ of ctx.solveTerm(needCallable(ctx, goal), ctx.module, { cut: false }, ctx.depth + 1)) {
    const keyParts = freeVars.map((v) => ctx.env.instantiate(v));
    const key = keyParts.map((term) => formatTerm(term)).join("|");
    if (!groups.has(key)) groups.set(key, { keyParts, items: [] });
    groups.get(key).items.push(ctx.env.instantiate(template));
  }
  ctx.env.undo(mark);
  for (const group of groups.values()) {
    const groupMark = ctx.env.mark();
    let ok = true;
    freeVars.forEach((variable, i) => {
      if (!unify(variable, cloneTerm(group.keyParts[i]), ctx.env)) ok = false;
    });
    const items = sorted ? dedupeSortedTerms(group.items) : group.items;
    if (ok && unify(args[2], makeList(items.map((item) => cloneTerm(item))), ctx.env)) yield true;
    ctx.env.undo(groupMark);
    if (ctx.cutToken.cut) break;
  }
}
register("bagof", 3, function* (ctx, args) {
  yield* bagofLike(ctx, args, false);
});
register("setof", 3, function* (ctx, args) {
  yield* bagofLike(ctx, args, true);
});
function assertBuiltin(position) {
  return function* (ctx, args) {
    const { module, head, body } = clauseFromTerm(ctx, args[0]);
    const f = functorOf(deref(ctx, head));
    if (!f) typeError("callable", head);
    if (isBuiltin(f.name, f.arity)) permissionError("modify", "static_procedure", indicatorTerm(f.name, f.arity));
    const resolved = ctx.engine.database.resolve(module, f.name, f.arity);
    if (resolved && resolved.entry.liveClauses().length > 0 && !resolved.entry.dynamic && ctx.engine.flags.get("assert_requires_dynamic")) {
      permissionError("modify", "static_procedure", indicatorTerm(f.name, f.arity));
    }
    const sharedVarMap = new Map();
    const derefFn = (term) => ctx.env.deref(term);
    const instantiatedHead = instantiateBound(head, derefFn, sharedVarMap);
    const instantiatedBody = body.map((goal) => instantiateBound(goal, derefFn, sharedVarMap));
    const clause = ctx.engine.database.assertClause(module, instantiatedHead, instantiatedBody, position);
    ctx.engine.database.setDynamic(module, f.name, f.arity, true);
    if (args.length > 1) yield* unifyYield(ctx, args[1], clauseRefTerm(clause));
    else yield true;
  };
}
register("assertz", 1, assertBuiltin("z"));
register("assertz", 2, assertBuiltin("z"));
register("asserta", 1, assertBuiltin("a"));
register("asserta", 2, assertBuiltin("a"));
register("assert", 1, assertBuiltin("z"));
register("assert", 2, assertBuiltin("z"));
register("retract", 1, function* (ctx, args) {
  const { module, head, body } = clauseFromTerm(ctx, args[0]);
  const f = functorOf(deref(ctx, head));
  if (!f) typeError("callable", head);
  const resolved = ctx.engine.database.resolveQualified(module, f.name, f.arity) ?? ctx.engine.database.resolve(module, f.name, f.arity);
  if (!resolved) return;
  const candidates = [...resolved.entry.liveClauses()];
  for (const clause of candidates) {
    if (clause.retracted) continue;
    const mark = ctx.env.mark();
    const freshHead = cloneTerm(clause.head);
    const varMap = new Map();
    const renamedHead = cloneTerm(clause.head, varMap);
    const renamedBody = clause.body.map((goal) => cloneTerm(goal, varMap));
    void freshHead;
    let ok = unify(head, renamedHead, ctx.env);
    if (ok && body.length > 0) {
      const bodyTerm = renamedBody.length === 0 ? makeAtom("true") : renamedBody.reduceRight((acc, goal) => (acc === null ? goal : makeCompound(",", [goal, acc])), null);
      const wantedBody = body.reduceRight((acc, goal) => (acc === null ? goal : makeCompound(",", [goal, acc])), null);
      ok = unify(wantedBody, bodyTerm, ctx.env);
    }
    if (ok) {
      resolved.entry.removeClause(clause);
      yield true;
    }
    ctx.env.undo(mark);
    if (ctx.cutToken.cut) break;
  }
});
register("retractall", 1, function* (ctx, args) {
  const { module, head } = clauseFromTerm(ctx, args[0]);
  const f = functorOf(deref(ctx, head));
  if (!f) typeError("callable", head);
  const resolved = ctx.engine.database.resolve(module, f.name, f.arity);
  if (resolved) {
    const headArgs = isCompound(deref(ctx, head)) ? deref(ctx, head).args : [];
    const allVars = headArgs.every((arg) => isVar(deref(ctx, arg)));
    if (allVars) resolved.entry.clear();
    else {
      for (const clause of [...resolved.entry.liveClauses()]) {
        const mark = ctx.env.mark();
        if (unify(head, cloneTerm(clause.head), ctx.env)) resolved.entry.removeClause(clause);
        ctx.env.undo(mark);
      }
    }
  }
  yield true;
});
register("abolish", 1, function* (ctx, args) {
  const target = indicatorFromTerm(ctx, args[0]);
  ctx.engine.database.abolish(target.module ?? ctx.module, target.name, target.arity);
  yield true;
});
register("clause", 2, function* (ctx, args) {
  const { module, head } = clauseFromTerm(ctx, args[0]);
  const f = functorOf(deref(ctx, head));
  if (!f) typeError("callable", head);
  if (isBuiltin(f.name, f.arity)) permissionError("access", "private_procedure", indicatorTerm(f.name, f.arity));
  const resolved = ctx.engine.database.resolve(module, f.name, f.arity);
  if (!resolved) return;
  for (const clause of [...resolved.entry.liveClauses()]) {
    const mark = ctx.env.mark();
    const varMap = new Map();
    const renamedHead = cloneTerm(clause.head, varMap);
    const renamedBody = clause.body.map((goal) => cloneTerm(goal, varMap));
    const bodyTerm = renamedBody.length === 0 ? makeAtom("true") : renamedBody.reduceRight((acc, goal) => (acc === null ? goal : makeCompound(",", [goal, acc])), null);
    if (unify(head, renamedHead, ctx.env) && unify(args[1], bodyTerm, ctx.env)) yield true;
    ctx.env.undo(mark);
    if (ctx.cutToken.cut) break;
  }
});
register("clause", 3, function* (ctx, args) {
  const { module, head } = clauseFromTerm(ctx, args[0]);
  const f = functorOf(deref(ctx, head));
  if (!f) typeError("callable", head);
  const resolved = ctx.engine.database.resolve(module, f.name, f.arity);
  if (!resolved) return;
  for (const clause of [...resolved.entry.liveClauses()]) {
    const mark = ctx.env.mark();
    const varMap = new Map();
    const renamedHead = cloneTerm(clause.head, varMap);
    const renamedBody = clause.body.map((goal) => cloneTerm(goal, varMap));
    const bodyTerm = renamedBody.length === 0 ? makeAtom("true") : renamedBody.reduceRight((acc, goal) => (acc === null ? goal : makeCompound(",", [goal, acc])), null);
    if (unify(head, renamedHead, ctx.env) && unify(args[1], bodyTerm, ctx.env) && unify(args[2], clauseRefTerm(clause), ctx.env)) yield true;
    ctx.env.undo(mark);
    if (ctx.cutToken.cut) break;
  }
});
register("erase", 1, function* (ctx, args) {
  const ref = needBound(ctx, args[0]);
  if (!isCompound(ref) || ref.functor !== "$clause") typeError("clause_reference", ref);
  yield* succeedIf(ctx.engine.database.eraseClause(needInteger(ctx, ref.args[0])));
});
register("current_predicate", 1, function* (ctx, args) {
  const seen = new Set();
  const indicators = [];
  for (const name of builtinIndicators()) {
    seen.add(name);
    const parsed = splitIndicator(name);
    indicators.push(indicatorTerm(parsed.name, parsed.arity));
  }
  for (const pred of ctx.engine.database.allPredicates(ctx.module)) {
    if (seen.has(pred.indicator)) continue;
    seen.add(pred.indicator);
    indicators.push(indicatorTerm(pred.name, pred.arity));
  }
  for (const term of indicators) {
    const mark = ctx.env.mark();
    if (unify(args[0], term, ctx.env)) yield true;
    ctx.env.undo(mark);
    if (ctx.cutToken.cut) break;
  }
});
register("predicate_property", 2, function* (ctx, args) {
  const target = indicatorFromTerm(ctx, args[0]);
  const properties = [];
  if (isBuiltin(target.name, target.arity)) properties.push(makeAtom("built_in"));
  const resolved = ctx.engine.database.resolve(target.module ?? ctx.module, target.name, target.arity);
  if (resolved) {
    properties.push(makeCompound("defined_in", [makeAtom(resolved.module)]));
    if (resolved.entry.dynamic) properties.push(makeAtom("dynamic"));
    properties.push(makeCompound("number_of_clauses", [makeNumber(resolved.entry.liveClauses().length)]));
    if (resolved.entry.exported) properties.push(makeAtom("exported"));
  }
  for (const property of properties) {
    const mark = ctx.env.mark();
    if (unify(args[1], property, ctx.env)) yield true;
    ctx.env.undo(mark);
    if (ctx.cutToken.cut) break;
  }
});
register("dynamic", 1, function* (ctx, args) {
  const parsed = listToArray(deref(ctx, args[0]), (t) => ctx.env.deref(t));
  const items = parsed && isEmptyList(parsed.tail) ? parsed.items : [args[0]];
  for (const item of items) {
    const target = indicatorFromTerm(ctx, item);
    ctx.engine.database.setDynamic(target.module ?? ctx.module, target.name, target.arity, true);
  }
  yield true;
});
register("length", 2, function* (ctx, args) {
  const listTerm = deref(ctx, args[0]);
  const lengthTerm = deref(ctx, args[1]);
  if (isVar(listTerm) && isVar(lengthTerm)) {
    for (let n = 0; ; n++) {
      const mark = ctx.env.mark();
      const items = Array.from({ length: n }, () => makeVar("_"));
      if (unify(args[0], makeList(items), ctx.env) && unify(args[1], makeNumber(n), ctx.env)) yield true;
      ctx.env.undo(mark);
      if (ctx.cutToken.cut) break;
    }
    return;
  }
  if (!isVar(lengthTerm)) {
    const n = needInteger(ctx, args[1]);
    if (n < 0) domainError("not_less_than_zero", makeNumber(n));
    const parsed = listToArray(listTerm, (t) => ctx.env.deref(t));
    if (parsed && isVar(deref(ctx, parsed.tail))) {
      const items = [...parsed.items];
      while (items.length < n) items.push(makeVar("_"));
      if (items.length === n) yield* unifyYield(ctx, args[0], makeList(items));
      return;
    }
    const items = Array.from({ length: n }, () => makeVar("_"));
    yield* unifyYield(ctx, args[0], makeList(items));
    return;
  }
  const items = needList(ctx, args[0]);
  yield* unifyYield(ctx, args[1], makeNumber(items.length));
});
register("sort", 2, function* (ctx, args) {
  const items = needList(ctx, args[0]).map((item) => ctx.env.instantiate(item));
  yield* unifyYield(ctx, args[1], makeList(dedupeSortedTerms(items)));
});
register("msort", 2, function* (ctx, args) {
  const items = needList(ctx, args[0]).map((item) => ctx.env.instantiate(item));
  yield* unifyYield(ctx, args[1], makeList(sortTerms(items)));
});
register("keysort", 2, function* (ctx, args) {
  const items = needList(ctx, args[0]).map((item) => ctx.env.instantiate(item));
  const keyed = items.map((item, index) => {
    if (!isCompound(item) || item.functor !== "-" || item.args.length !== 2) typeError("pair", item);
    return { item, index, key: item.args[0] };
  });
  keyed.sort((a, b) => compareTerms(a.key, b.key) || a.index - b.index);
  yield* unifyYield(ctx, args[1], makeList(keyed.map((entry) => entry.item)));
});
register("between", 3, function* (ctx, args) {
  const low = needInteger(ctx, args[0]);
  const high = needInteger(ctx, args[1]);
  const value = deref(ctx, args[2]);
  if (!isVar(value)) {
    const n = needInteger(ctx, args[2]);
    yield* succeedIf(n >= low && n <= high);
    return;
  }
  for (let n = low; n <= high; n++) {
    const mark = ctx.env.mark();
    if (unify(args[2], makeNumber(n), ctx.env)) yield true;
    ctx.env.undo(mark);
    if (ctx.cutToken.cut) break;
  }
});
register("succ", 2, function* (ctx, args) {
  const a = deref(ctx, args[0]);
  const b = deref(ctx, args[1]);
  if (!isVar(a)) {
    const n = needInteger(ctx, args[0]);
    if (n < 0) domainError("not_less_than_zero", makeNumber(n));
    yield* unifyYield(ctx, args[1], makeNumber(n + 1));
  } else if (!isVar(b)) {
    const n = needInteger(ctx, args[1]);
    if (n <= 0) domainError("not_less_than_zero", makeNumber(n));
    yield* unifyYield(ctx, args[0], makeNumber(n - 1));
  } else {
    instantiationError();
  }
});
register("plus", 3, function* (ctx, args) {
  const terms = args.map((arg) => deref(ctx, arg));
  const vars = terms.filter((term) => isVar(term)).length;
  if (vars > 1) instantiationError();
  if (vars === 0) {
    yield* succeedIf(needInteger(ctx, args[0]) + needInteger(ctx, args[1]) === needInteger(ctx, args[2]));
  } else if (isVar(terms[2])) {
    yield* unifyYield(ctx, args[2], makeNumber(needInteger(ctx, args[0]) + needInteger(ctx, args[1])));
  } else if (isVar(terms[0])) {
    yield* unifyYield(ctx, args[0], makeNumber(needInteger(ctx, args[2]) - needInteger(ctx, args[1])));
  } else {
    yield* unifyYield(ctx, args[1], makeNumber(needInteger(ctx, args[2]) - needInteger(ctx, args[0])));
  }
});
register("numlist", 3, function* (ctx, args) {
  const low = needInteger(ctx, args[0]);
  const high = needInteger(ctx, args[1]);
  const items = [];
  for (let n = low; n <= high; n++) items.push(makeNumber(n));
  yield* unifyYield(ctx, args[2], makeList(items));
});
register("random_member", 2, function* (ctx, args) {
  const items = needList(ctx, args[1]);
  if (items.length === 0) return;
  const picked = items[Math.floor(Math.random() * items.length)];
  yield* unifyYield(ctx, args[0], picked);
});
register("random_between", 3, function* (ctx, args) {
  const low = needInteger(ctx, args[0]);
  const high = needInteger(ctx, args[1]);
  const value = low + Math.floor(Math.random() * (high - low + 1));
  yield* unifyYield(ctx, args[2], makeNumber(value));
});
register("atom_length", 2, function* (ctx, args) {
  const name = needAtom(ctx, args[0]);
  yield* unifyYield(ctx, args[1], makeNumber([...name].length));
});
register("atom_concat", 3, function* (ctx, args) {
  const a = deref(ctx, args[0]);
  const b = deref(ctx, args[1]);
  const c = deref(ctx, args[2]);
  if (!isVar(a) && !isVar(b)) {
    yield* unifyYield(ctx, args[2], makeAtom(needAtom(ctx, args[0]) + needAtom(ctx, args[1])));
    return;
  }
  if (!isVar(c)) {
    const whole = needAtom(ctx, args[2]);
    const chars = [...whole];
    for (let i = 0; i <= chars.length; i++) {
      const mark = ctx.env.mark();
      const left = chars.slice(0, i).join("");
      const right = chars.slice(i).join("");
      if (unify(args[0], makeAtom(left), ctx.env) && unify(args[1], makeAtom(right), ctx.env)) yield true;
      ctx.env.undo(mark);
      if (ctx.cutToken.cut) break;
    }
    return;
  }
  instantiationError();
});
register("atom_chars", 2, function* (ctx, args) {
  const atomTerm = deref(ctx, args[0]);
  if (!isVar(atomTerm)) {
    yield* unifyYield(ctx, args[1], stringToCharsList(needAtom(ctx, args[0])));
    return;
  }
  const text = charsListToString(args[1], (t) => ctx.env.deref(t));
  if (text === null) typeError("list_of_chars", deref(ctx, args[1]));
  yield* unifyYield(ctx, args[0], makeAtom(text));
});
register("atom_codes", 2, function* (ctx, args) {
  const atomTerm = deref(ctx, args[0]);
  if (!isVar(atomTerm)) {
    yield* unifyYield(ctx, args[1], stringToCodesList(needAtom(ctx, args[0])));
    return;
  }
  const text = codesListToString(args[1], (t) => ctx.env.deref(t));
  if (text === null) typeError("list_of_codes", deref(ctx, args[1]));
  yield* unifyYield(ctx, args[0], makeAtom(text));
});
register("string_chars", 2, function* (ctx, args) {
  const term = deref(ctx, args[0]);
  if (!isVar(term)) {
    const text = isString(term) ? term.value : needAtom(ctx, args[0]);
    yield* unifyYield(ctx, args[1], stringToCharsList(text));
    return;
  }
  const text = charsListToString(args[1], (t) => ctx.env.deref(t));
  if (text === null) typeError("list_of_chars", deref(ctx, args[1]));
  yield* unifyYield(ctx, args[0], makeString(text));
});
register("string_codes", 2, function* (ctx, args) {
  const term = deref(ctx, args[0]);
  if (!isVar(term)) {
    const text = isString(term) ? term.value : needAtom(ctx, args[0]);
    yield* unifyYield(ctx, args[1], stringToCodesList(text));
    return;
  }
  const text = codesListToString(args[1], (t) => ctx.env.deref(t));
  if (text === null) typeError("list_of_codes", deref(ctx, args[1]));
  yield* unifyYield(ctx, args[0], makeString(text));
});
register("number_chars", 2, function* (ctx, args) {
  const term = deref(ctx, args[0]);
  if (!isVar(term)) {
    yield* unifyYield(ctx, args[1], stringToCharsList(String(needNumber(ctx, args[0]))));
    return;
  }
  const text = charsListToString(args[1], (t) => ctx.env.deref(t));
  if (text === null || text.trim() === "" || Number.isNaN(Number(text))) typeError("number", deref(ctx, args[1]));
  yield* unifyYield(ctx, args[0], makeNumber(Number(text)));
});
register("number_codes", 2, function* (ctx, args) {
  const term = deref(ctx, args[0]);
  if (!isVar(term)) {
    yield* unifyYield(ctx, args[1], stringToCodesList(String(needNumber(ctx, args[0]))));
    return;
  }
  const text = codesListToString(args[1], (t) => ctx.env.deref(t));
  if (text === null || Number.isNaN(Number(text))) typeError("number", deref(ctx, args[1]));
  yield* unifyYield(ctx, args[0], makeNumber(Number(text)));
});
register("char_code", 2, function* (ctx, args) {
  const charTerm = deref(ctx, args[0]);
  if (!isVar(charTerm)) {
    const name = needAtom(ctx, args[0]);
    if ([...name].length !== 1) typeError("character", charTerm);
    yield* unifyYield(ctx, args[1], makeNumber(name.codePointAt(0)));
    return;
  }
  const code = needInteger(ctx, args[1]);
  yield* unifyYield(ctx, args[0], makeAtom(String.fromCodePoint(code)));
});
register("upcase_atom", 2, function* (ctx, args) {
  yield* unifyYield(ctx, args[1], makeAtom(needAtom(ctx, args[0]).toUpperCase()));
});
register("downcase_atom", 2, function* (ctx, args) {
  yield* unifyYield(ctx, args[1], makeAtom(needAtom(ctx, args[0]).toLowerCase()));
});
register("sub_atom", 5, function* (ctx, args) {
  const whole = [...needAtom(ctx, args[0])];
  for (let before = 0; before <= whole.length; before++) {
    for (let length = 0; length <= whole.length - before; length++) {
      const after = whole.length - before - length;
      const sub = whole.slice(before, before + length).join("");
      const mark = ctx.env.mark();
      const ok = unify(args[1], makeNumber(before), ctx.env)
        && unify(args[2], makeNumber(length), ctx.env)
        && unify(args[3], makeNumber(after), ctx.env)
        && unify(args[4], makeAtom(sub), ctx.env);
      if (ok) yield true;
      ctx.env.undo(mark);
      if (ctx.cutToken.cut) return;
    }
  }
});
register("atomic_list_concat", 2, function* (ctx, args) {
  const items = needList(ctx, args[0]);
  const parts = items.map((item) => {
    const resolved = deref(ctx, item);
    if (isAtom(resolved)) return resolved.name;
    if (isString(resolved)) return resolved.value;
    if (isNumber(resolved)) return String(resolved.value);
    typeError("atomic", resolved);
  });
  yield* unifyYield(ctx, args[1], makeAtom(parts.join("")));
});
register("atomic_list_concat", 3, function* (ctx, args) {
  const separator = needAtom(ctx, args[1]);
  const listTerm = deref(ctx, args[0]);
  if (!isVar(listTerm)) {
    const items = needList(ctx, args[0]);
    const parts = items.map((item) => {
      const resolved = deref(ctx, item);
      if (isAtom(resolved)) return resolved.name;
      if (isNumber(resolved)) return String(resolved.value);
      typeError("atomic", resolved);
    });
    yield* unifyYield(ctx, args[2], makeAtom(parts.join(separator)));
    return;
  }
  const whole = needAtom(ctx, args[2]);
  const parts = separator === "" ? [whole] : whole.split(separator);
  yield* unifyYield(ctx, args[0], makeList(parts.map((part) => makeAtom(part))));
});
function writeTo(ctx, text) {
  ctx.engine.output.push(text);
  if (typeof ctx.engine.onOutput === "function") ctx.engine.onOutput(text);
}
register("write", 1, function* (ctx, args) {
  writeTo(ctx, formatTerm(args[0], { env: ctx.env }));
  yield true;
});
register("writeq", 1, function* (ctx, args) {
  writeTo(ctx, formatTerm(args[0], { env: ctx.env }));
  yield true;
});
register("writeln", 1, function* (ctx, args) {
  writeTo(ctx, formatTerm(args[0], { env: ctx.env }) + "\n");
  yield true;
});
register("print", 1, function* (ctx, args) {
  writeTo(ctx, formatTerm(args[0], { env: ctx.env }));
  yield true;
});
register("nl", 0, function* (ctx) {
  writeTo(ctx, "\n");
  yield true;
});
register("put_char", 1, function* (ctx, args) {
  writeTo(ctx, needAtom(ctx, args[0]));
  yield true;
});
register("put_code", 1, function* (ctx, args) {
  writeTo(ctx, String.fromCodePoint(needInteger(ctx, args[0])));
  yield true;
});
register("tab", 1, function* (ctx, args) {
  writeTo(ctx, " ".repeat(Math.max(0, needInteger(ctx, args[0]))));
  yield true;
});
export function formatString(template, values, ctx) {
  let out = "";
  let index = 0;
  for (let i = 0; i < template.length; i++) {
    if (template[i] !== "~") {
      out += template[i];
      continue;
    }
    i++;
    if (i >= template.length) {
      out += "~";
      break;
    }
    const code = template[i];
    const nextValue = () => {
      if (index >= values.length) typeError("format_argument", makeAtom(code));
      return values[index++];
    };
    if (code === "~") out += "~";
    else if (code === "n") out += "\n";
    else if (code === "t") out += "\t";
    else if (code === "w" || code === "q" || code === "p") out += formatTerm(nextValue(), { env: ctx.env });
    else if (code === "a") out += needAtom(ctx, nextValue());
    else if (code === "s") {
      const value = deref(ctx, nextValue());
      out += isString(value) ? value.value : needAtom(ctx, value);
    } else if (code === "d") out += String(Math.trunc(needNumber(ctx, nextValue())));
    else if (code === "D") out += Math.trunc(needNumber(ctx, nextValue())).toLocaleString("en-US");
    else if (code === "f") out += needNumber(ctx, nextValue()).toFixed(6);
    else if (code === "e") out += needNumber(ctx, nextValue()).toExponential(6);
    else if (code === "r") out += Math.trunc(needNumber(ctx, nextValue())).toString(16);
    else if (code === "c") out += String.fromCodePoint(needInteger(ctx, nextValue()));
    else out += "~" + code;
  }
  return out;
}
register("format", 1, function* (ctx, args) {
  const template = needAtom(ctx, args[0]);
  writeTo(ctx, formatString(template, [], ctx));
  yield true;
});
register("format", 2, function* (ctx, args) {
  const template = needAtom(ctx, args[0]);
  const values = needList(ctx, args[1]);
  writeTo(ctx, formatString(template, values, ctx));
  yield true;
});
register("phrase", 2, function* (ctx, args) {
  const goal = goalWithExtraArgs(needCallable(ctx, args[0]), [args[1], EMPTY_LIST]);
  yield* ctx.solveTerm(goal, ctx.module, ctx.cutToken, ctx.depth + 1);
});
register("phrase", 3, function* (ctx, args) {
  const goal = goalWithExtraArgs(needCallable(ctx, args[0]), [args[1], args[2]]);
  yield* ctx.solveTerm(goal, ctx.module, ctx.cutToken, ctx.depth + 1);
});
register("listing", 0, function* (ctx) {
  writeTo(ctx, ctx.engine.listing(ctx.module) + "\n");
  yield true;
});
register("listing", 1, function* (ctx, args) {
  const target = indicatorFromTerm(ctx, args[0]);
  writeTo(ctx, ctx.engine.listing(target.module ?? ctx.module, target) + "\n");
  yield true;
});
register("help", 1, function* (ctx, args) {
  const target = indicatorFromTerm(ctx, args[0]);
  const key = indicator(target.name, target.arity);
  const doc = docsFor(key);
  if (doc) writeTo(ctx, `${key}: ${doc}\n`);
  else writeTo(ctx, `${key}: no documentation available\n`);
  yield true;
});
register("current_module", 1, function* (ctx, args) {
  for (const name of ctx.engine.database.moduleNames()) {
    const mark = ctx.env.mark();
    if (unify(args[0], makeAtom(name), ctx.env)) yield true;
    ctx.env.undo(mark);
    if (ctx.cutToken.cut) break;
  }
});
register("use_module", 1, function* (ctx, args) {
  const term = needBound(ctx, args[0]);
  let library = null;
  if (isCompound(term) && term.functor === "library" && term.args.length === 1) library = needAtom(ctx, term.args[0]);
  else if (isAtom(term)) library = term.name;
  if (!library || !LIBRARIES.has(library)) existenceError("source_sink", term);
  ctx.engine.useLibrary(ctx.module, library);
  yield true;
});
register("module", 1, function* (ctx, args) {
  yield* succeedIf(needAtom(ctx, args[0]) === ctx.module);
});
register("set_prolog_flag", 2, function* (ctx, args) {
  const name = needAtom(ctx, args[0]);
  const value = deref(ctx, args[1]);
  ctx.engine.flags.set(name, isAtom(value) ? value.name : isNumber(value) ? value.value : termToJS(value, (t) => ctx.env.deref(t)));
  yield true;
});
register("current_prolog_flag", 2, function* (ctx, args) {
  const nameTerm = deref(ctx, args[0]);
  const entries = [...ctx.engine.flags.entries()];
  for (const [name, value] of entries) {
    const mark = ctx.env.mark();
    const valueTerm = typeof value === "number" ? makeNumber(value) : makeAtom(String(value));
    if (unify(args[0], makeAtom(name), ctx.env) && unify(args[1], valueTerm, ctx.env)) yield true;
    ctx.env.undo(mark);
    if (ctx.cutToken.cut) break;
  }
  void nameTerm;
});
register("op", 3, function* (ctx, args) {
  const prec = needInteger(ctx, args[0]);
  const type = needAtom(ctx, args[1]);
  const name = needAtom(ctx, args[2]);
  if (prec < 0 || prec > 1200) domainError("operator_priority", makeNumber(prec));
  if (prec === 0) ctx.engine.operators.remove(name, type);
  else ctx.engine.operators.define(prec, type, name);
  yield true;
});
register("current_op", 3, function* (ctx, args) {
  for (const entry of ctx.engine.operators.list()) {
    const mark = ctx.env.mark();
    const ok = unify(args[0], makeNumber(entry.prec), ctx.env)
      && unify(args[1], makeAtom(entry.type), ctx.env)
      && unify(args[2], makeAtom(entry.name), ctx.env);
    if (ok) yield true;
    ctx.env.undo(mark);
    if (ctx.cutToken.cut) break;
  }
});
register("read_term_from_atom", 2, function* (ctx, args) {
  const source = needAtom(ctx, args[0]);
  const { term } = parseTermString(source, { operators: ctx.engine.operators });
  yield* unifyYield(ctx, args[1], term);
});
register("term_to_atom", 2, function* (ctx, args) {
  const term = deref(ctx, args[0]);
  if (!isVar(term)) {
    yield* unifyYield(ctx, args[1], makeAtom(formatTerm(term, { env: ctx.env })));
    return;
  }
  const source = needAtom(ctx, args[1]);
  const parsed = parseTermString(source, { operators: ctx.engine.operators });
  yield* unifyYield(ctx, args[0], parsed.term);
});
register("atom_number", 2, function* (ctx, args) {
  const atomTerm = deref(ctx, args[0]);
  if (!isVar(atomTerm)) {
    const text = needAtom(ctx, args[0]);
    if (text.trim() === "" || Number.isNaN(Number(text))) typeError("number", atomTerm);
    yield* unifyYield(ctx, args[1], makeNumber(Number(text)));
    return;
  }
  yield* unifyYield(ctx, args[0], makeAtom(String(needNumber(ctx, args[1]))));
});
register("get_time", 1, function* (ctx, args) {
  yield* unifyYield(ctx, args[0], makeNumber(Date.now() / 1000));
});
register("sleep", 1, function* (ctx, args) {
  void needNumber(ctx, args[0]);
  yield true;
});
register("statistics", 2, function* (ctx, args) {
  const key = needAtom(ctx, args[0]);
  const stats = ctx.engine.stats();
  const value = stats[key] ?? 0;
  yield* unifyYield(ctx, args[1], makeNumber(typeof value === "number" ? value : 0));
});
register("halt", 0, function* (ctx) {
  ctx.engine.halted = true;
  yield true;
});
register("trace", 0, function* (ctx) {
  ctx.engine.tracing = true;
  yield true;
});
register("notrace", 0, function* (ctx) {
  ctx.engine.tracing = false;
  yield true;
});
register("spy", 1, function* (ctx, args) {
  const target = indicatorFromTerm(ctx, args[0]);
  ctx.engine.spyPoints.add(indicator(target.name, target.arity));
  yield true;
});
register("nospyall", 0, function* (ctx) {
  ctx.engine.spyPoints.clear();
  yield true;
});
register("expand_goal", 2, function* (ctx, args) {
  yield* unifyYield(ctx, args[1], cloneTerm(ctx.env.instantiate(args[0])));
});
register("dcg_translate_rule", 2, function* (ctx, args) {
  const term = needBound(ctx, args[0]);
  if (!isCompound(term) || term.functor !== "-->") typeError("dcg_rule", term);
  const expanded = expandDCG(term.args[0], term.args[1]);
  const body = expanded.body.reduceRight((acc, goal) => (acc === null ? goal : makeCompound(",", [goal, acc])), null) ?? makeAtom("true");
  yield* unifyYield(ctx, args[1], makeCompound(":-", [expanded.head, body]));
});
register("initialization", 1, function* (ctx, args) {
  yield* ctx.solveTerm(needCallable(ctx, args[0]), ctx.module, ctx.cutToken, ctx.depth + 1);
});
