import { RangeErrorPkg } from "./errors.js";
import {
  Version, parseVersion, tryParseVersion, parsePartial, compareVersions,
} from "./semver.js";

export class Comparator {
  constructor(operator, version) {
    this.operator = operator;
    this.version = version instanceof Version ? version : parseVersion(version);
    Object.freeze(this);
  }
  test(input) {
    const version = parseVersion(input);
    const cmp = compareVersions(version, this.version);
    switch (this.operator) {
      case "": case "=": return cmp === 0;
      case ">": return cmp > 0;
      case ">=": return cmp >= 0;
      case "<": return cmp < 0;
      case "<=": return cmp <= 0;
      case "!=": return cmp !== 0;
      default: throw new RangeErrorPkg(`Unknown comparator operator: ${this.operator}`);
    }
  }
  toString() { return `${this.operator}${this.version}`; }
  get isPrereleaseBound() { return this.version.isPrerelease; }
  invert() {
    const map = { "": "!=", "=": "!=", "!=": "=", ">": "<=", ">=": "<", "<": ">=", "<=": ">" };
    return new Comparator(map[this.operator], this.version);
  }
}

const ANY = Object.freeze({
  operator: "", version: null, test: () => true, toString: () => "*",
});

export class Range {
  constructor(sets, raw = "") {
    this.sets = Object.freeze(sets.map((set) => Object.freeze([...set])));
    this.raw = raw;
    Object.freeze(this);
  }
  toString() {
    if (this.sets.length === 0) return "<0.0.0-0";
    return this.sets
      .map((set) => (set.length === 0 ? "*" : set.map(String).join(" ")))
      .join(" || ");
  }
  format() { return this.toString(); }
  toJSON() { return this.toString(); }
  test(input, options = {}) { return satisfiesRange(input, this, options); }
  get isAny() {
    return this.sets.length === 1 && this.sets[0].length === 0;
  }
  get isExact() {
    return this.sets.length === 1 && this.sets[0].length === 1
      && (this.sets[0][0].operator === "" || this.sets[0][0].operator === "=");
  }
  exactVersion() { return this.isExact ? this.sets[0][0].version : null; }
  bounds() {
    const all = this.sets.flat();
    let lower = null;
    let upper = null;
    for (const comp of all) {
      if (comp.operator === ">" || comp.operator === ">=" || comp.operator === "" || comp.operator === "=") {
        if (!lower || compareVersions(comp.version, lower.version) > 0) lower = comp;
      }
      if (comp.operator === "<" || comp.operator === "<=" || comp.operator === "" || comp.operator === "=") {
        if (!upper || compareVersions(comp.version, upper.version) < 0) upper = comp;
      }
    }
    return { lower, upper };
  }
}

function comparator(operator, major, minor, patch, prerelease = []) {
  return new Comparator(operator, new Version(major, minor, patch, prerelease));
}

