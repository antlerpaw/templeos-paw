import { vector } from "./array.mjs";
import { domainError } from "./errors.mjs";
import {
  applyFunction, classifyItem, isFunctionValue, makeDerivedFunction,
  makeDfnFunction, makePrimFunction, makeTrainFunction,
} from "./evaluator.mjs";
import { parse, phraseToString } from "./parser.mjs";
import {
  applyPrimitiveDyadic, applyPrimitiveMonadic,
} from "./primitives.mjs";

// AST optimisation (constant folding for literal phrases) and a small
// stack bytecode compiler + VM for the phrase subset whose name classes
// are known at compile time. Anything outside the subset raises a
// DOMAIN error at compile time so callers can fall back to evaluate().
const FOLD_CTX = {
  io: 1,
  ct: 0,
  pp: 10,
  random: () => {
    throw domainError("cannot constant-fold randomness");
  },
  execute: null,
  format: null,
  formatSpec: null,
};

const NO_FOLD = new Set(["?", "⍎", "⍕"]);

export function optimizePhrase(phrase) {
  let folds = 0;
  let items = phrase.items.map((item) => optimizeItem(item).item);
  // Fold a whole literal phrase: [literal], [prim, literal],
  // [literal, prim, literal], and reduce/scan of a literal.
  const tryFoldWhole = (list) => {
    try {
      if (list.length === 1 && list[0].kind === "literal") return list;
      if (
        list.length === 2 && list[0].kind === "prim" &&
        list[1].kind === "literal" && !NO_FOLD.has(list[0].glyph)
      ) {
        const value = applyPrimitiveMonadic(list[0].glyph, list[1].value, FOLD_CTX);
        folds += 1;
        return [{ kind: "literal", value, position: list[0].position }];
      }
      if (
        list.length === 3 && list[0].kind === "literal" &&
        list[1].kind === "prim" && list[2].kind === "literal" &&
        !NO_FOLD.has(list[1].glyph)
      ) {
        const value = applyPrimitiveDyadic(
          list[1].glyph, list[0].value, list[2].value, FOLD_CTX,
        );
        folds += 1;
        return [{ kind: "literal", value, position: list[0].position }];
      }
      if (
        list.length === 2 && list[0].kind === "derived" &&
        (list[0].op === "/" || list[0].op === "\\" ||
          list[0].op === "⌿" || list[0].op === "⍀") &&
        list[0].left?.kind === "prim" && list[1].kind === "literal"
      ) {
        return list; // reduce folding needs an env; leave to the VM
      }
    } catch {
      return list;
    }
    return list;
  };
  items = tryFoldWhole(items);
  // Fold literal tails right-to-left: ... prim literal at the end is
  // the innermost application in APL evaluation order.
  let changed = true;
  while (changed && items.length >= 2) {
    changed = false;
    if (items.length >= 3) {
      const [a, fn, b] = items.slice(-3);
      const before = items[items.length - 4];
      const beforeIsFunction = items.length === 3 ||
        (before && ["prim", "derived", "dfn"].includes(before.kind));
      if (
        beforeIsFunction && a.kind === "literal" && fn.kind === "prim" &&
        b.kind === "literal" && !NO_FOLD.has(fn.glyph)
      ) {
        try {
          const value = applyPrimitiveDyadic(fn.glyph, a.value, b.value, FOLD_CTX);
          items = [...items.slice(0, -3),
            { kind: "literal", value, position: a.position }];
          folds += 1;
          changed = true;
          continue;
        } catch {
          // Leave the phrase unfolded.
        }
      }
    }
    const tail = items.slice(-2);
    if (
      tail[0].kind === "prim" && tail[1].kind === "literal" &&
      !NO_FOLD.has(tail[0].glyph) &&
      (items.length === 2 || items[items.length - 3].kind !== "literal")
    ) {
      try {
        const value = applyPrimitiveMonadic(tail[0].glyph, tail[1].value, FOLD_CTX);
        items = [...items.slice(0, -2),
          { kind: "literal", value, position: tail[0].position }];
        folds += 1;
        changed = true;
      } catch {
        break;
      }
    }
  }
  // Drop identity same-functions: ⊢x and ⊣x are x.
  if (
    items.length >= 2 && items[0].kind === "prim" &&
    (items[0].glyph === "⊢" || items[0].glyph === "⊣")
  ) {
    items = items.slice(1);
    folds += 1;
  }
  return {
    phrase: { ...phrase, items },
    folds,
  };
}

function optimizeItem(item) {
  let folds = 0;
  if (item.kind === "paren") {
    const inner = optimizePhrase(item.phrase);
    folds += inner.folds;
    if (inner.phrase.items.length === 1 && inner.phrase.items[0].kind === "literal") {
      return { item: inner.phrase.items[0], folds };
    }
    return { item: { ...item, phrase: inner.phrase }, folds };
  }
  if (item.kind === "dfn") {
    const body = item.body.map((stmt) => {
      const optimized = optimizeStatement(stmt);
      folds += optimized.folds;
      return optimized.statement;
    });
    return { item: { ...item, body }, folds };
  }
  if (item.kind === "index") {
    const indices = item.indices.map((phrase) => {
      if (!phrase) return phrase;
      const optimized = optimizePhrase(phrase);
      folds += optimized.folds;
      return optimized.phrase;
    });
    return { item: { ...item, indices }, folds };
  }
  return { item, folds };
}

