import { DiagnosticBag, ErrorCodes } from "./diagnostics.mjs";
export const KEYWORDS = new Set([
  "val", "var", "def", "class", "trait", "object", "case", "sealed", "extends", "with",
  "match", "if", "else", "while", "do", "for", "yield", "try", "catch", "finally",
  "throw", "return", "break", "continue", "import", "effect", "handle", "perform",
  "new", "this", "super", "true", "false", "null", "lazy", "private", "protected",
  "override", "abstract", "final", "type", "given", "enum", "given", "then",
]);
const MULTI_OPS = [
  "=>", "<-", "->", "::", "++", "|>", "==", "!=", "<=", ">=", "&&", "||",
  "+=", "-=", "*=", "/=", "..", ":=", "=<", ">:", "<:",
];
const SINGLE_OPS = new Set("+-*/%<>=!.,;:()[]{}|?@#_".split(""));
export class Token {
  constructor(type, value, line, col, offset) {
    this.type = type;
    this.value = value;
    this.line = line;
    this.col = col;
    this.offset = offset;
  }
  get pos() {
    return { line: this.line, col: this.col, offset: this.offset };
  }
  describe() {
    if (this.type === "eof") return "end of input";
    if (this.type === "newline") return "newline";
    return `'${this.value}'`;
  }
}
function isDigit(c) {
  return c >= "0" && c <= "9";
}
function isAlpha(c) {
  return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_" || c.charCodeAt(0) > 127;
}
function isAlnum(c) {
  return isAlpha(c) || isDigit(c);
}
export function tokenize(source, bag = new DiagnosticBag(source)) {
  const tokens = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const n = source.length;
  function advance(count = 1) {
    for (let k = 0; k < count && i < n; k++) {
      if (source[i] === "\n") {
        line++;
        col = 1;
      } else {
        col++;
      }
      i++;
    }
  }
  function peek(ahead = 0) {
    return source[i + ahead] ?? "";
  }
  function push(type, value, startLine, startCol, startOffset) {
    tokens.push(new Token(type, value, startLine, startCol, startOffset));
  }
  while (i < n) {
    const c = peek();
    const startLine = line;
    const startCol = col;
    const startOffset = i;
    if (c === " " || c === "\t" || c === "\r") {
      advance();
      continue;
    }
    if (c === "\n") {
      advance();
      if (tokens.length && tokens[tokens.length - 1].type !== "newline") {
        push("newline", "\n", startLine, startCol, startOffset);
      }
      continue;
    }
    if (c === "/" && peek(1) === "/") {
      while (i < n && peek() !== "\n") advance();
      continue;
    }
    if (c === "/" && peek(1) === "*") {
      advance(2);
      let depth = 1;
      while (i < n && depth > 0) {
        if (peek() === "/" && peek(1) === "*") {
          depth++;
          advance(2);
        } else if (peek() === "*" && peek(1) === "/") {
          depth--;
          advance(2);
        } else {
          advance();
        }
      }
      if (depth > 0) bag.error("unterminated block comment", { line: startLine, col: startCol }, "close it with */", ErrorCodes.Lex);
      continue;
    }
    if (isDigit(c) || (c === "." && isDigit(peek(1)))) {
      let text = "";
      let isDouble = false;
      if (c === "0" && (peek(1) === "x" || peek(1) === "X")) {
        text += peek(); advance();
        text += peek(); advance();
        while (/[0-9a-fA-F_]/.test(peek())) { text += peek(); advance(); }
        push("int", parseInt(text.replace(/_/g, ""), 16), startLine, startCol, startOffset);
        continue;
      }
      if (c === "0" && (peek(1) === "b" || peek(1) === "B")) {
        advance(2);
        let bits = "";
        while (peek() === "0" || peek() === "1" || peek() === "_") { bits += peek(); advance(); }
        push("int", parseInt(bits.replace(/_/g, "") || "0", 2), startLine, startCol, startOffset);
        continue;
      }
      while (isDigit(peek()) || peek() === "_") { text += peek(); advance(); }
      if (peek() === "." && isDigit(peek(1))) {
        isDouble = true;
        text += peek(); advance();
        while (isDigit(peek()) || peek() === "_") { text += peek(); advance(); }
      }
      if (peek() === "e" || peek() === "E") {
        const saveI = i; const saveLine = line; const saveCol = col;
        let exp = peek(); advance();
        if (peek() === "+" || peek() === "-") { exp += peek(); advance(); }
        if (isDigit(peek())) {
          isDouble = true;
          text += exp;
          while (isDigit(peek())) { text += peek(); advance(); }
        } else {
          i = saveI; line = saveLine; col = saveCol;
        }
      }
      if (peek() === "L" || peek() === "l") advance();
      if (peek() === "f" || peek() === "d" || peek() === "F" || peek() === "D") { isDouble = true; advance(); }
      const clean = text.replace(/_/g, "");
      push(isDouble ? "double" : "int", isDouble ? parseFloat(clean) : parseInt(clean, 10), startLine, startCol, startOffset);
      continue;
    }
    if (c === '"' && peek(1) === '"' && peek(2) === '"') {
      advance(3);
      let text = "";
      while (i < n && !(peek() === '"' && peek(1) === '"' && peek(2) === '"')) {
        text += peek();
        advance();
      }
      if (i >= n) bag.error("unterminated triple-quoted string", { line: startLine, col: startCol }, null, ErrorCodes.Lex);
      else advance(3);
      push("string", text, startLine, startCol, startOffset);
      continue;
    }
    if (c === '"' || ((c === "s" || c === "f" || c === "raw") && peek(1) === '"')) {
      let interp = false;
      if (c !== '"') {
        interp = c === "s" || c === "f";
        advance();
      }
      advance();
      const parts = [];
      let cur = "";
      let closed = false;
      while (i < n) {
        const ch = peek();
        if (ch === '"') {
          advance();
          closed = true;
          break;
        }
        if (ch === "\n") {
          bag.error("unterminated string literal", { line: startLine, col: startCol }, "use a triple-quoted string for multiline text", ErrorCodes.Lex);
          break;
        }
        if (ch === "\\") {
          advance();
          const esc = peek();
          advance();
          if (esc === "n") cur += "\n";
          else if (esc === "t") cur += "\t";
          else if (esc === "r") cur += "\r";
          else if (esc === "\\") cur += "\\";
          else if (esc === '"') cur += '"';
          else if (esc === "'") cur += "'";
          else if (esc === "$") cur += "$";
          else if (esc === "0") cur += "\0";
          else if (esc === "u") {
            let hex = "";
            if (peek() === "{") {
              advance();
              while (peek() !== "}" && i < n) { hex += peek(); advance(); }
              advance();
            } else {
              for (let k = 0; k < 4 && i < n; k++) { hex += peek(); advance(); }
            }
            const code = parseInt(hex, 16);
            cur += Number.isNaN(code) ? "" : String.fromCodePoint(code);
          } else {
            bag.warn(`unknown escape \\${esc}`, { line, col }, null, "W100");
            cur += esc;
          }
          continue;
        }
        if (interp && ch === "$") {
          if (peek(1) === "$") {
            cur += "$";
            advance(2);
            continue;
          }
          if (peek(1) === "{") {
            if (cur) parts.push({ kind: "text", value: cur });
            cur = "";
            advance(2);
            let depth = 1;
            let exprSrc = "";
            let inStr = false;
            while (i < n && depth > 0) {
              const e = peek();
              if (inStr) {
                exprSrc += e;
                if (e === "\\") { advance(); exprSrc += peek(); }
                else if (e === '"') inStr = false;
                advance();
                continue;
              }
              if (e === '"') { inStr = true; exprSrc += e; advance(); continue; }
              if (e === "{") depth++;
              if (e === "}") {
                depth--;
                if (depth === 0) { advance(); break; }
              }
              exprSrc += e;
              advance();
            }
            if (depth > 0) bag.error("unterminated interpolation ${...}", { line: startLine, col: startCol }, null, ErrorCodes.Lex);
            parts.push({ kind: "expr", source: exprSrc, line: startLine, col: startCol });
            continue;
          }
          if (isAlpha(peek(1))) {
            if (cur) parts.push({ kind: "text", value: cur });
            cur = "";
            advance();
            let name = "";
            while (isAlnum(peek())) { name += peek(); advance(); }
            parts.push({ kind: "expr", source: name, line: startLine, col: startCol });
            continue;
          }
          cur += ch;
          advance();
          continue;
        }
        cur += ch;
        advance();
      }
      if (!closed && i >= n) bag.error("unterminated string literal", { line: startLine, col: startCol }, null, ErrorCodes.Lex);
      if (interp) {
        if (cur || parts.length === 0) parts.push({ kind: "text", value: cur });
        push("interp", parts, startLine, startCol, startOffset);
      } else {
        push("string", cur, startLine, startCol, startOffset);
      }
      continue;
    }
    if (c === "'" && peek(2) === "'" && peek(1) !== "\\") {
      const ch = peek(1);
      advance(3);
      push("char", ch, startLine, startCol, startOffset);
      continue;
    }
    if (c === "'" && peek(1) === "\\" && peek(3) === "'") {
      const esc = peek(2);
      advance(4);
      const map = { n: "\n", t: "\t", r: "\r", "\\": "\\", "'": "'" };
      push("char", map[esc] ?? esc, startLine, startCol, startOffset);
      continue;
    }
    if (isAlpha(c)) {
      let name = "";
      while (isAlnum(peek())) { name += peek(); advance(); }
      while ((peek() === "?" || peek() === "!") && !KEYWORDS.has(name) && peek(1) !== "=") {
        if (peek() === "!" && peek(1) === "=") break;
        name += peek();
        advance();
        break;
      }
      if (name === "_") push("op", name, startLine, startCol, startOffset);
      else if (KEYWORDS.has(name)) push("keyword", name, startLine, startCol, startOffset);
      else push("ident", name, startLine, startCol, startOffset);
      continue;
    }
    let matched = null;
    for (const op of MULTI_OPS) {
      if (source.startsWith(op, i)) { matched = op; break; }
    }
    if (matched) {
      advance(matched.length);
      push("op", matched, startLine, startCol, startOffset);
      continue;
    }
    if (SINGLE_OPS.has(c)) {
      advance();
      push("op", c, startLine, startCol, startOffset);
      continue;
    }
    bag.error(`unexpected character '${c}'`, { line: startLine, col: startCol }, null, ErrorCodes.Lex);
    advance();
  }
  tokens.push(new Token("eof", "", line, col, i));
  return tokens;
}
export function stripNewlines(tokens) {
  return tokens.filter((t) => t.type !== "newline");
}