function expandPartial(operator, partial) {
  const { major, minor, patch, prerelease } = partial;
  if (major === null) {
    if (operator === ">" || operator === "<") {
      return [comparator("<", 0, 0, 0, [0])];
    }
    return [];
  }
  if (operator === "^") {
    if (minor === null) {
      return [comparator(">=", major, 0, 0, prerelease), comparator("<", major + 1, 0, 0, [0])];
    }
    if (patch === null) {
      if (major === 0) {
        return [comparator(">=", 0, minor, 0, prerelease), comparator("<", 0, minor + 1, 0, [0])];
      }
      return [comparator(">=", major, minor, 0, prerelease), comparator("<", major + 1, 0, 0, [0])];
    }
    const lower = comparator(">=", major, minor, patch, prerelease);
    if (major > 0) return [lower, comparator("<", major + 1, 0, 0, [0])];
    if (minor > 0) return [lower, comparator("<", 0, minor + 1, 0, [0])];
    return [lower, comparator("<", 0, 0, patch + 1, [0])];
  }
  if (operator === "~") {
    if (minor === null) {
      return [comparator(">=", major, 0, 0, prerelease), comparator("<", major + 1, 0, 0, [0])];
    }
    if (patch === null) {
      return [comparator(">=", major, minor, 0, prerelease), comparator("<", major, minor + 1, 0, [0])];
    }
    return [
      comparator(">=", major, minor, patch, prerelease),
      comparator("<", major, minor + 1, 0, [0]),
    ];
  }
  if (minor === null) {
    switch (operator) {
      case "": case "=":
        return [comparator(">=", major, 0, 0), comparator("<", major + 1, 0, 0, [0])];
      case ">": return [comparator(">=", major + 1, 0, 0)];
      case ">=": return [comparator(">=", major, 0, 0)];
      case "<": return [comparator("<", major, 0, 0, [0])];
      case "<=": return [comparator("<", major + 1, 0, 0, [0])];
      case "!=":
        throw new RangeErrorPkg("!= with a partial version is not supported; use explicit bounds");
      default: break;
    }
  }
  if (patch === null) {
    switch (operator) {
      case "": case "=":
        return [comparator(">=", major, minor, 0), comparator("<", major, minor + 1, 0, [0])];
      case ">": return [comparator(">=", major, minor + 1, 0)];
      case ">=": return [comparator(">=", major, minor, 0)];
      case "<": return [comparator("<", major, minor, 0, [0])];
      case "<=": return [comparator("<", major, minor + 1, 0, [0])];
      case "!=":
        throw new RangeErrorPkg("!= with a partial version is not supported; use explicit bounds");
      default: break;
    }
  }
  return [new Comparator(operator, new Version(major, minor, patch, prerelease))];
}

function expandHyphen(leftText, rightText) {
  const left = parsePartial(leftText);
  const right = parsePartial(rightText);
  const out = [];
  if (left.major !== null) {
    out.push(comparator(">=", left.major, left.minor ?? 0, left.patch ?? 0, left.prerelease));
  }
  if (right.major !== null) {
    if (right.minor === null) out.push(comparator("<", right.major + 1, 0, 0, [0]));
    else if (right.patch === null) out.push(comparator("<", right.major, right.minor + 1, 0, [0]));
    else out.push(comparator("<=", right.major, right.minor, right.patch, right.prerelease));
  }
  return out;
}

const TOKEN_RE = /^(>=|<=|>|<|=|!=|\^|~)?\s*(.+)$/;

function parseComparatorSet(text) {
  const trimmed = text.trim();
  if (trimmed === "" || trimmed === "*" || trimmed.toLowerCase() === "x" || trimmed.toLowerCase() === "latest") {
    return [];
  }
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(trimmed);
  if (hyphen) return expandHyphen(hyphen[1], hyphen[2]);
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const comparators = [];
  for (let i = 0; i < tokens.length; i += 1) {
    let token = tokens[i];
    if (/^(>=|<=|>|<|=|!=|\^|~)$/.test(token) && i + 1 < tokens.length) {
      token = token + tokens[i + 1];
      i += 1;
    }
    const match = TOKEN_RE.exec(token);
    if (!match) throw new RangeErrorPkg(`Invalid comparator: ${token}`);
    const operator = match[1] ?? "";
    const versionText = match[2].trim();
    let partial;
    try {
      partial = parsePartial(versionText);
    } catch {
      throw new RangeErrorPkg(`Invalid comparator: ${token}`, { token });
    }
    comparators.push(...expandPartial(operator, partial));
  }
  return comparators;
}

export function parseRange(input, options = {}) {
  if (input instanceof Range) return input;
  if (input instanceof Version) return new Range([[new Comparator("", input)]], String(input));
  if (typeof input !== "string") {
    throw new RangeErrorPkg(`Range must be a string, got ${typeof input}`, { input });
  }
  const text = input.trim();
  if (text === "") return new Range([[]], "*");
  if (options.exact) {
    const version = tryParseVersion(text);
    if (version) return new Range([[new Comparator("", version)]], text);
  }
  const parts = text.split("||").map((part) => part.trim());
  if (parts.some((part) => part === "")) {
    throw new RangeErrorPkg(`Invalid range (empty alternative): ${JSON.stringify(input)}`);
  }
  const sets = parts.map(parseComparatorSet);
  return new Range(sets, text);
}

