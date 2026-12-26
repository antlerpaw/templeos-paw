// Recursive-descent parser with precedence climbing for expressions.
//
// Grammar (all values are i64; strings are addresses):
//   program    := item*
//   item       := 'extern' 'fn' name '(' params ')' ';'
//               | 'fn' name '(' params ')' block
//               | 'const' name '=' (int | '-' int | string) ';'
//   statement  := 'let' name ('=' expr)? ';'
//               | 'if' '(' expr ')' block ('else' (block | if-statement))?
//               | 'while' '(' expr ')' block
//               | 'return' expr? ';'
//               | 'break' ';' | 'continue' ';'
//               | block
//               | expr ';'
//   expr       := assignment
//   assignment := name ('=' | '+=' | ...) assignment | logicOr
//   logicOr    := logicAnd ('||' logicAnd)*
//   ... usual C-like precedence down to unary and calls.

import { tokenize, describeToken } from './lexer.mjs';

export class ParseError extends Error {
  constructor(message, token) {
    super(`${token.line}:${token.column}: ${message}`);
    this.name = 'ParseError';
    this.line = token.line;
    this.column = token.column;
  }
}

const BINARY_PRECEDENCE = {
  '||': 1,
  '&&': 2,
  '|': 3,
  '^': 4,
  '&': 5,
  '==': 6, '!=': 6,
  '<': 7, '<=': 7, '>': 7, '>=': 7,
  '<<': 8, '>>': 8,
  '+': 9, '-': 9,
  '*': 10, '/': 10, '%': 10,
};

const COMPOUND_ASSIGNMENTS = {
  '+=': '+', '-=': '-', '*=': '*', '/=': '/', '%=': '%',
  '&=': '&', '|=': '|', '^=': '^', '<<=': '<<', '>>=': '>>',
};

export class Parser {
  constructor(source) {
    this.tokens = typeof source === 'string' ? tokenize(source) : source;
    this.index = 0;
  }

  current() {
    return this.tokens[this.index];
  }