export function optimizeStatement(stmt) {
  let folds = 0;
  const optPhrase = (phrase) => {
    if (!phrase) return phrase;
    const optimized = optimizePhrase(phrase);
    folds += optimized.folds;
    return optimized.phrase;
  };
  const optBody = (body) => (body ?? []).map((inner) => {
    const optimized = optimizeStatement(inner);
    folds += optimized.folds;
    return optimized.statement;
  });
  let statement;
  switch (stmt.kind) {
    case "expr":
      statement = { ...stmt, phrase: optPhrase(stmt.phrase) };
      break;
    case "assign":
      statement = { ...stmt, phrase: optPhrase(stmt.phrase) };
      break;
    case "guard":
      statement = {
        ...stmt,
        condition: optPhrase(stmt.condition),
        body: optimizeStatement(stmt.body).statement,
      };
      break;
    case "if":
      statement = {
        ...stmt,
        branches: stmt.branches.map((branch) => ({
          ...branch,
          condition: optPhrase(branch.condition),
          body: optBody(branch.body),
        })),
        elseBody: stmt.elseBody ? optBody(stmt.elseBody) : null,
      };
      break;
    case "while":
      statement = {
        ...stmt, condition: optPhrase(stmt.condition), body: optBody(stmt.body),
      };
      break;
    case "repeat":
      statement = {
        ...stmt, condition: optPhrase(stmt.condition), body: optBody(stmt.body),
      };
      break;
    case "for":
      statement = {
        ...stmt, phrase: optPhrase(stmt.phrase), body: optBody(stmt.body),
      };
      break;
    case "select":
      statement = {
        ...stmt,
        phrase: optPhrase(stmt.phrase),
        cases: stmt.cases.map((branch) => ({
          values: optPhrase(branch.values),
          body: optBody(branch.body),
        })),
        elseBody: stmt.elseBody ? optBody(stmt.elseBody) : null,
      };
      break;
    case "try":
      statement = {
        ...stmt,
        body: optBody(stmt.body),
        catchBody: stmt.catchBody ? optBody(stmt.catchBody) : null,
      };
      break;
    case "return":
    case "goto":
      statement = { ...stmt, phrase: optPhrase(stmt.phrase) };
      break;
    case "tradfn":
      statement = { ...stmt, body: optBody(stmt.body) };
      break;
    default:
      statement = stmt;
  }
  return { statement, folds };
}

export function optimizeProgram(program) {
  let folds = 0;
  const body = program.body.map((stmt) => {
    const optimized = optimizeStatement(stmt);
    folds += optimized.folds;
    return optimized.statement;
  });
  return { program: { ...program, body }, folds };
}

export function optimizeSource(source) {
  return optimizeProgram(parse(source));
}

export function countAstNodes(node) {
  if (!node || typeof node !== "object") return 0;
  let count = node.kind ? 1 : 0;
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const entry of value) count += countAstNodes(entry);
    } else if (value && typeof value === "object" && !(value instanceof Object && "shape" in value && "data" in value)) {
      count += countAstNodes(value);
    }
  }
  return count;
}

// --- Bytecode ---------------------------------------------------------------
export const OPCODES = [
  "PUSH", "LOAD", "PUSH_FN", "CALL1", "CALL2", "STRAND", "STORE",
];

function isSyntacticFunction(item, knownFunctions) {
  switch (item.kind) {
    case "prim":
    case "dfn":
    case "derived":
      return true;
    case "name":
      return knownFunctions.has(item.name);
    case "paren":
      return item.phrase.items.every((inner) =>
        isSyntacticFunction(inner, knownFunctions));
    default:
      return false;
  }
}

function functionFromItem(item, env, knownFunctions) {
  switch (item.kind) {
    case "prim":
      return makePrimFunction(item.glyph);
    case "dfn":
      return makeDfnFunction(item.body, env);
    case "name": {
      const value = env.lookup(item.name);
      if (!isFunctionValue(value)) {
        throw domainError("bytecode: " + item.name + " is not a function");
      }
      return value;
    }
    case "derived": {
      if (item.op === "∘." && item.left === null) {
        return makeDerivedFunction(
          "∘.", null, functionFromItem(item.right, env, knownFunctions),
        );
      }
      const left = functionFromItem(item.left, env, knownFunctions);
      let right = null;
      if (item.right) {
        right = ["∘", ".", "∘.", "⍥", "⍢"].includes(item.op)
          ? functionFromItem(item.right, env, knownFunctions)
          : classifyItem(item.right, env).value;
      }
      return makeDerivedFunction(item.op, left, right);
    }
    case "paren":
      return makeTrainFunction(
        item.phrase.items.map((inner) => functionFromItem(inner, env, knownFunctions)),
      );
    default:
      throw domainError("bytecode: cannot compile function item " + item.kind);
  }
}

