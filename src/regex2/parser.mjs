// Recursive-descent parser for regex2 patterns.
//
// Grammar (informally):
//   pattern     := alternation
//   alternation := sequence ("|" sequence)*
//   sequence    := quantified*
//   quantified  := atom quantifier? "?"?        (trailing ? = lazy)
//   atom        := literal | "." | class | group | anchor | escape
//   group       := "(" alternation ")"
//                | "(?:" alternation ")"
//                | "(?<name>" alternation ")"
//                | "(?=" alternation ")" | "(?!" alternation ")"
//                | "(?<=" alternation ")" | "(?<!" alternation ")"
//   class       := "[" "^"? classItem* "]"
//
// The parser mirrors ECMAScript Annex B behaviour where it matters for
// ordinary patterns: a "{" that does not form a valid quantifier is a
// literal in non-unicode mode, unknown identity escapes degrade to the
// escaped character, and \1..\9 fall back to octal escapes when there are
// not enough capturing groups. In unicode (u) mode those cases are errors.

import {
  altNode,
  anchorNode,
  anyNode,
  backrefNode,
  charNode,
  classNode,
  emptyNode,
  groupNode,
  lookNode,
  quantNode,
  seqNode,
} from "./ast.mjs";
import {
  CharClass,
  complementRanges,
  posixClass,
  unicodePropertyClass,
} from "./charclass.mjs";
import { syntaxError } from "./errors.mjs";

export const MAX_QUANTIFIER = 100000;

const SYNTAX_CHARS = new Set([..."^$\\.*+?()[]{}|/"]);

export function parseFlags(flagString, pattern = "") {
  const flags = {
    hasIndices: false,
    global: false,
    ignoreCase: false,
    multiline: false,
    dotAll: false,
    unicode: false,
    sticky: false,
  };
  const seen = new Set();
  for (const ch of flagString) {
    if (seen.has(ch)) {
      throw syntaxError(`Duplicate flag '${ch}'`, pattern, 0);
    }
    seen.add(ch);
    switch (ch) {
      case "d":
        flags.hasIndices = true;
        break;
      case "g":
        flags.global = true;
        break;
      case "i":
        flags.ignoreCase = true;
        break;
      case "m":
        flags.multiline = true;
        break;
      case "s":
        flags.dotAll = true;
        break;
      case "u":
        flags.unicode = true;
        break;
      case "y":
        flags.sticky = true;
        break;
      default:
        throw syntaxError(`Invalid flag '${ch}'`, pattern, 0);
    }
  }
  return flags;
}

export function flagsToString(flags) {
  let out = "";
  if (flags.hasIndices) out += "d";
  if (flags.global) out += "g";
  if (flags.ignoreCase) out += "i";
  if (flags.multiline) out += "m";
  if (flags.dotAll) out += "s";
  if (flags.unicode) out += "u";
  if (flags.sticky) out += "y";
  return out;
}

// First pass over the source counting capturing groups and recording group
// names. Backreferences need this: \2 is a backreference only when the
// pattern actually has at least two groups, and \k<name> is only special
// when named groups exist somewhere in the pattern (it may be a forward
// reference).
export function scanGroups(source) {
  let count = 0;
  const names = new Map();
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "[") {
      i = skipClass(source, i);
      continue;
    }
    if (ch === "(") {
      if (source.startsWith("(?:", i) || source.startsWith("(?=", i) || source.startsWith("(?!", i)) {
        i += 3;
        continue;
      }
      if (source.startsWith("(?<=", i) || source.startsWith("(?<!", i)) {
        i += 4;
        continue;
      }
      if (source.startsWith("(?<", i)) {
        const close = source.indexOf(">", i + 3);
        if (close !== -1) {
          count += 1;
          names.set(source.slice(i + 3, close), count);
          i = close + 1;
          continue;
        }
      }
      count += 1;
      i += 1;
      continue;
    }
    i += 1;
  }
  return { count, names };
}