  peek(offset = 1) {
    return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)];
  }

  advance() {
    const token = this.current();
    if (token.type !== 'eof') this.index += 1;
    return token;
  }

  error(message, token = this.current()) {
    throw new ParseError(message, token);
  }

  check(value) {
    const token = this.current();
    return (token.type === 'op' || token.type === 'keyword') && token.value === value;
  }

  match(value) {
    if (!this.check(value)) return false;
    this.advance();
    return true;
  }

  expect(value) {
    if (!this.check(value)) {
      this.error(`expected '${value}' but found ${describeToken(this.current())}`);
    }
    return this.advance();
  }

  expectIdent(what = 'identifier') {
    const token = this.current();
    if (token.type !== 'ident') {
      this.error(`expected ${what} but found ${describeToken(token)}`);
    }
    this.advance();
    return token;
  }

  parseProgram() {
    const items = [];
    while (this.current().type !== 'eof') {
      items.push(this.parseItem());
    }
    return { kind: 'program', items };
  }

  parseItem() {
    if (this.check('extern')) return this.parseExtern();
    if (this.check('fn')) return this.parseFunction();
    if (this.check('const')) return this.parseGlobalConst();
    this.error(`expected 'fn', 'extern' or 'const' but found ${describeToken(this.current())}`);
    return null;
  }

  parseParameterList() {
    this.expect('(');
    const params = [];
    if (!this.check(')')) {
      for (;;) {
        const token = this.expectIdent('parameter name');
        if (params.includes(token.value)) {
          this.error(`duplicate parameter '${token.value}'`, token);
        }
        params.push(token.value);
        if (!this.match(',')) break;
      }
    }
    this.expect(')');
    return params;
  }

  parseExtern() {
    const start = this.expect('extern');
    this.expect('fn');
    const name = this.expectIdent('extern function name');
    const params = this.parseParameterList();
    this.expect(';');
    return { kind: 'extern', name: name.value, params, line: start.line, column: start.column };
  }

  parseFunction() {
    const start = this.expect('fn');
    const name = this.expectIdent('function name');
    const params = this.parseParameterList();
    const body = this.parseBlock();
    return {
      kind: 'function', name: name.value, params, body,
      line: start.line, column: start.column,
    };
  }

  parseGlobalConst() {
    const start = this.expect('const');
    const name = this.expectIdent('constant name');
    this.expect('=');
    let value;
    let isString = false;
    if (this.current().type === 'string') {
      value = this.advance().value;
      isString = true;
    } else {
      let sign = 1n;
      if (this.match('-')) sign = -1n;
      const token = this.current();
      if (token.type !== 'int') {
        this.error(`global const needs an integer or string literal, found ${describeToken(token)}`);
      }
      this.advance();
      value = sign * token.value;
    }
    this.expect(';');
    return {
      kind: 'globalConst', name: name.value, value, isString,
      line: start.line, column: start.column,
    };
  }

  parseBlock() {
    const start = this.expect('{');
    const statements = [];
    while (!this.check('}')) {
      if (this.current().type === 'eof') this.error('unterminated block', start);
      statements.push(this.parseStatement());
    }
    this.expect('}');
    return { kind: 'block', statements, line: start.line, column: start.column };
  }

  parseStatement() {
    if (this.check('{')) return this.parseBlock();
    if (this.check('let')) return this.parseLet();
    if (this.check('if')) return this.parseIf();
    if (this.check('while')) return this.parseWhile();
    if (this.check('return')) return this.parseReturn();
    if (this.check('break')) {
      const token = this.advance();
      this.expect(';');
      return { kind: 'break', line: token.line, column: token.column };
    }
    if (this.check('continue')) {
      const token = this.advance();
      this.expect(';');
      return { kind: 'continue', line: token.line, column: token.column };
    }
    const expr = this.parseExpression();
    this.expect(';');
    return { kind: 'exprStatement', expr, line: expr.line, column: expr.column };
  }

  parseLet() {
    const start = this.expect('let');
    const name = this.expectIdent('variable name');
    let init = null;
    if (this.match('=')) init = this.parseExpression();
    this.expect(';');
    return {
      kind: 'let', name: name.value, init,
      line: start.line, column: start.column,
    };
  }

  parseIf() {
    const start = this.expect('if');
    this.expect('(');
    const condition = this.parseExpression();
    this.expect(')');
    const thenBranch = this.parseBlock();
    let elseBranch = null;
    if (this.match('else')) {
      elseBranch = this.check('if') ? this.parseIf() : this.parseBlock();
    }
    return {
      kind: 'if', condition, thenBranch, elseBranch,
      line: start.line, column: start.column,
    };
  }

  parseWhile() {
    const start = this.expect('while');
    this.expect('(');
    const condition = this.parseExpression();
    this.expect(')');
    const body = this.parseBlock();
    return {
      kind: 'while', condition, body,
      line: start.line, column: start.column,
    };
  }

  parseReturn() {
    const start = this.expect('return');
    let value = null;
    if (!this.check(';')) value = this.parseExpression();
    this.expect(';');
    return { kind: 'return', value, line: start.line, column: start.column };
  }

  parseExpression() {
    return this.parseAssignment();
  }

  parseAssignment() {
    const lhs = this.parseBinary(1);
    const token = this.current();
    const isAssign = token.type === 'op' && (token.value === '=' || Object.hasOwn(COMPOUND_ASSIGNMENTS, token.value));
    if (!isAssign) return lhs;
    if (lhs.kind !== 'name') {
      this.error('left side of assignment must be a variable name', token);
    }
    this.advance();
    const rhs = this.parseAssignment();
    if (token.value === '=') {
      return {
        kind: 'assign', name: lhs.name, value: rhs,
        line: lhs.line, column: lhs.column,
      };
    }
    return {
      kind: 'assign', name: lhs.name,
      value: {
        kind: 'binary', operator: COMPOUND_ASSIGNMENTS[token.value],
        left: { kind: 'name', name: lhs.name, line: lhs.line, column: lhs.column },
        right: rhs, line: token.line, column: token.column,
      },
      line: lhs.line, column: lhs.column,
    };
  }

  parseBinary(minPrecedence) {
    let left = this.parseUnary();
    for (;;) {
      const token = this.current();
      if (token.type !== 'op') return left;
      const precedence = BINARY_PRECEDENCE[token.value];
      if (precedence === undefined || precedence < minPrecedence) return left;
      this.advance();
      // All binary operators here are left-associative.
      const right = this.parseBinary(precedence + 1);
      left = {
        kind: 'binary', operator: token.value, left, right,
        line: token.line, column: token.column,
      };
    }
  }

  parseUnary() {
    const token = this.current();
    if (token.type === 'op' && ['-', '!', '~', '+'].includes(token.value)) {
      this.advance();
      const operand = this.parseUnary();
      if (token.value === '+') return operand;
      return {
        kind: 'unary', operator: token.value, operand,
        line: token.line, column: token.column,
      };
    }
    return this.parsePostfix();
  }

  parsePostfix() {
    let expr = this.parsePrimary();
    while (this.check('(')) {
      if (expr.kind !== 'name') {
        this.error('only a named function can be called');
      }
      const start = this.advance();
      const args = [];
      if (!this.check(')')) {
        for (;;) {
          args.push(this.parseExpression());
          if (!this.match(',')) break;
        }
      }
      this.expect(')');
      expr = {
        kind: 'call', name: expr.name, args,
        line: start.line, column: start.column,
      };
    }
    return expr;
  }

  parsePrimary() {
    const token = this.current();
    if (token.type === 'int') {
      this.advance();
      return { kind: 'int', value: token.value, line: token.line, column: token.column };
    }
    if (token.type === 'string') {
      this.advance();
      return { kind: 'string', value: token.value, line: token.line, column: token.column };
    }
    if (token.type === 'ident') {
      this.advance();
      return { kind: 'name', name: token.value, line: token.line, column: token.column };
    }
    if (this.check('true') || this.check('false')) {
      this.advance();
      return {
        kind: 'int', value: token.value === 'true' ? 1n : 0n,
        line: token.line, column: token.column,
      };
    }
    if (this.match('(')) {
      const expr = this.parseExpression();
      this.expect(')');
      return expr;
    }
    this.error(`expected an expression but found ${describeToken(token)}`);
    return null;
  }
}

