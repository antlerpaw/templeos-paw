import { Tokenizer, normalizeTerm } from './tokenizer.js';
export const NodeType = {
  TERM: 'TERM',
  PHRASE: 'PHRASE',
  AND: 'AND',
  OR: 'OR',
  NOT: 'NOT',
  MUST: 'MUST',
  MUST_NOT: 'MUST_NOT',
  ALL: 'ALL',
  NONE: 'NONE',
};
export function lexQuery(input) {
  const tokens = [];
  const str = String(input ?? '');
  let i = 0;
  while (i < str.length) {
    const ch = str[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: ch, pos: i });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ch, pos: i });
      i++;
      continue;
    }
    if (ch === '"') {
      const end = str.indexOf('"', i + 1);
      const phrase = end === -1 ? str.slice(i + 1) : str.slice(i + 1, end);
      let j = end === -1 ? str.length : end + 1;
      let slop = 0;
      if (str[j] === '~') {
        const numMatch = /^~(\d+)/.exec(str.slice(j));
        if (numMatch) {
          slop = parseInt(numMatch[1], 10);
          j += numMatch[0].length;
        }
      }
      tokens.push({ type: 'PHRASE', value: phrase, slop, pos: i });
      i = j;
      continue;
    }
    if (ch === '+' || ch === '-') {
      const next = str[i + 1];
      if (next && !/\s/.test(next)) {
        tokens.push({ type: ch === '+' ? 'PLUS' : 'MINUS', value: ch, pos: i });
        i++;
        continue;
      }
      i++;
      continue;
    }
    let j = i;
    while (j < str.length && !/[\s()"]/.test(str[j])) j++;
    const word = str.slice(i, j);
    const upper = word.toUpperCase();
    if (upper === 'AND' || upper === '&&') tokens.push({ type: 'AND', value: word, pos: i });
    else if (upper === 'OR' || upper === '||') tokens.push({ type: 'OR', value: word, pos: i });
    else if (upper === 'NOT' || word === '!') tokens.push({ type: 'NOT', value: word, pos: i });
    else tokens.push({ type: 'WORD', value: word, pos: i });
    i = j;
  }
  return tokens;
}
function parseWordToken(word, tokenizer) {
  let rest = word;
  let field = null;
  const fieldMatch = /^([A-Za-z_][A-Za-z0-9_]*):(.+)$/.exec(rest);
  if (fieldMatch) {
    field = fieldMatch[1];
    rest = fieldMatch[2];
  }
  let boost = 1;
  const boostMatch = /\^(\d+(?:\.\d+)?)$/.exec(rest);
  if (boostMatch) {
    boost = parseFloat(boostMatch[1]);
    rest = rest.slice(0, rest.length - boostMatch[0].length);
  }
  let fuzzy = null;
  const fuzzyMatch = /~(\d*)$/.exec(rest);
  if (fuzzyMatch && rest.length > fuzzyMatch[0].length) {
    fuzzy = fuzzyMatch[1] === '' ? 2 : parseInt(fuzzyMatch[1], 10);
    rest = rest.slice(0, rest.length - fuzzyMatch[0].length);
  }
  let prefix = false;
  let wildcard = false;
  if (rest.endsWith('*') && rest.length > 1) {
    prefix = true;
    rest = rest.slice(0, -1);
  }
  if (rest.startsWith('*') && rest.length > 1) {
    wildcard = true;
  }
  if (rest === '*') {
    return { type: NodeType.ALL, field, boost };
  }
  const processed = tokenizer.processTerm(rest.replace(/\*/g, ''));
  const term = processed ?? normalizeTerm(rest.replace(/\*/g, ''));
  if (!term) return { type: NodeType.NONE, raw: word };
  return {
    type: NodeType.TERM,
    term,
    raw: rest,
    field,
    boost,
    fuzzy,
    prefix,
    wildcard,
  };
}
export class QueryParser {
  constructor(options = {}) {
    this.tokenizer = options.tokenizer ?? new Tokenizer(options.tokenizerOptions);
    this.defaultOperator = (options.defaultOperator ?? 'OR').toUpperCase();
  }
  parse(input) {
    const text = String(input ?? '').trim();
    if (!text) return { type: NodeType.ALL };
    this.tokens = lexQuery(text);
    this.pos = 0;
    const node = this.parseOr();
    return node ?? { type: NodeType.NONE, raw: text };
  }
  peek() {
    return this.tokens[this.pos] ?? null;
  }
  consume(expectedType = null) {
    const token = this.peek();
    if (!token) return null;
    if (expectedType && token.type !== expectedType) return null;
    this.pos++;
    return token;
  }
  parseOr() {
    const children = [this.parseAnd()];
    while (true) {
      const token = this.peek();
      if (token?.type === 'OR') {
        this.consume('OR');
        children.push(this.parseAnd());
      } else if (this.defaultOperator === 'OR' && this.startsPrimary(token)) {
        children.push(this.parseAnd());
      } else {
        break;
      }
    }
    const valid = children.filter(Boolean);
    if (!valid.length) return null;
    if (valid.length === 1) return valid[0];
    return { type: NodeType.OR, children: valid };
  }
  parseAnd() {
    const children = [this.parseUnary()];
    while (true) {
      const token = this.peek();
      if (token?.type === 'AND') {
        this.consume('AND');
        children.push(this.parseUnary());
      } else if (this.defaultOperator === 'AND' && this.startsPrimary(token)) {
        children.push(this.parseUnary());
      } else {
        break;
      }
    }
    const valid = children.filter(Boolean);
    if (!valid.length) return null;
    if (valid.length === 1) return valid[0];
    return { type: NodeType.AND, children: valid };
  }
  startsPrimary(token) {
    if (!token) return false;
    return ['WORD', 'PHRASE', 'LPAREN', 'PLUS', 'MINUS', 'NOT'].includes(token.type);
  }
  parseUnary() {
    const token = this.peek();
    if (!token) return null;
    if (token.type === 'NOT') {
      this.consume('NOT');
      const child = this.parseUnary();
      return child ? { type: NodeType.NOT, children: [child] } : null;
    }
    if (token.type === 'PLUS') {
      this.consume('PLUS');
      const child = this.parseUnary();
      return child ? { type: NodeType.MUST, children: [child] } : null;
    }
    if (token.type === 'MINUS') {
      this.consume('MINUS');
      const child = this.parseUnary();
      return child ? { type: NodeType.MUST_NOT, children: [child] } : null;
    }
    return this.parsePrimary();
  }
  parsePrimary() {
    const token = this.peek();
    if (!token) return null;
    if (token.type === 'LPAREN') {
      this.consume('LPAREN');
      const node = this.parseOr();
      this.consume('RPAREN');
      return this.applyTrailingBoost(node);
    }
    if (token.type === 'PHRASE') {
      this.consume('PHRASE');
      return this.phraseNode(token.value, token.slop ?? 0, null);
    }
    if (token.type === 'WORD') {
      this.consume('WORD');
      const fieldPhrase = /^([A-Za-z_][A-Za-z0-9_]*):$/.exec(token.value);
      if (fieldPhrase && this.peek()?.type === 'PHRASE') {
        const phraseToken = this.consume('PHRASE');
        return this.phraseNode(phraseToken.value, phraseToken.slop ?? 0, fieldPhrase[1]);
      }
      return parseWordToken(token.value, this.tokenizer);
    }
    this.consume();
    return null;
  }
  applyTrailingBoost(node) {
    return node;
  }
  phraseNode(text, slop, field) {
    const terms = this.tokenizer.terms(text);
    if (!terms.length) return { type: NodeType.NONE, raw: text };
    if (terms.length === 1) {
      return {
        type: NodeType.TERM, term: terms[0], raw: text, field,
        boost: 1, fuzzy: null, prefix: false, wildcard: false,
      };
    }
    return {
      type: NodeType.PHRASE, terms, raw: text, field, slop: slop ?? 0, boost: 1,
    };
  }
}
export function parseQuery(input, options = {}) {
  return new QueryParser(options).parse(input);
}
export function collectTerms(node, out = []) {
  if (!node) return out;
  if (node.type === NodeType.TERM) out.push(node);
  else if (node.type === NodeType.PHRASE) {
    for (const term of node.terms) {
      out.push({ type: NodeType.TERM, term, field: node.field, boost: node.boost ?? 1 });
    }
  }
  for (const child of node.children ?? []) collectTerms(child, out);
  return out;
}
export function collectPositiveTerms(node, negated = false, out = []) {
  if (!node) return out;
  const isNegated = negated || node.type === NodeType.NOT || node.type === NodeType.MUST_NOT;
  if (!isNegated && node.type === NodeType.TERM) out.push(node);
  if (!isNegated && node.type === NodeType.PHRASE) {
    for (const term of node.terms) out.push({ term, field: node.field });
  }
  for (const child of node.children ?? []) collectPositiveTerms(child, isNegated, out);
  return out;
}
export function astToString(node) {
  if (!node) return '';
  switch (node.type) {
    case NodeType.TERM: {
      let text = node.field ? `${node.field}:${node.term}` : node.term;
      if (node.prefix) text += '*';
      if (node.fuzzy !== null && node.fuzzy !== undefined) text += `~${node.fuzzy}`;
      if (node.boost && node.boost !== 1) text += `^${node.boost}`;
      return text;
    }
    case NodeType.PHRASE: {
      const prefix = node.field ? `${node.field}:` : '';
      const slop = node.slop ? `~${node.slop}` : '';
      return `${prefix}"${node.terms.join(' ')}"${slop}`;
    }
    case NodeType.AND:
      return `(${(node.children ?? []).map(astToString).join(' AND ')})`;
    case NodeType.OR:
      return `(${(node.children ?? []).map(astToString).join(' OR ')})`;
    case NodeType.NOT:
      return `NOT ${astToString(node.children?.[0])}`;
    case NodeType.MUST:
      return `+${astToString(node.children?.[0])}`;
    case NodeType.MUST_NOT:
      return `-${astToString(node.children?.[0])}`;
    case NodeType.ALL:
      return '*';
    default:
      return '';
  }
}
export function simplifyAst(node) {
  if (!node) return { type: NodeType.NONE };
  if (!node.children) return node;
  const children = node.children.map(simplifyAst)
    .filter((child) => child.type !== NodeType.NONE);
  if (!children.length) return { type: NodeType.NONE };
  if ((node.type === NodeType.AND || node.type === NodeType.OR) && children.length === 1) {
    return children[0];
  }
  const flattened = [];
  for (const child of children) {
    if (child.type === node.type && (node.type === NodeType.AND || node.type === NodeType.OR)) {
      flattened.push(...child.children);
    } else {
      flattened.push(child);
    }
  }
  return { ...node, children: flattened };
}
export function validateQuery(input) {
  const text = String(input ?? '');
  const errors = [];
  let depth = 0;
  let inQuote = false;
  for (const ch of text) {
    if (ch === '"') inQuote = !inQuote;
    if (!inQuote && ch === '(') depth++;
    if (!inQuote && ch === ')') depth--;
    if (depth < 0) {
      errors.push('unbalanced closing parenthesis');
      break;
    }
  }
  if (depth > 0) errors.push('unbalanced opening parenthesis');
  if (inQuote) errors.push('unterminated quoted phrase');
  if (/\b(AND|OR|NOT)\s*$/.test(text.trim())) errors.push('dangling boolean operator');
  if (/^\s*(AND|OR)\b/.test(text)) errors.push('query starts with boolean operator');
  return { valid: errors.length === 0, errors };
}
