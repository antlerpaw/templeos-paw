import { parseCsv, stringifyCsv } from '../stdlib/csv.mjs';
import { clamp } from '../stdlib/math.mjs';

export class SheetError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'SheetError';
    this.code = code;
  }
}

export function columnToIndex(letters) {
  let n = 0;
  for (const ch of letters.toUpperCase()) {
    if (ch < 'A' || ch > 'Z') throw new SheetError('#REF!', `bad column ${letters}`);
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n - 1;
}

export function indexToColumn(index) {
  if (index < 0) throw new SheetError('#REF!', 'negative column');
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function parseRef(ref) {
  const m = /^(\$?)([A-Za-z]+)(\$?)([0-9]+)$/.exec(String(ref).trim());
  if (!m) throw new SheetError('#REF!', `bad cell reference ${ref}`);
  const row = Number(m[4]) - 1;
  if (row < 0) throw new SheetError('#REF!', `bad row in ${ref}`);
  return {
    col: columnToIndex(m[2]),
    row,
    colAbsolute: m[1] === '$',
    rowAbsolute: m[3] === '$',
  };
}

export function refName(col, row) {
  return `${indexToColumn(col)}${row + 1}`;
}

export function parseRange(text) {
  const parts = String(text).trim().split(':');
  if (parts.length === 1) {
    const r = parseRef(parts[0]);
    return { c1: r.col, r1: r.row, c2: r.col, r2: r.row };
  }
  if (parts.length !== 2) throw new SheetError('#REF!', `bad range ${text}`);
  const a = parseRef(parts[0]);
  const b = parseRef(parts[1]);
  return {
    c1: Math.min(a.col, b.col),
    r1: Math.min(a.row, b.row),
    c2: Math.max(a.col, b.col),
    r2: Math.max(a.row, b.row),
  };
}

export function rangeRefs(range) {
  const out = [];
  for (let r = range.r1; r <= range.r2; r += 1) {
    for (let c = range.c1; c <= range.c2; c += 1) out.push(refName(c, r));
  }
  return out;
}

function tokenizeFormula(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t') {
      i += 1;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      let value = '';
      for (;;) {
        if (j >= src.length) throw new SheetError('#VALUE!', 'unterminated string');
        if (src[j] === '"') {
          if (src[j + 1] === '"') {
            value += '"';
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        value += src[j];
        j += 1;
      }
      tokens.push({ type: 'string', value });
      i = j;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j += 1;
      tokens.push({ type: 'number', value: Number(src.slice(i, j)) });
      i = j;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_$.]/.test(src[j])) j += 1;
      tokens.push({ type: 'word', value: src.slice(i, j) });
      i = j;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '<>'].includes(two)) {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }
    if ('(),:+-*/^&%=<>'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    throw new SheetError('#VALUE!', `unexpected character ${ch}`);
  }
  tokens.push({ type: 'eof', value: '' });
  return tokens;
}

