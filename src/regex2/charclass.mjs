// Character classes represented as sorted, disjoint code-point ranges plus
// an optional negation flag. The negation flag is kept separate from the
// ranges (instead of immediately complementing them) so that case-insensitive
// matching of negated classes behaves like JavaScript: [^a]/i must reject
// both "a" and "A", which is "not (member of any case variant)".

export const MAX_CODE_UNIT = 0xffff;
export const MAX_CODE_POINT = 0x10ffff;

const SPACE_RANGES = [
  [0x09, 0x0d],
  [0x20, 0x20],
  [0xa0, 0xa0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
  [0xfeff, 0xfeff],
];

const DIGIT_RANGES = [[0x30, 0x39]];

const WORD_RANGES = [
  [0x30, 0x39],
  [0x41, 0x5a],
  [0x5f, 0x5f],
  [0x61, 0x7a],
];

export function normalizeRanges(ranges) {
  const cleaned = [];
  for (const range of ranges) {
    let [lo, hi] = range;
    lo = Math.max(0, Math.floor(lo));
    hi = Math.min(MAX_CODE_POINT, Math.floor(hi));
    if (hi < lo) {
      continue;
    }
    cleaned.push([lo, hi]);
  }
  cleaned.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const [lo, hi] of cleaned) {
    const last = merged[merged.length - 1];
    if (last && lo <= last[1] + 1) {
      if (hi > last[1]) {
        last[1] = hi;
      }
    } else {
      merged.push([lo, hi]);
    }
  }
  return merged;
}

export function complementRanges(ranges, maxCode = MAX_CODE_POINT) {
  const normalized = normalizeRanges(ranges);
  const result = [];
  let next = 0;
  for (const [lo, hi] of normalized) {
    if (lo > next) {
      result.push([next, Math.min(lo - 1, maxCode)]);
    }
    next = Math.max(next, hi + 1);
    if (next > maxCode) {
      return result;
    }
  }
  if (next <= maxCode) {
    result.push([next, maxCode]);
  }
  return result;
}

export function intersectRanges(left, right) {
  const a = normalizeRanges(left);
  const b = normalizeRanges(right);
  const result = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const lo = Math.max(a[i][0], b[j][0]);
    const hi = Math.min(a[i][1], b[j][1]);
    if (lo <= hi) {
      result.push([lo, hi]);
    }
    if (a[i][1] < b[j][1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return result;
}

export function subtractRanges(left, right) {
  return intersectRanges(left, complementRanges(right));
}

export function rangesContain(ranges, code) {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [start, end] = ranges[mid];
    if (code < start) {
      hi = mid - 1;
    } else if (code > end) {
      lo = mid + 1;
    } else {
      return true;
    }
  }
  return false;
}

// Simple case folding used for the i flag. JavaScript uses Unicode simple
// case folding; this covers ASCII, Latin-1 and the well-known special cases
// (Kelvin sign folds to k, long s folds to s) and otherwise defers to the
// platform's single-character lower/upper mapping when it stays one code
// point long.
export function foldCode(code) {
  if (code >= 0x41 && code <= 0x5a) {
    return code + 0x20;
  }
  if (code === 0x212a) {
    return 0x6b;
  }
  if (code === 0x017f) {
    return 0x73;
  }
  if (code < 0x80) {
    return code;
  }
  const ch = String.fromCodePoint(code);
  const lower = ch.toLowerCase();
  if ([...lower].length === 1) {
    return lower.codePointAt(0);
  }
  return code;
}

export function caseVariants(code) {
  const variants = new Set([code, foldCode(code)]);
  const ch = String.fromCodePoint(code);
  const upper = ch.toUpperCase();
  if ([...upper].length === 1) {
    variants.add(upper.codePointAt(0));
  }
  const lower = ch.toLowerCase();
  if ([...lower].length === 1) {
    variants.add(lower.codePointAt(0));
  }
  if (code === 0x6b || code === 0x4b) {
    variants.add(0x212a);
  }
  if (code === 0x73 || code === 0x53) {
    variants.add(0x017f);
  }
  return [...variants];
}

export function charsEqualFolded(a, b) {
  if (a === b) {
    return true;
  }
  if (a.length !== b.length) {
    // A folded comparison can still succeed for pairs such as K / Kelvin
    // sign, which are both single code units, so length mismatch in code
    // units only matters for astral characters; compare code points.
    const aPoints = [...a];
    const bPoints = [...b];
    if (aPoints.length !== bPoints.length) {
      return false;
    }
    return aPoints.every(
      (point, index) => foldCode(point.codePointAt(0)) === foldCode(bPoints[index].codePointAt(0)),
    );
  }
  for (let i = 0; i < a.length; i += 1) {
    if (foldCode(a.charCodeAt(i)) !== foldCode(b.charCodeAt(i))) {
      return false;
    }
  }
  return true;
}

export function isWordCode(code) {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    code === 0x5f ||
    (code >= 0x61 && code <= 0x7a)
  );
}

