import { crc32 } from '../kernel/checksum.mjs';
import { deepClone, stableStringify } from '../stdlib/json.mjs';

export class SqlError extends Error {
  constructor(message, position = -1) {
    super(message);
    this.name = 'SqlError';
    this.position = position;
  }
}

const KEYWORDS = new Set([
  'CREATE', 'TABLE', 'IF', 'NOT', 'EXISTS', 'DROP', 'INDEX', 'UNIQUE', 'INSERT',
  'INTO', 'VALUES', 'SELECT', 'DISTINCT', 'FROM', 'WHERE', 'GROUP', 'BY',
  'HAVING', 'ORDER', 'ASC', 'DESC', 'LIMIT', 'OFFSET', 'UPDATE', 'SET',
  'DELETE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'CROSS', 'ON', 'AS',
  'AND', 'OR', 'IS', 'NULL', 'IN', 'LIKE', 'BETWEEN', 'PRIMARY', 'KEY',
  'DEFAULT', 'BEGIN', 'COMMIT', 'ROLLBACK', 'TRANSACTION', 'TRUE', 'FALSE',
  'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'ALTER', 'ADD', 'COLUMN',
]);

export function tokenizeSql(sql) {
  const tokens = [];
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < n && sql[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end < 0) throw new SqlError('unterminated comment', i);
      i = end + 2;
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      let value = '';
      for (;;) {
        if (j >= n) throw new SqlError('unterminated string', i);
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") {
            value += "'";
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        value += sql[j];
        j += 1;
      }
      tokens.push({ type: 'string', value, pos: i });
      i = j;
      continue;
    }
    if (ch === '"' || ch === '`') {
      const end = sql.indexOf(ch, i + 1);
      if (end < 0) throw new SqlError('unterminated identifier', i);
      tokens.push({ type: 'ident', value: sql.slice(i + 1, end), pos: i });
      i = end + 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(sql[i + 1] || ''))) {
      let j = i;
      let seenDot = false;
      while (j < n && /[0-9.]/.test(sql[j])) {
        if (sql[j] === '.') {
          if (seenDot) break;
          seenDot = true;
        }
        j += 1;
      }
      if (sql[j] === 'e' || sql[j] === 'E') {
        let k = j + 1;
        if (sql[k] === '+' || sql[k] === '-') k += 1;
        if (/[0-9]/.test(sql[k] || '')) {
          while (k < n && /[0-9]/.test(sql[k])) k += 1;
          j = k;
        }
      }
      tokens.push({ type: 'number', value: Number(sql.slice(i, j)), pos: i });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_$]/.test(sql[j])) j += 1;
      const word = sql.slice(i, j);
      const upper = word.toUpperCase();
      if (KEYWORDS.has(upper)) tokens.push({ type: 'keyword', value: upper, pos: i });
      else tokens.push({ type: 'ident', value: word, pos: i });
      i = j;
      continue;
    }
    const two = sql.slice(i, i + 2);
    if (['<=', '>=', '<>', '!=', '||'].includes(two)) {
      tokens.push({ type: 'op', value: two === '!=' ? '<>' : two, pos: i });
      i += 2;
      continue;
    }
    if ('(),.;=<>+-*/%'.includes(ch)) {
      tokens.push({ type: 'op', value: ch, pos: i });
      i += 1;
      continue;
    }
    throw new SqlError(`unexpected character ${ch}`, i);
  }
  tokens.push({ type: 'eof', value: '', pos: n });
  return tokens;
}