class FormulaParser {
  constructor(src) {
    this.tokens = tokenizeFormula(src);
    this.i = 0;
  }
  peek() {
    return this.tokens[this.i];
  }
  next() {
    const t = this.tokens[this.i];
    this.i += 1;
    return t;
  }
  acceptOp(op) {
    const t = this.peek();
    if (t.type === 'op' && t.value === op) {
      this.i += 1;
      return true;
    }
    return false;
  }
  expectOp(op) {
    if (!this.acceptOp(op)) throw new SheetError('#VALUE!', `expected ${op}`);
  }
  parse() {
    const expr = this.parseComparison();
    if (this.peek().type !== 'eof') throw new SheetError('#VALUE!', 'trailing input in formula');
    return expr;
  }
  parseComparison() {
    const left = this.parseConcat();
    const t = this.peek();
    if (t.type === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(t.value)) {
      this.i += 1;
      return { type: 'binary', op: t.value, left, right: this.parseConcat() };
    }
    return left;
  }
  parseConcat() {
    let left = this.parseAdditive();
    while (this.acceptOp('&')) {
      left = { type: 'binary', op: '&', left, right: this.parseAdditive() };
    }
    return left;
  }
  parseAdditive() {
    let left = this.parseMultiplicative();
    for (;;) {
      if (this.acceptOp('+')) left = { type: 'binary', op: '+', left, right: this.parseMultiplicative() };
      else if (this.acceptOp('-')) left = { type: 'binary', op: '-', left, right: this.parseMultiplicative() };
      else break;
    }
    return left;
  }
  parseMultiplicative() {
    let left = this.parsePower();
    for (;;) {
      if (this.acceptOp('*')) left = { type: 'binary', op: '*', left, right: this.parsePower() };
      else if (this.acceptOp('/')) left = { type: 'binary', op: '/', left, right: this.parsePower() };
      else break;
    }
    return left;
  }
  parsePower() {
    const base = this.parseUnary();
    if (this.acceptOp('^')) {
      return { type: 'binary', op: '^', left: base, right: this.parsePower() };
    }
    return base;
  }
  parseUnary() {
    if (this.acceptOp('-')) return { type: 'unary', op: '-', arg: this.parseUnary() };
    if (this.acceptOp('+')) return this.parseUnary();
    let expr = this.parsePrimary();
    while (this.acceptOp('%')) expr = { type: 'unary', op: '%', arg: expr };
    return expr;
  }
  parsePrimary() {
    const t = this.next();
    if (t.type === 'number' || t.type === 'string') return { type: 'literal', value: t.value };
    if (t.type === 'op' && t.value === '(') {
      const inner = this.parseComparison();
      this.expectOp(')');
      return inner;
    }
    if (t.type === 'word') {
      const upper = t.value.toUpperCase();
      if (this.acceptOp('(')) {
        const args = [];
        if (!this.acceptOp(')')) {
          args.push(this.parseComparison());
          while (this.acceptOp(',')) args.push(this.parseComparison());
          this.expectOp(')');
        }
        return { type: 'call', name: upper, args };
      }
      if (upper === 'TRUE') return { type: 'literal', value: true };
      if (upper === 'FALSE') return { type: 'literal', value: false };
      if (/^\$?[A-Za-z]+\$?[0-9]+$/.test(t.value)) {
        if (this.acceptOp(':')) {
          const end = this.next();
          if (end.type !== 'word' || !/^\$?[A-Za-z]+\$?[0-9]+$/.test(end.value)) {
            throw new SheetError('#REF!', 'bad range end');
          }
          return { type: 'range', range: parseRange(`${t.value}:${end.value}`) };
        }
        const r = parseRef(t.value);
        return { type: 'ref', col: r.col, row: r.row, name: refName(r.col, r.row) };
      }
      return { type: 'name', name: upper };
    }
    throw new SheetError('#VALUE!', `unexpected token ${t.value}`);
  }
}

export function parseFormula(src) {
  const body = src.startsWith('=') ? src.slice(1) : src;
  return new FormulaParser(body).parse();
}

export function formulaDependencies(expr, namedRanges = new Map()) {
  const deps = new Set();
  const walk = (node) => {
    if (!node) return;
    if (node.type === 'ref') deps.add(node.name);
    else if (node.type === 'range') {
      for (const ref of rangeRefs(node.range)) deps.add(ref);
    } else if (node.type === 'name') {
      const range = namedRanges.get(node.name);
      if (range) for (const ref of rangeRefs(range)) deps.add(ref);
    } else if (node.type === 'binary') {
      walk(node.left);
      walk(node.right);
    } else if (node.type === 'unary') walk(node.arg);
    else if (node.type === 'call') node.args.forEach(walk);
  };
  walk(expr);
  return deps;
}

function isErrorValue(v) {
  return typeof v === 'string' && /^#[A-Z0-9/!?]+$/.test(v);
}

function toNumber(v) {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (isErrorValue(v)) throw new SheetError(v);
  const n = Number(v);
  if (Number.isNaN(n)) throw new SheetError('#VALUE!', `not a number: ${v}`);
  return n;
}

function toText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
}

function truthy(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (v === null || v === undefined || v === '') return false;
  if (isErrorValue(v)) throw new SheetError(v);
  return String(v).toUpperCase() === 'TRUE';
}

