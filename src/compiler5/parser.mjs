import { tokenize, describeToken } from './lexer.mjs';
import { ParseError } from './errors.mjs';
import * as A from './ast.mjs';

export const OPERATOR_TABLE = {
  '$': { prec: 0, assoc: 'right' },
  '$!': { prec: 0, assoc: 'right' },
  '>>=': { prec: 1, assoc: 'left' },
  '>>': { prec: 1, assoc: 'left' },
  '||': { prec: 2, assoc: 'right' },
  '&&': { prec: 3, assoc: 'right' },
  '==': { prec: 4, assoc: 'none' },
  '/=': { prec: 4, assoc: 'none' },
  '<': { prec: 4, assoc: 'none' },
  '<=': { prec: 4, assoc: 'none' },
  '>': { prec: 4, assoc: 'none' },
  '>=': { prec: 4, assoc: 'none' },
  '++': { prec: 5, assoc: 'right' },
  ':': { prec: 5, assoc: 'right' },
  '+': { prec: 6, assoc: 'left' },
  '-': { prec: 6, assoc: 'left' },
  '*': { prec: 7, assoc: 'left' },
  '/': { prec: 7, assoc: 'left' },
  '%': { prec: 7, assoc: 'left' },
  'div': { prec: 7, assoc: 'left' },
  'mod': { prec: 7, assoc: 'left' },
  '^': { prec: 8, assoc: 'right' },
  '.': { prec: 9, assoc: 'right' },
  '<$>': { prec: 4, assoc: 'left' },
  '<*>': { prec: 4, assoc: 'left' },
};
export const BASE_CTOR_ARITIES = Object.freeze({
  True: 0, False: 0, Nothing: 0, Just: 1, Left: 1, Right: 1,
  LT: 0, EQ: 0, GT: 0, Nil: 0, Cons: 2,
});
export class Parser {
  constructor(source, options = {}) {
    this.source = String(source);
    this.tokens = tokenize(this.source);
    this.index = 0;
    this.depth = 0;
    this.ctorArities = new Map(Object.entries(BASE_CTOR_ARITIES));
    if (options.ctorArities) {
      for (const [name, arity] of options.ctorArities) {
        this.ctorArities.set(name, arity);
      }
    }
  }
  peek(offset = 0) {
    return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)];
  }
  current() {
    return this.peek(0);
  }
  next() {
    const token = this.current();
    if (token.type !== 'eof') this.index += 1;
    return token;
  }
  atEof() {
    this.skipNewlines();
    return this.current().type === 'eof';
  }
  error(message, token = this.current()) {
    throw new ParseError(`${message}, found ${describeToken(token)}`, token.pos);
  }
  check(type, value = undefined) {
    const t = this.current();
    if (t.type !== type) return false;
    if (value !== undefined && t.value !== value) return false;
    return true;
  }
  checkKeyword(word) {
    return this.check('keyword', word);
  }
  match(type, value = undefined) {
    if (this.check(type, value)) {
      return this.next();
    }
    return null;
  }
  matchKeyword(word) {
    return this.match('keyword', word);
  }
  expect(type, what = undefined) {
    const t = this.current();
    if (t.type !== type) {
      this.error(`expected ${what || type}`, t);
    }
    return this.next();
  }
  expectKeyword(word) {
    if (!this.checkKeyword(word)) this.error(`expected '${word}'`);
    return this.next();
  }
  skipNewlines() {
    while (this.current().type === 'nl') this.next();
  }
  skipSeparators() {
    while (this.current().type === 'nl' || this.current().type === 'semi') this.next();
  }
  parseProgram() {
    const decls = [];
    this.skipSeparators();
    while (this.current().type !== 'eof') {
      if (this.matchKeyword('module')) {
        this.expect('ctor', 'module name');
        if (this.matchKeyword('where')) {
          // module header only
        }
        this.skipSeparators();
        continue;
      }
      if (this.matchKeyword('import')) {
        while (this.current().type !== 'nl' && this.current().type !== 'semi'
          && this.current().type !== 'eof') {
          this.next();
        }
        this.skipSeparators();
        continue;
      }
      decls.push(this.parseDecl());
      if (this.current().type !== 'eof'
        && this.current().type !== 'nl'
        && this.current().type !== 'semi') {
        this.error('expected end of declaration');
      }
      this.skipSeparators();
    }
    return { kind: 'program', decls: mergeBindings(decls) };
  }
  parseDecl() {
    const start = this.current();
    if (this.matchKeyword('data')) return this.parseDataDecl(start);
    if (this.matchKeyword('type')) return this.parseTypeAlias(start);
    if (this.matchKeyword('class')) return this.parseClassDecl(start);
    if (this.matchKeyword('instance')) return this.parseInstanceDecl(start);
    if (this.check('ident') && this.peek(1).type === 'dcolon') {
      const name = this.next().value;
      this.next();
      const type = this.parseType();
      return A.node('sig', { name, type }, start.pos);
    }
    if (this.check('lparen') && this.peek(1).type === 'op'
      && this.peek(2).type === 'rparen' && this.peek(3).type === 'dcolon') {
      this.next();
      const name = this.next().value;
      this.next();
      this.next();
      const type = this.parseType();
      return A.node('sig', { name, type }, start.pos);
    }
    const bindings = [this.parseBinding()];
    return A.node('bind', { bindings }, start.pos);
  }
  parseDataDecl(start) {
    const name = this.expect('ctor', 'type constructor name').value;
    const params = [];
    while (this.check('ident')) params.push(this.next().value);
    this.expect('equals', "'=' in data declaration");
    this.skipNewlines();
    const ctors = [];
    while (true) {
      const ctorToken = this.expect('ctor', 'data constructor');
      const fields = [];
      while (this.startsTypeAtom()) {
        fields.push(this.parseTypeAtom());
      }
      ctors.push({ name: ctorToken.value, fields, pos: ctorToken.pos });
      this.ctorArities.set(ctorToken.value, fields.length);
      this.skipNewlinesIfBar();
      if (!this.match('bar')) break;
      this.skipNewlines();
    }
    let deriving = [];
    if (this.matchKeyword('deriving')) {
      if (this.match('lparen')) {
        while (!this.check('rparen')) {
          deriving.push(this.expect('ctor', 'class name').value);
          if (!this.match('comma')) break;
        }
        this.expect('rparen');
      } else {
        deriving.push(this.expect('ctor', 'class name').value);
      }
    }
    return A.node('data', { name, params, ctors, deriving }, start.pos);
  }
  skipNewlinesIfBar() {
    if (this.current().type === 'nl' && this.peek(1).type === 'bar') {
      this.next();
    }
  }
  parseTypeAlias(start) {
    const name = this.expect('ctor', 'type alias name').value;
    const params = [];
    while (this.check('ident')) params.push(this.next().value);
    this.expect('equals', "'=' in type alias");
    const type = this.parseType();
    return A.node('typeAlias', { name, params, type }, start.pos);
  }
  parseClassDecl(start) {
    const constraints = this.tryParseConstraints();
    const name = this.expect('ctor', 'class name').value;
    const params = [];
    while (this.check('ident')) params.push(this.next().value);
    if (params.length === 0) this.error('class needs a type parameter');
    const methods = [];
    if (this.matchKeyword('where')) {
      const block = this.parseBraceOrLayout(() => {
        const nameToken = this.current();
        let methodName;
        if (this.check('lparen')) {
          this.next();
          methodName = this.expect('op').value;
          this.expect('rparen');
        } else {
          methodName = this.expect('ident', 'method name').value;
        }
        this.expect('dcolon', "'::' in class method");
        const type = this.parseType();
        return { name: methodName, type, pos: nameToken.pos };
      });
      methods.push(...block);
    }
    return A.node('class', { name, params, constraints, methods }, start.pos);
  }
  parseInstanceDecl(start) {
    const constraints = this.tryParseConstraints();
    const className = this.expect('ctor', 'class name').value;
    const type = this.parseTypeAtom();
    const methods = [];
    if (this.matchKeyword('where')) {
      const block = this.parseBraceOrLayout(() => this.parseBinding());
      methods.push(...block);
    }
    return A.node('instance', { className, type, constraints, methods }, start.pos);
  }
  tryParseConstraints() {
    const saved = this.index;
    const constraints = [];
    try {
      if (this.check('lparen')) {
        this.next();
        while (!this.check('rparen')) {
          const cls = this.expect('ctor').value;
          const args = [];
          while (this.startsTypeAtom()) args.push(this.parseTypeAtom());
          if (args.length === 0) throw new Error('no constraint arg');
          constraints.push({ className: cls, args });
          if (!this.match('comma')) break;
        }
        this.expect('rparen');
      } else if (this.check('ctor') && this.peek(1).type === 'ident') {
        const cls = this.next().value;
        const arg = this.parseTypeAtom();
        constraints.push({ className: cls, args: [arg] });
      } else {
        return [];
      }
      if (!this.match('darrow')) {
        this.index = saved;
        return [];
      }
      return constraints;
    } catch (e) {
      this.index = saved;
      return [];
    }
  }
  parseBraceOrLayout(parseItem, options = {}) {
    const items = [];
    if (this.match('lbrace')) {
      this.skipSeparators();
      while (!this.check('rbrace')) {
        items.push(parseItem());
        this.skipSeparators();
        if (this.current().type === 'eof') this.error("expected '}'");
      }
      this.expect('rbrace');
      return items;
    }
    if (this.current().type === 'nl') {
      const indent = this.current().indent;
      if (indent === 0) return items;
      this.next();
      while (true) {
        items.push(parseItem());
        if (this.current().type === 'semi') {
          this.next();
          this.skipNewlines();
          continue;
        }
        if (this.current().type === 'nl' && this.current().indent === indent) {
          this.next();
          continue;
        }
        break;
      }
      return items;
    }
    items.push(parseItem());
    while (true) {
      if (options.semi !== false && this.current().type === 'semi') {
        const after = this.peek(1);
        if (after.type === 'rbrace' || after.type === 'eof'
          || (after.type === 'keyword' && after.value === 'in')) break;
        this.next();
        this.skipNewlines();
        items.push(parseItem());
        continue;
      }
      if (this.current().type === 'nl' && this.current().indent > 0) {
        const after = this.peek(1);
        if (after.type === 'keyword' && after.value === 'in') break;
        if (options.layoutContinue === false) break;
        const indent = this.current().indent;
        this.next();
        items.push(parseItem());
        if (this.current().type === 'nl' && this.current().indent !== indent
          && this.current().indent > 0) {
          // deeper continuation lines belong to the last item; keep going
          continue;
        }
        continue;
      }
      break;
    }
    return items;
  }
  parseBinding() {
    const start = this.current();
    if (this.check('lparen') && this.peek(1).type === 'op' && this.peek(2).type === 'rparen') {
      this.next();
      const name = this.next().value;
      this.next();
      const pats = [];
      while (this.startsPattern()) pats.push(this.parsePatternAtom());
      const eq = this.parseEquationRest(pats, start);
      return A.binding(name, [eq], start.pos);
    }
    if (this.check('ident')) {
      const ahead = this.peek(1);
      const isSimple = ahead.type === 'equals' || ahead.type === 'bar';
      const name = this.next().value;
      const pats = [];
      if (!isSimple) {
        while (this.startsPattern()) pats.push(this.parsePatternAtom());
      }
      const eq = this.parseEquationRest(pats, start);
      return A.binding(name, [eq], start.pos);
    }
    const pat = this.parsePattern();
    this.expect('equals', "'=' in binding");
    this.skipNewlines();
    const expr = this.parseExpr();
    return A.node('patBinding', { pat, expr }, start.pos);
  }
  parseEquationRest(pats, start) {
    const guards = [];
    while (this.match('bar')) {
      const guard = this.parseExpr();
      this.expect('equals', "'=' after guard");
      this.skipNewlines();
      const expr = this.parseExpr();
      guards.push({ guard, expr });
      if (this.current().type === 'nl'
        && this.peek(1).type === 'bar'
        && this.current().indent > 0) {
        this.next();
      }
    }
    let expr;
    let guard = null;
    if (guards.length > 0) {
      expr = guards.reduceRight((rest, g) => {
        if (rest === null) return g.expr;
        return A.ifE(g.guard, g.expr, rest, g.guard.pos);
      }, null);
      if (guards.length === 1) {
        guard = guards[0].guard;
        expr = guards[0].expr;
      }
    } else {
      this.expect('equals', "'=' in definition");
      this.skipNewlines();
      expr = this.parseExpr();
    }
    let where = [];
    const saved = this.index;
    if (this.current().type === 'nl' && this.peek(1).type === 'keyword'
      && this.peek(1).value === 'where') {
      this.next();
    }
    if (this.matchKeyword('where')) {
      where = this.parseBraceOrLayout(() => this.parseBinding());
    } else {
      this.index = saved;
    }
    return A.equation(pats, guard, expr, where, start.pos);
  }
  parseBindingsBlock(options = {}) {
    return this.parseBraceOrLayout(() => this.parseBinding(), options);
  }
  startsPattern() {
    const t = this.current();
    if (['ident', 'ctor', 'wildcard', 'int', 'float', 'string', 'char',
      'lparen', 'lbracket'].includes(t.type)) return true;
    if (t.type === 'op' && t.value === '-') {
      const n = this.peek(1);
      return n.type === 'int' || n.type === 'float';
    }
    return false;
  }
  parsePattern() {
    const left = this.parsePatternAtom();
    if (this.check('op', ':')) {
      const op = this.next();
      const right = this.parsePattern();
      return A.pcons(left, right, op.pos);
    }
    return left;
  }
  parsePatternAtom() {
    const t = this.current();
    if (t.type === 'wildcard') {
      this.next();
      return A.pwild(t.pos);
    }
    if (t.type === 'int' || t.type === 'float' || t.type === 'string' || t.type === 'char') {
      this.next();
      return A.plit(t.value, t.type, t.pos);
    }
    if (t.type === 'op' && t.value === '-') {
      this.next();
      const num = this.current();
      if (num.type !== 'int' && num.type !== 'float') this.error('expected number after - in pattern');
      this.next();
      return A.plit(-num.value, num.type, t.pos);
    }
    if (t.type === 'ident') {
      this.next();
      if (this.match('at')) {
        const pat = this.parsePatternAtom();
        return A.pas(t.value, pat, t.pos);
      }
      return A.pvar(t.value, t.pos);
    }
    if (t.type === 'ctor') {
      this.next();
      const args = [];
      const arity = this.ctorArities.get(t.value);
      if (arity !== undefined) {
        for (let i = 0; i < arity; i += 1) {
          if (!this.startsPatternAtom()) {
            this.error(`constructor '${t.value}' expects ${arity} pattern arguments`);
          }
          args.push(this.parsePatternAtom());
        }
      } else {
        while (this.startsPatternAtom()) args.push(this.parsePatternAtom());
      }
      return A.pctor(t.value, args, t.pos);
    }
    if (t.type === 'lbracket') {
      this.next();
      this.skipNewlines();
      const elems = [];
      if (!this.check('rbracket')) {
        while (true) {
          elems.push(this.parsePattern());
          this.skipNewlines();
          if (!this.match('comma')) break;
          this.skipNewlines();
        }
      }
      this.expect('rbracket');
      return A.plist(elems, t.pos);
    }
    if (t.type === 'lparen') {
      this.next();
      this.skipNewlines();
      if (this.match('rparen')) return A.ptuple([], t.pos);
      const first = this.parsePattern();
      this.skipNewlines();
      if (this.match('comma')) {
        const elems = [first];
        while (true) {
          this.skipNewlines();
          elems.push(this.parsePattern());
          this.skipNewlines();
          if (!this.match('comma')) break;
        }
        this.expect('rparen');
        return A.ptuple(elems, t.pos);
      }
      this.expect('rparen');
      return first;
    }
    this.error('expected pattern', t);
    return null;
  }
  startsPatternAtom() {
    const t = this.current();
    return ['wildcard', 'int', 'float', 'string', 'char', 'ident',
      'lparen', 'lbracket'].includes(t.type)
      || (t.type === 'ctor' && !this.ctorTakesArgsAhead())
      || (t.type === 'op' && t.value === '-');
  }
  ctorTakesArgsAhead() {
    return false;
  }
  startsTypeAtom() {
    const t = this.current();
    return ['ident', 'ctor', 'lparen', 'lbracket'].includes(t.type);
  }
  parseType() {
    const constraints = this.tryParseConstraints();
    let left = this.parseTypeApp();
    if (this.match('arrow')) {
      this.skipNewlines();
      const right = this.parseType();
      left = A.node('tfun', { left, right }, left.pos);
    }
    if (constraints.length > 0) {
      return A.node('tconstrained', { constraints, type: left }, left.pos);
    }
    return left;
  }
  parseTypeApp() {
    let head = this.parseTypeAtom();
    const args = [];
    while (this.startsTypeAtom()) args.push(this.parseTypeAtom());
    if (args.length > 0) {
      if (head.kind === 'tcon') {
        return A.node('tcon', { name: head.name, args: [...head.args, ...args] }, head.pos);
      }
      return A.node('tapp', { fn: head, args }, head.pos);
    }
    return head;
  }
  parseTypeAtom() {
    const t = this.current();
    if (t.type === 'ident') {
      this.next();
      return A.node('tvar', { name: t.value }, t.pos);
    }
    if (t.type === 'ctor') {
      this.next();
      return A.node('tcon', { name: t.value, args: [] }, t.pos);
    }
    if (t.type === 'lbracket') {
      this.next();
      const elem = this.parseType();
      this.expect('rbracket');
      return A.node('tlist', { elem }, t.pos);
    }
    if (t.type === 'lparen') {
      this.next();
      if (this.match('rparen')) return A.node('tcon', { name: 'Unit', args: [] }, t.pos);
      const first = this.parseType();
      if (this.match('comma')) {
        const elems = [first];
        while (true) {
          elems.push(this.parseType());
          if (!this.match('comma')) break;
        }
        this.expect('rparen');
        return A.node('ttuple', { elems }, t.pos);
      }
      this.expect('rparen');
      return first;
    }
    this.error('expected type', t);
    return null;
  }
  parseExpr() {
    return this.parseInfix(0);
  }
  parseInfix(minPrec) {
    let left = this.parseUnary();
    while (true) {
      const opInfo = this.peekOperator();
      if (!opInfo) break;
      if (this.peek(1).type === 'rparen') break;
      const info = OPERATOR_TABLE[opInfo.op] || { prec: 5, assoc: 'left' };
      if (info.prec < minPrec) break;
      this.consumeOperator(opInfo);
      this.skipNewlines();
      const nextMin = info.assoc === 'right' ? info.prec : info.prec + 1;
      const right = this.parseInfix(nextMin);
      left = A.infix(opInfo.op, left, right, opInfo.pos);
    }
    return left;
  }
  peekOperator() {
    const t = this.current();
    if (t.type === 'op') return { op: t.value, pos: t.pos, width: 1 };
    if (t.type === 'bar' && this.peek(1).type === 'bar') return null;
    if (t.type === 'ident' && (t.value === 'div' || t.value === 'mod')
      && this.peek(1).type !== 'equals') {
      const prev = this.tokens[this.index - 1];
      if (prev && ['ident', 'ctor', 'int', 'float', 'rparen', 'rbracket'].includes(prev.type)) {
        return { op: t.value, pos: t.pos, width: 1, backtick: false };
      }
    }
    return null;
  }
  consumeOperator(info) {
    for (let i = 0; i < info.width; i += 1) this.next();
  }
  parseUnary() {
    const t = this.current();
    if (t.type === 'op' && t.value === '-') {
      const next = this.peek(1);
      if (next.type === 'int' || next.type === 'float') {
        this.next();
        this.next();
        return A.lit(-next.value, next.type, t.pos);
      }
      this.next();
      const expr = this.parseUnary();
      return A.negE(expr, t.pos);
    }
    if (t.type === 'ident' && t.value === 'not') {
      const after = this.peek(1);
      if (this.startsAtomAt(after)) {
        this.next();
        const expr = this.parseUnary();
        return A.app(A.varE('not', t.pos), expr, t.pos);
      }
    }
    return this.parseApplication();
  }
  startsAtomAt(t) {
    return ['ident', 'ctor', 'int', 'float', 'string', 'char',
      'lparen', 'lbracket', 'lambda'].includes(t.type)
      || (t.type === 'keyword' && ['if', 'let', 'case', 'do'].includes(t.value));
  }
  parseApplication() {
    let expr = this.parseAtom();
    while (true) {
      const t = this.current();
      if (t.type === 'dcolon') {
        this.next();
        const type = this.parseType();
        expr = A.annE(expr, type, t.pos);
        continue;
      }
      if (!this.startsAtom()) break;
      if (t.type === 'ident' && (t.value === 'div' || t.value === 'mod')) break;
      const arg = this.parseAtom();
      expr = A.app(expr, arg, arg.pos);
    }
    return expr;
  }
  startsAtom() {
    return this.startsAtomAt(this.current());
  }
  parseAtom() {
    const t = this.current();
    if (t.type === 'int' || t.type === 'float' || t.type === 'string' || t.type === 'char') {
      this.next();
      return A.lit(t.value, t.type, t.pos);
    }
    if (t.type === 'ident' || t.type === 'ctor') {
      this.next();
      return A.varE(t.value, t.pos);
    }
    if (t.type === 'lambda') {
      this.next();
      const pats = [];
      while (this.startsPattern()) pats.push(this.parsePatternAtom());
      if (pats.length === 0) this.error('lambda needs at least one parameter');
      this.expect('arrow', "'->' in lambda");
      this.skipNewlines();
      const body = this.parseExpr();
      return A.lam(pats, body, t.pos);
    }
    if (t.type === 'keyword') {
      if (t.value === 'if') return this.parseIf();
      if (t.value === 'let') return this.parseLet();
      if (t.value === 'case') return this.parseCase();
      if (t.value === 'do') return this.parseDo();
      this.error(`unexpected keyword '${t.value}'`, t);
    }
    if (t.type === 'lparen') return this.parseParen();
    if (t.type === 'lbracket') return this.parseList();
    this.error('expected expression', t);
    return null;
  }
  parseIf() {
    const start = this.expectKeyword('if');
    this.skipNewlines();
    const cond = this.parseExpr();
    this.skipNewlines();
    this.expectKeyword('then');
    this.skipNewlines();
    const then = this.parseExpr();
    this.skipNewlines();
    this.expectKeyword('else');
    this.skipNewlines();
    const els = this.parseExpr();
    return A.ifE(cond, then, els, start.pos);
  }
  parseLet() {
    const start = this.expectKeyword('let');
    const bindings = this.parseBindingsBlock();
    this.skipNewlines();
    this.expectKeyword('in');
    this.skipNewlines();
    const body = this.parseExpr();
    return A.letE(bindings, body, start.pos);
  }
  parseCase() {
    const start = this.expectKeyword('case');
    this.skipNewlines();
    const scrut = this.parseExpr();
    this.skipNewlines();
    this.expectKeyword('of');
    const alts = this.parseBraceOrLayout(() => this.parseAlt());
    if (alts.length === 0) this.error('case needs at least one alternative', start);
    return A.caseE(scrut, alts, start.pos);
  }
  parseAlt() {
    const pat = this.parsePattern();
    let guard = null;
    if (this.match('bar')) {
      guard = this.parseExpr();
    }
    this.expect('arrow', "'->' in case alternative");
    this.skipNewlines();
    const expr = this.parseExpr();
    let where = [];
    const saved = this.index;
    if (this.current().type === 'nl' && this.peek(1).value === 'where') this.next();
    if (this.matchKeyword('where')) {
      where = this.parseBraceOrLayout(() => this.parseBinding());
    } else {
      this.index = saved;
    }
    return A.node('alt', { pat, guard, expr, where }, pat.pos);
  }
  parseDo() {
    const start = this.expectKeyword('do');
    const stmts = this.parseBraceOrLayout(() => this.parseDoStmt());
    if (stmts.length === 0) this.error('do block needs at least one statement', start);
    return A.doE(stmts, start.pos);
  }
  parseDoStmt() {
    const start = this.current();
    if (this.matchKeyword('let')) {
      const bindings = this.parseBindingsBlock({ semi: false, layoutContinue: false });
      return A.node('letstmt', { bindings }, start.pos);
    }
    const saved = this.index;
    if (this.startsPattern()) {
      try {
        const pat = this.parsePattern();
        if (this.match('larrow')) {
          this.skipNewlines();
          const expr = this.parseExpr();
          return A.node('bind', { pat, expr }, start.pos);
        }
      } catch (e) {
        // fall through to expression statement
      }
      this.index = saved;
    }
    const expr = this.parseExpr();
    return A.node('exprstmt', { expr }, start.pos);
  }
  parseParen() {
    const start = this.expect('lparen');
    this.skipNewlines();
    if (this.match('rparen')) return A.tupleE([], start.pos);
    if (this.current().type === 'op') {
      const opToken = this.next();
      const op = opToken.value;
      this.skipNewlines();
      if (this.match('rparen')) return A.varE(op, start.pos);
      if (op === '-') {
        const inner = this.parseExpr();
        this.skipNewlines();
        this.expect('rparen');
        return A.negE(inner, start.pos);
      }
      const right = this.parseExpr();
      this.skipNewlines();
      this.expect('rparen');
      return A.sectionE(op, null, right, start.pos);
    }
    const first = this.parseExpr();
    this.skipNewlines();
    if (this.current().type === 'op' && this.peek(1).type === 'rparen') {
      const op = this.next().value;
      this.next();
      return A.sectionE(op, first, null, start.pos);
    }
    if (this.match('comma')) {
      const elems = [first];
      while (true) {
        this.skipNewlines();
        elems.push(this.parseExpr());
        this.skipNewlines();
        if (!this.match('comma')) break;
      }
      this.expect('rparen');
      return A.tupleE(elems, start.pos);
    }
    this.expect('rparen');
    return first;
  }
  parseList() {
    const start = this.expect('lbracket');
    this.skipNewlines();
    if (this.match('rbracket')) return A.listE([], start.pos);
    const first = this.parseExpr();
    this.skipNewlines();
    if (this.match('dotdot')) {
      this.skipNewlines();
      let to = null;
      if (!this.check('rbracket')) to = this.parseExpr();
      this.skipNewlines();
      this.expect('rbracket');
      return A.rangeE(first, null, to, start.pos);
    }
    if (this.match('comma')) {
      this.skipNewlines();
      const second = this.parseExpr();
      this.skipNewlines();
      if (this.match('dotdot')) {
        this.skipNewlines();
        let to = null;
        if (!this.check('rbracket')) to = this.parseExpr();
        this.skipNewlines();
        this.expect('rbracket');
        return A.rangeE(first, second, to, start.pos);
      }
      const elems = [first, second];
      while (this.match('comma')) {
        this.skipNewlines();
        elems.push(this.parseExpr());
        this.skipNewlines();
      }
      if (this.match('bar')) {
        this.error('list comprehension body must be a single expression', start);
      }
      this.expect('rbracket');
      return A.listE(elems, start.pos);
    }
    if (this.match('bar')) {
      const quals = [];
      while (true) {
        this.skipNewlines();
        quals.push(this.parseQualifier());
        this.skipNewlines();
        if (!this.match('comma')) break;
      }
      this.skipNewlines();
      this.expect('rbracket');
      return A.compE(first, quals, start.pos);
    }
    this.expect('rbracket');
    return A.listE([first], start.pos);
  }
  parseQualifier() {
    const start = this.current();
    if (this.matchKeyword('let')) {
      const bindings = this.parseBindingsBlock({ semi: false, layoutContinue: false });
      return A.node('letq', { bindings }, start.pos);
    }
    const saved = this.index;
    if (this.startsPattern()) {
      try {
        const pat = this.parsePattern();
        if (this.match('larrow')) {
          this.skipNewlines();
          const expr = this.parseExpr();
          return A.node('gen', { pat, expr }, start.pos);
        }
      } catch (e) {
        // guard qualifier
      }
      this.index = saved;
    }
    const expr = this.parseExpr();
    return A.node('guard', { expr }, start.pos);
  }
}
export function mergeBindings(decls) {
  const out = [];
  const byName = new Map();
  for (const decl of decls) {
    if (decl.kind !== 'bind' || decl.bindings.length !== 1
      || decl.bindings[0].kind !== 'binding') {
      out.push(decl);
      continue;
    }
    const bind = decl.bindings[0];
    if (byName.has(bind.name)) {
      byName.get(bind.name).bindings[0].equations.push(...bind.equations);
    } else {
      byName.set(bind.name, decl);
      out.push(decl);
    }
  }
  return out;
}
export function parseProgram(source, options = {}) {
  try {
    return new Parser(source, options).parseProgram();
  } catch (e) {
    if (e && e.withSource) e.withSource(source);
    throw e;
  }
}
export function parseExpression(source, options = {}) {
  const parser = new Parser(source, options);
  try {
    parser.skipNewlines();
    const expr = parser.parseExpr();
    parser.skipNewlines();
    if (parser.current().type !== 'eof') {
      parser.error('unexpected trailing input');
    }
    return expr;
  } catch (e) {
    if (e && e.withSource) e.withSource(source);
    throw e;
  }
}
export function parseTypeString(source) {
  const parser = new Parser(source);
  const type = parser.parseType();
  parser.skipNewlines();
  if (parser.current().type !== 'eof') parser.error('unexpected trailing input in type');
  return type;
}
