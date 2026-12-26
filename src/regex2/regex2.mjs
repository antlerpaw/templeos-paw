// Public API: the Regex2 class.
//
// Regex2 deliberately mirrors the native RegExp surface (exec, test,
// match, matchAll, replace, split, search, lastIndex, source, flags and
// the well-known Symbol methods) so it can be dropped into code written
// against RegExp, while adding a step budget that turns catastrophic
// backtracking into a thrown Regex2LimitError, plus introspection
// (ast, program, disassemble, analyze) that native RegExp does not offer.

import { analyze, literalPrefix, nodeToString } from "./ast.mjs";
import { compilePattern, countInstructions, disassemble } from "./compiler.mjs";
import { assertString } from "./errors.mjs";
import { flagsToString, parseFlags, parsePattern } from "./parser.mjs";
import { DEFAULT_MAX_STEPS, VM, advanceStringIndex, findPrefixCandidates } from "./vm.mjs";

export class Regex2 {
  constructor(pattern, flagsOrOptions) {
    let source;
    let flagString = "";
    let options = {};

    if (pattern instanceof Regex2) {
      source = pattern.source === "(?:)" ? "" : pattern.source;
      flagString = pattern.flags;
      options = { maxSteps: pattern.maxSteps };
      if (flagsOrOptions !== undefined) {
        const parsed = splitFlagsAndOptions(flagsOrOptions);
        flagString = parsed.flagString ?? flagString;
        options = { ...options, ...parsed.options };
      }
    } else if (pattern instanceof RegExp) {
      source = pattern.source === "(?:)" ? "" : pattern.source;
      flagString = pattern.flags;
      if (flagsOrOptions !== undefined) {
        const parsed = splitFlagsAndOptions(flagsOrOptions);
        flagString = parsed.flagString ?? flagString;
        options = parsed.options;
      }
    } else if (pattern === undefined) {
      source = "";
      const parsed = splitFlagsAndOptions(flagsOrOptions);
      flagString = parsed.flagString ?? "";
      options = parsed.options;
    } else {
      source = String(pattern);
      const parsed = splitFlagsAndOptions(flagsOrOptions);
      flagString = parsed.flagString ?? "";
      options = parsed.options;
    }

    this._source = source;
    this._flags = parseFlags(flagString, source);
    this._flagString = flagsToString(this._flags);
    this.maxSteps = validateMaxSteps(options.maxSteps);
    this.lastIndex = 0;

    const parsed = parsePattern(source, this._flags);
    this._ast = parsed.ast;
    this._captureCount = parsed.captureCount;
    this._groupNames = parsed.groupNames;
    this._program = compilePattern(
      parsed.ast,
      parsed.captureCount,
      parsed.groupNames,
      this._flags,
      source,
    );
    this._prefix = literalPrefix(parsed.ast, this._flags.ignoreCase);
    this._lastStats = null;
  }

  static compile(pattern, flagsOrOptions) {
    return new Regex2(pattern, flagsOrOptions);
  }

  static fromNative(regexp, options) {
    if (!(regexp instanceof RegExp)) {
      throw new TypeError("Regex2.fromNative expects a native RegExp");
    }
    return new Regex2(regexp, options);
  }

  static escape(text) {
    return escapeRegExp(String(text));
  }

  get source() {
    return this._source === "" ? "(?:)" : this._source;
  }

  get flags() {
    return this._flagString;
  }

  get global() {
    return this._flags.global;
  }

  get ignoreCase() {
    return this._flags.ignoreCase;
  }

  get multiline() {
    return this._flags.multiline;
  }

  get dotAll() {
    return this._flags.dotAll;
  }

  get unicode() {
    return this._flags.unicode;
  }

  get sticky() {
    return this._flags.sticky;
  }

  get hasIndices() {
    return this._flags.hasIndices;
  }

  get captureCount() {
    return this._captureCount;
  }

  get groupNames() {
    return [...this._groupNames.keys()];
  }

  get ast() {
    return this._ast;
  }

  get program() {
    return this._program;
  }

  get lastStats() {
    return this._lastStats;
  }

  analyze() {
    return {
      ...analyze(this._ast),
      instructionCount: countInstructions(this._program),
      literalPrefix: this._prefix,
      flags: this._flagString,
    };
  }

  disassemble() {
    return disassemble(this._program);
  }

  toPatternString() {
    return nodeToString(this._ast);
  }

  toString() {
    return `/${this.source}/${this._flagString}`;
  }

  // Core search. `start` is a code-unit offset; `anchored` restricts the
  // attempt to exactly that offset. Returns a match array or null and does
  // not touch lastIndex; exec layers lastIndex bookkeeping on top.
  execAt(input, start = 0, anchored = false) {
    assertString(input, "input");
    const from = clampIndex(start, input.length);
    const vm = new VM(this._program, input, { maxSteps: this.maxSteps });
    let result;
    if (anchored || this._prefix === null) {
      result = vm.search(from, { anchored });
    } else {
      const candidates = findPrefixCandidates(input, this._prefix, from);
      result = vm.search(from, { anchored: false, candidateStarts: candidates });
    }
    this._lastStats = vm.stats();
    if (result === null) {
      return null;
    }
    return this.buildMatch(input, result);
  }

