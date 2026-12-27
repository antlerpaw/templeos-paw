import {
  MISSING, isPlainObject, clone, deepEqual, compareValues, encodeKey,
  getPath, setPath, unsetPath, typeOfValue,
} from './values.mjs';
import { matches, sortDocuments, textScore } from './query.mjs';
import { applyProjection } from './projection.mjs';
import { AggregationError } from './errors.mjs';

export function evaluateExpression(doc, expression, variables) {
  const vars = variables || {};
  if (typeof expression === 'string') {
    if (expression.startsWith('$$')) {
      const name = expression.slice(2);
      if (name === 'ROOT' || name === 'CURRENT') {
        return clone(doc);
      }
      if (name in vars) {
        return clone(vars[name]);
      }
      const dot = name.indexOf('.');
      if (dot > 0) {
        const base = vars[name.slice(0, dot)];
        if (base === undefined) return MISSING;
        return getPath(base, name.slice(dot + 1));
      }
      return MISSING;
    }
    if (expression.startsWith('$')) {
      const value = getPath(doc, expression.slice(1));
      return value === MISSING ? MISSING : clone(value);
    }
    return expression;
  }
  if (Array.isArray(expression)) {
    return expression.map((item) => {
      const value = evaluateExpression(doc, item, vars);
      return value === MISSING ? null : value;
    });
  }
  if (isPlainObject(expression)) {
    const keys = Object.keys(expression);
    if (keys.length === 1 && keys[0].startsWith('$')) {
      return evaluateOperator(doc, keys[0], expression[keys[0]], vars);
    }
    const out = {};
    for (const key of keys) {
      const value = evaluateExpression(doc, expression[key], vars);
      if (value !== MISSING) {
        out[key] = value;
      }
    }
    return out;
  }
  return expression;
}
function numericArgs(doc, operand, vars, op) {
  const args = Array.isArray(operand) ? operand : [operand];
  const values = args.map((arg) => evaluateExpression(doc, arg, vars));
  for (const value of values) {
    if (typeof value !== 'number') {
      throw new AggregationError(op + ' requires numeric arguments');
    }
  }
  return values;
}
function evaluateOperator(doc, op, operand, vars) {
  switch (op) {
    case '$literal':
      return clone(operand);
    case '$add': {
      const args = Array.isArray(operand) ? operand : [operand];
      let total = 0;
      let dateValue = null;
      for (const arg of args) {
        const value = evaluateExpression(doc, arg, vars);
        if (value instanceof Date) {
          if (dateValue) throw new AggregationError('$add cannot add two dates');
          dateValue = value;
        } else if (typeof value === 'number') {
          total += value;
        } else {
          throw new AggregationError('$add requires numbers or a date');
        }
      }
      if (dateValue) return new Date(dateValue.getTime() + total);
      return total;
    }
    case '$subtract': {
      const args = operand.map((arg) => evaluateExpression(doc, arg, vars));
      if (args.length !== 2) throw new AggregationError('$subtract requires two arguments');
      if (args[0] instanceof Date && args[1] instanceof Date) {
        return args[0].getTime() - args[1].getTime();
      }
      if (args[0] instanceof Date && typeof args[1] === 'number') {
        return new Date(args[0].getTime() - args[1]);
      }
      if (typeof args[0] === 'number' && typeof args[1] === 'number') {
        return args[0] - args[1];
      }
      throw new AggregationError('$subtract requires numbers or dates');
    }
    case '$multiply': {
      const values = numericArgs(doc, operand, vars, op);
      return values.reduce((acc, v) => acc * v, 1);
    }
    case '$divide': {
      const values = numericArgs(doc, operand, vars, op);
      if (values.length !== 2) throw new AggregationError('$divide requires two arguments');
      if (values[1] === 0) throw new AggregationError('$divide by zero');
      return values[0] / values[1];
    }
    case '$mod': {
      const values = numericArgs(doc, operand, vars, op);
      if (values.length !== 2) throw new AggregationError('$mod requires two arguments');
      if (values[1] === 0) throw new AggregationError('$mod by zero');
      return values[0] % values[1];
    }
    case '$abs':
      return Math.abs(numericArgs(doc, operand, vars, op)[0]);
    case '$ceil':
      return Math.ceil(numericArgs(doc, operand, vars, op)[0]);
    case '$floor':
      return Math.floor(numericArgs(doc, operand, vars, op)[0]);
    case '$round': {
      const args = Array.isArray(operand) ? operand : [operand];
      const value = evaluateExpression(doc, args[0], vars);
      const place = args.length > 1 ? evaluateExpression(doc, args[1], vars) : 0;
      const factor = Math.pow(10, place);
      return Math.round(value * factor) / factor;
    }
    case '$sqrt': {
      const value = numericArgs(doc, operand, vars, op)[0];
      if (value < 0) throw new AggregationError('$sqrt of negative number');
      return Math.sqrt(value);
    }
    case '$pow': {
      const values = numericArgs(doc, operand, vars, op);
      return Math.pow(values[0], values[1]);
    }
    case '$min': {
      const args = Array.isArray(operand) ? operand : [operand];
      const values = args.map((a) => evaluateExpression(doc, a, vars)).filter((v) => v !== MISSING);
      if (values.length === 0) return null;
      return values.reduce((min, v) => (compareValues(v, min) < 0 ? v : min), values[0]);
    }
    case '$max': {
      const args = Array.isArray(operand) ? operand : [operand];
      const values = args.map((a) => evaluateExpression(doc, a, vars)).filter((v) => v !== MISSING);
      if (values.length === 0) return null;
      return values.reduce((max, v) => (compareValues(v, max) > 0 ? v : max), values[0]);
    }
    case '$avg': {
      const args = Array.isArray(operand) ? operand : [operand];
      const values = args
        .map((a) => evaluateExpression(doc, a, vars))
        .filter((v) => typeof v === 'number');
      if (values.length === 0) return null;
      return values.reduce((s, v) => s + v, 0) / values.length;
    }
    case '$sum': {
      const args = Array.isArray(operand) ? operand : [operand];
      let total = 0;
      for (const arg of args) {
        const value = evaluateExpression(doc, arg, vars);
        if (typeof value === 'number') total += value;
        else if (Array.isArray(value)) {
          for (const item of value) if (typeof item === 'number') total += item;
        }
      }
      return total;
    }
    case '$concat': {
      const args = Array.isArray(operand) ? operand : [operand];
      let out = '';
      for (const arg of args) {
        const value = evaluateExpression(doc, arg, vars);
        if (value === null || value === MISSING) return null;
        if (typeof value !== 'string') throw new AggregationError('$concat requires strings');
        out += value;
      }
      return out;
    }
    case '$toUpper': {
      const value = evaluateExpression(doc, operand, vars);
      return typeof value === 'string' ? value.toUpperCase() : '';
    }
    case '$toLower': {
      const value = evaluateExpression(doc, operand, vars);
      return typeof value === 'string' ? value.toLowerCase() : '';
    }
    case '$strLenCP': {
      const value = evaluateExpression(doc, operand, vars);
      if (typeof value !== 'string') throw new AggregationError('$strLenCP requires a string');
      return [...value].length;
    }
    case '$substr':
    case '$substrCP': {
      const args = operand.map((a) => evaluateExpression(doc, a, vars));
      if (typeof args[0] !== 'string') throw new AggregationError(op + ' requires a string');
      const start = args[1];
      const length = args[2];
      if (length < 0) return args[0].slice(start);
      return args[0].slice(start, start + length);
    }
    case '$split': {
      const args = operand.map((a) => evaluateExpression(doc, a, vars));
      if (typeof args[0] !== 'string' || typeof args[1] !== 'string') {
        throw new AggregationError('$split requires string arguments');
      }
      return args[0].split(args[1]);
    }
    case '$trim': {
      const spec = isPlainObject(operand) ? operand : { input: operand };
      const value = evaluateExpression(doc, spec.input, vars);
      if (typeof value !== 'string') return null;
      if (spec.chars !== undefined) {
        const chars = evaluateExpression(doc, spec.chars, vars);
        const escaped = String(chars).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return value.replace(new RegExp('^[' + escaped + ']+|[' + escaped + ']+$', 'g'), '');
      }
      return value.trim();
    }
    case '$size': {
      const value = evaluateExpression(doc, operand, vars);
      if (!Array.isArray(value)) throw new AggregationError('$size requires an array');
      return value.length;
    }
    case '$arrayElemAt': {
      const args = operand.map((a) => evaluateExpression(doc, a, vars));
      if (!Array.isArray(args[0])) throw new AggregationError('$arrayElemAt requires an array');
      const index = args[1] < 0 ? args[0].length + args[1] : args[1];
      if (index < 0 || index >= args[0].length) return MISSING;
      return clone(args[0][index]);
    }
    case '$first': {
      const value = evaluateExpression(doc, operand, vars);
      if (!Array.isArray(value) || value.length === 0) return null;
      return clone(value[0]);
    }
    case '$last': {
      const value = evaluateExpression(doc, operand, vars);
      if (!Array.isArray(value) || value.length === 0) return null;
      return clone(value[value.length - 1]);
    }
    case '$slice': {
      const args = operand.map((a) => evaluateExpression(doc, a, vars));
      if (!Array.isArray(args[0])) throw new AggregationError('$slice requires an array');
      if (args.length === 2) {
        return args[1] >= 0 ? clone(args[0].slice(0, args[1])) : clone(args[0].slice(args[1]));
      }
      return clone(args[0].slice(args[1], args[1] + args[2]));
    }
    case '$concatArrays': {
      const args = Array.isArray(operand) ? operand : [operand];
      const out = [];
      for (const arg of args) {
        const value = evaluateExpression(doc, arg, vars);
        if (value === null || value === MISSING) return null;
        if (!Array.isArray(value)) throw new AggregationError('$concatArrays requires arrays');
        out.push(...clone(value));
      }
      return out;
    }
    case '$in': {
      const args = operand;
      if (!Array.isArray(args) || args.length !== 2) {
        throw new AggregationError('$in expression requires [value, array]');
      }
      const needle = evaluateExpression(doc, args[0], vars);
      const haystack = evaluateExpression(doc, args[1], vars);
      if (!Array.isArray(haystack)) throw new AggregationError('$in second argument must be an array');
      return haystack.some((item) => deepEqual(item, needle));
    }
    case '$indexOfArray': {
      const args = operand.map((a) => evaluateExpression(doc, a, vars));
      if (!Array.isArray(args[0])) return -1;
      for (let i = 0; i < args[0].length; i++) {
        if (deepEqual(args[0][i], args[1])) return i;
      }
      return -1;
    }
    case '$isArray': {
      const value = evaluateExpression(doc, operand, vars);
      return Array.isArray(value);
    }
    case '$type': {
      const value = evaluateExpression(doc, operand, vars);
      return typeOfValue(value);
    }
    case '$eq':
    case '$ne':
    case '$gt':
    case '$gte':
    case '$lt':
    case '$lte': {
      const args = operand.map((a) => evaluateExpression(doc, a, vars));
      if (args.length !== 2) throw new AggregationError(op + ' requires two arguments');
      const c = compareValues(
        args[0] === MISSING ? null : args[0],
        args[1] === MISSING ? null : args[1],
      );
      if (op === '$eq') return c === 0;
      if (op === '$ne') return c !== 0;
      if (op === '$gt') return c > 0;
      if (op === '$gte') return c >= 0;
      if (op === '$lt') return c < 0;
      return c <= 0;
    }
    case '$and': {
      const args = Array.isArray(operand) ? operand : [operand];
      for (const arg of args) {
        if (!truthy(evaluateExpression(doc, arg, vars))) return false;
      }
      return true;
    }
    case '$or': {
      const args = Array.isArray(operand) ? operand : [operand];
      for (const arg of args) {
        if (truthy(evaluateExpression(doc, arg, vars))) return true;
      }
      return false;
    }
    case '$not': {
      const arg = Array.isArray(operand) ? operand[0] : operand;
      return !truthy(evaluateExpression(doc, arg, vars));
    }
    case '$cond': {
      let condition;
      let thenBranch;
      let elseBranch;
      if (Array.isArray(operand)) {
        [condition, thenBranch, elseBranch] = operand;
      } else {
        condition = operand.if;
        thenBranch = operand.then;
        elseBranch = operand.else;
      }
      return truthy(evaluateExpression(doc, condition, vars))
        ? evaluateExpression(doc, thenBranch, vars)
        : evaluateExpression(doc, elseBranch, vars);
    }
    case '$ifNull': {
      const args = Array.isArray(operand) ? operand : [operand];
      for (let i = 0; i < args.length - 1; i++) {
        const value = evaluateExpression(doc, args[i], vars);
        if (value !== null && value !== MISSING) {
          return value;
        }
      }
      return evaluateExpression(doc, args[args.length - 1], vars);
    }
    case '$switch': {
      const branches = operand.branches || [];
      for (const branch of branches) {
        if (truthy(evaluateExpression(doc, branch.case, vars))) {
          return evaluateExpression(doc, branch.then, vars);
        }
      }
      if ('default' in operand) {
        return evaluateExpression(doc, operand.default, vars);
      }
      throw new AggregationError('$switch found no matching branch and no default');
    }
    case '$mergeObjects': {
      const args = Array.isArray(operand) ? operand : [operand];
      const out = {};
      for (const arg of args) {
        const value = evaluateExpression(doc, arg, vars);
        if (value === null || value === MISSING) continue;
        if (!isPlainObject(value)) throw new AggregationError('$mergeObjects requires objects');
        Object.assign(out, clone(value));
      }
      return out;
    }
    case '$objectToArray': {
      const value = evaluateExpression(doc, operand, vars);
      if (!isPlainObject(value)) throw new AggregationError('$objectToArray requires an object');
      return Object.keys(value).map((k) => ({ k, v: clone(value[k]) }));
    }
    case '$arrayToObject': {
      const value = evaluateExpression(doc, operand, vars);
      if (!Array.isArray(value)) throw new AggregationError('$arrayToObject requires an array');
      const out = {};
      for (const entry of value) {
        if (Array.isArray(entry)) out[entry[0]] = clone(entry[1]);
        else if (isPlainObject(entry)) out[entry.k] = clone(entry.v);
      }
      return out;
    }
    case '$map': {
      const input = evaluateExpression(doc, operand.input, vars);
      if (input === null || input === MISSING) return null;
      if (!Array.isArray(input)) throw new AggregationError('$map input must be an array');
      const asName = operand.as || 'this';
      return input.map((item) => {
        const childVars = Object.assign({}, vars);
        childVars[asName] = item;
        const value = evaluateExpression(doc, operand.in, childVars);
        return value === MISSING ? null : value;
      });
    }
    case '$filter': {
      const input = evaluateExpression(doc, operand.input, vars);
      if (input === null || input === MISSING) return null;
      if (!Array.isArray(input)) throw new AggregationError('$filter input must be an array');
      const asName = operand.as || 'this';
      const out = [];
      for (const item of input) {
        const childVars = Object.assign({}, vars);
        childVars[asName] = item;
        if (truthy(evaluateExpression(doc, operand.cond, childVars))) {
          out.push(clone(item));
        }
      }
      return out;
    }
    case '$reduce': {
      const input = evaluateExpression(doc, operand.input, vars);
      if (!Array.isArray(input)) throw new AggregationError('$reduce input must be an array');
      let acc = evaluateExpression(doc, operand.initialValue, vars);
      for (const item of input) {
        const childVars = Object.assign({}, vars, { value: acc, this: item });
        acc = evaluateExpression(doc, operand.in, childVars);
      }
      return acc;
    }
    case '$range': {
      const args = operand.map((a) => evaluateExpression(doc, a, vars));
      const start = args[0];
      const end = args[1];
      const step = args.length > 2 ? args[2] : 1;
      if (step === 0) throw new AggregationError('$range step cannot be zero');
      const out = [];
      if (step > 0) {
        for (let i = start; i < end; i += step) out.push(i);
      } else {
        for (let i = start; i > end; i += step) out.push(i);
      }
      return out;
    }
    case '$year':
    case '$month':
    case '$dayOfMonth':
    case '$hour':
    case '$minute':
    case '$second':
    case '$dayOfWeek': {
      const value = evaluateExpression(doc, operand, vars);
      const date = value instanceof Date ? value : new Date(value);
      if (Number.isNaN(date.getTime())) throw new AggregationError(op + ' requires a date');
      if (op === '$year') return date.getUTCFullYear();
      if (op === '$month') return date.getUTCMonth() + 1;
      if (op === '$dayOfMonth') return date.getUTCDate();
      if (op === '$hour') return date.getUTCHours();
      if (op === '$minute') return date.getUTCMinutes();
      if (op === '$second') return date.getUTCSeconds();
      return date.getUTCDay() + 1;
    }
    case '$toString': {
      const value = evaluateExpression(doc, operand, vars);
      if (value === null || value === MISSING) return null;
      return String(value);
    }
    case '$toInt':
    case '$toDouble': {
      const value = evaluateExpression(doc, operand, vars);
      const num = Number(value);
      if (Number.isNaN(num)) throw new AggregationError(op + ' cannot convert value');
      return op === '$toInt' ? Math.trunc(num) : num;
    }
    case '$toBool': {
      const value = evaluateExpression(doc, operand, vars);
      return truthy(value);
    }
    case '$toDate': {
      const value = evaluateExpression(doc, operand, vars);
      if (value instanceof Date) return value;
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) throw new AggregationError('$toDate cannot convert value');
      return date;
    }
    case '$convert': {
      const value = evaluateExpression(doc, operand.input, vars);
      try {
        if (operand.to === 'int') return Math.trunc(Number(value));
        if (operand.to === 'double') return Number(value);
        if (operand.to === 'string') return String(value);
        if (operand.to === 'bool') return truthy(value);
        if (operand.to === 'date') return new Date(value);
        throw new AggregationError('Unsupported $convert target ' + operand.to);
      } catch (err) {
        if ('onError' in operand) return evaluateExpression(doc, operand.onError, vars);
        throw err;
      }
    }
    case '$rand':
      return Math.random();
    default:
      throw new AggregationError('Unknown expression operator: ' + op);
  }
}
export function truthy(value) {
  if (value === MISSING || value === undefined || value === null) return false;
  if (value === false) return false;
  if (typeof value === 'number' && value === 0) return false;
  return true;
}
class Accumulator {
  constructor(op) {
    this.op = op;
    this.values = [];
    this.sum = 0;
    this.count = 0;
    this.first = MISSING;
    this.last = MISSING;
    this.min = MISSING;
    this.max = MISSING;
    this.setKeys = new Set();
    this.setValues = [];
    this.mean = 0;
    this.m2 = 0;
  }
  add(value) {
    if (this.first === MISSING) {
      this.first = clone(value);
    }
    this.last = clone(value);
    switch (this.op) {
      case '$sum':
        if (typeof value === 'number') this.sum += value;
        break;
      case '$count':
        this.count += 1;
        break;
      case '$avg':
        if (typeof value === 'number') {
          this.sum += value;
          this.count += 1;
        }
        break;
      case '$min':
        if (value !== MISSING && value !== null) {
          if (this.min === MISSING || compareValues(value, this.min) < 0) {
            this.min = clone(value);
          }
        }
        break;
      case '$max':
        if (value !== MISSING && value !== null) {
          if (this.max === MISSING || compareValues(value, this.max) > 0) {
            this.max = clone(value);
          }
        }
        break;
      case '$push':
        if (value !== MISSING) this.values.push(clone(value));
        break;
      case '$addToSet': {
        if (value === MISSING) break;
        const encoded = encodeKey(value);
        if (!this.setKeys.has(encoded)) {
          this.setKeys.add(encoded);
          this.setValues.push(clone(value));
        }
        break;
      }
      case '$stdDevPop':
      case '$stdDevSamp':
        if (typeof value === 'number') {
          this.count += 1;
          const delta = value - this.mean;
          this.mean += delta / this.count;
          const delta2 = value - this.mean;
          this.m2 += delta * delta2;
        }
        break;
      case '$first':
      case '$last':
        break;
      default:
        throw new AggregationError('Unknown accumulator: ' + this.op);
    }
  }
  finalize() {
    switch (this.op) {
      case '$sum': return this.sum;
      case '$count': return this.count;
      case '$avg': return this.count === 0 ? null : this.sum / this.count;
      case '$min': return this.min === MISSING ? null : this.min;
      case '$max': return this.max === MISSING ? null : this.max;
      case '$push': return this.values;
      case '$addToSet': return this.setValues;
      case '$first': return this.first === MISSING ? null : this.first;
      case '$last': return this.last === MISSING ? null : this.last;
      case '$stdDevPop':
        return this.count === 0 ? null : Math.sqrt(this.m2 / this.count);
      case '$stdDevSamp':
        return this.count < 2 ? null : Math.sqrt(this.m2 / (this.count - 1));
      default:
        return null;
    }
  }
}
function stageMatch(docs, spec, context) {
  if (!isPlainObject(spec)) {
    throw new AggregationError('$match requires an object');
  }
  if (isPlainObject(spec.$expr)) {
    const rest = Object.assign({}, spec);
    delete rest.$expr;
    return docs.filter((doc) => {
      if (!matches(doc, rest)) return false;
      return truthy(evaluateExpression(doc, spec.$expr, context && context.variables));
    });
  }
  if ('$expr' in spec) {
    const rest = Object.assign({}, spec);
    const expr = rest.$expr;
    delete rest.$expr;
    return docs.filter(
      (doc) => matches(doc, rest) && truthy(evaluateExpression(doc, expr, context && context.variables)),
    );
  }
  const matched = docs.filter((doc) => matches(doc, spec));
  if (isPlainObject(spec.$text) && typeof spec.$text.$search === 'string') {
    for (const doc of matched) {
      doc.__textScore = textScore(doc, spec.$text.$search, null);
    }
  }
  void context;
  return matched;
}
function stageGroup(docs, spec) {
  if (!isPlainObject(spec) || !('_id' in spec)) {
    throw new AggregationError('$group requires an _id expression');
  }
  const accumulatorFields = Object.keys(spec).filter((k) => k !== '_id');
  const groups = new Map();
  const order = [];
  for (const doc of docs) {
    let idValue = evaluateExpression(doc, spec._id);
    if (idValue === MISSING) idValue = null;
    const encoded = encodeKey(idValue);
    let group = groups.get(encoded);
    if (!group) {
      group = { id: clone(idValue), accumulators: new Map() };
      for (const field of accumulatorFields) {
        const accSpec = spec[field];
        if (!isPlainObject(accSpec)) {
          throw new AggregationError('$group field ' + field + ' must be an accumulator object');
        }
        const accKeys = Object.keys(accSpec);
        if (accKeys.length !== 1) {
          throw new AggregationError('$group field ' + field + ' must have one accumulator');
        }
        group.accumulators.set(field, {
          op: accKeys[0],
          expression: accSpec[accKeys[0]],
          state: new Accumulator(accKeys[0]),
        });
      }
      groups.set(encoded, group);
      order.push(group);
    }
    for (const entry of group.accumulators.values()) {
      let value;
      if (entry.op === '$count') {
        value = 1;
      } else if (entry.op === '$sum' && typeof entry.expression === 'number') {
        value = entry.expression;
      } else {
        value = evaluateExpression(doc, entry.expression);
      }
      entry.state.add(value);
    }
  }
  return order.map((group) => {
    const out = { _id: group.id };
    for (const [field, entry] of group.accumulators) {
      out[field] = entry.state.finalize();
    }
    return out;
  });
}
function stageProject(docs, spec) {
  return docs.map((doc) => applyProjection(doc, spec, {
    evaluateExpression: (d, expr) => evaluateExpression(d, expr),
    textScore: doc.__textScore,
  }));
}
function stageAddFields(docs, spec) {
  if (!isPlainObject(spec)) {
    throw new AggregationError('$addFields requires an object');
  }
  return docs.map((doc) => {
    const out = clone(doc);
    for (const field of Object.keys(spec)) {
      const value = evaluateExpression(doc, spec[field]);
      if (value === MISSING) {
        unsetPath(out, field);
      } else {
        setPath(out, field, clone(value));
      }
    }
    return out;
  });
}
function stageUnset(docs, spec) {
  const fields = Array.isArray(spec) ? spec : [spec];
  return docs.map((doc) => {
    const out = clone(doc);
    for (const field of fields) {
      if (typeof field !== 'string') {
        throw new AggregationError('$unset requires field name strings');
      }
      unsetPath(out, field);
    }
    return out;
  });
}
function stageUnwind(docs, spec) {
  let path;
  let preserve = false;
  let indexField = null;
  if (typeof spec === 'string') {
    path = spec;
  } else if (isPlainObject(spec)) {
    path = spec.path;
    preserve = Boolean(spec.preserveNullAndEmptyArrays);
    indexField = spec.includeArrayIndex || null;
  } else {
    throw new AggregationError('$unwind requires a string path or object');
  }
  if (typeof path !== 'string' || !path.startsWith('$')) {
    throw new AggregationError('$unwind path must start with $');
  }
  const fieldPath = path.slice(1);
  const out = [];
  for (const doc of docs) {
    const value = getPath(doc, fieldPath);
    if (Array.isArray(value)) {
      if (value.length === 0) {
        if (preserve) {
          const copy = clone(doc);
          unsetPath(copy, fieldPath);
          if (indexField) setPath(copy, indexField, null);
          out.push(copy);
        }
        continue;
      }
      for (let i = 0; i < value.length; i++) {
        const copy = clone(doc);
        setPath(copy, fieldPath, clone(value[i]));
        if (indexField) setPath(copy, indexField, i);
        out.push(copy);
      }
    } else if (value === MISSING || value === null) {
      if (preserve) {
        const copy = clone(doc);
        if (indexField) setPath(copy, indexField, null);
        out.push(copy);
      }
    } else {
      const copy = clone(doc);
      if (indexField) setPath(copy, indexField, null);
      out.push(copy);
    }
  }
  return out;
}
function stageLookup(docs, spec, context) {
  if (!isPlainObject(spec)) {
    throw new AggregationError('$lookup requires an object');
  }
  const from = spec.from;
  const asField = spec.as;
  if (!from || !asField) {
    throw new AggregationError('$lookup requires from and as');
  }
  if (!context || typeof context.resolveCollection !== 'function') {
    throw new AggregationError('$lookup requires a database context');
  }
  const foreignDocs = context.resolveCollection(from);
  if (spec.pipeline) {
    const letVars = spec.let || {};
    return docs.map((doc) => {
      const vars = {};
      for (const name of Object.keys(letVars)) {
        const value = evaluateExpression(doc, letVars[name]);
        vars[name] = value === MISSING ? null : value;
      }
      const subContext = Object.assign({}, context, { variables: vars });
      const joined = runPipeline(clone(foreignDocs), spec.pipeline, subContext);
      const out = clone(doc);
      setPath(out, asField, joined);
      return out;
    });
  }
  const localField = spec.localField;
  const foreignField = spec.foreignField;
  if (!localField || !foreignField) {
    throw new AggregationError('$lookup requires localField and foreignField');
  }
  const foreignIndex = new Map();
  for (const foreign of foreignDocs) {
    const value = getPath(foreign, foreignField);
    const values = Array.isArray(value) ? value : [value];
    for (const item of values) {
      const encoded = encodeKey(item === MISSING ? null : item);
      if (!foreignIndex.has(encoded)) foreignIndex.set(encoded, []);
      foreignIndex.get(encoded).push(foreign);
    }
  }
  return docs.map((doc) => {
    const localValue = getPath(doc, localField);
    const localValues = Array.isArray(localValue) ? localValue : [localValue];
    const matched = [];
    const seen = new Set();
    for (const item of localValues) {
      const encoded = encodeKey(item === MISSING ? null : item);
      const candidates = foreignIndex.get(encoded) || [];
      for (const candidate of candidates) {
        const idKey = encodeKey(candidate._id);
        if (!seen.has(idKey)) {
          seen.add(idKey);
          matched.push(clone(candidate));
        }
      }
    }
    const out = clone(doc);
    setPath(out, asField, matched);
    return out;
  });
}
function stageFacet(docs, spec, context) {
  if (!isPlainObject(spec)) {
    throw new AggregationError('$facet requires an object');
  }
  const out = {};
  for (const facetName of Object.keys(spec)) {
    const subPipeline = spec[facetName];
    if (!Array.isArray(subPipeline)) {
      throw new AggregationError('$facet pipeline for ' + facetName + ' must be an array');
    }
    for (const stage of subPipeline) {
      const stageName = Object.keys(stage)[0];
      if (stageName === '$facet' || stageName === '$lookup') {
        throw new AggregationError(stageName + ' is not allowed inside $facet');
      }
    }
    out[facetName] = runPipeline(clone(docs), subPipeline, context);
  }
  return [out];
}
function stageBucket(docs, spec) {
  if (!isPlainObject(spec) || !Array.isArray(spec.boundaries)) {
    throw new AggregationError('$bucket requires boundaries');
  }
  const boundaries = spec.boundaries;
  const outputSpec = spec.output || { count: { $sum: 1 } };
  const buckets = new Map();
  const makeBucket = (id) => {
    const accumulators = new Map();
    for (const field of Object.keys(outputSpec)) {
      const accSpec = outputSpec[field];
      const op = Object.keys(accSpec)[0];
      accumulators.set(field, { op, expression: accSpec[op], state: new Accumulator(op) });
    }
    return { id, accumulators };
  };
  for (const doc of docs) {
    const value = evaluateExpression(doc, spec.groupBy);
    let bucketId = null;
    for (let i = 0; i < boundaries.length - 1; i++) {
      if (compareValues(value, boundaries[i]) >= 0 && compareValues(value, boundaries[i + 1]) < 0) {
        bucketId = boundaries[i];
        break;
      }
    }
    if (bucketId === null) {
      if (spec.default === undefined) {
        throw new AggregationError('$bucket value out of boundaries: ' + value);
      }
      bucketId = spec.default;
    }
    const encoded = encodeKey(bucketId);
    if (!buckets.has(encoded)) {
      buckets.set(encoded, makeBucket(bucketId));
    }
    const bucket = buckets.get(encoded);
    for (const entry of bucket.accumulators.values()) {
      const accValue = entry.op === '$sum' && typeof entry.expression === 'number'
        ? entry.expression
        : evaluateExpression(doc, entry.expression);
      entry.state.add(accValue);
    }
  }
  const result = [...buckets.values()].map((bucket) => {
    const out = { _id: bucket.id };
    for (const [field, entry] of bucket.accumulators) {
      out[field] = entry.state.finalize();
    }
    return out;
  });
  result.sort((a, b) => compareValues(a._id, b._id));
  return result;
}
function stageReplaceRoot(docs, spec) {
  const expression = isPlainObject(spec) && 'newRoot' in spec ? spec.newRoot : spec;
  return docs.map((doc) => {
    const value = evaluateExpression(doc, expression);
    if (!isPlainObject(value)) {
      throw new AggregationError('$replaceRoot newRoot must evaluate to an object');
    }
    return clone(value);
  });
}
function stageSample(docs, spec, context) {
  const size = isPlainObject(spec) ? spec.size : spec;
  if (!Number.isInteger(size) || size < 0) {
    throw new AggregationError('$sample requires a non-negative integer size');
  }
  const random = context && context.random ? context.random : Math.random;
  const pool = clone(docs);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, size);
}
export function runPipeline(docs, pipeline, context) {
  if (!Array.isArray(pipeline)) {
    throw new AggregationError('Pipeline must be an array of stages');
  }
  let current = docs.map((doc) => clone(doc));
  for (const stage of pipeline) {
    if (!isPlainObject(stage)) {
      throw new AggregationError('Pipeline stage must be an object');
    }
    const keys = Object.keys(stage);
    if (keys.length !== 1) {
      throw new AggregationError('Pipeline stage must have exactly one key');
    }
    const name = keys[0];
    const spec = stage[name];
    switch (name) {
      case '$match':
        current = stageMatch(current, spec, context);
        break;
      case '$group':
        current = stageGroup(current, spec);
        break;
      case '$sort':
        current = sortDocuments(current, spec);
        break;
      case '$project':
        current = stageProject(current, spec);
        break;
      case '$addFields':
      case '$set':
        current = stageAddFields(current, spec);
        break;
      case '$unset':
        current = stageUnset(current, spec);
        break;
      case '$unwind':
        current = stageUnwind(current, spec);
        break;
      case '$lookup':
        current = stageLookup(current, spec, context);
        break;
      case '$facet':
        current = stageFacet(current, spec, context);
        break;
      case '$limit': {
        if (!Number.isInteger(spec) || spec < 0) {
          throw new AggregationError('$limit requires a non-negative integer');
        }
        current = current.slice(0, spec);
        break;
      }
      case '$skip': {
        if (!Number.isInteger(spec) || spec < 0) {
          throw new AggregationError('$skip requires a non-negative integer');
        }
        current = current.slice(spec);
        break;
      }
      case '$count': {
        if (typeof spec !== 'string' || spec.startsWith('$') || spec.includes('.')) {
          throw new AggregationError('$count requires a field name string');
        }
        current = current.length === 0 ? [] : [{ [spec]: current.length }];
        break;
      }
      case '$sortByCount': {
        const grouped = stageGroup(current, { _id: spec, count: { $sum: 1 } });
        current = sortDocuments(grouped, { count: -1 });
        break;
      }
      case '$replaceRoot':
      case '$replaceWith':
        current = stageReplaceRoot(current, spec);
        break;
      case '$bucket':
        current = stageBucket(current, spec);
        break;
      case '$sample':
        current = stageSample(current, spec, context);
        break;
      case '$graphLookup':
        throw new AggregationError('$graphLookup is not supported by db9');
      case '$out':
      case '$merge':
        throw new AggregationError(name + ' is handled by the collection layer');
      default:
        throw new AggregationError('Unknown aggregation stage: ' + name);
    }
  }
  return current;
}
export function applyPipelineUpdate(doc, pipeline, context) {
  const results = runPipeline([doc], pipeline, context);
  if (results.length === 0) {
    throw new AggregationError('Pipeline update produced no document');
  }
  const out = results[0];
  if (doc._id !== undefined) {
    if (out._id !== undefined && !deepEqual(out._id, doc._id)) {
      throw new AggregationError('Pipeline update cannot change _id');
    }
    out._id = clone(doc._id);
  }
  return out;
}
