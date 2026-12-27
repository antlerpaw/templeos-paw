import {
  MISSING, isPlainObject, clone, deepEqual, compareValues,
  getPath, setPath, unsetPath,
} from './values.mjs';
import { matches, matchFieldCondition, isOperatorObject } from './query.mjs';
import { UpdateError } from './errors.mjs';

export const UPDATE_OPERATORS = new Set([
  '$set', '$unset', '$inc', '$mul', '$min', '$max', '$rename',
  '$push', '$pull', '$pullAll', '$addToSet', '$pop', '$setOnInsert',
  '$currentDate', '$bit',
]);
export function isUpdateOperatorDocument(update) {
  if (!isPlainObject(update)) {
    return false;
  }
  const keys = Object.keys(update);
  return keys.length > 0 && keys.every((k) => k.startsWith('$'));
}
export function validateUpdate(update) {
  if (Array.isArray(update)) {
    for (const stage of update) {
      if (!isPlainObject(stage)) {
        throw new UpdateError('Pipeline update stages must be objects');
      }
      const keys = Object.keys(stage);
      if (keys.length !== 1) {
        throw new UpdateError('Pipeline update stage must have exactly one key');
      }
      if (!['$set', '$addFields', '$unset', '$replaceRoot', '$replaceWith'].includes(keys[0])) {
        throw new UpdateError('Unsupported pipeline update stage: ' + keys[0]);
      }
    }
    return 'pipeline';
  }
  if (!isPlainObject(update)) {
    throw new UpdateError('Update must be an object or pipeline array');
  }
  const keys = Object.keys(update);
  if (keys.length === 0) {
    throw new UpdateError('Update document cannot be empty');
  }
  const operatorKeys = keys.filter((k) => k.startsWith('$'));
  if (operatorKeys.length > 0 && operatorKeys.length !== keys.length) {
    throw new UpdateError('Cannot mix operator and replacement fields in update');
  }
  if (operatorKeys.length === 0) {
    return 'replacement';
  }
  for (const op of operatorKeys) {
    if (!UPDATE_OPERATORS.has(op)) {
      throw new UpdateError('Unknown update operator: ' + op);
    }
    if (!isPlainObject(update[op])) {
      throw new UpdateError(op + ' requires an object operand');
    }
  }
  checkPathConflicts(update);
  return 'operators';
}
function checkPathConflicts(update) {
  const seen = [];
  for (const op of Object.keys(update)) {
    if (op === '$setOnInsert') continue;
    for (const path of Object.keys(update[op])) {
      for (const prior of seen) {
        if (prior.path === path) {
          throw new UpdateError('Updating the path ' + path + ' would create a conflict');
        }
        if (path.startsWith(prior.path + '.') || prior.path.startsWith(path + '.')) {
          if (prior.op !== op || true) {
            throw new UpdateError(
              'Updating the path ' + path + ' would create a conflict at ' + prior.path,
            );
          }
        }
      }
      seen.push({ path, op });
    }
  }
}
function resolvePositionalPath(doc, path, filter, arrayFilters) {
  const segments = path.split('.');
  const resolved = [];
  let current = doc;
  let filterContext = filter || {};
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    if (segment === '$') {
      if (!Array.isArray(current)) {
        throw new UpdateError('Positional operator $ used on non-array at ' + resolved.join('.'));
      }
      const arrayPath = resolved.join('.');
      const index = findPositionalIndex(current, arrayPath, filterContext);
      if (index < 0) {
        throw new UpdateError('Positional operator did not find a matching element');
      }
      resolved.push(String(index));
      current = current[index];
    } else if (segment.startsWith('$[') && segment.endsWith(']')) {
      const identifier = segment.slice(2, -1);
      if (!Array.isArray(current)) {
        throw new UpdateError('Array filter used on non-array');
      }
      const indexes = findArrayFilterIndexes(current, identifier, arrayFilters || []);
      if (indexes.length === 0) {
        return null;
      }
      const remaining = segments.slice(i + 1).join('.');
      return { multi: true, basePath: resolved.join('.'), indexes, remaining };
    } else if (segment === '$[]') {
      if (!Array.isArray(current)) {
        throw new UpdateError('$[] used on non-array');
      }
      const indexes = current.map((_, idx) => idx);
      const remaining = segments.slice(i + 1).join('.');
      return { multi: true, basePath: resolved.join('.'), indexes, remaining };
    } else {
      resolved.push(segment);
      if (Array.isArray(current) && /^\d+$/.test(segment)) {
        current = current[Number(segment)];
      } else if (isPlainObject(current)) {
        current = current[segment];
      } else {
        current = undefined;
      }
    }
    void filterContext;
  }
  return { multi: false, path: resolved.join('.') };
}
function findPositionalIndex(arrayValue, arrayPath, filter) {
  for (const key of Object.keys(filter || {})) {
    if (key === '$and') {
      for (const sub of filter[key]) {
        const idx = findPositionalIndex(arrayValue, arrayPath, sub);
        if (idx >= 0) return idx;
      }
      continue;
    }
    if (key === arrayPath) {
      const condition = filter[key];
      if (isPlainObject(condition) && '$elemMatch' in condition) {
        for (let i = 0; i < arrayValue.length; i++) {
          const element = arrayValue[i];
          const elemCond = condition.$elemMatch;
          if (isOperatorObject(elemCond)) {
            if (matchFieldCondition([element], elemCond, key)) return i;
          } else if (isPlainObject(element) && matches(element, elemCond)) {
            return i;
          }
        }
      } else {
        for (let i = 0; i < arrayValue.length; i++) {
          if (matchFieldCondition([arrayValue[i]], condition, key)) return i;
        }
      }
    } else if (key.startsWith(arrayPath + '.')) {
      const subPath = key.slice(arrayPath.length + 1);
      for (let i = 0; i < arrayValue.length; i++) {
        const element = arrayValue[i];
        if (isPlainObject(element)) {
          const subFilter = {};
          subFilter[subPath] = filter[key];
          if (matches(element, subFilter)) return i;
        }
      }
    }
  }
  return -1;
}
function findArrayFilterIndexes(arrayValue, identifier, arrayFilters) {
  let condition = null;
  for (const filterDoc of arrayFilters) {
    for (const key of Object.keys(filterDoc)) {
      if (key === identifier || key.startsWith(identifier + '.')) {
        condition = condition || {};
        if (key === identifier) {
          condition.__self = filterDoc[key];
        } else {
          condition[key.slice(identifier.length + 1)] = filterDoc[key];
        }
      }
    }
  }
  if (!condition) {
    throw new UpdateError('No array filter found for identifier ' + identifier);
  }
  const indexes = [];
  for (let i = 0; i < arrayValue.length; i++) {
    const element = arrayValue[i];
    let ok = true;
    if (condition.__self !== undefined) {
      ok = matchFieldCondition([element], condition.__self, identifier);
    }
    if (ok) {
      const sub = {};
      for (const key of Object.keys(condition)) {
        if (key !== '__self') sub[key] = condition[key];
      }
      if (Object.keys(sub).length > 0) {
        ok = isPlainObject(element) && matches(element, sub);
      }
    }
    if (ok) indexes.push(i);
  }
  return indexes;
}
function applyToResolved(doc, path, filter, arrayFilters, fn) {
  const resolved = resolvePositionalPath(doc, path, filter, arrayFilters);
  if (resolved === null) {
    return false;
  }
  if (!resolved.multi) {
    fn(resolved.path);
    return true;
  }
  let changed = false;
  for (const index of resolved.indexes) {
    const fullPath = resolved.basePath
      ? resolved.basePath + '.' + index + (resolved.remaining ? '.' + resolved.remaining : '')
      : String(index) + (resolved.remaining ? '.' + resolved.remaining : '');
    const nested = resolvePositionalPath(doc, fullPath, filter, arrayFilters);
    if (nested && !nested.multi) {
      fn(nested.path);
      changed = true;
    } else if (nested && nested.multi) {
      for (const innerIndex of nested.indexes) {
        const innerPath = nested.basePath + '.' + innerIndex
          + (nested.remaining ? '.' + nested.remaining : '');
        fn(innerPath);
        changed = true;
      }
    }
  }
  return changed;
}
function ensureArrayField(doc, path) {
  const existing = getPath(doc, path);
  if (existing === MISSING) {
    setPath(doc, path, []);
    return getPath(doc, path);
  }
  if (!Array.isArray(existing)) {
    throw new UpdateError('Field ' + path + ' is not an array');
  }
  return existing;
}
function applyPush(arrayValue, operand) {
  if (isPlainObject(operand) && '$each' in operand) {
    const items = operand.$each;
    if (!Array.isArray(items)) {
      throw new UpdateError('$push $each requires an array');
    }
    let position = operand.$position;
    if (position === undefined) {
      for (const item of items) arrayValue.push(clone(item));
    } else {
      if (!Number.isInteger(position)) {
        throw new UpdateError('$push $position must be an integer');
      }
      const insertAt = position >= 0
        ? Math.min(position, arrayValue.length)
        : Math.max(0, arrayValue.length + position);
      arrayValue.splice(insertAt, 0, ...items.map((item) => clone(item)));
    }
    if (operand.$sort !== undefined) {
      sortPushedArray(arrayValue, operand.$sort);
    }
    if (operand.$slice !== undefined) {
      if (!Number.isInteger(operand.$slice)) {
        throw new UpdateError('$push $slice must be an integer');
      }
      if (operand.$slice >= 0) {
        arrayValue.length = Math.min(arrayValue.length, operand.$slice);
      } else if (arrayValue.length > -operand.$slice) {
        arrayValue.splice(0, arrayValue.length + operand.$slice);
      }
    }
  } else {
    arrayValue.push(clone(operand));
  }
}
function sortPushedArray(arrayValue, sortSpec) {
  if (sortSpec === 1 || sortSpec === -1) {
    arrayValue.sort((a, b) => compareValues(a, b) * sortSpec);
    return;
  }
  if (isPlainObject(sortSpec)) {
    const fields = Object.keys(sortSpec);
    arrayValue.sort((a, b) => {
      for (const field of fields) {
        const dir = sortSpec[field] === -1 ? -1 : 1;
        const va = isPlainObject(a) ? getPath(a, field) : MISSING;
        const vb = isPlainObject(b) ? getPath(b, field) : MISSING;
        const c = compareValues(va === MISSING ? null : va, vb === MISSING ? null : vb);
        if (c !== 0) return c * dir;
      }
      return 0;
    });
    return;
  }
  throw new UpdateError('Invalid $push $sort specification');
}
function shouldPull(element, condition) {
  if (isOperatorObject(condition)) {
    return matchFieldCondition([element], condition, '$pull');
  }
  if (isPlainObject(condition) && isPlainObject(element)) {
    const keys = Object.keys(condition);
    const looksLikeFilter = keys.some((k) => {
      const v = condition[k];
      return isOperatorObject(v) || k.includes('.');
    });
    if (looksLikeFilter) {
      return matches(element, condition);
    }
    return deepEqual(element, condition);
  }
  return deepEqual(element, condition);
}
export function applyUpdate(doc, update, options) {
  const opts = options || {};
  const kind = validateUpdate(update);
  if (kind === 'replacement') {
    const replacement = clone(update);
    if (doc._id !== undefined && replacement._id !== undefined) {
      if (!deepEqual(doc._id, replacement._id)) {
        throw new UpdateError('Replacement cannot change the _id field');
      }
    }
    if (doc._id !== undefined && replacement._id === undefined) {
      replacement._id = clone(doc._id);
    }
    return replacement;
  }
  if (kind === 'pipeline') {
    if (typeof opts.applyPipeline !== 'function') {
      throw new UpdateError('Pipeline update requires an aggregation engine');
    }
    return opts.applyPipeline(doc, update);
  }
  const out = clone(doc);
  const filter = opts.filter || {};
  const arrayFilters = opts.arrayFilters || [];
  const isInsert = Boolean(opts.isInsert);
  for (const op of Object.keys(update)) {
    const fields = update[op];
    for (const path of Object.keys(fields)) {
      const operand = fields[path];
      if (path === '_id' && op !== '$setOnInsert') {
        const current = getPath(out, '_id');
        if (op === '$set' && current !== MISSING && !deepEqual(current, operand)) {
          throw new UpdateError('Cannot modify the _id field');
        }
        if (op !== '$set') {
          throw new UpdateError('Cannot apply ' + op + ' to _id');
        }
      }
      applyToResolved(out, path, filter, arrayFilters, (resolvedPath) => {
        applyOperator(out, op, resolvedPath, operand, isInsert);
      });
    }
  }
  return out;
}
function applyOperator(doc, op, path, operand, isInsert) {
  const existing = getPath(doc, path);
  switch (op) {
    case '$set':
      setPath(doc, path, clone(operand));
      break;
    case '$setOnInsert':
      if (isInsert) {
        setPath(doc, path, clone(operand));
      }
      break;
    case '$unset':
      unsetPath(doc, path);
      break;
    case '$inc': {
      if (typeof operand !== 'number') throw new UpdateError('$inc requires a number');
      if (existing === MISSING) {
        setPath(doc, path, operand);
      } else if (typeof existing === 'number') {
        setPath(doc, path, existing + operand);
      } else {
        throw new UpdateError('Cannot apply $inc to non-numeric field ' + path);
      }
      break;
    }
    case '$mul': {
      if (typeof operand !== 'number') throw new UpdateError('$mul requires a number');
      if (existing === MISSING) {
        setPath(doc, path, 0);
      } else if (typeof existing === 'number') {
        setPath(doc, path, existing * operand);
      } else {
        throw new UpdateError('Cannot apply $mul to non-numeric field ' + path);
      }
      break;
    }
    case '$min':
      if (existing === MISSING || compareValues(operand, existing) < 0) {
        setPath(doc, path, clone(operand));
      }
      break;
    case '$max':
      if (existing === MISSING || compareValues(operand, existing) > 0) {
        setPath(doc, path, clone(operand));
      }
      break;
    case '$rename': {
      if (typeof operand !== 'string' || operand.length === 0) {
        throw new UpdateError('$rename target must be a non-empty string');
      }
      if (operand === path) throw new UpdateError('$rename source and target are the same');
      if (existing !== MISSING) {
        unsetPath(doc, path);
        setPath(doc, operand, clone(existing));
      }
      break;
    }
    case '$currentDate': {
      let value;
      if (operand === true) {
        value = new Date();
      } else if (isPlainObject(operand) && operand.$type === 'date') {
        value = new Date();
      } else if (isPlainObject(operand) && operand.$type === 'timestamp') {
        value = Date.now();
      } else {
        throw new UpdateError('Invalid $currentDate operand');
      }
      setPath(doc, path, value);
      break;
    }
    case '$push': {
      const arrayValue = ensureArrayField(doc, path);
      applyPush(arrayValue, operand);
      break;
    }
    case '$addToSet': {
      const arrayValue = ensureArrayField(doc, path);
      const items = isPlainObject(operand) && '$each' in operand ? operand.$each : [operand];
      if (!Array.isArray(items)) throw new UpdateError('$addToSet $each requires an array');
      for (const item of items) {
        const exists = arrayValue.some((element) => deepEqual(element, item));
        if (!exists) {
          arrayValue.push(clone(item));
        }
      }
      break;
    }
    case '$pull': {
      if (existing === MISSING) break;
      if (!Array.isArray(existing)) throw new UpdateError('$pull on non-array field ' + path);
      const kept = existing.filter((element) => !shouldPull(element, operand));
      setPath(doc, path, kept);
      break;
    }
    case '$pullAll': {
      if (!Array.isArray(operand)) throw new UpdateError('$pullAll requires an array');
      if (existing === MISSING) break;
      if (!Array.isArray(existing)) throw new UpdateError('$pullAll on non-array field ' + path);
      const kept = existing.filter(
        (element) => !operand.some((item) => deepEqual(element, item)),
      );
      setPath(doc, path, kept);
      break;
    }
    case '$pop': {
      if (existing === MISSING) break;
      if (!Array.isArray(existing)) throw new UpdateError('$pop on non-array field ' + path);
      if (operand === 1) {
        existing.pop();
      } else if (operand === -1) {
        existing.shift();
      } else {
        throw new UpdateError('$pop requires 1 or -1');
      }
      break;
    }
    case '$bit': {
      if (!isPlainObject(operand)) throw new UpdateError('$bit requires an object');
      let current = existing === MISSING ? 0 : existing;
      if (!Number.isInteger(current)) throw new UpdateError('$bit on non-integer field ' + path);
      for (const bitOp of Object.keys(operand)) {
        const mask = operand[bitOp];
        if (!Number.isInteger(mask)) throw new UpdateError('$bit mask must be an integer');
        if (bitOp === 'and') current = current & mask;
        else if (bitOp === 'or') current = current | mask;
        else if (bitOp === 'xor') current = current ^ mask;
        else throw new UpdateError('Unknown $bit operation ' + bitOp);
      }
      setPath(doc, path, current);
      break;
    }
    default:
      throw new UpdateError('Unknown update operator ' + op);
  }
}
export function buildUpsertDocument(filter, update, options) {
  const opts = options || {};
  const kind = validateUpdate(update);
  if (kind === 'replacement') {
    const doc = clone(update);
    collectFilterEqualities(filter, doc, true);
    return doc;
  }
  const base = {};
  collectFilterEqualities(filter, base, false);
  if (kind === 'pipeline') {
    if (typeof opts.applyPipeline !== 'function') {
      throw new UpdateError('Pipeline upsert requires an aggregation engine');
    }
    return opts.applyPipeline(base, update);
  }
  return applyUpdate(base, update, { filter, isInsert: true, arrayFilters: opts.arrayFilters });
}
function collectFilterEqualities(filter, target, onlyId) {
  if (!isPlainObject(filter)) {
    return;
  }
  for (const key of Object.keys(filter)) {
    const condition = filter[key];
    if (key === '$and') {
      for (const sub of condition) collectFilterEqualities(sub, target, onlyId);
      continue;
    }
    if (key.startsWith('$')) {
      continue;
    }
    if (onlyId && key !== '_id') {
      continue;
    }
    if (isOperatorObject(condition)) {
      if ('$eq' in condition) {
        setPath(target, key, clone(condition.$eq));
      }
    } else if (!(condition instanceof RegExp)) {
      setPath(target, key, clone(condition));
    }
  }
}
export function diffDocuments(before, after) {
  const updatedFields = {};
  const removedFields = [];
  const beforePaths = new Set();
  const collect = (doc, prefix, map) => {
    if (isPlainObject(doc)) {
      for (const key of Object.keys(doc)) {
        const path = prefix ? prefix + '.' + key : key;
        map.set(path, doc[key]);
        collect(doc[key], path, map);
      }
    }
  };
  const beforeMap = new Map();
  const afterMap = new Map();
  collect(before || {}, '', beforeMap);
  collect(after || {}, '', afterMap);
  for (const [path, value] of afterMap) {
    if (!beforeMap.has(path) || !deepEqual(beforeMap.get(path), value)) {
      const parent = path.split('.').slice(0, -1).join('.');
      if (!parent || !updatedFields[parent]) {
        updatedFields[path] = clone(value);
      }
    }
  }
  for (const path of beforeMap.keys()) {
    beforePaths.add(path);
    if (!afterMap.has(path)) {
      const parent = path.split('.').slice(0, -1).join('.');
      if (!removedFields.includes(parent)) {
        removedFields.push(path);
      }
    }
  }
  return { updatedFields, removedFields, truncatedArrays: [] };
}
