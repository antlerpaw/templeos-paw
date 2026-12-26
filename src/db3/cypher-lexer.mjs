import { QuerySyntaxError } from "./errors.mjs";
export const KEYWORDS = new Set([
  "MATCH",
  "OPTIONAL",
  "WHERE",
  "RETURN",
  "CREATE",
  "MERGE",
  "SET",
  "DELETE",
  "DETACH",
  "REMOVE",
  "WITH",
  "UNWIND",
  "AS",
  "ORDER",
  "BY",
  "LIMIT",
  "SKIP",
  "DISTINCT",
  "AND",
  "OR",
  "NOT",
  "IN",
  "IS",
  "NULL",
  "TRUE",
  "FALSE",
  "CONTAINS",
  "STARTS",
  "ENDS",
  "ON",
  "CASE",
  "WHEN",
  "THEN",
  "ELSE",
  "END",
  "ASC",
  "DESC",
  "ASCENDING",
  "DESCENDING",
]);
const TWO_CHAR = ["->", "<-", "<>", "!=", "<=", ">=", "..", "+=", "=~"];
const ONE_CHAR = new Set("()[]{},:.*+-/%=<>|".split(""));
export function tokenize(source) {
  if (typeof source !== "string") {
    throw new QuerySyntaxError("query must be a string");
  }
  const tokens = [];
  let i = 0;
  const push = (type, value, position, raw = value) => {
    tokens.push({ type, value, position, raw });
  };
  while (i < source.length) {
    const ch = source[i];
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") {
        i++;
      }
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      if (end === -1) {
        throw new QuerySyntaxError("unterminated block comment", i, source);
      }
      i = end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      i++;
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
          } else {
            value += escaped;
          }
          i += 2;
          continue;
        }
        if (current === quote) {
          closed = true;
          i++;
          break;
        }
        value += current;
        i++;
      }
      if (!closed) {
        throw new QuerySyntaxError("unterminated string literal", start, source);
      }
      push("STRING", value, start);
      continue;
    }
    if (ch === "`") {
      const start = i;
      const end = source.indexOf("`", i + 1);
      if (end === -1) {
        throw new QuerySyntaxError("unterminated backtick identifier", start, source);
      }
      push("IDENT", source.slice(i + 1, end), start);
      i = end + 1;
      continue;
    }
    if (ch === "$") {
      const start = i;
      i++;
      let name = "";
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i])) {
        name += source[i];
        i++;
      }
      if (name.length === 0) {
        throw new QuerySyntaxError("parameter needs a name after $", start, source);
      }
      push("PARAM", name, start);
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const start = i;
      let text = "";
      let seenDot = false;
      while (i < source.length) {
        const current = source[i];
        if (/[0-9]/.test(current)) {
          text += current;
          i++;
        } else if (current === "." && !seenDot && /[0-9]/.test(source[i + 1] || "")) {
          seenDot = true;
          text += current;
          i++;
        } else if ((current === "e" || current === "E") && /[0-9+-]/.test(source[i + 1] || "")) {
          text += current;
          i++;
          if (source[i] === "+" || source[i] === "-") {
            text += source[i];
            i++;
          }
        } else {
          break;
        }
      }
      push("NUMBER", Number(text), start, text);
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      let word = "";
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i])) {
        word += source[i];
        i++;
      }
      const upper = word.toUpperCase();
      if (KEYWORDS.has(upper)) {
        push("KEYWORD", upper, start, word);
      } else {
        push("IDENT", word, start, word);
      }
      continue;
    }
    const two = source.slice(i, i + 2);
    if (TWO_CHAR.includes(two)) {
      push("SYMBOL", two, i);
      i += 2;
      continue;
    }
    if (ONE_CHAR.has(ch)) {
      push("SYMBOL", ch, i);
      i++;
      continue;
    }
    throw new QuerySyntaxError(`unexpected character: ${ch}`, i, source);
  }
  tokens.push({ type: "EOF", value: null, position: source.length, raw: "" });
  return tokens;
}
export class TokenStream {
  constructor(source) {
    this.source = source;
    this.tokens = tokenize(source);
    this.index = 0;
  }
  peek(offset = 0) {
    return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)];
  }
  next() {
    const token = this.tokens[this.index];
    if (this.index < this.tokens.length - 1) {
      this.index++;
    }
    return token;
  }
  atEnd() {
    return this.peek().type === "EOF";
  }
  check(type, value = undefined) {
    const token = this.peek();
    if (token.type !== type) {
      return false;
    }
    return value === undefined || token.value === value;
  }
  checkKeyword(word) {
    return this.check("KEYWORD", word);
  }
  checkSymbol(symbol) {
    return this.check("SYMBOL", symbol);
  }
  match(type, value = undefined) {
    if (this.check(type, value)) {
      return this.next();
    }
    return null;
  }
  matchKeyword(word) {
    return this.match("KEYWORD", word);
  }
  matchSymbol(symbol) {
    return this.match("SYMBOL", symbol);
  }
  expect(type, value = undefined) {
    const token = this.peek();
    if (!this.check(type, value)) {
      const wanted = value === undefined ? type : `${type} ${value}`;
      const got = token.type === "EOF" ? "end of query" : `${token.type} ${token.raw}`;
      throw new QuerySyntaxError(`expected ${wanted}, got ${got}`, token.position, this.source);
    }
    return this.next();
  }
  expectKeyword(word) {
    return this.expect("KEYWORD", word);
  }
  expectSymbol(symbol) {
    return this.expect("SYMBOL", symbol);
  }
  error(message) {
    const token = this.peek();
    return new QuerySyntaxError(message, token.position, this.source);
  }
}
