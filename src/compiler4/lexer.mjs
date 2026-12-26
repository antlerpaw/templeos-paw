import { DiagnosticBag, Codes, makeSpan } from "./diagnostics.mjs";
export const KEYWORDS = new Set([
  "fn",
  "let",
  "mut",
  "struct",
  "enum",
  "impl",
  "trait",
  "for",
  "in",
  "if",
  "else",
  "match",
  "while",
  "loop",
  "break",
  "continue",
  "return",
  "true",
  "false",
  "self",
  "Self",
  "pub",
  "const",
  "static",
  "type",
  "where",
  "move",
  "ref",
  "as",
  "use",
  "mod",
  "crate",
  "super",
  "dyn",
  "async",
  "await",
  "unsafe",
  "extern",
]);
const THREE_CHAR = ["..=", "<<=", ">>=", "..."];
const TWO_CHAR = [
  "->",
  "=>",
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "..",
  "::",
  "<<",
  ">>",
  "&=",
  "|=",
  "^=",
];
const ONE_CHAR = new Set("(){}[]<>,;:.+-*/%=!&|^?#@$~".split(""));
export class Token {
  constructor(kind, text, span, value) {
    this.kind = kind;
    this.text = text;
    this.span = span;
    this.value = value === undefined ? text : value;
  }
  is(text) {
    return this.text === text;
  }
  describe() {
    if (this.kind === "eof") {
      return "end of file";
    }
    if (this.kind === "ident") {
      return "identifier `" + this.text + "`";
    }
    if (this.kind === "lifetime") {
      return "lifetime `" + this.text + "`";
    }
    return "`" + this.text + "`";
  }
}
export class Lexer {
  constructor(source, bag) {
    this.source = String(source);
    this.pos = 0;
    this.line = 1;
    this.col = 1;
    this.bag = bag || new DiagnosticBag();
    this.tokens = [];
  }
  eof() {
    return this.pos >= this.source.length;
  }
  peek(offset) {
    const i = this.pos + (offset || 0);
    if (i >= this.source.length) {
      return "";
    }
    return this.source[i];
  }
  startsWith(text) {
    return this.source.startsWith(text, this.pos);
  }
  advance(count) {
    const n = count || 1;
    for (let i = 0; i < n; i += 1) {
      if (this.eof()) {
        return;
      }
      const ch = this.source[this.pos];
      this.pos += 1;
      if (ch === "\n") {
        this.line += 1;
        this.col = 1;
      } else {
        this.col += 1;
      }
    }
  }
  mark() {
    return { pos: this.pos, line: this.line, col: this.col };
  }
  spanFrom(mark) {
    return makeSpan(mark.pos, this.pos, mark.line, mark.col, this.line, this.col);
  }
  push(kind, text, mark, value) {
    const token = new Token(kind, text, this.spanFrom(mark), value);
    this.tokens.push(token);
    return token;
  }
  error(code, message, mark) {
    const span = this.spanFrom(mark || this.mark());
    return this.bag.error(code, message, span);
  }
  skipWhitespaceAndComments() {
    let progressed = true;
    while (progressed && !this.eof()) {
      progressed = false;
      const ch = this.peek();
      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
        this.advance();
        progressed = true;
        continue;
      }
      if (this.startsWith("//")) {
        while (!this.eof() && this.peek() !== "\n") {
          this.advance();
        }
        progressed = true;
        continue;
      }
      if (this.startsWith("/*")) {
        this.skipBlockComment();
        progressed = true;
        continue;
      }
    }
  }
  skipBlockComment() {
    const mark = this.mark();
    this.advance(2);
    let depth = 1;
    while (!this.eof() && depth > 0) {
      if (this.startsWith("/*")) {
        depth += 1;
        this.advance(2);
      } else if (this.startsWith("*/")) {
        depth -= 1;
        this.advance(2);
      } else {
        this.advance();
      }
    }
    if (depth > 0) {
      this.error(Codes.LexUnterminatedComment, "unterminated block comment", mark);
    }
  }
  isIdentStart(ch) {
    return /[A-Za-z_]/.test(ch);
  }
  isIdentPart(ch) {
    return /[A-Za-z0-9_]/.test(ch);
  }
  isDigit(ch) {
    return ch >= "0" && ch <= "9";
  }
  lexIdent(mark) {
    let text = "";
    while (!this.eof() && this.isIdentPart(this.peek())) {
      text += this.peek();
      this.advance();
    }
    if (text === "true" || text === "false") {
      return this.push("bool", text, mark, text === "true");
    }
    if (KEYWORDS.has(text)) {
      return this.push("keyword", text, mark);
    }
    return this.push("ident", text, mark);
  }
  lexNumber(mark) {
    let text = "";
    let isFloat = false;
    if (this.startsWith("0x") || this.startsWith("0X")) {
      text += this.peek();
      this.advance();
      text += this.peek();
      this.advance();
      let digits = "";
      while (!this.eof() && /[0-9a-fA-F_]/.test(this.peek())) {
        digits += this.peek();
        text += this.peek();
        this.advance();
      }
      const suffix = this.lexNumberSuffix();
      text += suffix;
      const value = parseInt(digits.replace(/_/g, ""), 16);
      return this.push("int", text, mark, value);
    }
    if (this.startsWith("0b") || this.startsWith("0B")) {
      text += this.peek();
      this.advance();
      text += this.peek();
      this.advance();
      let digits = "";
      while (!this.eof() && /[01_]/.test(this.peek())) {
        digits += this.peek();
        text += this.peek();
        this.advance();
      }
      const suffix = this.lexNumberSuffix();
      text += suffix;
      const value = parseInt(digits.replace(/_/g, ""), 2);
      return this.push("int", text, mark, value);
    }
    while (!this.eof() && (this.isDigit(this.peek()) || this.peek() === "_")) {
      text += this.peek();
      this.advance();
    }
    if (this.peek() === "." && this.isDigit(this.peek(1))) {
      isFloat = true;
      text += ".";
      this.advance();
      while (!this.eof() && (this.isDigit(this.peek()) || this.peek() === "_")) {
        text += this.peek();
        this.advance();
      }
    }
    if (this.peek() === "e" || this.peek() === "E") {
      const next = this.peek(1);
      const next2 = this.peek(2);
      if (this.isDigit(next) || ((next === "+" || next === "-") && this.isDigit(next2))) {
        isFloat = true;
        text += this.peek();
        this.advance();
        if (this.peek() === "+" || this.peek() === "-") {
          text += this.peek();
          this.advance();
        }
        while (!this.eof() && this.isDigit(this.peek())) {
          text += this.peek();
          this.advance();
        }
      }
    }
    const suffix = this.lexNumberSuffix();
    text += suffix;
    if (suffix === "f64" || suffix === "f32") {
      isFloat = true;
    }
    const numeric = text.replace(/_/g, "").replace(/(i64|i32|u64|u32|usize|isize|f64|f32)$/, "");
    const value = isFloat ? parseFloat(numeric) : parseInt(numeric, 10);
    if (Number.isNaN(value)) {
      this.error(Codes.LexBadNumber, "invalid numeric literal `" + text + "`", mark);
    }
    return this.push(isFloat ? "float" : "int", text, mark, value);
  }
  lexNumberSuffix() {
    const suffixes = ["usize", "isize", "i64", "i32", "i16", "i8", "u64", "u32", "u16", "u8", "f64", "f32"];
    for (const suffix of suffixes) {
      if (this.startsWith(suffix)) {
        const after = this.source[this.pos + suffix.length] || "";
        if (!this.isIdentPart(after)) {
          this.advance(suffix.length);
          return suffix;
        }
      }
    }
    return "";
  }
  lexString(mark) {
    this.advance();
    let value = "";
    let closed = false;
    while (!this.eof()) {
      const ch = this.peek();
      if (ch === '"') {
        this.advance();
        closed = true;
        break;
      }
      if (ch === "\n") {
        break;
      }
      if (ch === "\\") {
        this.advance();
        value += this.lexEscape(mark);
        continue;
      }
      value += ch;
      this.advance();
    }
    if (!closed) {
      this.error(Codes.LexUnterminatedString, "unterminated string literal", mark);
    }
    const text = this.source.slice(mark.pos, this.pos);
    return this.push("string", text, mark, value);
  }
  lexEscape(mark) {
    if (this.eof()) {
      return "";
    }
    const ch = this.peek();
    this.advance();
    switch (ch) {
      case "n": {
        return "\n";
      }
      case "t": {
        return "\t";
      }
      case "r": {
        return "\r";
      }
      case "0": {
        return "\0";
      }
      case "\\": {
        return "\\";
      }
      case '"': {
        return '"';
      }
      case "'": {
        return "'";
      }
      case "u": {
        if (this.peek() === "{") {
          this.advance();
          let hex = "";
          while (!this.eof() && this.peek() !== "}") {
            hex += this.peek();
            this.advance();
          }
          if (this.peek() === "}") {
            this.advance();
          }
          const code = parseInt(hex, 16);
          if (Number.isNaN(code)) {
            this.error(Codes.LexBadNumber, "invalid unicode escape", mark);
            return "";
          }
          return String.fromCodePoint(code);
        }
        return "u";
      }
      default: {
        this.error(Codes.LexUnexpected, "unknown escape sequence `\\" + ch + "`", mark);
        return ch;
      }
    }
  }
  lexCharOrLifetime(mark) {
    const next = this.peek(1);
    if (this.isIdentStart(next)) {
      let i = this.pos + 1;
      while (i < this.source.length && this.isIdentPart(this.source[i])) {
        i += 1;
      }
      const after = this.source[i] || "";
      const nameLength = i - (this.pos + 1);
      if (after === "'" && nameLength === 1) {
        this.advance();
        const ch = this.peek();
        this.advance();
        this.advance();
        return this.push("char", "'" + ch + "'", mark, ch);
      }
      if (after !== "'") {
        this.advance();
        let name = "";
        while (!this.eof() && this.isIdentPart(this.peek())) {
          name += this.peek();
          this.advance();
        }
        return this.push("lifetime", "'" + name, mark, name);
      }
    }
    if (next === "\\") {
      this.advance();
      this.advance();
      const value = this.lexEscape(mark);
      if (this.peek() === "'") {
        this.advance();
      } else {
        this.error(Codes.LexUnterminatedString, "unterminated character literal", mark);
      }
      return this.push("char", this.source.slice(mark.pos, this.pos), mark, value);
    }
    this.advance();
    const ch = this.peek();
    if (ch) {
      this.advance();
    }
    if (this.peek() === "'") {
      this.advance();
    }
    return this.push("char", this.source.slice(mark.pos, this.pos), mark, ch);
  }
  lexPunct(mark) {
    for (const text of THREE_CHAR) {
      if (this.startsWith(text)) {
        this.advance(text.length);
        return this.push("punct", text, mark);
      }
    }
    for (const text of TWO_CHAR) {
      if (this.startsWith(text)) {
        this.advance(text.length);
        return this.push("punct", text, mark);
      }
    }
    const ch = this.peek();
    if (ONE_CHAR.has(ch)) {
      this.advance();
      return this.push("punct", ch, mark);
    }
    this.advance();
    this.error(Codes.LexUnexpected, "unexpected character `" + ch + "`", mark);
    return this.push("punct", ch, mark);
  }
  tokenize() {
    while (true) {
      this.skipWhitespaceAndComments();
      const mark = this.mark();
      if (this.eof()) {
        this.push("eof", "", mark, null);
        break;
      }
      const ch = this.peek();
      if (this.isIdentStart(ch)) {
        if (ch === "r" && this.peek(1) === '"') {
          this.advance();
          this.lexString(mark);
          continue;
        }
        this.lexIdent(mark);
        continue;
      }
      if (this.isDigit(ch)) {
        this.lexNumber(mark);
        continue;
      }
      if (ch === '"') {
        this.lexString(mark);
        continue;
      }
      if (ch === "'") {
        this.lexCharOrLifetime(mark);
        continue;
      }
      this.lexPunct(mark);
    }
    return this.tokens;
  }
}
export function tokenize(source, bag) {
  const lexer = new Lexer(source, bag);
  const tokens = lexer.tokenize();
  return { tokens, diagnostics: lexer.bag };
}
export function tokenTextList(tokens) {
  return tokens.map((t) => t.kind + ":" + t.text);
}