  buildMatch(input, result) {
    const match = new Array(this._captureCount + 1);
    for (let index = 0; index <= this._captureCount; index += 1) {
      const start = result.captures[index * 2];
      const end = result.captures[index * 2 + 1];
      if (start === undefined || end === undefined) {
        match[index] = undefined;
      } else {
        match[index] = input.slice(start, end);
      }
    }
    match.index = result.index;
    match.input = input;
    if (this._groupNames.size > 0) {
      const groups = Object.create(null);
      for (const [name, index] of this._groupNames) {
        groups[name] = match[index];
      }
      match.groups = groups;
    } else {
      match.groups = undefined;
    }
    if (this._flags.hasIndices) {
      const indices = new Array(this._captureCount + 1);
      for (let index = 0; index <= this._captureCount; index += 1) {
        const start = result.captures[index * 2];
        const end = result.captures[index * 2 + 1];
        indices[index] =
          start === undefined || end === undefined ? undefined : [start, end];
      }
      if (this._groupNames.size > 0) {
        const groupIndices = Object.create(null);
        for (const [name, index] of this._groupNames) {
          groupIndices[name] = indices[index];
        }
        indices.groups = groupIndices;
      }
      match.indices = indices;
    }
    return match;
  }

  exec(input) {
    assertString(input, "input");
    const usesLastIndex = this._flags.global || this._flags.sticky;
    let start = 0;
    if (usesLastIndex) {
      start = clampIndex(this.lastIndex, Number.MAX_SAFE_INTEGER);
      if (start > input.length) {
        this.lastIndex = 0;
        return null;
      }
    }
    const match = this.execAt(input, start, this._flags.sticky);
    if (usesLastIndex) {
      this.lastIndex = match === null ? 0 : match.index + match[0].length;
    }
    return match;
  }

  test(input) {
    return this.exec(input) !== null;
  }

  search(input) {
    assertString(input, "input");
    const saved = this.lastIndex;
    this.lastIndex = 0;
    try {
      const match = this.execAt(input, 0, false);
      return match === null ? -1 : match.index;
    } finally {
      this.lastIndex = saved;
    }
  }

  match(input) {
    assertString(input, "input");
    if (!this._flags.global) {
      return this.exec(input);
    }
    const results = [];
    this.lastIndex = 0;
    let match = this.exec(input);
    while (match !== null) {
      results.push(match[0]);
      if (match[0].length === 0) {
        this.lastIndex = advanceStringIndex(input, this.lastIndex, this._flags.unicode);
      }
      match = this.exec(input);
    }
    return results.length === 0 ? null : results;
  }

  *matchAll(input) {
    assertString(input, "input");
    if (!this._flags.global) {
      throw new TypeError("matchAll requires the global (g) flag");
    }
    let start = clampIndex(this.lastIndex, input.length);
    while (start <= input.length) {
      const match = this.execAt(input, start, this._flags.sticky);
      if (match === null) {
        return;
      }
      yield match;
      const end = match.index + match[0].length;
      start =
        match[0].length === 0
          ? advanceStringIndex(input, end, this._flags.unicode)
          : end;
    }
  }

  findAll(input) {
    assertString(input, "input");
    const results = [];
    let start = 0;
    while (start <= input.length) {
      const match = this.execAt(input, start, false);
      if (match === null) {
        break;
      }
      results.push(match);
      const end = match.index + match[0].length;
      start =
        match[0].length === 0
          ? advanceStringIndex(input, end, this._flags.unicode)
          : end;
    }
    return results;
  }

  replace(input, replacement) {
    assertString(input, "input");
    if (typeof replacement !== "string" && typeof replacement !== "function") {
      replacement = String(replacement);
    }
    const matches = [];
    if (this._flags.global) {
      let start = 0;
      while (start <= input.length) {
        const match = this.execAt(input, start, this._flags.sticky);
        if (match === null) {
          break;
        }
        matches.push(match);
        const end = match.index + match[0].length;
        start =
          match[0].length === 0
            ? advanceStringIndex(input, end, this._flags.unicode)
            : end;
      }
      this.lastIndex = 0;
    } else {
      const start = this._flags.sticky ? clampIndex(this.lastIndex, input.length) : 0;
      const match = this.execAt(input, start, this._flags.sticky);
      if (match !== null) {
        matches.push(match);
      }
    }
    if (matches.length === 0) {
      return input;
    }
    let out = "";
    let cursor = 0;
    for (const match of matches) {
      out += input.slice(cursor, match.index);
      out +=
        typeof replacement === "function"
          ? String(callReplacementFunction(replacement, match, input))
          : expandReplacement(replacement, match, input, this._captureCount);
      cursor = match.index + match[0].length;
    }
    out += input.slice(cursor);
    return out;
  }

