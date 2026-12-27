import { PawError } from "./values.mjs";
export const KEYWORDS = new Set([
  "after",
  "and",
  "andalso",
  "band",
  "begin",
  "bnot",
  "bor",
  "bsl",
  "bsr",
  "bxor",
  "case",
  "catch",
  "cond",
  "div",
  "end",
  "fun",
  "if",
  "let",
  "not",
  "of",
  "or",
  "orelse",
  "receive",
  "rem",
  "try",
  "when",
  "xor",
  "maybe",
  "else",
]);
const MULTI_OPS = [
  "=:=",
  "=/=",
  "->",
  "<-",
  "<=",
  "=<",
  ">=",
  "==",
  "/=",
  "++",
  "--",
  "=>",
  ":=",
  "||",
  "<<",
  ">>",
  "..",
  "::",
];
const SINGLE = new Set("()[]{},;.|:=<>+-*/!#^$?~".split(""));
export class Token {
  constructor(type, value, line, column) {
    this.type = type;
    this.value = value;
    this.line = line;
    this.column = column;
  }
  toString() {
    return this.type + "(" + JSON.stringify(this.value) + ")@" + this.line + ":" + this.column;
  }
}
function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}
function isLower(ch) {
  return ch >= "a" && ch <= "z";
}
function isUpper(ch) {
  return ch >= "A" && ch <= "Z";
}
function isAlpha(ch) {
  return isLower(ch) || isUpper(ch) || ch === "_";
}
function isAlnum(ch) {
  return isAlpha(ch) || isDigit(ch) || ch === "@";
}
export function tokenize(source) {
  const text = String(source);
  const tokens = [];
  let i = 0;
  let line = 1;
  let column = 1;
  const advance = (count = 1) => {
    for (let n = 0; n < count; n += 1) {
      if (text[i] === "\n") {
        line += 1;
        column = 1;
      } else {
        column += 1;
      }
      i += 1;
    }
  };
  const fail = (message) => {
    throw new PawError("lex_error", message + " at " + line + ":" + column);
  };
  while (i < text.length) {
    const ch = text[i];
    const startLine = line;
    const startColumn = column;
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      advance();
      continue;
    }
    if (ch === "%") {
      while (i < text.length && text[i] !== "\n") {
        advance();
      }
      continue;
    }
    if (ch === '"') {
      advance();
      let value = "";
      let closed = false;
      while (i < text.length) {
        const c = text[i];
        if (c === '"') {
          advance();
          closed = true;
          break;
        }
        if (c === "\\") {
          advance();
          value += readEscape();
          continue;
        }
        value += c;
        advance();
      }
      if (!closed) {
        fail("unterminated string");
      }
      tokens.push(new Token("string", value, startLine, startColumn));
      continue;
    }
    if (ch === "'") {
      advance();
      let value = "";
      let closed = false;
      while (i < text.length) {
        const c = text[i];
        if (c === "'") {
          advance();
          closed = true;
          break;
        }
        if (c === "\\") {
          advance();
          value += readEscape();
          continue;
        }
        value += c;
        advance();
      }
      if (!closed) {
        fail("unterminated quoted atom");
      }
      tokens.push(new Token("atom", value, startLine, startColumn));
      continue;
    }
    if (ch === "$") {
      advance();
      if (i >= text.length) {
        fail("dangling character literal");
      }
      let code;
      if (text[i] === "\\") {
        advance();
        const escaped = readEscape();
        code = escaped.codePointAt(0);
      } else {
        code = text.codePointAt(i);
        advance(String.fromCodePoint(code).length);
      }
      tokens.push(new Token("integer", code, startLine, startColumn));
      continue;
    }
    if (isDigit(ch)) {
      let raw = "";
      let based = false;
      while (i < text.length && (isDigit(text[i]) || text[i] === "_")) {
        if (text[i] !== "_") raw += text[i];
        advance();
      }
      if (text[i] === "#" && raw.length > 0) {
        const base = Number(raw);
        if (base < 2 || base > 36) {
          fail("invalid integer base " + raw);
        }
        advance();
        let digits = "";
        while (i < text.length && (isAlnum(text[i]) && text[i] !== "@")) {
          if (text[i] !== "_") digits += text[i];
          advance();
        }
        if (!digits) {
          fail("missing digits after base");
        }
        const value = parseInt(digits, base);
        if (Number.isNaN(value)) {
          fail("invalid based integer");
        }
        tokens.push(new Token("integer", value, startLine, startColumn));
        based = true;
      }
      if (based) {
        continue;
      }
      let isFloat = false;
      if (text[i] === "." && isDigit(text[i + 1] || "")) {
        isFloat = true;
        raw += ".";
        advance();
        while (i < text.length && (isDigit(text[i]) || text[i] === "_")) {
          if (text[i] !== "_") raw += text[i];
          advance();
        }
      }
      if (text[i] === "e" || text[i] === "E") {
        const look = text[i + 1] || "";
        const look2 = text[i + 2] || "";
        if (isDigit(look) || ((look === "+" || look === "-") && isDigit(look2))) {
          isFloat = true;
          raw += "e";
          advance();
          if (text[i] === "+" || text[i] === "-") {
            raw += text[i];
            advance();
          }
          while (i < text.length && isDigit(text[i])) {
            raw += text[i];
            advance();
          }
        }
      }
      const value = isFloat ? Number(raw) : Number(raw);
      tokens.push(new Token(isFloat ? "float" : "integer", value, startLine, startColumn));
      continue;
    }
    if (isLower(ch)) {
      let name = "";
      while (i < text.length && isAlnum(text[i])) {
        name += text[i];
        advance();
      }
      if (KEYWORDS.has(name)) {
        tokens.push(new Token("keyword", name, startLine, startColumn));
      } else {
        tokens.push(new Token("atom", name, startLine, startColumn));
      }
      continue;
    }
    if (isUpper(ch) || ch === "_") {
      let name = "";
      while (i < text.length && isAlnum(text[i])) {
        name += text[i];
        advance();
      }
      tokens.push(new Token("variable", name, startLine, startColumn));
      continue;
    }
    let matched = null;
    for (const op of MULTI_OPS) {
      if (text.startsWith(op, i)) {
        matched = op;
        break;
      }
    }
    if (matched) {
      tokens.push(new Token("op", matched, startLine, startColumn));
      advance(matched.length);
      continue;
    }
    if (SINGLE.has(ch)) {
      tokens.push(new Token("op", ch, startLine, startColumn));
      advance();
      continue;
    }
    fail("unexpected character " + JSON.stringify(ch));
  }
  tokens.push(new Token("eof", null, line, column));
  return tokens;
  function readEscape() {
    if (i >= text.length) {
      fail("unterminated escape");
    }
    const c = text[i];
    advance();
    switch (c) {
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case "s":
        return " ";
      case "e":
        return "\x1b";
      case "b":
        return "\b";
      case "f":
        return "\f";
      case "v":
        return "\v";
      case "d":
        return "\x7f";
      case "\\":
        return "\\";
      case '"':
        return '"';
      case "'":
        return "'";
      case "^": {
        if (i >= text.length) fail("bad control escape");
        const ctrl = text[i];
        advance();
        return String.fromCharCode(ctrl.toUpperCase().charCodeAt(0) - 64);
      }
      case "x": {
        if (text[i] === "{") {
          advance();
          let hex = "";
          while (i < text.length && text[i] !== "}") {
            hex += text[i];
            advance();
          }
          if (text[i] !== "}") fail("bad hex escape");
          advance();
          return String.fromCodePoint(parseInt(hex, 16));
        }
        let hex = "";
        for (let n = 0; n < 2 && i < text.length; n += 1) {
          hex += text[i];
          advance();
        }
        return String.fromCharCode(parseInt(hex, 16));
      }
      default:
        if (c >= "0" && c <= "7") {
          let oct = c;
          for (let n = 0; n < 2 && i < text.length; n += 1) {
            const d = text[i];
            if (d < "0" || d > "7") break;
            oct += d;
            advance();
          }
          return String.fromCharCode(parseInt(oct, 8));
        }
        return c;
    }
  }
}
export function describeToken(token) {
  if (!token) {
    return "<none>";
  }
  if (token.type === "eof") {
    return "end of input";
  }
  return token.type + " " + JSON.stringify(token.value);
}
export class Lexer {
  constructor(source) {
    this.source = String(source);
    this.tokens = tokenize(this.source);
    this.position = 0;
  }
  peek(offset = 0) {
    const index = Math.min(this.position + offset, this.tokens.length - 1);
    return this.tokens[index];
  }
  next() {
    const token = this.peek();
    if (this.position < this.tokens.length - 1) {
      this.position += 1;
    }
    return token;
  }
  atEnd() {
    return this.peek().type === "eof";
  }
}
export function stripComments(source) {
  const tokens = tokenize(source);
  return tokens
    .filter((token) => token.type !== "eof")
    .map((token) => String(token.value))
    .join(" ");
}
export function tokenStats(source) {
  const tokens = tokenize(source);
  const counts = {};
  for (const token of tokens) {
    counts[token.type] = (counts[token.type] || 0) + 1;
  }
  return {
    total: tokens.length,
    counts,
    lines: String(source).split("\n").length,
  };
}