function skipClass(source, start) {
  let i = start + 1;
  if (source[i] === "^") {
    i += 1;
  }
  // In JavaScript a "]" immediately after "[" or "[^" closes the class:
  // [] is the empty class (matches nothing) and [^] matches any character.
  while (i < source.length) {
    if (source[i] === "\\") {
      i += 2;
      continue;
    }
    if (source[i] === "]") {
      return i + 1;
    }
    i += 1;
  }
  return source.length;
}

export class Parser {
  constructor(source, flags) {
    this.source = source;
    this.flags = flags;
    this.pos = 0;
    const scanned = scanGroups(source);
    this.totalGroups = scanned.count;
    this.scannedNames = scanned.names;
    this.groupCount = 0;
    this.groupNames = new Map();
  }

  error(message, position = this.pos) {
    throw syntaxError(message, this.source, position);
  }

  peek(offset = 0) {
    return this.source[this.pos + offset];
  }

  eof() {
    return this.pos >= this.source.length;
  }

  advance() {
    const ch = this.source[this.pos];
    this.pos += 1;
    return ch;
  }

  expect(ch, message) {
    if (this.peek() !== ch) {
      this.error(message ?? `Expected '${ch}'`);
    }
    this.pos += 1;
  }

  parse() {
    const node = this.parseAlternation();
    if (!this.eof()) {
      if (this.peek() === ")") {
        this.error("Unmatched ')'");
      }
      this.error(`Unexpected character '${this.peek()}'`);
    }
    if (this.groupCount !== this.totalGroups) {
      // The pre-scan and the real parse disagree only for malformed
      // patterns that were already rejected above; keep this as a guard.
      this.error("Internal group count mismatch", 0);
    }
    return {
      ast: node,
      captureCount: this.groupCount,
      groupNames: new Map(this.groupNames),
    };
  }

  parseAlternation() {
    const start = this.pos;
    const branches = [this.parseSequence()];
    while (this.peek() === "|") {
      this.pos += 1;
      branches.push(this.parseSequence());
    }
    return altNode(branches, start);
  }

  parseSequence() {
    const start = this.pos;
    const items = [];
    while (!this.eof() && this.peek() !== "|" && this.peek() !== ")") {
      items.push(this.parseQuantified());
    }
    return seqNode(items, start);
  }

  parseQuantified() {
    const start = this.pos;
    const atom = this.parseAtom();
    const quantifier = this.tryParseQuantifier(atom);
    if (quantifier === null) {
      return atom;
    }
    const { min, max } = quantifier;
    let greedy = true;
    if (this.peek() === "?") {
      greedy = false;
      this.pos += 1;
    }
    // A second quantifier directly after the first is an error, as in
    // /a**/ or /a*??/. A "{" only counts when it forms a valid quantifier.
    const next = this.peek();
    if (next === "*" || next === "+" || next === "?") {
      this.error("Nothing to repeat");
    }
    if (next === "{" && this.looksLikeQuantifierBrace(this.pos)) {
      this.error("Nothing to repeat");
    }
    return quantNode(atom, min, max, greedy, start);
  }

  looksLikeQuantifierBrace(at) {
    let i = at + 1;
    let digits = 0;
    while (i < this.source.length && isDecimalDigit(this.source[i])) {
      i += 1;
      digits += 1;
    }
    if (digits === 0) {
      return false;
    }
    if (this.source[i] === ",") {
      i += 1;
      while (i < this.source.length && isDecimalDigit(this.source[i])) {
        i += 1;
      }
    }
    return this.source[i] === "}";
  }

