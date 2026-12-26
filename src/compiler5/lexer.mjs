import { LexError, makePos } from './errors.mjs';

export const KEYWORDS = new Set([
  'let', 'in', 'where', 'case', 'of', 'if', 'then', 'else',
  'data', 'type', 'class', 'instance', 'deriving', 'do',
  'module', 'import', 'forall',
]);
const OPERATOR_CHARS = '+-*/%=<>!&|:.^$#@~?\\';
export class Token {
  constructor(type, value, pos, indent = 0) {
    this.type = type;
    this.value = value;
    this.pos = pos;
    this.indent = indent;
  }
  toString() {
    return `${this.type}(${JSON.stringify(this.value)})@${this.pos.line}:${this.pos.col}`;
  }
}
function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}
function isAlpha(ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
}
function isIdentChar(ch) {
  return isAlpha(ch) || isDigit(ch) || ch === "'";
}
export class Lexer {
  constructor(source) {
    this.source = String(source);
    this.index = 0;
    this.line = 1;
    this.col = 1;
    this.tokens = [];
    this.lineStartIndent = 0;
    this.atLineStart = true;
  }
  pos() {
    return makePos(this.line, this.col, this.index);
  }
  peek(offset = 0) {
    return this.source[this.index + offset] ?? '';
  }
  advance() {
    const ch = this.source[this.index];
    this.index += 1;
    if (ch === '\n') {
      this.line += 1;
      this.col = 1;
      this.atLineStart = true;
    } else {
      this.col += 1;
    }
    return ch;
  }
  error(message, pos = this.pos()) {
    throw new LexError(message, pos);
  }
  push(type, value, pos, indent = 0) {
    const token = new Token(type, value, pos, indent);
    this.tokens.push(token);
    return token;
  }
  skipBlockComment() {
    const start = this.pos();
    this.advance();
    this.advance();
    let depth = 1;
    while (this.index < this.source.length && depth > 0) {
      if (this.peek() === '{' && this.peek(1) === '-') {
        depth += 1;
        this.advance();
        this.advance();
      } else if (this.peek() === '-' && this.peek(1) === '}') {
        depth -= 1;
        this.advance();
        this.advance();
      } else {
        this.advance();
      }
    }
    if (depth > 0) {
      this.error('unterminated block comment', start);
    }
  }
  skipLineComment() {
    while (this.index < this.source.length && this.peek() !== '\n') {
      this.advance();
    }
  }
  readEscape() {
    const start = this.pos();
    const ch = this.advance();
    switch (ch) {
      case 'n': return '\n';
      case 't': return '\t';
      case 'r': return '\r';
      case '0': return '\0';
      case '\\': return '\\';
      case '"': return '"';
      case "'": return "'";
      case 'a': return '\x07';
      case 'b': return '\b';
      case 'f': return '\f';
      case 'v': return '\v';
      case 'x': {
        let hex = '';
        while (/[0-9a-fA-F]/.test(this.peek()) && hex.length < 6) {
          hex += this.advance();
        }
        if (!hex) this.error('expected hex digits after \\x', start);
        return String.fromCodePoint(parseInt(hex, 16));
      }
      case 'u': {
        if (this.peek() === '{') {
          this.advance();
          let hex = '';
          while (this.peek() !== '}' && this.peek() !== '') hex += this.advance();
          if (this.peek() !== '}') this.error('unterminated \\u{...} escape', start);
          this.advance();
          return String.fromCodePoint(parseInt(hex, 16));
        }
        let hex = '';
        for (let i = 0; i < 4; i += 1) {
          if (!/[0-9a-fA-F]/.test(this.peek())) this.error('bad \\u escape', start);
          hex += this.advance();
        }
        return String.fromCharCode(parseInt(hex, 16));
      }
      default:
        if (isDigit(ch)) {
          let digits = ch;
          while (isDigit(this.peek())) digits += this.advance();
          return String.fromCodePoint(parseInt(digits, 10));
        }
        this.error(`unknown escape \\${ch}`, start);
        return ch;
    }
  }
  readString() {
    const start = this.pos();
    this.advance();
    let value = '';
    while (true) {
      const ch = this.peek();
      if (ch === '') this.error('unterminated string literal', start);
      if (ch === '\n') this.error('newline in string literal', start);
      if (ch === '"') {
        this.advance();
        break;
      }
      if (ch === '\\') {
        this.advance();
        if (this.peek() === '\n') {
          this.advance();
          while (this.peek() === ' ' || this.peek() === '\t') this.advance();
          continue;
        }
        value += this.readEscape();
      } else {
        value += this.advance();
      }
    }
    this.push('string', value, start);
  }
  readChar() {
    const start = this.pos();
    this.advance();
    let value;
    if (this.peek() === '\\') {
      this.advance();
      value = this.readEscape();
    } else if (this.peek() === "'" || this.peek() === '\n' || this.peek() === '') {
      this.error('empty or unterminated character literal', start);
    } else {
      value = this.advance();
    }
    if (this.peek() !== "'") {
      this.error('character literal must contain exactly one character', start);
    }
    this.advance();
    this.push('char', value, start);
  }
  readNumber() {
    const start = this.pos();
    let text = '';
    let isFloat = false;
    if (this.peek() === '0' && (this.peek(1) === 'x' || this.peek(1) === 'X')) {
      text += this.advance();
      text += this.advance();
      let digits = '';
      while (/[0-9a-fA-F_]/.test(this.peek())) digits += this.advance();
      if (!digits) this.error('expected hex digits', start);
      this.push('int', parseInt(digits.replace(/_/g, ''), 16), start);
      return;
    }
    if (this.peek() === '0' && (this.peek(1) === 'b' || this.peek(1) === 'B')) {
      this.advance();
      this.advance();
      let digits = '';
      while (/[01_]/.test(this.peek())) digits += this.advance();
      if (!digits) this.error('expected binary digits', start);
      this.push('int', parseInt(digits.replace(/_/g, ''), 2), start);
      return;
    }
    while (isDigit(this.peek()) || this.peek() === '_') {
      text += this.advance();
    }
    if (this.peek() === '.' && isDigit(this.peek(1))) {
      isFloat = true;
      text += this.advance();
      while (isDigit(this.peek()) || this.peek() === '_') text += this.advance();
    }
    if (this.peek() === 'e' || this.peek() === 'E') {
      const next = this.peek(1);
      const next2 = this.peek(2);
      if (isDigit(next) || ((next === '+' || next === '-') && isDigit(next2))) {
        isFloat = true;
        text += this.advance();
        if (this.peek() === '+' || this.peek() === '-') text += this.advance();
        while (isDigit(this.peek())) text += this.advance();
      }
    }
    const clean = text.replace(/_/g, '');
    if (isFloat) {
      this.push('float', parseFloat(clean), start);
    } else {
      this.push('int', parseInt(clean, 10), start);
    }
  }
  readIdent() {
    const start = this.pos();
    let text = '';
    while (isIdentChar(this.peek())) {
      text += this.advance();
    }
    if (text === '_') {
      this.push('wildcard', '_', start);
      return;
    }
    if (KEYWORDS.has(text)) {
      this.push('keyword', text, start);
      return;
    }
    if (/^[A-Z]/.test(text)) {
      this.push('ctor', text, start);
      return;
    }
    this.push('ident', text, start);
  }
  readOperator() {
    const start = this.pos();
    let text = '';
    while (OPERATOR_CHARS.includes(this.peek()) && this.peek() !== '') {
      if (text === '-' && this.peek() === '-') break;
      if (text === '{' ) break;
      text += this.advance();
      if (text === '->' || text === '<-' || text === '=>' || text === '::') break;
      if (text === '..') break;
      if (text === '@') break;
      if (text === '\\') break;
      if (text.length >= 3) break;
    }
    if (text === '->') this.push('arrow', text, start);
    else if (text === '<-') this.push('larrow', text, start);
    else if (text === '=>') this.push('darrow', text, start);
    else if (text === '::') this.push('dcolon', text, start);
    else if (text === '..') this.push('dotdot', text, start);
    else if (text === '@') this.push('at', text, start);
    else if (text === '\\') this.push('lambda', text, start);
    else if (text === '=') this.push('equals', text, start);
    else if (text === '|') this.push('bar', text, start);
    else this.push('op', text, start);
  }
  tokenize() {
    while (this.index < this.source.length) {
      const ch = this.peek();
      const start = this.pos();
      if (ch === '\n') {
        this.advance();
        let indent = 0;
        while (this.peek() === ' ' || this.peek() === '\t') {
          indent += this.peek() === '\t' ? 4 : 1;
          this.advance();
        }
        if (this.peek() === '\n' || this.peek() === '') continue;
        if (this.peek() === '-' && this.peek(1) === '-') continue;
        const last = this.tokens[this.tokens.length - 1];
        if (last && last.type !== 'nl') {
          this.push('nl', '\n', start, indent);
        } else if (last && last.type === 'nl') {
          last.indent = indent;
        }
        continue;
      }
      if (ch === ' ' || ch === '\t' || ch === '\r') {
        this.advance();
        continue;
      }
      if (ch === '-' && this.peek(1) === '-' && !OPERATOR_CHARS.includes(this.peek(2) || ' ')) {
        this.skipLineComment();
        continue;
      }
      if (ch === '{' && this.peek(1) === '-') {
        this.skipBlockComment();
        continue;
      }
      if ('()[]{},;'.includes(ch)) {
        this.advance();
        const types = {
          '(': 'lparen', ')': 'rparen', '[': 'lbracket', ']': 'rbracket',
          '{': 'lbrace', '}': 'rbrace', ',': 'comma', ';': 'semi',
        };
        this.push(types[ch], ch, start);
        continue;
      }
      if (ch === '"') {
        this.readString();
        continue;
      }
      if (ch === "'") {
        this.readChar();
        continue;
      }
      if (isDigit(ch)) {
        this.readNumber();
        continue;
      }
      if (isAlpha(ch)) {
        this.readIdent();
        continue;
      }
      if (OPERATOR_CHARS.includes(ch)) {
        this.readOperator();
        continue;
      }
      this.error(`unexpected character ${JSON.stringify(ch)}`, start);
    }
    this.push('eof', '', this.pos());
    return this.tokens;
  }
}
export function tokenize(source) {
  return new Lexer(source).tokenize();
}
export function stripNewlines(tokens) {
  return tokens.filter((t) => t.type !== 'nl');
}
export function describeToken(token) {
  if (!token) return 'end of input';
  if (token.type === 'eof') return 'end of input';
  if (token.type === 'nl') return 'newline';
  return JSON.stringify(String(token.value));
}
