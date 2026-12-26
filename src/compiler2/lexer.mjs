import { PawSyntaxError } from "./errors.mjs";
export const KEYWORDS = new Set([
  "let",
  "const",
  "var",
  "fn",
  "function",
  "async",
  "await",
  "class",
  "extends",
  "constructor",
  "static",
  "this",
  "super",
  "new",
  "instanceof",
  "typeof",
  "if",
  "else",
  "while",
  "for",
  "of",
  "in",
  "return",
  "break",
  "continue",
  "try",
  "catch",
  "finally",
  "throw",
  "import",
  "export",
  "from",
  "as",
  "true",
  "false",
  "null",
  "none",
  "and",
  "or",
  "not",
  "match",
  "loop",
  "print",
]);
const THREE_CHAR_PUNCTS = ["...", "**=", "??=", "&&=", "||=", "<<=", ">>="];
const TWO_CHAR_PUNCTS = [
  "=>",
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "??",
  "?.",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "**",
  "++",
  "--",
  "<<",
  ">>",
  "&=",
  "|=",
  "^=",
  "->",
  "..",
];
const ONE_CHAR_PUNCTS = new Set("+-*/%<>=!?:()[]{},;.&|^~".split(""));
const ESCAPES = {
  n: "\n",
  t: "\t",
  r: "\r",
  b: "\b",
  f: "\f",
  v: "\v",
  "0": "\0",
  "\\": "\\",
  '"': '"',
  "'": "'",
  "`": "`",
  $: "$",
  "/": "/",
};
export function isIdentifierStart(ch) {
  return /[A-Za-z_$]/.test(ch) || ch.charCodeAt(0) > 127;
}
export function isIdentifierPart(ch) {
  return /[A-Za-z0-9_$]/.test(ch) || ch.charCodeAt(0) > 127;
}
export function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}
export class Lexer {
  constructor(source, sourceName = null) {
    if (typeof source !== "string") {
      throw new PawSyntaxError("source must be a string", null, null, sourceName);
    }
    this.source = source;
    this.sourceName = sourceName;
    this.pos = 0;
    this.line = 1;
    this.lineStart = 0;
    this.tokens = [];
  }
  col() {
    return this.pos - this.lineStart + 1;
  }
  fail(message, line = this.line, col = this.col()) {
    throw new PawSyntaxError(message, line, col, this.sourceName);
  }
  peek(offset = 0) {
    return this.source[this.pos + offset] ?? "";
  }
  advance() {
    const ch = this.source[this.pos];
    this.pos += 1;
    if (ch === "\n") {
      this.line += 1;
      this.lineStart = this.pos;
    }
    return ch;
  }
  push(type, value, line, col, extra = {}) {
    this.tokens.push({ type, value, line, col, ...extra });
  }
  tokenize() {
    while (this.pos < this.source.length) {
      this.scanOne();
    }
    this.push("eof", "<eof>", this.line, this.col());
    return this.tokens;
  }
  scanOne() {
    const ch = this.peek();
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\f" || ch === "\v") {
      this.pos += 1;
      return;
    }
    if (ch === "\n") {
      this.advance();
      return;
    }
    if (ch === "/" && this.peek(1) === "/") {
      this.scanLineComment();
      return;
    }
    if (ch === "/" && this.peek(1) === "*") {
      this.scanBlockComment();
      return;
    }
    if (ch === "#" && this.line === 1 && this.col() === 1 && this.peek(1) === "!") {
      this.scanLineComment();
      return;
    }
    const line = this.line;
    const col = this.col();
    if (isDigit(ch) || (ch === "." && isDigit(this.peek(1)))) {
      this.scanNumber(line, col);
      return;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      this.scanString(line, col);
      return;
    }
    if (isIdentifierStart(ch)) {
      this.scanIdentifier(line, col);
      return;
    }
    this.scanPunct(line, col);
  }
  scanLineComment() {
    while (this.pos < this.source.length && this.peek() !== "\n") {
      this.pos += 1;
    }
  }
  scanBlockComment() {
    const startLine = this.line;
    const startCol = this.col();
    this.pos += 2;
    let depth = 1;
    while (this.pos < this.source.length) {
      if (this.peek() === "/" && this.peek(1) === "*") {
        depth += 1;
        this.pos += 2;
        continue;
      }
      if (this.peek() === "*" && this.peek(1) === "/") {
        depth -= 1;
        this.pos += 2;
        if (depth === 0) {
          return;
        }
        continue;
      }
      this.advance();
    }
    this.fail("unterminated block comment", startLine, startCol);
  }
  scanNumber(line, col) {
    const start = this.pos;
    if (this.peek() === "0" && "xXbBoO".includes(this.peek(1))) {
      const kind = this.peek(1).toLowerCase();
      this.pos += 2;
      const digitPattern =
        kind === "x" ? /[0-9a-fA-F_]/ : kind === "b" ? /[01_]/ : /[0-7_]/;
      let digits = "";
      while (this.pos < this.source.length && digitPattern.test(this.peek())) {
        digits += this.peek();
        this.pos += 1;
      }
      if (digits.replace(/_/g, "") === "") {
        this.fail("malformed numeric literal", line, col);
      }
      const radix = kind === "x" ? 16 : kind === "b" ? 2 : 8;
      const value = parseInt(digits.replace(/_/g, ""), radix);
      this.push("num", value, line, col, { raw: this.source.slice(start, this.pos) });
      return;
    }
    let text = "";
    while (this.pos < this.source.length && /[0-9_]/.test(this.peek())) {
      text += this.peek();
      this.pos += 1;
    }
    if (this.peek() === "." && this.peek(1) !== ".") {
      text += this.peek();
      this.pos += 1;
      while (this.pos < this.source.length && /[0-9_]/.test(this.peek())) {
        text += this.peek();
        this.pos += 1;
      }
    }
    if (this.peek() === "e" || this.peek() === "E") {
      let look = this.pos + 1;
      if (this.source[look] === "+" || this.source[look] === "-") {
        look += 1;
      }
      if (isDigit(this.source[look] ?? "")) {
        text += this.peek();
        this.pos += 1;
        if (this.peek() === "+" || this.peek() === "-") {
          text += this.peek();
          this.pos += 1;
        }
        while (this.pos < this.source.length && /[0-9_]/.test(this.peek())) {
          text += this.peek();
          this.pos += 1;
        }
      }
    }
    if (isIdentifierStart(this.peek())) {
      this.fail(`malformed number followed by '${this.peek()}'`, line, col);
    }
    const value = Number(text.replace(/_/g, ""));
    if (Number.isNaN(value)) {
      this.fail(`malformed number '${text}'`, line, col);
    }
    this.push("num", value, line, col, { raw: text });
  }
  scanIdentifier(line, col) {
    const start = this.pos;
    while (this.pos < this.source.length && isIdentifierPart(this.peek())) {
      this.pos += 1;
    }
    const word = this.source.slice(start, this.pos);
    if (KEYWORDS.has(word)) {
      this.push("kw", word, line, col);
    } else {
      this.push("ident", word, line, col);
    }
  }
  scanString(line, col) {
    const quote = this.peek();
    this.pos += 1;
    const parts = [];
    let buffer = "";
    let hasInterpolation = false;
    let closed = false;
    while (this.pos < this.source.length) {
      const ch = this.peek();
      if (ch === quote) {
        this.pos += 1;
        closed = true;
        break;
      }
      if (ch === "\n" && quote !== "`") {
        this.fail("unterminated string literal", line, col);
      }
      if (ch === "\\") {
        buffer += this.scanEscape(line, col);
        continue;
      }
      if (ch === "$" && this.peek(1) === "{") {
        hasInterpolation = true;
        if (buffer !== "") {
          parts.push({ text: buffer });
          buffer = "";
        }
        const exprLine = this.line;
        const exprCol = this.col();
        this.pos += 2;
        const exprSource = this.scanInterpolation(line, col);
        parts.push({ expr: exprSource, line: exprLine, col: exprCol });
        continue;
      }
      if (ch === "\n") {
        this.advance();
        buffer += "\n";
        continue;
      }
      buffer += ch;
      this.pos += 1;
    }
    if (!closed) {
      this.fail("unterminated string literal", line, col);
    }
    if (!hasInterpolation) {
      this.push("str", buffer, line, col);
      return;
    }
    if (buffer !== "") {
      parts.push({ text: buffer });
    }
    this.push("str", null, line, col, { parts });
  }
  scanEscape(line, col) {
    this.pos += 1;
    const ch = this.peek();
    if (ch === "") {
      this.fail("unterminated escape sequence", line, col);
    }
    if (ch === "\n") {
      this.advance();
      return "";
    }
    if (ch === "u") {
      return this.scanUnicodeEscape(line, col);
    }
    if (ch === "x") {
      const hex = this.source.slice(this.pos + 1, this.pos + 3);
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
        this.fail("malformed \\x escape", line, col);
      }
      this.pos += 3;
      return String.fromCharCode(parseInt(hex, 16));
    }
    this.pos += 1;
    if (Object.prototype.hasOwnProperty.call(ESCAPES, ch)) {
      return ESCAPES[ch];
    }
    return ch;
  }
  scanUnicodeEscape(line, col) {
    if (this.peek(1) === "{") {
      const end = this.source.indexOf("}", this.pos + 2);
      if (end === -1) {
        this.fail("unterminated \\u{...} escape", line, col);
      }
      const hex = this.source.slice(this.pos + 2, end);
      if (!/^[0-9a-fA-F]+$/.test(hex)) {
        this.fail("malformed \\u{...} escape", line, col);
      }
      const codePoint = parseInt(hex, 16);
      if (codePoint > 0x10ffff) {
        this.fail("unicode code point out of range", line, col);
      }
      this.pos = end + 1;
      return String.fromCodePoint(codePoint);
    }
    const hex = this.source.slice(this.pos + 1, this.pos + 5);
    if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
      this.fail("malformed \\u escape", line, col);
    }
    this.pos += 5;
    return String.fromCharCode(parseInt(hex, 16));
  }
  scanInterpolation(stringLine, stringCol) {
    let depth = 1;
    let text = "";
    while (this.pos < this.source.length) {
      const ch = this.peek();
      if (ch === '"' || ch === "'" || ch === "`") {
        text += this.scanNestedStringText(stringLine, stringCol);
        continue;
      }
      if (ch === "{") {
        depth += 1;
        text += ch;
        this.pos += 1;
        continue;
      }
      if (ch === "}") {
        depth -= 1;
        this.pos += 1;
        if (depth === 0) {
          return text;
        }
        text += ch;
        continue;
      }
      if (ch === "\n") {
        this.advance();
        text += "\n";
        continue;
      }
      text += ch;
      this.pos += 1;
    }
    this.fail("unterminated string interpolation", stringLine, stringCol);
    return text;
  }
  scanNestedStringText(stringLine, stringCol) {
    const quote = this.peek();
    let text = quote;
    this.pos += 1;
    while (this.pos < this.source.length) {
      const ch = this.peek();
      text += ch;
      this.pos += 1;
      if (ch === "\\" && this.pos < this.source.length) {
        text += this.peek();
        this.pos += 1;
        continue;
      }
      if (ch === "\n") {
        this.line += 1;
        this.lineStart = this.pos;
        if (quote !== "`") {
          this.fail("unterminated string in interpolation", stringLine, stringCol);
        }
        continue;
      }
      if (ch === quote) {
        return text;
      }
    }
    this.fail("unterminated string in interpolation", stringLine, stringCol);
    return text;
  }
  scanPunct(line, col) {
    for (const punct of THREE_CHAR_PUNCTS) {
      if (this.source.startsWith(punct, this.pos)) {
        this.pos += punct.length;
        this.push("punct", punct, line, col);
        return;
      }
    }
    for (const punct of TWO_CHAR_PUNCTS) {
      if (this.source.startsWith(punct, this.pos)) {
        this.pos += punct.length;
        this.push("punct", punct, line, col);
        return;
      }
    }
    const ch = this.peek();
    if (ONE_CHAR_PUNCTS.has(ch)) {
      this.pos += 1;
      this.push("punct", ch, line, col);
      return;
    }
    this.fail(`unexpected character '${ch}'`, line, col);
  }
}
export function tokenize(source, sourceName = null) {
  const lexer = new Lexer(source, sourceName);
  return lexer.tokenize();
}
export function describeToken(token) {
  if (!token) {
    return "<none>";
  }
  if (token.type === "eof") {
    return "end of input";
  }
  if (token.type === "str" && token.parts) {
    return "interpolated string";
  }
  return `'${token.value}'`;
}