  tryParseQuantifier(atom) {
    const ch = this.peek();
    let min;
    let max;
    if (ch === "*") {
      min = 0;
      max = Infinity;
      this.pos += 1;
    } else if (ch === "+") {
      min = 1;
      max = Infinity;
      this.pos += 1;
    } else if (ch === "?") {
      min = 0;
      max = 1;
      this.pos += 1;
    } else if (ch === "{" && this.looksLikeQuantifierBrace(this.pos)) {
      const bracePos = this.pos;
      this.pos += 1;
      min = this.parseDecimal();
      if (this.peek() === ",") {
        this.pos += 1;
        if (this.peek() === "}") {
          max = Infinity;
        } else {
          max = this.parseDecimal();
        }
      } else {
        max = min;
      }
      this.expect("}", "Expected '}' to close quantifier");
      if (max !== Infinity && min > max) {
        this.error("Numbers out of order in {} quantifier", bracePos);
      }
      if (min > MAX_QUANTIFIER || (max !== Infinity && max > MAX_QUANTIFIER)) {
        this.error("Quantifier value too large", bracePos);
      }
    } else {
      if (ch === "{" && this.flags.unicode) {
        this.error("Incomplete quantifier");
      }
      return null;
    }
    if (atom.type === "anchor") {
      this.error("Nothing to repeat", atom.pos);
    }
    return { min, max };
  }

  parseDecimal() {
    const start = this.pos;
    let value = 0;
    while (!this.eof() && isDecimalDigit(this.peek())) {
      value = value * 10 + (this.source.charCodeAt(this.pos) - 0x30);
      this.pos += 1;
      if (value > MAX_QUANTIFIER * 10) {
        this.error("Quantifier value too large", start);
      }
    }
    if (this.pos === start) {
      this.error("Expected a number", start);
    }
    return value;
  }

  parseAtom() {
    const start = this.pos;
    const ch = this.peek();
    switch (ch) {
      case "*":
      case "+":
      case "?":
        this.error("Nothing to repeat", start);
        break;
      case "{":
        if (this.looksLikeQuantifierBrace(this.pos)) {
          this.error("Nothing to repeat", start);
        }
        this.pos += 1;
        return charNode("{", start);
      case ".":
        this.pos += 1;
        return anyNode(start);
      case "^":
        this.pos += 1;
        return anchorNode("start", start);
      case "$":
        this.pos += 1;
        return anchorNode("end", start);
      case "(":
        return this.parseGroup();
      case "[":
        return this.parseClass();
      case "\\":
        return this.parseEscape(false);
      case "]":
      case "}":
        if (this.flags.unicode) {
          this.error(`Lone quantifier brackets are not allowed`, start);
        }
        this.pos += 1;
        return charNode(ch, start);
      default: {
        const value = this.readCodePoint();
        return charNode(value, start);
      }
    }
    return emptyNode(start);
  }

  readCodePoint() {
    const code = this.source.codePointAt(this.pos);
    const value = String.fromCodePoint(code);
    this.pos += value.length;
    return value;
  }

  parseGroup() {
    const start = this.pos;
    this.expect("(");
    if (this.peek() !== "?") {
      this.groupCount += 1;
      const index = this.groupCount;
      const child = this.parseAlternation();
      this.expect(")", "Unterminated group");
      return groupNode(index, null, child, start);
    }
    this.pos += 1;
    const kind = this.peek();
    if (kind === ":") {
      this.pos += 1;
      const child = this.parseAlternation();
      this.expect(")", "Unterminated group");
      return groupNode(null, null, child, start);
    }
    if (kind === "=" || kind === "!") {
      this.pos += 1;
      const child = this.parseAlternation();
      this.expect(")", "Unterminated lookahead");
      return lookNode("ahead", kind === "!", child, start);
    }
    if (kind === "<") {
      const after = this.peek(1);
      if (after === "=" || after === "!") {
        this.pos += 2;
        const child = this.parseAlternation();
        this.expect(")", "Unterminated lookbehind");
        return lookNode("behind", after === "!", child, start);
      }
      this.pos += 1;
      const name = this.parseGroupName(start);
      this.expect(">", "Expected '>' after group name");
      if (this.groupNames.has(name)) {
        this.error(`Duplicate capture group name '${name}'`, start);
      }
      this.groupCount += 1;
      const index = this.groupCount;
      this.groupNames.set(name, index);
      const child = this.parseAlternation();
      this.expect(")", "Unterminated group");
      return groupNode(index, name, child, start);
    }
    this.error("Invalid group", start);
    return emptyNode(start);
  }

