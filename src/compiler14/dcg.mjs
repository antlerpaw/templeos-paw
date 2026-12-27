import { EMPTY_LIST, isAtom, isCompound, makeAtom, makeCompound, makeList, makeVar, properListToArray } from "./terms.mjs";
import { flattenConjunction } from "./parser.mjs";
let dcgVarCounter = 0;
function freshDcgVar() {
  dcgVarCounter++;
  return makeVar(`_S${dcgVarCounter}`);
}
export function expandDCG(head, bodyTerm) {
  const start = freshDcgVar();
  const end = freshDcgVar();
  const expandedHead = extendHead(head, start, end);
  const goals = expandDCGBody(bodyTerm, start, end);
  return { head: expandedHead, body: goals };
}
export function extendHead(head, start, end) {
  if (isAtom(head)) return makeCompound(head.name, [start, end]);
  if (isCompound(head) && head.functor === ":" && head.args.length === 2) {
    return makeCompound(":", [head.args[0], extendHead(head.args[1], start, end)]);
  }
  if (isCompound(head)) return makeCompound(head.functor, [...head.args, start, end]);
  throw new Error("DCG head must be callable");
}
export function extendGoal(goal, start, end) {
  if (isAtom(goal)) return makeCompound(goal.name, [start, end]);
  if (isCompound(goal) && goal.functor === ":" && goal.args.length === 2) {
    return makeCompound(":", [goal.args[0], extendGoal(goal.args[1], start, end)]);
  }
  if (isCompound(goal)) return makeCompound(goal.functor, [...goal.args, start, end]);
  throw new Error("DCG nonterminal must be callable");
}
export function expandDCGBody(body, start, end) {
  if (isAtom(body) && body.name === "[]") {
    return [makeCompound("=", [start, end])];
  }
  if (isCompound(body) && body.functor === "." && body.args.length === 2) {
    const items = properListToArray(body);
    if (items) return [makeCompound("=", [start, makeList(items, end)])];
    return [makeCompound("=", [start, body])];
  }
  if (isCompound(body) && body.functor === "{}" && body.args.length === 1) {
    return [...flattenConjunction(body.args[0]), makeCompound("=", [start, end])];
  }
  if (isAtom(body) && body.name === "!") {
    return [makeAtom("!"), makeCompound("=", [start, end])];
  }
  if (isCompound(body) && body.functor === "," && body.args.length === 2) {
    const middle = freshDcgVar();
    return [...expandDCGBody(body.args[0], start, middle), ...expandDCGBody(body.args[1], middle, end)];
  }
  if (isCompound(body) && body.functor === ";" && body.args.length === 2) {
    const leftGoals = expandDCGBody(body.args[0], start, end);
    const rightGoals = expandDCGBody(body.args[1], start, end);
    return [makeCompound(";", [conjoin(leftGoals), conjoin(rightGoals)])];
  }
  if (isCompound(body) && body.functor === "->" && body.args.length === 2) {
    const middle = freshDcgVar();
    const condGoals = expandDCGBody(body.args[0], start, middle);
    const thenGoals = expandDCGBody(body.args[1], middle, end);
    return [makeCompound("->", [conjoin(condGoals), conjoin(thenGoals)])];
  }
  if (isCompound(body) && body.functor === "\\+" && body.args.length === 1) {
    const middle = freshDcgVar();
    const inner = expandDCGBody(body.args[0], start, middle);
    return [makeCompound("\\+", [conjoin(inner)]), makeCompound("=", [start, end])];
  }
  if (isCompound(body) && body.functor === "call" && body.args.length === 1) {
    return [makeCompound("phrase", [body.args[0], start, end])];
  }
  if (isCompound(body) && body.functor === "phrase" && body.args.length >= 1) {
    return [makeCompound("phrase", [body.args[0], start, end])];
  }
  if (isAtom(body) || isCompound(body)) {
    return [extendGoal(body, start, end)];
  }
  throw new Error("Invalid DCG body element");
}
function conjoin(goals) {
  if (goals.length === 0) return makeAtom("true");
  let result = goals[goals.length - 1];
  for (let i = goals.length - 2; i >= 0; i--) result = makeCompound(",", [goals[i], result]);
  return result;
}
export function isDCGTerminal(term) {
  return (isAtom(term) && term.name === "[]") || (isCompound(term) && term.functor === "." && term.args.length === 2);
}
export function dcgHeadIndicator(head) {
  if (isAtom(head)) return { name: head.name, arity: 2 };
  if (isCompound(head)) return { name: head.functor, arity: head.args.length + 2 };
  return null;
}
export function translateDCGRule(ruleTerm) {
  if (!isCompound(ruleTerm) || ruleTerm.functor !== "-->" || ruleTerm.args.length !== 2) return null;
  const expanded = expandDCG(ruleTerm.args[0], ruleTerm.args[1]);
  return makeCompound(":-", [expanded.head, conjoin(expanded.body)]);
}
