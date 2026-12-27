import { syntaxError } from "./errors.mjs";
export const TokenKind = Object.freeze({
  SOF: "<SOF>",
  EOF: "<EOF>",
  BANG: "!",
  DOLLAR: "$",
  AMP: "&",
  PAREN_L: "(",
  PAREN_R: ")",
  SPREAD: "...",
  COLON: ":",
  EQUALS: "=",
  AT: "@",
  BRACKET_L: "[",
  BRACKET_R: "]",
  BRACE_L: "{",
  PIPE: "|",
  BRACE_R: "}",
  NAME: "Name",
  INT: "Int",
  FLOAT: "Float",
  STRING: "String",
  BLOCK_STRING: "BlockString",
  COMMENT: "Comment",
});
const PUNCTUATORS = new Map([
  ["!", TokenKind.BANG],
  ["$", TokenKind.DOLLAR],
  ["&", TokenKind.AMP],
  ["(", TokenKind.PAREN_L],
  [")", TokenKind.PAREN_R],
  [":", TokenKind.COLON],
  ["=", TokenKind.EQUALS],
  ["@", TokenKind.AT],
  ["[", TokenKind.BRACKET_L],
  ["]", TokenKind.BRACKET_R],
  ["{", TokenKind.BRACE_L],
  ["|", TokenKind.PIPE],
  ["}", TokenKind.BRACE_R],
]);
export function isNameStart(code) {
  return (
    code === 95 ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122)
  );
}
export function isNameContinue(code) {
  return isNameStart(code) || (code >= 48 && code <= 57);
}
export function isDigit(code) {
  return code >= 48 && code <= 57;
}
export function isValidName(name) {
  if (typeof name !== "string" || name.length === 0) {
    return false;
  }
  if (!isNameStart(name.charCodeAt(0))) {
    return false;
  }
  for (let i = 1; i < name.length; i++) {
    if (!isNameContinue(name.charCodeAt(i))) {
      return false;
    }
  }
  return true;
}
export function assertValidName(name, what = "Name") {
  if (!isValidName(name)) {
    throw new Error(
      what + " " + JSON.stringify(name) + " is not a valid GraphQL name.",
    );
  }
  return name;
}
export class Source {
  constructor(body, name = "GraphQL request", locationOffset = null) {
    if (typeof body !== "string") {
      throw new TypeError("Source body must be a string.");
    }
    this.body = body;
    this.name = name;
    this.locationOffset = locationOffset ?? { line: 1, column: 1 };
  }
  get length() {
    return this.body.length;
  }
}
export function getLocation(source, position) {
  const body = typeof source === "string" ? source : source.body;
  let line = 1;
  let column = 1;
  const limit = Math.min(position, body.length);
  for (let i = 0; i < limit; i++) {
    const ch = body[i];
    if (ch === "\n") {
      line += 1;
      column = 1;
    } else if (ch === "\r") {
      if (body[i + 1] !== "\n") {
        line += 1;
        column = 1;
      }
    } else {
      column += 1;
    }
  }
  return { line, column };
}
export class Lexer {
  constructor(source) {
    this.source = source instanceof Source ? source : new Source(source);
    this.body = this.source.body;
    this.position = 0;
    this.line = 1;
    this.lineStart = 0;
    this.lastToken = {
      kind: TokenKind.SOF,
      value: undefined,
      start: 0,
      end: 0,
      line: 1,
      column: 1,
    };
    this.token = this.lastToken;
    this.comments = [];
  }
  get column() {
    return this.position - this.lineStart + 1;
  }
  advance() {
    this.lastToken = this.token;
    this.token = this.readToken();
    return this.token;
  }
  lookahead() {
    const savedPosition = this.position;
    const savedLine = this.line;
    const savedLineStart = this.lineStart;
    const savedToken = this.token;
    const savedLast = this.lastToken;
    const next = this.readToken();
    this.position = savedPosition;
    this.line = savedLine;
    this.lineStart = savedLineStart;
    this.token = savedToken;
    this.lastToken = savedLast;
    return next;
  }
  error(description, position = this.position) {
    const loc = getLocation(this.body, position);
    throw syntaxError(this.body, loc.line, loc.column, description);
  }
  skipIgnored() {
    const body = this.body;
    while (this.position < body.length) {
      const code = body.charCodeAt(this.position);
      if (
        code === 0xfeff ||
        code === 9 ||
        code === 32 ||
        code === 44
      ) {
        this.position += 1;
        continue;
      }
      if (code === 10) {
        this.position += 1;
        this.line += 1;
        this.lineStart = this.position;
        continue;
      }
      if (code === 13) {
        if (body.charCodeAt(this.position + 1) === 10) {
          this.position += 2;
        } else {
          this.position += 1;
        }
        this.line += 1;
        this.lineStart = this.position;
        continue;
      }
      if (code === 35) {
        const start = this.position;
        const startLine = this.line;
        const startColumn = this.column;
        while (this.position < body.length) {
          const c = body.charCodeAt(this.position);
          if (c === 10 || c === 13) {
            break;
          }
          if (c < 0x20 && c !== 9) {
            this.error(
              "Invalid character within comment: " +
                JSON.stringify(body[this.position]) +
                ".",
            );
          }
          this.position += 1;
        }
        this.comments.push({
          kind: TokenKind.COMMENT,
          value: body.slice(start + 1, this.position).trim(),
          start,
          end: this.position,
          line: startLine,
          column: startColumn,
        });
        continue;
      }
      break;
    }
  }
  makeToken(kind, start, end, value) {
    return {
      kind,
      value,
      start,
      end,
      line: this.line,
      column: start - this.lineStart + 1,
    };
  }
  readToken() {
    this.skipIgnored();
    const body = this.body;
    const start = this.position;
    if (start >= body.length) {
      return this.makeToken(TokenKind.EOF, start, start, undefined);
    }
    const code = body.charCodeAt(start);
    const ch = body[start];
    if (isNameStart(code)) {
      return this.readName();
    }
    if (isDigit(code) || ch === "-") {
      return this.readNumber();
    }
    if (ch === '"') {
      if (body.startsWith('"""', start)) {
        return this.readBlockString();
      }
      return this.readString();
    }
    if (ch === ".") {
      if (body.startsWith("...", start)) {
        this.position += 3;
        return this.makeToken(TokenKind.SPREAD, start, this.position, "...");
      }
      this.error('Unexpected character: ".". Did you mean "..."?', start);
    }
    if (PUNCTUATORS.has(ch)) {
      this.position += 1;
      return this.makeToken(PUNCTUATORS.get(ch), start, this.position, ch);
    }
    if (ch === "'") {
      this.error(
        "Unexpected single quote character ('), did you mean to use a double quote (\")?",
        start,
      );
    }
    this.error(
      "Unexpected character: " + JSON.stringify(ch) + ".",
      start,
    );
  }
  readName() {
    const body = this.body;
    const start = this.position;
    this.position += 1;
    while (this.position < body.length) {
      const code = body.charCodeAt(this.position);
      if (!isNameContinue(code)) {
        break;
      }
      this.position += 1;
    }
    const value = body.slice(start, this.position);
    return this.makeToken(TokenKind.NAME, start, this.position, value);
  }
  readNumber() {
    const body = this.body;
    const start = this.position;
    let isFloat = false;
    if (body[this.position] === "-") {
      this.position += 1;
    }
    if (this.position >= body.length || !isDigit(body.charCodeAt(this.position))) {
      this.error(
        "Invalid number, expected digit but got: " +
          JSON.stringify(body[this.position] ?? "<EOF>") +
          ".",
        this.position,
      );
    }
    if (body[this.position] === "0") {
      this.position += 1;
      if (
        this.position < body.length &&
        isDigit(body.charCodeAt(this.position))
      ) {
        this.error(
          "Invalid number, unexpected digit after 0: " +
            JSON.stringify(body[this.position]) +
            ".",
          this.position,
        );
      }
    } else {
      while (
        this.position < body.length &&
        isDigit(body.charCodeAt(this.position))
      ) {
        this.position += 1;
      }
    }
    if (body[this.position] === ".") {
      isFloat = true;
      this.position += 1;
      if (
        this.position >= body.length ||
        !isDigit(body.charCodeAt(this.position))
      ) {
        this.error(
          "Invalid number, expected digit but got: " +
            JSON.stringify(body[this.position] ?? "<EOF>") +
            ".",
          this.position,
        );
      }
      while (
        this.position < body.length &&
        isDigit(body.charCodeAt(this.position))
      ) {
        this.position += 1;
      }
    }
    const expChar = body[this.position];
    if (expChar === "e" || expChar === "E") {
      isFloat = true;
      this.position += 1;
      const sign = body[this.position];
      if (sign === "+" || sign === "-") {
        this.position += 1;
      }
      if (
        this.position >= body.length ||
        !isDigit(body.charCodeAt(this.position))
      ) {
        this.error(
          "Invalid number, expected digit but got: " +
            JSON.stringify(body[this.position] ?? "<EOF>") +
            ".",
          this.position,
        );
      }
      while (
        this.position < body.length &&
        isDigit(body.charCodeAt(this.position))
      ) {
        this.position += 1;
      }
    }
    if (
      this.position < body.length &&
      (isNameStart(body.charCodeAt(this.position)) || body[this.position] === ".")
    ) {
      this.error(
        "Invalid number, expected digit but got: " +
          JSON.stringify(body[this.position]) +
          ".",
        this.position,
      );
    }
    const value = body.slice(start, this.position);
    const kind = isFloat ? TokenKind.FLOAT : TokenKind.INT;
    return this.makeToken(kind, start, this.position, value);
  }
  readString() {
    const body = this.body;
    const start = this.position;
    this.position += 1;
    let value = "";
    let chunkStart = this.position;
    while (this.position < body.length) {
      const code = body.charCodeAt(this.position);
      const ch = body[this.position];
      if (ch === '"') {
        value += body.slice(chunkStart, this.position);
        this.position += 1;
        return this.makeToken(TokenKind.STRING, start, this.position, value);
      }
      if (code === 10 || code === 13) {
        this.error("Unterminated string.", start);
      }
      if (code < 0x20 && code !== 9) {
        this.error(
          "Invalid character within string: " + JSON.stringify(ch) + ".",
          this.position,
        );
      }
      if (ch === "\\") {
        value += body.slice(chunkStart, this.position);
        this.position += 1;
        value += this.readEscape(start);
        chunkStart = this.position;
        continue;
      }
      this.position += 1;
    }
    this.error("Unterminated string.", start);
  }
  readEscape(stringStart) {
    const body = this.body;
    const ch = body[this.position];
    const simple = {
      '"': '"',
      "/": "/",
      "\\": "\\",
      b: "\b",
      f: "\f",
      n: "\n",
      r: "\r",
      t: "\t",
    };
    if (ch !== undefined && Object.hasOwn(simple, ch)) {
      this.position += 1;
      return simple[ch];
    }
    if (ch === "u") {
      if (body[this.position + 1] === "{") {
        const close = body.indexOf("}", this.position + 2);
        if (close === -1) {
          this.error("Invalid unicode escape sequence.", this.position);
        }
        const hex = body.slice(this.position + 2, close);
        if (!/^[0-9A-Fa-f]+$/.test(hex)) {
          this.error("Invalid unicode escape sequence.", this.position);
        }
        const codePoint = parseInt(hex, 16);
        if (codePoint > 0x10ffff) {
          this.error("Invalid unicode escape sequence.", this.position);
        }
        this.position = close + 1;
        return String.fromCodePoint(codePoint);
      }
      const hex = body.slice(this.position + 1, this.position + 5);
      if (!/^[0-9A-Fa-f]{4}$/.test(hex)) {
        this.error("Invalid unicode escape sequence.", this.position);
      }
      const codeUnit = parseInt(hex, 16);
      this.position += 5;
      if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
        if (body[this.position] === "\\" && body[this.position + 1] === "u") {
          const hex2 = body.slice(this.position + 2, this.position + 6);
          if (/^[0-9A-Fa-f]{4}$/.test(hex2)) {
            const low = parseInt(hex2, 16);
            if (low >= 0xdc00 && low <= 0xdfff) {
              this.position += 6;
              return String.fromCharCode(codeUnit, low);
            }
          }
        }
      }
      return String.fromCharCode(codeUnit);
    }
    this.error(
      "Invalid character escape sequence: \\" + (ch ?? "") + ".",
      stringStart,
    );
  }
  readBlockString() {
    const body = this.body;
    const start = this.position;
    const startLine = this.line;
    const startColumn = this.column;
    this.position += 3;
    let raw = "";
    let chunkStart = this.position;
    while (this.position < body.length) {
      if (body.startsWith('\\"""', this.position)) {
        raw += body.slice(chunkStart, this.position) + '"""';
        this.position += 4;
        chunkStart = this.position;
        continue;
      }
      if (body.startsWith('"""', this.position)) {
        raw += body.slice(chunkStart, this.position);
        this.position += 3;
        const value = dedentBlockString(raw);
        const token = {
          kind: TokenKind.BLOCK_STRING,
          value,
          start,
          end: this.position,
          line: startLine,
          column: startColumn,
        };
        const consumed = body.slice(start, this.position);
        const newlineCount = (consumed.match(/\n/g) ?? []).length;
        if (newlineCount > 0) {
          this.line += newlineCount;
          this.lineStart = start + consumed.lastIndexOf("\n") + 1;
        }
        return token;
      }
      const code = body.charCodeAt(this.position);
      if (code < 0x20 && code !== 9 && code !== 10 && code !== 13) {
        this.error(
          "Invalid character within block string: " +
            JSON.stringify(body[this.position]) +
            ".",
          this.position,
        );
      }
      this.position += 1;
    }
    this.error("Unterminated string.", start);
  }
}
export function dedentBlockString(raw) {
  const lines = raw.split(/\r\n|[\n\r]/);
  let commonIndent = null;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const indent = leadingWhitespace(line);
    if (indent < line.length) {
      if (commonIndent === null || indent < commonIndent) {
        commonIndent = indent;
      }
      if (commonIndent === 0) {
        break;
      }
    }
  }
  const dedented = lines.map((line, index) => {
    if (index === 0 || !commonIndent) {
      return line;
    }
    return line.slice(commonIndent);
  });
  while (dedented.length > 0 && isBlankLine(dedented[0])) {
    dedented.shift();
  }
  while (dedented.length > 0 && isBlankLine(dedented[dedented.length - 1])) {
    dedented.pop();
  }
  return dedented.join("\n");
}
function leadingWhitespace(line) {
  let count = 0;
  while (count < line.length && (line[count] === " " || line[count] === "\t")) {
    count += 1;
  }
  return count;
}
function isBlankLine(line) {
  return leadingWhitespace(line) === line.length;
}
export function tokenize(source) {
  const lexer = new Lexer(source);
  const tokens = [];
  let token = lexer.advance();
  while (token.kind !== TokenKind.EOF) {
    tokens.push(token);
    token = lexer.advance();
  }
  tokens.push(token);
  return { tokens, comments: lexer.comments };
}
