import { normalizePath, joinPath, dirname, basename } from "../kernel/vfs.mjs";
export function globPatternToRegExp(pattern) {
  let re = "^";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        if (pattern[i + 2] === "/") { re += "(?:.*/)?"; i += 2; }
        else { re += ".*"; i++; }
      } else re += "[^/]*";
    } else if (ch === "?") re += "[^/]";
    else if (ch === "[") {
      let j = i + 1;
      if (pattern[j] === "!" || pattern[j] === "^") j++;
      if (pattern[j] === "]") j++;
      while (j < pattern.length && pattern[j] !== "]") j++;
      if (j >= pattern.length) re += "\\[";
      else {
        let cls = pattern.slice(i + 1, j);
        if (cls.startsWith("!")) cls = `^${cls.slice(1)}`;
        re += `[${cls.replace(/\\/g, "\\\\")}]`;
        i = j;
      }
    } else if (ch === "{") {
      const close = pattern.indexOf("}", i);
      const inner = close > i ? pattern.slice(i + 1, close) : "";
      if (close > i && inner.includes(",")) {
        const alts = inner.split(",").map((a) => globPatternToRegExp(a).source.slice(1, -1));
        re += `(?:${alts.join("|")})`;
        i = close;
      } else re += "\\{";
    } else re += ch.replace(/[.+^${}()|\\]/g, "\\$&");
  }
  return new RegExp(`${re}$`);
}
export function matchGlob(pattern, value) {
  return globPatternToRegExp(pattern).test(value);
}
export function expandBraces(text) {
  const start = findBraceStart(text);
  if (start < 0) return [text];
  const end = findBraceEnd(text, start);
  if (end < 0) return [text];
  const inner = text.slice(start + 1, end);
  const prefix = text.slice(0, start);
  const suffix = text.slice(end + 1);
  const range = inner.match(/^(-?\d+)\.\.(-?\d+)(?:\.\.(-?\d+))?$/);
  const alphaRange = inner.match(/^([A-Za-z])\.\.([A-Za-z])(?:\.\.(-?\d+))?$/);
  let options = null;
  if (range) {
    const lo = Number(range[1]);
    const hi = Number(range[2]);
    const step = Math.abs(Number(range[3] ?? 1)) || 1;
    const width = Math.max(range[1].replace("-", "").length, range[2].replace("-", "").length);
    const padded = (range[1].startsWith("0") || range[2].startsWith("0")) && width > 1;
    options = [];
    if (lo <= hi) for (let n = lo; n <= hi; n += step) options.push(formatRangeNumber(n, padded, width));
    else for (let n = lo; n >= hi; n -= step) options.push(formatRangeNumber(n, padded, width));
  } else if (alphaRange) {
    const lo = alphaRange[1].codePointAt(0);
    const hi = alphaRange[2].codePointAt(0);
    const step = Math.abs(Number(alphaRange[3] ?? 1)) || 1;
    options = [];
    if (lo <= hi) for (let n = lo; n <= hi; n += step) options.push(String.fromCodePoint(n));
    else for (let n = lo; n >= hi; n -= step) options.push(String.fromCodePoint(n));
  } else {
    const parts = splitBraceOptions(inner);
    if (parts.length > 1) options = parts;
  }
  if (!options) return [text];
  const out = [];
  for (const option of options) {
    for (const expanded of expandBraces(`${prefix}${option}${suffix}`)) out.push(expanded);
  }
  return out;
}
function formatRangeNumber(n, padded, width) {
  if (!padded) return String(n);
  const sign = n < 0 ? "-" : "";
  return sign + String(Math.abs(n)).padStart(width, "0");
}
function findBraceStart(text) {
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "{") return i;
  }
  return -1;
}
function findBraceEnd(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "{") depth++;
    else if (text[i] === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}
