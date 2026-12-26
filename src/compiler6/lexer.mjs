import { LexError, SourcePos } from "./errors.mjs";

export const KEYWORDS = new Set([
  "as", "break", "class", "continue", "do", "else", "false", "for", "fun",
  "if", "in", "interface", "is", "null", "object", "package", "return",
  "super", "this", "throw", "true", "try", "typealias", "typeof", "val",
  "var", "when", "while", "by", "catch", "constructor", "delegate",
  "dynamic", "field", "finally", "get", "import", "init", "param",
  "property", "receiver", "set", "setparam", "where", "actual", "abstract",
  "annotation", "companion", "const", "crossinline", "data", "enum",
  "expect", "external", "final", "infix", "inline", "inner", "internal",
  "lateinit", "noinline", "open", "operator", "out", "override", "private",
  "protected", "public", "reified", "sealed", "suspend", "tailrec",
  "vararg", "value",
]);

const OPERATORS = [
  "..<", "===", "!==", "?..", "?.", "?:", "!!", "==", "!=", "<=", ">=",
  "&&", "||", "++", "--", "+=", "-=", "*=", "/=", "%=", "->", "::", "..",
  "+", "-", "*", "/", "%", "=", "<", ">", "!", "?", ".", ",", ";", ":",
  "(", ")", "[", "]", "{", "}", "@", "#", "&", "|", "^", "~", "$",
];

export class Token {
  constructor(type, value, pos, extra = {}) {
    this.type = type;
    this.value = value;
    this.pos = pos;
    this.line = pos.line;
    this.column = pos.column;
    Object.assign(this, extra);
  }
  is(value) {
    return this.value === value && (this.type === "op" || this.type === "keyword");
  }
  describe() {
    if (this.type === "eof") return "end of file";
    if (this.type === "newline") return "newline";
    if (this.type === "string") return "string literal";
    return `'${this.value}'`;
  }
  toString() {
    return `${this.type}(${this.value})@${this.line}:${this.column}`;
  }
}

function isDigit(c) {
  return c >= "0" && c <= "9";
}
function isHex(c) {
  return isDigit(c) || (c >= "a" && c <= "f") || (c >= "A" && c <= "F");
}
function isIdentStart(c) {
  return /[A-Za-z_]/.test(c) || c.charCodeAt(0) > 127;
}
function isIdentPart(c) {
  return /[A-Za-z0-9_]/.test(c) || c.charCodeAt(0) > 127;
}

