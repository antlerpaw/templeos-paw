export class ShellSyntaxError extends Error {
  constructor(message, position = 0) {
    super(message);
    this.name = "ShellSyntaxError";
    this.position = position;
    this.exitCode = 2;
  }
}
const OPERATORS = ["&&", "||", ">>", "2>>", "2>", ">&", "|", ";", "&", ">", "<"];
export function isOperatorToken(token) {
  return token !== null && typeof token === "object" && token.kind === "op";
}
function matchOperator(source, index) {
  for (const op of OPERATORS) {
    if (source.startsWith(op, index)) {
      if (op === "&" && source[index + 1] === "&") continue;
      if (op === "|" && source[index + 1] === "|") continue;
      if (op === ">" && source[index + 1] === ">") continue;
      return op;
    }
  }
  return null;
}
function readBalanced(source, start, open, close) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "\\") i++;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return { text: source.slice(start + 1, i), end: i + 1 };
    }
  }
  throw new ShellSyntaxError(`unterminated ${open}${close} expansion`, start);
}
function parseDollar(source, index, quoted) {
  const next = source[index + 1];
  if (next === "(" && source[index + 2] === "(") {
    const close = source.indexOf("))", index + 3);
    if (close < 0) throw new ShellSyntaxError("unterminated arithmetic expansion", index);
    return { part: { kind: "arith", expr: source.slice(index + 3, close), quoted }, end: close + 2 };
  }
  if (next === "(") {
    const inner = readBalanced(source, index + 1, "(", ")");
    return { part: { kind: "cmdsub", source: inner.text, quoted }, end: inner.end };
  }
  if (next === "{") {
    const inner = readBalanced(source, index + 1, "{", "}");
    return { part: parseBraceParameter(inner.text, quoted, index), end: inner.end };
  }
  if (next !== undefined && /[A-Za-z_]/.test(next)) {
    let end = index + 1;
    while (end < source.length && /[A-Za-z0-9_]/.test(source[end])) end++;
    return { part: { kind: "var", name: source.slice(index + 1, end), quoted }, end };
  }
  if (next !== undefined && /[0-9@*#?$!-]/.test(next)) {
    return { part: { kind: "var", name: next, quoted }, end: index + 2 };
  }
  return { part: { kind: "lit", value: "$", quoted }, end: index + 1 };
}
export function parseBraceParameter(text, quoted = false, position = 0) {
  const trimmed = text.trim();
  if (trimmed.startsWith("#") && /^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed.slice(1))) {
    return { kind: "varlen", name: trimmed.slice(1), quoted };
  }
  const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])([\s\S]*)$/);
  if (!match) throw new ShellSyntaxError(`bad parameter expansion \${${text}}`, position);
  const name = match[1];
  const rest = match[2];
  if (rest === "") return { kind: "var", name, quoted };
  const opMatch = rest.match(/^(:-|:=|:\+|:\?|-|=|\+|\?)([\s\S]*)$/);
  if (opMatch) return { kind: "varop", name, op: opMatch[1], operand: opMatch[2], quoted };
  const subMatch = rest.match(/^:(-?\d+)(?::(-?\d+))?$/);
  if (subMatch) {
    return {
      kind: "varsub", name, quoted,
      offset: Number(subMatch[1]),
      length: subMatch[2] === undefined ? null : Number(subMatch[2]),
    };
  }
  const trimMatch = rest.match(/^(##|#|%%|%)([\s\S]*)$/);
  if (trimMatch) return { kind: "vartrim", name, op: trimMatch[1], pattern: trimMatch[2], quoted };
  const replaceMatch = rest.match(/^\/\/?([^/]*)\/([\s\S]*)$/);
  if (replaceMatch) {
    return {
      kind: "varreplace", name, quoted,
      global: rest.startsWith("//"),
      pattern: replaceMatch[1], replacement: replaceMatch[2],
    };
  }
  throw new ShellSyntaxError(`unsupported parameter expansion \${${text}}`, position);
}
function pushLiteral(parts, value, quoted) {
  if (value === "") return;
  const last = parts[parts.length - 1];
  if (last && last.kind === "lit" && last.quoted === quoted) last.value += value;
  else parts.push({ kind: "lit", value, quoted });
}
export function parseWord(source, start = 0) {
  const parts = [];
  let i = start;
  let raw = "";
  let hasGlob = false;
  let hasQuote = false;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch) || ch === "|" || ch === ";" || ch === "<" || ch === ">") break;
    if (ch === "&" && (source[i + 1] === "&" || i === start || /\s/.test(source[i - 1] ?? " "))) break;
    if (ch === "&" && parts.length > 0) break;
    if (ch === "#" && i === start) break;
    if (ch === "'") {
      const close = source.indexOf("'", i + 1);
      if (close < 0) throw new ShellSyntaxError("unterminated single quote", i);
      pushLiteral(parts, source.slice(i + 1, close), true);
      raw += source.slice(i, close + 1);
      hasQuote = true;
      i = close + 1;
      continue;
    }
    if (ch === '"') {
      hasQuote = true;
      raw += ch;
      i++;
      let closed = false;
      let any = false;
      while (i < source.length) {
        const c = source[i];
        if (c === '"') { closed = true; raw += c; i++; break; }
        if (c === "\\" && i + 1 < source.length && '"\\$`'.includes(source[i + 1])) {
          pushLiteral(parts, source[i + 1], true);
          raw += source.slice(i, i + 2);
          i += 2;
          any = true;
          continue;
        }
        if (c === "$") {
          const parsed = parseDollar(source, i, true);
          parts.push(parsed.part);
          raw += source.slice(i, parsed.end);
          i = parsed.end;
          any = true;
          continue;
        }
        if (c === "`") {
          const close = source.indexOf("`", i + 1);
          if (close < 0) throw new ShellSyntaxError("unterminated backquote", i);
          parts.push({ kind: "cmdsub", source: source.slice(i + 1, close), quoted: true });
          raw += source.slice(i, close + 1);
          i = close + 1;
          any = true;
          continue;
        }
        pushLiteral(parts, c, true);
        raw += c;
        i++;
        any = true;
      }
      if (!closed) throw new ShellSyntaxError("unterminated double quote", start);
      if (!any) pushLiteral(parts, "", true);
      if (parts.length === 0) parts.push({ kind: "lit", value: "", quoted: true });
      continue;
    }
    if (ch === "\\") {
      if (i + 1 >= source.length) throw new ShellSyntaxError("trailing backslash", i);
      if (source[i + 1] === "\n") { i += 2; continue; }
      pushLiteral(parts, source[i + 1], true);
      raw += source.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === "$") {
      const parsed = parseDollar(source, i, false);
      parts.push(parsed.part);
      raw += source.slice(i, parsed.end);
      i = parsed.end;
      continue;
    }
    if (ch === "`") {
      const close = source.indexOf("`", i + 1);
      if (close < 0) throw new ShellSyntaxError("unterminated backquote", i);
      parts.push({ kind: "cmdsub", source: source.slice(i + 1, close), quoted: false });
      raw += source.slice(i, close + 1);
      i = close + 1;
      continue;
    }
    if (ch === "*" || ch === "?" || ch === "[") hasGlob = true;
    pushLiteral(parts, ch, false);
    raw += ch;
    i++;
  }
  return { word: { kind: "word", parts, raw, hasGlob, hasQuote, position: start }, end: i };
}
export function tokenizeShell(source) {
  if (typeof source !== "string") throw new ShellSyntaxError("command line must be a string");
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === "#") {
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }
    const fdRedirect = source.slice(i).match(/^([12])(>&\d|>>?)/);
    if (fdRedirect) {
      tokens.push({ kind: "op", value: fdRedirect[0], position: i });
      i += fdRedirect[0].length;
      continue;
    }
    const op = matchOperator(source, i);
    if (op) {
      tokens.push({ kind: "op", value: op, position: i });
      i += op.length;
      continue;
    }
    const parsed = parseWord(source, i);
    if (parsed.end === i) throw new ShellSyntaxError(`unexpected character ${ch}`, i);
    tokens.push(parsed.word);
    i = parsed.end;
  }
  return tokens;
}
export function wordLiteral(word) {
  if (!word || word.parts.some((p) => p.kind !== "lit")) return null;
  return word.parts.map((p) => p.value).join("");
}
export function isAssignmentWord(word) {
  const first = word?.parts?.[0];
  if (!first || first.kind !== "lit" || first.quoted) return null;
  const match = first.value.match(/^([A-Za-z_][A-Za-z0-9_]*)\+?=/);
  if (!match) return null;
  return { name: match[1], append: first.value.includes("+="), prefixLength: match[0].length };
}
class Parser {
  constructor(tokens) {
    this.tokens = tokens;
    this.index = 0;
  }
  peek() { return this.tokens[this.index] ?? null; }
  next() { return this.tokens[this.index++] ?? null; }
  peekOp(value) {
    const token = this.peek();
    return isOperatorToken(token) && (value === undefined || token.value === value);
  }
  expectOp(value) {
    const token = this.next();
    if (!isOperatorToken(token) || token.value !== value) {
      throw new ShellSyntaxError(`expected ${value}`, token?.position ?? 0);
    }
    return token;
  }
  parseList() {
    const items = [];
    while (this.peek()) {
      if (this.peekOp(";")) { this.next(); continue; }
      const node = this.parseAndOr();
      let background = false;
      if (this.peekOp("&")) {
        this.next();
        background = true;
      } else if (this.peekOp(";")) {
        this.next();
      }
      items.push({ node, background });
    }
    return { type: "list", items };
  }
  parseAndOr() {
    const first = this.parsePipeline();
    const rest = [];
    while (this.peekOp("&&") || this.peekOp("||")) {
      const op = this.next().value;
      if (!this.peek()) throw new ShellSyntaxError(`missing command after ${op}`);
      rest.push({ op, pipeline: this.parsePipeline() });
    }
    return { type: "andor", first, rest };
  }
  parsePipeline() {
    let negated = false;
    const firstWord = this.peek();
    if (firstWord && firstWord.kind === "word" && wordLiteral(firstWord) === "!") {
      this.next();
      negated = true;
    }
    const commands = [this.parseSimple()];
    while (this.peekOp("|")) {
      this.next();
      if (!this.peek()) throw new ShellSyntaxError("missing command after |");
      commands.push(this.parseSimple());
    }
    return { type: "pipeline", commands, negated };
  }
  parseSimple() {
    const words = [];
    const redirects = [];
    const assignments = [];
    let sawCommandWord = false;
    while (this.peek()) {
      const token = this.peek();
      if (isOperatorToken(token)) {
        if ([">", ">>", "<", "2>", "2>>", "1>", "1>>", ">&", "2>&1", "1>&2"].includes(token.value)) {
          this.next();
          if (token.value.endsWith("&1") || token.value.endsWith("&2")) {
            redirects.push({ fd: Number(token.value[0]), op: "dup", targetFd: Number(token.value.at(-1)) });
            continue;
          }
          const target = this.next();
          if (!target || target.kind !== "word") {
            throw new ShellSyntaxError(`missing target for ${token.value}`, token.position);
          }
          const fd = token.value.startsWith("2") ? 2 : token.value === "<" ? 0 : 1;
          const op = token.value.replace(/^[12]/, "");
          redirects.push({ fd, op, target });
          continue;
        }
        break;
      }
      this.next();
      if (!sawCommandWord) {
        const assignment = isAssignmentWord(token);
        if (assignment) {
          assignments.push({ ...assignment, word: token });
          continue;
        }
        sawCommandWord = true;
      }
      words.push(token);
    }
    if (words.length === 0 && assignments.length === 0 && redirects.length === 0) {
      const token = this.peek();
      throw new ShellSyntaxError(
        token ? `unexpected ${token.value ?? token.raw}` : "empty command",
        token?.position ?? 0,
      );
    }
    return { type: "simple", words, redirects, assignments };
  }
}
export function parseShell(source) {
  const tokens = tokenizeShell(source);
  if (tokens.length === 0) return { type: "list", items: [] };
  const parser = new Parser(tokens);
  const ast = parser.parseList();
  if (parser.peek()) throw new ShellSyntaxError("trailing tokens", parser.peek().position ?? 0);
  return ast;
}
export function splitScriptLines(source) {
  const lines = [];
  let current = "";
  let quote = null;
  let depth = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      current += ch;
      if (ch === "\\" && quote === '"' && i + 1 < source.length) current += source[++i];
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
    if (ch === "\\" && i + 1 < source.length) {
      if (source[i + 1] === "\n") { i++; continue; }
      current += ch + source[++i];
      continue;
    }
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "\n" && depth === 0) {
      if (current.trim() !== "") lines.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim() !== "") lines.push(current);
  return lines;
}
export function describeAst(ast) {
  const describeSimple = (cmd) => ({
    words: cmd.words.map((w) => w.raw),
    assignments: cmd.assignments.map((a) => a.name),
    redirects: cmd.redirects.map((r) => ({ fd: r.fd, op: r.op, target: r.target?.raw ?? r.targetFd })),
  });
  return ast.items.map((item) => ({
    background: item.background,
    pipelines: [item.node.first, ...item.node.rest.map((r) => r.pipeline)]
      .map((p) => p.commands.map(describeSimple)),
    operators: item.node.rest.map((r) => r.op),
  }));
}