function splitBraceOptions(inner) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const ch of inner) {
    if (ch === "{") depth++;
    if (ch === "}") depth--;
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else current += ch;
  }
  parts.push(current);
  return parts;
}
export function expandTilde(text, env, userHomes = {}) {
  if (text === "~") return env.HOME ?? "/";
  if (text.startsWith("~/")) return joinPath(env.HOME ?? "/", text.slice(2));
  const match = text.match(/^~([A-Za-z_][A-Za-z0-9_-]*)(\/.*)?$/);
  if (match && userHomes[match[1]]) {
    return match[2] ? joinPath(userHomes[match[1]], match[2].slice(1)) : userHomes[match[1]];
  }
  if (match && match[1] === env.USER) {
    return match[2] ? joinPath(env.HOME ?? "/", match[2].slice(1)) : (env.HOME ?? "/");
  }
  return text;
}
export function evaluateArithmetic(expr, lookup) {
  const tokens = tokenizeArithmetic(expr);
  let index = 0;
  const peek = () => tokens[index];
  const next = () => tokens[index++];
  function parseExpression() { return parseTernary(); }
  function parseTernary() {
    const cond = parseOr();
    if (peek()?.value === "?") {
      next();
      const yes = parseExpression();
      if (next()?.value !== ":") throw new Error("arithmetic: expected :");
      const no = parseTernary();
      return cond !== 0 ? yes : no;
    }
    return cond;
  }
  function binaryLevel(parseOperand, operators) {
    let left = parseOperand();
    while (peek() && operators.includes(peek().value)) {
      const op = next().value;
      const right = parseOperand();
      left = applyArithmetic(op, left, right);
    }
    return left;
  }
  function parseOr() { return binaryLevel(parseAnd, ["||"]); }
  function parseAnd() { return binaryLevel(parseEquality, ["&&"]); }
  function parseEquality() { return binaryLevel(parseComparison, ["==", "!="]); }
  function parseComparison() { return binaryLevel(parseAdditive, ["<", ">", "<=", ">="]); }
  function parseAdditive() { return binaryLevel(parseMultiplicative, ["+", "-"]); }
  function parseMultiplicative() { return binaryLevel(parsePower, ["*", "/", "%"]); }
  function parsePower() {
    const base = parseUnary();
    if (peek()?.value === "**") {
      next();
      return Math.trunc(base ** parsePower());
    }
    return base;
  }
  function parseUnary() {
    const token = peek();
    if (token?.value === "-") { next(); return -parseUnary(); }
    if (token?.value === "+") { next(); return parseUnary(); }
    if (token?.value === "!") { next(); return parseUnary() === 0 ? 1 : 0; }
    if (token?.value === "~") { next(); return ~parseUnary(); }
    return parsePrimary();
  }
  function parsePrimary() {
    const token = next();
    if (!token) throw new Error("arithmetic: unexpected end");
    if (token.kind === "number") return token.value;
    if (token.kind === "name") {
      const raw = lookup(token.value);
      const value = raw === undefined || raw === "" ? 0 : Number(raw);
      if (Number.isNaN(value)) throw new Error(`arithmetic: ${token.value} is not a number`);
      return Math.trunc(value);
    }
    if (token.value === "(") {
      const value = parseExpression();
      if (next()?.value !== ")") throw new Error("arithmetic: expected )");
      return value;
    }
    throw new Error(`arithmetic: unexpected ${token.value}`);
  }
  const value = parseExpression();
  if (index < tokens.length) throw new Error(`arithmetic: trailing ${tokens[index].value}`);
  return Math.trunc(value);
}
function applyArithmetic(op, left, right) {
  switch (op) {
    case "||": return left !== 0 || right !== 0 ? 1 : 0;
    case "&&": return left !== 0 && right !== 0 ? 1 : 0;
    case "==": return left === right ? 1 : 0;
    case "!=": return left !== right ? 1 : 0;
    case "<": return left < right ? 1 : 0;
    case ">": return left > right ? 1 : 0;
    case "<=": return left <= right ? 1 : 0;
    case ">=": return left >= right ? 1 : 0;
    case "+": return left + right;
    case "-": return left - right;
    case "*": return left * right;
    case "/":
      if (right === 0) throw new Error("arithmetic: division by zero");
      return Math.trunc(left / right);
    case "%":
      if (right === 0) throw new Error("arithmetic: modulo by zero");
      return left % right;
    default: throw new Error(`arithmetic: unknown operator ${op}`);
  }
}
function tokenizeArithmetic(expr) {
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) { i++; continue; }
    const two = expr.slice(i, i + 2);
    if (["**", "==", "!=", "<=", ">=", "&&", "||"].includes(two)) {
      tokens.push({ kind: "op", value: two });
      i += 2;
      continue;
    }
    if ("+-*/%<>!~?:()".includes(ch)) {
      tokens.push({ kind: "op", value: ch });
      i++;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let end = i;
      while (end < expr.length && /[0-9]/.test(expr[end])) end++;
      tokens.push({ kind: "number", value: Number(expr.slice(i, end)) });
      i = end;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let end = i + (ch === "$" ? 1 : 0);
      const start = end;
      while (end < expr.length && /[A-Za-z0-9_]/.test(expr[end])) end++;
      if (end === start) throw new Error("arithmetic: lone $");
      tokens.push({ kind: "name", value: expr.slice(start, end) });
      i = end;
      continue;
    }
    throw new Error(`arithmetic: unexpected character ${ch}`);
  }
  return tokens;
}
export function trimPattern(value, op, pattern) {
  const re = globPatternToRegExp(pattern);
  if (op === "#" || op === "##") {
    const lengths = op === "#"
      ? Array.from({ length: value.length + 1 }, (_, i) => i)
      : Array.from({ length: value.length + 1 }, (_, i) => value.length - i);
    for (const len of lengths) {
      if (re.test(value.slice(0, len))) return value.slice(len);
    }
    return value;
  }
  const lengths = op === "%"
    ? Array.from({ length: value.length + 1 }, (_, i) => i)
    : Array.from({ length: value.length + 1 }, (_, i) => value.length - i);
  for (const len of lengths) {
    if (re.test(value.slice(value.length - len))) return value.slice(0, value.length - len);
  }
  return value;
}
export class Expander {
  constructor(shell) {
    this.shell = shell;
  }
  lookup(name) {
    const shell = this.shell;
    if (name === "?") return String(shell.lastExitCode);
    if (name === "$") return String(shell.pid);
    if (name === "!") return shell.lastBackgroundPid === null ? "" : String(shell.lastBackgroundPid);
    if (name === "#") return String(shell.positional.length);
    if (name === "0") return shell.shellName;
    if (name === "@" || name === "*") return shell.positional.join(" ");
    if (/^[1-9]$/.test(name)) return shell.positional[Number(name) - 1] ?? "";
    return shell.env[name];
  }
  expandPart(part) {
    const shell = this.shell;
    switch (part.kind) {
      case "lit": return part.value;
      case "var": return this.lookup(part.name) ?? "";
      case "varlen": return String((this.lookup(part.name) ?? "").length);
      case "varsub": {
        const value = this.lookup(part.name) ?? "";
        const start = part.offset < 0 ? Math.max(0, value.length + part.offset) : part.offset;
        if (part.length === null) return value.slice(start);
        if (part.length < 0) return value.slice(start, value.length + part.length);
        return value.slice(start, start + part.length);
      }
      case "vartrim": return trimPattern(this.lookup(part.name) ?? "", part.op, part.pattern);
      case "varreplace": {
        const value = this.lookup(part.name) ?? "";
        const re = globPatternToRegExp(part.pattern);
        if (part.global) {
          let out = "";
          for (let i = 0; i < value.length;) {
            let matched = false;
            for (let len = value.length - i; len >= 1; len--) {
              if (re.test(value.slice(i, i + len))) {
                out += part.replacement;
                i += len;
                matched = true;
                break;
              }
            }
            if (!matched) out += value[i++];
          }
          return out;
        }
        for (let i = 0; i < value.length; i++) {
          for (let len = value.length - i; len >= 1; len--) {
            if (re.test(value.slice(i, i + len))) {
              return value.slice(0, i) + part.replacement + value.slice(i + len);
            }
          }
        }
        return value;
      }
      case "varop": {
        const value = this.lookup(part.name);
        const isSet = value !== undefined;
        const isNonEmpty = isSet && value !== "";
        const colon = part.op.startsWith(":");
        const baseOp = colon ? part.op[1] : part.op;
        const test = colon ? isNonEmpty : isSet;
        if (baseOp === "-") return test ? value : this.expandOperand(part.operand);
        if (baseOp === "=") {
          if (test) return value;
          const assigned = this.expandOperand(part.operand);
          shell.env[part.name] = assigned;
          return assigned;
        }
        if (baseOp === "+") return test ? this.expandOperand(part.operand) : "";
        if (baseOp === "?") {
          if (test) return value;
          throw new Error(`${part.name}: ${this.expandOperand(part.operand) || "parameter not set"}`);
        }
        return value ?? "";
      }
      case "arith": return String(evaluateArithmetic(part.expr, (name) => this.lookup(name)));
      case "cmdsub": {
        const result = shell.exec(part.source, { recordHistory: false, nested: true });
        return result.stdout.replace(/\n+$/, "");
      }
      default: throw new Error(`unknown word part ${part.kind}`);
    }
  }
  expandOperand(text) {
    return text.replace(/\$([A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])/g,
      (_, name) => this.lookup(name) ?? "");
  }
  expandWordToString(word) {
    let out = "";
    for (const part of word.parts) out += this.expandPart(part);
    if (word.parts[0]?.kind === "lit" && !word.parts[0].quoted) {
      out = expandTilde(out, this.shell.env, this.shell.userHomes);
    }
    return out;
  }
  expandWord(word) {
    const shell = this.shell;
    const fields = [""];
    let sawQuoted = false;
    for (const part of word.parts) {
      const value = this.expandPart(part);
      if (part.quoted) {
        sawQuoted = true;
        fields[fields.length - 1] += value;
      } else if (part.kind === "lit") {
        fields[fields.length - 1] += value;
      } else {
        const pieces = value.split(/\s+/).filter((piece) => piece !== "");
        if (pieces.length === 0) continue;
        fields[fields.length - 1] += pieces[0];
        for (let i = 1; i < pieces.length; i++) fields.push(pieces[i]);
        if (/\s$/.test(value)) fields.push("");
      }
    }
    let result = fields;
    if (result.length === 1 && result[0] === "" && !sawQuoted && word.parts.length > 0
      && word.parts.every((p) => p.kind !== "lit")) {
      result = [];
    }
    result = result.flatMap((field) => expandBraces(field));
    result = result.map((field) => expandTilde(field, shell.env, shell.userHomes));
    if (word.hasGlob && !shell.options.noglob) {
      const expanded = [];
      for (const field of result) {
        const matches = this.glob(field);
        if (matches.length > 0) expanded.push(...matches);
        else if (shell.options.failglob) throw new Error(`no matches for ${field}`);
        else if (!shell.options.nullglob) expanded.push(field);
      }
      result = expanded;
    }
    return result;
  }
  glob(pattern) {
    const shell = this.shell;
    const absolute = pattern.startsWith("/") ? pattern : joinPath(shell.cwd, pattern);
    const segments = absolute.split("/").filter(Boolean);
    let current = ["/"];
    for (const segment of segments) {
      const next = [];
      const isGlob = /[*?[]/.test(segment);
      for (const base of current) {
        if (segment === "**") {
          next.push(base);
          for (const entry of shell.vfs.walk(base)) {
            if (entry.type === "dir") next.push(entry.path);
          }
          continue;
        }
        if (!isGlob) {
          const candidate = joinPath(base, segment);
          if (shell.vfs.lexists(candidate)) next.push(candidate);
          continue;
        }
        let names = [];
        try { names = shell.vfs.readdir(base); } catch { names = []; }
        const re = globPatternToRegExp(segment);
        for (const name of names) {
          if (!segment.startsWith(".") && name.startsWith(".")) continue;
          if (re.test(name)) next.push(joinPath(base, name));
        }
      }
      current = [...new Set(next)].sort();
      if (current.length === 0) break;
    }
    if (pattern.startsWith("/")) return current;
    return current.map((path) => {
      if (path === shell.cwd) return ".";
      const prefix = shell.cwd === "/" ? "/" : `${shell.cwd}/`;
      return path.startsWith(prefix) ? path.slice(prefix.length) : path;
    });
  }
  expandWords(words) {
    const out = [];
    for (const word of words) out.push(...this.expandWord(word));
    return out;
  }
}
export function relativeDisplay(path, cwd) {
  if (path === cwd) return ".";
  const prefix = cwd === "/" ? "/" : `${cwd}/`;
  if (path.startsWith(prefix)) return path.slice(prefix.length);
  return path;
}
export function splitPathList(value) {
  return String(value ?? "").split(":").filter((part) => part !== "");
}
export { normalizePath, joinPath, dirname, basename };
