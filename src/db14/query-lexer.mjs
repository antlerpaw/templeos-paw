import { QuerySyntaxError } from "./errors.mjs";
export const KEYWORDS = new Set([
  "MATCH",
  "OPTIONAL",
  "CREATE",
  "MERGE",
  "DELETE",
  "DETACH",
  "SET",
  "REMOVE",
  "RETURN",
  "WHERE",
  "WITH",
  "ORDER",
  "BY",
  "LIMIT",
  "SKIP",
  "ASC",
  "DESC",
  "AND",
  "OR",
  "NOT",
  "XOR",
  "IN",
  "IS",
  "NULL",
  "TRUE",
  "FALSE",
  "AS",
  "DISTINCT",
  "UNWIND",
  "CASE",
  "WHEN",
  "THEN",
  "ELSE",
  "END",
  "STARTS",
  "ENDS",
  "CONTAINS",
  "COUNT",
  "SUM",
  "AVG",
  "MIN",
  "MAX",
  "COLLECT",
]);
const TWO_CHAR = new Set(["->", "<-", "<=", ">=", "<>", "!=", "..", "+=", "=~"]);
const ONE_CHAR = new Set("()[]{}.,:;|+-*/%<>=!".split(""));
export class Token {
  constructor(kind, value, position, raw = value) {
    this.kind = kind;
    this.value = value;
    this.position = position;
    this.raw = raw;
  }
  isKeyword(word) {
    return this.kind === "keyword" && this.value === word;
  }
  isSymbol(symbol) {
    return this.kind === "symbol" && this.value === symbol;
  }
  describe() {
    if (this.kind === "eof") {
      return "end of query";
    }
    return `${this.kind} '${this.raw}' at ${this.position}`;
  }
  toJSON() {
    return { kind: this.kind, value: this.value, position: this.position };
  }
}
function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}
function isIdentStart(ch) {
  return (
    (ch >= "a" && ch <= "z") ||
    (ch >= "A" && ch <= "Z") ||
    ch === "_"
  );
}
function isIdentPart(ch) {
  return isIdentStart(ch) || isDigit(ch);
}
export function tokenize(source) {
  if (typeof source !== "string") {
    throw new QuerySyntaxError("query must be a string", 0, "");
  }
  const tokens = [];
  let i = 0;
  const push = (kind, value, position, raw) => {
    tokens.push(new Token(kind, value, position, raw ?? String(value)));
  };
  while (i < source.length) {
    const ch = source[i];
    const start = i;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i += 1;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") {
        i += 1;
      }
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      if (end === -1) {
        throw new QuerySyntaxError("unterminated block comment", start, source);
      }
      i = end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      let value = "";
      let closed = false;
      while (i < source.length) {
        const current = source[i];
        if (current === "\\" && i + 1 < source.length) {
          const escaped = source[i + 1];
          if (escaped === "n") {
            value += "\n";
          } else if (escaped === "t") {
            value += "\t";
          } else if (escaped === "r") {
            value += "\r";
          } else if (escaped === "\\") {
            value += "\\";
          } else if (escaped === quote) {
            value += quote;
          } else if (escaped === "u" && /^[0-9a-fA-F]{4}$/.test(source.slice(i + 2, i + 6))) {
            value += String.fromCharCode(parseInt(source.slice(i + 2, i + 6), 16));
            i += 4;
          } else {
            value += escaped;
          }
          i += 2;
          continue;
        }
        if (current === quote) {
          closed = true;
          i += 1;
          break;
        }
        value += current;
        i += 1;
      }
      if (!closed) {
        throw new QuerySyntaxError("unterminated string literal", start, source);
      }
      push("string", value, start, source.slice(start, i));
      continue;
    }
    if (ch === "`") {
      const end = source.indexOf("`", i + 1);
      if (end === -1) {
        throw new QuerySyntaxError("unterminated backtick identifier", start, source);
      }
      const value = source.slice(i + 1, end);
      if (value.length === 0) {
        throw new QuerySyntaxError("empty backtick identifier", start, source);
      }
      push("ident", value, start, source.slice(start, end + 1));
      i = end + 1;
      continue;
    }
    if (ch === "$") {
      i += 1;
      if (i >= source.length || !isIdentStart(source[i])) {
        throw new QuerySyntaxError("expected parameter name after $", start, source);
      }
      let name = "";
      while (i < source.length && isIdentPart(source[i])) {
        name += source[i];
        i += 1;
      }
      push("param", name, start, "$" + name);
      continue;
    }
    if (isDigit(ch) || (ch === "." && isDigit(source[i + 1] ?? ""))) {
      let text = "";
      let seenDot = false;
      let seenExp = false;
      while (i < source.length) {
        const current = source[i];
        if (isDigit(current)) {
          text += current;
          i += 1;
          continue;
        }
        if (current === "." && !seenDot && !seenExp && source[i + 1] !== ".") {
          seenDot = true;
          text += current;
          i += 1;
          continue;
        }
        if ((current === "e" || current === "E") && !seenExp) {
          seenExp = true;
          text += current;
          i += 1;
          if (source[i] === "+" || source[i] === "-") {
            text += source[i];
            i += 1;
          }
          continue;
        }
        break;
      }
      const value = Number(text);
      if (!Number.isFinite(value)) {
        throw new QuerySyntaxError(`invalid number: ${text}`, start, source);
      }
      push("number", value, start, text);
      continue;
    }
    if (isIdentStart(ch)) {
      let word = "";
      while (i < source.length && isIdentPart(source[i])) {
        word += source[i];
        i += 1;
      }
      const upper = word.toUpperCase();
      if (KEYWORDS.has(upper)) {
        push("keyword", upper, start, word);
      } else {
        push("ident", word, start, word);
      }
      continue;
    }
    const two = source.slice(i, i + 2);
    if (TWO_CHAR.has(two)) {
      push("symbol", two, start, two);
      i += 2;
      continue;
    }
    if (ONE_CHAR.has(ch)) {
      push("symbol", ch, start, ch);
      i += 1;
      continue;
    }
    throw new QuerySyntaxError(`unexpected character: ${ch}`, start, source);
  }
  push("eof", null, source.length, "");
  return tokens;
}
export class TokenStream {
  constructor(source) {
    this.source = source;
    this.tokens = tokenize(source);
    this.index = 0;
  }
  peek(offset = 0) {
    const at = Math.min(this.index + offset, this.tokens.length - 1);
    return this.tokens[at];
  }
  next() {
    const token = this.tokens[this.index];
    if (this.index < this.tokens.length - 1) {
      this.index += 1;
    }
    return token;
  }
  atEof() {
    return this.peek().kind === "eof";
  }
  checkKeyword(word) {
    return this.peek().isKeyword(word);
  }
  checkSymbol(symbol) {
    return this.peek().isSymbol(symbol);
  }
  matchKeyword(word) {
    if (this.checkKeyword(word)) {
      this.next();
      return true;
    }
    return false;
  }
  matchSymbol(symbol) {
    if (this.checkSymbol(symbol)) {
      this.next();
      return true;
    }
    return false;
  }
  expectKeyword(word) {
    const token = this.peek();
    if (!token.isKeyword(word)) {
      throw new QuerySyntaxError(
        `expected ${word}, found ${token.describe()}`,
        token.position,
        this.source,
      );
    }
    return this.next();
  }
  expectSymbol(symbol) {
    const token = this.peek();
    if (!token.isSymbol(symbol)) {
      throw new QuerySyntaxError(
        `expected '${symbol}', found ${token.describe()}`,
        token.position,
        this.source,
      );
    }
    return this.next();
  }
  expectIdent(what = "identifier") {
    const token = this.peek();
    if (token.kind !== "ident") {
      throw new QuerySyntaxError(
        `expected ${what}, found ${token.describe()}`,
        token.position,
        this.source,
      );
    }
    return this.next().value;
  }
  expectIdentOrKeyword(what = "identifier") {
    const token = this.peek();
    if (token.kind !== "ident" && token.kind !== "keyword") {
      throw new QuerySyntaxError(
        `expected ${what}, found ${token.describe()}`,
        token.position,
        this.source,
      );
    }
    return this.next().value;
  }
  error(message) {
    const token = this.peek();
    return new QuerySyntaxError(message, token.position, this.source);
  }
  remaining() {
    return this.tokens.slice(this.index);
  }
  position() {
    return this.peek().position;
  }
}
export function stripComments(source) {
  return tokenize(source)
    .filter((token) => token.kind !== "eof")
    .map((token) => token.raw)
    .join(" ");
}
export function extractParameters(source) {
  const names = [];
  for (const token of tokenize(source)) {
    if (token.kind === "param" && !names.includes(token.value)) {
      names.push(token.value);
    }
  }
  return names;
}
export function extractLabels(source) {
  const tokens = tokenize(source);
  const labels = [];
  for (let i = 0; i < tokens.length - 1; i += 1) {
    if (tokens[i].isSymbol(":") && tokens[i + 1].kind === "ident") {
      if (!labels.includes(tokens[i + 1].value)) {
        labels.push(tokens[i + 1].value);
      }
    }
  }
  return labels;
}