export function tryParseRange(input) {
  try { return parseRange(input); } catch { return null; }
}
export function validRange(input) {
  const range = tryParseRange(input);
  return range ? range.toString() : null;
}
export function isValidRange(input) { return tryParseRange(input) !== null; }

function setSatisfied(version, set, includePrerelease) {
  for (const comp of set) {
    if (!comp.test(version)) return false;
  }
  if (version.isPrerelease && !includePrerelease) {
    const allowed = set.some((comp) => comp.version.isPrerelease
      && comp.version.major === version.major
      && comp.version.minor === version.minor
      && comp.version.patch === version.patch);
    if (!allowed && set.length > 0) return false;
    if (set.length === 0) return false;
  }
  return true;
}

export function satisfiesRange(versionInput, rangeInput, options = {}) {
  const version = parseVersion(versionInput);
  const range = parseRange(rangeInput);
  return range.sets.some((set) => setSatisfied(version, set, Boolean(options.includePrerelease)));
}
export const satisfies = satisfiesRange;

export function maxSatisfying(versions, rangeInput, options = {}) {
  const range = parseRange(rangeInput);
  let best = null;
  for (const candidate of versions) {
    const version = tryParseVersion(candidate);
    if (!version) continue;
    if (!satisfiesRange(version, range, options)) continue;
    if (!best || compareVersions(version, best) > 0) best = version;
  }
  return best;
}
export function minSatisfying(versions, rangeInput, options = {}) {
  const range = parseRange(rangeInput);
  let best = null;
  for (const candidate of versions) {
    const version = tryParseVersion(candidate);
    if (!version) continue;
    if (!satisfiesRange(version, range, options)) continue;
    if (!best || compareVersions(version, best) < 0) best = version;
  }
  return best;
}
export function filterSatisfying(versions, rangeInput, options = {}) {
  const range = parseRange(rangeInput);
  return [...versions]
    .map((v) => tryParseVersion(v))
    .filter((v) => v && satisfiesRange(v, range, options))
    .sort(compareVersions);
}

function setBounds(set) {
  let lower = null;
  let upper = null;
  let exact = null;
  const exclusions = [];
  for (const comp of set) {
    if (comp.operator === "" || comp.operator === "=") exact = comp.version;
    else if (comp.operator === "!=") exclusions.push(comp.version);
    else if (comp.operator === ">" || comp.operator === ">=") {
      if (!lower || compareVersions(comp.version, lower.version) > 0
        || (compareVersions(comp.version, lower.version) === 0 && comp.operator === ">")) lower = comp;
    } else if (comp.operator === "<" || comp.operator === "<=") {
      if (!upper || compareVersions(comp.version, upper.version) < 0
        || (compareVersions(comp.version, upper.version) === 0 && comp.operator === "<")) upper = comp;
    }
  }
  return { lower, upper, exact, exclusions };
}

function setsIntersect(a, b) {
  const ba = setBounds(a);
  const bb = setBounds(b);
  if (ba.exact && bb.exact) return compareVersions(ba.exact, bb.exact) === 0;
  if (ba.exact) return setSatisfied(ba.exact, b, true);
  if (bb.exact) return setSatisfied(bb.exact, a, true);
  const lowers = [ba.lower, bb.lower].filter(Boolean);
  const uppers = [ba.upper, bb.upper].filter(Boolean);
  let lower = null;
  for (const comp of lowers) {
    if (!lower || compareVersions(comp.version, lower.version) > 0) lower = comp;
  }
  let upper = null;
  for (const comp of uppers) {
    if (!upper || compareVersions(comp.version, upper.version) < 0) upper = comp;
  }
  if (lower && upper) {
    const cmp = compareVersions(lower.version, upper.version);
    if (cmp > 0) return false;
    if (cmp === 0) {
      if (lower.operator === ">" || upper.operator === "<") return false;
      const point = lower.version;
      if ([...ba.exclusions, ...bb.exclusions].some((v) => compareVersions(v, point) === 0)) return false;
    }
  }
  return true;
}

