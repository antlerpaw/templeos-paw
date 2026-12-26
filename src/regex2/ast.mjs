// Abstract syntax tree for regex2.
//
// Node shapes (plain objects, `type` discriminates):
//   { type: "empty" }
//   { type: "char", value }                  literal string (1 code point)
//   { type: "any" }                          dot
//   { type: "class", cls }                   CharClass instance
//   { type: "seq", items: [...] }            concatenation
//   { type: "alt", branches: [...] }         alternation, in source order
//   { type: "group", index, name, child }    index null = non-capturing
//   { type: "quant", child, min, max, greedy }
//   { type: "anchor", kind }                 start|end|word|notWord
//   { type: "backref", index, name }         one of index/name is set
//   { type: "look", dir, negate, child }     dir: ahead|behind
//
// Every node may carry `pos`, the offset in the source pattern where it
// started, which is used for diagnostics and disassembly comments.

import { CharClass } from "./charclass.mjs";

export function emptyNode(pos = 0) {
  return { type: "empty", pos };
}

export function charNode(value, pos = 0) {
  return { type: "char", value, pos };
}

export function anyNode(pos = 0) {
  return { type: "any", pos };
}

export function classNode(cls, pos = 0) {
  return { type: "class", cls, pos };
}

export function seqNode(items, pos = 0) {
  const flat = [];
  for (const item of items) {
    if (!item || item.type === "empty") {
      continue;
    }
    flat.push(item);
  }
  if (flat.length === 0) {
    return emptyNode(pos);
  }
  if (flat.length === 1) {
    return flat[0];
  }
  return { type: "seq", items: flat, pos };
}

export function altNode(branches, pos = 0) {
  if (branches.length === 1) {
    return branches[0];
  }
  return { type: "alt", branches, pos };
}

export function groupNode(index, name, child, pos = 0) {
  return { type: "group", index, name, child, pos };
}

export function quantNode(child, min, max, greedy, pos = 0) {
  return { type: "quant", child, min, max, greedy, pos };
}

export function anchorNode(kind, pos = 0) {
  return { type: "anchor", kind, pos };
}

export function backrefNode(index, name, pos = 0) {
  return { type: "backref", index, name, pos };
}

export function lookNode(dir, negate, child, pos = 0) {
  return { type: "look", dir, negate, child, pos };
}

export function childNodes(node) {
  switch (node.type) {
    case "seq":
      return node.items;
    case "alt":
      return node.branches;
    case "group":
    case "quant":
    case "look":
      return [node.child];
    default:
      return [];
  }
}

export function walk(node, visitor, parent = null, depth = 0) {
  const action = visitor(node, parent, depth);
  if (action === false) {
    return;
  }
  for (const child of childNodes(node)) {
    walk(child, visitor, node, depth + 1);
  }
}

export function findNodes(node, predicate) {
  const found = [];
  walk(node, (current) => {
    if (predicate(current)) {
      found.push(current);
    }
  });
  return found;
}

export function cloneNode(node) {
  switch (node.type) {
    case "empty":
      return emptyNode(node.pos);
    case "char":
      return charNode(node.value, node.pos);
    case "any":
      return anyNode(node.pos);
    case "class":
      return classNode(node.cls.clone(), node.pos);
    case "seq":
      return { type: "seq", items: node.items.map(cloneNode), pos: node.pos };
    case "alt":
      return { type: "alt", branches: node.branches.map(cloneNode), pos: node.pos };
    case "group":
      return groupNode(node.index, node.name, cloneNode(node.child), node.pos);
    case "quant":
      return quantNode(cloneNode(node.child), node.min, node.max, node.greedy, node.pos);
    case "anchor":
      return anchorNode(node.kind, node.pos);
    case "backref":
      return backrefNode(node.index, node.name, node.pos);
    case "look":
      return lookNode(node.dir, node.negate, cloneNode(node.child), node.pos);
    default:
      throw new Error(`cloneNode: unknown node type ${node.type}`);
  }
}

// Capture indices appearing anywhere inside the node, including inside
// lookarounds. The compiler uses this to emit CLEAR instructions at the
// start of every repetition iteration, matching the ECMAScript rule that
// captures inside a repeated atom are reset before each iteration.
export function collectCaptures(node, into = new Set()) {
  walk(node, (current) => {
    if (current.type === "group" && current.index !== null) {
      into.add(current.index);
    }
  });
  return into;
}

export function collectGroupNames(node) {
  const names = new Map();
  walk(node, (current) => {
    if (current.type === "group" && current.name !== null) {
      names.set(current.name, current.index);
    }
  });
  return names;
}

export function containsBackref(node) {
  return findNodes(node, (current) => current.type === "backref").length > 0;
}