function compareSheet(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === 'boolean' && typeof b === 'boolean') return a === b ? 0 : a ? 1 : -1;
  const sa = toText(a).toLowerCase();
  const sb = toText(b).toLowerCase();
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

export function formatNumber(value, pattern = 'general') {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'number') return toText(value);
  if (pattern === 'general') {
    if (Number.isInteger(value)) return String(value);
    return String(Math.round(value * 1e10) / 1e10);
  }
  if (pattern === 'percent') return `${(value * 100).toFixed(1)}%`;
  if (pattern === 'percent0') return `${Math.round(value * 100)}%`;
  if (pattern.startsWith('currency:')) {
    const symbol = pattern.slice('currency:'.length) || '$';
    const sign = value < 0 ? '-' : '';
    return `${sign}${symbol}${groupThousands(Math.abs(value).toFixed(2))}`;
  }
  if (pattern === 'comma') return groupThousands(value.toFixed(2));
  if (pattern === 'comma0') return groupThousands(String(Math.round(value)));
  const m = /^0(\.0+)?$/.exec(pattern);
  if (m) {
    const decimals = m[1] ? m[1].length - 1 : 0;
    return value.toFixed(decimals);
  }
  const sci = /^0\.0+E\+00$/.exec(pattern);
  if (sci) return value.toExponential(2).toUpperCase();
  return formatNumber(value, 'general');
}

function groupThousands(text) {
  const [intPart, frac] = text.split('.');
  const sign = intPart.startsWith('-') ? '-' : '';
  const digits = sign ? intPart.slice(1) : intPart;
  let grouped = '';
  for (let i = 0; i < digits.length; i += 1) {
    if (i > 0 && (digits.length - i) % 3 === 0) grouped += ',';
    grouped += digits[i];
  }
  return sign + grouped + (frac !== undefined ? `.${frac}` : '');
}