export function isDigitCode(code) {
  return code >= 0x30 && code <= 0x39;
}

export function isSpaceCode(code) {
  return rangesContain(SPACE_RANGES, code);
}

export function isLineTerminatorCode(code) {
  return code === 0x0a || code === 0x0d || code === 0x2028 || code === 0x2029;
}

export class CharClass {
  constructor(ranges = [], negated = false) {
    this.ranges = normalizeRanges(ranges);
    this.negated = Boolean(negated);
  }

  static empty() {
    return new CharClass([], false);
  }

  static any() {
    return new CharClass([[0, MAX_CODE_POINT]], false);
  }

  static single(code) {
    return new CharClass([[code, code]], false);
  }

  static range(lo, hi) {
    return new CharClass([[lo, hi]], false);
  }

  static digit() {
    return new CharClass(DIGIT_RANGES, false);
  }

  static word() {
    return new CharClass(WORD_RANGES, false);
  }

  static space() {
    return new CharClass(SPACE_RANGES, false);
  }

  // Predefined escape classes: d, D, w, W, s, S. The uppercase forms are
  // materialised as complemented ranges so they can be unioned into a larger
  // bracket expression, e.g. [\Dabc].
  static predefined(letter, unicode = false) {
    const maxCode = unicode ? MAX_CODE_POINT : MAX_CODE_UNIT;
    switch (letter) {
      case "d":
        return CharClass.digit();
      case "D":
        return new CharClass(complementRanges(DIGIT_RANGES, maxCode), false);
      case "w":
        return CharClass.word();
      case "W":
        return new CharClass(complementRanges(WORD_RANGES, maxCode), false);
      case "s":
        return CharClass.space();
      case "S":
        return new CharClass(complementRanges(SPACE_RANGES, maxCode), false);
      default:
        return null;
    }
  }

  clone() {
    return new CharClass(this.ranges.map(([lo, hi]) => [lo, hi]), this.negated);
  }

  add(code) {
    this.ranges = normalizeRanges([...this.ranges, [code, code]]);
    return this;
  }

  addRange(lo, hi) {
    this.ranges = normalizeRanges([...this.ranges, [lo, hi]]);
    return this;
  }

  addRanges(ranges) {
    this.ranges = normalizeRanges([...this.ranges, ...ranges]);
    return this;
  }

  union(other) {
    const otherRanges = other.negated
      ? complementRanges(other.ranges)
      : other.ranges;
    return new CharClass([...this.materializedRanges(), ...otherRanges], false);
  }

  intersect(other) {
    return new CharClass(
      intersectRanges(this.materializedRanges(), other.materializedRanges()),
      false,
    );
  }

  subtract(other) {
    return new CharClass(
      subtractRanges(this.materializedRanges(), other.materializedRanges()),
      false,
    );
  }

  // Ranges with the negation flag applied, for set algebra.
  materializedRanges(maxCode = MAX_CODE_POINT) {
    if (!this.negated) {
      return this.ranges.map(([lo, hi]) => [lo, hi]);
    }
    return complementRanges(this.ranges, maxCode);
  }

  negate() {
    return new CharClass(this.ranges, !this.negated);
  }

  isEmpty() {
    if (this.negated) {
      return this.ranges.length === 1 && this.ranges[0][0] === 0 && this.ranges[0][1] >= MAX_CODE_POINT;
    }
    return this.ranges.length === 0;
  }

  size() {
    let total = 0;
    for (const [lo, hi] of this.materializedRanges()) {
      total += hi - lo + 1;
    }
    return total;
  }

  containsRaw(code) {
    return rangesContain(this.ranges, code);
  }

  test(code, ignoreCase = false) {
    let member;
    if (!ignoreCase) {
      member = this.containsRaw(code);
    } else {
      member = caseVariants(code).some((variant) => this.containsRaw(variant));
    }
    return this.negated ? !member : member;
  }

