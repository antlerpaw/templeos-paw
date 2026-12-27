import { normalizePath, basename, splitPath } from "./paths.mjs";
export function globToRegExp(pattern) {
  const source = String(pattern);
  let regex = "^";
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    if (char === "*") {
      if (source[i + 1] === "*") {
        if (source[i + 2] === "/") {
          regex += "(?:.*/)?";
          i += 3;
        } else {
          regex += ".*";
          i += 2;
        }
      } else {
        regex += "[^/]*";
        i += 1;
      }
      continue;
    }
    if (char === "?") {
      regex += "[^/]";
      i += 1;
      continue;
    }
    if (char === "[") {
      let j = i + 1;
      if (source[j] === "!") {
        j += 1;
      }
      if (source[j] === "]") {
        j += 1;
      }
      while (j < source.length && source[j] !== "]") {
        j += 1;
      }
      if (j >= source.length) {
        regex += "\\[";
        i += 1;
        continue;
      }
      let inside = source.slice(i + 1, j);
      if (inside.startsWith("!")) {
        inside = `^${inside.slice(1)}`;
      }
      inside = inside.replace(/\\/g, "\\\\");
      regex += `[${inside}]`;
      i = j + 1;
      continue;
    }
    if (char === "{") {
      let depth = 1;
      let j = i + 1;
      while (j < source.length && depth > 0) {
        if (source[j] === "{") {
          depth += 1;
        }
        if (source[j] === "}") {
          depth -= 1;
        }
        j += 1;
      }
      if (depth !== 0) {
        regex += "\\{";
        i += 1;
        continue;
      }
      const inside = source.slice(i + 1, j - 1);
      const alternatives = splitAlternatives(inside);
      const parts = alternatives.map((alt) => globFragmentToRegExp(alt));
      regex += `(?:${parts.join("|")})`;
      i = j;
      continue;
    }
    if (char === "\\" && i + 1 < source.length) {
      regex += escapeChar(source[i + 1]);
      i += 2;
      continue;
    }
    regex += escapeChar(char);
    i += 1;
  }
  regex += "$";
  return new RegExp(regex);
}
function splitAlternatives(text) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "{") {
      depth += 1;
    }
    if (char === "}") {
      depth -= 1;
    }
    if (char === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
}
function globFragmentToRegExp(fragment) {
  const full = globToRegExp(fragment).source;
  return full.slice(1, -1);
}
function escapeChar(char) {
  if (".+^$()|".includes(char)) {
    return `\\${char}`;
  }
  return char;
}
export function hasGlobMagic(pattern) {
  return /[*?[{]/.test(String(pattern));
}
export function matchGlob(pattern, path) {
  const pat = String(pattern);
  const target = String(path);
  if (!pat.includes("/")) {
    return globToRegExp(pat).test(basename(target));
  }
  const normalizedPattern = pat.startsWith("/") ? pat : `/${pat}`;
  const normalizedTarget = normalizePath(target);
  return globToRegExp(normalizedPattern).test(normalizedTarget);
}
export function matchAnyGlob(patterns, path) {
  for (const pattern of patterns) {
    if (matchGlob(pattern, path)) {
      return true;
    }
  }
  return false;
}
export function filterByGlob(paths, pattern) {
  return paths.filter((path) => matchGlob(pattern, path));
}
export function globBase(pattern, cwd = "/") {
  const raw = String(pattern);
  const absolute = raw.startsWith("/") ? raw : normalizePath(raw, cwd);
  const parts = splitPath(absolute);
  const baseParts = [];
  for (const part of parts) {
    if (hasGlobMagic(part)) {
      break;
    }
    baseParts.push(part);
  }
  if (baseParts.length === parts.length && baseParts.length > 0) {
    baseParts.pop();
  }
  return `/${baseParts.join("/")}`;
}
export function expandBraces(pattern) {
  const source = String(pattern);
  const start = source.indexOf("{");
  if (start === -1) {
    return [source];
  }
  let depth = 1;
  let end = start + 1;
  while (end < source.length && depth > 0) {
    if (source[end] === "{") {
      depth += 1;
    }
    if (source[end] === "}") {
      depth -= 1;
    }
    end += 1;
  }
  if (depth !== 0) {
    return [source];
  }
  const prefix = source.slice(0, start);
  const suffix = source.slice(end);
  const inside = source.slice(start + 1, end - 1);
  const results = [];
  for (const alternative of splitAlternatives(inside)) {
    for (const expanded of expandBraces(`${prefix}${alternative}${suffix}`)) {
      results.push(expanded);
    }
  }
  return results;
}
export class GlobMatcher {
  constructor(patterns) {
    const list = Array.isArray(patterns) ? patterns : [patterns];
    this.patterns = [];
    this.negated = [];
    for (const pattern of list) {
      const text = String(pattern);
      if (text.startsWith("!")) {
        this.negated.push(text.slice(1));
      } else {
        this.patterns.push(text);
      }
    }
  }
  test(path) {
    if (this.patterns.length > 0 && !matchAnyGlob(this.patterns, path)) {
      return false;
    }
    if (matchAnyGlob(this.negated, path)) {
      return false;
    }
    return true;
  }
  filter(paths) {
    return paths.filter((path) => this.test(path));
  }
}