export function containsLookaround(node) {
  return findNodes(node, (current) => current.type === "look").length > 0;
}

export function maxCaptureIndex(node) {
  let max = 0;
  for (const index of collectCaptures(node)) {
    if (index > max) {
      max = index;
    }
  }
  return max;
}

// Can this node match the empty string? Used for diagnostics and by the
// compiler to decide where empty-loop protection is required.
export function isNullable(node) {
  switch (node.type) {
    case "empty":
    case "anchor":
    case "look":
      return true;
    case "char":
    case "any":
    case "class":
      return false;
    case "backref":
      // A backreference to an unset or empty capture matches empty.
      return true;
    case "seq":
      return node.items.every(isNullable);
    case "alt":
      return node.branches.some(isNullable);
    case "group":
      return isNullable(node.child);
    case "quant":
      return node.min === 0 || isNullable(node.child);
    default:
      return false;
  }
}

export function minLength(node) {
  switch (node.type) {
    case "empty":
    case "anchor":
    case "look":
    case "backref":
      return 0;
    case "char":
      return node.value.length;
    case "any":
    case "class":
      return 1;
    case "seq":
      return node.items.reduce((sum, item) => sum + minLength(item), 0);
    case "alt":
      return Math.min(...node.branches.map(minLength));
    case "group":
      return minLength(node.child);
    case "quant":
      return node.min * minLength(node.child);
    default:
      return 0;
  }
}

export function maxLength(node) {
  switch (node.type) {
    case "empty":
    case "anchor":
    case "look":
      return 0;
    case "char":
      return node.value.length;
    case "any":
    case "class":
      return 1;
    case "backref":
      return Infinity;
    case "seq": {
      let total = 0;
      for (const item of node.items) {
        total += maxLength(item);
        if (total === Infinity) {
          return Infinity;
        }
      }
      return total;
    }
    case "alt":
      return Math.max(...node.branches.map(maxLength));
    case "group":
      return maxLength(node.child);
    case "quant": {
      const childMax = maxLength(node.child);
      if (node.max === 0 || childMax === 0) {
        return 0;
      }
      if (node.max === Infinity || childMax === Infinity) {
        return Infinity;
      }
      return node.max * childMax;
    }
    default:
      return 0;
  }
}

// A literal string every match must start with, or null. Only exact,
// case-sensitive leading literals are reported, plus a leading ^ anchor
// which does not change the literal itself. The search loop uses this to
// jump between candidate start positions with indexOf instead of trying
// every offset. Anything cleverer (alternation prefixes, classes) is left
// to the VM so the optimisation can never skip a real match.
export function literalPrefix(node, ignoreCase = false) {
  if (ignoreCase) {
    return null;
  }
  const pieces = [];
  const visit = (current) => {
    switch (current.type) {
      case "char":
        pieces.push(current.value);
        return true;
      case "anchor":
        return current.kind === "start" || current.kind === "word";
      case "look":
        // A leading lookahead does not consume, so literals after it are
        // still at the match start; a lookbehind says nothing about the
        // text ahead, but also does not consume.
        return true;
      case "group":
        return visit(current.child);
      case "seq": {
        for (const item of current.items) {
          if (!visit(item)) {
            return false;
          }
          if (item.type !== "anchor" && item.type !== "look") {
            // Once a consuming literal has been collected, following
            // items continue the prefix only while they are literals.
            continue;
          }
        }
        return true;
      }
      case "quant": {
        if (current.min >= 1 && current.child.type === "char") {
          for (let i = 0; i < Math.min(current.min, 64); i += 1) {
            pieces.push(current.child.value);
          }
        }
        return false;
      }
      default:
        return false;
    }
  };
  visit(node);
  if (pieces.length === 0) {
    return null;
  }
  return pieces.join("");
}

export function firstCharSet(node) {
  // Returns a CharClass of possible first characters, or null when the set
  // is "anything" (dot, backreference, nullable prefix, ...).
  switch (node.type) {
    case "char":
      return CharClass.single(node.value.codePointAt(0));
    case "class":
      return node.cls.clone();
    case "any":
    case "backref":
      return null;
    case "empty":
    case "anchor":
    case "look":
      return CharClass.empty();
    case "group":
      return firstCharSet(node.child);
    case "alt": {
      let result = CharClass.empty();
      for (const branch of node.branches) {
        const branchSet = firstCharSet(branch);
        if (branchSet === null) {
          return null;
        }
        result = result.union(branchSet);
      }
      return result;
    }
    case "seq": {
      let result = CharClass.empty();
      for (const item of node.items) {
        const itemSet = firstCharSet(item);
        if (itemSet === null) {
          return null;
        }
        result = result.union(itemSet);
        if (!isNullable(item)) {
          break;
        }
      }
      return result;
    }
    case "quant": {
      if (node.max === 0) {
        return CharClass.empty();
      }
      return firstCharSet(node.child);
    }
    default:
      return null;
  }
}

