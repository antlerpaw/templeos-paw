import { ObjectId, isObjectIdLike, reviveObjectId } from './objectid.mjs';

export const MISSING = Symbol('db9.missing');

export function isPlainObject(value) {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  if (Array.isArray(value)) {
    return false;
  }
  if (value instanceof Date) {
    return false;
  }
  if (value instanceof ObjectId) {
    return false;
  }
  if (value instanceof RegExp) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
export function isDocument(value) {
  return isPlainObject(value);
}
export function typeOfValue(value) {
  if (value === MISSING || value === undefined) {
    return 'missing';
  }
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  if (value instanceof Date) {
    return 'date';
  }
  if (value instanceof ObjectId) {
    return 'objectId';
  }
  if (value instanceof RegExp) {
    return 'regex';
  }
  const t = typeof value;
  if (t === 'number') {
    return Number.isInteger(value) ? 'int' : 'double';
  }
  if (t === 'string') {
    return 'string';
  }
  if (t === 'boolean') {
    return 'bool';
  }
  if (t === 'bigint') {
    return 'long';
  }
  if (t === 'object') {
    return 'object';
  }
  return t;
}
const TYPE_RANK = {
  missing: 0,
  null: 1,
  int: 2,
  double: 2,
  long: 2,
  string: 3,
  object: 4,
  array: 5,
  objectId: 6,
  bool: 7,
  date: 8,
  regex: 9,
};
export function typeRank(value) {
  const t = typeOfValue(value);
  const rank = TYPE_RANK[t];
  return rank === undefined ? 10 : rank;
}
export function clone(value) {
  if (value === null || value === undefined) {
    return value;
  }
  if (value instanceof ObjectId) {
    return value.clone();
  }
  if (value instanceof Date) {
    return new Date(value.getTime());
  }
  if (value instanceof RegExp) {
    return new RegExp(value.source, value.flags);
  }
  if (Array.isArray(value)) {
    const out = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      out[i] = clone(value[i]);
    }
    return out;
  }
  if (isPlainObject(value)) {
    const revived = reviveObjectId(value);
    if (revived && Object.keys(value).length === 1) {
      return revived;
    }
    const out = {};
    for (const key of Object.keys(value)) {
      out[key] = clone(value[key]);
    }
    return out;
  }
  return value;
}
export function deepEqual(a, b) {
  if (a === b) {
    return true;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) {
      return true;
    }
    return a === b;
  }
  if (a instanceof ObjectId || b instanceof ObjectId) {
    if (a instanceof ObjectId && b instanceof ObjectId) {
      return a.equals(b);
    }
    if (a instanceof ObjectId && typeof b === 'string') {
      return a.equals(b);
    }
    if (b instanceof ObjectId && typeof a === 'string') {
      return b.equals(a);
    }
    return false;
  }
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  }
  if (a instanceof RegExp || b instanceof RegExp) {
    return a instanceof RegExp && b instanceof RegExp && a.source === b.source && a.flags === b.flags;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) {
      return false;
    }
    if (a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) {
      return false;
    }
    for (const key of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) {
        return false;
      }
      if (!deepEqual(a[key], b[key])) {
        return false;
      }
    }
    return true;
  }
  return false;
}
export function compareValues(a, b) {
  if (deepEqual(a, b)) {
    return 0;
  }
  const rankA = typeRank(a);
  const rankB = typeRank(b);
  if (rankA !== rankB) {
    return rankA < rankB ? -1 : 1;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a)) {
      return -1;
    }
    if (Number.isNaN(b)) {
      return 1;
    }
    return a < b ? -1 : 1;
  }
  if (typeof a === 'string' && typeof b === 'string') {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return a === b ? 0 : a ? 1 : -1;
  }
  if (a instanceof Date && b instanceof Date) {
    const diff = a.getTime() - b.getTime();
    return diff < 0 ? -1 : diff > 0 ? 1 : 0;
  }
  if (a instanceof ObjectId && b instanceof ObjectId) {
    return a.compareTo(b);
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const c = compareValues(a[i], b[i]);
      if (c !== 0) {
        return c;
      }
    }
    if (a.length === b.length) return 0;
    return a.length < b.length ? -1 : 1;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    const len = Math.min(keysA.length, keysB.length);
    for (let i = 0; i < len; i++) {
      if (keysA[i] !== keysB[i]) {
        return keysA[i] < keysB[i] ? -1 : 1;
      }
      const c = compareValues(a[keysA[i]], b[keysB[i]]);
      if (c !== 0) {
        return c;
      }
    }
    if (keysA.length === keysB.length) return 0;
    return keysA.length < keysB.length ? -1 : 1;
  }
  const sa = encodeKey(a);
  const sb = encodeKey(b);
  if (sa < sb) return -1;
  if (sa > sb) return 1;
  return 0;
}
export function encodeKey(value) {
  if (value === MISSING || value === undefined) {
    return 'missing:';
  }
  if (value === null) {
    return 'null:';
  }
  if (value instanceof ObjectId) {
    return 'oid:' + value.toHexString();
  }
  if (value instanceof Date) {
    return 'date:' + value.getTime();
  }
  if (value instanceof RegExp) {
    return 'regex:' + value.source + '/' + value.flags;
  }
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return 'num:NaN';
    return 'num:' + value;
  }
  if (typeof value === 'string') {
    return 'str:' + JSON.stringify(value);
  }
  if (typeof value === 'boolean') {
    return 'bool:' + value;
  }
  if (typeof value === 'bigint') {
    return 'long:' + value.toString();
  }
  if (Array.isArray(value)) {
    const parts = value.map((item) => encodeKey(item));
    return 'arr:[' + parts.join(',') + ']';
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    const parts = keys.map((k) => JSON.stringify(k) + ':' + encodeKey(value[k]));
    return 'obj:{' + parts.join(',') + '}';
  }
  return 'other:' + String(value);
}
export function splitPath(path) {
  if (typeof path !== 'string' || path.length === 0) {
    return [];
  }
  return path.split('.');
}
export function isNumericSegment(segment) {
  return /^(0|[1-9]\d*)$/.test(segment);
}
export function getPathValues(doc, path) {
  const segments = splitPath(path);
  let current = [doc];
  for (const segment of segments) {
    const next = [];
    for (const value of current) {
      if (Array.isArray(value)) {
        if (isNumericSegment(segment)) {
          const idx = Number(segment);
          if (idx < value.length) {
            next.push(value[idx]);
          }
        } else {
          for (const element of value) {
            if (isPlainObject(element) && segment in element) {
              next.push(element[segment]);
            } else if (Array.isArray(element)) {
              const nested = getPathValues(element, segment);
              for (const n of nested) next.push(n);
            }
          }
        }
      } else if (isPlainObject(value)) {
        if (segment in value) {
          next.push(value[segment]);
        }
      }
    }
    current = next;
    if (current.length === 0) {
      break;
    }
  }
  return current;
}
export function getPath(doc, path) {
  const segments = splitPath(path);
  let current = doc;
  for (const segment of segments) {
    if (Array.isArray(current)) {
      if (!isNumericSegment(segment)) {
        const values = getPathValues(doc, path);
        return values.length > 0 ? values[0] : MISSING;
      }
      const idx = Number(segment);
      if (idx >= current.length) {
        return MISSING;
      }
      current = current[idx];
    } else if (isPlainObject(current)) {
      if (!(segment in current)) {
        return MISSING;
      }
      current = current[segment];
    } else {
      return MISSING;
    }
  }
  return current === undefined ? MISSING : current;
}
export function hasPath(doc, path) {
  return getPathValues(doc, path).length > 0;
}
export function setPath(doc, path, value) {
  const segments = splitPath(path);
  if (segments.length === 0) {
    throw new Error('Cannot set empty path');
  }
  let current = doc;
  for (let i = 0; i < segments.length - 1; i++) {
    const segment = segments[i];
    const nextSegment = segments[i + 1];
    if (Array.isArray(current)) {
      if (!isNumericSegment(segment)) {
        throw new Error('Cannot use non-numeric segment on array: ' + segment);
      }
      const idx = Number(segment);
      while (current.length <= idx) {
        current.push(null);
      }
      if (current[idx] === null || typeof current[idx] !== 'object') {
        current[idx] = isNumericSegment(nextSegment) ? [] : {};
      }
      current = current[idx];
    } else if (isPlainObject(current)) {
      if (!(segment in current) || current[segment] === null || typeof current[segment] !== 'object') {
        if (segment in current && current[segment] !== null && typeof current[segment] !== 'object') {
          throw new Error('Cannot create field ' + nextSegment + ' in element ' + segment);
        }
        current[segment] = isNumericSegment(nextSegment) ? [] : {};
      }
      current = current[segment];
    } else {
      throw new Error('Cannot traverse path ' + path);
    }
  }
  const last = segments[segments.length - 1];
  if (Array.isArray(current)) {
    if (!isNumericSegment(last)) {
      throw new Error('Cannot set non-numeric field on array: ' + last);
    }
    const idx = Number(last);
    while (current.length <= idx) {
      current.push(null);
    }
    current[idx] = value;
  } else if (isPlainObject(current)) {
    current[last] = value;
  } else {
    throw new Error('Cannot set path ' + path);
  }
  return doc;
}
export function unsetPath(doc, path) {
  const segments = splitPath(path);
  let current = doc;
  for (let i = 0; i < segments.length - 1; i++) {
    const segment = segments[i];
    if (Array.isArray(current)) {
      if (isNumericSegment(segment)) {
        current = current[Number(segment)];
      } else {
        let removed = false;
        for (const element of current) {
          if (isPlainObject(element)) {
            const sub = segments.slice(i).join('.');
            if (unsetPath(element, sub)) removed = true;
          }
        }
        return removed;
      }
    } else if (isPlainObject(current)) {
      if (!(segment in current)) {
        return false;
      }
      current = current[segment];
    } else {
      return false;
    }
    if (current === undefined || current === null) {
      return false;
    }
  }
  const last = segments[segments.length - 1];
  if (Array.isArray(current)) {
    if (isNumericSegment(last)) {
      const idx = Number(last);
      if (idx < current.length) {
        current[idx] = null;
        return true;
      }
    }
    return false;
  }
  if (isPlainObject(current) && last in current) {
    delete current[last];
    return true;
  }
  return false;
}
export function flattenPaths(doc, prefix, out) {
  const result = out || [];
  const base = prefix || '';
  if (isPlainObject(doc)) {
    for (const key of Object.keys(doc)) {
      const path = base ? base + '.' + key : key;
      result.push(path);
      flattenPaths(doc[key], path, result);
    }
  } else if (Array.isArray(doc)) {
    for (let i = 0; i < doc.length; i++) {
      const path = base ? base + '.' + i : String(i);
      result.push(path);
      flattenPaths(doc[i], path, result);
    }
  }
  return result;
}
export function estimateSize(value) {
  if (value === null || value === undefined) return 4;
  if (typeof value === 'number') return 8;
  if (typeof value === 'boolean') return 1;
  if (typeof value === 'string') return value.length * 2 + 5;
  if (value instanceof Date) return 8;
  if (value instanceof ObjectId) return 12;
  if (Array.isArray(value)) {
    let total = 4;
    for (const item of value) total += estimateSize(item);
    return total;
  }
  if (isPlainObject(value)) {
    let total = 4;
    for (const key of Object.keys(value)) {
      total += key.length + 2 + estimateSize(value[key]);
    }
    return total;
  }
  return 16;
}
export function serializeValue(value) {
  if (value === undefined || value === MISSING) {
    return { $missing: true };
  }
  if (value instanceof ObjectId) {
    return { $oid: value.toHexString() };
  }
  if (value instanceof Date) {
    return { $date: value.toISOString() };
  }
  if (value instanceof RegExp) {
    return { $regex: value.source, $options: value.flags };
  }
  if (typeof value === 'bigint') {
    return { $long: value.toString() };
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return { $number: String(value) };
  }
  if (Array.isArray(value)) {
    return value.map((item) => serializeValue(item));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const key of Object.keys(value)) {
      out[key] = serializeValue(value[key]);
    }
    return out;
  }
  return value;
}
export function deserializeValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => deserializeValue(item));
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === '$oid') {
      return new ObjectId(value.$oid);
    }
    if (keys.length === 1 && keys[0] === '$date') {
      return new Date(value.$date);
    }
    if (keys.length === 1 && keys[0] === '$missing') {
      return MISSING;
    }
    if (keys.length === 1 && keys[0] === '$long') {
      return BigInt(value.$long);
    }
    if (keys.length === 1 && keys[0] === '$number') {
      return Number(value.$number);
    }
    if (keys.includes('$regex') && keys.length <= 2) {
      return new RegExp(value.$regex, value.$options || '');
    }
    const out = {};
    for (const key of keys) {
      out[key] = deserializeValue(value[key]);
    }
    return out;
  }
  return value;
}
export { ObjectId, isObjectIdLike };
