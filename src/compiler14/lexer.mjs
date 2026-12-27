import { PawSyntaxError } from "./errors.mjs";
const SYMBOL_CHARS = new Set([..."#&*+-./:<=>?@\\^~"]);
const ESCAPES = new Map([
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["b", "\b"],
  ["f", "\f"],
  ["v", "\v"],
  ["e", "\x1b"],
  ["s", " "],
  ["\\", "\\"],
  ["'", "'"],
  ['"', '"'],
  ["`", "`"],
]);
export class Lexer {
  constructor(source) {
    this.source = String(source);
    this.pos = 0;
    this.line = 1;
    this.column = 1;
    this.buffer = [];
  }
  error(message, line = this.line, column = this.column, offset = this.pos) {
    const lines = this.source.split("\n");
    return new PawSyntaxError(message, { line, column, offset, sourceLine: lines[line - 1] ?? "" });
  }
  peekChar(ahead = 0) {
    return this.source[this.pos + ahead] ?? "";
  }
  advanceChar() {
    const ch = this.source[this.pos] ?? "";
    this.pos++;
    if (ch === "\n") {
      this.line++;
      this.column = 1;
    } else {
      this.column++;
    }
    return ch;
  }
  skipWhitespaceAndComments() {
    for (;;) {
      const ch = this.peekChar();
      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\f") {
        this.advanceChar();
        continue;
      }
      if (ch === "%") {
        while (this.peekChar() !== "" && this.peekChar() !== "\n") this.advanceChar();
        continue;
      }
      if (ch === "/" && this.peekChar(1) === "*") {
        const startLine = this.line;
        const startColumn = this.column;
        this.advanceChar();
        this.advanceChar();
        let depth = 1;
        while (depth > 0) {
          if (this.peekChar() === "") throw this.error("Unterminated block comment", startLine, startColumn);
          if (this.peekChar() === "/" && this.peekChar(1) === "*") {
            depth++;
            this.advanceChar();
            this.advanceChar();
          } else if (this.peekChar() === "*" && this.peekChar(1) === "/") {
            depth--;
            this.advanceChar();
            this.advanceChar();
          } else {
            this.advanceChar();
          }
        }
        continue;
      }
      return;
    }
  }
  readEscape(quote) {
    const ch = this.advanceChar();
    if (ch === "") throw this.error("Unterminated quoted text");
    if (ESCAPES.has(ch)) return ESCAPES.get(ch);
    if (ch === quote) return quote;
    if (ch === "\n") return "";
    if (ch === "x") {
      let hex = "";
      while (/[0-9a-fA-F]/.test(this.peekChar())) hex += this.advanceChar();
      if (this.peekChar() === "\\") this.advanceChar();
      if (!hex) throw this.error("Invalid hexadecimal escape");
      return String.fromCodePoint(parseInt(hex, 16));
    }
    if (ch === "u") {
      let hex = "";
      if (this.peekChar() === "{") {
        this.advanceChar();
        while (this.peekChar() !== "}" && this.peekChar() !== "") hex += this.advanceChar();
        if (this.peekChar() === "}") this.advanceChar();
      } else {
        for (let i = 0; i < 4 && /[0-9a-fA-F]/.test(this.peekChar()); i++) hex += this.advanceChar();
      }
      if (!hex) throw this.error("Invalid unicode escape");
      return String.fromCodePoint(parseInt(hex, 16));
    }
    if (/[0-7]/.test(ch)) {
      let octal = ch;
      while (/[0-7]/.test(this.peekChar()) && octal.length < 3) octal += this.advanceChar();
      if (this.peekChar() === "\\") this.advanceChar();
      return String.fromCodePoint(parseInt(octal, 8));
    }
    return ch;
  }
  readQuoted(quote) {
    const startLine = this.line;
    const startColumn = this.column;
    this.advanceChar();
    let text = "";
    for (;;) {
      const ch = this.peekChar();
      if (ch === "") throw this.error(`Unterminated ${quote === "'" ? "quoted atom" : "string"}`, startLine, startColumn);
      if (ch === quote) {
        if (this.peekChar(1) === quote) {
          text += quote;
          this.advanceChar();
          this.advanceChar();
          continue;
        }
        this.advanceChar();
        return text;
      }
      if (ch === "\\") {
        this.advanceChar();
        text += this.readEscape(quote);
        continue;
      }
      text += this.advanceChar();
    }
  }
  readNumber() {
    const start = this.pos;
    if (this.peekChar() === "0" && this.peekChar(1) === "'") {
      this.advanceChar();
      this.advanceChar();
      let ch;
      if (this.peekChar() === "\\") {
        this.advanceChar();
        ch = this.readEscape("'");
      } else {
        ch = this.advanceChar();
      }
      if (!ch) throw this.error("Missing character after 0'");
      return { value: ch.codePointAt(0), text: this.source.slice(start, this.pos) };
    }
    if (this.peekChar() === "0" && /[xXbBoO]/.test(this.peekChar(1))) {
      const kind = this.peekChar(1).toLowerCase();
      this.advanceChar();
      this.advanceChar();
      let digits = "";
      const pattern = kind === "x" ? /[0-9a-fA-F_]/ : kind === "b" ? /[01_]/ : /[0-7_]/;
      while (pattern.test(this.peekChar())) digits += this.advanceChar();
      const clean = digits.replace(/_/g, "");
      if (!clean) throw this.error("Missing digits in based number");
      const base = kind === "x" ? 16 : kind === "b" ? 2 : 8;
      return { value: parseInt(clean, base), text: this.source.slice(start, this.pos) };
    }
    let text = "";
    while (/[0-9_]/.test(this.peekChar())) text += this.advanceChar();
    if (this.peekChar() === "." && /[0-9]/.test(this.peekChar(1))) {
      text += this.advanceChar();
      while (/[0-9_]/.test(this.peekChar())) text += this.advanceChar();
    }
    if (/[eE]/.test(this.peekChar())) {
      const savePos = this.pos;
      const saveColumn = this.column;
      let exp = this.advanceChar();
      if (/[+-]/.test(this.peekChar())) exp += this.advanceChar();
      if (/[0-9]/.test(this.peekChar())) {
        while (/[0-9]/.test(this.peekChar())) exp += this.advanceChar();
        text += exp;
      } else {
        this.pos = savePos;
        this.column = saveColumn;
      }
    }
    const value = Number(text.replace(/_/g, ""));
    if (Number.isNaN(value)) throw this.error(`Invalid number ${text}`);
    return { value, text };
  }
  nextTokenRaw() {
    this.skipWhitespaceAndComments();
    const line = this.line;
    const column = this.column;
    const offset = this.pos;
    const ch = this.peekChar();
    const make = (type, value, extra = {}) => ({ type, value, line, column, offset, ...extra });
    if (ch === "") return make("eof", null);
    if ("()[]{}|,".includes(ch)) {
      this.advanceChar();
      if (ch === "[" && this.peekChar() === "]") {
        this.advanceChar();
        return make("atom", "[]");
      }
      if (ch === "{" && this.peekChar() === "}") {
        this.advanceChar();
        return make("atom", "{}");
      }
      return make("punct", ch);
    }
    if (ch === ";") {
      this.advanceChar();
      return make("atom", ";", { symbolic: true });
    }
    if (ch === "!") {
      this.advanceChar();
      return make("atom", "!");
    }
    if (ch === "'") return make("atom", this.readQuoted("'"), { quoted: true });
    if (ch === '"') return make("string", this.readQuoted('"'));
    if (ch === "`") return make("string", this.readQuoted("`"));
    if (/[0-9]/.test(ch)) {
      const number = this.readNumber();
      return make("number", number.value, { text: number.text });
    }
    if (/[A-Z_]/.test(ch)) {
      let name = "";
      while (/[A-Za-z0-9_]/.test(this.peekChar())) name += this.advanceChar();
      return make("var", name);
    }
    if (/[a-z]/.test(ch)) {
      let name = "";
      while (/[A-Za-z0-9_]/.test(this.peekChar())) name += this.advanceChar();
      return make("atom", name);
    }
    if (SYMBOL_CHARS.has(ch)) {
      let name = "";
      while (SYMBOL_CHARS.has(this.peekChar())) {
        if (this.peekChar() === "/" && this.peekChar(1) === "*") break;
        name += this.advanceChar();
      }
      if (name === ".") {
        const after = this.peekChar();
        if (after === "" || /[\s%]/.test(after)) return make("punct", ".");
      }
      return make("atom", name, { symbolic: true });
    }
    throw this.error(`Unexpected character ${JSON.stringify(ch)}`, line, column, offset);
  }
  peek(ahead = 0) {
    while (this.buffer.length <= ahead) this.buffer.push(this.nextTokenRaw());
    return this.buffer[ahead];
  }
  next() {
    const token = this.peek(0);
    this.buffer.shift();
    return token;
  }
  expect(type, value) {
    const token = this.next();
    if (token.type !== type || (value !== undefined && token.value !== value)) {
      throw this.error(`Expected ${value ?? type} but found ${describeToken(token)}`, token.line, token.column, token.offset);
    }
    return token;
  }
  atEof() {
    return this.peek().type === "eof";
  }
}
export function describeToken(token) {
  if (!token || token.type === "eof") return "end of input";
  if (token.type === "var") return `variable ${token.value}`;
  if (token.type === "atom") return `atom ${token.value}`;
  if (token.type === "number") return `number ${token.value}`;
  if (token.type === "string") return `string ${JSON.stringify(token.value)}`;
  return `'${token.value}'`;
}
export function tokenize(source) {
  const lexer = new Lexer(source);
  const tokens = [];
  for (;;) {
    const token = lexer.next();
    tokens.push(token);
    if (token.type === "eof") return tokens;
  }
}