  equals(other) {
    if (!(other instanceof CharClass)) {
      return false;
    }
    if (this.negated !== other.negated) {
      return false;
    }
    if (this.ranges.length !== other.ranges.length) {
      return false;
    }
    return this.ranges.every(
      ([lo, hi], index) => lo === other.ranges[index][0] && hi === other.ranges[index][1],
    );
  }

  toString() {
    const body = this.ranges.map(([lo, hi]) => formatRange(lo, hi)).join("");
    return `[${this.negated ? "^" : ""}${body}]`;
  }
}

export function formatCodeForClass(code) {
  switch (code) {
    case 0x09:
      return "\\t";
    case 0x0a:
      return "\\n";
    case 0x0d:
      return "\\r";
    case 0x0b:
      return "\\v";
    case 0x0c:
      return "\\f";
    case 0x00:
      return "\\0";
    default:
      break;
  }
  if (code >= 0x20 && code <= 0x7e) {
    const ch = String.fromCharCode(code);
    if ("\\]^-[".includes(ch)) {
      return `\\${ch}`;
    }
    return ch;
  }
  if (code <= 0xff) {
    return `\\x${code.toString(16).padStart(2, "0")}`;
  }
  if (code <= 0xffff) {
    return `\\u${code.toString(16).padStart(4, "0")}`;
  }
  return `\\u{${code.toString(16)}}`;
}

export function formatRange(lo, hi) {
  if (lo === hi) {
    return formatCodeForClass(lo);
  }
  if (hi === lo + 1) {
    return `${formatCodeForClass(lo)}${formatCodeForClass(hi)}`;
  }
  return `${formatCodeForClass(lo)}-${formatCodeForClass(hi)}`;
}

const POSIX_CLASSES = {
  alpha: [[0x41, 0x5a], [0x61, 0x7a]],
  digit: DIGIT_RANGES,
  alnum: [[0x30, 0x39], [0x41, 0x5a], [0x61, 0x7a]],
  space: [[0x09, 0x0d], [0x20, 0x20]],
  upper: [[0x41, 0x5a]],
  lower: [[0x61, 0x7a]],
  xdigit: [[0x30, 0x39], [0x41, 0x46], [0x61, 0x66]],
  punct: [
    [0x21, 0x2f],
    [0x3a, 0x40],
    [0x5b, 0x60],
    [0x7b, 0x7e],
  ],
  blank: [[0x09, 0x09], [0x20, 0x20]],
  cntrl: [[0x00, 0x1f], [0x7f, 0x7f]],
  graph: [[0x21, 0x7e]],
  print: [[0x20, 0x7e]],
  word: WORD_RANGES,
  ascii: [[0x00, 0x7f]],
};

export function posixClass(name) {
  const ranges = POSIX_CLASSES[name];
  if (!ranges) {
    return null;
  }
  return new CharClass(ranges, false);
}

export function posixClassNames() {
  return Object.keys(POSIX_CLASSES);
}

// Approximation of the Unicode general categories most commonly used with
// \p{...}. The ranges cover ASCII, Latin-1, Latin Extended, Greek, Cyrillic,
// Hebrew, Arabic, Hiragana, Katakana, CJK and Hangul blocks. It is not a
// full Unicode table; scripts outside these blocks may be misclassified,
// which is documented rather than silently pretending to be exact.
const LETTER_RANGES = [
  [0x41, 0x5a],
  [0x61, 0x7a],
  [0xaa, 0xaa],
  [0xba, 0xba],
  [0xc0, 0xff],
  [0x100, 0x24f],
  [0x370, 0x3ff],
  [0x400, 0x4ff],
  [0x500, 0x52f],
  [0x531, 0x58f],
  [0x5d0, 0x5ea],
  [0x621, 0x64a],
  [0x3041, 0x3096],
  [0x30a1, 0x30fa],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0x20000, 0x2a6df],
];

const UPPER_RANGES = [
  [0x41, 0x5a],
  [0xc0, 0xde],
  [0x100, 0x12e],
  [0x391, 0x3a1],
  [0x3a3, 0x3ab],
  [0x400, 0x42f],
];

const LOWER_RANGES = [
  [0x61, 0x7a],
  [0xdf, 0xff],
  [0x101, 0x12f],
  [0x3b1, 0x3cb],
  [0x430, 0x44f],
  [0x450, 0x45f],
];

