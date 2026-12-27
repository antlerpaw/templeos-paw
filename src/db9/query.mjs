import {
  MISSING, isPlainObject, clone, deepEqual, compareValues,
  getPathValues, hasPath, typeOfValue,
} from './values.mjs';
import { QueryError } from './errors.mjs';

export const QUERY_OPERATORS = new Set([
  '$eq', '$ne', '$gt', '$gte', '$lt', '$lte', '$in', '$nin',
  '$exists', '$type', '$mod', '$regex', '$options', '$all',
  '$size', '$elemMatch', '$not', '$bitsAllSet', '$bitsAnySet',
]);
export function isOperatorObject(value) {
  if (!isPlainObject(value)) {
    return false;
  }
  const keys = Object.keys(value);
  if (keys.length === 0) {
    return false;
  }
  return keys.some((k) => k.startsWith('$'));
}
function validateOperatorObject(value, path) {
  for (const key of Object.keys(value)) {
    if (!key.startsWith('$')) {
      throw new QueryError('Mixed operator and field keys at ' + path + ': ' + key);
    }
    if (!QUERY_OPERATORS.has(key)) {
      throw new QueryError('Unknown query operator ' + key + ' at ' + path);
    }
  }
}
function valuesForEquality(docValues) {
  const out = [];
  for (const value of docValues) {
    out.push(value);
    if (Array.isArray(value)) {
      for (const element of value) {
        out.push(element);
      }
    }
  }
  return out;
}
function matchEq(docValues, expected) {
  if (expected === null) {
    if (docValues.length === 0) {
      return true;
    }
  }
  const candidates = valuesForEquality(docValues);
  for (const candidate of candidates) {
    if (deepEqual(candidate, expected)) {
      return true;
    }
  }
  return false;
}
function matchComparison(docValues, expected, predicate) {
  const candidates = [];
  for (const value of docValues) {
    if (Array.isArray(value)) {
      for (const element of value) candidates.push(element);
      candidates.push(value);
    } else {
      candidates.push(value);
    }
  }
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && typeof expected === 'number') {
      if (predicate(candidate, expected)) return true;
    } else if (typeof candidate === 'string' && typeof expected === 'string') {
      if (predicate(candidate, expected)) return true;
    } else if (candidate instanceof Date && expected instanceof Date) {
      if (predicate(candidate.getTime(), expected.getTime())) return true;
    } else if (typeof candidate === typeof expected) {
      const c = compareValues(candidate, expected);
      if (predicate(c, 0)) return true;
    }
  }
  return false;
}
function buildRegex(pattern, options) {
  if (pattern instanceof RegExp) {
    if (options) {
      const flags = new Set((pattern.flags + options).split(''));
      return new RegExp(pattern.source, [...flags].join(''));
    }
    return new RegExp(pattern.source, pattern.flags);
  }
  if (typeof pattern !== 'string') {
    throw new QueryError('$regex requires a string or RegExp');
  }
  let flags = '';
  if (options) {
    if (typeof options !== 'string') {
      throw new QueryError('$options must be a string');
    }
    for (const ch of options) {
      if (!'imsux'.includes(ch)) {
        throw new QueryError('Unsupported $options flag: ' + ch);
      }
      if (ch !== 'x') flags += ch;
    }
  }
  try {
    return new RegExp(pattern, flags);
  } catch (err) {
    throw new QueryError('Invalid $regex: ' + err.message);
  }
}
function matchRegex(docValues, pattern, options) {
  const regex = buildRegex(pattern, options);
  const candidates = valuesForEquality(docValues);
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && regex.test(candidate)) {
      return true;
    }
  }
  return false;
}
const TYPE_ALIASES = {
  double: ['double', 'int'],
  int: ['int'],
  long: ['long', 'int'],
  number: ['int', 'double', 'long'],
  string: ['string'],
  object: ['object'],
  array: ['array'],
  bool: ['bool'],
  boolean: ['bool'],
  date: ['date'],
  objectId: ['objectId'],
  null: ['null'],
  regex: ['regex'],
};
function matchType(docValues, expected) {
  const expectedList = Array.isArray(expected) ? expected : [expected];
  const candidates = valuesForEquality(docValues);
  for (const exp of expectedList) {
    const allowed = TYPE_ALIASES[exp];
    if (!allowed) {
      throw new QueryError('Unknown $type: ' + exp);
    }
    for (const candidate of candidates) {
      if (allowed.includes(typeOfValue(candidate))) {
        return true;
      }
    }
  }
  return false;
}
function matchElemMatch(docValues, condition) {
  if (!isPlainObject(condition)) {
    throw new QueryError('$elemMatch requires an object');
  }
  for (const value of docValues) {
    if (!Array.isArray(value)) {
      continue;
    }
    for (const element of value) {
      if (isOperatorObject(condition)) {
        if (matchFieldCondition([element], condition, '$elemMatch')) {
          return true;
        }
      } else if (isPlainObject(element)) {
        if (matches(element, condition)) {
          return true;
        }
      }
    }
  }
  return false;
}
function matchAll(docValues, expected) {
  if (!Array.isArray(expected)) {
    throw new QueryError('$all requires an array');
  }
  for (const value of docValues) {
    if (!Array.isArray(value)) {
      continue;
    }
    let allFound = true;
    for (const wanted of expected) {
      if (isPlainObject(wanted) && '$elemMatch' in wanted) {
        if (!matchElemMatch([value], wanted.$elemMatch)) {
          allFound = false;
          break;
        }
      } else {
        let found = false;
        for (const element of value) {
          if (deepEqual(element, wanted)) {
            found = true;
            break;
          }
        }
        if (!found) {
          allFound = false;
          break;
        }
      }
    }
    if (allFound) {
      return true;
    }
  }
  return false;
}
export function matchFieldCondition(docValues, condition, path) {
  if (condition instanceof RegExp) {
    return matchRegex(docValues, condition, null);
  }
  if (!isOperatorObject(condition)) {
    return matchEq(docValues, condition);
  }
  validateOperatorObject(condition, path || '');
  for (const op of Object.keys(condition)) {
    const operand = condition[op];
    let ok = true;
    switch (op) {
      case '$options':
        ok = true;
        break;
      case '$eq':
        ok = matchEq(docValues, operand);
        break;
      case '$ne':
        ok = !matchEq(docValues, operand);
        break;
      case '$gt':
        ok = matchComparison(docValues, operand, (a, b) => a > b);
        break;
      case '$gte':
        ok = matchComparison(docValues, operand, (a, b) => a >= b);
        break;
      case '$lt':
        ok = matchComparison(docValues, operand, (a, b) => a < b);
        break;
      case '$lte':
        ok = matchComparison(docValues, operand, (a, b) => a <= b);
        break;
      case '$in': {
        if (!Array.isArray(operand)) throw new QueryError('$in requires an array');
        ok = operand.some((item) => {
          if (item instanceof RegExp) return matchRegex(docValues, item, null);
          return matchEq(docValues, item);
        });
        break;
      }
      case '$nin': {
        if (!Array.isArray(operand)) throw new QueryError('$nin requires an array');
        ok = !operand.some((item) => {
          if (item instanceof RegExp) return matchRegex(docValues, item, null);
          return matchEq(docValues, item);
        });
        break;
      }
      case '$exists':
        ok = (docValues.length > 0) === Boolean(operand);
        break;
      case '$type':
        ok = matchType(docValues, operand);
        break;
      case '$mod': {
        if (!Array.isArray(operand) || operand.length !== 2) {
          throw new QueryError('$mod requires [divisor, remainder]');
        }
        const divisor = operand[0];
        const remainder = operand[1];
        if (divisor === 0) throw new QueryError('$mod divisor cannot be zero');
        ok = valuesForEquality(docValues).some(
          (v) => typeof v === 'number' && v % divisor === remainder,
        );
        break;
      }
      case '$regex':
        ok = matchRegex(docValues, operand, condition.$options);
        break;
      case '$all':
        ok = matchAll(docValues, operand);
        break;
      case '$size': {
        if (!Number.isInteger(operand) || operand < 0) {
          throw new QueryError('$size requires a non-negative integer');
        }
        ok = docValues.some((v) => Array.isArray(v) && v.length === operand);
        break;
      }
      case '$elemMatch':
        ok = matchElemMatch(docValues, operand);
        break;
      case '$not': {
        if (operand instanceof RegExp) {
          ok = !matchRegex(docValues, operand, null);
        } else if (isOperatorObject(operand)) {
          ok = !matchFieldCondition(docValues, operand, path);
        } else {
          throw new QueryError('$not requires a regex or operator object');
        }
        break;
      }
      case '$bitsAllSet':
      case '$bitsAnySet': {
        if (!Number.isInteger(operand)) {
          throw new QueryError(op + ' requires an integer mask');
        }
        ok = valuesForEquality(docValues).some((v) => {
          if (!Number.isInteger(v)) return false;
          if (op === '$bitsAllSet') return (v & operand) === operand;
          return (v & operand) !== 0;
        });
        break;
      }
      default:
        throw new QueryError('Unknown operator ' + op);
    }
    if (!ok) {
      return false;
    }
  }
  return true;
}
export function matches(doc, filter) {
  if (filter === null || filter === undefined) {
    return true;
  }
  if (!isPlainObject(filter)) {
    throw new QueryError('Filter must be a plain object');
  }
  for (const key of Object.keys(filter)) {
    const condition = filter[key];
    if (key === '$and') {
      if (!Array.isArray(condition) || condition.length === 0) {
        throw new QueryError('$and requires a non-empty array');
      }
      for (const sub of condition) {
        if (!matches(doc, sub)) return false;
      }
    } else if (key === '$or') {
      if (!Array.isArray(condition) || condition.length === 0) {
        throw new QueryError('$or requires a non-empty array');
      }
      let any = false;
      for (const sub of condition) {
        if (matches(doc, sub)) {
          any = true;
          break;
        }
      }
      if (!any) return false;
    } else if (key === '$nor') {
      if (!Array.isArray(condition) || condition.length === 0) {
        throw new QueryError('$nor requires a non-empty array');
      }
      for (const sub of condition) {
        if (matches(doc, sub)) return false;
      }
    } else if (key === '$not') {
      if (matches(doc, condition)) return false;
    } else if (key === '$where') {
      if (typeof condition !== 'function') {
        throw new QueryError('$where requires a function');
      }
      if (!condition.call(doc, doc)) return false;
    } else if (key === '$text') {
      if (!matchTextSearch(doc, condition)) return false;
    } else if (key === '$expr') {
      throw new QueryError('$expr is handled by the aggregation expression evaluator');
    } else if (key.startsWith('$')) {
      throw new QueryError('Unknown top-level operator ' + key);
    } else {
      const docValues = getPathValues(doc, key);
      if (!matchFieldCondition(docValues, condition, key)) {
        return false;
      }
    }
  }
  return true;
}
export function tokenizeText(text) {
  if (typeof text !== 'string') {
    return [];
  }
  const lowered = text.toLowerCase();
  const parts = lowered.split(/[^a-z0-9\u00c0-\u024f]+/i);
  const tokens = [];
  for (const part of parts) {
    if (part.length > 0) {
      tokens.push(part);
    }
  }
  return tokens;
}
export function collectTextValues(doc, fields) {
  const texts = [];
  const visit = (value, path) => {
    if (typeof value === 'string') {
      if (!fields || fields.includes(path)) {
        texts.push(value);
      }
    } else if (Array.isArray(value)) {
      for (const item of value) visit(item, path);
    } else if (isPlainObject(value)) {
      for (const key of Object.keys(value)) {
        const childPath = path ? path + '.' + key : key;
        visit(value[key], childPath);
      }
    }
  };
  visit(doc, '');
  return texts;
}
export function parseTextSearch(search) {
  const phrases = [];
  const terms = [];
  const negated = [];
  const phraseRegex = /"([^"]+)"/g;
  let match = phraseRegex.exec(search);
  let rest = search;
  while (match !== null) {
    phrases.push(match[1].toLowerCase());
    rest = rest.replace(match[0], ' ');
    match = phraseRegex.exec(search);
  }
  for (const raw of rest.split(/\s+/)) {
    if (!raw) continue;
    if (raw.startsWith('-') && raw.length > 1) {
      negated.push(raw.slice(1).toLowerCase());
    } else {
      terms.push(raw.toLowerCase());
    }
  }
  return { phrases, terms, negated };
}
export function textScore(doc, search, fields) {
  const texts = collectTextValues(doc, fields);
  const joined = texts.join(' ').toLowerCase();
  const tokenSet = new Set();
  for (const text of texts) {
    for (const token of tokenizeText(text)) tokenSet.add(token);
  }
  const parsed = parseTextSearch(search);
  for (const neg of parsed.negated) {
    if (tokenSet.has(neg)) {
      return 0;
    }
  }
  let score = 0;
  for (const phrase of parsed.phrases) {
    if (!joined.includes(phrase)) {
      return 0;
    }
    score += 10;
  }
  if (parsed.terms.length > 0) {
    let found = 0;
    for (const term of parsed.terms) {
      if (tokenSet.has(term)) {
        found += 1;
        score += 1;
      }
    }
    if (found === 0 && parsed.phrases.length === 0) {
      return 0;
    }
  }
  return score;
}
function matchTextSearch(doc, condition) {
  if (!isPlainObject(condition) || typeof condition.$search !== 'string') {
    throw new QueryError('$text requires { $search: string }');
  }
  return textScore(doc, condition.$search, null) > 0;
}
export function validateFilter(filter) {
  if (filter === null || filter === undefined) {
    return {};
  }
  if (!isPlainObject(filter)) {
    throw new QueryError('Filter must be a plain object');
  }
  const probe = {};
  try {
    matches(probe, filter);
  } catch (err) {
    if (err instanceof QueryError && /Unknown|requires|Invalid|Mixed/.test(err.message)) {
      throw err;
    }
  }
  return filter;
}
export function extractEqualityFields(filter, out) {
  const result = out || new Map();
  if (!isPlainObject(filter)) {
    return result;
  }
  for (const key of Object.keys(filter)) {
    const condition = filter[key];
    if (key === '$and') {
      for (const sub of condition) extractEqualityFields(sub, result);
    } else if (!key.startsWith('$')) {
      if (isOperatorObject(condition)) {
        if ('$eq' in condition) {
          result.set(key, { kind: 'eq', value: condition.$eq });
        } else if ('$in' in condition && Array.isArray(condition.$in)) {
          result.set(key, { kind: 'in', values: condition.$in });
        } else if ('$gt' in condition || '$gte' in condition || '$lt' in condition || '$lte' in condition) {
          result.set(key, {
            kind: 'range',
            gt: condition.$gt,
            gte: condition.$gte,
            lt: condition.$lt,
            lte: condition.$lte,
          });
        }
      } else if (!(condition instanceof RegExp)) {
        result.set(key, { kind: 'eq', value: condition });
      }
    }
  }
  return result;
}
export function sortDocuments(docs, sortSpec) {
  if (!sortSpec || Object.keys(sortSpec).length === 0) {
    return docs;
  }
  const fields = Object.keys(sortSpec).map((field) => {
    const dir = sortSpec[field];
    let direction = 1;
    if (dir === -1 || dir === 'desc' || dir === 'descending') direction = -1;
    else if (dir === 1 || dir === 'asc' || dir === 'ascending') direction = 1;
    else if (isPlainObject(dir) && dir.$meta === 'textScore') direction = 'textScore';
    else throw new QueryError('Invalid sort direction for ' + field + ': ' + dir);
    return { field, direction };
  });
  const decorated = docs.map((doc, index) => ({ doc, index }));
  decorated.sort((a, b) => {
    for (const { field, direction } of fields) {
      if (direction === 'textScore') {
        const scoreA = a.doc.__textScore || 0;
        const scoreB = b.doc.__textScore || 0;
        if (scoreA !== scoreB) return scoreB - scoreA;
        continue;
      }
      const valuesA = getPathValues(a.doc, field);
      const valuesB = getPathValues(b.doc, field);
      let va = valuesA.length > 0 ? valuesA[0] : MISSING;
      let vb = valuesB.length > 0 ? valuesB[0] : MISSING;
      if (Array.isArray(va) && va.length > 0) {
        va = direction === 1
          ? va.reduce((min, v) => (compareValues(v, min) < 0 ? v : min), va[0])
          : va.reduce((max, v) => (compareValues(v, max) > 0 ? v : max), va[0]);
      }
      if (Array.isArray(vb) && vb.length > 0) {
        vb = direction === 1
          ? vb.reduce((min, v) => (compareValues(v, min) < 0 ? v : min), vb[0])
          : vb.reduce((max, v) => (compareValues(v, max) > 0 ? v : max), vb[0]);
      }
      const c = compareValues(va, vb);
      if (c !== 0) {
        return direction === 1 ? c : -c;
      }
    }
    return a.index - b.index;
  });
  return decorated.map((entry) => entry.doc);
}
export function cloneFilter(filter) {
  return clone(filter || {});
}
export { hasPath };