  parseGroupName(groupStart) {
    const start = this.pos;
    if (this.eof() || !isGroupNameStart(this.peek())) {
      this.error("Invalid capture group name", groupStart);
    }
    while (!this.eof() && isGroupNamePart(this.peek())) {
      this.pos += 1;
    }
    return this.source.slice(start, this.pos);
  }

  // Parses a bracket expression. Items are collected as either single code
  // points (which can form ranges) or whole classes (from \d, [:alpha:],
  // \p{...}) which cannot be range endpoints.
  parseClass() {
    const start = this.pos;
    this.expect("[");
    let negated = false;
    if (this.peek() === "^") {
      negated = true;
      this.pos += 1;
    }
    const ranges = [];
    let pending = null; // single code point waiting to see if a range follows

    const flushPending = () => {
      if (pending !== null) {
        ranges.push([pending, pending]);
        pending = null;
      }
    };

    while (true) {
      if (this.eof()) {
        this.error("Unterminated character class", start);
      }
      const ch = this.peek();
      if (ch === "]") {
        this.pos += 1;
        break;
      }

      if (ch === "-" && pending !== null) {
        // Possible range: only when the next item is a single character
        // and is not the closing bracket.
        const afterDash = this.peek(1);
        if (afterDash === "]" || afterDash === undefined) {
          flushPending();
          pending = 0x2d;
          this.pos += 1;
          continue;
        }
        this.pos += 1;
        const hiItem = this.parseClassItem(start);
        if (hiItem.kind !== "char") {
          if (this.flags.unicode) {
            this.error("Invalid character class range", start);
          }
          // Annex B: [a-\d] is a, -, and the digit class.
          ranges.push([pending, pending]);
          ranges.push([0x2d, 0x2d]);
          pending = null;
          ranges.push(...hiItem.cls.materializedRanges());
          continue;
        }
        if (hiItem.code < pending) {
          this.error("Range out of order in character class", start);
        }
        ranges.push([pending, hiItem.code]);
        pending = null;
        continue;
      }

      const item = this.parseClassItem(start);
      if (item.kind === "char") {
        flushPending();
        pending = item.code;
      } else {
        flushPending();
        ranges.push(...item.cls.materializedRanges());
      }
    }
    flushPending();
    return classNode(new CharClass(ranges, negated), start);
  }

  parseClassItem(classStart) {
    const ch = this.peek();
    if (ch === "[" && this.peek(1) === ":") {
      const posix = this.tryParsePosixClass();
      if (posix !== null) {
        return { kind: "class", cls: posix };
      }
    }
    if (ch === "\\") {
      const node = this.parseEscape(true);
      if (node.type === "class") {
        return { kind: "class", cls: node.cls };
      }
      if (node.type === "char") {
        return { kind: "char", code: node.value.codePointAt(0) };
      }
      this.error("Invalid escape in character class", classStart);
    }
    const value = this.readCodePoint();
    return { kind: "char", code: value.codePointAt(0) };
  }

  tryParsePosixClass() {
    const start = this.pos;
    let i = start + 2;
    let negated = false;
    if (this.source[i] === "^") {
      negated = true;
      i += 1;
    }
    const nameStart = i;
    while (i < this.source.length && /[a-z]/.test(this.source[i])) {
      i += 1;
    }
    if (this.source[i] !== ":" || this.source[i + 1] !== "]") {
      return null;
    }
    const name = this.source.slice(nameStart, i);
    const cls = posixClass(name);
    if (cls === null) {
      return null;
    }
    this.pos = i + 2;
    if (negated) {
      const maxCode = this.flags.unicode ? 0x10ffff : 0xffff;
      return new CharClass(complementRanges(cls.ranges, maxCode), false);
    }
    return cls;
  }