export function compilePhrase(phrase, env, options = {}) {
  const knownFunctions = new Set(options.knownFunctions ?? []);
  const code = [];
  const items = phrase.items;
  const compileSeq = (lo, hi) => {
    if (lo > hi) throw domainError("bytecode: empty phrase");
    if (lo === hi) {
      compileOperand(items[lo]);
      return;
    }
    if (isSyntacticFunction(items[lo], knownFunctions)) {
      const restAllFunctions = items
        .slice(lo, hi + 1)
        .every((item) => isSyntacticFunction(item, knownFunctions));
      if (restAllFunctions) {
        code.push({
          op: "PUSH_FN",
          fn: makeTrainFunction(items.slice(lo, hi + 1).map((item) =>
            functionFromItem(item, env, knownFunctions))),
        });
        return;
      }
      compileSeq(lo + 1, hi);
      code.push({ op: "PUSH_FN", fn: functionFromItem(items[lo], env, knownFunctions) });
      code.push({ op: "CALL1" });
      return;
    }
    let cursor = lo;
    const operands = [];
    while (cursor <= hi && !isSyntacticFunction(items[cursor], knownFunctions)) {
      operands.push(items[cursor]);
      cursor += 1;
    }
    for (const operand of operands) compileOperand(operand);
    if (operands.length > 1) code.push({ op: "STRAND", count: operands.length });
    if (cursor > hi) return;
    if (cursor === hi) throw domainError("bytecode: missing right argument");
    compileSeq(cursor + 1, hi);
    code.push({ op: "PUSH_FN", fn: functionFromItem(items[cursor], env, knownFunctions) });
    code.push({ op: "CALL2" });
  };
  const compileOperand = (item) => {
    switch (item.kind) {
      case "literal":
        code.push({ op: "PUSH", value: item.value });
        return;
      case "name":
        if (knownFunctions.has(item.name)) {
          code.push({ op: "PUSH_FN", fn: functionFromItem(item, env, knownFunctions) });
        } else {
          code.push({ op: "LOAD", name: item.name });
        }
        return;
      case "paren":
        compilePhraseInto(item.phrase, env, knownFunctions, code);
        return;
      case "prim":
      case "dfn":
      case "derived":
        code.push({ op: "PUSH_FN", fn: functionFromItem(item, env, knownFunctions) });
        return;
      default:
        throw domainError("bytecode: cannot compile item kind " + item.kind);
    }
  };
  compileSeq(0, items.length - 1);
  return code;
}

function compilePhraseInto(phrase, env, knownFunctions, code) {
  const inner = compilePhrase(phrase, env, { knownFunctions: [...knownFunctions] });
  code.push(...inner);
}

export function compileSource(source, env, options = {}) {
  const program = parse(source);
  if (program.body.length !== 1 || program.body[0].kind !== "expr") {
    throw domainError("bytecode: source must be a single expression");
  }
  return compilePhrase(program.body[0].phrase, env, options);
}

export function executeBytecode(code, env) {
  const stack = [];
  for (const instruction of code) {
    switch (instruction.op) {
      case "PUSH":
        stack.push(instruction.value);
        break;
      case "LOAD": {
        const value = env.lookup(instruction.name);
        if (value === undefined) {
          throw domainError("bytecode: undefined name " + instruction.name);
        }
        stack.push(value);
        break;
      }
      case "PUSH_FN":
        stack.push(instruction.fn);
        break;
      case "STRAND": {
        const parts = stack.splice(stack.length - instruction.count, instruction.count);
        const items = parts.map((value) =>
          value.isScalar ? value.data[0] : value);
        stack.push(vector(items));
        break;
      }
      case "CALL1": {
        const fn = stack.pop();
        const argument = stack.pop();
        stack.push(applyFunction(fn, null, argument, false, env));
        break;
      }
      case "CALL2": {
        const fn = stack.pop();
        const right = stack.pop();
        const left = stack.pop();
        stack.push(applyFunction(fn, left, right, true, env));
        break;
      }
      case "STORE": {
        const value = stack[stack.length - 1];
        env.define(instruction.name, value);
        break;
      }
      default:
        throw domainError("bytecode: unknown opcode " + instruction.op);
    }
  }
  if (stack.length !== 1) {
    throw domainError("bytecode: stack imbalance (" + stack.length + " values)");
  }
  return stack[0];
}


export function disassemble(code) {
  return code.map((instruction, index) => {
    const detail = instruction.op === "PUSH"
      ? " " + phraseToString({ items: [{ kind: "literal", value: instruction.value }] })
      : instruction.op === "LOAD" || instruction.op === "STORE"
        ? " " + instruction.name
        : instruction.op === "STRAND"
          ? " " + instruction.count
          : "";
    return String(index).padStart(3, "0") + " " + instruction.op + detail;
  }).join("\n");
}
