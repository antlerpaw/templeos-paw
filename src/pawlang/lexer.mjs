// PawLang lexer — templeos-paw (Osaka swarm piece, module rewrite)
// Tokens: { type, value, line, col }  type: num|str|ident|kw|punct|eof
// String tokens carry `parts` when they contain ${...} interpolation:
//   parts = [{text:"..."} | {expr:"source", line:n}, ...]

export class PawError extends Error {
  constructor(message, line) {
    super(line != null ? `line ${line}: ${message}` : message);
    this.name = "PawError";
    this.line = line ?? null;
  }
}

export const KEYWORDS = new Set([
  "let", "const", "var", "fn", "function", "return", "if", "else",
  "while", "for", "in", "of", "loop", "break", "continue",
  "true", "false", "null", "none", "and", "or", "not",
  "match", "import", "module", "print",
  "export", "try", "catch", "finally", "throw",
  // note: "as", "from", "default" stay plain identifiers and are parsed
  // contextually in import/export statements, so .paw code may still
  // use them as ordinary variable names everywhere else.
]);

const PUNCTS = [
  "...", "..<", "..", "=>", "==", "!=", "<=", ">=", "&&", "||",
  "+=", "-=", "*=", "/=", "%=", "^=", "&=", "|=", "++", "--", "<<", ">>",
  "+", "-", "*", "/", "%", "^", "&", "|", "<", ">", "=", "!", "?",
  "(", ")", "[", "]", "{", "}", ",", ";", ":", ".",
];

const ESCAPES = { n: "\n", t: "\t", r: "\r", "0": "\0", "\\": "\\", '"': '"', "'": "'", "`": "`", $: "$" };

export function tokenize(source) {
  if (typeof source !== "string") throw new PawError("source must be a string");
  const tokens = [];
  let i = 0, line = 1, lineStart = 0;
  const col = () => i - lineStart + 1;
  const err = (m, l = line) => { throw new PawError(m, l); };

  while (i < source.length) {
    const ch = source[i];

    if (ch === "\n") { line++; i++; lineStart = i; continue; }
    if (ch === " " || ch === "\t" || ch === "\r") { i++; continue; }

    // comments
    if (ch === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      const startLine = line;
      i += 2;
      let closed = false;
      while (i < source.length) {
        if (source[i] === "*" && source[i + 1] === "/") { i += 2; closed = true; break; }
        if (source[i] === "\n") { line++; i++; lineStart = i; } else i++;
      }
      if (!closed) err("unterminated /* comment", startLine);
      continue;
    }

    const tokLine = line, tokCol = col();

    // numbers: 123, 1.5, .5 handled by punct path only if not digit after '.'
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(source[i + 1] ?? ""))) {
      let text = "";
      if (ch === "0" && (source[i + 1] === "x" || source[i + 1] === "X")) {
        text = source.slice(i, i + 2); i += 2;
        while (i < source.length && /[0-9a-fA-F_]/.test(source[i])) text += source[i++];
        const value = parseInt(text.replace(/_/g, ""), 16);
        if (Number.isNaN(value)) err(`bad hex number '${text}'`, tokLine);
        tokens.push({ type: "num", value, line: tokLine, col: tokCol });
        continue;
      }
      while (i < source.length && /[0-9_]/.test(source[i])) text += source[i++];
      // fraction, but not the range operator 0..15
      if (source[i] === "." && source[i + 1] !== ".") {
        text += source[i++];
        while (i < source.length && /[0-9]/.test(source[i])) text += source[i++];
      }
      if (source[i] === "e" || source[i] === "E") {
        let j = i + 1;
        if (source[j] === "+" || source[j] === "-") j++;
        if (/[0-9]/.test(source[j] ?? "")) {
          text += source[i++];
          if (source[i] === "+" || source[i] === "-") text += source[i++];
          while (i < source.length && /[0-9]/.test(source[i])) text += source[i++];
        }
      }
      tokens.push({ type: "num", value: Number(text.replace(/_/g, "")), line: tokLine, col: tokCol });
      continue;
    }

    // strings: "..." '...' `...` with ${expr} interpolation
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      i++;
      const parts = [];
      let buf = "", hasInterp = false, closed = false;
      while (i < source.length) {
        const c = source[i];
        if (c === quote) { i++; closed = true; break; }
        if (c === "\n" && quote !== "`") err("unterminated string", tokLine);
        if (c === "\\") {
          const n = source[i + 1];
          if (n === undefined) break;
          if (n === "u" && source[i + 2] === "{") {
            const end = source.indexOf("}", i + 3);
            if (end === -1) err("unterminated \\u{...} escape", tokLine);
            buf += String.fromCodePoint(parseInt(source.slice(i + 3, end), 16));
            i = end + 1;
          } else {
            buf += ESCAPES[n] ?? n;
            i += 2;
          }
          continue;
        }
        if (c === "$" && source[i + 1] === "{") {
          hasInterp = true;
          if (buf) { parts.push({ text: buf }); buf = ""; }
          const exprLine = line;
          i += 2;
          let depth = 1, expr = "";
          while (i < source.length && depth > 0) {
            const e = source[i];
            if (e === "{") depth++;
            else if (e === "}") { depth--; if (depth === 0) { i++; break; } }
            if (e === "\n") { line++; expr += e; i++; lineStart = i; continue; }
            expr += e; i++;
          }
          if (depth !== 0) err("unterminated ${...} interpolation", exprLine);
          parts.push({ expr, line: exprLine });
          continue;
        }
        if (c === "\n") { line++; buf += c; i++; lineStart = i; continue; }
        buf += c; i++;
      }
      if (!closed) err("unterminated string", tokLine);
      if (buf || parts.length === 0) parts.push({ text: buf });
      const tok = { type: "str", value: hasInterp ? null : parts.map((p) => p.text ?? "").join(""), line: tokLine, col: tokCol };
      if (hasInterp) tok.parts = parts;
      tokens.push(tok);
      continue;
    }

    // identifiers / keywords (unicode letters welcome: cegła, świątynia…)
    if (/[\p{L}_$]/u.test(ch)) {
      let text = "";
      while (i < source.length && /[\p{L}\p{N}_$]/u.test(source[i])) text += source[i++];
      tokens.push({ type: KEYWORDS.has(text) ? "kw" : "ident", value: text, line: tokLine, col: tokCol });
      continue;
    }

    const punct = PUNCTS.find((p) => source.startsWith(p, i));
    if (punct) {
      tokens.push({ type: "punct", value: punct, line: tokLine, col: tokCol });
      i += punct.length;
      continue;
    }

    err(`unexpected character '${ch}'`);
  }

  tokens.push({ type: "eof", value: "<eof>", line, col: col() });
  return tokens;
}
