import { NIL, Pair, Rational, PawLispError, LispVector, LispChar, sym, keyword, rational } from "./values.mjs";
export class Reader {
  constructor(source, options = {}) {
    this.source = String(source);
    this.pos = 0;
    this.line = 1;
    this.column = 1;
    this.filename = options.filename ?? "<pawlisp>";
  }
  eof() {
    return this.pos >= this.source.length;
  }
  peek(offset = 0) {
    return this.source[this.pos + offset] ?? "";
  }
  advance() {
    const ch = this.source[this.pos++];
    if (ch === "\n") {
      this.line++;
      this.column = 1;
    } else this.column++;
    return ch;
  }
  error(message) {
    return new PawLispError(`${message} in ${this.filename}`, {
      type: "reader-error",
      line: this.line,
      column: this.column,
      source: this.source.slice(Math.max(0, this.pos - 20), this.pos + 20),
    });
  }
  skipWhitespaceAndComments() {
    for (;;) {
      while (!this.eof() && /\s/.test(this.peek())) this.advance();
      if (this.peek() === ";") {
        while (!this.eof() && this.peek() !== "\n") this.advance();
        continue;
      }
      if (this.peek() === "#" && this.peek(1) === "|") {
        this.advance();
        this.advance();
        let depth = 1;
        while (!this.eof() && depth > 0) {
          if (this.peek() === "#" && this.peek(1) === "|") {
            depth++;
            this.advance();
            this.advance();
          } else if (this.peek() === "|" && this.peek(1) === "#") {
            depth--;
            this.advance();
            this.advance();
          } else this.advance();
        }
        if (depth > 0) throw this.error("unterminated block comment");
        continue;
      }
      if (this.peek() === "#" && this.peek(1) === ";") {
        this.advance();
        this.advance();
        this.skipWhitespaceAndComments();
        this.readDatum();
        continue;
      }
      break;
    }
  }
  readAll() {
    const forms = [];
    for (;;) {
      this.skipWhitespaceAndComments();
      if (this.eof()) break;
      forms.push(this.readDatum());
    }
    return forms;
  }
  readOne() {
    this.skipWhitespaceAndComments();
    if (this.eof()) throw this.error("unexpected end of input");
    const form = this.readDatum();
    return form;
  }
  readDatum() {
    this.skipWhitespaceAndComments();
    if (this.eof()) throw this.error("unexpected end of input");
    const ch = this.peek();
    if (ch === "(") return this.readList(")");
    if (ch === "[") return this.readList("]");
    if (ch === "{") return this.readList("}");
    if (ch === ")" || ch === "]" || ch === "}") throw this.error(`unexpected ${ch}`);
    if (ch === "'") {
      this.advance();
      return list2(sym("quote"), this.readDatum());
    }
    if (ch === "`") {
      this.advance();
      return list2(sym("quasiquote"), this.readDatum());
    }
    if (ch === ",") {
      this.advance();
      if (this.peek() === "@") {
        this.advance();
        return list2(sym("unquote-splicing"), this.readDatum());
      }
      return list2(sym("unquote"), this.readDatum());
    }
    if (ch === '"') return this.readString();
    if (ch === "#") return this.readDispatch();
    if (ch === "|") return this.readBarSymbol();
    return this.readAtom();
  }
  readList(close) {
    this.advance();
    const items = [];
    let tail = NIL;
    for (;;) {
      this.skipWhitespaceAndComments();
      if (this.eof()) throw this.error(`unterminated list, expected ${close}`);
      if (this.peek() === close) {
        this.advance();
        break;
      }
      if (this.peek() === ")" || this.peek() === "]" || this.peek() === "}") {
        throw this.error(`mismatched delimiter ${this.peek()}, expected ${close}`);
      }
      if (this.peek() === "." && isDelimiter(this.peek(1))) {
        if (items.length === 0) throw this.error("dot before any element");
        this.advance();
        tail = this.readDatum();
        this.skipWhitespaceAndComments();
        if (this.peek() !== close) throw this.error(`expected ${close} after dotted tail`);
        this.advance();
        break;
      }
      items.push(this.readDatum());
    }
    let result = tail;
    for (let i = items.length - 1; i >= 0; i--) result = new Pair(items[i], result);
    return result;
  }
  readString() {
    this.advance();
    let out = "";
    for (;;) {
      if (this.eof()) throw this.error("unterminated string");
      const ch = this.advance();
      if (ch === '"') break;
      if (ch === "\\") {
        if (this.eof()) throw this.error("unterminated string escape");
        const esc = this.advance();
        out += decodeEscape(esc, this);
      } else out += ch;
    }
    return out;
  }
  readBarSymbol() {
    this.advance();
    let out = "";
    for (;;) {
      if (this.eof()) throw this.error("unterminated |symbol|");
      const ch = this.advance();
      if (ch === "|") break;
      if (ch === "\\") out += this.advance();
      else out += ch;
    }
    return sym(out);
  }
  readDispatch() {
    this.advance();
    const ch = this.peek();
    if (ch === "(") {
      const lst = this.readList(")");
      const items = [];
      let cur = lst;
      while (cur instanceof Pair) {
        items.push(cur.car);
        cur = cur.cdr;
      }
      if (cur !== NIL) throw this.error("vector literal cannot be dotted");
      return new LispVector(items);
    }
    if (ch === "'") {
      this.advance();
      return list2(sym("function"), this.readDatum());
    }
    if (ch === "\\") {
      this.advance();
      return this.readCharLiteral();
    }
    if (ch === "t" || ch === "T") {
      if (isDelimiter(this.peek(1)) || this.peek(1) === "") {
        this.advance();
        return true;
      }
    }
    if (ch === "f" || ch === "F") {
      if (isDelimiter(this.peek(1)) || this.peek(1) === "") {
        this.advance();
        return false;
      }
    }
    if ("xXbBoOdD".includes(ch)) {
      const radixMap = { x: 16, X: 16, b: 2, B: 2, o: 8, O: 8, d: 10, D: 10 };
      const radix = radixMap[ch];
      this.advance();
      let text = "";
      if (this.peek() === "-" || this.peek() === "+") text += this.advance();
      while (!this.eof() && /[0-9a-fA-F]/.test(this.peek())) text += this.advance();
      if (!text || text === "-" || text === "+") throw this.error("bad radix number");
      const value = parseInt(text, radix);
      if (Number.isNaN(value)) throw this.error("bad radix number");
      return value;
    }
    if (ch === ":") {
      this.advance();
      const name = this.readTokenText();
      return sym(name);
    }
    if (ch === "e" || ch === "i") {
      this.advance();
      return this.readDatum();
    }
    throw this.error(`unknown dispatch #${ch}`);
  }
  readCharLiteral() {
    if (this.eof()) throw this.error("bad character literal");
    let name = this.advance();
    while (!this.eof() && /[A-Za-z0-9]/.test(this.peek())) name += this.advance();
    const named = { space: " ", newline: "\n", tab: "\t", return: "\r", backspace: "\b", nul: "\0", null: "\0" };
    if (name.length === 1) return new LispChar(name);
    const lower = name.toLowerCase();
    if (named[lower] !== undefined) return new LispChar(named[lower]);
    throw this.error(`unknown character name ${name}`);
  }
  readTokenText() {
    let text = "";
    while (!this.eof() && !isDelimiter(this.peek())) {
      const ch = this.advance();
      if (ch === "\\" && !this.eof()) text += this.advance();
      else text += ch;
    }
    return text;
  }
  readAtom() {
    const text = this.readTokenText();
    if (text === "") throw this.error(`unexpected character ${this.peek()}`);
    return atomFromText(text, this);
  }
}
function list2(a, b) {
  return new Pair(a, new Pair(b, NIL));
}
export function isDelimiter(ch) {
  return ch === "" || /[\s()\[\]{}";,'`]/.test(ch);
}
function decodeEscape(esc, reader) {
  switch (esc) {
    case "n": return "\n";
    case "t": return "\t";
    case "r": return "\r";
    case "b": return "\b";
    case "f": return "\f";
    case "v": return "\v";
    case "0": return "\0";
    case "\\": return "\\";
    case '"': return '"';
    case "'": return "'";
    case "a": return "\x07";
    case "e": return "\x1b";
    case "u": {
      let hex = "";
      for (let i = 0; i < 4 && !reader.eof() && /[0-9a-fA-F]/.test(reader.peek()); i++) hex += reader.advance();
      if (!hex) throw reader.error("bad \\u escape");
      return String.fromCharCode(parseInt(hex, 16));
    }
    case "x": {
      let hex = "";
      while (!reader.eof() && /[0-9a-fA-F]/.test(reader.peek()) && hex.length < 6) hex += reader.advance();
      if (!hex) throw reader.error("bad \\x escape");
      return String.fromCharCode(parseInt(hex, 16));
    }
    case "\n": return "";
    default: return esc;
  }
}
export function atomFromText(text, reader = null) {
  const lower = text.toLowerCase();
  if (lower === "nil") return NIL;
  if (lower === "true" || lower === "#t") return true;
  if (lower === "false" || lower === "#f") return false;
  if (text.startsWith(":") && text.length > 1) return keyword(text.slice(1));
  if (text.endsWith(":") && text.length > 1 && !/^-?\d/.test(text)) return keyword(text.slice(0, -1));
  const rationalMatch = /^([+-]?\d+)\/(\d+)$/.exec(text);
  if (rationalMatch) {
    const den = parseInt(rationalMatch[2], 10);
    if (den === 0) throw reader ? reader.error("rational with zero denominator") : new PawLispError("rational zero denominator");
    return rational(parseInt(rationalMatch[1], 10), den);
  }
  if (/^[+-]?\d+$/.test(text)) return parseInt(text, 10);
  if (/^[+-]?(\d+\.\d*|\.\d+|\d+)([eEdD][+-]?\d+)?$/.test(text) && /[.eEdD]/.test(text)) {
    return parseFloat(text.replace(/[dD]/, "e"));
  }
  if (lower === "+inf.0" || lower === "inf" || lower === "+inf") return Infinity;
  if (lower === "-inf.0" || lower === "-inf") return -Infinity;
  if (lower === "+nan.0" || lower === "nan") return NaN;
  return sym(text);
}
export function read(source, options) {
  return new Reader(source, options).readOne();
}
export function readAll(source, options) {
  return new Reader(source, options).readAll();
}
export function parenBalance(source) {
  let depth = 0;
  let inString = false;
  let inComment = false;
  let escaped = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (inComment) {
      if (ch === "\n") inComment = false;
      continue;
    }
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === ";") inComment = true;
    else if (ch === '"') inString = true;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
  }
  return { depth, inString, complete: depth <= 0 && !inString };
}
export function tokenize(source) {
  const reader = new Reader(source);
  const tokens = [];
  for (;;) {
    reader.skipWhitespaceAndComments();
    if (reader.eof()) break;
    const startLine = reader.line;
    const startColumn = reader.column;
    const startPos = reader.pos;
    const form = reader.readDatum();
    tokens.push({ form, line: startLine, column: startColumn, text: source.slice(startPos, reader.pos) });
  }
  return tokens;
}
