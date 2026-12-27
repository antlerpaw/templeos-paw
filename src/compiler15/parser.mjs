import {
  arrayLiteralNode, assignmentNode, blockNode, byteArrayLiteralNode,
  cascadeMessage, cascadeNode, dynamicArrayNode, literalNode, messageNode,
  methodNode, returnNode, selfNode, sequenceNode, superNode, variableNode,
} from './ast.mjs';
import { ParseError } from './errors.mjs';
import { tokenize } from './lexer.mjs';
import { characterFor, internSymbol } from './values.mjs';
export class Parser {
  constructor(source) {
    this.source = String(source ?? '');
    this.tokens = tokenize(this.source);
    this.index = 0;
  }
  current() {
    return this.tokens[this.index];
  }
  peek(ahead = 1) {
    return this.tokens[Math.min(this.index + ahead, this.tokens.length - 1)];
  }
  advance() {
    const token = this.current();
    if (this.index < this.tokens.length - 1) {
      this.index += 1;
    }
    return token;
  }
  atEof() {
    return this.current().type === 'eof';
  }
  check(type, value) {
    const token = this.current();
    return token.type === type && (value === undefined || token.value === value);
  }
  match(type, value) {
    if (this.check(type, value)) {
      return this.advance();
    }
    return null;
  }
  expect(type, what) {
    if (this.check(type)) {
      return this.advance();
    }
    this.fail(`Expected ${what ?? type}`, what ?? type);
    return null;
  }
  fail(message, expected = null) {
    const token = this.current();
    throw new ParseError(message, token.position, expected, token.describe());
  }
  parseProgram() {
    const sequence = this.parseSequence([]);
    if (!this.atEof()) {
      this.fail('Unexpected input after expression', 'end of input');
    }
    return sequence;
  }
  parseSequence(endTypes) {
    const temps = this.parseTempsIfPresent();
    const statements = [];
    while (!this.atEof() && !endTypes.includes(this.current().type)) {
      if (this.check('period')) {
        this.advance();
        continue;
      }
      statements.push(this.parseStatement());
      if (this.check('period')) {
        this.advance();
      } else {
        break;
      }
    }
    return sequenceNode(temps, statements, statements[0]?.position ?? null);
  }
  parseTempsIfPresent() {
    if (!this.check('binary', '|')) {
      return [];
    }
    this.advance();
    const temps = [];
    while (this.check('identifier')) {
      temps.push(this.advance().value);
    }
    if (!this.match('binary', '|')) {
      this.fail('Expected closing | after temporary variables', '|');
    }
    return temps;
  }
  parseStatement() {
    if (this.check('return')) {
      const token = this.advance();
      const value = this.parseExpressionWithCascade();
      return returnNode(value, token.position);
    }
    if (this.check('identifier') && this.peek().type === 'assign') {
      const nameToken = this.advance();
      if (['self', 'super', 'true', 'false', 'nil'].includes(nameToken.value)) {
        throw new ParseError(`Cannot assign to ${nameToken.value}`, nameToken.position);
      }
      this.advance();
      const value = this.parseStatementValue();
      return assignmentNode(nameToken.value, value, nameToken.position);
    }
    return this.parseExpressionWithCascade();
  }
  parseStatementValue() {
    if (this.check('identifier') && this.peek().type === 'assign') {
      const nameToken = this.advance();
      this.advance();
      const value = this.parseStatementValue();
      return assignmentNode(nameToken.value, value, nameToken.position);
    }
    return this.parseExpressionWithCascade();
  }
  parseExpressionWithCascade() {
    const expression = this.parseKeywordExpression();
    if (!this.check('semicolon')) {
      return expression;
    }
    if (expression.type !== 'Message') {
      this.fail('Cascade ; requires a message send before it', 'message send');
    }
    const receiver = expression.receiver;
    const messages = [cascadeMessage(expression.selector, expression.args, expression.position)];
    while (this.match('semicolon')) {
      messages.push(this.parseCascadeMessage());
    }
    return cascadeNode(receiver, messages, expression.position);
  }
  parseCascadeMessage() {
    if (this.check('keyword')) {
      let selector = '';
      const args = [];
      while (this.check('keyword')) {
        selector += this.advance().value;
        args.push(this.parseBinaryExpression());
      }
      return cascadeMessage(selector, args);
    }
    if (this.check('binary')) {
      const selector = this.advance().value;
      const arg = this.parseUnaryExpression();
      return cascadeMessage(selector, [arg]);
    }
    if (this.check('identifier')) {
      const selector = this.advance().value;
      return cascadeMessage(selector, []);
    }
    this.fail('Expected a message after cascade ;', 'message');
    return null;
  }
  parseKeywordExpression() {
    const receiver = this.parseBinaryExpression();
    if (!this.check('keyword')) {
      return receiver;
    }
    let selector = '';
    const args = [];
    const position = this.current().position;
    while (this.check('keyword')) {
      selector += this.advance().value;
      args.push(this.parseBinaryExpression());
    }
    return messageNode(receiver, selector, args, position);
  }
  parseBinaryExpression() {
    let left = this.parseUnaryExpression();
    while (this.check('binary')) {
      const operator = this.advance();
      const right = this.parseUnaryExpression();
      left = messageNode(left, operator.value, [right], operator.position);
    }
    return left;
  }
  parseUnaryExpression() {
    let receiver = this.parsePrimary();
    while (this.check('identifier')) {
      const selector = this.advance();
      receiver = messageNode(receiver, selector.value, [], selector.position);
    }
    return receiver;
  }
  parsePrimary() {
    const token = this.current();
    switch (token.type) {
      case 'number':
        this.advance();
        return literalNode(token.value, token.position);
      case 'string':
        this.advance();
        return literalNode(token.value, token.position);
      case 'symbol':
        this.advance();
        return literalNode(token.value, token.position);
      case 'character':
        this.advance();
        return literalNode(token.value, token.position);
      case 'identifier':
        return this.parseIdentifierPrimary();
      case 'binary':
        return this.parseNegativeNumber();
      case 'lparen': {
        this.advance();
        const inner = this.parseStatementValue();
        this.expect('rparen', ')');
        return inner;
      }
      case 'lbracket':
        return this.parseBlock();
      case 'lbrace':
        return this.parseDynamicArray();
      case 'arrayStart':
        return this.parseArrayLiteral();
      case 'byteArrayStart':
        return this.parseByteArrayLiteral();
      default:
        this.fail('Expected an expression', 'expression');
        return null;
    }
  }
  parseIdentifierPrimary() {
    const token = this.advance();
    if (token.value === 'true') return literalNode(true, token.position);
    if (token.value === 'false') return literalNode(false, token.position);
    if (token.value === 'nil') return literalNode(null, token.position);
    if (token.value === 'self') return selfNode(token.position);
    if (token.value === 'super') return superNode(token.position);
    return variableNode(token.value, token.position);
  }
  parseNegativeNumber() {
    const token = this.current();
    if (token.value === '-' && this.peek().type === 'number') {
      this.advance();
      const numberToken = this.advance();
      return literalNode(-numberToken.value, token.position);
    }
    this.fail('Expected an expression', 'expression');
    return null;
  }
  parseBlock() {
    const start = this.expect('lbracket', '[');
    const params = [];
    while (this.check('colon')) {
      this.advance();
      const name = this.expect('identifier', 'block parameter name');
      params.push(name.value);
    }
    if (params.length > 0) {
      if (!this.match('binary', '|')) {
        this.fail('Expected | after block parameters', '|');
      }
    }
    const body = this.parseSequence(['rbracket']);
    this.expect('rbracket', ']');
    return blockNode(params, body.temps, body, start.position);
  }
  parseDynamicArray() {
    const start = this.expect('lbrace', '{');
    const elements = [];
    while (!this.check('rbrace')) {
      if (this.atEof()) {
        this.fail('Unterminated dynamic array {', '}');
      }
      elements.push(this.parseStatementValue());
      if (!this.match('period')) {
        break;
      }
      if (this.check('rbrace')) {
        break;
      }
    }
    this.expect('rbrace', '}');
    return dynamicArrayNode(elements, start.position);
  }
  parseArrayLiteral() {
    const start = this.expect('arrayStart', '#(');
    const elements = [];
    while (!this.check('rparen')) {
      if (this.atEof()) {
        this.fail('Unterminated literal array #(', ')');
      }
      elements.push(this.parseLiteralArrayElement());
    }
    this.advance();
    return arrayLiteralNode(elements, start.position);
  }
  parseLiteralArrayElement() {
    const token = this.current();
    if (token.type === 'arrayStart') {
      return this.parseArrayLiteral();
    }
    if (token.type === 'byteArrayStart') {
      return this.parseByteArrayLiteral();
    }
    if (token.type === 'number') {
      this.advance();
      return token.value;
    }
    if (token.type === 'binary' && token.value === '-' && this.peek().type === 'number') {
      this.advance();
      return -this.advance().value;
    }
    if (token.type === 'string') {
      this.advance();
      return token.value;
    }
    if (token.type === 'symbol') {
      this.advance();
      return token.value;
    }
    if (token.type === 'character') {
      this.advance();
      return token.value;
    }
    if (token.type === 'identifier') {
      this.advance();
      if (token.value === 'true') return true;
      if (token.value === 'false') return false;
      if (token.value === 'nil') return null;
      return internSymbol(token.value);
    }
    if (token.type === 'keyword') {
      let name = '';
      while (this.check('keyword')) {
        name += this.advance().value;
      }
      return internSymbol(name);
    }
    if (token.type === 'binary') {
      this.advance();
      return internSymbol(token.value);
    }
    this.fail('Expected a literal inside #()', 'literal');
    return null;
  }
  parseByteArrayLiteral() {
    const start = this.expect('byteArrayStart', '#[');
    const bytes = [];
    while (!this.check('rbracket')) {
      if (this.atEof()) {
        this.fail('Unterminated byte array #[', ']');
      }
      const token = this.expect('number', 'byte value 0-255');
      if (!Number.isInteger(token.value) || token.value < 0 || token.value > 255) {
        throw new ParseError(`Byte value out of range: ${token.value}`, token.position);
      }
      bytes.push(token.value);
    }
    this.advance();
    return byteArrayLiteralNode(bytes, start.position);
  }
  parseMethod() {
    const header = this.parseMethodHeader();
    const pragmas = [];
    while (this.check('pragma')) {
      pragmas.push(this.advance().value);
    }
    const body = this.parseSequence([]);
    if (!this.atEof()) {
      this.fail('Unexpected input after method body', 'end of input');
    }
    return methodNode(header.selector, header.params, body.temps, body, {
      pragmas,
      source: this.source,
      position: header.position,
    });
  }
  parseMethodHeader() {
    const token = this.current();
    if (token.type === 'identifier') {
      this.advance();
      return { selector: token.value, params: [], position: token.position };
    }
    if (token.type === 'binary') {
      this.advance();
      const param = this.expect('identifier', 'binary method argument name');
      return { selector: token.value, params: [param.value], position: token.position };
    }
    if (token.type === 'keyword') {
      let selector = '';
      const params = [];
      while (this.check('keyword')) {
        selector += this.advance().value;
        const param = this.expect('identifier', 'keyword method argument name');
        params.push(param.value);
      }
      return { selector, params, position: token.position };
    }
    this.fail('Expected a method selector', 'method selector');
    return null;
  }
}
export function parseExpression(source) {
  return new Parser(source).parseProgram();
}
export function parseMethodSource(source) {
  return new Parser(source).parseMethod();
}
export function parseStatements(source) {
  return parseExpression(source).statements;
}
export function tryParseExpression(source) {
  try {
    return { ok: true, ast: parseExpression(source), error: null };
  } catch (error) {
    return { ok: false, ast: null, error };
  }
}
export function tryParseMethod(source) {
  try {
    return { ok: true, ast: parseMethodSource(source), error: null };
  } catch (error) {
    return { ok: false, ast: null, error };
  }
}
export function parseSelectorPattern(source) {
  const parser = new Parser(source);
  const header = parser.parseMethodHeader();
  return header;
}
export function splitChunks(source) {
  const text = String(source ?? '');
  const chunks = [];
  let current = '';
  let inString = false;
  let inComment = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1] ?? '';
    if (inString) {
      current += char;
      if (char === "'" && next === "'") {
        current += next;
        index += 1;
      } else if (char === "'") {
        inString = false;
      }
      continue;
    }
    if (inComment) {
      current += char;
      if (char === '"' && next === '"') {
        current += next;
        index += 1;
      } else if (char === '"') {
        inComment = false;
      }
      continue;
    }
    if (char === "'") {
      inString = true;
      current += char;
      continue;
    }
    if (char === '"') {
      inComment = true;
      current += char;
      continue;
    }
    if (char === '$' && next) {
      current += char + next;
      index += 1;
      continue;
    }
    if (char === '!') {
      chunks.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim().length > 0) {
    chunks.push(current);
  }
  return chunks;
}
export function characterLiteral(char) {
  return characterFor(char);
}