  // Escape sequences. In class context \b is a backspace and backreferences
  // do not exist; outside, \b and \B are word-boundary assertions.
  parseEscape(inClass) {
    const start = this.pos;
    this.expect("\\");
    if (this.eof()) {
      this.error("Trailing backslash", start);
    }
    const ch = this.peek();

    if ("dDwWsS".includes(ch)) {
      this.pos += 1;
      return classNode(CharClass.predefined(ch, this.flags.unicode), start);
    }
    if (ch === "b") {
      this.pos += 1;
      if (inClass) {
        return charNode("\b", start);
      }
      return anchorNode("word", start);
    }
    if (ch === "B" && !inClass) {
      this.pos += 1;
      return anchorNode("notWord", start);
    }
    if (ch === "p" || ch === "P") {
      if (this.flags.unicode) {
        return this.parseUnicodeProperty(ch === "P", start);
      }
      this.pos += 1;
      return charNode(ch, start);
    }
    if (ch === "k" && !inClass && this.scannedNames.size > 0) {
      return this.parseNamedBackref(start);
    }
    if (ch >= "1" && ch <= "9" && !inClass) {
      return this.parseNumericEscape(start);
    }
    if (ch === "0") {
      // \0 not followed by a digit is NUL; otherwise it is an octal escape
      // in non-unicode mode and an error in unicode mode.
      const next = this.peek(1);
      if (next === undefined || !isDecimalDigit(next)) {
        this.pos += 1;
        return charNode("\0", start);
      }
      if (this.flags.unicode) {
        this.error("Octal escapes are not allowed in unicode mode", start);
      }
      return charNode(String.fromCharCode(this.parseOctal()), start);
    }
    if (ch >= "1" && ch <= "9" && inClass) {
      if (this.flags.unicode) {
        this.error("Octal escapes are not allowed in unicode mode", start);
      }
      return charNode(String.fromCharCode(this.parseOctal()), start);
    }

    const simple = {
      n: "\n",
      r: "\r",
      t: "\t",
      v: "\v",
      f: "\f",
    };
    if (Object.hasOwn(simple, ch)) {
      this.pos += 1;
      return charNode(simple[ch], start);
    }
    if (ch === "x") {
      return this.parseHexEscape(start);
    }
    if (ch === "u") {
      return this.parseUnicodeEscape(start);
    }
    if (ch === "c") {
      return this.parseControlEscape(start);
    }
    if (SYNTAX_CHARS.has(ch) || ch === "-" && inClass) {
      this.pos += 1;
      return charNode(ch, start);
    }
    if (this.flags.unicode) {
      this.error(`Invalid escape '\\${ch}'`, start);
    }
    this.pos += 1;
    return charNode(ch, start);
  }

  parseNumericEscape(start) {
    // Prefer the longest valid backreference: with 12 groups, \12 is group
    // 12; with 2 groups, \12 is group 1 followed by a literal 2 when that
    // reading is valid, matching ECMAScript's decimal escape rules closely
    // enough for ordinary patterns.
    const twoDigits = this.source.slice(this.pos, this.pos + 2);
    if (/^[0-9]{2}$/.test(twoDigits)) {
      const value = Number(twoDigits);
      if (value >= 1 && value <= this.totalGroups) {
        this.pos += 2;
        return backrefNode(value, null, start);
      }
    }
    const single = this.source.charCodeAt(this.pos) - 0x30;
    if (single >= 1 && single <= this.totalGroups) {
      this.pos += 1;
      return backrefNode(single, null, start);
    }
    if (this.flags.unicode) {
      this.error("Invalid backreference", start);
    }
    return charNode(String.fromCharCode(this.parseOctal()), start);
  }

