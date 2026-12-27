import { LexError, positionFromOffset } from './errors.mjs';
import { characterFor, internSymbol } from './values.mjs';
export const BINARY_SELECTOR_CHARS = '+-*/\\~<>=@%&|?,!';
export const TOKEN_TYPES = Object.freeze([
  'number', 'string', 'symbol', 'character', 'identifier', 'keyword',
  'binary', 'assign', 'return', 'period', 'semicolon', 'colon',
  'lparen', 'rparen', 'lbracket', 'rbracket', 'lbrace', 'rbrace',
  'arrayStart', 'byteArrayStart', 'eof',
]);
export class Token {
  constructor(type, value, offset, source, extra = {}) {
    this.type = type;
    this.value = value;
    this.offset = offset;
    this.position = positionFromOffset(source, offset);
    Object.assign(this, extra);
  }
  describe() {
    if (this.type === 'eof') return 'end of input';
    if (this.type === 'identifier') return `identifier ${this.value}`;
    if (this.type === 'keyword') return `keyword ${this.value}`;
    if (this.type === 'binary') return `binary selector ${this.value}`;
    if (this.type === 'string') return `string '${this.value}'`;
    if (this.type === 'number') return `number ${this.value}`;
    if (this.type === 'symbol') return `symbol #${this.value.name}`;
    return `${this.type} ${this.value ?? ''}`.trim();
  }
  isBinary(selector) {
    return this.type === 'binary' && (selector === undefined || this.value === selector);
  }
  isKeyword(keyword) {
    return this.type === 'keyword' && (keyword === undefined || this.value === keyword);
  }
  isIdentifier(name) {
    return this.type === 'identifier' && (name === undefined || this.value === name);
  }
}
function isDigit(char) {
  return char >= '0' && char <= '9';
}
function isLetter(char) {
  return /[A-Za-z_]/.test(char ?? '');
}
function isIdentifierChar(char) {
  return /[A-Za-z0-9_]/.test(char ?? '');
}
export class Lexer {
  constructor(source) {
    this.source = String(source ?? '');
    this.index = 0;
    this.tokens = [];
  }
  get length() {
    return this.source.length;
  }
  peekChar(ahead = 0) {
    return this.source[this.index + ahead] ?? '';
  }
  advance(count = 1) {
    this.index += count;
  }
  position(offset = this.index) {
    return positionFromOffset(this.source, offset);
  }
  fail(message, offset = this.index) {
    throw new LexError(message, this.position(offset));
  }
  push(type, value, offset, extra = {}) {
    const token = new Token(type, value, offset, this.source, extra);
    this.tokens.push(token);
    return token;
  }
  skipWhitespaceAndComments() {
    let progressed = true;
    while (progressed) {
      progressed = false;
      while (this.index < this.length && /\s/.test(this.peekChar())) {
        this.advance();
        progressed = true;
      }
      if (this.peekChar() === '"') {
        this.skipComment();
        progressed = true;
      }
    }
  }
  skipComment() {
    const start = this.index;
    this.advance();
    while (this.index < this.length) {
      const char = this.peekChar();
      if (char === '"') {
        if (this.peekChar(1) === '"') {
          this.advance(2);
          continue;
        }
        this.advance();
        return;
      }
      this.advance();
    }
    this.fail('Unterminated comment', start);
  }
  readString() {
    const start = this.index;
    this.advance();
    let result = '';
    while (this.index < this.length) {
      const char = this.peekChar();
      if (char === "'") {
        if (this.peekChar(1) === "'") {
          result += "'";
          this.advance(2);
          continue;
        }
        this.advance();
        return this.push('string', result, start);
      }
      result += char;
      this.advance();
    }
    this.fail('Unterminated string literal', start);
    return null;
  }
  readCharacter() {
    const start = this.index;
    this.advance();
    if (this.index >= this.length) {
      this.fail('Character literal $ must be followed by a character', start);
    }
    const char = [...this.source.slice(this.index)][0];
    this.advance(char.length);
    return this.push('character', characterFor(char), start);
  }
  readNumber() {
    const start = this.index;
    let text = '';
    while (isDigit(this.peekChar()) || this.peekChar() === '_') {
      if (this.peekChar() !== '_') text += this.peekChar();
      this.advance();
    }
    if (this.peekChar() === 'r' && text.length > 0) {
      const radix = Number.parseInt(text, 10);
      if (radix < 2 || radix > 36) {
        this.fail(`Invalid radix ${radix}`, start);
      }
      this.advance();
      let digits = '';
      while (/[0-9A-Za-z_]/.test(this.peekChar())) {
        if (this.peekChar() !== '_') digits += this.peekChar();
        this.advance();
      }
      if (digits.length === 0) {
        this.fail('Radix number must have digits after r', start);
      }
      const value = Number.parseInt(digits, radix);
      if (Number.isNaN(value)) {
        this.fail(`Invalid radix number ${text}r${digits}`, start);
      }
      return this.push('number', value, start, { raw: `${text}r${digits}`, isFloat: false });
    }
    let isFloat = false;
    if (this.peekChar() === '.' && isDigit(this.peekChar(1))) {
      isFloat = true;
      text += '.';
      this.advance();
      while (isDigit(this.peekChar()) || this.peekChar() === '_') {
        if (this.peekChar() !== '_') text += this.peekChar();
        this.advance();
      }
    }
    if (this.peekChar() === 'e' || this.peekChar() === 'E') {
      const next = this.peekChar(1);
      const afterSign = this.peekChar(2);
      if (isDigit(next) || ((next === '-' || next === '+') && isDigit(afterSign))) {
        isFloat = true;
        text += 'e';
        this.advance();
        if (this.peekChar() === '-' || this.peekChar() === '+') {
          text += this.peekChar();
          this.advance();
        }
        while (isDigit(this.peekChar())) {
          text += this.peekChar();
          this.advance();
        }
      }
    }
    const value = isFloat ? Number.parseFloat(text) : Number.parseInt(text, 10);
    return this.push('number', value, start, { raw: text, isFloat });
  }
  readIdentifierOrKeyword() {
    const start = this.index;
    let name = '';
    while (isIdentifierChar(this.peekChar())) {
      name += this.peekChar();
      this.advance();
    }
    if (this.peekChar() === ':' && this.peekChar(1) !== '=') {
      this.advance();
      return this.push('keyword', `${name}:`, start);
    }
    return this.push('identifier', name, start);
  }
  readSymbolOrArray() {
    const start = this.index;
    this.advance();
    const char = this.peekChar();
    if (char === '(') {
      this.advance();
      return this.push('arrayStart', '#(', start);
    }
    if (char === '[') {
      this.advance();
      return this.push('byteArrayStart', '#[', start);
    }
    if (char === "'") {
      this.advance();
      let name = '';
      while (this.index < this.length) {
        const current = this.peekChar();
        if (current === "'") {
          if (this.peekChar(1) === "'") {
            name += "'";
            this.advance(2);
            continue;
          }
          this.advance();
          return this.push('symbol', internSymbol(name), start);
        }
        name += current;
        this.advance();
      }
      this.fail('Unterminated quoted symbol', start);
    }
    if (isLetter(char)) {
      let name = '';
      while (true) {
        while (isIdentifierChar(this.peekChar())) {
          name += this.peekChar();
          this.advance();
        }
        if (this.peekChar() === ':' && isLetter(this.peekChar(1))) {
          name += ':';
          this.advance();
          continue;
        }
        if (this.peekChar() === ':') {
          name += ':';
          this.advance();
        }
        break;
      }
      return this.push('symbol', internSymbol(name), start);
    }
    if (char !== '' && BINARY_SELECTOR_CHARS.includes(char)) {
      let selector = '';
      while (this.peekChar() !== '' && BINARY_SELECTOR_CHARS.includes(this.peekChar())) {
        selector += this.peekChar();
        this.advance();
      }
      return this.push('symbol', internSymbol(selector), start);
    }
    this.fail('Expected a symbol, #( or #[ after #', start);
    return null;
  }
  readBinarySelector() {
    const start = this.index;
    let selector = '';
    while (this.peekChar() !== '' && BINARY_SELECTOR_CHARS.includes(this.peekChar())) {
      selector += this.peekChar();
      this.advance();
    }
    return this.push('binary', selector, start);
  }
  tokenize() {
    while (true) {
      this.skipWhitespaceAndComments();
      const start = this.index;
      if (this.index >= this.length) {
        this.push('eof', null, start);
        break;
      }
      const char = this.peekChar();
      const next = this.peekChar(1);
      if (isDigit(char)) {
        this.readNumber();
        continue;
      }
      if (isLetter(char)) {
        this.readIdentifierOrKeyword();
        continue;
      }
      if (char === "'") {
        this.readString();
        continue;
      }
      if (char === '$') {
        this.readCharacter();
        continue;
      }
      if (char === '#') {
        this.readSymbolOrArray();
        continue;
      }
      if (char === ':' && next === '=') {
        this.advance(2);
        this.push('assign', ':=', start);
        continue;
      }
      if (char === '<' && next !== '=' && this.looksLikePragma()) {
        this.readPragma();
        continue;
      }
      if (char !== '' && BINARY_SELECTOR_CHARS.includes(char)) {
        this.readBinarySelector();
        continue;
      }
      const single = {
        '^': 'return',
        '.': 'period',
        ';': 'semicolon',
        ':': 'colon',
        '(': 'lparen',
        ')': 'rparen',
        '[': 'lbracket',
        ']': 'rbracket',
        '{': 'lbrace',
        '}': 'rbrace',
      };
      if (single[char]) {
        this.advance();
        this.push(single[char], char, start);
        continue;
      }
      this.fail(`Unexpected character ${JSON.stringify(char)}`, start);
    }
    return this.tokens;
  }
  looksLikePragma() {
    const rest = this.source.slice(this.index, this.index + 32);
    return /^<\s*[A-Za-z_][A-Za-z0-9_]*\s*:/.test(rest);
  }
  readPragma() {
    const start = this.index;
    const closing = this.source.indexOf('>', this.index);
    if (closing === -1) {
      this.fail('Unterminated pragma', start);
    }
    const inner = this.source.slice(this.index + 1, closing).trim();
    this.index = closing + 1;
    const match = inner.match(/^([A-Za-z_][A-Za-z0-9_]*:)\s*'([^']*)'$/);
    if (match) {
      return this.push('pragma', { keyword: match[1], value: match[2] }, start);
    }
    return this.push('pragma', { keyword: inner, value: null }, start);
  }
}
export function tokenize(source) {
  return new Lexer(source).tokenize();
}
export function tokenizeWithoutEof(source) {
  return tokenize(source).filter((token) => token.type !== 'eof');
}
export function describeTokens(tokens) {
  return tokens.map((token) => token.describe()).join(' ');
}
export function countTokensByType(tokens) {
  const counts = {};
  for (const token of tokens) {
    counts[token.type] = (counts[token.type] ?? 0) + 1;
  }
  return counts;
}
export function findTokenAtOffset(tokens, offset) {
  let found = null;
  for (const token of tokens) {
    if (token.offset <= offset) {
      found = token;
    } else {
      break;
    }
  }
  return found;
}
export function bracketBalance(source) {
  const stack = [];
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const closers = new Set([')', ']', '}']);
  let inString = false;
  let inComment = false;
  const text = String(source ?? '');
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1] ?? '';
    if (inString) {
      if (char === "'" && next === "'") index += 1;
      else if (char === "'") inString = false;
      continue;
    }
    if (inComment) {
      if (char === '"' && next === '"') index += 1;
      else if (char === '"') inComment = false;
      continue;
    }
    if (char === "'") inString = true;
    else if (char === '"') inComment = true;
    else if (char === '$') index += 1;
    else if (pairs[char]) stack.push(pairs[char]);
    else if (closers.has(char)) {
      if (stack.pop() !== char) {
        return { balanced: false, depth: stack.length, error: `mismatched ${char}` };
      }
    }
  }
  return {
    balanced: stack.length === 0 && !inString && !inComment,
    depth: stack.length,
    inString,
    inComment,
    expected: stack[stack.length - 1] ?? null,
  };
}
export function stripComments(source) {
  const text = String(source ?? '');
  let result = '';
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === "'") {
      result += char;
      index += 1;
      while (index < text.length) {
        result += text[index];
        if (text[index] === "'" && text[index + 1] === "'") {
          result += text[index + 1];
          index += 2;
          continue;
        }
        if (text[index] === "'") {
          index += 1;
          break;
        }
        index += 1;
      }
      continue;
    }
    if (char === '"') {
      index += 1;
      while (index < text.length) {
        if (text[index] === '"' && text[index + 1] === '"') {
          index += 2;
          continue;
        }
        if (text[index] === '"') {
          index += 1;
          break;
        }
        index += 1;
      }
      result += ' ';
      continue;
    }
    if (char === '$' && index + 1 < text.length) {
      result += char + text[index + 1];
      index += 2;
      continue;
    }
    result += char;
    index += 1;
  }
  return result;
}
export function isBinarySelectorText(text) {
  return typeof text === 'string' && text.length > 0 && [...text].every((char) => BINARY_SELECTOR_CHARS.includes(char));
}