export function parse(source) {
  return new Parser(source).parseProgram();
}

// Depth-first walk over every AST node; visitor may return false to
// prune a subtree.
export function walkAst(node, visitor) {
  if (!node || typeof node !== 'object') return;
  if (visitor(node) === false) return;
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const child of value) walkAst(child, visitor);
    } else if (value && typeof value === 'object' && typeof value.kind === 'string') {
      walkAst(value, visitor);
    }
  }
}

export function collectCalls(program) {
  const calls = [];
  walkAst(program, (node) => {
    if (node.kind === 'call') calls.push(node);
  });
  return calls;
}

function printExpr(node) {
  switch (node.kind) {
    case 'int': return node.value.toString();
    case 'string': return JSON.stringify(node.value);
    case 'name': return node.name;
    case 'unary': return `(${node.operator}${printExpr(node.operand)})`;
    case 'binary': return `(${printExpr(node.left)} ${node.operator} ${printExpr(node.right)})`;
    case 'assign': return `(${node.name} = ${printExpr(node.value)})`;
    case 'call': return `${node.name}(${node.args.map(printExpr).join(', ')})`;
    default: throw new Error(`cannot print expression kind ${node.kind}`);
  }
}

function printStatement(node, indent, lines) {
  const pad = '  '.repeat(indent);
  switch (node.kind) {
    case 'block':
      lines.push(`${pad}{`);
      for (const stmt of node.statements) printStatement(stmt, indent + 1, lines);
      lines.push(`${pad}}`);
      break;
    case 'let':
      lines.push(`${pad}let ${node.name}${node.init ? ` = ${printExpr(node.init)}` : ''};`);
      break;
    case 'if':
      lines.push(`${pad}if (${printExpr(node.condition)})`);
      printStatement(node.thenBranch, indent, lines);
      if (node.elseBranch) {
        lines.push(`${pad}else`);
        printStatement(node.elseBranch, indent, lines);
      }
      break;
    case 'while':
      lines.push(`${pad}while (${printExpr(node.condition)})`);
      printStatement(node.body, indent, lines);
      break;
    case 'return':
      lines.push(`${pad}return${node.value ? ` ${printExpr(node.value)}` : ''};`);
      break;
    case 'break':
      lines.push(`${pad}break;`);
      break;
    case 'continue':
      lines.push(`${pad}continue;`);
      break;
    case 'exprStatement':
      lines.push(`${pad}${printExpr(node.expr)};`);
      break;
    default:
      throw new Error(`cannot print statement kind ${node.kind}`);
  }
}

export function prettyPrint(program) {
  const lines = [];
  for (const item of program.items) {
    if (item.kind === 'extern') {
      lines.push(`extern fn ${item.name}(${item.params.join(', ')});`);
    } else if (item.kind === 'globalConst') {
      const value = item.isString ? JSON.stringify(item.value) : item.value.toString();
      lines.push(`const ${item.name} = ${value};`);
    } else if (item.kind === 'function') {
      lines.push(`fn ${item.name}(${item.params.join(', ')})`);
      printStatement(item.body, 0, lines);
    } else {
      throw new Error(`cannot print item kind ${item.kind}`);
    }
  }
  return lines.join('\n');
}
