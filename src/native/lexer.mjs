// Lexer for the small native source language.
//
//   fn add(a, b) { return a + b; }
//   const MSG = "hi\n";
//   extern fn puts(s);
//   fn main() { let x = add(2, 3); while (x < 10) { x = x + 1; } return x; }
//
// Every value is a signed 64-bit integer; a string literal evaluates to
// the address of its NUL-terminated bytes in .rodata.

export const KEYWORDS = new Set([
  'fn', 'let', 'if', 'else', 'while', 'return', 'const', 'extern',
  'true', 'false', 'break', 'continue',
]);

export class LexError extends Error {
  constructor(message, line, column) {
    super(`${line}:${column}: ${message}`);
    this.name = 'LexError';
    this.line = line;
    this.column = column;
  }
}

const THREE_CHAR_OPS = ['<<=', '>>='];
const TWO_CHAR_OPS = [
  '==', '!=', '<=', '>=', '&&', '||', '<<', '>>',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
];
const ONE_CHAR_OPS = new Set('+-*/%<>=!&|^~(){}[],;:'.split(''));

function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}

function isIdentStart(ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
}

function isIdentPart(ch) {
  return isIdentStart(ch) || isDigit(ch);
}

function digitValue(ch) {
  if (ch >= '0' && ch <= '9') return ch.charCodeAt(0) - 48;
  if (ch >= 'a' && ch <= 'f') return ch.charCodeAt(0) - 87;
  if (ch >= 'A' && ch <= 'F') return ch.charCodeAt(0) - 55;
  return -1;
}

const SIMPLE_ESCAPES = {
  n: '\n', t: '\t', r: '\r', '0': '\0', '\\': '\\', '"': '"', "'": "'", a: '\x07', b: '\b', f: '\f', v: '\v',
};

export class Lexer {
  constructor(source) {
    if (typeof source !== 'string') throw new TypeError('source must be a string');
    this.source = source;
    this.pos = 0;
    this.line = 1;
    this.column = 1;
  }

  error(message, line = this.line, column = this.column) {
    throw new LexError(message, line, column);
  }

  peek(offset = 0) {
    return this.source[this.pos + offset] ?? '';
  }

  advance() {
    const ch = this.source[this.pos++];
    if (ch === '\n') {
      this.line += 1;
      this.column = 1;
    } else {
      this.column += 1;
    }
    return ch;
  }