const ESCAPE_FOR_PRINT = {
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
  "\v": "\\v",
  "\f": "\\f",
  "\0": "\\0",
};

export function escapeLiteralForPrint(value) {
  let out = "";
  for (const ch of value) {
    if (ESCAPE_FOR_PRINT[ch]) {
      out += ESCAPE_FOR_PRINT[ch];
    } else if ("\\^$.|?*+()[]{}".includes(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return out;
}

// Reconstruct a pattern string from an AST. This is a normalising printer:
// escapes may differ from the original source, but the printed pattern
// parses back to an equivalent tree.
export function nodeToString(node) {
  switch (node.type) {
    case "empty":
      return "(?:)";
    case "char":
      return escapeLiteralForPrint(node.value);
    case "any":
      return ".";
    case "class":
      return node.cls.toString();
    case "seq":
      return node.items.map((item) => printInSequence(item)).join("");
    case "alt":
      return node.branches.map((branch) => nodeToString(branch)).join("|");
    case "group": {
      if (node.index === null) {
        return `(?:${nodeToString(node.child)})`;
      }
      if (node.name !== null) {
        return `(?<${node.name}>${nodeToString(node.child)})`;
      }
      return `(${nodeToString(node.child)})`;
    }
    case "quant": {
      const inner = printQuantifiedAtom(node.child);
      let suffix;
      if (node.min === 0 && node.max === Infinity) {
        suffix = "*";
      } else if (node.min === 1 && node.max === Infinity) {
        suffix = "+";
      } else if (node.min === 0 && node.max === 1) {
        suffix = "?";
      } else if (node.max === Infinity) {
        suffix = `{${node.min},}`;
      } else if (node.min === node.max) {
        suffix = `{${node.min}}`;
      } else {
        suffix = `{${node.min},${node.max}}`;
      }
      return inner + suffix + (node.greedy ? "" : "?");
    }
    case "anchor":
      switch (node.kind) {
        case "start":
          return "^";
        case "end":
          return "$";
        case "word":
          return "\\b";
        case "notWord":
          return "\\B";
        default:
          return "";
      }
    case "backref":
      return node.name !== null ? `\\k<${node.name}>` : `\\${node.index}`;
    case "look": {
      const opener =
        node.dir === "ahead"
          ? node.negate
            ? "(?!"
            : "(?="
          : node.negate
            ? "(?<!"
            : "(?<=";
      return `${opener}${nodeToString(node.child)})`;
    }
    default:
      return "";
  }
}

function printInSequence(node) {
  if (node.type === "alt") {
    return `(?:${nodeToString(node)})`;
  }
  return nodeToString(node);
}

function printQuantifiedAtom(node) {
  if (node.type === "char" && node.value.length === 1) {
    return nodeToString(node);
  }
  if (node.type === "any" || node.type === "class" || node.type === "backref") {
    return nodeToString(node);
  }
  if (node.type === "group" || node.type === "look") {
    return nodeToString(node);
  }
  return `(?:${nodeToString(node)})`;
}

export function analyze(node) {
  const captures = collectCaptures(node);
  let quantifiers = 0;
  let alternations = 0;
  let lookarounds = 0;
  let backrefs = 0;
  let classes = 0;
  let nestedQuantifier = false;
  walk(node, (current) => {
    if (current.type === "quant") {
      quantifiers += 1;
      if (findNodes(current.child, (inner) => inner.type === "quant" && inner !== current).length > 0) {
        if (current.max === Infinity) {
          nestedQuantifier = true;
        }
      }
    } else if (current.type === "alt") {
      alternations += 1;
    } else if (current.type === "look") {
      lookarounds += 1;
    } else if (current.type === "backref") {
      backrefs += 1;
    } else if (current.type === "class") {
      classes += 1;
    }
  });
  return {
    captureCount: captures.size === 0 ? 0 : Math.max(...captures),
    groupNames: [...collectGroupNames(node).keys()],
    quantifiers,
    alternations,
    lookarounds,
    backrefs,
    classes,
    nullable: isNullable(node),
    minLength: minLength(node),
    maxLength: maxLength(node),
    // Heuristic flag for patterns shaped like (a+)+ that are prone to
    // catastrophic backtracking. Advisory only; the VM step limit is the
    // actual guard.
    nestedUnboundedQuantifier: nestedQuantifier,
  };
}