  // ECMAScript String.prototype.split semantics, including capture groups
  // spliced into the result, empty-match handling and the limit argument.
  split(input, limit) {
    assertString(input, "input");
    const maxLength =
      limit === undefined ? Number.MAX_SAFE_INTEGER : toUint32(limit);
    if (maxLength === 0) {
      return [];
    }
    if (input.length === 0) {
      const match = this.execAt(input, 0, true);
      return match === null ? [""] : [];
    }
    const result = [];
    let splitEnd = 0; // p in the spec: end of the previous separator match
    let scan = 0; // q in the spec: position currently being tried
    while (scan < input.length) {
      const match = this.execAt(input, scan, true);
      if (match === null) {
        scan = advanceStringIndex(input, scan, this._flags.unicode);
        continue;
      }
      const matchEnd = match.index + match[0].length;
      if (matchEnd === splitEnd) {
        scan = advanceStringIndex(input, scan, this._flags.unicode);
        continue;
      }
      result.push(input.slice(splitEnd, scan));
      if (result.length >= maxLength) {
        return result;
      }
      splitEnd = matchEnd;
      for (let index = 1; index <= this._captureCount; index += 1) {
        result.push(match[index]);
        if (result.length >= maxLength) {
          return result;
        }
      }
      scan = splitEnd;
    }
    result.push(input.slice(splitEnd));
    return result;
  }

  [Symbol.match](input) {
    return this.match(String(input));
  }

  [Symbol.matchAll](input) {
    return this.matchAll(String(input));
  }

  [Symbol.replace](input, replacement) {
    return this.replace(String(input), replacement);
  }

  [Symbol.search](input) {
    return this.search(String(input));
  }

  [Symbol.split](input, limit) {
    return this.split(String(input), limit);
  }
}

function splitFlagsAndOptions(value) {
  if (value === undefined) {
    return { flagString: undefined, options: {} };
  }
  if (typeof value === "string") {
    return { flagString: value, options: {} };
  }
  if (value !== null && typeof value === "object") {
    const { flags, ...options } = value;
    return { flagString: flags, options };
  }
  throw new TypeError("flags must be a string or an options object");
}

function validateMaxSteps(value) {
  if (value === undefined) {
    return DEFAULT_MAX_STEPS;
  }
  if (value === Infinity) {
    return Infinity;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new TypeError("maxSteps must be a positive integer or Infinity");
  }
  return value;
}

function clampIndex(value, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    return 0;
  }
  return Math.min(Math.floor(number), max);
}

function toUint32(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return 0;
  }
  return Math.trunc(number) >>> 0;
}

function callReplacementFunction(fn, match, input) {
  const args = [match[0]];
  for (let index = 1; index < match.length; index += 1) {
    args.push(match[index]);
  }
  args.push(match.index);
  args.push(input);
  if (match.groups !== undefined) {
    args.push(match.groups);
  }
  return fn(...args);
}

// $-substitution in replacement strings: $$, $&, $`, $', $n, $nn and
// $<name>. A $n that does not name an existing group is left literal, as
// is a lone trailing $.
export function expandReplacement(template, match, input, captureCount) {
  let out = "";
  let i = 0;
  while (i < template.length) {
    const ch = template[i];
    if (ch !== "$" || i + 1 >= template.length) {
      out += ch;
      i += 1;
      continue;
    }
    const next = template[i + 1];
    if (next === "$") {
      out += "$";
      i += 2;
      continue;
    }
    if (next === "&") {
      out += match[0];
      i += 2;
      continue;
    }
    if (next === "`") {
      out += input.slice(0, match.index);
      i += 2;
      continue;
    }
    if (next === "'") {
      out += input.slice(match.index + match[0].length);
      i += 2;
      continue;
    }
    if (next === "<" && match.groups !== undefined) {
      const close = template.indexOf(">", i + 2);
      if (close !== -1) {
        const name = template.slice(i + 2, close);
        if (Object.hasOwn(match.groups, name)) {
          out += match.groups[name] ?? "";
          i = close + 1;
          continue;
        }
        throw new SyntaxError(`Invalid capture group name in replacement: ${name}`);
      }
    }
    if (next >= "0" && next <= "9") {
      const two = template.slice(i + 1, i + 3);
      if (/^[0-9]{2}$/.test(two)) {
        const index = Number(two);
        if (index >= 1 && index <= captureCount) {
          out += match[index] ?? "";
          i += 3;
          continue;
        }
      }
      const index = next.charCodeAt(0) - 0x30;
      if (index >= 1 && index <= captureCount) {
        out += match[index] ?? "";
        i += 2;
        continue;
      }
      out += "$";
      i += 1;
      continue;
    }
    out += "$";
    i += 1;
  }
  return out;
}

export function escapeRegExp(text) {
  let out = "";
  for (const ch of text) {
    if ("\\^$.|?*+()[]{}".includes(ch)) {
      out += `\\${ch}`;
    } else if (ch === "\n") {
      out += "\\n";
    } else if (ch === "\r") {
      out += "\\r";
    } else if (ch === "\t") {
      out += "\\t";
    } else {
      out += ch;
    }
  }
  return out;
}

export function createRegex2(pattern, flagsOrOptions) {
  return new Regex2(pattern, flagsOrOptions);
}