  skipWhitespaceAndComments() {
    for (;;) {
      const ch = this.peek();
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        this.advance();
        continue;
      }
      if (ch === '/' && this.peek(1) === '/') {
        while (this.peek() !== '' && this.peek() !== '\n') this.advance();
        continue;
      }
      if (ch === '/' && this.peek(1) === '*') {
        const startLine = this.line;
        const startColumn = this.column;
        this.advance();
        this.advance();
        let closed = false;
        while (this.peek() !== '') {
          if (this.peek() === '*' && this.peek(1) === '/') {
            this.advance();
            this.advance();
            closed = true;
            break;
          }
          this.advance();
        }
        if (!closed) this.error('unterminated block comment', startLine, startColumn);
        continue;
      }
      return;
    }
  }

  readNumber(startLine, startColumn) {
    let radix = 10;
    if (this.peek() === '0' && (this.peek(1) === 'x' || this.peek(1) === 'X')) {
      radix = 16;
      this.advance();
      this.advance();
    } else if (this.peek() === '0' && (this.peek(1) === 'b' || this.peek(1) === 'B')) {
      radix = 2;
      this.advance();
      this.advance();
    } else if (this.peek() === '0' && (this.peek(1) === 'o' || this.peek(1) === 'O')) {
      radix = 8;
      this.advance();
      this.advance();
    }
    let text = '';
    let sawDigit = false;
    while (this.peek() !== '') {
      const ch = this.peek();
      if (ch === '_') {
        this.advance();
        continue;
      }
      const value = digitValue(ch);
      if (value < 0 || value >= radix) break;
      text += ch;
      sawDigit = true;
      this.advance();
    }
    if (!sawDigit) this.error('expected digits after radix prefix', startLine, startColumn);
    if (isIdentStart(this.peek())) {
      this.error(`invalid character '${this.peek()}' in number literal`);
    }
    const value = BigInt(radix === 10 ? text : `${radix === 16 ? '0x' : radix === 2 ? '0b' : '0o'}${text}`);
    if (value > 0xffffffffffffffffn) {
      this.error('integer literal exceeds 64 bits', startLine, startColumn);
    }
    return { type: 'int', value, line: startLine, column: startColumn };
  }

  readEscape(startLine, startColumn) {
    // The backslash has already been consumed.
    const ch = this.peek();
    if (ch === '') this.error('unterminated escape sequence', startLine, startColumn);
    if (Object.hasOwn(SIMPLE_ESCAPES, ch)) {
      this.advance();
      return SIMPLE_ESCAPES[ch];
    }
    if (ch === 'x') {
      this.advance();
      let hex = '';
      for (let i = 0; i < 2; i += 1) {
        const d = digitValue(this.peek());
        if (d < 0 || d >= 16) this.error('\\x escape needs two hex digits');
        hex += this.advance();
      }
      return String.fromCharCode(parseInt(hex, 16));
    }
    if (ch === 'u') {
      this.advance();
      if (this.peek() !== '{') this.error('\\u escape needs {code point}');
      this.advance();
      let hex = '';
      while (this.peek() !== '' && this.peek() !== '}') {
        const d = digitValue(this.peek());
        if (d < 0 || d >= 16) this.error('invalid hex digit in \\u escape');
        hex += this.advance();
      }
      if (this.peek() !== '}') this.error('unterminated \\u escape', startLine, startColumn);
      this.advance();
      const codePoint = parseInt(hex || '0', 16);
      if (codePoint > 0x10ffff) this.error('unicode code point out of range', startLine, startColumn);
      return String.fromCodePoint(codePoint);
    }
    this.error(`unknown escape sequence \\${ch}`);
    return '';
  }

  readString(startLine, startColumn) {
    this.advance(); // opening quote
    let value = '';
    for (;;) {
      const ch = this.peek();
      if (ch === '') this.error('unterminated string literal', startLine, startColumn);
      if (ch === '\n') this.error('newline in string literal', startLine, startColumn);
      if (ch === '"') {
        this.advance();
        break;
      }
      if (ch === '\\') {
        this.advance();
        value += this.readEscape(startLine, startColumn);
        continue;
      }
      value += this.advance();
    }
    return { type: 'string', value, line: startLine, column: startColumn };
  }

  readChar(startLine, startColumn) {
    this.advance(); // opening '
    let value;
    if (this.peek() === '\\') {
      this.advance();
      value = this.readEscape(startLine, startColumn);
    } else if (this.peek() === "'" || this.peek() === '' || this.peek() === '\n') {
      this.error('empty or unterminated character literal', startLine, startColumn);
    } else {
      value = this.advance();
    }
    if (this.peek() !== "'") this.error('character literal must hold one character', startLine, startColumn);
    this.advance();
    const code = value.codePointAt(0);
    return { type: 'int', value: BigInt(code), line: startLine, column: startColumn };
  }

  nextToken() {
    this.skipWhitespaceAndComments();
    const line = this.line;
    const column = this.column;
    const ch = this.peek();
    if (ch === '') return { type: 'eof', value: null, line, column };
    if (isDigit(ch)) return this.readNumber(line, column);
    if (ch === '"') return this.readString(line, column);
    if (ch === "'") return this.readChar(line, column);
    if (isIdentStart(ch)) {
      let name = '';
      while (isIdentPart(this.peek())) name += this.advance();
      const type = KEYWORDS.has(name) ? 'keyword' : 'ident';
      return { type, value: name, line, column };
    }
    for (const op of THREE_CHAR_OPS) {
      if (this.source.startsWith(op, this.pos)) {
        for (let i = 0; i < op.length; i += 1) this.advance();
        return { type: 'op', value: op, line, column };
      }
    }
    for (const op of TWO_CHAR_OPS) {
      if (this.source.startsWith(op, this.pos)) {
        this.advance();
        this.advance();
        return { type: 'op', value: op, line, column };
      }
    }
    if (ONE_CHAR_OPS.has(ch)) {
      this.advance();
      return { type: 'op', value: ch, line, column };
    }
    this.error(`unexpected character '${ch}'`, line, column);
    return null;
  }

  tokenizeAll() {
    const tokens = [];
    for (;;) {
      const token = this.nextToken();
      tokens.push(token);
      if (token.type === 'eof') return tokens;
    }
  }
}

export function tokenize(source) {
  return new Lexer(source).tokenizeAll();
}

export function describeToken(token) {
  if (!token) return '<none>';
  if (token.type === 'eof') return 'end of input';
  if (token.type === 'int') return `integer ${token.value}`;
  if (token.type === 'string') return `string ${JSON.stringify(token.value)}`;
  return `'${token.value}'`;
}

export function encodeStringBytes(value) {
  // UTF-8 encode without depending on Buffer (Node ESM, zero deps;
  // TextEncoder is a platform global, not a dependency).
  return new TextEncoder().encode(value);
}
