import { PawSyntaxError } from './errors.mjs';
export const KEYWORDS = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
  'delete', 'do', 'else', 'export', 'extends', 'finally', 'for', 'function',
  'if', 'import', 'in', 'instanceof', 'new', 'return', 'super', 'switch',
  'this', 'throw', 'try', 'typeof', 'var', 'void', 'while', 'with', 'yield',
  'let', 'static', 'get', 'set', 'of', 'async', 'await', 'from', 'as',
]);
const PUNCTUATORS = [
  '>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>' , '&&=', '||=', '??=',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=',
  '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>',
  '+', '-', '*', '/', '%', '(', ')', '[', ']', '{', '}', ';', ',', '.', '<', '>',
  '=', '!', '~', '?', ':', '&', '|', '^',
];
export function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}
export function isIdentStart(ch) {
  if (!ch) return false;
  if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) return true;
  if (ch === '_' || ch === '$') return true;
  return ch.charCodeAt(0) > 127;
}
export function isIdentPart(ch) {
  return isIdentStart(ch) || isDigit(ch);
}
export class Lexer {
  constructor(source, sourceName = '<anonymous>') {
    this.source = String(source);
    this.sourceName = sourceName;
    this.pos = 0;
    this.line = 1;
    this.col = 1;
    this.templateStack = [];
    this.braceStack = [];
    this.tokens = null;
  }
  error(message, line = this.line, col = this.col) {
    return new PawSyntaxError(message, line, col, this.sourceName);
  }
  peek(offset = 0) {
    return this.source[this.pos + offset] || '';
  }
  advance(count = 1) {
    for (let i = 0; i < count; i += 1) {
      const ch = this.source[this.pos];
      if (ch === undefined) return;
      this.pos += 1;
      if (ch === '\n') {
        this.line += 1;
        this.col = 1;
      } else {
        this.col += 1;
      }
    }
  }
  tokenize() {
    if (this.tokens) return this.tokens;
    const out = [];
    for (;;) {
      const token = this.nextToken();
      out.push(token);
      if (token.type === 'eof') break;
    }
    this.tokens = out;
    return out;
  }
  skipWhitespaceAndComments() {
    for (;;) {
      const ch = this.peek();
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\v' || ch === '\u00a0') {
        this.advance();
        continue;
      }
      if (ch === '/' && this.peek(1) === '/') {
        while (this.peek() && this.peek() !== '\n') this.advance();
        continue;
      }
      if (ch === '/' && this.peek(1) === '*') {
        const startLine = this.line;
        const startCol = this.col;
        this.advance(2);
        let closed = false;
        while (this.peek()) {
          if (this.peek() === '*' && this.peek(1) === '/') {
            this.advance(2);
            closed = true;
            break;
          }
          this.advance();
        }
        if (!closed) throw this.error('Unterminated comment', startLine, startCol);
        continue;
      }
      if (ch === '#' && this.pos === 0 && this.peek(1) === '!') {
        while (this.peek() && this.peek() !== '\n') this.advance();
        continue;
      }
      return;
    }
  }
  nextToken() {
    this.skipWhitespaceAndComments();
    const line = this.line;
    const col = this.col;
    const ch = this.peek();
    if (!ch) return { type: 'eof', value: '<eof>', line, col };
    if (ch === '}' && this.templateStack.length > 0) {
      const top = this.templateStack[this.templateStack.length - 1];
      if (top.braceDepth === 0) {
        this.templateStack.pop();
        return this.readTemplatePart(line, col, true);
      }
      top.braceDepth -= 1;
    }
    if (ch === '{' && this.templateStack.length > 0) {
      this.templateStack[this.templateStack.length - 1].braceDepth += 1;
    }
    if (isDigit(ch) || (ch === '.' && isDigit(this.peek(1)))) return this.readNumber(line, col);
    if (ch === '"' || ch === "'") return this.readString(line, col);
    if (ch === '`') return this.readTemplatePart(line, col, false);
    if (ch === '#' && isIdentStart(this.peek(1))) {
      this.advance();
      const name = this.readIdentifierText();
      return { type: 'ident', value: `#${name}`, line, col, private: true };
    }
    if (isIdentStart(ch)) {
      const name = this.readIdentifierText();
      if (name === 'true' || name === 'false') return { type: 'bool', value: name === 'true', line, col };
      if (name === 'null') return { type: 'null', value: null, line, col };
      if (KEYWORDS.has(name)) return { type: 'keyword', value: name, line, col };
      return { type: 'ident', value: name, line, col };
    }
    for (const punct of PUNCTUATORS) {
      if (this.source.startsWith(punct, this.pos)) {
        if (punct === '?.' && isDigit(this.peek(2))) continue;
        this.advance(punct.length);
        return { type: 'punct', value: punct, line, col };
      }
    }
    throw this.error(`Unexpected character '${ch}'`, line, col);
  }
  readIdentifierText() {
    let text = '';
    while (isIdentPart(this.peek())) {
      text += this.peek();
      this.advance();
    }
    return text;
  }
  readNumber(line, col) {
    let text = '';
    if (this.peek() === '0' && (this.peek(1) === 'x' || this.peek(1) === 'X')) {
      text += this.peek();
      this.advance();
      text += this.peek();
      this.advance();
      let digits = 0;
      while (/[0-9a-fA-F_]/.test(this.peek())) {
        if (this.peek() !== '_') digits += 1;
        text += this.peek();
        this.advance();
      }
      if (digits === 0) throw this.error('Invalid hexadecimal number', line, col);
      return { type: 'num', value: parseInt(text.replace(/_/g, ''), 16), raw: text, line, col };
    }
    if (this.peek() === '0' && (this.peek(1) === 'b' || this.peek(1) === 'B')) {
      this.advance(2);
      let digits = '';
      while (this.peek() === '0' || this.peek() === '1' || this.peek() === '_') {
        if (this.peek() !== '_') digits += this.peek();
        this.advance();
      }
      if (!digits) throw this.error('Invalid binary number', line, col);
      return { type: 'num', value: parseInt(digits, 2), raw: `0b${digits}`, line, col };
    }
    if (this.peek() === '0' && (this.peek(1) === 'o' || this.peek(1) === 'O')) {
      this.advance(2);
      let digits = '';
      while ((this.peek() >= '0' && this.peek() <= '7') || this.peek() === '_') {
        if (this.peek() !== '_') digits += this.peek();
        this.advance();
      }
      if (!digits) throw this.error('Invalid octal number', line, col);
      return { type: 'num', value: parseInt(digits, 8), raw: `0o${digits}`, line, col };
    }
    while (isDigit(this.peek()) || this.peek() === '_') {
      text += this.peek();
      this.advance();
    }
    if (this.peek() === '.') {
      text += '.';
      this.advance();
      while (isDigit(this.peek()) || this.peek() === '_') {
        text += this.peek();
        this.advance();
      }
    }
    if (this.peek() === 'e' || this.peek() === 'E') {
      text += this.peek();
      this.advance();
      if (this.peek() === '+' || this.peek() === '-') {
        text += this.peek();
        this.advance();
      }
      if (!isDigit(this.peek())) throw this.error('Invalid exponent in number', line, col);
      while (isDigit(this.peek()) || this.peek() === '_') {
        text += this.peek();
        this.advance();
      }
    }
    if (isIdentStart(this.peek())) throw this.error('Identifier directly after number', line, col);
    return { type: 'num', value: Number(text.replace(/_/g, '')), raw: text, line, col };
  }
  readEscape() {
    const ch = this.peek();
    if (!ch) return '';
    this.advance();
    switch (ch) {
      case 'n': return '\n';
      case 't': return '\t';
      case 'r': return '\r';
      case 'b': return '\b';
      case 'f': return '\f';
      case 'v': return '\v';
      case '0': return '\0';
      case '\n': return '';
      case '\r':
        if (this.peek() === '\n') this.advance();
        return '';
      case 'x': {
        let hex = '';
        for (let i = 0; i < 2; i += 1) {
          if (!/[0-9a-fA-F]/.test(this.peek())) throw this.error('Invalid hexadecimal escape');
          hex += this.peek();
          this.advance();
        }
        return String.fromCharCode(parseInt(hex, 16));
      }
      case 'u': {
        if (this.peek() === '{') {
          this.advance();
          let hex = '';
          while (this.peek() && this.peek() !== '}') {
            hex += this.peek();
            this.advance();
          }
          if (this.peek() !== '}') throw this.error('Invalid unicode escape');
          this.advance();
          const code = parseInt(hex, 16);
          if (!hex || code > 0x10ffff) throw this.error('Invalid unicode code point');
          return String.fromCodePoint(code);
        }
        let hex = '';
        for (let i = 0; i < 4; i += 1) {
          if (!/[0-9a-fA-F]/.test(this.peek())) throw this.error('Invalid unicode escape');
          hex += this.peek();
          this.advance();
        }
        return String.fromCharCode(parseInt(hex, 16));
      }
      default: return ch;
    }
  }
  readString(line, col) {
    const quote = this.peek();
    this.advance();
    let value = '';
    for (;;) {
      const ch = this.peek();
      if (!ch || ch === '\n') throw this.error('Unterminated string literal', line, col);
      if (ch === quote) {
        this.advance();
        break;
      }
      if (ch === '\\') {
        this.advance();
        value += this.readEscape();
        continue;
      }
      value += ch;
      this.advance();
    }
    return { type: 'str', value, line, col };
  }
  readTemplatePart(line, col, isContinuation) {
    this.advance();
    let cooked = '';
    let raw = '';
    for (;;) {
      const ch = this.peek();
      if (!ch) throw this.error('Unterminated template literal', line, col);
      if (ch === '`') {
        this.advance();
        const kind = isContinuation ? 'tail' : 'nosub';
        return { type: 'template', value: cooked, raw, kind, line, col };
      }
      if (ch === '$' && this.peek(1) === '{') {
        this.advance(2);
        this.templateStack.push({ braceDepth: 0 });
        const kind = isContinuation ? 'middle' : 'head';
        return { type: 'template', value: cooked, raw, kind, line, col };
      }
      if (ch === '\\') {
        raw += ch;
        this.advance();
        const escStart = this.pos;
        const cookedChar = this.readEscape();
        raw += this.source.slice(escStart, this.pos);
        cooked += cookedChar;
        continue;
      }
      if (ch === '\r') {
        cooked += '\n';
        raw += '\n';
        this.advance();
        if (this.peek() === '\n') this.advance();
        continue;
      }
      cooked += ch;
      raw += ch;
      this.advance();
    }
  }
}
export function tokenize(source, sourceName = '<anonymous>') {
  return new Lexer(source, sourceName).tokenize();
}
export function describeToken(token) {
  if (!token) return '<none>';
  if (token.type === 'eof') return 'end of input';
  if (token.type === 'str') return `string ${JSON.stringify(token.value)}`;
  if (token.type === 'num') return `number ${token.raw}`;
  if (token.type === 'template') return `template ${token.kind}`;
  return `'${token.value}'`;
}