const NUMBER_RANGES = [
  [0x30, 0x39],
  [0xb2, 0xb3],
  [0xbc, 0xbe],
  [0x660, 0x669],
  [0x6f0, 0x6f9],
  [0x966, 0x96f],
  [0x9e6, 0x9ef],
  [0xff10, 0xff19],
];

const MARK_RANGES = [
  [0x300, 0x36f],
  [0x483, 0x489],
  [0x591, 0x5bd],
  [0x610, 0x61a],
  [0x64b, 0x65f],
  [0x20d0, 0x20f0],
  [0xfe20, 0xfe2f],
];

const PUNCT_RANGES = [
  [0x21, 0x2f],
  [0x3a, 0x40],
  [0x5b, 0x60],
  [0x7b, 0x7e],
  [0xa1, 0xbf],
  [0x2010, 0x205f],
  [0x3001, 0x303f],
  [0xff01, 0xff0f],
];

const SYMBOL_RANGES = [
  [0x24, 0x24],
  [0x2b, 0x2b],
  [0x3c, 0x3e],
  [0x5e, 0x5e],
  [0x60, 0x60],
  [0x7c, 0x7c],
  [0x7e, 0x7e],
  [0xa2, 0xa9],
  [0xae, 0xb1],
  [0x2190, 0x2bff],
  [0x1f300, 0x1f64f],
];

const SEPARATOR_RANGES = [
  [0x20, 0x20],
  [0xa0, 0xa0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
];

const UNICODE_PROPERTIES = {
  l: LETTER_RANGES,
  letter: LETTER_RANGES,
  lu: UPPER_RANGES,
  uppercase_letter: UPPER_RANGES,
  ll: LOWER_RANGES,
  lowercase_letter: LOWER_RANGES,
  n: NUMBER_RANGES,
  number: NUMBER_RANGES,
  nd: DIGIT_RANGES.concat([[0x660, 0x669], [0xff10, 0xff19]]),
  decimal_number: DIGIT_RANGES.concat([[0x660, 0x669], [0xff10, 0xff19]]),
  m: MARK_RANGES,
  mark: MARK_RANGES,
  p: PUNCT_RANGES,
  punctuation: PUNCT_RANGES,
  s: SYMBOL_RANGES,
  symbol: SYMBOL_RANGES,
  z: SEPARATOR_RANGES,
  separator: SEPARATOR_RANGES,
  alpha: LETTER_RANGES,
  alphabetic: LETTER_RANGES,
  whitespace: SPACE_RANGES,
  ascii: [[0x00, 0x7f]],
  any: [[0, MAX_CODE_POINT]],
  assigned: [[0x20, 0xd7ff], [0xe000, MAX_CODE_POINT]],
};

export function unicodePropertyClass(rawName) {
  if (typeof rawName !== "string") {
    return null;
  }
  let name = rawName.trim().toLowerCase();
  const eq = name.indexOf("=");
  if (eq !== -1) {
    const key = name.slice(0, eq).trim();
    const value = name.slice(eq + 1).trim();
    if (key === "gc" || key === "general_category") {
      name = value;
    } else if (key === "sc" || key === "script") {
      return scriptClass(value);
    } else {
      return null;
    }
  }
  const ranges = UNICODE_PROPERTIES[name];
  if (!ranges) {
    return null;
  }
  return new CharClass(ranges, false);
}

export function scriptClass(rawName) {
  const name = String(rawName).trim().toLowerCase();
  const scripts = {
    latin: [[0x41, 0x5a], [0x61, 0x7a], [0xc0, 0x24f]],
    greek: [[0x370, 0x3ff]],
    cyrillic: [[0x400, 0x52f]],
    hebrew: [[0x590, 0x5ff]],
    arabic: [[0x600, 0x6ff]],
    hiragana: [[0x3040, 0x309f]],
    katakana: [[0x30a0, 0x30ff]],
    han: [[0x3400, 0x4dbf], [0x4e00, 0x9fff], [0x20000, 0x2a6df]],
    hangul: [[0xac00, 0xd7a3], [0x1100, 0x11ff]],
    common: [[0x00, 0x40], [0x5b, 0x60], [0x7b, 0xbf], [0x2000, 0x2bff]],
  };
  const ranges = scripts[name];
  if (!ranges) {
    return null;
  }
  return new CharClass(ranges, false);
}

export function unicodePropertyNames() {
  return Object.keys(UNICODE_PROPERTIES);
}
