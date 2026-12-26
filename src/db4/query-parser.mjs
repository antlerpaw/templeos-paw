import { QueryError, parseDuration } from './model.mjs';
import { isAggregator } from './aggregates.mjs';
const KEYWORDS = new Set([
  'select',
  'from',
  'where',
  'group',
  'by',
  'fill',
  'and',
  'order',
  'limit',
  'time',
]);
export function tokenizeQuery(text) {
  const tokens = [];
  let i = 0;
  const input = String(text);
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let j = i + 1;
      let value = '';
      while (j < input.length && input[j] !== quote) {
        if (input[j] === '\\' && j + 1 < input.length) {
          value += input[j + 1];
          j += 2;
        } else {
          value += input[j];
          j += 1;
        }
      }
      if (j >= input.length) {
        throw new QueryError('unterminated string', i);
      }
      tokens.push({ type: 'string', value, position: i });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const match = /^\d+(?:\.\d+)?(?:ms|s|m|h|d|w|y)?/.exec(input.slice(i));
      const raw = match[0];
      const isDuration = /(?:ms|s|m|h|d|w|y)$/.test(raw);
      tokens.push({
        type: isDuration ? 'duration' : 'number',
        value: isDuration ? parseDuration(raw) : Number(raw),
        raw,
        position: i,
      });
      i += raw.length;
      continue;
    }
    if (/[A-Za-z_*]/.test(ch)) {
      const match = /^[A-Za-z_*][A-Za-z0-9_:.\/-]*/.exec(input.slice(i));
      const raw = match[0];
      const lower = raw.toLowerCase();
      tokens.push({
        type: KEYWORDS.has(lower) ? 'keyword' : 'ident',
        value: KEYWORDS.has(lower) ? lower : raw,
        raw,
        position: i,
      });
      i += raw.length;
      continue;
    }
    const two = input.slice(i, i + 2);
    if (['>=', '<=', '!=', '=~', '!~', '=='].includes(two)) {
      tokens.push({ type: 'op', value: two, position: i });
      i += 2;
      continue;
    }
    if ('=<>(),'.includes(ch)) {
      tokens.push({ type: ch === '=' || ch === '<' || ch === '>' ? 'op' : 'punct', value: ch, position: i });
      i += 1;
      continue;
    }
    throw new QueryError(`unexpected character ${ch}`, i);
  }
  tokens.push({ type: 'eof', value: null, position: input.length });
  return tokens;
}
class Parser {
  constructor(tokens) {
    this.tokens = tokens;
    this.index = 0;
  }
  peek() {
    return this.tokens[this.index];
  }
  next() {
    const token = this.tokens[this.index];
    this.index += 1;
    return token;
  }
  expectKeyword(word) {
    const token = this.next();
    if (token.type !== 'keyword' || token.value !== word) {
      throw new QueryError(`expected ${word}`, token.position);
    }
    return token;
  }
  acceptKeyword(word) {
    const token = this.peek();
    if (token.type === 'keyword' && token.value === word) {
      this.index += 1;
      return true;
    }
    return false;
  }
  expectPunct(value) {
    const token = this.next();
    if (token.value !== value) {
      throw new QueryError(`expected ${value}`, token.position);
    }
    return token;
  }
  acceptPunct(value) {
    if (this.peek().value === value) {
      this.index += 1;
      return true;
    }
    return false;
  }
  expectIdent(what = 'identifier') {
    const token = this.next();
    if (token.type !== 'ident' && token.type !== 'keyword') {
      throw new QueryError(`expected ${what}`, token.position);
    }
    return token.value;
  }
}
export function parseQuery(text) {
  const parser = new Parser(tokenizeQuery(text));
  parser.expectKeyword('select');
  const select = parseSelectList(parser);
  parser.expectKeyword('from');
  const metric = parser.expectIdent('metric name');
  const ast = {
    type: 'select',
    select,
    metric,
    where: [],
    from: null,
    to: null,
    groupBy: { bucketMs: null, tags: [] },
    fill: 'none',
    order: 'asc',
    limit: null,
  };
  if (parser.acceptKeyword('where')) {
    parseWhere(parser, ast);
  }
  if (parser.acceptKeyword('group')) {
    parser.expectKeyword('by');
    parseGroupBy(parser, ast);
  }
  if (parser.acceptKeyword('fill')) {
    parseFill(parser, ast);
  }
  if (parser.acceptKeyword('order')) {
    parser.expectKeyword('by');
    const direction = parser.expectIdent('order direction').toLowerCase();
    if (direction !== 'asc' && direction !== 'desc') {
      throw new QueryError(`invalid order ${direction}`);
    }
    ast.order = direction;
  }
  if (parser.acceptKeyword('limit')) {
    const token = parser.next();
    if (token.type !== 'number') {
      throw new QueryError('limit needs a number', token.position);
    }
    ast.limit = Math.trunc(token.value);
  }
  const tail = parser.peek();
  if (tail.type !== 'eof') {
    throw new QueryError(`unexpected token ${tail.value}`, tail.position);
  }
  return ast;
}
function parseSelectList(parser) {
  const select = [];
  for (;;) {
    const name = parser.expectIdent('field or aggregator');
    if (parser.acceptPunct('(')) {
      const inner = parser.expectIdent('field name');
      let arg = null;
      if (parser.acceptPunct(',')) {
        const token = parser.next();
        if (token.type !== 'number') {
          throw new QueryError('aggregator argument must be a number', token.position);
        }
        arg = token.value;
      }
      parser.expectPunct(')');
      if (!isAggregator(name)) {
        throw new QueryError(`unknown aggregator ${name}`);
      }
      select.push({ agg: name.toLowerCase(), field: inner, arg });
    } else {
      select.push({ agg: null, field: name, arg: null });
    }
    if (!parser.acceptPunct(',')) {
      break;
    }
  }
  return select;
}
function parseWhere(parser, ast) {
  for (;;) {
    const name = parser.expectIdent('tag or time');
    const opToken = parser.next();
    if (opToken.type !== 'op') {
      throw new QueryError('expected comparison operator', opToken.position);
    }
    const valueToken = parser.next();
    if (name === 'time') {
      if (valueToken.type !== 'number' && valueToken.type !== 'duration') {
        throw new QueryError('time bound must be numeric', valueToken.position);
      }
      applyTimeBound(ast, opToken.value, valueToken.value);
    } else {
      if (valueToken.type !== 'string' && valueToken.type !== 'ident' && valueToken.type !== 'number') {
        throw new QueryError('tag value expected', valueToken.position);
      }
      ast.where.push({
        tag: name,
        op: opToken.value === '==' ? '=' : opToken.value,
        value: String(valueToken.value),
      });
    }
    if (!parser.acceptKeyword('and')) {
      break;
    }
  }
}
function applyTimeBound(ast, op, value) {
  if (op === '>=' || op === '>') {
    ast.from = op === '>' ? value + 1 : value;
  } else if (op === '<' || op === '<=') {
    ast.to = op === '<=' ? value + 1 : value;
  } else if (op === '=' || op === '==') {
    ast.from = value;
    ast.to = value + 1;
  } else {
    throw new QueryError(`unsupported time operator ${op}`);
  }
}
function parseGroupBy(parser, ast) {
  for (;;) {
    const name = parser.expectIdent('group by item');
    if (name === 'time') {
      parser.expectPunct('(');
      const token = parser.next();
      if (token.type !== 'duration' && token.type !== 'number') {
        throw new QueryError('time bucket needs a duration', token.position);
      }
      ast.groupBy.bucketMs = token.value;
      parser.expectPunct(')');
    } else {
      ast.groupBy.tags.push(name);
    }
    if (!parser.acceptPunct(',')) {
      break;
    }
  }
}
function parseFill(parser, ast) {
  if (parser.acceptPunct('(')) {
    const mode = parser.expectIdent('fill mode').toLowerCase();
    parser.expectPunct(')');
    ast.fill = normalizeFill(mode);
    return;
  }
  const mode = parser.expectIdent('fill mode').toLowerCase();
  ast.fill = normalizeFill(mode);
}
export function normalizeFill(mode) {
  const aliases = {
    previous: 'previous',
    prev: 'previous',
    linear: 'linear',
    none: 'none',
    null: 'null',
    zero: 'zero',
  };
  const normalized = aliases[String(mode).toLowerCase()];
  if (!normalized) {
    throw new QueryError(`unknown fill mode ${mode}`);
  }
  return normalized;
}
export function astToString(ast) {
  const select = ast.select
    .map((item) => (item.agg ? `${item.agg}(${item.field})` : item.field))
    .join(', ');
  let text = `SELECT ${select} FROM ${ast.metric}`;
  const conditions = ast.where.map((matcher) => `${matcher.tag}${matcher.op}'${matcher.value}'`);
  if (ast.from !== null) {
    conditions.push(`time >= ${ast.from}`);
  }
  if (ast.to !== null) {
    conditions.push(`time < ${ast.to}`);
  }
  if (conditions.length) {
    text += ` WHERE ${conditions.join(' AND ')}`;
  }
  const groups = [];
  if (ast.groupBy.bucketMs) {
    groups.push(`time(${ast.groupBy.bucketMs}ms)`);
  }
  groups.push(...ast.groupBy.tags);
  if (groups.length) {
    text += ` GROUP BY ${groups.join(', ')}`;
  }
  if (ast.fill && ast.fill !== 'none') {
    text += ` FILL(${ast.fill})`;
  }
  return text;
}
