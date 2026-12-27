export class QueryParseError extends Error {
  constructor(message, position) {
    super(message);
    this.name = 'QueryParseError';
    this.position = position;
  }
}
const KEYWORDS = new Set(['AND', 'OR', 'NOT', 'TO']);
export function lexQuery(input) {
  const source = String(input ?? '');
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '(' || ch === ')' || ch === '[' || ch === ']' || ch === '{' || ch === '}') {
      tokens.push({ type: ch, value: ch, start: i });
      i++;
      continue;
    }
    if (ch === '"') {
      const start = i;
      i++;
      let value = '';
      while (i < source.length && source[i] !== '"') {
        if (source[i] === '\\' && i + 1 < source.length) {
          value += source[i + 1];
          i += 2;
        } else {
          value += source[i];
          i++;
        }
      }
      if (i >= source.length) throw new QueryParseError('unterminated phrase', start);
      i++;
      tokens.push({ type: 'phrase', value, start });
      continue;
    }
    if (ch === '+' || ch === '-') {
      const next = source[i + 1];
      if (next && !/\s/.test(next) && !/\d/.test(next)) {
        tokens.push({ type: ch, value: ch, start: i });
        i++;
        continue;
      }
    }
    if (ch === '^' || ch === '~' || ch === ':') {
      tokens.push({ type: ch, value: ch, start: i });
      i++;
      continue;
    }
    if ((ch === '>' || ch === '<') && source[i + 1] === '=') {
      tokens.push({ type: 'op', value: ch + '=', start: i });
      i += 2;
      continue;
    }
    if (ch === '>' || ch === '<' || ch === '=') {
      tokens.push({ type: 'op', value: ch, start: i });
      i++;
      continue;
    }
    const start = i;
    let value = '';
    while (i < source.length) {
      const c = source[i];
      if (/\s/.test(c)) break;
      if ('()[]{}"^~:'.includes(c)) break;
      if ((c === '>' || c === '<' || c === '=') && value.length > 0) break;
      if (c === '\\' && i + 1 < source.length) {
        value += source[i + 1];
        i += 2;
        continue;
      }
      value += c;
      i++;
    }
    if (value.length === 0) {
      throw new QueryParseError(`unexpected character ${ch}`, i);
    }
    if (KEYWORDS.has(value) && value === value.toUpperCase()) {
      tokens.push({ type: value, value, start });
    } else {
      tokens.push({ type: 'word', value, start });
    }
  }
  tokens.push({ type: 'EOF', value: '', start: source.length });
  return tokens;
}
function classifyWord(raw) {
  if (raw.includes('*') || raw.includes('?')) {
    const isPrefix = raw.endsWith('*') && !raw.slice(0, -1).includes('*')
      && !raw.includes('?');
    if (isPrefix) {
      return { type: 'prefix', term: raw.slice(0, -1).toLowerCase() };
    }
    return { type: 'wildcard', pattern: raw.toLowerCase() };
  }
  return { type: 'term', term: raw.toLowerCase() };
}
export class QueryParser {
  constructor(options = {}) {
    this.defaultOperator = (options.defaultOperator ?? 'OR').toUpperCase();
    this.defaultField = options.defaultField ?? null;
    this.analyzer = options.analyzer ?? null;
  }
  parse(input) {
    if (typeof input !== 'string') {
      if (input && typeof input === 'object' && input.type) return input;
      throw new QueryParseError('query must be a string', 0);
    }
    if (input.trim() === '' || input.trim() === '*:*') {
      return { type: 'match_all', boost: 1 };
    }
    this.tokens = lexQuery(input);
    this.pos = 0;
    const ast = this.parseOr();
    if (this.peek().type !== 'EOF') {
      throw new QueryParseError(
        `unexpected token ${this.peek().value}`,
        this.peek().start,
      );
    }
    return ast;
  }
  peek() {
    return this.tokens[this.pos];
  }
  next() {
    return this.tokens[this.pos++];
  }
  expect(type) {
    const token = this.next();
    if (token.type !== type) {
      throw new QueryParseError(`expected ${type}, got ${token.value}`, token.start);
    }
    return token;
  }
  parseOr() {
    let left = this.parseAnd();
    while (this.peek().type === 'OR') {
      this.next();
      const right = this.parseAnd();
      left = combineBoolean('or', left, right);
    }
    return left;
  }
  parseAnd() {
    let left = this.parseUnary();
    for (;;) {
      const token = this.peek();
      if (token.type === 'AND') {
        this.next();
        const right = this.parseUnary();
        left = combineBoolean('and', left, right);
      } else if (this.startsClause(token)) {
        const negated = token.type === 'NOT' || token.type === '-';
        const right = this.parseUnary();
        const op = negated || this.defaultOperator === 'AND' ? 'and' : 'or';
        left = combineBoolean(op, left, right);
      } else {
        break;
      }
    }
    return left;
  }
  startsClause(token) {
    return ['word', 'phrase', '(', '+', '-', 'NOT'].includes(token.type);
  }
  parseUnary() {
    const token = this.peek();
    if (token.type === 'NOT' || token.type === '-') {
      this.next();
      return { type: 'not', clause: this.parseUnary(), boost: 1 };
    }
    if (token.type === '+') {
      this.next();
      const clause = this.parseUnary();
      return { type: 'must', clause, boost: clause.boost ?? 1 };
    }
    return this.parsePrimary();
  }
  parsePrimary() {
    const token = this.peek();
    let node;
    if (token.type === '(') {
      this.next();
      node = this.parseOr();
      this.expect(')');
    } else if (token.type === 'phrase') {
      this.next();
      node = {
        type: 'phrase',
        terms: splitPhraseTerms(token.value),
        text: token.value,
        field: this.defaultField,
        slop: 0,
      };
    } else if (token.type === 'word') {
      node = this.parseWordClause();
    } else {
      throw new QueryParseError(`unexpected token ${token.value}`, token.start);
    }
    node = this.parseModifiers(node);
    if (node.boost === undefined) node.boost = 1;
    return node;
  }
  parseWordClause() {
    const first = this.next();
    if (this.peek().type === ':') {
      this.next();
      const field = first.value;
      const next = this.peek();
      if (next.type === '(') {
        this.next();
        const inner = this.parseOr();
        this.expect(')');
        return applyField(inner, field);
      }
      if (next.type === 'phrase') {
        this.next();
        return {
          type: 'phrase', terms: splitPhraseTerms(next.value),
          text: next.value, field, slop: 0,
        };
      }
      if (next.type === '[' || next.type === '{') {
        return this.parseRange(field);
      }
      if (next.type === 'op') {
        const op = this.next().value;
        const valueToken = this.next();
        if (valueToken.type !== 'word') {
          throw new QueryParseError('expected value after comparison', valueToken.start);
        }
        return comparisonToRange(field, op, valueToken.value);
      }
      if (next.type === 'word') {
        const word = this.next().value;
        if (word === '*') return { type: 'exists', field };
        const classified = classifyWord(word);
        return { ...classified, field };
      }
      throw new QueryParseError('expected clause after field:', next.start);
    }
    const classified = classifyWord(first.value);
    return { ...classified, field: this.defaultField };
  }
  parseRange(field) {
    const open = this.next();
    const includeLower = open.type === '[';
    const lowerToken = this.next();
    if (lowerToken.type !== 'word') {
      throw new QueryParseError('expected lower bound', lowerToken.start);
    }
    this.expect('TO');
    const upperToken = this.next();
    if (upperToken.type !== 'word') {
      throw new QueryParseError('expected upper bound', upperToken.start);
    }
    const close = this.next();
    if (close.type !== ']' && close.type !== '}') {
      throw new QueryParseError('expected closing bracket', close.start);
    }
    return {
      type: 'range',
      field,
      lower: parseRangeValue(lowerToken.value),
      upper: parseRangeValue(upperToken.value),
      includeLower,
      includeUpper: close.type === ']',
    };
  }
  parseModifiers(node) {
    for (;;) {
      const token = this.peek();
      if (token.type === '^') {
        this.next();
        const value = this.next();
        const boost = Number(value.value);
        if (!Number.isFinite(boost)) {
          throw new QueryParseError('expected numeric boost', value.start);
        }
        node = { ...node, boost };
      } else if (token.type === '~') {
        this.next();
        let fuzziness = 1;
        if (this.peek().type === 'word' && /^\d+$/.test(this.peek().value)) {
          fuzziness = Number(this.next().value);
        }
        if (node.type === 'phrase') {
          node = { ...node, slop: fuzziness };
        } else if (node.type === 'term') {
          node = {
            type: 'fuzzy', term: node.term, field: node.field,
            fuzziness, boost: node.boost ?? 1,
          };
        } else {
          throw new QueryParseError('~ only applies to terms and phrases', token.start);
        }
      } else {
        break;
      }
    }
    return node;
  }
}
function combineBoolean(op, left, right) {
  const clauses = [];
  for (const node of [left, right]) {
    if (node.type === op) clauses.push(...node.clauses);
    else clauses.push(node);
  }
  return { type: op, clauses, boost: 1 };
}
function applyField(node, field) {
  if (node.type === 'and' || node.type === 'or') {
    return { ...node, clauses: node.clauses.map((c) => applyField(c, field)) };
  }
  if (node.type === 'not' || node.type === 'must') {
    return { ...node, clause: applyField(node.clause, field) };
  }
  return { ...node, field };
}
function splitPhraseTerms(text) {
  return String(text).toLowerCase().split(/\s+/).filter(Boolean);
}
function parseRangeValue(value) {
  if (value === '*') return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && /^-?\d+(\.\d+)?$/.test(value)) return numeric;
  return value;
}
function comparisonToRange(field, op, rawValue) {
  const value = parseRangeValue(rawValue);
  if (op === '>') {
    return { type: 'range', field, lower: value, upper: null, includeLower: false, includeUpper: true };
  }
  if (op === '>=') {
    return { type: 'range', field, lower: value, upper: null, includeLower: true, includeUpper: true };
  }
  if (op === '<') {
    return { type: 'range', field, lower: null, upper: value, includeLower: true, includeUpper: false };
  }
  if (op === '<=') {
    return { type: 'range', field, lower: null, upper: value, includeLower: true, includeUpper: true };
  }
  return { type: 'range', field, lower: value, upper: value, includeLower: true, includeUpper: true };
}
export function parseQuery(input, options = {}) {
  return new QueryParser(options).parse(input);
}
export function collectTerms(node, out = []) {
  if (!node) return out;
  switch (node.type) {
    case 'term':
    case 'prefix':
    case 'fuzzy':
      out.push({ term: node.term, field: node.field ?? null, type: node.type });
      break;
    case 'wildcard':
      out.push({ term: node.pattern, field: node.field ?? null, type: node.type });
      break;
    case 'phrase':
      for (const term of node.terms) {
        out.push({ term, field: node.field ?? null, type: 'phrase' });
      }
      break;
    case 'and':
    case 'or':
      for (const clause of node.clauses) collectTerms(clause, out);
      break;
    case 'not':
    case 'must':
      collectTerms(node.clause, out);
      break;
    default:
      break;
  }
  return out;
}
export function positiveTerms(node) {
  const out = [];
  const walk = (current, negated) => {
    if (!current) return;
    if (current.type === 'not') {
      walk(current.clause, true);
      return;
    }
    if (current.type === 'and' || current.type === 'or') {
      for (const clause of current.clauses) walk(clause, negated);
      return;
    }
    if (current.type === 'must') {
      walk(current.clause, negated);
      return;
    }
    if (!negated) collectTerms(current, out);
  };
  walk(node, false);
  return out;
}
export function queryToString(node) {
  if (!node) return '';
  switch (node.type) {
    case 'match_all': return '*:*';
    case 'term': return withFieldBoost(node, node.term);
    case 'prefix': return withFieldBoost(node, `${node.term}*`);
    case 'wildcard': return withFieldBoost(node, node.pattern);
    case 'fuzzy': return withFieldBoost(node, `${node.term}~${node.fuzziness}`);
    case 'phrase': {
      const base = `"${node.terms.join(' ')}"`;
      const slop = node.slop ? `~${node.slop}` : '';
      return withFieldBoost(node, base + slop);
    }
    case 'range': {
      const open = node.includeLower ? '[' : '{';
      const close = node.includeUpper ? ']' : '}';
      const lower = node.lower === null ? '*' : node.lower;
      const upper = node.upper === null ? '*' : node.upper;
      return `${node.field}:${open}${lower} TO ${upper}${close}`;
    }
    case 'exists': return `${node.field}:*`;
    case 'and': return `(${node.clauses.map(queryToString).join(' AND ')})`;
    case 'or': return `(${node.clauses.map(queryToString).join(' OR ')})`;
    case 'not': return `NOT ${queryToString(node.clause)}`;
    case 'must': return `+${queryToString(node.clause)}`;
    default: return String(node.type);
  }
}
function withFieldBoost(node, body) {
  let out = node.field ? `${node.field}:${body}` : body;
  if (node.boost && node.boost !== 1) out += `^${node.boost}`;
  return out;
}
export function wildcardToRegExp(pattern) {
  let source = '^';
  for (const ch of pattern) {
    if (ch === '*') source += '.*';
    else if (ch === '?') source += '.';
    else source += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  source += '$';
  return new RegExp(source);
}
export function termQuery(term, options = {}) {
  return { type: 'term', term: String(term).toLowerCase(), field: options.field ?? null, boost: options.boost ?? 1 };
}
export function phraseQuery(terms, options = {}) {
  const list = Array.isArray(terms) ? terms : splitPhraseTerms(terms);
  return {
    type: 'phrase', terms: list.map((t) => String(t).toLowerCase()),
    text: list.join(' '), field: options.field ?? null,
    slop: options.slop ?? 0, boost: options.boost ?? 1,
  };
}
export function boolQuery({ must = [], should = [], mustNot = [], filter = [] } = {}) {
  const clauses = [];
  for (const clause of must) clauses.push({ type: 'must', clause, boost: 1 });
  for (const clause of should) clauses.push(clause);
  for (const clause of mustNot) clauses.push({ type: 'not', clause, boost: 1 });
  for (const clause of filter) clauses.push({ type: 'must', clause, boost: 0 });
  if (clauses.length === 0) return { type: 'match_all', boost: 1 };
  if (must.length > 0 || mustNot.length > 0 || filter.length > 0) {
    return { type: 'and', clauses, boost: 1 };
  }
  return { type: 'or', clauses, boost: 1 };
}
export function rangeQuery(field, lower, upper, options = {}) {
  return {
    type: 'range', field, lower, upper,
    includeLower: options.includeLower !== false,
    includeUpper: options.includeUpper !== false,
    boost: options.boost ?? 1,
  };
}
