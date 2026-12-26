export const KEYWORDS = new Set([
  "package", "import", "func", "var", "const", "type", "struct", "interface",
  "map", "chan", "go", "defer", "select", "case", "default", "switch",
  "if", "else", "for", "range", "return", "break", "continue", "fallthrough",
  "goto", "nil", "true", "false",
]);
export class PawSyntaxError extends Error {
  constructor(message, line, col) {
    super(`${message} at ${line}:${col}`);
    this.name = "PawSyntaxError";
    this.line = line;
    this.col = col;
    this.rawMessage = message;
  }
}
const MULTI_OPS = [
  "<-", ":=", "==", "!=", "<=", ">=", "&&", "||", "++", "--",
  "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<", ">>",
  "&^", "...", "<<=", ">>=",
];
const SINGLE_OPS = new Set("+-*/%<>=!&|^~(){}[],;.:".split(""));
function isDigit(c) {
  return c >= "0" && c <= "9";
}
function isHex(c) {
  return isDigit(c) || (c >= "a" && c <= "f") || (c >= "A" && c <= "F");
}
function isAlpha(c) {
  return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_" || c === "$";
}
function isAlnum(c) {
  return isAlpha(c) || isDigit(c);
}
const ESCAPES = {
  n: "\n", t: "\t", r: "\r", "\\": "\\", '"': '"', "'": "'",
  "0": "\0", a: "\x07", b: "\b", f: "\f", v: "\v",
};
export function decodeEscape(src, i, line, col) {
  const c = src[i + 1];
  if (c === undefined) throw new PawSyntaxError("unterminated escape", line, col);
  if (Object.hasOwn(ESCAPES, c)) return { value: ESCAPES[c], next: i + 2 };
  if (c === "x") {
    const hex = src.slice(i + 2, i + 4);
    if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new PawSyntaxError("bad \\x escape", line, col);
    return { value: String.fromCharCode(parseInt(hex, 16)), next: i + 4 };
  }
  if (c === "u") {
    const hex = src.slice(i + 2, i + 6);
    if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new PawSyntaxError("bad \\u escape", line, col);
    return { value: String.fromCharCode(parseInt(hex, 16)), next: i + 6 };
  }
  if (c === "U") {
    const hex = src.slice(i + 2, i + 10);
    if (!/^[0-9a-fA-F]{8}$/.test(hex)) throw new PawSyntaxError("bad \\U escape", line, col);
    return { value: String.fromCodePoint(parseInt(hex, 16)), next: i + 10 };
  }
  throw new PawSyntaxError(`unknown escape \\${c}`, line, col);
}
export class Token {
  constructor(kind, value, line, col, raw = value) {
    this.kind = kind;
    this.value = value;
    this.line = line;
    this.col = col;
    this.raw = raw;
  }
  is(value) {
    return this.value === value;
  }
  describe() {
    if (this.kind === "eof") return "end of file";
    return `${this.kind} ${JSON.stringify(this.raw)}`;
  }
  toString() {
    return `${this.line}:${this.col} ${this.kind} ${JSON.stringify(this.raw)}`;
  }
}
export class Lexer {
  constructor(source) {
    this.src = String(source);
    this.i = 0;
    this.line = 1;
    this.col = 1;
    this.tokens = [];
  }
  peekChar(off = 0) {
    return this.src[this.i + off] ?? "";
  }
  advanceChar() {
    const c = this.src[this.i++];
    if (c === "\n") {
      this.line++;
      this.col = 1;
    } else {
      this.col++;
    }
    return c;
  }
  error(message, line = this.line, col = this.col) {
    throw new PawSyntaxError(message, line, col);
  }
  push(kind, value, line, col, raw) {
    const tok = new Token(kind, value, line, col, raw);
    this.tokens.push(tok);
    return tok;
  }
  skipWhitespaceAndComments() {
    for (;;) {
      const c = this.peekChar();
      if (c === " " || c === "\t" || c === "\r" || c === "\n") {
        this.advanceChar();
        continue;
      }
      if (c === "/" && this.peekChar(1) === "/") {
        while (this.peekChar() && this.peekChar() !== "\n") this.advanceChar();
        continue;
      }
      if (c === "/" && this.peekChar(1) === "*") {
        const line = this.line;
        const col = this.col;
        this.advanceChar();
        this.advanceChar();
        let closed = false;
        while (this.peekChar()) {
          if (this.peekChar() === "*" && this.peekChar(1) === "/") {
            this.advanceChar();
            this.advanceChar();
            closed = true;
            break;
          }
          this.advanceChar();
        }
        if (!closed) this.error("unterminated block comment", line, col);
        continue;
      }
      return;
    }
  }
  readIdent() {
    const line = this.line;
    const col = this.col;
    const start = this.i;
    while (isAlnum(this.peekChar())) this.advanceChar();
    const word = this.src.slice(start, this.i);
    if (word === "true" || word === "false") return this.push("bool", word === "true", line, col, word);
    if (word === "nil") return this.push("nil", null, line, col, word);
    if (KEYWORDS.has(word)) return this.push("keyword", word, line, col, word);
    return this.push("ident", word, line, col, word);
  }
  readNumber() {
    const line = this.line;
    const col = this.col;
    const start = this.i;
    let isFloat = false;
    if (this.peekChar() === "0" && (this.peekChar(1) === "x" || this.peekChar(1) === "X")) {
      this.advanceChar();
      this.advanceChar();
      if (!isHex(this.peekChar())) this.error("bad hex literal", line, col);
      while (isHex(this.peekChar()) || this.peekChar() === "_") this.advanceChar();
      const raw = this.src.slice(start, this.i);
      return this.push("int", parseInt(raw.replaceAll("_", ""), 16), line, col, raw);
    }
    if (this.peekChar() === "0" && (this.peekChar(1) === "b" || this.peekChar(1) === "B")) {
      this.advanceChar();
      this.advanceChar();
      while (this.peekChar() === "0" || this.peekChar() === "1" || this.peekChar() === "_") this.advanceChar();
      const raw = this.src.slice(start, this.i);
      return this.push("int", parseInt(raw.slice(2).replaceAll("_", ""), 2), line, col, raw);
    }
    if (this.peekChar() === "0" && (this.peekChar(1) === "o" || this.peekChar(1) === "O")) {
      this.advanceChar();
      this.advanceChar();
      while ((this.peekChar() >= "0" && this.peekChar() <= "7") || this.peekChar() === "_") this.advanceChar();
      const raw = this.src.slice(start, this.i);
      return this.push("int", parseInt(raw.slice(2).replaceAll("_", ""), 8), line, col, raw);
    }
    while (isDigit(this.peekChar()) || this.peekChar() === "_") this.advanceChar();
    if (this.peekChar() === "." && isDigit(this.peekChar(1))) {
      isFloat = true;
      this.advanceChar();
      while (isDigit(this.peekChar()) || this.peekChar() === "_") this.advanceChar();
    }
    if (this.peekChar() === "e" || this.peekChar() === "E") {
      let j = 1;
      if (this.peekChar(j) === "+" || this.peekChar(j) === "-") j++;
      if (isDigit(this.peekChar(j))) {
        isFloat = true;
        for (let k = 0; k < j; k++) this.advanceChar();
        while (isDigit(this.peekChar())) this.advanceChar();
      }
    }
    if (this.peekChar() === "i") this.error("complex literals are not supported", line, col);
    const raw = this.src.slice(start, this.i);
    const clean = raw.replaceAll("_", "");
    if (isFloat) return this.push("float", parseFloat(clean), line, col, raw);
    return this.push("int", parseInt(clean, 10), line, col, raw);
  }
  readString() {
    const line = this.line;
    const col = this.col;
    const start = this.i;
    this.advanceChar();
    let out = "";
    for (;;) {
      const c = this.peekChar();
      if (!c || c === "\n") this.error("unterminated string", line, col);
      if (c === '"') {
        this.advanceChar();
        break;
      }
      if (c === "\\") {
        const decoded = decodeEscape(this.src, this.i, this.line, this.col);
        out += decoded.value;
        while (this.i < decoded.next) this.advanceChar();
        continue;
      }
      out += this.advanceChar();
    }
    return this.push("string", out, line, col, this.src.slice(start, this.i));
  }
  readRawString() {
    const line = this.line;
    const col = this.col;
    const start = this.i;
    this.advanceChar();
    let out = "";
    for (;;) {
      const c = this.peekChar();
      if (!c) this.error("unterminated raw string", line, col);
      if (c === "`") {
        this.advanceChar();
        break;
      }
      out += this.advanceChar();
    }
    return this.push("string", out.replaceAll("\r", ""), line, col, this.src.slice(start, this.i));
  }
  readRune() {
    const line = this.line;
    const col = this.col;
    const start = this.i;
    this.advanceChar();
    let value;
    if (this.peekChar() === "\\") {
      const decoded = decodeEscape(this.src, this.i, this.line, this.col);
      value = decoded.value;
      while (this.i < decoded.next) this.advanceChar();
    } else {
      if (!this.peekChar() || this.peekChar() === "\n") this.error("unterminated rune", line, col);
      value = this.advanceChar();
    }
    if (this.peekChar() !== "'") this.error("rune literal must hold one character", line, col);
    this.advanceChar();
    return this.push("int", value.codePointAt(0), line, col, this.src.slice(start, this.i));
  }
  readOperator() {
    const line = this.line;
    const col = this.col;
    for (const op of MULTI_OPS) {
      if (this.src.startsWith(op, this.i)) {
        for (let k = 0; k < op.length; k++) this.advanceChar();
        return this.push("op", op, line, col, op);
      }
    }
    const c = this.peekChar();
    if (SINGLE_OPS.has(c)) {
      this.advanceChar();
      return this.push("op", c, line, col, c);
    }
    this.error(`unexpected character ${JSON.stringify(c)}`);
  }
  tokenize() {
    for (;;) {
      this.skipWhitespaceAndComments();
      const c = this.peekChar();
      if (!c) {
        this.push("eof", "", this.line, this.col, "");
        return this.tokens;
      }
      if (isAlpha(c)) this.readIdent();
      else if (isDigit(c)) this.readNumber();
      else if (c === '"') this.readString();
      else if (c === "`") this.readRawString();
      else if (c === "'") this.readRune();
      else this.readOperator();
    }
  }
}
export function lex(source) {
  return new Lexer(source).tokenize();
}
export function tokenStreamToString(tokens) {
  return tokens.map((t) => t.toString()).join("\n");
}
export function isKeyword(tok, word) {
  return tok.kind === "keyword" && tok.value === word;
}
export function stripEof(tokens) {
  return tokens.filter((t) => t.kind !== "eof");
}
export function countTokens(source) {
  return stripEof(lex(source)).length;
}
export function firstToken(source) {
  return lex(source)[0];
}
export function identifiersIn(source) {
  const seen = new Set();
  for (const tok of lex(source)) if (tok.kind === "ident") seen.add(tok.value);
  return [...seen];
}
export function keywordsIn(source) {
  const seen = new Set();
  for (const tok of lex(source)) if (tok.kind === "keyword") seen.add(tok.value);
  return [...seen];
}
export function stringLiteralsIn(source) {
  return lex(source).filter((t) => t.kind === "string").map((t) => t.value);
}
export function validateLexable(source) {
  try {
    lex(source);
    return { ok: true, errors: [] };
  } catch (err) {
    return { ok: false, errors: [err.message] };
  }
}