export class Sheet {
  constructor(name = 'Sheet1') {
    this.name = name;
    this.cells = new Map();
    this.namedRanges = new Map();
    this.undoStack = [];
    this.redoStack = [];
  }
  defineName(name, rangeText) {
    this.namedRanges.set(name.toUpperCase(), parseRange(rangeText));
    this.recalculate();
  }
  setCell(ref, raw, options = {}) {
    const parsed = parseRef(ref);
    const name = refName(parsed.col, parsed.row);
    if (!options.skipHistory) {
      this.undoStack.push(this.snapshot());
      this.redoStack = [];
    }
    if (raw === null || raw === undefined || raw === '') {
      this.cells.delete(name);
    } else if (typeof raw === 'string' && raw.startsWith('=')) {
      let ast = null;
      let parseError = null;
      try {
        ast = parseFormula(raw);
      } catch (err) {
        parseError = err.code || '#VALUE!';
      }
      this.cells.set(name, {
        raw, formula: raw, ast, parseError, value: null,
        format: options.format || this.cells.get(name)?.format || 'general',
      });
    } else {
      this.cells.set(name, {
        raw, formula: null, ast: null, parseError: null, value: raw,
        format: options.format || this.cells.get(name)?.format || 'general',
      });
    }
    this.recalculate();
    return this.getValue(name);
  }
  setFormat(ref, format) {
    const parsed = parseRef(ref);
    const name = refName(parsed.col, parsed.row);
    const cell = this.cells.get(name);
    if (cell) cell.format = format;
    else this.cells.set(name, { raw: null, formula: null, ast: null, value: null, format });
  }
  getCell(ref) {
    const parsed = parseRef(ref);
    return this.cells.get(refName(parsed.col, parsed.row)) || null;
  }
  getValue(ref) {
    const cell = this.getCell(ref);
    return cell ? cell.value : null;
  }
  getDisplay(ref) {
    const cell = this.getCell(ref);
    if (!cell) return '';
    return formatNumber(cell.value, cell.format || 'general');
  }
  rawValueAt(col, row) {
    const cell = this.cells.get(refName(col, row));
    return cell ? cell.value : null;
  }
  dependenciesOf(name) {
    const cell = this.cells.get(name);
    if (!cell || !cell.ast) return new Set();
    return formulaDependencies(cell.ast, this.namedRanges);
  }
  findCycles() {
    const state = new Map();
    const cycles = [];
    const stack = [];
    const visit = (name) => {
      state.set(name, 'visiting');
      stack.push(name);
      for (const dep of this.dependenciesOf(name)) {
        if (!this.cells.get(dep)?.ast) continue;
        if (state.get(dep) === 'visiting') {
          cycles.push(stack.slice(stack.indexOf(dep)).concat(dep));
        } else if (!state.has(dep)) visit(dep);
      }
      stack.pop();
      state.set(name, 'done');
    };
    for (const name of this.cells.keys()) {
      if (!state.has(name) && this.cells.get(name).ast) visit(name);
    }
    return cycles;
  }
  recalculate() {
    const cycleCells = new Set();
    for (const cycle of this.findCycles()) {
      for (const name of cycle) cycleCells.add(name);
    }
    const memo = new Map();
    const evaluating = new Set();
    const evaluateCell = (name) => {
      if (memo.has(name)) return memo.get(name);
      const cell = this.cells.get(name);
      if (!cell) return null;
      if (!cell.ast) {
        memo.set(name, cell.value);
        return cell.value;
      }
      if (cell.parseError) {
        cell.value = cell.parseError;
        memo.set(name, cell.value);
        return cell.value;
      }
      if (cycleCells.has(name)) {
        cell.value = '#CYCLE!';
        memo.set(name, cell.value);
        return cell.value;
      }
      if (evaluating.has(name)) return '#CYCLE!';
      evaluating.add(name);
      try {
        cell.value = this.evalNode(cell.ast, evaluateCell);
      } catch (err) {
        cell.value = err instanceof SheetError ? err.code : '#VALUE!';
      }
      evaluating.delete(name);
      memo.set(name, cell.value);
      return cell.value;
    };
    for (const name of this.cells.keys()) evaluateCell(name);
    return this;
  }
  evalNode(node, evaluateCell) {
    switch (node.type) {
      case 'literal':
        return node.value;
      case 'ref': {
        const v = evaluateCell(node.name);
        if (isErrorValue(v)) throw new SheetError(v);
        return v;
      }
      case 'range':
        return this.rangeValues(node.range, evaluateCell);
      case 'name': {
        const range = this.namedRanges.get(node.name);
        if (!range) throw new SheetError('#NAME?', `unknown name ${node.name}`);
        const values = this.rangeValues(range, evaluateCell);
        if (values.length === 1 && values[0].length === 1) return values[0][0];
        return values;
      }
      case 'unary': {
        const v = this.evalNode(node.arg, evaluateCell);
        if (node.op === '-') return -toNumber(v);
        if (node.op === '%') return toNumber(v) / 100;
        throw new SheetError('#VALUE!');
      }
      case 'binary':
        return this.evalBinary(node, evaluateCell);
      case 'call':
        return this.evalCall(node, evaluateCell);
      default:
        throw new SheetError('#VALUE!', `bad node ${node.type}`);
    }
  }
  rangeValues(range, evaluateCell) {
    const rows = [];
    for (let r = range.r1; r <= range.r2; r += 1) {
      const row = [];
      for (let c = range.c1; c <= range.c2; c += 1) {
        row.push(evaluateCell(refName(c, r)));
      }
      rows.push(row);
    }
    return rows;
  }
  evalBinary(node, evaluateCell) {
    const l = this.evalNode(node.left, evaluateCell);
    const r = this.evalNode(node.right, evaluateCell);
    if (Array.isArray(l) || Array.isArray(r)) throw new SheetError('#VALUE!', 'range in scalar op');
    if (node.op === '&') return toText(l) + toText(r);
    if (['=', '<>', '<', '>', '<=', '>='].includes(node.op)) {
      const c = compareSheet(l, r);
      if (node.op === '=') return c === 0;
      if (node.op === '<>') return c !== 0;
      if (node.op === '<') return c < 0;
      if (node.op === '>') return c > 0;
      if (node.op === '<=') return c <= 0;
      return c >= 0;
    }
    const a = toNumber(l);
    const b = toNumber(r);
    if (node.op === '+') return a + b;
    if (node.op === '-') return a - b;
    if (node.op === '*') return a * b;
    if (node.op === '/') {
      if (b === 0) throw new SheetError('#DIV/0!');
      return a / b;
    }
    if (node.op === '^') return a ** b;
    throw new SheetError('#VALUE!');
  }
  flattenArgs(node, evaluateCell) {
    const out = [];
    for (const arg of node.args) {
      const v = this.evalNode(arg, evaluateCell);
      if (Array.isArray(v)) {
        for (const row of v) for (const cell of row) out.push(cell);
      } else out.push(v);
    }
    return out;
  }
  numericArgs(node, evaluateCell) {
    return this.flattenArgs(node, evaluateCell)
      .filter((v) => v !== null && v !== undefined && v !== '')
      .map((v) => toNumber(v));
  }
  evalCall(node, evaluateCell) {
    const name = node.name;
    if (name === 'IF') {
      if (node.args.length < 2) throw new SheetError('#VALUE!', 'IF needs 2+ args');
      const cond = truthy(this.evalNode(node.args[0], evaluateCell));
      if (cond) return this.evalNode(node.args[1], evaluateCell);
      return node.args.length > 2 ? this.evalNode(node.args[2], evaluateCell) : false;
    }
    if (name === 'IFERROR') {
      try {
        return this.evalNode(node.args[0], evaluateCell);
      } catch (err) {
        return node.args.length > 1 ? this.evalNode(node.args[1], evaluateCell) : '';
      }
    }
    if (name === 'VLOOKUP' || name === 'HLOOKUP') return this.lookup(node, evaluateCell, name);
    if (name === 'INDEX') {
      const table = this.evalNode(node.args[0], evaluateCell);
      const rowIdx = toNumber(this.evalNode(node.args[1], evaluateCell));
      const colIdx = node.args.length > 2
        ? toNumber(this.evalNode(node.args[2], evaluateCell)) : 1;
      if (!Array.isArray(table)) throw new SheetError('#VALUE!', 'INDEX needs range');
      const row = table[rowIdx - 1];
      if (!row || colIdx < 1 || colIdx > row.length) throw new SheetError('#REF!');
      return row[colIdx - 1];
    }
    if (name === 'MATCH') {
      const needle = this.evalNode(node.args[0], evaluateCell);
      const table = this.evalNode(node.args[1], evaluateCell);
      const flat = Array.isArray(table) ? table.flat() : [table];
      const idx = flat.findIndex((v) => compareSheet(v, needle) === 0);
      if (idx < 0) throw new SheetError('#N/A');
      return idx + 1;
    }
    if (name === 'SUMIF' || name === 'COUNTIF' || name === 'AVERAGEIF') {
      return this.conditionalAggregate(node, evaluateCell, name);
    }
    const flat = this.flattenArgs(node, evaluateCell);
    switch (name) {
      case 'SUM': return this.numericArgs(node, evaluateCell).reduce((s, v) => s + v, 0);
      case 'AVERAGE': case 'AVG': {
        const nums = this.numericArgs(node, evaluateCell);
        if (nums.length === 0) throw new SheetError('#DIV/0!');
        return nums.reduce((s, v) => s + v, 0) / nums.length;
      }
      case 'MIN': {
        const nums = this.numericArgs(node, evaluateCell);
        return nums.length ? Math.min(...nums) : 0;
      }
      case 'MAX': {
        const nums = this.numericArgs(node, evaluateCell);
        return nums.length ? Math.max(...nums) : 0;
      }
      case 'COUNT':
        return flat.filter((v) => typeof v === 'number').length;
      case 'COUNTA':
        return flat.filter((v) => v !== null && v !== undefined && v !== '').length;
      case 'COUNTBLANK':
        return flat.filter((v) => v === null || v === undefined || v === '').length;
      case 'AND': return flat.every((v) => truthy(v));
      case 'OR': return flat.some((v) => truthy(v));
      case 'NOT': return !truthy(flat[0]);
      case 'ABS': return Math.abs(toNumber(flat[0]));
      case 'SQRT': {
        const v = toNumber(flat[0]);
        if (v < 0) throw new SheetError('#NUM!');
        return Math.sqrt(v);
      }
      case 'POWER': return toNumber(flat[0]) ** toNumber(flat[1]);
      case 'ROUND': {
        const digits = flat.length > 1 ? toNumber(flat[1]) : 0;
        const f = 10 ** digits;
        return Math.round(toNumber(flat[0]) * f) / f;
      }
      case 'FLOOR': return Math.floor(toNumber(flat[0]));
      case 'CEILING': return Math.ceil(toNumber(flat[0]));
      case 'MOD': {
        const b = toNumber(flat[1]);
        if (b === 0) throw new SheetError('#DIV/0!');
        return ((toNumber(flat[0]) % b) + b) % b;
      }
      case 'LEN': return toText(flat[0]).length;
      case 'LEFT': return toText(flat[0]).slice(0, flat.length > 1 ? toNumber(flat[1]) : 1);
      case 'RIGHT': {
        const s = toText(flat[0]);
        const n = flat.length > 1 ? toNumber(flat[1]) : 1;
        return s.slice(Math.max(0, s.length - n));
      }
      case 'MID': {
        const s = toText(flat[0]);
        const start = Math.max(0, toNumber(flat[1]) - 1);
        return s.slice(start, start + toNumber(flat[2]));
      }
      case 'UPPER': return toText(flat[0]).toUpperCase();
      case 'LOWER': return toText(flat[0]).toLowerCase();
      case 'TRIM': return toText(flat[0]).trim().replace(/\s+/g, ' ');
      case 'CONCAT': case 'CONCATENATE':
        return flat.map((v) => toText(v)).join('');
      case 'TEXT': return formatNumber(toNumber(flat[0]), toText(flat[1]) || 'general');
      case 'CLAMP': return clamp(toNumber(flat[0]), toNumber(flat[1]), toNumber(flat[2]));
      case 'MEDIAN': {
        const nums = this.numericArgs(node, evaluateCell).sort((a, b) => a - b);
        if (nums.length === 0) throw new SheetError('#NUM!');
        const mid = Math.floor(nums.length / 2);
        return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
      }
      case 'STDEV': {
        const nums = this.numericArgs(node, evaluateCell);
        if (nums.length < 2) throw new SheetError('#DIV/0!');
        const mean = nums.reduce((s, v) => s + v, 0) / nums.length;
        const variance = nums.reduce((s, v) => s + (v - mean) ** 2, 0) / (nums.length - 1);
        return Math.sqrt(variance);
      }
      default:
        throw new SheetError('#NAME?', `unknown function ${name}`);
    }
  }
  lookup(node, evaluateCell, kind) {
    const needle = this.evalNode(node.args[0], evaluateCell);
    const table = this.evalNode(node.args[1], evaluateCell);
    const index = toNumber(this.evalNode(node.args[2], evaluateCell));
    const exact = node.args.length > 3
      ? !truthy(this.evalNode(node.args[3], evaluateCell)) : false;
    if (!Array.isArray(table)) throw new SheetError('#VALUE!', 'lookup needs range');
    if (kind === 'VLOOKUP') {
      let best = null;
      for (const row of table) {
        const c = compareSheet(row[0], needle);
        if (c === 0) {
          if (index < 1 || index > row.length) throw new SheetError('#REF!');
          return row[index - 1];
        }
        if (!exact && c < 0) best = row;
      }
      if (best) return best[index - 1];
      throw new SheetError('#N/A');
    }
    let bestCol = -1;
    const width = table[0]?.length || 0;
    for (let c = 0; c < width; c += 1) {
      const cmp = compareSheet(table[0][c], needle);
      if (cmp === 0) {
        if (index < 1 || index > table.length) throw new SheetError('#REF!');
        return table[index - 1][c];
      }
      if (!exact && cmp < 0) bestCol = c;
    }
    if (bestCol >= 0) return table[index - 1][bestCol];
    throw new SheetError('#N/A');
  }
  conditionalAggregate(node, evaluateCell, name) {
    const criteriaRange = this.evalNode(node.args[0], evaluateCell);
    const criteria = this.evalNode(node.args[1], evaluateCell);
    const sumRange = node.args.length > 2
      ? this.evalNode(node.args[2], evaluateCell) : criteriaRange;
    const critFlat = Array.isArray(criteriaRange) ? criteriaRange.flat() : [criteriaRange];
    const sumFlat = Array.isArray(sumRange) ? sumRange.flat() : [sumRange];
    const test = makeCriteria(criteria);
    const picked = [];
    critFlat.forEach((v, i) => {
      if (test(v)) picked.push(sumFlat[i]);
    });
    if (name === 'COUNTIF') return picked.length;
    const nums = picked.filter((v) => typeof v === 'number');
    if (name === 'SUMIF') return nums.reduce((s, v) => s + v, 0);
    if (nums.length === 0) throw new SheetError('#DIV/0!');
    return nums.reduce((s, v) => s + v, 0) / nums.length;
  }
  fillSeries(startRef, values, direction = 'down') {
    const start = parseRef(startRef);
    values.forEach((value, i) => {
      const col = direction === 'right' ? start.col + i : start.col;
      const row = direction === 'right' ? start.row : start.row + i;
      this.setCell(refName(col, row), value, { skipHistory: i > 0 });
    });
  }
  sortRange(rangeText, keyColumnOffset = 0, ascending = true) {
    const range = parseRange(rangeText);
    const rows = [];
    for (let r = range.r1; r <= range.r2; r += 1) {
      const row = [];
      for (let c = range.c1; c <= range.c2; c += 1) {
        const cell = this.cells.get(refName(c, r));
        row.push(cell ? { raw: cell.raw, format: cell.format } : null);
      }
      rows.push(row);
    }
    const keyOf = (row) => {
      const entry = row[keyColumnOffset];
      if (!entry) return null;
      return typeof entry.raw === 'string' && entry.raw.startsWith('=')
        ? entry.raw : entry.raw;
    };
    rows.sort((a, b) => compareSheet(keyOf(a), keyOf(b)) * (ascending ? 1 : -1));
    this.undoStack.push(this.snapshot());
    rows.forEach((row, ri) => {
      row.forEach((entry, ci) => {
        const name = refName(range.c1 + ci, range.r1 + ri);
        if (entry) this.setCell(name, entry.raw, { skipHistory: true, format: entry.format });
        else this.setCell(name, null, { skipHistory: true });
      });
    });
    this.recalculate();
  }
  insertRows(atRow, count = 1) {
    this.shiftCells(0, atRow - 1, 0, count);
  }
  insertColumns(atColumn, count = 1) {
    this.shiftCells(atColumn - 1, 0, count, 0);
  }
  shiftCells(fromCol, fromRow, dCol, dRow) {
    this.undoStack.push(this.snapshot());
    const moved = new Map();
    for (const [name, cell] of this.cells) {
      const r = parseRef(name);
      const shiftCol = dCol > 0 && r.col >= fromCol;
      const shiftRow = dRow > 0 && r.row >= fromRow;
      const newName = refName(r.col + (shiftCol ? dCol : 0), r.row + (shiftRow ? dRow : 0));
      const copy = { ...cell };
      if (copy.formula) {
        copy.formula = shiftFormulaRefs(copy.formula, fromCol, fromRow, dCol, dRow);
        copy.raw = copy.formula;
        try {
          copy.ast = parseFormula(copy.formula);
          copy.parseError = null;
        } catch (err) {
          copy.parseError = err.code || '#VALUE!';
        }
      }
      moved.set(newName, copy);
    }
    this.cells = moved;
    this.recalculate();
  }
  snapshot() {
    return JSON.stringify({
      cells: [...this.cells.entries()].map(([k, v]) => [k, { raw: v.raw, format: v.format }]),
      named: [...this.namedRanges.entries()],
    });
  }
  restore(text) {
    const data = JSON.parse(text);
    this.cells = new Map();
    this.namedRanges = new Map(data.named);
    for (const [name, entry] of data.cells) {
      this.setCell(name, entry.raw, { skipHistory: true, format: entry.format });
    }
    this.recalculate();
  }
  undo() {
    if (this.undoStack.length === 0) return false;
    this.redoStack.push(this.snapshot());
    this.restore(this.undoStack.pop());
    return true;
  }
  redo() {
    if (this.redoStack.length === 0) return false;
    this.undoStack.push(this.snapshot());
    this.restore(this.redoStack.pop());
    return true;
  }
  bounds() {
    let maxCol = -1;
    let maxRow = -1;
    for (const name of this.cells.keys()) {
      const r = parseRef(name);
      maxCol = Math.max(maxCol, r.col);
      maxRow = Math.max(maxRow, r.row);
    }
    return { maxCol, maxRow };
  }
  toGrid() {
    const { maxCol, maxRow } = this.bounds();
    const grid = [];
    for (let r = 0; r <= maxRow; r += 1) {
      const row = [];
      for (let c = 0; c <= maxCol; c += 1) row.push(this.rawValueAt(c, r));
      grid.push(row);
    }
    return grid;
  }
  toCsv() {
    const grid = this.toGrid().map((row) => row.map((v) => (v === null ? '' : v)));
    return stringifyCsv(grid);
  }
  static fromCsv(text, name = 'Imported') {
    const sheet = new Sheet(name);
    const rows = parseCsv(text);
    rows.forEach((row, r) => {
      row.forEach((value, c) => {
        const num = Number(value);
        const raw = value !== '' && !Number.isNaN(num) ? num : value;
        if (value !== '') sheet.setCell(refName(c, r), raw, { skipHistory: true });
      });
    });
    sheet.undoStack = [];
    return sheet;
  }
  serialize() {
    return JSON.stringify({
      magic: 'PAWSHEET1',
      name: this.name,
      cells: [...this.cells.entries()].map(([k, v]) => [k, v.raw, v.format]),
      named: [...this.namedRanges.entries()],
    });
  }
  static deserialize(text) {
    const data = JSON.parse(text);
    if (data.magic !== 'PAWSHEET1') throw new SheetError('#VALUE!', 'bad sheet magic');
    const sheet = new Sheet(data.name);
    sheet.namedRanges = new Map(data.named);
    for (const [name, raw, format] of data.cells) {
      sheet.setCell(name, raw, { skipHistory: true, format });
    }
    sheet.undoStack = [];
    sheet.recalculate();
    return sheet;
  }
}

