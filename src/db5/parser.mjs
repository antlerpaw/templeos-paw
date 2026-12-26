import { AGGREGATE_NAMES } from './aggregate.mjs';
const KEYWORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'GROUP', 'BY', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET',
  'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'ON', 'AS', 'AND', 'OR',
  'NOT', 'IN', 'BETWEEN', 'LIKE', 'IS', 'NULL', 'DISTINCT', 'ASC', 'DESC', 'CASE',
  'WHEN', 'THEN', 'ELSE', 'END', 'TRUE', 'FALSE', 'CREATE', 'TABLE', 'INSERT', 'INTO',
  'VALUES', 'DELETE', 'UPDATE', 'SET', 'DROP', 'CAST', 'NULLS', 'FIRST', 'LAST',
]);
export function tokenize(sql) {
  const tokens = [];
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end === -1) throw new SyntaxError('unterminated comment');
      i = end + 2;
      continue;
    }
    if (ch === "'") {
      let value = '';
      i++;
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            value += "'";
            i += 2;
          } else {
            i++;
            break;
          }
        } else {
          value += sql[i++];
        }
      }
      tokens.push({ type: 'string', value });
      continue;
    }
    if (ch === '"' || ch === '`') {
      const end = sql.indexOf(ch, i + 1);
      if (end === -1) throw new SyntaxError('unterminated quoted identifier');
      tokens.push({ type: 'ident', value: sql.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(sql[i + 1] ?? ''))) {
      let j = i;
      let seenDot = false;
      while (j < sql.length && (/[0-9]/.test(sql[j]) || sql[j] === '.')) {
        if (sql[j] === '.') {
          if (seenDot) break;
          seenDot = true;
        }
        j++;
      }
      if (sql[j] === 'e' || sql[j] === 'E') {
        j++;
        if (sql[j] === '+' || sql[j] === '-') j++;
        while (j < sql.length && /[0-9]/.test(sql[j])) j++;
      }
      tokens.push({ type: 'number', value: Number(sql.slice(i, j)) });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) j++;
      const word = sql.slice(i, j);
      const upper = word.toUpperCase();
      if (KEYWORDS.has(upper)) tokens.push({ type: 'keyword', value: upper });
      else tokens.push({ type: 'ident', value: word });
      i = j;
      continue;
    }
    const two = sql.slice(i, i + 2);
    if (['<=', '>=', '<>', '!=', '||'].includes(two)) {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }
    if ('=<>+-*/%(),.;'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    throw new SyntaxError(`unexpected character ${ch} at ${i}`);
  }
  tokens.push({ type: 'eof', value: null });
  return tokens;
}
export class Parser {
  constructor(sql) {
    this.tokens = tokenize(sql);
    this.pos = 0;
    this.sql = sql;
  }
  peek() {
    return this.tokens[this.pos];
  }
  next() {
    return this.tokens[this.pos++];
  }
  matchKeyword(word) {
    if (this.peek().type === 'keyword' && this.peek().value === word) {
      this.pos++;
      return true;
    }
    return false;
  }
  expectKeyword(word) {
    if (!this.matchKeyword(word)) throw new SyntaxError(`expected ${word}, got ${this.peek().value}`);
  }
  matchOp(op) {
    if (this.peek().type === 'op' && this.peek().value === op) {
      this.pos++;
      return true;
    }
    return false;
  }
  expectOp(op) {
    if (!this.matchOp(op)) throw new SyntaxError(`expected ${op}, got ${this.peek().value}`);
  }
  expectIdent() {
    const token = this.next();
    if (token.type !== 'ident') throw new SyntaxError(`expected identifier, got ${token.value}`);
    return token.value;
  }
  parseStatement() {
    const token = this.peek();
    let stmt;
    if (token.value === 'SELECT') stmt = this.parseSelect();
    else if (token.value === 'CREATE') stmt = this.parseCreateTable();
    else if (token.value === 'INSERT') stmt = this.parseInsert();
    else if (token.value === 'DELETE') stmt = this.parseDelete();
    else if (token.value === 'UPDATE') stmt = this.parseUpdate();
    else if (token.value === 'DROP') stmt = this.parseDrop();
    else throw new SyntaxError(`unsupported statement starting with ${token.value}`);
    this.matchOp(';');
    if (this.peek().type !== 'eof') throw new SyntaxError(`trailing tokens: ${this.peek().value}`);
    return stmt;
  }
  parseCreateTable() {
    this.expectKeyword('CREATE');
    this.expectKeyword('TABLE');
    const name = this.expectIdent();
    this.expectOp('(');
    const columns = [];
    do {
      const colName = this.expectIdent();
      const typeToken = this.next();
      if (typeToken.type !== 'ident' && typeToken.type !== 'keyword') throw new SyntaxError('expected column type');
      let typeName = String(typeToken.value).toLowerCase();
      if (this.matchOp('(')) {
        const size = this.next();
        typeName += `(${size.value})`;
        this.expectOp(')');
      }
      let nullable = true;
      if (this.matchKeyword('NOT')) {
        this.expectKeyword('NULL');
        nullable = false;
      }
      columns.push({ name: colName, type: typeName.replace(/\(.*\)/, ''), nullable });
    } while (this.matchOp(','));
    this.expectOp(')');
    return { kind: 'createTable', name, columns };
  }
  parseInsert() {
    this.expectKeyword('INSERT');
    this.expectKeyword('INTO');
    const table = this.expectIdent();
    let columns = null;
    if (this.matchOp('(')) {
      columns = [];
      do {
        columns.push(this.expectIdent());
      } while (this.matchOp(','));
      this.expectOp(')');
    }
    if (this.peek().value === 'SELECT') {
      return { kind: 'insertSelect', table, columns, query: this.parseSelect() };
    }
    this.expectKeyword('VALUES');
    const rows = [];
    do {
      this.expectOp('(');
      const row = [];
      do {
        row.push(this.parseExpression());
      } while (this.matchOp(','));
      this.expectOp(')');
      rows.push(row);
    } while (this.matchOp(','));
    return { kind: 'insert', table, columns, rows };
  }
  parseDelete() {
    this.expectKeyword('DELETE');
    this.expectKeyword('FROM');
    const table = this.expectIdent();
    let where = null;
    if (this.matchKeyword('WHERE')) where = this.parseExpression();
    return { kind: 'delete', table, where };
  }
  parseUpdate() {
    this.expectKeyword('UPDATE');
    const table = this.expectIdent();
    this.expectKeyword('SET');
    const assignments = [];
    do {
      const column = this.expectIdent();
      this.expectOp('=');
      assignments.push({ column, expr: this.parseExpression() });
    } while (this.matchOp(','));
    let where = null;
    if (this.matchKeyword('WHERE')) where = this.parseExpression();
    return { kind: 'update', table, assignments, where };
  }
  parseDrop() {
    this.expectKeyword('DROP');
    this.expectKeyword('TABLE');
    return { kind: 'dropTable', name: this.expectIdent() };
  }
  parseSelect() {
    this.expectKeyword('SELECT');
    const distinct = this.matchKeyword('DISTINCT');
    const projections = this.parseProjections();
    this.expectKeyword('FROM');
    const from = this.parseTableRef();
    const joins = [];
    while (true) {
      const join = this.tryParseJoin();
      if (!join) break;
      joins.push(join);
    }
    let where = null;
    if (this.matchKeyword('WHERE')) where = this.parseExpression();
    let groupBy = [];
    if (this.matchKeyword('GROUP')) {
      this.expectKeyword('BY');
      do {
        groupBy.push(this.parseExpression());
      } while (this.matchOp(','));
    }
    let having = null;
    if (this.matchKeyword('HAVING')) having = this.parseExpression();
    let orderBy = [];
    if (this.matchKeyword('ORDER')) {
      this.expectKeyword('BY');
      do {
        const expr = this.parseExpression();
        let descending = false;
        if (this.matchKeyword('DESC')) descending = true;
        else this.matchKeyword('ASC');
        let nullsFirst = null;
        if (this.matchKeyword('NULLS')) {
          if (this.matchKeyword('FIRST')) nullsFirst = true;
          else if (this.matchKeyword('LAST')) nullsFirst = false;
        }
        orderBy.push({ expr, descending, nullsFirst });
      } while (this.matchOp(','));
    }
    let limit = null;
    let offset = 0;
    if (this.matchKeyword('LIMIT')) {
      const token = this.next();
      if (token.type !== 'number') throw new SyntaxError('LIMIT needs a number');
      limit = Math.trunc(token.value);
    }
    if (this.matchKeyword('OFFSET')) {
      const token = this.next();
      if (token.type !== 'number') throw new SyntaxError('OFFSET needs a number');
      offset = Math.trunc(token.value);
    }
    return { kind: 'select', distinct, projections, from, joins, where, groupBy, having, orderBy, limit, offset };
  }
  parseTableRef() {
    const name = this.expectIdent();
    let alias = name;
    if (this.matchKeyword('AS')) alias = this.expectIdent();
    else if (this.peek().type === 'ident') alias = this.next().value;
    return { table: name, alias };
  }
  tryParseJoin() {
    let joinType = null;
    if (this.matchKeyword('INNER')) joinType = 'inner';
    else if (this.matchKeyword('LEFT')) {
      this.matchKeyword('OUTER');
      joinType = 'left';
    } else if (this.matchKeyword('RIGHT')) {
      this.matchKeyword('OUTER');
      joinType = 'right';
    } else if (this.matchKeyword('FULL')) {
      this.matchKeyword('OUTER');
      joinType = 'full';
    } else if (this.matchKeyword('CROSS')) joinType = 'cross';
    if (this.peek().value !== 'JOIN') {
      if (joinType) throw new SyntaxError('expected JOIN');
      return null;
    }
    this.expectKeyword('JOIN');
    const table = this.parseTableRef();
    let on = null;
    if (joinType !== 'cross' && this.matchKeyword('ON')) on = this.parseExpression();
    return { joinType: joinType ?? 'inner', table, on };
  }
  parseProjections() {
    const projections = [];
    do {
      if (this.matchOp('*')) {
        projections.push({ expr: { kind: 'star' }, alias: '*' });
        continue;
      }
      const expr = this.parseExpression();
      let alias = null;
      if (this.matchKeyword('AS')) alias = this.expectIdent();
      else if (this.peek().type === 'ident') alias = this.next().value;
      if (!alias) alias = expr.kind === 'col' ? expr.name.split('.').pop() : defaultAlias(expr);
      projections.push({ expr, alias });
    } while (this.matchOp(','));
    return projections;
  }
  parseExpression() {
    return this.parseOr();
  }
  parseOr() {
    let left = this.parseAnd();
    while (this.matchKeyword('OR')) left = { kind: 'bin', op: 'OR', left, right: this.parseAnd() };
    return left;
  }
  parseAnd() {
    let left = this.parseNot();
    while (this.matchKeyword('AND')) left = { kind: 'bin', op: 'AND', left, right: this.parseNot() };
    return left;
  }
  parseNot() {
    if (this.matchKeyword('NOT')) return { kind: 'un', op: 'NOT', expr: this.parseNot() };
    return this.parseComparison();
  }
  parseComparison() {
    let left = this.parseAdditive();
    while (true) {
      if (this.matchKeyword('IS')) {
        const negated = this.matchKeyword('NOT');
        this.expectKeyword('NULL');
        left = { kind: 'isnull', expr: left, negated };
        continue;
      }
      let negated = false;
      if (this.peek().value === 'NOT') {
        const save = this.pos;
        this.pos++;
        if (['IN', 'BETWEEN', 'LIKE'].includes(this.peek().value)) negated = true;
        else this.pos = save;
      }
      if (this.matchKeyword('IN')) {
        this.expectOp('(');
        const list = [];
        do {
          list.push(this.parseExpression());
        } while (this.matchOp(','));
        this.expectOp(')');
        left = { kind: 'in', expr: left, list, negated };
        continue;
      }
      if (this.matchKeyword('BETWEEN')) {
        const low = this.parseAdditive();
        this.expectKeyword('AND');
        const high = this.parseAdditive();
        left = { kind: 'between', expr: left, low, high, negated };
        continue;
      }
      if (this.matchKeyword('LIKE')) {
        left = { kind: 'like', expr: left, pattern: this.parseAdditive(), negated };
        continue;
      }
      if (negated) throw new SyntaxError('NOT must precede IN/BETWEEN/LIKE here');
      const token = this.peek();
      if (token.type === 'op' && ['=', '<>', '!=', '<', '<=', '>', '>='].includes(token.value)) {
        this.pos++;
        left = { kind: 'bin', op: token.value, left, right: this.parseAdditive() };
        continue;
      }
      break;
    }
    return left;
  }
  parseAdditive() {
    let left = this.parseMultiplicative();
    while (this.peek().type === 'op' && ['+', '-', '||'].includes(this.peek().value)) {
      const op = this.next().value;
      left = { kind: 'bin', op, left, right: this.parseMultiplicative() };
    }
    return left;
  }
  parseMultiplicative() {
    let left = this.parseUnary();
    while (this.peek().type === 'op' && ['*', '/', '%'].includes(this.peek().value)) {
      const op = this.next().value;
      left = { kind: 'bin', op, left, right: this.parseUnary() };
    }
    return left;
  }
  parseUnary() {
    if (this.matchOp('-')) return { kind: 'un', op: '-', expr: this.parseUnary() };
    if (this.matchOp('+')) return { kind: 'un', op: '+', expr: this.parseUnary() };
    return this.parsePrimary();
  }
  parsePrimary() {
    const token = this.next();
    if (token.type === 'number' || token.type === 'string') return { kind: 'lit', value: token.value };
    if (token.type === 'keyword' && token.value === 'NULL') return { kind: 'lit', value: null };
    if (token.type === 'keyword' && token.value === 'TRUE') return { kind: 'lit', value: true };
    if (token.type === 'keyword' && token.value === 'FALSE') return { kind: 'lit', value: false };
    if (token.type === 'keyword' && token.value === 'CASE') return this.parseCase();
    if (token.type === 'keyword' && token.value === 'CAST') {
      this.expectOp('(');
      const expr = this.parseExpression();
      this.expectKeyword('AS');
      const typeToken = this.next();
      this.expectOp(')');
      return { kind: 'cast', expr, type: String(typeToken.value).toLowerCase() };
    }
    if (token.type === 'op' && token.value === '(') {
      const expr = this.parseExpression();
      this.expectOp(')');
      return expr;
    }
    if (token.type === 'ident') {
      if (this.matchOp('(')) return this.parseFunctionCall(token.value);
      if (this.matchOp('.')) {
        if (this.matchOp('*')) return { kind: 'star', table: token.value };
        const column = this.expectIdent();
        return { kind: 'col', name: `${token.value}.${column}` };
      }
      return { kind: 'col', name: token.value };
    }
    throw new SyntaxError(`unexpected token ${token.value}`);
  }
  parseCase() {
    const whens = [];
    while (this.matchKeyword('WHEN')) {
      const when = this.parseExpression();
      this.expectKeyword('THEN');
      const then = this.parseExpression();
      whens.push({ when, then });
    }
    let elseExpr = null;
    if (this.matchKeyword('ELSE')) elseExpr = this.parseExpression();
    this.expectKeyword('END');
    return { kind: 'case', whens, elseExpr };
  }
  parseFunctionCall(name) {
    const lower = name.toLowerCase();
    let distinct = false;
    if (this.matchKeyword('DISTINCT')) distinct = true;
    if (this.matchOp('*')) {
      this.expectOp(')');
      if (lower !== 'count') throw new SyntaxError('only COUNT(*) may use *');
      return { kind: 'agg', name: 'count', arg: null, distinct: false };
    }
    const args = [];
    if (!this.matchOp(')')) {
      do {
        args.push(this.parseExpression());
      } while (this.matchOp(','));
      this.expectOp(')');
    }
    if (AGGREGATE_NAMES.has(lower)) {
      if (args.length !== 1) throw new SyntaxError(`${lower} needs one argument`);
      return { kind: 'agg', name: lower, arg: args[0], distinct };
    }
    return { kind: 'func', name: lower, args };
  }
}
function defaultAlias(expr) {
  if (expr.kind === 'agg') return `${expr.name}_${expr.arg?.name?.split('.').pop() ?? 'star'}`;
  if (expr.kind === 'func') return expr.name;
  return 'expr';
}
export function parseSql(sql) {
  return new Parser(sql).parseStatement();
}
export function parseSelectSql(sql) {
  const stmt = parseSql(sql);
  if (stmt.kind !== 'select') throw new SyntaxError('expected SELECT');
  return stmt;
}