class Parser {
  constructor(sql) {
    this.tokens = tokenizeSql(sql);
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
  atKeyword(word) {
    const t = this.peek();
    return t.type === 'keyword' && t.value === word;
  }
  acceptKeyword(word) {
    if (this.atKeyword(word)) {
      this.i += 1;
      return true;
    }
    return false;
  }
  expectKeyword(word) {
    if (!this.acceptKeyword(word)) {
      throw new SqlError(`expected ${word}, got ${this.peek().value || 'end'}`, this.peek().pos);
    }
  }
  atOp(op) {
    const t = this.peek();
    return t.type === 'op' && t.value === op;
  }
  acceptOp(op) {
    if (this.atOp(op)) {
      this.i += 1;
      return true;
    }
    return false;
  }
  expectOp(op) {
    if (!this.acceptOp(op)) {
      throw new SqlError(`expected ${op}, got ${this.peek().value || 'end'}`, this.peek().pos);
    }
  }
  ident() {
    const t = this.next();
    if (t.type !== 'ident') throw new SqlError(`expected identifier, got ${t.value}`, t.pos);
    return t.value;
  }
  parseStatement() {
    let stmt;
    if (this.atKeyword('CREATE')) stmt = this.parseCreate();
    else if (this.atKeyword('DROP')) stmt = this.parseDrop();
    else if (this.atKeyword('INSERT')) stmt = this.parseInsert();
    else if (this.atKeyword('SELECT')) stmt = this.parseSelect();
    else if (this.atKeyword('UPDATE')) stmt = this.parseUpdate();
    else if (this.atKeyword('DELETE')) stmt = this.parseDelete();
    else if (this.atKeyword('ALTER')) stmt = this.parseAlter();
    else if (this.acceptKeyword('BEGIN')) {
      this.acceptKeyword('TRANSACTION');
      stmt = { kind: 'begin' };
    } else if (this.acceptKeyword('COMMIT')) {
      this.acceptKeyword('TRANSACTION');
      stmt = { kind: 'commit' };
    } else if (this.acceptKeyword('ROLLBACK')) {
      this.acceptKeyword('TRANSACTION');
      stmt = { kind: 'rollback' };
    } else {
      throw new SqlError(`unsupported statement starting with ${this.peek().value}`, this.peek().pos);
    }
    this.acceptOp(';');
    if (this.peek().type !== 'eof') {
      throw new SqlError(`unexpected trailing input ${this.peek().value}`, this.peek().pos);
    }
    return stmt;
  }
  parseCreate() {
    this.expectKeyword('CREATE');
    let unique = false;
    if (this.acceptKeyword('UNIQUE')) unique = true;
    if (this.acceptKeyword('INDEX')) {
      const name = this.ident();
      this.expectKeyword('ON');
      const table = this.ident();
      this.expectOp('(');
      const columns = [this.ident()];
      while (this.acceptOp(',')) columns.push(this.ident());
      this.expectOp(')');
      return { kind: 'createIndex', name, table, columns, unique };
    }
    if (unique) throw new SqlError('UNIQUE only valid for INDEX here');
    this.expectKeyword('TABLE');
    let ifNotExists = false;
    if (this.acceptKeyword('IF')) {
      this.expectKeyword('NOT');
      this.expectKeyword('EXISTS');
      ifNotExists = true;
    }
    const name = this.ident();
    this.expectOp('(');
    const columns = [];
    do {
      if (this.acceptKeyword('PRIMARY')) {
        this.expectKeyword('KEY');
        this.expectOp('(');
        const pk = this.ident();
        this.expectOp(')');
        columns.push({ tablePrimaryKey: pk });
        continue;
      }
      const colName = this.ident();
      const typeTok = this.next();
      if (typeTok.type !== 'ident') throw new SqlError('expected column type', typeTok.pos);
      const col = {
        name: colName,
        type: normalizeType(typeTok.value),
        primaryKey: false,
        notNull: false,
        unique: false,
        default: undefined,
        hasDefault: false,
      };
      for (;;) {
        if (this.acceptKeyword('PRIMARY')) {
          this.expectKeyword('KEY');
          col.primaryKey = true;
          col.notNull = true;
        } else if (this.acceptKeyword('NOT')) {
          this.expectKeyword('NULL');
          col.notNull = true;
        } else if (this.acceptKeyword('UNIQUE')) {
          col.unique = true;
        } else if (this.acceptKeyword('DEFAULT')) {
          col.default = this.parseExpr();
          col.hasDefault = true;
        } else break;
      }
      columns.push(col);
    } while (this.acceptOp(','));
    this.expectOp(')');
    const tablePk = columns.find((c) => c.tablePrimaryKey);
    const real = columns.filter((c) => !c.tablePrimaryKey);
    if (tablePk) {
      const target = real.find((c) => c.name === tablePk.tablePrimaryKey);
      if (!target) throw new SqlError(`primary key column ${tablePk.tablePrimaryKey} missing`);
      target.primaryKey = true;
      target.notNull = true;
    }
    return { kind: 'createTable', name, columns: real, ifNotExists };
  }
  parseDrop() {
    this.expectKeyword('DROP');
    if (this.acceptKeyword('INDEX')) {
      let ifExists = false;
      if (this.acceptKeyword('IF')) {
        this.expectKeyword('EXISTS');
        ifExists = true;
      }
      return { kind: 'dropIndex', name: this.ident(), ifExists };
    }
    this.expectKeyword('TABLE');
    let ifExists = false;
    if (this.acceptKeyword('IF')) {
      this.expectKeyword('EXISTS');
      ifExists = true;
    }
    return { kind: 'dropTable', name: this.ident(), ifExists };
  }
  parseAlter() {
    this.expectKeyword('ALTER');
    this.expectKeyword('TABLE');
    const table = this.ident();
    this.expectKeyword('ADD');
    this.acceptKeyword('COLUMN');
    const name = this.ident();
    const typeTok = this.next();
    if (typeTok.type !== 'ident') throw new SqlError('expected column type', typeTok.pos);
    const col = {
      name,
      type: normalizeType(typeTok.value),
      primaryKey: false,
      notNull: false,
      unique: false,
      default: undefined,
      hasDefault: false,
    };
    if (this.acceptKeyword('DEFAULT')) {
      col.default = this.parseExpr();
      col.hasDefault = true;
    }
    return { kind: 'alterAdd', table, column: col };
  }
  parseInsert() {
    this.expectKeyword('INSERT');
    this.expectKeyword('INTO');
    const table = this.ident();
    let columns = null;
    if (this.acceptOp('(')) {
      columns = [this.ident()];
      while (this.acceptOp(',')) columns.push(this.ident());
      this.expectOp(')');
    }
    this.expectKeyword('VALUES');
    const rows = [];
    do {
      this.expectOp('(');
      const values = [this.parseExpr()];
      while (this.acceptOp(',')) values.push(this.parseExpr());
      this.expectOp(')');
      rows.push(values);
    } while (this.acceptOp(','));
    return { kind: 'insert', table, columns, rows };
  }
  parseSelect() {
    this.expectKeyword('SELECT');
    const distinct = this.acceptKeyword('DISTINCT');
    const items = [];
    do {
      if (this.acceptOp('*')) {
        items.push({ star: true, table: null });
        continue;
      }
      const save = this.i;
      const t = this.peek();
      if (t.type === 'ident' && this.tokens[this.i + 1]?.value === '.' &&
          this.tokens[this.i + 2]?.value === '*') {
        items.push({ star: true, table: t.value });
        this.i += 3;
        continue;
      }
      this.i = save;
      const expr = this.parseExpr();
      let alias = null;
      if (this.acceptKeyword('AS')) alias = this.ident();
      else if (this.peek().type === 'ident') alias = this.ident();
      items.push({ expr, alias });
    } while (this.acceptOp(','));
    this.expectKeyword('FROM');
    const from = this.parseTableRef();
    const joins = [];
    for (;;) {
      let joinType = null;
      if (this.acceptKeyword('LEFT')) {
        this.acceptKeyword('OUTER');
        this.expectKeyword('JOIN');
        joinType = 'left';
      } else if (this.acceptKeyword('INNER')) {
        this.expectKeyword('JOIN');
        joinType = 'inner';
      } else if (this.acceptKeyword('CROSS')) {
        this.expectKeyword('JOIN');
        joinType = 'cross';
      } else if (this.acceptKeyword('JOIN')) {
        joinType = 'inner';
      } else break;
      const ref = this.parseTableRef();
      let on = null;
      if (joinType !== 'cross') {
        this.expectKeyword('ON');
        on = this.parseExpr();
      }
      joins.push({ joinType, ref, on });
    }
    let where = null;
    if (this.acceptKeyword('WHERE')) where = this.parseExpr();
    let groupBy = [];
    if (this.acceptKeyword('GROUP')) {
      this.expectKeyword('BY');
      groupBy = [this.parseExpr()];
      while (this.acceptOp(',')) groupBy.push(this.parseExpr());
    }
    let having = null;
    if (this.acceptKeyword('HAVING')) having = this.parseExpr();
    let orderBy = [];
    if (this.acceptKeyword('ORDER')) {
      this.expectKeyword('BY');
      do {
        const expr = this.parseExpr();
        let dir = 1;
        if (this.acceptKeyword('DESC')) dir = -1;
        else this.acceptKeyword('ASC');
        orderBy.push({ expr, dir });
      } while (this.acceptOp(','));
    }
    let limit = null;
    let offset = 0;
    if (this.acceptKeyword('LIMIT')) {
      const t = this.next();
      if (t.type !== 'number' || !Number.isInteger(t.value) || t.value < 0) {
        throw new SqlError('LIMIT needs a non-negative integer', t.pos);
      }
      limit = t.value;
    }
    if (this.acceptKeyword('OFFSET')) {
      const t = this.next();
      if (t.type !== 'number' || !Number.isInteger(t.value) || t.value < 0) {
        throw new SqlError('OFFSET needs a non-negative integer', t.pos);
      }
      offset = t.value;
    }
    return { kind: 'select', distinct, items, from, joins, where, groupBy, having, orderBy, limit, offset };
  }
  parseTableRef() {
    const table = this.ident();
    let alias = table;
    if (this.acceptKeyword('AS')) alias = this.ident();
    else if (this.peek().type === 'ident') alias = this.ident();
    return { table, alias };
  }
  parseUpdate() {
    this.expectKeyword('UPDATE');
    const table = this.ident();
    this.expectKeyword('SET');
    const sets = [];
    do {
      const column = this.ident();
      this.expectOp('=');
      sets.push({ column, expr: this.parseExpr() });
    } while (this.acceptOp(','));
    let where = null;
    if (this.acceptKeyword('WHERE')) where = this.parseExpr();
    return { kind: 'update', table, sets, where };
  }
  parseDelete() {
    this.expectKeyword('DELETE');
    this.expectKeyword('FROM');
    const table = this.ident();
    let where = null;
    if (this.acceptKeyword('WHERE')) where = this.parseExpr();
    return { kind: 'delete', table, where };
  }
  parseExpr() {
    return this.parseOr();
  }
  parseOr() {
    let left = this.parseAnd();
    while (this.acceptKeyword('OR')) {
      left = { type: 'binary', op: 'OR', left, right: this.parseAnd() };
    }
    return left;
  }
  parseAnd() {
    let left = this.parseNot();
    while (this.acceptKeyword('AND')) {
      left = { type: 'binary', op: 'AND', left, right: this.parseNot() };
    }
    return left;
  }
  parseNot() {
    if (this.acceptKeyword('NOT')) return { type: 'unary', op: 'NOT', arg: this.parseNot() };
    return this.parseComparison();
  }
  parseComparison() {
    const left = this.parseAdditive();
    if (this.acceptKeyword('IS')) {
      const negated = this.acceptKeyword('NOT');
      this.expectKeyword('NULL');
      return { type: 'isNull', arg: left, negated };
    }
    const negatedIn = this.atKeyword('NOT') && this.tokens[this.i + 1]?.value === 'IN';
    if (negatedIn) this.i += 1;
    if (this.acceptKeyword('IN')) {
      this.expectOp('(');
      const list = [this.parseExpr()];
      while (this.acceptOp(',')) list.push(this.parseExpr());
      this.expectOp(')');
      return { type: 'in', arg: left, list, negated: negatedIn };
    }
    if (negatedIn) throw new SqlError('expected IN after NOT');
    if (this.acceptKeyword('LIKE')) {
      return { type: 'like', arg: left, pattern: this.parseAdditive() };
    }
    if (this.acceptKeyword('BETWEEN')) {
      const lo = this.parseAdditive();
      this.expectKeyword('AND');
      const hi = this.parseAdditive();
      return { type: 'between', arg: left, lo, hi };
    }
    const t = this.peek();
    if (t.type === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(t.value)) {
      this.i += 1;
      return { type: 'binary', op: t.value, left, right: this.parseAdditive() };
    }
    return left;
  }
  parseAdditive() {
    let left = this.parseMultiplicative();
    for (;;) {
      if (this.acceptOp('+')) left = { type: 'binary', op: '+', left, right: this.parseMultiplicative() };
      else if (this.acceptOp('-')) left = { type: 'binary', op: '-', left, right: this.parseMultiplicative() };
      else if (this.acceptOp('||')) left = { type: 'binary', op: '||', left, right: this.parseMultiplicative() };
      else break;
    }
    return left;
  }
  parseMultiplicative() {
    let left = this.parseUnary();
    for (;;) {
      if (this.acceptOp('*')) left = { type: 'binary', op: '*', left, right: this.parseUnary() };
      else if (this.acceptOp('/')) left = { type: 'binary', op: '/', left, right: this.parseUnary() };
      else if (this.acceptOp('%')) left = { type: 'binary', op: '%', left, right: this.parseUnary() };
      else break;
    }
    return left;
  }
  parseUnary() {
    if (this.acceptOp('-')) return { type: 'unary', op: '-', arg: this.parseUnary() };
    if (this.acceptOp('+')) return this.parseUnary();
    return this.parsePrimary();
  }
  parsePrimary() {
    const t = this.next();
    if (t.type === 'number' || t.type === 'string') return { type: 'literal', value: t.value };
    if (t.type === 'keyword' && t.value === 'NULL') return { type: 'literal', value: null };
    if (t.type === 'keyword' && t.value === 'TRUE') return { type: 'literal', value: true };
    if (t.type === 'keyword' && t.value === 'FALSE') return { type: 'literal', value: false };
    if (t.type === 'keyword' && t.value === 'CASE') {
      const whens = [];
      while (this.acceptKeyword('WHEN')) {
        const cond = this.parseExpr();
        this.expectKeyword('THEN');
        whens.push({ cond, value: this.parseExpr() });
      }
      let elseExpr = { type: 'literal', value: null };
      if (this.acceptKeyword('ELSE')) elseExpr = this.parseExpr();
      this.expectKeyword('END');
      if (whens.length === 0) throw new SqlError('CASE needs WHEN', t.pos);
      return { type: 'case', whens, elseExpr };
    }
    if (t.type === 'op' && t.value === '(') {
      const inner = this.parseExpr();
      this.expectOp(')');
      return inner;
    }
    if (t.type === 'ident') {
      if (this.acceptOp('(')) {
        const args = [];
        let star = false;
        if (this.acceptOp('*')) star = true;
        else if (!this.atOp(')')) {
          args.push(this.parseExpr());
          while (this.acceptOp(',')) args.push(this.parseExpr());
        }
        this.expectOp(')');
        return { type: 'call', name: t.value.toUpperCase(), args, star };
      }
      if (this.acceptOp('.')) {
        const col = this.ident();
        return { type: 'column', table: t.value, name: col };
      }
      return { type: 'column', table: null, name: t.value };
    }
    throw new SqlError(`unexpected token ${t.value}`, t.pos);
  }
}

export function parseSql(sql) {
  return new Parser(sql).parseStatement();
}

function normalizeType(raw) {
  const t = raw.toUpperCase();
  if (['INT', 'INTEGER', 'BIGINT', 'SMALLINT'].includes(t)) return 'INTEGER';
  if (['REAL', 'FLOAT', 'DOUBLE', 'NUMERIC', 'DECIMAL'].includes(t)) return 'REAL';
  if (['TEXT', 'VARCHAR', 'CHAR', 'STRING'].includes(t)) return 'TEXT';
  if (['BOOLEAN', 'BOOL'].includes(t)) return 'BOOLEAN';
  throw new SqlError(`unknown column type ${raw}`);
}

const AGGREGATES = new Set(['COUNT', 'SUM', 'AVG', 'MIN', 'MAX']);

export function exprHasAggregate(expr) {
  if (!expr || typeof expr !== 'object') return false;
  if (expr.type === 'call' && AGGREGATES.has(expr.name)) return true;
  for (const key of Object.keys(expr)) {
    const v = expr[key];
    if (Array.isArray(v)) {
      if (v.some((x) => exprHasAggregate(x) || (x && exprHasAggregate(x.cond)) ||
          (x && exprHasAggregate(x.value)))) return true;
    } else if (v && typeof v === 'object' && exprHasAggregate(v)) return true;
  }
  return false;
}

function truthy(v) {
  return v === true || (typeof v === 'number' && v !== 0);
}

export function compareValues(a, b) {
  if (a === null && b === null) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === 'boolean' && typeof b === 'boolean') return a === b ? 0 : a ? 1 : -1;
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function likeToRegExp(pattern) {
  let out = '^';
  for (const ch of pattern) {
    if (ch === '%') out += '.*';
    else if (ch === '_') out += '.';
    else out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`${out}$`, 'i');
}

function scalarCall(name, args) {
  switch (name) {
    case 'UPPER': return args[0] === null ? null : String(args[0]).toUpperCase();
    case 'LOWER': return args[0] === null ? null : String(args[0]).toLowerCase();
    case 'LENGTH': return args[0] === null ? null : String(args[0]).length;
    case 'ABS': return args[0] === null ? null : Math.abs(Number(args[0]));
    case 'ROUND': {
      if (args[0] === null) return null;
      const digits = args.length > 1 ? Number(args[1]) : 0;
      const f = 10 ** digits;
      return Math.round(Number(args[0]) * f) / f;
    }
    case 'COALESCE': {
      for (const a of args) if (a !== null && a !== undefined) return a;
      return null;
    }
    case 'TRIM': return args[0] === null ? null : String(args[0]).trim();
    case 'SUBSTR': {
      if (args[0] === null) return null;
      const s = String(args[0]);
      const start = Math.max(0, Number(args[1] ?? 1) - 1);
      return args.length > 2 ? s.slice(start, start + Number(args[2])) : s.slice(start);
    }
    case 'CONCAT': return args.map((a) => (a === null ? '' : String(a))).join('');
    case 'SQRT': return args[0] === null || Number(args[0]) < 0 ? null : Math.sqrt(Number(args[0]));
    case 'POWER': return args.some((a) => a === null) ? null : Number(args[0]) ** Number(args[1]);
    case 'MOD': return args.some((a) => a === null) || Number(args[1]) === 0
      ? null : Number(args[0]) % Number(args[1]);
    default: throw new SqlError(`unknown function ${name}`);
  }
}

function evalExpr(expr, row, group = null) {
  switch (expr.type) {
    case 'literal':
      return expr.value;
    case 'column': {
      if (expr.table) {
        const key = `${expr.table}.${expr.name}`;
        if (key in row) return row[key];
        throw new SqlError(`unknown column ${key}`);
      }
      if (expr.name in row) return row[expr.name];
      const matches = Object.keys(row).filter((k) => k.endsWith(`.${expr.name}`));
      if (matches.length === 1) return row[matches[0]];
      if (matches.length > 1) throw new SqlError(`ambiguous column ${expr.name}`);
      throw new SqlError(`unknown column ${expr.name}`);
    }
    case 'unary': {
      const v = evalExpr(expr.arg, row, group);
      if (expr.op === 'NOT') return v === null ? null : !truthy(v);
      return v === null ? null : -Number(v);
    }
    case 'isNull': {
      const v = evalExpr(expr.arg, row, group);
      return expr.negated ? v !== null : v === null;
    }
    case 'in': {
      const v = evalExpr(expr.arg, row, group);
      if (v === null) return null;
      const found = expr.list.some((e) => evalExpr(e, row, group) === v);
      return expr.negated ? !found : found;
    }
    case 'like': {
      const v = evalExpr(expr.arg, row, group);
      const p = evalExpr(expr.pattern, row, group);
      if (v === null || p === null) return null;
      return likeToRegExp(String(p)).test(String(v));
    }
    case 'between': {
      const v = evalExpr(expr.arg, row, group);
      const lo = evalExpr(expr.lo, row, group);
      const hi = evalExpr(expr.hi, row, group);
      if (v === null || lo === null || hi === null) return null;
      return compareValues(v, lo) >= 0 && compareValues(v, hi) <= 0;
    }
    case 'case': {
      for (const w of expr.whens) {
        if (truthy(evalExpr(w.cond, row, group))) return evalExpr(w.value, row, group);
      }
      return evalExpr(expr.elseExpr, row, group);
    }
    case 'call': {
      if (AGGREGATES.has(expr.name)) {
        if (!group) throw new SqlError(`aggregate ${expr.name} outside aggregation`);
        return evalAggregate(expr, group);
      }
      const args = expr.args.map((a) => evalExpr(a, row, group));
      return scalarCall(expr.name, args);
    }
    case 'binary': {
      if (expr.op === 'AND') {
        const l = evalExpr(expr.left, row, group);
        const r = evalExpr(expr.right, row, group);
        if (l === false || r === false) return false;
        if (l === null || r === null) return null;
        return truthy(l) && truthy(r);
      }
      if (expr.op === 'OR') {
        const l = evalExpr(expr.left, row, group);
        const r = evalExpr(expr.right, row, group);
        if (truthy(l) || truthy(r)) return true;
        if (l === null || r === null) return null;
        return false;
      }
      const l = evalExpr(expr.left, row, group);
      const r = evalExpr(expr.right, row, group);
      if (expr.op === '||') {
        if (l === null || r === null) return null;
        return String(l) + String(r);
      }
      if (['=', '<>', '<', '>', '<=', '>='].includes(expr.op)) {
        if (l === null || r === null) return null;
        const c = compareValues(l, r);
        if (expr.op === '=') return c === 0;
        if (expr.op === '<>') return c !== 0;
        if (expr.op === '<') return c < 0;
        if (expr.op === '>') return c > 0;
        if (expr.op === '<=') return c <= 0;
        return c >= 0;
      }
      if (l === null || r === null) return null;
      const a = Number(l);
      const b = Number(r);
      if (Number.isNaN(a) || Number.isNaN(b)) throw new SqlError('arithmetic on non-number');
      if (expr.op === '+') return a + b;
      if (expr.op === '-') return a - b;
      if (expr.op === '*') return a * b;
      if (expr.op === '/') return b === 0 ? null : a / b;
      if (expr.op === '%') return b === 0 ? null : a % b;
      throw new SqlError(`unknown operator ${expr.op}`);
    }
    default:
      throw new SqlError(`cannot evaluate ${expr.type}`);
  }
}

function evalAggregate(expr, group) {
  if (expr.name === 'COUNT' && expr.star) return group.length;
  const values = [];
  for (const row of group) {
    const v = evalExpr(expr.args[0], row, null);
    if (v !== null && v !== undefined) values.push(v);
  }
  if (expr.name === 'COUNT') return values.length;
  if (values.length === 0) return null;
  if (expr.name === 'SUM') return values.reduce((s, v) => s + Number(v), 0);
  if (expr.name === 'AVG') return values.reduce((s, v) => s + Number(v), 0) / values.length;
  if (expr.name === 'MIN') return values.reduce((m, v) => (compareValues(v, m) < 0 ? v : m));
  if (expr.name === 'MAX') return values.reduce((m, v) => (compareValues(v, m) > 0 ? v : m));
  throw new SqlError(`unknown aggregate ${expr.name}`);
}

function coerceValue(col, value) {
  if (value === null || value === undefined) {
    if (col.notNull) throw new SqlError(`column ${col.name} is NOT NULL`);
    return null;
  }
  if (col.type === 'INTEGER') {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new SqlError(`column ${col.name} expects INTEGER`);
    return Math.trunc(n);
  }
  if (col.type === 'REAL') {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new SqlError(`column ${col.name} expects REAL`);
    return n;
  }
  if (col.type === 'BOOLEAN') {
    if (typeof value === 'boolean') return value;
    if (value === 0 || value === 1) return value === 1;
    throw new SqlError(`column ${col.name} expects BOOLEAN`);
  }
  return String(value);
}

function indexKey(values) {
  return values.map((v) => `${typeof v}:${String(v)}`).join('');
}

export class Database {
  constructor() {
    this.tables = new Map();
    this.indexes = new Map();
    this.inTransaction = false;
    this.snapshot = null;
    this.stats = { statements: 0, rowsScanned: 0, indexLookups: 0 };
  }
  table(name) {
    const t = this.tables.get(name);
    if (!t) throw new SqlError(`no such table ${name}`);
    return t;
  }
  execute(sql) {
    const stmt = parseSql(sql);
    this.stats.statements += 1;
    return this.run(stmt);
  }
  executeAll(script) {
    const parts = splitScript(script);
    const results = [];
    for (const part of parts) results.push(this.execute(part));
    return results;
  }
  run(stmt) {
    switch (stmt.kind) {
      case 'createTable': return this.createTable(stmt);
      case 'dropTable': return this.dropTable(stmt);
      case 'createIndex': return this.createIndex(stmt);
      case 'dropIndex': return this.dropIndex(stmt);
      case 'alterAdd': return this.alterAdd(stmt);
      case 'insert': return this.insert(stmt);
      case 'select': return this.select(stmt);
      case 'update': return this.update(stmt);
      case 'delete': return this.deleteRows(stmt);
      case 'begin': return this.begin();
      case 'commit': return this.commit();
      case 'rollback': return this.rollback();
      default: throw new SqlError(`unknown statement ${stmt.kind}`);
    }
  }
  createTable(stmt) {
    if (this.tables.has(stmt.name)) {
      if (stmt.ifNotExists) return { ok: true, created: false };
      throw new SqlError(`table ${stmt.name} already exists`);
    }
    const names = new Set();
    let pkCount = 0;
    for (const col of stmt.columns) {
      if (names.has(col.name)) throw new SqlError(`duplicate column ${col.name}`);
      names.add(col.name);
      if (col.primaryKey) pkCount += 1;
    }
    if (pkCount > 1) throw new SqlError('only one primary key column supported');
    if (stmt.columns.length === 0) throw new SqlError('table needs columns');
    this.tables.set(stmt.name, {
      name: stmt.name,
      columns: stmt.columns,
      rows: [],
      nextAutoId: 1,
    });
    return { ok: true, created: true };
  }
  dropTable(stmt) {
    if (!this.tables.has(stmt.name)) {
      if (stmt.ifExists) return { ok: true, dropped: false };
      throw new SqlError(`no such table ${stmt.name}`);
    }
    this.tables.delete(stmt.name);
    for (const [name, idx] of [...this.indexes]) {
      if (idx.table === stmt.name) this.indexes.delete(name);
    }
    return { ok: true, dropped: true };
  }
  createIndex(stmt) {
    const table = this.table(stmt.table);
    if (this.indexes.has(stmt.name)) throw new SqlError(`index ${stmt.name} already exists`);
    for (const col of stmt.columns) {
      if (!table.columns.some((c) => c.name === col)) {
        throw new SqlError(`index column ${col} not in ${stmt.table}`);
      }
    }
    const idx = {
      name: stmt.name,
      table: stmt.table,
      columns: stmt.columns,
      unique: stmt.unique,
      map: new Map(),
    };
    this.indexes.set(stmt.name, idx);
    try {
      this.rebuildIndex(idx);
    } catch (err) {
      this.indexes.delete(stmt.name);
      throw err;
    }
    return { ok: true, index: stmt.name };
  }
  dropIndex(stmt) {
    if (!this.indexes.has(stmt.name)) {
      if (stmt.ifExists) return { ok: true, dropped: false };
      throw new SqlError(`no such index ${stmt.name}`);
    }
    this.indexes.delete(stmt.name);
    return { ok: true, dropped: true };
  }
  rebuildIndex(idx) {
    const table = this.table(idx.table);
    idx.map = new Map();
    for (const row of table.rows) this.indexAdd(idx, row);
  }
  indexAdd(idx, row) {
    const key = indexKey(idx.columns.map((c) => row[c]));
    let bucket = idx.map.get(key);
    if (!bucket) {
      bucket = [];
      idx.map.set(key, bucket);
    }
    if (idx.unique && bucket.length > 0) {
      throw new SqlError(`unique index ${idx.name} violation`);
    }
    bucket.push(row);
  }
  rebuildIndexesFor(tableName) {
    for (const idx of this.indexes.values()) {
      if (idx.table === tableName) this.rebuildIndex(idx);
    }
  }
  alterAdd(stmt) {
    const table = this.table(stmt.table);
    if (table.columns.some((c) => c.name === stmt.column.name)) {
      throw new SqlError(`column ${stmt.column.name} already exists`);
    }
    table.columns.push(stmt.column);
    const fallback = stmt.column.hasDefault ? evalExpr(stmt.column.default, {}) : null;
    for (const row of table.rows) row[stmt.column.name] = fallback;
    return { ok: true };
  }
  checkConstraints(table, candidate, ignoreRow = null) {
    for (const col of table.columns) {
      if (!col.primaryKey && !col.unique) continue;
      const v = candidate[col.name];
      if (v === null && !col.primaryKey) continue;
      for (const row of table.rows) {
        if (row === ignoreRow) continue;
        if (row[col.name] === v) {
          throw new SqlError(`unique constraint failed: ${table.name}.${col.name}`);
        }
      }
    }
  }
  insert(stmt) {
    const table = this.table(stmt.table);
    const columns = stmt.columns || table.columns.map((c) => c.name);
    for (const name of columns) {
      if (!table.columns.some((c) => c.name === name)) {
        throw new SqlError(`unknown column ${name} in INSERT`);
      }
    }
    const inserted = [];
    const staged = [];
    for (const valueExprs of stmt.rows) {
      if (valueExprs.length !== columns.length) {
        throw new SqlError('INSERT value count does not match columns');
      }
      const provided = {};
      columns.forEach((name, i) => {
        provided[name] = evalExpr(valueExprs[i], {});
      });
      const row = {};
      for (const col of table.columns) {
        let value = provided[col.name];
        if (value === undefined && col.hasDefault) value = evalExpr(col.default, {});
        if ((value === undefined || value === null) && col.primaryKey &&
            col.type === 'INTEGER') {
          value = table.nextAutoId;
          table.nextAutoId += 1;
        }
        row[col.name] = coerceValue(col, value === undefined ? null : value);
        if (col.primaryKey && col.type === 'INTEGER' &&
            typeof row[col.name] === 'number' && row[col.name] >= table.nextAutoId) {
          table.nextAutoId = row[col.name] + 1;
        }
      }
      this.checkConstraints(table, row);
      for (const other of staged) {
        for (const col of table.columns) {
          if ((col.primaryKey || col.unique) && row[col.name] !== null &&
              other[col.name] === row[col.name]) {
            throw new SqlError(`unique constraint failed: ${table.name}.${col.name}`);
          }
        }
      }
      staged.push(row);
      inserted.push(row);
    }
    for (const row of staged) table.rows.push(row);
    try {
      this.rebuildIndexesFor(table.name);
    } catch (err) {
      table.rows = table.rows.filter((r) => !staged.includes(r));
      this.rebuildIndexesFor(table.name);
      throw err;
    }
    return { ok: true, inserted: inserted.length, rows: deepClone(inserted) };
  }
  qualifiedRows(ref) {
    const table = this.table(ref.table);
    return table.rows.map((row) => {
      const out = {};
      for (const col of table.columns) out[`${ref.alias}.${col.name}`] = row[col.name];
      return out;
    });
  }
  nullRow(ref) {
    const table = this.table(ref.table);
    const out = {};
    for (const col of table.columns) out[`${ref.alias}.${col.name}`] = null;
    return out;
  }
  planSelect(stmt) {
    const plan = { strategy: 'seq-scan', table: stmt.from.table, index: null, joins: [] };
    if (stmt.joins.length === 0 && stmt.where) {
      const eq = findEquality(stmt.where);
      if (eq) {
        for (const idx of this.indexes.values()) {
          if (idx.table !== stmt.from.table) continue;
          if (idx.columns.length === 1 && idx.columns[0] === eq.column) {
            plan.strategy = 'index-scan';
            plan.index = idx.name;
            plan.indexColumn = eq.column;
            plan.indexValue = eq.value;
            break;
          }
        }
        const table = this.tables.get(stmt.from.table);
        const pk = table?.columns.find((c) => c.primaryKey);
        if (plan.strategy === 'seq-scan' && pk && pk.name === eq.column) {
          plan.strategy = 'pk-lookup';
          plan.indexColumn = eq.column;
          plan.indexValue = eq.value;
        }
      }
    }
    for (const join of stmt.joins) {
      plan.joins.push({ type: join.joinType, table: join.ref.table, method: 'nested-loop' });
    }
    if (stmt.groupBy.length > 0) plan.grouping = 'hash';
    if (stmt.orderBy.length > 0) plan.sort = true;
    return plan;
  }
  explain(sql) {
    const stmt = parseSql(sql);
    if (stmt.kind !== 'select') return { strategy: stmt.kind };
    return this.planSelect(stmt);
  }
  select(stmt) {
    const plan = this.planSelect(stmt);
    let rows;
    if (plan.strategy === 'index-scan') {
      const idx = this.indexes.get(plan.index);
      const bucket = idx.map.get(indexKey([plan.indexValue])) || [];
      this.stats.indexLookups += 1;
      this.stats.rowsScanned += bucket.length;
      rows = bucket.map((row) => {
        const out = {};
        for (const col of this.table(stmt.from.table).columns) {
          out[`${stmt.from.alias}.${col.name}`] = row[col.name];
        }
        return out;
      });
    } else {
      rows = this.qualifiedRows(stmt.from);
      this.stats.rowsScanned += rows.length;
    }
    for (const join of stmt.joins) {
      const rightRows = this.qualifiedRows(join.ref);
      const joined = [];
      for (const left of rows) {
        let matched = false;
        for (const right of rightRows) {
          const combined = { ...left, ...right };
          if (join.joinType === 'cross' || truthy(evalExpr(join.on, combined))) {
            joined.push(combined);
            matched = true;
          }
        }
        if (!matched && join.joinType === 'left') {
          joined.push({ ...left, ...this.nullRow(join.ref) });
        }
      }
      rows = joined;
    }
    if (stmt.where) rows = rows.filter((row) => truthy(evalExpr(stmt.where, row)));
    const hasAggregate = stmt.items.some((it) => it.expr && exprHasAggregate(it.expr)) ||
      (stmt.having && exprHasAggregate(stmt.having));
    let projected;
    if (stmt.groupBy.length > 0 || hasAggregate) {
      const groups = new Map();
      if (stmt.groupBy.length === 0) {
        groups.set('__all__', { keyRow: rows[0] || {}, rows });
      } else {
        for (const row of rows) {
          const keyValues = stmt.groupBy.map((e) => evalExpr(e, row));
          const key = indexKey(keyValues);
          if (!groups.has(key)) groups.set(key, { keyRow: row, rows: [] });
          groups.get(key).rows.push(row);
        }
      }
      projected = [];
      for (const group of groups.values()) {
        if (stmt.having && !truthy(evalExpr(stmt.having, group.keyRow, group.rows))) continue;
        projected.push({
          source: group.keyRow,
          group: group.rows,
          out: this.project(stmt, group.keyRow, group.rows),
        });
      }
    } else {
      projected = rows.map((row) => ({
        source: row,
        group: null,
        out: this.project(stmt, row, null),
      }));
    }
    if (stmt.distinct) {
      const seen = new Set();
      projected = projected.filter((p) => {
        const key = stableStringify(p.out);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    if (stmt.orderBy.length > 0) {
      projected.sort((a, b) => {
        for (const ord of stmt.orderBy) {
          const va = orderValue(ord.expr, a);
          const vb = orderValue(ord.expr, b);
          const c = compareValues(va, vb);
          if (c !== 0) return c * ord.dir;
        }
        return 0;
      });
    }
    let out = projected.map((p) => p.out);
    if (stmt.offset > 0) out = out.slice(stmt.offset);
    if (stmt.limit !== null) out = out.slice(0, stmt.limit);
    return { ok: true, rows: out, plan };
  }
  project(stmt, row, group) {
    const out = {};
    for (const item of stmt.items) {
      if (item.star) {
        for (const key of Object.keys(row)) {
          if (item.table && !key.startsWith(`${item.table}.`)) continue;
          const short = key.split('.')[1];
          if (!(short in out)) out[short] = row[key];
        }
        continue;
      }
      const value = evalExpr(item.expr, row, group);
      const name = item.alias || defaultName(item.expr);
      out[name] = value;
    }
    return out;
  }
  update(stmt) {
    const table = this.table(stmt.table);
    for (const set of stmt.sets) {
      if (!table.columns.some((c) => c.name === set.column)) {
        throw new SqlError(`unknown column ${set.column} in UPDATE`);
      }
    }
    const backup = deepClone(table.rows);
    let changed = 0;
    try {
      for (const row of table.rows) {
        const qualified = {};
        for (const col of table.columns) qualified[`${stmt.table}.${col.name}`] = row[col.name];
        const probe = { ...row, ...qualified };
        if (stmt.where && !truthy(evalExpr(stmt.where, probe))) continue;
        const next = { ...row };
        for (const set of stmt.sets) {
          const col = table.columns.find((c) => c.name === set.column);
          next[set.column] = coerceValue(col, evalExpr(set.expr, probe));
        }
        this.checkConstraints(table, next, row);
        Object.assign(row, next);
        changed += 1;
      }
      this.rebuildIndexesFor(table.name);
    } catch (err) {
      table.rows = backup;
      this.rebuildIndexesFor(table.name);
      throw err;
    }
    return { ok: true, updated: changed };
  }
  deleteRows(stmt) {
    const table = this.table(stmt.table);
    const before = table.rows.length;
    table.rows = table.rows.filter((row) => {
      if (!stmt.where) return false;
      const qualified = {};
      for (const col of table.columns) qualified[`${stmt.table}.${col.name}`] = row[col.name];
      return !truthy(evalExpr(stmt.where, { ...row, ...qualified }));
    });
    this.rebuildIndexesFor(table.name);
    return { ok: true, deleted: before - table.rows.length };
  }
  begin() {
    if (this.inTransaction) throw new SqlError('transaction already active');
    this.inTransaction = true;
    this.snapshot = this.serializeState();
    return { ok: true, transaction: 'begin' };
  }
  commit() {
    if (!this.inTransaction) throw new SqlError('no active transaction');
    this.inTransaction = false;
    this.snapshot = null;
    return { ok: true, transaction: 'commit' };
  }
  rollback() {
    if (!this.inTransaction) throw new SqlError('no active transaction');
    this.restoreState(this.snapshot);
    this.inTransaction = false;
    this.snapshot = null;
    return { ok: true, transaction: 'rollback' };
  }
  transaction(fn) {
    this.begin();
    try {
      const result = fn(this);
      this.commit();
      return result;
    } catch (err) {
      if (this.inTransaction) this.rollback();
      throw err;
    }
  }
  serializeState() {
    const tables = [];
    for (const table of this.tables.values()) {
      tables.push({
        name: table.name,
        columns: table.columns.map((c) => ({
          name: c.name,
          type: c.type,
          primaryKey: c.primaryKey,
          notNull: c.notNull,
          unique: c.unique,
          hasDefault: c.hasDefault,
          default: c.hasDefault ? c.default : null,
        })),
        rows: deepClone(table.rows),
        nextAutoId: table.nextAutoId,
      });
    }
    const indexes = [];
    for (const idx of this.indexes.values()) {
      indexes.push({ name: idx.name, table: idx.table, columns: idx.columns, unique: idx.unique });
    }
    return { tables, indexes };
  }
  restoreState(state) {
    this.tables = new Map();
    this.indexes = new Map();
    for (const t of state.tables) {
      this.tables.set(t.name, {
        name: t.name,
        columns: t.columns.map((c) => ({ ...c, default: c.hasDefault ? c.default : undefined })),
        rows: deepClone(t.rows),
        nextAutoId: t.nextAutoId,
      });
    }
    for (const idx of state.indexes) {
      const record = { ...idx, map: new Map() };
      this.indexes.set(idx.name, record);
      this.rebuildIndex(record);
    }
  }
  serialize() {
    const state = this.serializeState();
    const body = stableStringify(state);
    const checksum = crc32(body);
    return JSON.stringify({ magic: 'PAWDB1', version: 1, checksum, state });
  }
  static deserialize(text) {
    const parsed = JSON.parse(text);
    if (parsed.magic !== 'PAWDB1') throw new SqlError('bad database magic');
    if (parsed.version !== 1) throw new SqlError(`unsupported version ${parsed.version}`);
    const body = stableStringify(parsed.state);
    if (crc32(body) !== parsed.checksum) throw new SqlError('database checksum mismatch');
    const db = new Database();
    db.restoreState(parsed.state);
    return db;
  }
  tableNames() {
    return [...this.tables.keys()].sort();
  }
  describe(name) {
    const table = this.table(name);
    return {
      name,
      columns: table.columns.map((c) => ({
        name: c.name, type: c.type, primaryKey: c.primaryKey,
        notNull: c.notNull, unique: c.unique,
      })),
      rowCount: table.rows.length,
      indexes: [...this.indexes.values()]
        .filter((i) => i.table === name)
        .map((i) => ({ name: i.name, columns: [...i.columns], unique: i.unique })),
    };
  }
}

function defaultName(expr) {
  if (expr.type === 'column') return expr.name;
  if (expr.type === 'call') return expr.name.toLowerCase();
  return 'value';
}

function orderValue(expr, projected) {
  if (expr.type === 'column' && !expr.table && expr.name in projected.out) {
    return projected.out[expr.name];
  }
  return evalExpr(expr, projected.source, projected.group);
}

function findEquality(expr) {
  if (!expr || expr.type !== 'binary') return null;
  if (expr.op === 'AND') return findEquality(expr.left) || findEquality(expr.right);
  if (expr.op !== '=') return null;
  if (expr.left.type === 'column' && expr.right.type === 'literal') {
    return { column: expr.left.name, value: expr.right.value };
  }
  if (expr.right.type === 'column' && expr.left.type === 'literal') {
    return { column: expr.right.name, value: expr.left.value };
  }
  return null;
}

export function splitScript(script) {
  const parts = [];
  let current = '';
  let inString = false;
  for (let i = 0; i < script.length; i += 1) {
    const ch = script[i];
    if (ch === "'") {
      if (inString && script[i + 1] === "'") {
        current += "''";
        i += 1;
        continue;
      }
      inString = !inString;
      current += ch;
      continue;
    }
    if (ch === ';' && !inString) {
      if (current.trim()) parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}