function makeCriteria(criteria) {
  if (typeof criteria === 'string') {
    const m = /^(>=|<=|<>|>|<|=)(.*)$/.exec(criteria);
    if (m) {
      const target = Number.isNaN(Number(m[2])) ? m[2] : Number(m[2]);
      return (v) => {
        const c = compareSheet(v, target);
        if (m[1] === '>=') return c >= 0;
        if (m[1] === '<=') return c <= 0;
        if (m[1] === '<>') return c !== 0;
        if (m[1] === '>') return c > 0;
        if (m[1] === '<') return c < 0;
        return c === 0;
      };
    }
    if (criteria.includes('*')) {
      const re = new RegExp(`^${criteria.split('*').map(escapeRegExp).join('.*')}$`, 'i');
      return (v) => re.test(toText(v));
    }
  }
  return (v) => compareSheet(v, criteria) === 0;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function shiftFormulaRefs(formula, fromCol, fromRow, dCol, dRow) {
  return formula.replace(/(\$?)([A-Za-z]+)(\$?)([0-9]+)/g, (match, cd, letters, rd, digits, offset, whole) => {
    const after = whole[offset + match.length];
    if (after === '(') return match;
    const col = columnToIndex(letters);
    const row = Number(digits) - 1;
    const newCol = dCol > 0 && col >= fromCol && cd !== '$' ? col + dCol : col;
    const newRow = dRow > 0 && row >= fromRow && rd !== '$' ? row + dRow : row;
    return `${cd}${indexToColumn(newCol)}${rd}${newRow + 1}`;
  });
}