  parseOctal() {
    let value = 0;
    let digits = 0;
    while (digits < 3 && !this.eof()) {
      const ch = this.peek();
      if (ch < "0" || ch > "7") {
        break;
      }
      const next = value * 8 + (ch.charCodeAt(0) - 0x30);
      if (next > 0xff) {
        break;
      }
      value = next;
      digits += 1;
      this.pos += 1;
    }
    return value;
  }

  parseNamedBackref(start) {
    this.pos += 1; // consume k
    if (this.peek() !== "<") {
      if (this.flags.unicode) {
        this.error("Invalid named backreference", start);
      }
      return charNode("k", start);
    }
    this.pos += 1;
    const name = this.parseGroupName(start);
    this.expect(">", "Expected '>' after backreference name");
    const index = this.scannedNames.get(name);
    if (index === undefined) {
      this.error(`Invalid named capture referenced '${name}'`, start);
    }
    return backrefNode(index, name, start);
  }

  parseHexEscape(start) {
    const hex = this.source.slice(this.pos + 1, this.pos + 3);
    if (/^[0-9a-fA-F]{2}$/.test(hex)) {
      this.pos += 3;
      return charNode(String.fromCharCode(parseInt(hex, 16)), start);
    }
    if (this.flags.unicode) {
      this.error("Invalid hexadecimal escape", start);
    }
    this.pos += 1;
    return charNode("x", start);
  }

  parseUnicodeEscape(start) {
    if (this.peek(1) === "{" && this.flags.unicode) {
      const close = this.source.indexOf("}", this.pos + 2);
      if (close === -1) {
        this.error("Unterminated unicode escape", start);
      }
      const hex = this.source.slice(this.pos + 2, close);
      if (!/^[0-9a-fA-F]+$/.test(hex)) {
        this.error("Invalid unicode escape", start);
      }
      const code = parseInt(hex, 16);
      if (code > 0x10ffff) {
        this.error("Unicode escape out of range", start);
      }
      this.pos = close + 1;
      return charNode(String.fromCodePoint(code), start);
    }
    const hex = this.source.slice(this.pos + 1, this.pos + 5);
    if (/^[0-9a-fA-F]{4}$/.test(hex)) {
      this.pos += 5;
      return charNode(String.fromCharCode(parseInt(hex, 16)), start);
    }
    if (this.flags.unicode) {
      this.error("Invalid unicode escape", start);
    }
    this.pos += 1;
    return charNode("u", start);
  }

  parseControlEscape(start) {
    const next = this.peek(1);
    if (next !== undefined && /[a-zA-Z]/.test(next)) {
      this.pos += 2;
      return charNode(String.fromCharCode(next.charCodeAt(0) % 32), start);
    }
    if (this.flags.unicode) {
      this.error("Invalid control escape", start);
    }
    this.pos += 1;
    return charNode("c", start);
  }

  parseUnicodeProperty(negated, start) {
    this.pos += 1; // consume p or P
    if (this.peek() !== "{") {
      this.error("Expected '{' after \\p", start);
    }
    const close = this.source.indexOf("}", this.pos + 1);
    if (close === -1) {
      this.error("Unterminated unicode property escape", start);
    }
    const name = this.source.slice(this.pos + 1, close);
    const cls = unicodePropertyClass(name);
    if (cls === null) {
      this.error(`Invalid unicode property '${name}'`, start);
    }
    this.pos = close + 1;
    if (negated) {
      return classNode(new CharClass(complementRanges(cls.ranges), false), start);
    }
    return classNode(cls, start);
  }
}

export function isDecimalDigit(ch) {
  return ch >= "0" && ch <= "9";
}

export function isGroupNameStart(ch) {
  return /[A-Za-z_$]/.test(ch) || ch.codePointAt(0) >= 0x80;
}

export function isGroupNamePart(ch) {
  return /[A-Za-z0-9_$]/.test(ch) || ch.codePointAt(0) >= 0x80;
}

export function parsePattern(source, flags) {
  const parser = new Parser(source, flags);
  return parser.parse();
}
