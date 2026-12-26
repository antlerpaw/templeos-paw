export class PawError extends Error {
  constructor(message, loc = null) {
    super(loc ? `${loc.line}:${loc.col}: ${message}` : message);
    this.name = "PawError";
    this.loc = loc;
    this.line = loc ? loc.line : null;
    this.col = loc ? loc.col : null;
  }
}
export const KEYWORDS = new Set([
  "let",
  "const",
  "var",
  "fn",
  "function",
  "return",
  "if",
  "else",
  "while",
  "for",
  "in",
  "of",
  "loop",
  "break",
  "continue",
  "true",
  "false",
  "null",
  "none",
  "and",
  "or",
  "not",
  "match",
  "import",
  "module",
  "print",
  "struct",
  "enum",
  "try",
  "catch",
  "finally",
  "throw",
  "pub",
  "async",
  "await",
  "yield",
  "do",
  "switch",
  "case",
  "default",
  "from",
  "as",
  "export",
]);
export const PUNCTS = [
  "...",
  "..<",
  "..=",
  "..",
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
  "^=",
  "&=",
  "|=",
  "++",
  "--",
  "<<",
  ">>",
  "?.",
  "??",
  "**",
  "+",
  "-",
  "*",
  "/",
  "%",
  "^",
  "&",
  "|",
  "<",
  ">",
  "=",
  "!",
  "?",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  ",",
  ";",
  ":",
  ".",
  "~",
];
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
};
export function makeLoc(line, col, offset, endLine, endCol, endOffset) {
  return {
    line,
    col,
    offset,
    endLine,
    endCol,
    endOffset,
  };
}
export function locFrom(start, end) {
  return makeLoc(
    start.line,
    start.col,
    start.offset,
    end.endLine ?? end.line,
    end.endCol ?? end.col,
    end.endOffset ?? end.offset,
  );
}
export function isIdentStart(ch) {
  if (!ch) {
    return false;
  }
  return /[\p{L}_$]/u.test(ch);
}
export function isIdentPart(ch) {
  if (!ch) {
    return false;
  }
  return /[\p{L}\p{N}_$]/u.test(ch);
}
export function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}
export class Lexer {
  constructor(source, options = {}) {
    if (typeof source !== "string") {
      throw new PawError("source must be a string");
    }
    this.source = source;
    this.options = options;
    this.i = 0;
    this.line = 1;
    this.lineStart = 0;
    this.tokens = [];
    this.comments = [];
    this.errors = [];
  }
  col() {
    return this.i - this.lineStart + 1;
  }
  here() {
    return {
      line: this.line,
      col: this.col(),
      offset: this.i,
    };
  }
  locSince(start) {
    return makeLoc(
      start.line,
      start.col,
      start.offset,
      this.line,
      this.col(),
      this.i,
    );
  }
  peek(k = 0) {
    return this.source[this.i + k] ?? "";
  }
  advance() {
    const ch = this.source[this.i];
    this.i += 1;
    if (ch === "\n") {
      this.line += 1;
      this.lineStart = this.i;
    }
    return ch;
  }
  fail(message, start) {
    const loc = start
      ? makeLoc(start.line, start.col, start.offset, start.line, start.col + 1, start.offset + 1)
      : this.locSince(this.here());
    if (this.options.recover) {
      this.errors.push(new PawError(message, loc));
      return;
    }
    throw new PawError(message, loc);
  }
  tokenize() {
    while (this.i < this.source.length) {
      const before = this.i;
      this.scanOne();
      if (this.i === before) {
        this.advance();
      }
    }
    const start = this.here();
    this.tokens.push({
      type: "eof",
      value: "<eof>",
      raw: "",
      loc: this.locSince(start),
    });
    return {
      tokens: this.tokens,
      comments: this.comments,
      errors: this.errors,
    };
  }
  scanOne() {
    const ch = this.peek();
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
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
    if (ch === "#" && this.peek(1) === "!") {
      this.scanLineComment();
      return;
    }
    const start = this.here();
    if (isDigit(ch) || (ch === "." && isDigit(this.peek(1)))) {
      this.scanNumber(start);
      return;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      this.scanString(start);
      return;
    }
    if (isIdentStart(ch)) {
      this.scanIdent(start);
      return;
    }
    const punct = PUNCTS.find((p) => this.source.startsWith(p, this.i));
    if (punct) {
      for (let k = 0; k < punct.length; k += 1) {
        this.advance();
      }
      this.tokens.push({
        type: "punct",
        value: punct,
        raw: punct,
        loc: this.locSince(start),
      });
      return;
    }
    this.fail(`unexpected character '${ch}'`, start);
    this.advance();
  }
  scanLineComment() {
    const start = this.here();
    let text = "";
    while (this.i < this.source.length && this.peek() !== "\n") {
      text += this.advance();
    }
    const doc = text.startsWith("///") && !text.startsWith("////");
    this.comments.push({
      kind: doc ? "docLine" : "line",
      text: text.replace(/^\/\/\/? ?/, ""),
      raw: text,
      loc: this.locSince(start),
    });
  }
  scanBlockComment() {
    const start = this.here();
    const doc = this.source.startsWith("/**", this.i) && !this.source.startsWith("/***", this.i);
    let text = "";
    text += this.advance();
    text += this.advance();
    let depth = 1;
    let closed = false;
    while (this.i < this.source.length) {
      if (this.peek() === "/" && this.peek(1) === "*") {
        depth += 1;
        text += this.advance();
        text += this.advance();
        continue;
      }
      if (this.peek() === "*" && this.peek(1) === "/") {
        depth -= 1;
        text += this.advance();
        text += this.advance();
        if (depth === 0) {
          closed = true;
          break;
        }
        continue;
      }
      text += this.advance();
    }
    if (!closed) {
      this.fail("unterminated block comment", start);
    }
    const inner = text.replace(/^\/\*\*?/, "").replace(/\*\/$/, "");
    const cleaned = inner
      .split("\n")
      .map((line) => line.replace(/^\s*\* ?/, ""))
      .join("\n")
      .trim();
    this.comments.push({
      kind: doc ? "docBlock" : "block",
      text: cleaned,
      raw: text,
      loc: this.locSince(start),
    });
  }
  scanNumber(start) {
    let raw = "";
    if (this.peek() === "0" && this.peek(1) !== "" && "xXbBoO".includes(this.peek(1))) {
      const kind = this.peek(1).toLowerCase();
      raw += this.advance();
      raw += this.advance();
      const digitRe = kind === "x" ? /[0-9a-fA-F_]/ : kind === "b" ? /[01_]/ : /[0-7_]/;
      let any = false;
      while (this.i < this.source.length && digitRe.test(this.peek())) {
        raw += this.advance();
        any = true;
      }
      if (!any) {
        this.fail(`bad number '${raw}'`, start);
      }
      const radix = kind === "x" ? 16 : kind === "b" ? 2 : 8;
      const value = parseInt(raw.slice(2).replace(/_/g, ""), radix);
      this.pushNumber(raw, value, start);
      return;
    }
    while (isDigit(this.peek()) || this.peek() === "_") {
      raw += this.advance();
    }
    if (this.peek() === "." && this.peek(1) !== "." && isDigit(this.peek(1))) {
      raw += this.advance();
      while (isDigit(this.peek()) || this.peek() === "_") {
        raw += this.advance();
      }
    }
    if (this.peek() === "e" || this.peek() === "E") {
      let j = this.i + 1;
      if (this.source[j] === "+" || this.source[j] === "-") {
        j += 1;
      }
      if (isDigit(this.source[j] ?? "")) {
        raw += this.advance();
        if (this.peek() === "+" || this.peek() === "-") {
          raw += this.advance();
        }
        while (isDigit(this.peek())) {
          raw += this.advance();
        }
      }
    }
    if (isIdentStart(this.peek())) {
      let suffix = "";
      while (isIdentPart(this.peek())) {
        suffix += this.advance();
      }
      this.fail(`bad number suffix '${suffix}'`, start);
      raw += suffix;
    }
    this.pushNumber(raw, Number(raw.replace(/_/g, "")), start);
  }
  pushNumber(raw, value, start) {
    if (Number.isNaN(value)) {
      this.fail(`bad number '${raw}'`, start);
    }
    this.tokens.push({
      type: "num",
      value,
      raw,
      loc: this.locSince(start),
    });
  }
  scanString(start) {
    const quote = this.advance();
    const parts = [];
    let buf = "";
    let hasInterp = false;
    let closed = false;
    while (this.i < this.source.length) {
      const ch = this.peek();
      if (ch === quote) {
        this.advance();
        closed = true;
        break;
      }
      if (ch === "\n" && quote !== "`") {
        this.fail("unterminated string", start);
        break;
      }
      if (ch === "\\") {
        buf += this.scanEscape(start);
        continue;
      }
      if (ch === "$" && this.peek(1) === "{") {
        hasInterp = true;
        if (buf) {
          parts.push({ text: buf });
          buf = "";
        }
        parts.push(this.scanInterpolation());
        continue;
      }
      buf += this.advance();
    }
    if (!closed) {
      this.fail("unterminated string", start);
    }
    if (buf || parts.length === 0) {
      parts.push({ text: buf });
    }
    const value = hasInterp ? null : parts.map((p) => p.text ?? "").join("");
    const token = {
      type: "str",
      value,
      raw: this.source.slice(start.offset, this.i),
      quote,
      loc: this.locSince(start),
    };
    if (hasInterp) {
      token.parts = parts;
    }
    this.tokens.push(token);
  }
  scanEscape(start) {
    this.advance();
    const ch = this.peek();
    if (!ch) {
      this.fail("unterminated escape", start);
      return "";
    }
    if (ch === "u" && this.peek(1) === "{") {
      this.advance();
      this.advance();
      let hex = "";
      while (this.i < this.source.length && this.peek() !== "}") {
        hex += this.advance();
      }
      if (this.peek() !== "}") {
        this.fail("unterminated unicode escape", start);
        return "";
      }
      this.advance();
      const code = parseInt(hex, 16);
      if (Number.isNaN(code) || code > 0x10ffff) {
        this.fail(`bad unicode escape '${hex}'`, start);
        return "";
      }
      return String.fromCodePoint(code);
    }
    if (ch === "x") {
      this.advance();
      const hex = this.source.slice(this.i, this.i + 2);
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
        this.fail("bad hex escape", start);
        return "";
      }
      this.advance();
      this.advance();
      return String.fromCharCode(parseInt(hex, 16));
    }
    if (ch === "\n") {
      this.advance();
      return "";
    }
    this.advance();
    if (Object.prototype.hasOwnProperty.call(ESCAPES, ch)) {
      return ESCAPES[ch];
    }
    this.fail(`unknown escape '\\${ch}'`, start);
    return ch;
  }
  scanInterpolation() {
    const start = this.here();
    this.advance();
    this.advance();
    let depth = 1;
    let expr = "";
    while (this.i < this.source.length && depth > 0) {
      const ch = this.peek();
      if (ch === '"' || ch === "'" || ch === "`") {
        expr += this.scanRawString();
        continue;
      }
      if (ch === "{") {
        depth += 1;
      }
      if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          this.advance();
          break;
        }
      }
      expr += this.advance();
    }
    if (depth !== 0) {
      this.fail("unterminated interpolation", start);
    }
    return {
      expr,
      loc: this.locSince(start),
    };
  }
  scanRawString() {
    const quote = this.advance();
    let text = quote;
    while (this.i < this.source.length) {
      const ch = this.advance();
      text += ch;
      if (ch === "\\") {
        if (this.i < this.source.length) {
          text += this.advance();
        }
        continue;
      }
      if (ch === quote) {
        break;
      }
    }
    return text;
  }
  scanIdent(start) {
    let text = "";
    while (this.i < this.source.length && isIdentPart(this.peek())) {
      text += this.advance();
    }
    this.tokens.push({
      type: KEYWORDS.has(text) ? "kw" : "ident",
      value: text,
      raw: text,
      loc: this.locSince(start),
    });
  }
}
export function tokenize(source, options = {}) {
  return new Lexer(source, options).tokenize().tokens;
}
export function tokenizeWithTrivia(source, options = {}) {
  return new Lexer(source, options).tokenize();
}
export function offsetToPosition(source, offset) {
  const clamped = Math.max(0, Math.min(offset, source.length));
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < clamped; i += 1) {
    if (source[i] === "\n") {
      line += 1;
      lineStart = i + 1;
    }
  }
  return {
    line,
    col: clamped - lineStart + 1,
    offset: clamped,
  };
}
export function positionToOffset(source, line, col) {
  const lines = source.split("\n");
  const targetLine = Math.max(1, Math.min(line, lines.length));
  let offset = 0;
  for (let i = 0; i < targetLine - 1; i += 1) {
    offset += lines[i].length + 1;
  }
  const targetCol = Math.max(1, Math.min(col, lines[targetLine - 1].length + 1));
  return offset + targetCol - 1;
}
export function lineText(source, line) {
  const lines = source.split("\n");
  return lines[line - 1] ?? "";
}
export function escapeString(value, quote = '"') {
  let out = "";
  for (const ch of String(value)) {
    if (ch === "\\") {
      out += "\\\\";
    } else if (ch === quote) {
      out += "\\" + quote;
    } else if (ch === "\n") {
      out += "\\n";
    } else if (ch === "\t") {
      out += "\\t";
    } else if (ch === "\r") {
      out += "\\r";
    } else if (ch === "\0") {
      out += "\\0";
    } else if (ch < " ") {
      out += "\\u{" + ch.codePointAt(0).toString(16) + "}";
    } else {
      out += ch;
    }
  }
  return quote + out + quote;
}
