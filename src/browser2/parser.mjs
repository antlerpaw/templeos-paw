import { tokenize, describeToken } from './lexer.mjs';
import { PawSyntaxError } from './errors.mjs';
import { validateAst } from './ast.mjs';
const CONTEXTUAL = new Set(['let', 'static', 'get', 'set', 'of', 'async', 'await', 'from', 'as']);
const BINARY_PRECEDENCE = {
  '??': 3, '||': 4, '&&': 5, '|': 6, '^': 7, '&': 8,
  '==': 9, '!=': 9, '===': 9, '!==': 9,
  '<': 10, '>': 10, '<=': 10, '>=': 10, in: 10, instanceof: 10,
  '<<': 11, '>>': 11, '>>>': 11, '+': 12, '-': 12,
  '*': 13, '/': 13, '%': 13, '**': 14,
};
const ASSIGNMENT_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '**=', '<<=', '>>=', '>>>=', '&=', '|=', '^=', '&&=', '||=', '??=']);
export class Parser {
  constructor(source, options = {}) {
    this.source = String(source);
    this.sourceName = options.sourceName || '<anonymous>';
    this.sourceType = options.sourceType || 'script';
    this.tokens = tokenize(this.source, this.sourceName);
    this.pos = 0;
    this.noIn = 0;
    this.functionDepth = 0;
    this.loopDepth = 0;
    this.switchDepth = 0;
  }
  get current() {
    return this.tokens[this.pos];
  }
  peek(offset = 1) {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }
  advance() {
    const token = this.current;
    if (this.pos < this.tokens.length - 1) this.pos += 1;
    return token;
  }
  error(message, token = this.current) {
    return new PawSyntaxError(message, token.line, token.col, this.sourceName);
  }
  isPunct(value, token = this.current) {
    return token.type === 'punct' && token.value === value;
  }
  isKeyword(value, token = this.current) {
    return token.type === 'keyword' && token.value === value;
  }
  isIdentLike(token = this.current) {
    return token.type === 'ident' || (token.type === 'keyword' && CONTEXTUAL.has(token.value));
  }
  matchPunct(value) {
    if (this.isPunct(value)) {
      this.advance();
      return true;
    }
    return false;
  }
  matchKeyword(value) {
    if (this.isKeyword(value)) {
      this.advance();
      return true;
    }
    return false;
  }
  expectPunct(value) {
    if (!this.isPunct(value)) throw this.error(`Expected '${value}' but found ${describeToken(this.current)}`);
    return this.advance();
  }
  expectKeyword(value) {
    if (!this.isKeyword(value)) throw this.error(`Expected '${value}' but found ${describeToken(this.current)}`);
    return this.advance();
  }
  node(type, fields, token) {
    return { type, ...fields, line: token ? token.line : this.current.line, col: token ? token.col : this.current.col };
  }
  parseProgram() {
    const start = this.current;
    const body = [];
    while (this.current.type !== 'eof') {
      body.push(this.parseTopLevel());
    }
    const program = this.node('Program', { body, sourceType: this.sourceType }, start);
    validateAst(program, this.sourceName);
    return program;
  }
  parseTopLevel() {
    if (this.isKeyword('import') && !this.isPunct('(', this.peek()) && !this.isPunct('.', this.peek())) {
      if (this.sourceType !== 'module') throw this.error('Cannot use import statement outside a module');
      return this.parseImport();
    }
    if (this.isKeyword('export')) {
      if (this.sourceType !== 'module') throw this.error('Cannot use export statement outside a module');
      return this.parseExport();
    }
    return this.parseStatement();
  }
  parseImport() {
    const start = this.expectKeyword('import');
    const specifiers = [];
    if (this.current.type === 'str') {
      const source = this.advance().value;
      this.consumeSemicolon();
      return this.node('ImportDecl', { specifiers, source }, start);
    }
    if (this.isPunct('*')) {
      this.advance();
      this.expectContextual('as');
      specifiers.push({ kind: 'namespace', local: this.parseIdentifierName(), imported: '*' });
    } else if (this.isPunct('{')) {
      specifiers.push(...this.parseImportSpecifiers());
    } else {
      const local = this.parseIdentifierName();
      specifiers.push({ kind: 'default', local, imported: 'default' });
      if (this.matchPunct(',')) {
        if (this.isPunct('*')) {
          this.advance();
          this.expectContextual('as');
          specifiers.push({ kind: 'namespace', local: this.parseIdentifierName(), imported: '*' });
        } else {
          specifiers.push(...this.parseImportSpecifiers());
        }
      }
    }
    this.expectContextual('from');
    if (this.current.type !== 'str') throw this.error('Expected module specifier string');
    const source = this.advance().value;
    this.consumeSemicolon();
    return this.node('ImportDecl', { specifiers, source }, start);
  }
  parseImportSpecifiers() {
    const specifiers = [];
    this.expectPunct('{');
    while (!this.isPunct('}')) {
      const imported = this.parseIdentifierName(true);
      let local = imported;
      if (this.isKeyword('as')) {
        this.advance();
        local = this.parseIdentifierName();
      }
      specifiers.push({ kind: 'named', local, imported });
      if (!this.matchPunct(',')) break;
      if (this.isPunct('}')) break;
    }
    this.expectPunct('}');
    return specifiers;
  }
  parseExport() {
    const start = this.expectKeyword('export');
    if (this.matchKeyword('default')) {
      if (this.isKeyword('function') || this.isKeyword('class')) {
        const declaration = this.isKeyword('function') ? this.parseFunction(true, true) : this.parseClass(true, true);
        return this.node('ExportDefault', { declaration }, start);
      }
      const declaration = this.parseAssignment();
      this.consumeSemicolon();
      return this.node('ExportDefault', { declaration }, start);
    }
    if (this.isPunct('*')) {
      this.advance();
      let exported = null;
      if (this.isKeyword('as')) {
        this.advance();
        exported = this.parseIdentifierName(true);
      }
      this.expectContextual('from');
      if (this.current.type !== 'str') throw this.error('Expected module specifier string');
      const source = this.advance().value;
      this.consumeSemicolon();
      const specifiers = exported ? [{ local: '*', exported }] : [{ local: '*', exported: '*' }];
      return this.node('ExportList', { specifiers, source }, start);
    }
    if (this.isPunct('{')) {
      this.advance();
      const specifiers = [];
      while (!this.isPunct('}')) {
        const local = this.parseIdentifierName(true);
        let exported = local;
        if (this.isKeyword('as')) {
          this.advance();
          exported = this.parseIdentifierName(true);
        }
        specifiers.push({ local, exported });
        if (!this.matchPunct(',')) break;
        if (this.isPunct('}')) break;
      }
      this.expectPunct('}');
      let source = null;
      if (this.isKeyword('from')) {
        this.advance();
        if (this.current.type !== 'str') throw this.error('Expected module specifier string');
        source = this.advance().value;
      }
      this.consumeSemicolon();
      return this.node('ExportList', { specifiers, source }, start);
    }
    let declaration;
    if (this.isKeyword('var') || this.isKeyword('const') || this.isLetDeclaration()) declaration = this.parseVarDecl(true);
    else if (this.isKeyword('function')) declaration = this.parseFunction(true, false);
    else if (this.isKeyword('class')) declaration = this.parseClass(true, false);
    else throw this.error(`Unexpected token ${describeToken(this.current)} after export`);
    return this.node('ExportDecl', { declaration }, start);
  }
  expectContextual(name) {
    if (!this.isKeyword(name) && !(this.current.type === 'ident' && this.current.value === name)) {
      throw this.error(`Expected '${name}' but found ${describeToken(this.current)}`);
    }
    return this.advance();
  }
  parseIdentifierName(allowReserved = false) {
    const token = this.current;
    if (token.type === 'ident' || (token.type === 'keyword' && (CONTEXTUAL.has(token.value) || allowReserved))) {
      this.advance();
      return token.value;
    }
    throw this.error(`Expected identifier but found ${describeToken(token)}`);
  }
  parseIdentifier() {
    const token = this.current;
    const name = this.parseIdentifierName();
    return this.node('Identifier', { name }, token);
  }
  consumeSemicolon() {
    this.matchPunct(';');
  }
  isLetDeclaration() {
    if (!this.isKeyword('let')) return false;
    const next = this.peek();
    return this.isIdentLike(next) || this.isPunct('{', next) || this.isPunct('[', next);
  }
  parseStatement() {
    const token = this.current;
    if (this.isPunct('{')) return this.parseBlock();
    if (this.matchPunct(';')) return this.node('Empty', {}, token);
    if (this.isKeyword('var') || this.isKeyword('const') || this.isLetDeclaration()) {
      const decl = this.parseVarDecl(false);
      this.consumeSemicolon();
      return decl;
    }
    if (this.isKeyword('function')) return this.parseFunction(true, false);
    if (this.isKeyword('class')) return this.parseClass(true, false);
    if (this.isKeyword('if')) return this.parseIf();
    if (this.isKeyword('while')) return this.parseWhile();
    if (this.isKeyword('do')) return this.parseDoWhile();
    if (this.isKeyword('for')) return this.parseFor();
    if (this.isKeyword('return')) return this.parseReturn();
    if (this.isKeyword('break') || this.isKeyword('continue')) return this.parseBreakContinue();
    if (this.isKeyword('throw')) {
      this.advance();
      if (this.current.line !== token.line) throw this.error('Illegal newline after throw', token);
      const argument = this.parseExpression();
      this.consumeSemicolon();
      return this.node('Throw', { argument }, token);
    }
    if (this.isKeyword('try')) return this.parseTry();
    if (this.isKeyword('switch')) return this.parseSwitch();
    if (this.isKeyword('debugger')) {
      this.advance();
      this.consumeSemicolon();
      return this.node('Debugger', {}, token);
    }
    if (this.isIdentLike() && this.isPunct(':', this.peek())) {
      const label = this.advance().value;
      this.expectPunct(':');
      const body = this.parseStatement();
      return this.node('Labeled', { label, body }, token);
    }
    const expression = this.parseExpression();
    this.consumeSemicolon();
    return this.node('ExprStmt', { expression }, token);
  }
  parseBlock() {
    const start = this.expectPunct('{');
    const body = [];
    while (!this.isPunct('}')) {
      if (this.current.type === 'eof') throw this.error('Unterminated block', start);
      body.push(this.parseStatement());
    }
    this.expectPunct('}');
    return this.node('Block', { body }, start);
  }
  parseVarDecl(inExport) {
    const start = this.current;
    const kind = this.advance().value;
    const declarations = [];
    for (;;) {
      const declStart = this.current;
      const id = this.parsePattern();
      let init = null;
      if (this.matchPunct('=')) init = this.parseAssignment();
      if (kind === 'const' && !init) throw this.error('Missing initializer in const declaration', declStart);
      declarations.push(this.node('Declarator', { id, init }, declStart));
      if (!this.matchPunct(',')) break;
    }
    return this.node('VarDecl', { kind, declarations, inExport: Boolean(inExport) }, start);
  }
  parsePattern() {
    const token = this.current;
    if (this.isPunct('{')) return this.parseObjectPattern();
    if (this.isPunct('[')) return this.parseArrayPattern();
    if (this.isIdentLike()) return this.parseIdentifier();
    throw this.error(`Expected binding pattern but found ${describeToken(token)}`);
  }
  parseObjectPattern() {
    const start = this.expectPunct('{');
    const properties = [];
    while (!this.isPunct('}')) {
      if (this.matchPunct('...')) {
        const argument = this.parsePattern();
        properties.push(this.node('RestElement', { argument }, start));
      } else {
        const propStart = this.current;
        let key;
        let computed = false;
        if (this.matchPunct('[')) {
          key = this.parseAssignment();
          this.expectPunct(']');
          computed = true;
        } else if (this.current.type === 'str' || this.current.type === 'num') {
          const lit = this.advance();
          key = this.node('Literal', { value: lit.value }, lit);
        } else {
          const nameToken = this.current;
          key = this.node('Identifier', { name: this.parseIdentifierName(true) }, nameToken);
        }
        let value;
        let shorthand = false;
        if (this.matchPunct(':')) {
          value = this.parsePattern();
        } else {
          if (key.type !== 'Identifier') throw this.error('Invalid shorthand property in pattern', propStart);
          value = key;
          shorthand = true;
        }
        if (this.matchPunct('=')) {
          const right = this.parseAssignment();
          value = this.node('AssignmentPattern', { left: value, right }, propStart);
        }
        properties.push(this.node('Property', { key, value, computed, shorthand, kind: 'init' }, propStart));
      }
      if (!this.matchPunct(',')) break;
      if (this.isPunct('}')) break;
    }
    this.expectPunct('}');
    return this.node('ObjectPattern', { properties }, start);
  }
  parseArrayPattern() {
    const start = this.expectPunct('[');
    const elements = [];
    while (!this.isPunct(']')) {
      if (this.matchPunct(',')) {
        elements.push(null);
        continue;
      }
      if (this.matchPunct('...')) {
        const argument = this.parsePattern();
        elements.push(this.node('RestElement', { argument }, start));
      } else {
        let element = this.parsePattern();
        if (this.matchPunct('=')) {
          const right = this.parseAssignment();
          element = this.node('AssignmentPattern', { left: element, right }, start);
        }
        elements.push(element);
      }
      if (!this.matchPunct(',')) break;
      if (this.isPunct(']')) break;
    }
    this.expectPunct(']');
    return this.node('ArrayPattern', { elements }, start);
  }
  parseParams() {
    this.expectPunct('(');
    const params = [];
    while (!this.isPunct(')')) {
      const start = this.current;
      if (this.matchPunct('...')) {
        const argument = this.parsePattern();
        params.push(this.node('RestElement', { argument }, start));
        break;
      }
      let param = this.parsePattern();
      if (this.matchPunct('=')) {
        const right = this.parseAssignment();
        param = this.node('AssignmentPattern', { left: param, right }, start);
      }
      params.push(param);
      if (!this.matchPunct(',')) break;
      if (this.isPunct(')')) break;
    }
    this.expectPunct(')');
    return params;
  }
  parseFunctionBody() {
    const savedNoIn = this.noIn;
    this.noIn = 0;
    this.functionDepth += 1;
    const savedLoop = this.loopDepth;
    const savedSwitch = this.switchDepth;
    this.loopDepth = 0;
    this.switchDepth = 0;
    const body = this.parseBlock();
    this.functionDepth -= 1;
    this.loopDepth = savedLoop;
    this.switchDepth = savedSwitch;
    this.noIn = savedNoIn;
    return body;
  }
  parseFunction(isDeclaration, allowAnonymous) {
    const start = this.expectKeyword('function');
    if (this.isPunct('*')) throw this.error('Generator functions are not supported', start);
    let id = null;
    if (this.isIdentLike()) id = this.parseIdentifier();
    else if (isDeclaration && !allowAnonymous) throw this.error('Function declaration requires a name', start);
    const params = this.parseParams();
    const body = this.parseFunctionBody();
    const type = isDeclaration ? 'FunctionDecl' : 'FunctionExpr';
    return this.node(type, { id, params, body, expression: false }, start);
  }
  parseClass(isDeclaration, allowAnonymous) {
    const start = this.expectKeyword('class');
    let id = null;
    if (this.isIdentLike() && !this.isKeyword('extends')) id = this.parseIdentifier();
    else if (isDeclaration && !allowAnonymous) throw this.error('Class declaration requires a name', start);
    let superClass = null;
    if (this.matchKeyword('extends')) superClass = this.parseLeftHandSide();
    this.expectPunct('{');
    const members = [];
    while (!this.isPunct('}')) {
      if (this.current.type === 'eof') throw this.error('Unterminated class body', start);
      if (this.matchPunct(';')) continue;
      members.push(this.parseClassMember());
    }
    this.expectPunct('}');
    const body = this.node('ClassBody', { body: members }, start);
    const type = isDeclaration ? 'ClassDecl' : 'ClassExpr';
    return this.node(type, { id, superClass, body }, start);
  }
  parseClassMember() {
    const start = this.current;
    let isStatic = false;
    if (this.isKeyword('static') && !this.isPunct('(', this.peek()) && !this.isPunct('=', this.peek()) && !this.isPunct(';', this.peek())) {
      this.advance();
      isStatic = true;
      if (this.isPunct('{')) {
        const block = this.parseBlock();
        return this.node('MethodDef', {
          key: this.node('Identifier', { name: '*staticBlock*' }, start),
          computed: false, kind: 'staticBlock', static: true,
          value: this.node('FunctionExpr', { id: null, params: [], body: block, expression: false }, start),
        }, start);
      }
    }
    let kind = 'method';
    if ((this.isKeyword('get') || this.isKeyword('set')) && !this.isPunct('(', this.peek()) && !this.isPunct('=', this.peek()) && !this.isPunct(';', this.peek())) {
      kind = this.advance().value;
    }
    let key;
    let computed = false;
    if (this.matchPunct('[')) {
      key = this.parseAssignment();
      this.expectPunct(']');
      computed = true;
    } else if (this.current.type === 'str' || this.current.type === 'num') {
      const lit = this.advance();
      key = this.node('Literal', { value: lit.value }, lit);
    } else {
      const nameToken = this.current;
      key = this.node('Identifier', { name: this.parseIdentifierName(true) }, nameToken);
    }
    const keyName = key.type === 'Identifier' ? key.name : null;
    if (!isStatic && keyName === 'constructor' && kind === 'method') kind = 'constructor';
    if (this.isPunct('(')) {
      if (keyName === 'constructor' && (kind === 'get' || kind === 'set')) {
        throw this.error('Class constructor may not be an accessor', start);
      }
      const params = this.parseParams();
      const body = this.parseFunctionBody();
      const value = this.node('FunctionExpr', {
        id: keyName ? this.node('Identifier', { name: keyName }, start) : null,
        params, body, expression: false,
      }, start);
      return this.node('MethodDef', { key, computed, kind, static: isStatic, value }, start);
    }
    if (kind === 'get' || kind === 'set') throw this.error('Accessor requires a method body', start);
    let value = null;
    if (this.matchPunct('=')) value = this.parseAssignment();
    this.consumeSemicolon();
    return this.node('FieldDef', { key, computed, static: isStatic, value }, start);
  }
  parseIf() {
    const start = this.expectKeyword('if');
    this.expectPunct('(');
    const test = this.parseExpression();
    this.expectPunct(')');
    const consequent = this.parseStatement();
    let alternate = null;
    if (this.matchKeyword('else')) alternate = this.parseStatement();
    return this.node('If', { test, consequent, alternate }, start);
  }
  parseWhile() {
    const start = this.expectKeyword('while');
    this.expectPunct('(');
    const test = this.parseExpression();
    this.expectPunct(')');
    this.loopDepth += 1;
    const body = this.parseStatement();
    this.loopDepth -= 1;
    return this.node('While', { test, body }, start);
  }
  parseDoWhile() {
    const start = this.expectKeyword('do');
    this.loopDepth += 1;
    const body = this.parseStatement();
    this.loopDepth -= 1;
    this.expectKeyword('while');
    this.expectPunct('(');
    const test = this.parseExpression();
    this.expectPunct(')');
    this.consumeSemicolon();
    return this.node('DoWhile', { test, body }, start);
  }
  parseFor() {
    const start = this.expectKeyword('for');
    if (this.isKeyword('await')) throw this.error('for-await is not supported', start);
    this.expectPunct('(');
    let init = null;
    if (!this.isPunct(';')) {
      if (this.isKeyword('var') || this.isKeyword('const') || this.isLetDeclaration()) {
        const kindToken = this.current;
        const kind = this.advance().value;
        const firstStart = this.current;
        const firstId = this.parsePattern();
        if (this.isKeyword('of') || this.isKeyword('in')) {
          const op = this.advance().value;
          const right = op === 'of' ? this.parseAssignment() : this.parseExpression();
          this.expectPunct(')');
          const decl = this.node('VarDecl', {
            kind, inForHead: true,
            declarations: [this.node('Declarator', { id: firstId, init: null }, firstStart)],
          }, kindToken);
          this.loopDepth += 1;
          const body = this.parseStatement();
          this.loopDepth -= 1;
          return this.node(op === 'of' ? 'ForOf' : 'ForIn', { left: decl, right, body }, start);
        }
        const declarations = [];
        let firstInit = null;
        if (this.matchPunct('=')) firstInit = this.parseAssignment();
        if (kind === 'const' && !firstInit) throw this.error('Missing initializer in const declaration', firstStart);
        declarations.push(this.node('Declarator', { id: firstId, init: firstInit }, firstStart));
        while (this.matchPunct(',')) {
          const declStart = this.current;
          const id = this.parsePattern();
          let declInit = null;
          if (this.matchPunct('=')) declInit = this.parseAssignment();
          declarations.push(this.node('Declarator', { id, init: declInit }, declStart));
        }
        init = this.node('VarDecl', { kind, declarations }, kindToken);
      } else {
        this.noIn += 1;
        init = this.parseExpression();
        this.noIn -= 1;
        if (this.isKeyword('of') || this.isKeyword('in')) {
          const op = this.advance().value;
          const left = this.convertToPattern(init, start);
          const right = op === 'of' ? this.parseAssignment() : this.parseExpression();
          this.expectPunct(')');
          this.loopDepth += 1;
          const body = this.parseStatement();
          this.loopDepth -= 1;
          return this.node(op === 'of' ? 'ForOf' : 'ForIn', { left, right, body }, start);
        }
      }
    }
    this.expectPunct(';');
    let test = null;
    if (!this.isPunct(';')) test = this.parseExpression();
    this.expectPunct(';');
    let update = null;
    if (!this.isPunct(')')) update = this.parseExpression();
    this.expectPunct(')');
    this.loopDepth += 1;
    const body = this.parseStatement();
    this.loopDepth -= 1;
    return this.node('For', { init, test, update, body }, start);
  }
  parseReturn() {
    const start = this.expectKeyword('return');
    if (this.functionDepth === 0 && this.sourceType !== 'module') {
      throw this.error('Illegal return statement', start);
    }
    let argument = null;
    if (!this.isPunct(';') && !this.isPunct('}') && this.current.type !== 'eof' && this.current.line === start.line) {
      argument = this.parseExpression();
    }
    this.consumeSemicolon();
    return this.node('Return', { argument }, start);
  }
  parseBreakContinue() {
    const start = this.advance();
    let label = null;
    if (this.isIdentLike() && this.current.line === start.line) label = this.advance().value;
    if (!label && this.loopDepth === 0 && !(start.value === 'break' && this.switchDepth > 0)) {
      throw this.error(`Illegal ${start.value} statement`, start);
    }
    this.consumeSemicolon();
    return this.node(start.value === 'break' ? 'Break' : 'Continue', { label }, start);
  }
  parseTry() {
    const start = this.expectKeyword('try');
    const block = this.parseBlock();
    let handler = null;
    let finalizer = null;
    if (this.matchKeyword('catch')) {
      let param = null;
      if (this.matchPunct('(')) {
        param = this.parsePattern();
        this.expectPunct(')');
      }
      const catchBody = this.parseBlock();
      handler = { param, body: catchBody, line: start.line, col: start.col };
    }
    if (this.matchKeyword('finally')) finalizer = this.parseBlock();
    if (!handler && !finalizer) throw this.error('Missing catch or finally after try', start);
    return this.node('Try', { block, handler, finalizer }, start);
  }
  parseSwitch() {
    const start = this.expectKeyword('switch');
    this.expectPunct('(');
    const discriminant = this.parseExpression();
    this.expectPunct(')');
    this.expectPunct('{');
    const cases = [];
    let sawDefault = false;
    this.switchDepth += 1;
    while (!this.isPunct('}')) {
      const caseStart = this.current;
      let test = null;
      if (this.matchKeyword('case')) {
        test = this.parseExpression();
      } else if (this.matchKeyword('default')) {
        if (sawDefault) throw this.error('More than one default clause in switch', caseStart);
        sawDefault = true;
      } else {
        throw this.error(`Expected case or default but found ${describeToken(this.current)}`);
      }
      this.expectPunct(':');
      const consequent = [];
      while (!this.isPunct('}') && !this.isKeyword('case') && !this.isKeyword('default')) {
        consequent.push(this.parseStatement());
      }
      cases.push(this.node('SwitchCase', { test, consequent }, caseStart));
    }
    this.switchDepth -= 1;
    this.expectPunct('}');
    return this.node('Switch', { discriminant, cases }, start);
  }
  parseExpression() {
    const start = this.current;
    let expr = this.parseAssignment();
    if (!this.isPunct(',')) return expr;
    const expressions = [expr];
    while (this.matchPunct(',')) expressions.push(this.parseAssignment());
    return this.node('Sequence', { expressions }, start);
  }
  tryParseArrow() {
    const start = this.current;
    if (this.isIdentLike() && this.isPunct('=>', this.peek())) {
      const param = this.parseIdentifier();
      this.expectPunct('=>');
      return this.finishArrow([param], start);
    }
    if (!this.isPunct('(')) return null;
    let depth = 0;
    let index = this.pos;
    let found = false;
    while (index < this.tokens.length) {
      const token = this.tokens[index];
      if (token.type === 'punct' && token.value === '(') depth += 1;
      else if (token.type === 'punct' && token.value === ')') {
        depth -= 1;
        if (depth === 0) {
          const next = this.tokens[index + 1];
          found = Boolean(next && next.type === 'punct' && next.value === '=>');
          break;
        }
      } else if (token.type === 'eof') break;
      index += 1;
    }
    if (!found) return null;
    const params = this.parseParams();
    this.expectPunct('=>');
    return this.finishArrow(params, start);
  }
  finishArrow(params, start) {
    let body;
    let expression = false;
    if (this.isPunct('{')) {
      body = this.parseFunctionBody();
    } else {
      const savedNoIn = this.noIn;
      this.noIn = 0;
      this.functionDepth += 1;
      body = this.parseAssignment();
      this.functionDepth -= 1;
      this.noIn = savedNoIn;
      expression = true;
    }
    return this.node('ArrowFunction', { id: null, params, body, expression }, start);
  }
  parseAssignment() {
    const start = this.current;
    const arrow = this.tryParseArrow();
    if (arrow) return arrow;
    const left = this.parseConditional();
    const token = this.current;
    if (token.type === 'punct' && ASSIGNMENT_OPS.has(token.value)) {
      this.advance();
      const right = this.parseAssignment();
      const target = token.value === '=' ? this.convertToPattern(left, start) : this.validateTarget(left, start);
      return this.node('Assignment', { operator: token.value, left: target, right }, start);
    }
    return left;
  }
  validateTarget(node, start) {
    if (node.type === 'Identifier' || node.type === 'Member' || node.type === 'Chain') return node;
    throw this.error('Invalid left-hand side in assignment', start);
  }
  convertToPattern(node, start = this.current) {
    if (node.type === 'Identifier' || node.type === 'Member') return node;
    if (node.type === 'ObjectPattern' || node.type === 'ArrayPattern') return node;
    if (node.type === 'Assignment' && node.operator === '=') {
      return this.node('AssignmentPattern', { left: this.convertToPattern(node.left, start), right: node.right }, node);
    }
    if (node.type === 'ObjectLiteral') {
      const properties = node.properties.map((prop) => {
        if (prop.type === 'Spread') return this.node('RestElement', { argument: this.convertToPattern(prop.argument, start) }, prop);
        return this.node('Property', {
          key: prop.key, computed: prop.computed, shorthand: prop.shorthand, kind: 'init',
          value: this.convertToPattern(prop.value, start),
        }, prop);
      });
      return this.node('ObjectPattern', { properties }, node);
    }
    if (node.type === 'ArrayLiteral') {
      const elements = node.elements.map((el) => {
        if (el === null) return null;
        if (el.type === 'Spread') return this.node('RestElement', { argument: this.convertToPattern(el.argument, start) }, el);
        return this.convertToPattern(el, start);
      });
      return this.node('ArrayPattern', { elements }, node);
    }
    throw this.error('Invalid destructuring target', start);
  }
  parseConditional() {
    const start = this.current;
    const test = this.parseBinary(0);
    if (this.matchPunct('?')) {
      const consequent = this.parseAssignment();
      this.expectPunct(':');
      const alternate = this.parseAssignment();
      return this.node('Conditional', { test, consequent, alternate }, start);
    }
    return test;
  }
  binaryOperator(token) {
    if (token.type === 'punct' && token.value in BINARY_PRECEDENCE) return token.value;
    if (token.type === 'keyword' && (token.value === 'in' || token.value === 'instanceof')) {
      if (token.value === 'in' && this.noIn > 0) return null;
      return token.value;
    }
    return null;
  }
  parseBinary(minPrecedence) {
    let left = this.parseUnary();
    for (;;) {
      const operator = this.binaryOperator(this.current);
      if (!operator) break;
      const precedence = BINARY_PRECEDENCE[operator];
      if (precedence < minPrecedence) break;
      const opToken = this.advance();
      const nextMin = operator === '**' ? precedence : precedence + 1;
      const right = this.parseBinary(nextMin);
      const type = operator === '&&' || operator === '||' || operator === '??' ? 'Logical' : 'Binary';
      left = this.node(type, { operator, left, right }, opToken);
    }
    return left;
  }
  parseUnary() {
    const token = this.current;
    if (token.type === 'punct' && ['!', '~', '+', '-'].includes(token.value)) {
      this.advance();
      const argument = this.parseUnary();
      return this.node('Unary', { operator: token.value, argument, prefix: true }, token);
    }
    if (token.type === 'keyword' && ['typeof', 'void', 'delete'].includes(token.value)) {
      this.advance();
      const argument = this.parseUnary();
      return this.node('Unary', { operator: token.value, argument, prefix: true }, token);
    }
    if (this.isPunct('++') || this.isPunct('--')) {
      this.advance();
      const argument = this.parseUnary();
      this.validateTarget(argument, token);
      return this.node('Update', { operator: token.value, argument, prefix: true }, token);
    }
    if (this.isKeyword('await')) throw this.error('await is not supported (Promise-lite only)', token);
    let expr = this.parseLeftHandSide();
    const postfix = this.current;
    if ((this.isPunct('++') || this.isPunct('--')) && postfix.line === this.tokens[this.pos - 1].line) {
      this.advance();
      this.validateTarget(expr, postfix);
      expr = this.node('Update', { operator: postfix.value, argument: expr, prefix: false }, postfix);
    }
    return expr;
  }
  parseArguments() {
    this.expectPunct('(');
    const args = [];
    while (!this.isPunct(')')) {
      const start = this.current;
      if (this.matchPunct('...')) {
        args.push(this.node('Spread', { argument: this.parseAssignment() }, start));
      } else {
        args.push(this.parseAssignment());
      }
      if (!this.matchPunct(',')) break;
      if (this.isPunct(')')) break;
    }
    this.expectPunct(')');
    return args;
  }
  parseNewCallee() {
    const start = this.current;
    let expr;
    if (this.isKeyword('new')) {
      this.advance();
      const callee = this.parseNewCallee();
      let args = [];
      if (this.isPunct('(')) args = this.parseArguments();
      expr = this.node('New', { callee, arguments: args }, start);
    } else {
      expr = this.parsePrimary();
    }
    for (;;) {
      const token = this.current;
      if (this.isPunct('.')) {
        this.advance();
        const nameToken = this.current;
        const property = this.node('Identifier', { name: this.parseIdentifierName(true) }, nameToken);
        expr = this.node('Member', { object: expr, property, computed: false, optional: false }, token);
        continue;
      }
      if (this.isPunct('[')) {
        this.advance();
        const property = this.parseExpression();
        this.expectPunct(']');
        expr = this.node('Member', { object: expr, property, computed: true, optional: false }, token);
        continue;
      }
      break;
    }
    return expr;
  }
  parseLeftHandSide() {
    const start = this.current;
    let base;
    if (this.isKeyword('new')) {
      this.advance();
      if (this.isPunct('.')) throw this.error('new.target is not supported', start);
      const callee = this.parseNewCallee();
      let args = [];
      if (this.isPunct('(')) args = this.parseArguments();
      base = this.node('New', { callee, arguments: args }, start);
    } else {
      base = this.parsePrimary();
    }
    const links = [];
    let hasOptional = false;
    for (;;) {
      const token = this.current;
      if (this.isPunct('.')) {
        this.advance();
        const nameToken = this.current;
        const property = this.node('Identifier', { name: this.parseIdentifierName(true) }, nameToken);
        links.push({ kind: 'member', property, computed: false, optional: false, line: token.line, col: token.col });
        continue;
      }
      if (this.isPunct('?.')) {
        this.advance();
        hasOptional = true;
        if (this.isPunct('(')) {
          links.push({ kind: 'call', arguments: this.parseArguments(), optional: true, line: token.line, col: token.col });
        } else if (this.matchPunct('[')) {
          const property = this.parseExpression();
          this.expectPunct(']');
          links.push({ kind: 'member', property, computed: true, optional: true, line: token.line, col: token.col });
        } else {
          const nameToken = this.current;
          const property = this.node('Identifier', { name: this.parseIdentifierName(true) }, nameToken);
          links.push({ kind: 'member', property, computed: false, optional: true, line: token.line, col: token.col });
        }
        continue;
      }
      if (this.isPunct('[')) {
        this.advance();
        const property = this.parseExpression();
        this.expectPunct(']');
        links.push({ kind: 'member', property, computed: true, optional: false, line: token.line, col: token.col });
        continue;
      }
      if (this.isPunct('(')) {
        links.push({ kind: 'call', arguments: this.parseArguments(), optional: false, line: token.line, col: token.col });
        continue;
      }
      if (this.current.type === 'template' && (this.current.kind === 'nosub' || this.current.kind === 'head')) {
        const quasi = this.parseTemplate();
        links.push({ kind: 'tagged', quasi, optional: false, line: token.line, col: token.col });
        continue;
      }
      break;
    }
    if (links.length === 0) return base;
    if (hasOptional) return this.node('Chain', { base, links }, start);
    let expr = base;
    for (const link of links) {
      if (link.kind === 'member') {
        expr = this.node('Member', { object: expr, property: link.property, computed: link.computed, optional: false }, link);
      } else if (link.kind === 'call') {
        expr = this.node('Call', { callee: expr, arguments: link.arguments, optional: false }, link);
      } else if (link.kind === 'tagged') {
        expr = this.node('TaggedTemplate', { tag: expr, quasi: link.quasi }, link);
      }
    }
    return expr;
  }
  parseTemplate() {
    const first = this.current;
    if (first.type !== 'template') throw this.error('Expected template literal');
    this.advance();
    const quasis = [first.value];
    const raw = [first.raw];
    const expressions = [];
    if (first.kind === 'nosub') {
      return this.node('TemplateLiteral', { quasis, raw, expressions }, first);
    }
    if (first.kind !== 'head') throw this.error('Unexpected template continuation', first);
    for (;;) {
      expressions.push(this.parseExpression());
      const part = this.current;
      if (part.type !== 'template' || (part.kind !== 'middle' && part.kind !== 'tail')) {
        throw this.error(`Expected template continuation but found ${describeToken(part)}`);
      }
      this.advance();
      quasis.push(part.value);
      raw.push(part.raw);
      if (part.kind === 'tail') break;
    }
    return this.node('TemplateLiteral', { quasis, raw, expressions }, first);
  }
  parsePrimary() {
    const token = this.current;
    if (token.type === 'num') {
      this.advance();
      return this.node('Literal', { value: token.value, raw: token.raw }, token);
    }
    if (token.type === 'str') {
      this.advance();
      return this.node('Literal', { value: token.value }, token);
    }
    if (token.type === 'bool') {
      this.advance();
      return this.node('Literal', { value: token.value }, token);
    }
    if (token.type === 'null') {
      this.advance();
      return this.node('Literal', { value: null }, token);
    }
    if (token.type === 'template') return this.parseTemplate();
    if (this.isKeyword('this')) {
      this.advance();
      return this.node('This', {}, token);
    }
    if (this.isKeyword('super')) {
      this.advance();
      return this.node('Super', {}, token);
    }
    if (this.isKeyword('function')) return this.parseFunction(false, true);
    if (this.isKeyword('class')) return this.parseClass(false, true);
    if (this.isKeyword('import')) {
      this.advance();
      this.expectPunct('(');
      const source = this.parseAssignment();
      this.expectPunct(')');
      return this.node('ImportExpr', { source }, token);
    }
    if (this.isPunct('(')) {
      this.advance();
      const savedNoIn = this.noIn;
      this.noIn = 0;
      const expr = this.parseExpression();
      this.noIn = savedNoIn;
      this.expectPunct(')');
      return expr;
    }
    if (this.isPunct('[')) return this.parseArrayLiteral();
    if (this.isPunct('{')) return this.parseObjectLiteral();
    if (this.isPunct('/')) throw this.error('Regular expression literals are not supported; use new RegExp(...)', token);
    if (this.isIdentLike()) return this.parseIdentifier();
    throw this.error(`Unexpected token ${describeToken(token)}`);
  }
  parseArrayLiteral() {
    const start = this.expectPunct('[');
    const elements = [];
    while (!this.isPunct(']')) {
      if (this.matchPunct(',')) {
        elements.push(null);
        continue;
      }
      const elStart = this.current;
      if (this.matchPunct('...')) {
        elements.push(this.node('Spread', { argument: this.parseAssignment() }, elStart));
      } else {
        elements.push(this.parseAssignment());
      }
      if (!this.matchPunct(',')) break;
      if (this.isPunct(']')) break;
    }
    this.expectPunct(']');
    return this.node('ArrayLiteral', { elements }, start);
  }
  parseObjectLiteral() {
    const start = this.expectPunct('{');
    const properties = [];
    while (!this.isPunct('}')) {
      const propStart = this.current;
      if (this.matchPunct('...')) {
        properties.push(this.node('Spread', { argument: this.parseAssignment() }, propStart));
      } else {
        let kind = 'init';
        if ((this.isKeyword('get') || this.isKeyword('set')) && !this.isPunct(':', this.peek()) && !this.isPunct(',', this.peek()) && !this.isPunct('}', this.peek()) && !this.isPunct('(', this.peek())) {
          kind = this.advance().value;
        }
        let key;
        let computed = false;
        if (this.matchPunct('[')) {
          key = this.parseAssignment();
          this.expectPunct(']');
          computed = true;
        } else if (this.current.type === 'str' || this.current.type === 'num') {
          const lit = this.advance();
          key = this.node('Literal', { value: lit.value }, lit);
        } else {
          const nameToken = this.current;
          key = this.node('Identifier', { name: this.parseIdentifierName(true) }, nameToken);
        }
        if (this.isPunct('(')) {
          const params = this.parseParams();
          const body = this.parseFunctionBody();
          const keyName = key.type === 'Identifier' ? key.name : null;
          const value = this.node('FunctionExpr', {
            id: keyName ? this.node('Identifier', { name: keyName }, propStart) : null,
            params, body, expression: false,
          }, propStart);
          properties.push(this.node('Property', { key, value, computed, shorthand: false, kind: kind === 'init' ? 'method' : kind }, propStart));
        } else if (this.matchPunct(':')) {
          if (kind !== 'init') throw this.error('Accessor requires a method body', propStart);
          const value = this.parseAssignment();
          properties.push(this.node('Property', { key, value, computed, shorthand: false, kind }, propStart));
        } else {
          if (key.type !== 'Identifier') throw this.error('Invalid shorthand property', propStart);
          let value = key;
          if (this.matchPunct('=')) {
            const right = this.parseAssignment();
            value = this.node('Assignment', { operator: '=', left: key, right }, propStart);
          }
          properties.push(this.node('Property', { key, value, computed, shorthand: true, kind }, propStart));
        }
      }
      if (!this.matchPunct(',')) break;
      if (this.isPunct('}')) break;
    }
    this.expectPunct('}');
    return this.node('ObjectLiteral', { properties }, start);
  }
}
export function parse(source, options = {}) {
  return new Parser(source, options).parseProgram();
}
export function parseExpressionSource(source, options = {}) {
  const parser = new Parser(source, options);
  const expr = parser.parseExpression();
  if (parser.current.type !== 'eof') {
    throw parser.error(`Unexpected token ${describeToken(parser.current)} after expression`);
  }
  return expr;
}
