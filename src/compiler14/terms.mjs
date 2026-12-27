let nextVarId = 1;
export const EMPTY_LIST = Object.freeze({ type: "atom", name: "[]" });
export function makeVar(name = "_") {
  return { type: "var", id: nextVarId++, name };
}
export function makeAtom(name) {
  if (name === "[]") return EMPTY_LIST;
  return { type: "atom", name: String(name) };
}
export function makeNumber(value) {
  return { type: "number", value: Number(value) };
}
export function makeString(value) {
  return { type: "string", value: String(value) };
}
export function makeCompound(functor, args) {
  return { type: "compound", functor: String(functor), args: [...args] };
}
export function cons(head, tail) {
  return makeCompound(".", [head, tail]);
}
export function makeList(items, tail = EMPTY_LIST) {
  let result = tail;
  for (let i = items.length - 1; i >= 0; i--) result = cons(items[i], result);
  return result;
}
export function isVar(term) {
  return term?.type === "var";
}
export function isAtom(term) {
  return term?.type === "atom";
}
export function isNumber(term) {
  return term?.type === "number";
}
export function isIntegerTerm(term) {
  return isNumber(term) && Number.isInteger(term.value);
}
export function isFloatTerm(term) {
  return isNumber(term) && !Number.isInteger(term.value);
}
export function isString(term) {
  return term?.type === "string";
}
export function isCompound(term) {
  return term?.type === "compound";
}
export function isAtomic(term) {
  return isAtom(term) || isNumber(term) || isString(term);
}
export function isListCell(term) {
  return isCompound(term) && term.functor === "." && term.args.length === 2;
}
export function isEmptyList(term) {
  return isAtom(term) && term.name === "[]";
}
export function isCallable(term) {
  return isAtom(term) || isCompound(term);
}
export function functorOf(term) {
  if (isAtom(term)) return { name: term.name, arity: 0 };
  if (isCompound(term)) return { name: term.functor, arity: term.args.length };
  if (isNumber(term)) return { name: String(term.value), arity: 0 };
  if (isString(term)) return { name: term.value, arity: 0 };
  return null;
}
export function indicator(name, arity) {
  return `${name}/${arity}`;
}
export function termIndicator(term) {
  const f = functorOf(term);
  return f ? indicator(f.name, f.arity) : null;
}
export function parseIndicator(text) {
  const match = /^(.+)\/(\d+)$/.exec(String(text));
  if (!match) return null;
  return { name: match[1], arity: Number(match[2]) };
}
export function indicatorTerm(name, arity) {
  return makeCompound("/", [makeAtom(name), makeNumber(arity)]);
}
export function identityDeref(term) {
  return term;
}
export function derefWith(term, lookup) {
  let current = term;
  const seen = new Set();
  while (isVar(current)) {
    if (seen.has(current.id)) break;
    seen.add(current.id);
    const bound = lookup(current);
    if (bound === undefined || bound === current) break;
    current = bound;
  }
  return current;
}
export function cloneTerm(term, varMap = new Map()) {
  if (isVar(term)) {
    if (term.name === "_") return makeVar("_");
    if (!varMap.has(term.id)) varMap.set(term.id, makeVar(term.name));
    return varMap.get(term.id);
  }
  if (isCompound(term)) return makeCompound(term.functor, term.args.map((arg) => cloneTerm(arg, varMap)));
  if (isAtom(term)) return makeAtom(term.name);
  if (isNumber(term)) return makeNumber(term.value);
  if (isString(term)) return makeString(term.value);
  throw new TypeError(`Cannot clone term of type ${term?.type}`);
}
export function freshClause(head, body) {
  const varMap = new Map();
  return {
    head: cloneTerm(head, varMap),
    body: body.map((goal) => cloneTerm(goal, varMap)),
    varMap,
  };
}
export function instantiateBound(term, deref, varMap = new Map(), expanding = new Set()) {
  if (isVar(term) && expanding.has(term.id)) {
    if (!varMap.has(term.id)) varMap.set(term.id, makeVar(term.name));
    return varMap.get(term.id);
  }
  const resolved = deref(term);
  if (isVar(resolved)) {
    if (!varMap.has(resolved.id)) varMap.set(resolved.id, makeVar(resolved.name));
    return varMap.get(resolved.id);
  }
  if (isCompound(resolved)) {
    const nextExpanding = new Set(expanding);
    if (isVar(term)) nextExpanding.add(term.id);
    return makeCompound(resolved.functor, resolved.args.map((arg) => instantiateBound(arg, deref, varMap, nextExpanding)));
  }
  return cloneTerm(resolved);
}
export function collectVars(term, deref = identityDeref, out = [], seen = new Set(), expanding = new Set()) {
  if (isVar(term) && expanding.has(term.id)) return out;
  const nextExpanding = new Set(expanding);
  if (isVar(term)) nextExpanding.add(term.id);
  const resolved = deref(term);
  if (isVar(resolved)) {
    if (!seen.has(resolved.id)) {
      seen.add(resolved.id);
      out.push(resolved);
    }
    return out;
  }
  if (isCompound(resolved)) {
    for (const arg of resolved.args) collectVars(arg, deref, out, seen, nextExpanding);
  }
  return out;
}
export function collectNamedVars(term, deref = identityDeref) {
  return collectVars(term, deref).filter((v) => v.name !== "_");
}
export function isGround(term, deref = identityDeref) {
  const resolved = deref(term);
  if (isVar(resolved)) return false;
  if (isCompound(resolved)) return resolved.args.every((arg) => isGround(arg, deref));
  return true;
}
export function termSize(term, deref = identityDeref) {
  const resolved = deref(term);
  if (!isCompound(resolved)) return 1;
  return 1 + resolved.args.reduce((sum, arg) => sum + termSize(arg, deref), 0);
}
export function termDepth(term, deref = identityDeref) {
  const resolved = deref(term);
  if (!isCompound(resolved) || resolved.args.length === 0) return 1;
  return 1 + Math.max(...resolved.args.map((arg) => termDepth(arg, deref)));
}
export function subterms(term, deref = identityDeref, out = []) {
  const resolved = deref(term);
  out.push(resolved);
  if (isCompound(resolved)) {
    for (const arg of resolved.args) subterms(arg, deref, out);
  }
  return out;
}
export function containsFunctor(term, name, arity, deref = identityDeref) {
  return subterms(term, deref).some((sub) => {
    const f = functorOf(sub);
    return f && f.name === name && (arity === undefined || f.arity === arity);
  });
}
export function listToArray(term, deref = identityDeref) {
  const items = [];
  let current = deref(term);
  const seen = new Set();
  while (isListCell(current)) {
    if (seen.has(current)) return null;
    seen.add(current);
    items.push(current.args[0]);
    current = deref(current.args[1]);
  }
  return { items, tail: current };
}
export function isProperList(term, deref = identityDeref) {
  const parsed = listToArray(term, deref);
  return parsed !== null && isEmptyList(parsed.tail);
}
export function properListToArray(term, deref = identityDeref) {
  const parsed = listToArray(term, deref);
  if (!parsed || !isEmptyList(parsed.tail)) return null;
  return parsed.items;
}
export function listLength(term, deref = identityDeref) {
  const items = properListToArray(term, deref);
  return items ? items.length : -1;
}
export function appendLists(left, right, deref = identityDeref) {
  const parsed = listToArray(left, deref);
  if (!parsed) return null;
  return makeList(parsed.items, right);
}
export function reverseListTerm(term, deref = identityDeref) {
  const items = properListToArray(term, deref);
  if (!items) return null;
  return makeList([...items].reverse());
}
export function stringToCharsList(text) {
  return makeList([...String(text)].map((ch) => makeAtom(ch)));
}
export function stringToCodesList(text) {
  return makeList([...String(text)].map((ch) => makeNumber(ch.codePointAt(0))));
}
export function charsListToString(term, deref = identityDeref) {
  const items = properListToArray(term, deref);
  if (!items) return null;
  const chars = [];
  for (const item of items) {
    const resolved = deref(item);
    if (isAtom(resolved) && [...resolved.name].length === 1) chars.push(resolved.name);
    else if (isString(resolved) && [...resolved.value].length === 1) chars.push(resolved.value);
    else return null;
  }
  return chars.join("");
}
export function codesListToString(term, deref = identityDeref) {
  const items = properListToArray(term, deref);
  if (!items) return null;
  const chars = [];
  for (const item of items) {
    const resolved = deref(item);
    if (!isIntegerTerm(resolved)) return null;
    chars.push(String.fromCodePoint(resolved.value));
  }
  return chars.join("");
}
export function termToAtomName(term, deref = identityDeref) {
  const resolved = deref(term);
  if (isAtom(resolved)) return resolved.name;
  if (isString(resolved)) return resolved.value;
  return null;
}
export function equalTerms(left, right, deref = identityDeref) {
  const a = deref(left);
  const b = deref(right);
  if (isVar(a) || isVar(b)) return isVar(a) && isVar(b) && a.id === b.id;
  if (a.type !== b.type) return false;
  if (isAtom(a)) return a.name === b.name;
  if (isNumber(a)) return a.value === b.value;
  if (isString(a)) return a.value === b.value;
  if (isCompound(a)) {
    if (a.functor !== b.functor || a.args.length !== b.args.length) return false;
    return a.args.every((arg, i) => equalTerms(arg, b.args[i], deref));
  }
  return false;
}
export function variantOf(left, right, deref = identityDeref) {
  const forward = new Map();
  const backward = new Map();
  const check = (a0, b0) => {
    const a = deref(a0);
    const b = deref(b0);
    if (isVar(a) || isVar(b)) {
      if (!isVar(a) || !isVar(b)) return false;
      if (forward.has(a.id)) return forward.get(a.id) === b.id;
      if (backward.has(b.id)) return false;
      forward.set(a.id, b.id);
      backward.set(b.id, a.id);
      return true;
    }
    if (a.type !== b.type) return false;
    if (isAtom(a)) return a.name === b.name;
    if (isNumber(a)) return a.value === b.value;
    if (isString(a)) return a.value === b.value;
    if (isCompound(a)) {
      return a.functor === b.functor && a.args.length === b.args.length && a.args.every((arg, i) => check(arg, b.args[i]));
    }
    return false;
  };
  return check(left, right);
}
export function matchTerm(pattern, term, deref = identityDeref, bindings = new Map()) {
  const p = deref(pattern);
  const t = deref(term);
  if (isVar(p)) {
    if (bindings.has(p.id)) return equalTerms(bindings.get(p.id), t, deref) ? bindings : null;
    bindings.set(p.id, t);
    return bindings;
  }
  if (isVar(t)) return null;
  if (p.type !== t.type) return null;
  if (isAtom(p)) return p.name === t.name ? bindings : null;
  if (isNumber(p)) return p.value === t.value ? bindings : null;
  if (isString(p)) return p.value === t.value ? bindings : null;
  if (isCompound(p)) {
    if (p.functor !== t.functor || p.args.length !== t.args.length) return null;
    for (let i = 0; i < p.args.length; i++) {
      if (!matchTerm(p.args[i], t.args[i], deref, bindings)) return null;
    }
    return bindings;
  }
  return null;
}
export function subsumesTerm(general, specific, deref = identityDeref) {
  return matchTerm(general, specific, deref, new Map()) !== null;
}
function typeRank(term) {
  if (isVar(term)) return 0;
  if (isNumber(term)) return 1;
  if (isString(term)) return 2;
  if (isAtom(term)) return 3;
  return 4;
}
export function compareTerms(left, right, deref = identityDeref) {
  const a = deref(left);
  const b = deref(right);
  const rankDiff = typeRank(a) - typeRank(b);
  if (rankDiff !== 0) return rankDiff < 0 ? -1 : 1;
  if (isVar(a)) return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
  if (isNumber(a)) return a.value === b.value ? 0 : a.value < b.value ? -1 : 1;
  if (isString(a)) return a.value === b.value ? 0 : a.value < b.value ? -1 : 1;
  if (isAtom(a)) return a.name === b.name ? 0 : a.name < b.name ? -1 : 1;
  if (isCompound(a)) {
    if (a.args.length !== b.args.length) return a.args.length < b.args.length ? -1 : 1;
    if (a.functor !== b.functor) return a.functor < b.functor ? -1 : 1;
    for (let i = 0; i < a.args.length; i++) {
      const diff = compareTerms(a.args[i], b.args[i], deref);
      if (diff !== 0) return diff;
    }
    return 0;
  }
  return 0;
}
export function sortTerms(terms, deref = identityDeref) {
  return [...terms].sort((a, b) => compareTerms(a, b, deref));
}
export function dedupeSortedTerms(terms, deref = identityDeref) {
  const sorted = sortTerms(terms, deref);
  const out = [];
  for (const term of sorted) {
    if (out.length === 0 || compareTerms(out[out.length - 1], term, deref) !== 0) out.push(term);
  }
  return out;
}
export function hashTerm(term, deref = identityDeref) {
  const resolved = deref(term);
  if (isVar(resolved)) return `var:${resolved.id}`;
  if (isAtom(resolved)) return `atom:${resolved.name}`;
  if (isNumber(resolved)) return `number:${resolved.value}`;
  if (isString(resolved)) return `string:${resolved.value}`;
  if (isCompound(resolved)) return `${resolved.functor}/${resolved.args.length}(${resolved.args.map((arg) => hashTerm(arg, deref)).join(",")})`;
  return "unknown";
}
export function firstArgIndexKey(term, deref = identityDeref) {
  const resolved = deref(term);
  if (isVar(resolved)) return null;
  if (isAtom(resolved)) return `atom:${resolved.name}`;
  if (isNumber(resolved)) return `number:${resolved.value}`;
  if (isString(resolved)) return `string:${resolved.value}`;
  if (isCompound(resolved)) return `compound:${resolved.functor}/${resolved.args.length}`;
  return null;
}
export function atomNeedsQuotes(name) {
  if (name === "[]" || name === "{}" || name === "!" || name === ";") return false;
  if (/^[a-z][A-Za-z0-9_]*$/.test(name)) return false;
  if (/^[#&*+\-./:<=>?@\\^~]+$/.test(name)) return false;
  return true;
}
export function quoteAtom(name) {
  if (!atomNeedsQuotes(name)) return name;
  const escaped = String(name).replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
  return `'${escaped}'`;
}
export function quoteString(value) {
  const escaped = String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
  return `"${escaped}"`;
}
export function termFromJS(value) {
  if (value === null || value === undefined) return EMPTY_LIST;
  if (typeof value === "number") return makeNumber(value);
  if (typeof value === "boolean") return makeAtom(value ? "true" : "false");
  if (typeof value === "string") return makeAtom(value);
  if (Array.isArray(value)) return makeList(value.map((item) => termFromJS(item)));
  if (value && typeof value === "object" && typeof value.type === "string") return cloneTerm(value);
  if (value && typeof value === "object") {
    const entries = Object.entries(value).map(([key, val]) => makeCompound("=", [makeAtom(key), termFromJS(val)]));
    return makeCompound("dict", [makeList(entries)]);
  }
  return makeAtom(String(value));
}
export function termToJS(term, deref = identityDeref) {
  const resolved = deref(term);
  if (isVar(resolved)) return { $var: resolved.name };
  if (isAtom(resolved)) {
    if (resolved.name === "[]") return [];
    if (resolved.name === "true") return true;
    if (resolved.name === "false") return false;
    return resolved.name;
  }
  if (isNumber(resolved)) return resolved.value;
  if (isString(resolved)) return resolved.value;
  if (isListCell(resolved)) {
    const items = properListToArray(resolved, deref);
    if (items) return items.map((item) => termToJS(item, deref));
  }
  if (isCompound(resolved)) {
    return { functor: resolved.functor, args: resolved.args.map((arg) => termToJS(arg, deref)) };
  }
  return null;
}
export function validateTerm(term, path = "term") {
  if (!term || typeof term !== "object") return [`${path} is not an object`];
  const errors = [];
  if (isVar(term)) {
    if (typeof term.id !== "number") errors.push(`${path}.id must be a number`);
    if (typeof term.name !== "string") errors.push(`${path}.name must be a string`);
  } else if (isAtom(term)) {
    if (typeof term.name !== "string") errors.push(`${path}.name must be a string`);
  } else if (isNumber(term)) {
    if (typeof term.value !== "number") errors.push(`${path}.value must be a number`);
  } else if (isString(term)) {
    if (typeof term.value !== "string") errors.push(`${path}.value must be a string`);
  } else if (isCompound(term)) {
    if (typeof term.functor !== "string") errors.push(`${path}.functor must be a string`);
    if (!Array.isArray(term.args)) errors.push(`${path}.args must be an array`);
    else term.args.forEach((arg, i) => errors.push(...validateTerm(arg, `${path}.args[${i}]`)));
  } else {
    errors.push(`${path} has unknown type ${term.type}`);
  }
  return errors;
}
export function renameVarsInOrder(term, prefix = "V") {
  const vars = collectVars(term);
  const map = new Map();
  vars.forEach((v, i) => map.set(v.id, makeVar(`${prefix}${i}`)));
  const rebuild = (current) => {
    if (isVar(current)) return map.get(current.id) ?? makeVar(current.name);
    if (isCompound(current)) return makeCompound(current.functor, current.args.map(rebuild));
    return cloneTerm(current);
  };
  return { term: rebuild(term), vars };
}
export function numberVarsTerm(term, start = 0, deref = identityDeref) {
  const vars = collectVars(term, deref);
  const map = new Map();
  vars.forEach((v, i) => map.set(v.id, makeCompound("$VAR", [makeNumber(start + i)])));
  const rebuild = (current0) => {
    const current = deref(current0);
    if (isVar(current)) return map.get(current.id);
    if (isCompound(current)) return makeCompound(current.functor, current.args.map(rebuild));
    return cloneTerm(current);
  };
  return { term: rebuild(term), count: vars.length };
}
export function debugTerm(term) {
  if (isVar(term)) return `${term.name}#${term.id}`;
  if (isAtom(term)) return term.name;
  if (isNumber(term)) return String(term.value);
  if (isString(term)) return quoteString(term.value);
  if (isCompound(term)) return `${term.functor}(${term.args.map(debugTerm).join(",")})`;
  return "?";
}