export function rangesIntersect(a, b) {
  const rangeA = parseRange(a);
  const rangeB = parseRange(b);
  return rangeA.sets.some((setA) => rangeB.sets.some((setB) => setsIntersect(setA, setB)));
}

export function intersectRanges(a, b) {
  const rangeA = parseRange(a);
  const rangeB = parseRange(b);
  const sets = [];
  for (const setA of rangeA.sets) {
    for (const setB of rangeB.sets) {
      if (setsIntersect(setA, setB)) sets.push([...setA, ...setB]);
    }
  }
  if (sets.length === 0) return null;
  return new Range(sets, `${rangeA} && ${rangeB}`);
}

export function isSubsetRange(subInput, superInput) {
  const sub = parseRange(subInput);
  const sup = parseRange(superInput);
  if (sup.isAny) return true;
  return sub.sets.every((subSet) => sup.sets.some((supSet) => {
    const bSub = setBounds(subSet);
    const bSup = setBounds(supSet);
    if (bSub.exact) return setSatisfied(bSub.exact, supSet, true);
    if (bSup.exact) return false;
    if (bSup.lower) {
      if (!bSub.lower) return false;
      const cmp = compareVersions(bSub.lower.version, bSup.lower.version);
      if (cmp < 0) return false;
      if (cmp === 0 && bSup.lower.operator === ">" && bSub.lower.operator === ">=") return false;
    }
    if (bSup.upper) {
      if (!bSub.upper) return false;
      const cmp = compareVersions(bSub.upper.version, bSup.upper.version);
      if (cmp > 0) return false;
      if (cmp === 0 && bSup.upper.operator === "<" && bSub.upper.operator === "<=") return false;
    }
    return true;
  }));
}

export function outsideRange(versionInput, rangeInput, direction) {
  const version = parseVersion(versionInput);
  const range = parseRange(rangeInput);
  if (satisfiesRange(version, range, { includePrerelease: true })) return false;
  const { lower, upper } = range.bounds();
  if (direction === ">") return upper ? compareVersions(version, upper.version) > 0
    || (compareVersions(version, upper.version) === 0 && upper.operator === "<") : false;
  if (direction === "<") return lower ? compareVersions(version, lower.version) < 0
    || (compareVersions(version, lower.version) === 0 && lower.operator === ">") : false;
  throw new RangeErrorPkg(`direction must be ">" or "<", got ${direction}`);
}

export function explainRange(rangeInput) {
  const range = parseRange(rangeInput);
  if (range.isAny) return "any version";
  if (range.isExact) return `exactly ${range.exactVersion()}`;
  return range.sets.map((set) => set.map((comp) => {
    const words = {
      "": "exactly", "=": "exactly", "!=": "not", ">": "greater than",
      ">=": "at least", "<": "less than", "<=": "at most",
    };
    return `${words[comp.operator]} ${comp.version}`;
  }).join(" and ")).join(", or ");
}

export function simplifyRange(rangeInput, versions) {
  const range = parseRange(rangeInput);
  if (!versions || versions.length === 0) return range.toString();
  const satisfying = filterSatisfying(versions, range, { includePrerelease: true });
  if (satisfying.length === 0) return range.toString();
  const all = [...versions].map((v) => tryParseVersion(v)).filter(Boolean);
  if (satisfying.length === all.length) return "*";
  if (satisfying.length === 1) return satisfying[0].toString();
  return range.toString();
}

export function coerceRange(input) {
  if (typeof input !== "string") return null;
  const range = tryParseRange(input);
  if (range) return range;
  const match = /(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(input);
  if (!match) return null;
  return parseRange(`^${match[1]}.${match[2] ?? 0}.${match[3] ?? 0}`);
}
export { ANY as ANY_COMPARATOR };
