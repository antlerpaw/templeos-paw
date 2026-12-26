import { tokenize, FormulaSyntaxError } from './tokenizer.mjs';
import { parseAddress, parseRange, CellRange } from './address.mjs';
import { errorFromCode } from './values.mjs';
export class Parser {
  constructor(formula) {
    this.src = String(formula).startsWith('=') ? String(formula).slice(1) : String(formula);
    this.tokens = tokenize(this.src);
    this.pos = 0;
  }
  peek() { return this.tokens[this.pos]; }
  next() { return this.tokens[this.pos++]; }
  atOp(op) { const t = this.peek(); return t.type === 'op' && t.value === op; }
  eatOp(op) {
    if (this.atOp(op)) { this.pos++; return true; }
    return false;
  }
  expectOp(op) {
    if (!this.eatOp(op)) throw new FormulaSyntaxError(`Expected "${op}"`, this.peek().start);
  }
  parse() {
    if (this.peek().type === 'eof') throw new FormulaSyntaxError('Empty formula', 0);
    const node = this.parseComparison();
    if (this.peek().type !== 'eof') {
      throw new FormulaSyntaxError(`Unexpected token "${this.peek().value}"`, this.peek().start);
    }
    return node;
  }
  parseComparison() {
    let left = this.parseConcat();
    while (this.peek().type === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(this.peek().value)) {
      const op = this.next().value;
      const right = this.parseConcat();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }
  parseConcat() {
    let left = this.parseAddSub();
    while (this.atOp('&')) {
      this.next();
      const right = this.parseAddSub();
      left = { kind: 'binary', op: '&', left, right };
    }
    return left;
  }
  parseAddSub() {
    let left = this.parseMulDiv();
    while (this.atOp('+') || this.atOp('-')) {
      const op = this.next().value;
      const right = this.parseMulDiv();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }
  parseMulDiv() {
    let left = this.parsePower();
    while (this.atOp('*') || this.atOp('/')) {
      const op = this.next().value;
      const right = this.parsePower();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }
  parsePower() {
    let left = this.parseUnary();
    while (this.atOp('^')) {
      this.next();
      const right = this.parseUnary();
      left = { kind: 'binary', op: '^', left, right };
    }
    return left;
  }
  parseUnary() {
    if (this.atOp('-')) { this.next(); return { kind: 'unary', op: '-', arg: this.parseUnary() }; }
    if (this.atOp('+')) { this.next(); return { kind: 'unary', op: '+', arg: this.parseUnary() }; }
    return this.parsePostfix();
  }
  parsePostfix() {
    let node = this.parsePrimary();
    for (;;) {
      if (this.atOp('%')) {
        this.next();
        node = { kind: 'percent', arg: node };
        continue;
      }
      if (this.atOp('#')) {
        this.next();
        node = { kind: 'spillRef', arg: node };
        continue;
      }
      break;
    }
    return node;
  }
  parsePrimary() {
    const tok = this.next();
    switch (tok.type) {
      case 'number': return this.maybeRange({ kind: 'number', value: tok.value });
      case 'string': return { kind: 'string', value: tok.value };
      case 'bool': return { kind: 'bool', value: tok.value };
      case 'error': return { kind: 'error', value: errorFromCode(tok.value) };
      case 'ref': return this.maybeRange(refNode(tok));
      case 'name': return this.maybeRange({ kind: 'name', name: tok.value });
      case 'sheet': {
        const inner = this.parsePrimary();
        if (inner.kind === 'ref' || inner.kind === 'range' || inner.kind === 'name') inner.sheet = tok.value;
        return inner;
      }
      case 'func': return this.parseCall(tok);
      case 'op': {
        if (tok.value === '(') {
          const node = this.parseComparison();
          this.expectOp(')');
          return this.maybeRange(node);
        }
        if (tok.value === '{') return this.parseArrayConstant();
        throw new FormulaSyntaxError(`Unexpected "${tok.value}"`, tok.start);
      }
      default:
        throw new FormulaSyntaxError('Unexpected end of formula', tok.start);
    }
  }
  maybeRange(left) {
    if (!this.atOp(':')) return left;
    this.next();
    const rightTok = this.next();
    let right;
    if (rightTok.type === 'ref') right = refNode(rightTok);
    else if (rightTok.type === 'name') right = { kind: 'name', name: rightTok.value };
    else if (rightTok.type === 'number') right = { kind: 'number', value: rightTok.value };
    else throw new FormulaSyntaxError('Expected reference after ":"', rightTok.start);
    return makeRangeNode(left, right);
  }
  parseCall(tok) {
    this.expectOp('(');
    const args = [];
    if (!this.atOp(')')) {
      for (;;) {
        if (this.atOp(',') || this.atOp(';') || this.atOp(')')) {
          args.push({ kind: 'missing' });
        } else {
          args.push(this.parseComparison());
        }
        if (this.eatOp(',') || this.eatOp(';')) {
          if (this.atOp(')')) { args.push({ kind: 'missing' }); break; }
          continue;
        }
        break;
      }
    }
    this.expectOp(')');
    return { kind: 'call', name: tok.value.toUpperCase(), args };
  }
  parseArrayConstant() {
    const rows = [];
    let row = [];
    for (;;) {
      const sign = this.eatOp('-') ? -1 : (this.eatOp('+'), 1);
      const tok = this.next();
      let value;
      if (tok.type === 'number') value = sign * tok.value;
      else if (tok.type === 'string') value = tok.value;
      else if (tok.type === 'bool') value = tok.value;
      else if (tok.type === 'error') value = errorFromCode(tok.value);
      else throw new FormulaSyntaxError('Invalid array constant element', tok.start);
      if (this.atOp('%')) { this.next(); if (typeof value === 'number') value /= 100; }
      row.push(value);
      if (this.eatOp(',')) continue;
      if (this.eatOp(';')) { rows.push(row); row = []; continue; }
      break;
    }
    rows.push(row);
    this.expectOp('}');
    const width = Math.max(...rows.map((r) => r.length));
    for (const r of rows) while (r.length < width) r.push(null);
    return { kind: 'array', rows };
  }
}
function refNode(tok) {
  const text = tok.refText || tok.value;
  const range = parseRange(text);
  if (range && (range.wholeColumns || range.wholeRows || text.includes(':'))) {
    return { kind: 'range', sheet: tok.sheet || null, range: range.withSheet(tok.sheet || null), text };
  }
  const addr = parseAddress(text);
  if (addr) {
    return { kind: 'ref', sheet: tok.sheet || null, row: addr.row, col: addr.col, absRow: addr.absRow, absCol: addr.absCol, text };
  }
  return { kind: 'name', name: text, sheet: tok.sheet || null };
}
function makeRangeNode(left, right) {
  const sheet = left.sheet || right.sheet || null;
  const a = nodeToCoord(left);
  const b = nodeToCoord(right);
  if (!a || !b) return { kind: 'rangeExpr', left, right, sheet };
  const range = new CellRange(sheet, a.row, a.col, b.row, b.col, {
    absStartRow: a.absRow, absStartCol: a.absCol, absEndRow: b.absRow, absEndCol: b.absCol,
  });
  return { kind: 'range', sheet, range };
}
function nodeToCoord(node) {
  if (node.kind === 'ref') return node;
  if (node.kind === 'range') {
    return { row: node.range.startRow, col: node.range.startCol, absRow: node.range.absStartRow, absCol: node.range.absStartCol };
  }
  return null;
}
export function parseFormula(formula) {
  return new Parser(formula).parse();
}
export function tryParseFormula(formula) {
  try {
    return { ast: parseFormula(formula), error: null };
  } catch (e) {
    return { ast: null, error: e };
  }
}
export function walkAst(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  for (const key of ['left', 'right', 'arg']) if (node[key]) walkAst(node[key], visit);
  if (Array.isArray(node.args)) for (const a of node.args) walkAst(a, visit);
}
export function collectRefs(node, defaultSheet = null) {
  const refs = [];
  const ranges = [];
  const names = [];
  const functions = [];
  walkAst(node, (n) => {
    if (n.kind === 'ref') refs.push({ sheet: n.sheet || defaultSheet, row: n.row, col: n.col });
    else if (n.kind === 'range') ranges.push(n.range.withSheet(n.sheet || n.range.sheet || defaultSheet));
    else if (n.kind === 'name') names.push(n.name);
    else if (n.kind === 'call') functions.push(n.name);
    else if (n.kind === 'rangeExpr') {
      for (const side of [n.left, n.right]) {
        if (side.kind === 'ref') refs.push({ sheet: side.sheet || defaultSheet, row: side.row, col: side.col });
      }
    }
  });
  return { refs, ranges, names, functions };
}
const VOLATILE = new Set(['RAND', 'RANDBETWEEN', 'RANDARRAY', 'NOW', 'TODAY', 'OFFSET', 'INDIRECT']);
export function isVolatileAst(node) {
  let volatile = false;
  walkAst(node, (n) => { if (n.kind === 'call' && VOLATILE.has(n.name)) volatile = true; });
  return volatile;
}
export function astToFormula(node) {
  switch (node.kind) {
    case 'number': return String(node.value);
    case 'string': return '"' + node.value.replace(/"/g, '""') + '"';
    case 'bool': return node.value ? 'TRUE' : 'FALSE';
    case 'error': return node.value.code;
    case 'missing': return '';
    case 'name': return node.name;
    case 'ref': {
      const prefix = node.sheet ? node.sheet + '!' : '';
      return prefix + (node.absCol ? '$' : '') + colLetters(node.col) + (node.absRow ? '$' : '') + node.row;
    }
    case 'range': return node.range.toString();
    case 'array':
      return '{' + node.rows.map((r) => r.map((v) => (typeof v === 'string' ? '"' + v + '"' : String(v))).join(',')).join(';') + '}';
    case 'unary': return node.op + wrap(node.arg);
    case 'percent': return wrap(node.arg) + '%';
    case 'spillRef': return wrap(node.arg) + '#';
    case 'binary': return wrap(node.left) + node.op + wrap(node.right);
    case 'call': return node.name + '(' + node.args.map(astToFormula).join(',') + ')';
    default: return '';
  }
}
function wrap(node) {
  const s = astToFormula(node);
  return node.kind === 'binary' ? '(' + s + ')' : s;
}
function colLetters(col) {
  let s = '';
  let n = col;
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
