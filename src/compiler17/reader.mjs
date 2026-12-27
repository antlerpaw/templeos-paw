// S-expression reader: lists, dotted pairs, vectors, bytevectors, strings,
// characters, numbers (radix/exactness prefixes, rationals, complex),
// quote syntax, datum comments, nested block comments, bar symbols and
// shared-structure labels (#n= / #n#).
import {
  Sym, intern, Pair, NIL, Vector, Bytevector, SchemeString, charOf,
  SchemeError, EOF_OBJ, list,
} from "./values.mjs";
import { parseNumberToken, looksNumeric } from "./numbers.mjs";
export class ReaderError extends SchemeError {
  constructor(message, line, col) {
    super(`${message} (line ${line}, column ${col})`, []);
    this.line = line;
    this.col = col;
    this.kind = "read";
  }
}
const CHAR_NAME_MAP = new Map([
  ["space", " "], ["newline", "\n"], ["tab", "\t"], ["return", "\r"],
  ["alarm", "\x07"], ["backspace", "\b"], ["delete", "\x7f"],
  ["escape", "\x1b"], ["null", "\0"],
]);
const DELIMITERS = new Set([" ", "\t", "\n", "\r", "(", ")", "[", "]", "{", "}", '"', ";", "|"]);
export class Reader {
  constructor(text) {
    this.text = text;
    this.pos = 0;
    this.line = 1;
    this.col = 1;
    this.labels = new Map();
  }
  eof() {
    return this.pos >= this.text.length;
  }
  peek(offset = 0) {
    return this.text[this.pos + offset];
  }
  advance() {
    const ch = this.text[this.pos++];
    if (ch === "\n") {
      this.line++;
      this.col = 1;
    } else {
      this.col++;
    }
    return ch;
  }
  error(message) {
    throw new ReaderError(message, this.line, this.col);
  }
  skipWhitespaceAndComments() {
    for (;;) {
      while (!this.eof() && /\s/.test(this.peek())) {
        this.advance();
      }
      if (this.peek() === ";") {
        while (!this.eof() && this.peek() !== "\n") {
          this.advance();
        }
        continue;
      }
      if (this.peek() === "#" && this.peek(1) === "|") {
        this.advance();
        this.advance();
        let depth = 1;
        while (depth > 0) {
          if (this.eof()) {
            this.error("unterminated block comment");
          }
          if (this.peek() === "#" && this.peek(1) === "|") {
            depth++;
            this.advance();
            this.advance();
          } else if (this.peek() === "|" && this.peek(1) === "#") {
            depth--;
            this.advance();
            this.advance();
          } else {
            this.advance();
          }
        }
        continue;
      }
      if (this.peek() === "#" && this.peek(1) === ";") {
        this.advance();
        this.advance();
        this.skipWhitespaceAndComments();
        const skipped = this.readDatum();
        if (skipped === EOF_OBJ) {
          this.error("datum comment with no datum");
        }
        continue;
      }
      return;
    }
  }
  readAll() {
    const out = [];
    for (;;) {
      const datum = this.readDatum();
      if (datum === EOF_OBJ) {
        return out;
      }
      out.push(datum);
    }
  }
  readDatum() {
    this.skipWhitespaceAndComments();
    if (this.eof()) {
      return EOF_OBJ;
    }
    const ch = this.peek();
    if (ch === "(" || ch === "[") {
      return this.readList(ch === "(" ? ")" : "]");
    }
    if (ch === ")" || ch === "]") {
      this.error(`unexpected ${ch}`);
    }
    if (ch === "'") {
      this.advance();
      return list(intern("quote"), this.readRequired("quote"));
    }
    if (ch === "`") {
      this.advance();
      return list(intern("quasiquote"), this.readRequired("quasiquote"));
    }
    if (ch === ",") {
      this.advance();
      if (this.peek() === "@") {
        this.advance();
        return list(intern("unquote-splicing"), this.readRequired("unquote-splicing"));
      }
      return list(intern("unquote"), this.readRequired("unquote"));
    }
    if (ch === '"') {
      return this.readString();
    }
    if (ch === "#") {
      return this.readHash();
    }
    return this.readAtom();
  }
  readRequired(what) {
    const datum = this.readDatum();
    if (datum === EOF_OBJ) {
      this.error(`missing datum after ${what}`);
    }
    return datum;
  }
  readList(close) {
    this.advance();
    const items = [];
    let tail = NIL;
    for (;;) {
      this.skipWhitespaceAndComments();
      if (this.eof()) {
        this.error("unterminated list");
      }
      if (this.peek() === close) {
        this.advance();
        break;
      }
      if (this.peek() === "." && this.isDelimiterAt(1)) {
        this.advance();
        if (items.length === 0) {
          this.error("dot before any list element");
        }
        tail = this.readRequired("dot");
        this.skipWhitespaceAndComments();
        if (this.peek() !== close) {
          this.error("expected closing paren after dotted tail");
        }
        this.advance();
        break;
      }
      items.push(this.readDatum());
    }
    let out = tail;
    for (let i = items.length - 1; i >= 0; i--) {
      out = new Pair(items[i], out);
    }
    return out;
  }
  isDelimiterAt(offset) {
    const ch = this.peek(offset);
    return ch === undefined || DELIMITERS.has(ch);
  }
  readString() {
    this.advance();
    let out = "";
    for (;;) {
      if (this.eof()) {
        this.error("unterminated string");
      }
      const ch = this.advance();
      if (ch === '"') {
        return new SchemeString(out);
      }
      if (ch === "\\") {
        out += this.readEscape("string");
      } else {
        out += ch;
      }
    }
  }
  readEscape(context) {
    if (this.eof()) {
      this.error(`unterminated escape in ${context}`);
    }
    const ch = this.advance();
    switch (ch) {
      case "n": return "\n";
      case "t": return "\t";
      case "r": return "\r";
      case "a": return "\x07";
      case "b": return "\b";
      case '"': return '"';
      case "\\": return "\\";
      case "|": return "|";
      case "\n": {
        while (!this.eof() && (this.peek() === " " || this.peek() === "\t")) {
          this.advance();
        }
        return "";
      }
      case "x": {
        let hex = "";
        while (!this.eof() && this.peek() !== ";") {
          hex += this.advance();
          if (hex.length > 6) {
            this.error("hex escape too long");
          }
        }
        if (this.eof()) {
          this.error("unterminated hex escape");
        }
        this.advance();
        const cp = parseInt(hex, 16);
        if (Number.isNaN(cp) || cp > 0x10ffff) {
          this.error(`bad hex escape: ${hex}`);
        }
        return String.fromCodePoint(cp);
      }
      default:
        this.error(`unknown escape \\${ch} in ${context}`);
        return "";
    }
  }
  readHash() {
    const startLine = this.line;
    const startCol = this.col;
    this.advance();
    const ch = this.peek();
    if (ch === "(") {
      const inner = this.readList(")");
      const items = [];
      let cur = inner;
      while (cur instanceof Pair) {
        items.push(cur.car);
        cur = cur.cdr;
      }
      if (cur !== NIL) {
        this.error("dotted vector literal");
      }
      return new Vector(items);
    }
    if (ch === "\\") {
      this.advance();
      return this.readChar();
    }
    if (ch === "'" || ch === "`" || ch === ",") {
      this.error("syntax quote not supported");
    }
    const token = this.readTokenText();
    const lower = token.toLowerCase();
    if (lower === "t" || lower === "true") return true;
    if (lower === "f" || lower === "false") return false;
    if (lower === "void") return intern("#<void>");
    if (lower === "u8") {
      this.skipWhitespaceAndComments();
      if (this.peek() !== "(") {
        this.error("#u8 must be followed by (");
      }
      const inner = this.readList(")");
      const bytes = [];
      let cur = inner;
      while (cur instanceof Pair) {
        const b = cur.car;
        if (typeof b !== "number" || !Number.isInteger(b) || b < 0 || b > 255) {
          this.error("bytevector literal element out of range");
        }
        bytes.push(b);
        cur = cur.cdr;
      }
      return new Bytevector(bytes);
    }
    const labelDef = /^(\d+)=$/.exec(token);
    if (labelDef !== null) {
      return this.readLabelled(Number(labelDef[1]));
    }
    const labelRef = /^(\d+)#$/.exec(token);
    if (labelRef !== null) {
      const target = this.labels.get(Number(labelRef[1]));
      if (target === undefined) {
        throw new ReaderError(`unknown datum label #${labelRef[1]}#`, startLine, startCol);
      }
      return target;
    }
    const number = parseNumberToken(`#${token}`);
    if (number !== null) {
      return number;
    }
    throw new ReaderError(`unknown # syntax: #${token}`, startLine, startCol);
  }
  readLabelled(label) {
    const placeholder = new Pair(null, NIL);
    this.labels.set(label, placeholder);
    const datum = this.readRequired("datum label");
    if (datum instanceof Pair) {
      placeholder.car = datum.car;
      placeholder.cdr = datum.cdr;
      return placeholder;
    }
    if (datum instanceof Vector) {
      const vec = new Vector(datum.items);
      this.labels.set(label, vec);
      return vec;
    }
    this.labels.set(label, datum);
    return datum;
  }
  readChar() {
    if (this.eof()) {
      this.error("missing character after #\\");
    }
    const first = this.advance();
    if (/[A-Za-z]/.test(first)) {
      let name = first;
      while (!this.eof() && /[A-Za-z0-9]/.test(this.peek())) {
        name += this.advance();
      }
      if (name.length === 1) {
        return charOf(name);
      }
      const lower = name.toLowerCase();
      if (CHAR_NAME_MAP.has(lower)) {
        return charOf(CHAR_NAME_MAP.get(lower));
      }
      if (/^x[0-9a-fA-F]+$/.test(name)) {
        return charOf(String.fromCodePoint(parseInt(name.slice(1), 16)));
      }
      this.error(`unknown character name: #\\${name}`);
    }
    return charOf(first);
  }
  readTokenText() {
    let out = "";
    while (!this.eof()) {
      const ch = this.peek();
      if (ch === "|") {
        out += this.readBarSymbol();
        continue;
      }
      if (DELIMITERS.has(ch)) {
        break;
      }
      out += this.advance();
    }
    return out;
  }
  readBarSymbol() {
    this.advance();
    let out = "";
    for (;;) {
      if (this.eof()) {
        this.error("unterminated |symbol|");
      }
      const ch = this.advance();
      if (ch === "|") {
        return out;
      }
      if (ch === "\\") {
        out += this.readEscape("symbol");
      } else {
        out += ch;
      }
    }
  }
  readAtom() {
    if (this.peek() === "|") {
      const name = this.readBarSymbol();
      const rest = this.readTokenText();
      return intern(name + rest);
    }
    const token = this.readTokenText();
    if (token === "") {
      this.error(`unexpected character: ${this.peek()}`);
    }
    if (token === ".") {
      this.error("unexpected dot");
    }
    const number = parseNumberToken(token);
    if (number !== null) {
      return number;
    }
    if (looksNumeric(token)) {
      this.error(`bad number literal: ${token}`);
    }
    return intern(token);
  }
}
export function parseAll(text) {
  return new Reader(text).readAll();
}
export function parseOne(text) {
  const reader = new Reader(text);
  const datum = reader.readDatum();
  if (datum === EOF_OBJ) {
    throw new ReaderError("empty input", 1, 1);
  }
  return datum;
}
export function tryParseOne(text) {
  try {
    return { ok: true, datum: parseOne(text) };
  } catch (err) {
    return { ok: false, error: err };
  }
}
export function isCompleteInput(text) {
  let depth = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === ";") {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    }
    if (ch === '"') {
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\") i++;
        i++;
      }
      i++;
      continue;
    }
    if (ch === "#" && text[i + 1] === "\\") {
      i += 3;
      continue;
    }
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (depth < 0) return true;
    i++;
  }
  return depth <= 0;
}