export class Lexer {
  constructor(source, file = "<input>") {
    this.source = String(source);
    this.file = file;
    this.i = 0;
    this.line = 1;
    this.column = 1;
    this.tokens = [];
  }
  pos() {
    return new SourcePos(this.line, this.column, this.i, this.file);
  }
  peek(k = 0) {
    return this.source[this.i + k] ?? "";
  }
  startsWith(s) {
    return this.source.startsWith(s, this.i);
  }
  advance(n = 1) {
    for (let k = 0; k < n; k++) {
      const c = this.source[this.i];
      this.i++;
      if (c === "\n") {
        this.line++;
        this.column = 1;
      } else {
        this.column++;
      }
    }
  }
  error(message, pos = this.pos()) {
    throw new LexError(message, pos);
  }
  push(type, value, pos, extra) {
    const tok = new Token(type, value, pos, extra);
    this.tokens.push(tok);
    return tok;
  }
  tokenize() {
    while (this.i < this.source.length) {
      const c = this.peek();
      const start = this.pos();
      if (c === " " || c === "\t" || c === "\r" || c === "\f") {
        this.advance();
        continue;
      }
      if (c === "\n") {
        this.advance();
        this.push("newline", "\n", start);
        continue;
      }
      if (this.startsWith("//")) {
        this.skipLineComment();
        continue;
      }
      if (this.startsWith("/*")) {
        this.skipBlockComment();
        continue;
      }
      if (c === '"') {
        this.lexString();
        continue;
      }
      if (c === "'") {
        this.lexChar();
        continue;
      }
      if (isDigit(c)) {
        this.lexNumber();
        continue;
      }
      if (c === "`") {
        this.lexBacktickIdent();
        continue;
      }
      if (isIdentStart(c)) {
        this.lexIdent();
        continue;
      }
      if (this.lexOperator()) continue;
      this.error(`Unexpected character '${c}'`, start);
    }
    this.push("eof", "", this.pos());
    return this.tokens;
  }
  skipLineComment() {
    while (this.i < this.source.length && this.peek() !== "\n") this.advance();
  }
  skipBlockComment() {
    const start = this.pos();
    let depth = 0;
    let sawNewline = false;
    while (this.i < this.source.length) {
      if (this.startsWith("/*")) {
        depth++;
        this.advance(2);
      } else if (this.startsWith("*/")) {
        depth--;
        this.advance(2);
        if (depth === 0) break;
      } else {
        if (this.peek() === "\n") sawNewline = true;
        this.advance();
      }
    }
    if (depth !== 0) this.error("Unterminated block comment", start);
    if (sawNewline) this.push("newline", "\n", start);
  }
  lexIdent() {
    const start = this.pos();
    let text = "";
    while (this.i < this.source.length && isIdentPart(this.peek())) {
      text += this.peek();
      this.advance();
    }
    if (KEYWORDS.has(text)) this.push("keyword", text, start);
    else this.push("ident", text, start);
  }
  lexBacktickIdent() {
    const start = this.pos();
    this.advance();
    let text = "";
    while (this.i < this.source.length && this.peek() !== "`" && this.peek() !== "\n") {
      text += this.peek();
      this.advance();
    }
    if (this.peek() !== "`") this.error("Unterminated backtick identifier", start);
    this.advance();
    if (text.length === 0) this.error("Empty backtick identifier", start);
    this.push("ident", text, start);
  }
  lexNumber() {
    const start = this.pos();
    let text = "";
    let isDouble = false;
    let isLong = false;
    if (this.startsWith("0x") || this.startsWith("0X")) {
      text += this.peek(); this.advance();
      text += this.peek(); this.advance();
      let digits = "";
      while (isHex(this.peek()) || this.peek() === "_") {
        if (this.peek() !== "_") digits += this.peek();
        text += this.peek();
        this.advance();
      }
      if (!digits) this.error("Invalid hexadecimal literal", start);
      if (this.peek() === "L" || this.peek() === "l") { isLong = true; this.advance(); }
      this.push("int", parseInt(digits, 16), start, { raw: text, isLong });
      return;
    }
    if (this.startsWith("0b") || this.startsWith("0B")) {
      this.advance(2);
      let digits = "";
      while (this.peek() === "0" || this.peek() === "1" || this.peek() === "_") {
        if (this.peek() !== "_") digits += this.peek();
        this.advance();
      }
      if (!digits) this.error("Invalid binary literal", start);
      if (this.peek() === "L" || this.peek() === "l") { isLong = true; this.advance(); }
      this.push("int", parseInt(digits, 2), start, { raw: digits, isLong });
      return;
    }
    while (isDigit(this.peek()) || this.peek() === "_") {
      if (this.peek() !== "_") text += this.peek();
      this.advance();
    }
    if (this.peek() === "." && isDigit(this.peek(1))) {
      isDouble = true;
      text += ".";
      this.advance();
      while (isDigit(this.peek()) || this.peek() === "_") {
        if (this.peek() !== "_") text += this.peek();
        this.advance();
      }
    }
    if (this.peek() === "e" || this.peek() === "E") {
      const saveI = this.i;
      const saveCol = this.column;
      let exp = this.peek();
      this.advance();
      if (this.peek() === "+" || this.peek() === "-") {
        exp += this.peek();
        this.advance();
      }
      if (isDigit(this.peek())) {
        isDouble = true;
        text += exp;
        while (isDigit(this.peek()) || this.peek() === "_") {
          if (this.peek() !== "_") text += this.peek();
          this.advance();
        }
      } else {
        this.i = saveI;
        this.column = saveCol;
      }
    }
    if (this.peek() === "f" || this.peek() === "F") {
      isDouble = true;
      this.advance();
    } else if (this.peek() === "L" || this.peek() === "l") {
      isLong = true;
      this.advance();
    }
    if (isIdentStart(this.peek())) {
      this.error(`Invalid numeric literal near '${text}${this.peek()}'`, start);
    }
    if (isDouble) this.push("double", parseFloat(text), start, { raw: text });
    else this.push("int", parseInt(text, 10), start, { raw: text, isLong });
  }
  readEscape(start) {
    const c = this.peek();
    this.advance();
    switch (c) {
      case "n": return "\n";
      case "t": return "\t";
      case "r": return "\r";
      case "b": return "\b";
      case "\\": return "\\";
      case '"': return '"';
      case "'": return "'";
      case "$": return "$";
      case "0": return "\0";
      case "u": {
        let hex = "";
        for (let k = 0; k < 4; k++) {
          if (!isHex(this.peek())) this.error("Invalid unicode escape", start);
          hex += this.peek();
          this.advance();
        }
        return String.fromCharCode(parseInt(hex, 16));
      }
      default:
        this.error(`Unknown escape sequence '\\${c}'`, start);
        return c;
    }
  }
  lexChar() {
    const start = this.pos();
    this.advance();
    if (this.peek() === "\n" || this.peek() === "") this.error("Unterminated character literal", start);
    let value;
    if (this.peek() === "\\") {
      this.advance();
      value = this.readEscape(start);
    } else {
      value = this.peek();
      this.advance();
    }
    if (this.peek() !== "'") this.error("Character literal must contain exactly one character", start);
    this.advance();
    this.push("char", value, start);
  }
  lexString() {
    const start = this.pos();
    const triple = this.startsWith('"""');
    if (triple) this.advance(3);
    else this.advance();
    const parts = [];
    let text = "";
    const flush = () => {
      if (text.length > 0) parts.push({ kind: "text", value: text });
      text = "";
    };
    while (this.i < this.source.length) {
      if (triple && this.startsWith('"""')) {
        this.advance(3);
        flush();
        this.push("string", parts, start, { raw: triple });
        return;
      }
      const c = this.peek();
      if (!triple && c === '"') {
        this.advance();
        flush();
        this.push("string", parts, start, { raw: false });
        return;
      }
      if (!triple && c === "\n") this.error("Unterminated string literal", start);
      if (!triple && c === "\\") {
        this.advance();
        text += this.readEscape(start);
        continue;
      }
      if (c === "$" && this.peek(1) === "{") {
        flush();
        const exprPos = this.pos();
        this.advance(2);
        const exprSource = this.readTemplateExpr(start);
        parts.push({ kind: "expr", source: exprSource, pos: exprPos });
        continue;
      }
      if (c === "$" && isIdentStart(this.peek(1))) {
        flush();
        const namePos = this.pos();
        this.advance();
        let name = "";
        while (isIdentPart(this.peek())) {
          name += this.peek();
          this.advance();
        }
        parts.push({ kind: "name", name, pos: namePos });
        continue;
      }
      text += c;
      this.advance();
    }
    this.error("Unterminated string literal", start);
  }
  readTemplateExpr(stringStart) {
    let depth = 1;
    let out = "";
    while (this.i < this.source.length) {
      const c = this.peek();
      if (c === '"') {
        out += c;
        this.advance();
        while (this.i < this.source.length && this.peek() !== '"') {
          if (this.peek() === "\\") {
            out += this.peek(); this.advance();
            if (this.i < this.source.length) { out += this.peek(); this.advance(); }
          } else if (this.peek() === "$" && this.peek(1) === "{") {
            out += "${";
            this.advance(2);
            out += this.readTemplateExpr(stringStart);
            out += "}";
          } else {
            out += this.peek();
            this.advance();
          }
        }
        if (this.peek() === '"') { out += '"'; this.advance(); }
        continue;
      }
      if (c === "'") {
        out += c;
        this.advance();
        while (this.i < this.source.length && this.peek() !== "'") {
          if (this.peek() === "\\") { out += this.peek(); this.advance(); }
          if (this.i < this.source.length) { out += this.peek(); this.advance(); }
        }
        if (this.peek() === "'") { out += "'"; this.advance(); }
        continue;
      }
      if (c === "{") {
        depth++;
        out += c;
        this.advance();
        continue;
      }
      if (c === "}") {
        depth--;
        this.advance();
        if (depth === 0) return out;
        out += c;
        continue;
      }
      out += c;
      this.advance();
    }
    this.error("Unterminated string template expression", stringStart);
    return out;
  }
  lexOperator() {
    const start = this.pos();
    for (const op of OPERATORS) {
      if (this.startsWith(op)) {
        if (op === "?.." ) continue;
        this.advance(op.length);
        this.push("op", op, start);
        return true;
      }
    }
    return false;
  }
}

export function tokenize(source, file = "<input>") {
  return new Lexer(source, file).tokenize();
}

export function stripNewlines(tokens) {
  return tokens.filter((t) => t.type !== "newline");
}
