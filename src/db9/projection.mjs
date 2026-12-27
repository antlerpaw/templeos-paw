import {
  MISSING, isPlainObject, clone, getPath, setPath, unsetPath, splitPath,
} from './values.mjs';
import { matchFieldCondition, matches } from './query.mjs';
import { QueryError } from './errors.mjs';

export function analyzeProjection(projection) {
  if (!projection || Object.keys(projection).length === 0) {
    return { mode: 'none', fields: [] };
  }
  let hasInclusion = false;
  let hasExclusion = false;
  const fields = [];
  for (const key of Object.keys(projection)) {
    const value = projection[key];
    let kind;
    if (value === 1 || value === true) {
      kind = 'include';
      hasInclusion = true;
    } else if (value === 0 || value === false) {
      kind = 'exclude';
      hasExclusion = true;
    } else if (isPlainObject(value) && ('$slice' in value || '$elemMatch' in value || '$meta' in value)) {
      kind = 'special';
      hasInclusion = true;
    } else if (isPlainObject(value) || typeof value === 'string') {
      kind = 'computed';
      hasInclusion = true;
    } else {
      throw new QueryError('Invalid projection value for ' + key);
    }
    fields.push({ path: key, kind, value });
  }
  const nonIdExclusion = fields.some((f) => f.kind === 'exclude' && f.path !== '_id');
  const nonIdInclusion = fields.some((f) => f.kind !== 'exclude' && f.path !== '_id');
  if (nonIdExclusion && nonIdInclusion) {
    throw new QueryError('Cannot mix inclusion and exclusion in projection');
  }
  const mode = nonIdInclusion ? 'include' : 'exclude';
  return { mode, fields, hasInclusion, hasExclusion };
}
function projectIncludedPath(source, target, segments) {
  if (segments.length === 0) {
    return clone(source);
  }
  const head = segments[0];
  const rest = segments.slice(1);
  if (Array.isArray(source)) {
    if (/^\d+$/.test(head)) {
      const idx = Number(head);
      if (idx >= source.length) return MISSING;
      const inner = projectIncludedPath(source[idx], null, rest);
      if (inner === MISSING) return MISSING;
      const arr = [];
      arr[idx] = inner;
      return arr;
    }
    const out = [];
    for (const element of source) {
      if (isPlainObject(element) || Array.isArray(element)) {
        const projected = projectIncludedPath(element, null, segments);
        out.push(projected === MISSING ? {} : projected);
      }
    }
    return out;
  }
  if (isPlainObject(source)) {
    if (!(head in source)) {
      return MISSING;
    }
    if (rest.length === 0) {
      const out = {};
      out[head] = clone(source[head]);
      return out;
    }
    const inner = projectIncludedPath(source[head], null, rest);
    if (inner === MISSING) {
      return MISSING;
    }
    const out = {};
    out[head] = inner;
    return out;
  }
  return MISSING;
}
function mergeProjected(target, source) {
  for (const key of Object.keys(source)) {
    const value = source[key];
    if (isPlainObject(value) && isPlainObject(target[key])) {
      mergeProjected(target[key], value);
    } else if (Array.isArray(value) && Array.isArray(target[key])) {
      for (let i = 0; i < value.length; i++) {
        if (value[i] === undefined) continue;
        if (isPlainObject(value[i]) && isPlainObject(target[key][i])) {
          mergeProjected(target[key][i], value[i]);
        } else if (target[key][i] === undefined) {
          target[key][i] = value[i];
        }
      }
    } else if (target[key] === undefined) {
      target[key] = value;
    }
  }
  return target;
}
function applySlice(value, sliceSpec) {
  if (!Array.isArray(value)) {
    return clone(value);
  }
  if (Number.isInteger(sliceSpec)) {
    if (sliceSpec >= 0) {
      return clone(value.slice(0, sliceSpec));
    }
    return clone(value.slice(sliceSpec));
  }
  if (Array.isArray(sliceSpec) && sliceSpec.length === 2) {
    const skip = sliceSpec[0];
    const limit = sliceSpec[1];
    if (!Number.isInteger(skip) || !Number.isInteger(limit) || limit < 0) {
      throw new QueryError('$slice array form requires [skip, positiveLimit]');
    }
    const start = skip >= 0 ? skip : Math.max(0, value.length + skip);
    return clone(value.slice(start, start + limit));
  }
  throw new QueryError('Invalid $slice specification');
}
function applyElemMatchProjection(value, condition) {
  if (!Array.isArray(value)) {
    return MISSING;
  }
  for (const element of value) {
    let ok = false;
    if (isPlainObject(condition) && Object.keys(condition).some((k) => k.startsWith('$'))) {
      ok = matchFieldCondition([element], condition, '$elemMatch');
    } else if (isPlainObject(element)) {
      ok = matches(element, condition);
    }
    if (ok) {
      return [clone(element)];
    }
  }
  return MISSING;
}
export function applyProjection(doc, projection, options) {
  const opts = options || {};
  const analysis = analyzeProjection(projection);
  if (analysis.mode === 'none') {
    return clone(doc);
  }
  if (analysis.mode === 'exclude') {
    const out = clone(doc);
    for (const field of analysis.fields) {
      if (field.kind === 'exclude') {
        unsetPath(out, field.path);
      }
    }
    return out;
  }
  const out = {};
  let idExcluded = false;
  let idIncluded = false;
  for (const field of analysis.fields) {
    if (field.path === '_id') {
      if (field.kind === 'exclude') idExcluded = true;
      else idIncluded = true;
    }
  }
  if (!idExcluded && '_id' in doc) {
    out._id = clone(doc._id);
  }
  void idIncluded;
  for (const field of analysis.fields) {
    if (field.path === '_id') {
      continue;
    }
    if (field.kind === 'include') {
      const projected = projectIncludedPath(doc, out, splitPath(field.path));
      if (projected !== MISSING) {
        mergeProjected(out, projected);
      }
    } else if (field.kind === 'special') {
      if ('$meta' in field.value) {
        if (field.value.$meta === 'textScore') {
          setPath(out, field.path, opts.textScore || doc.__textScore || 0);
        } else {
          throw new QueryError('Unknown $meta value: ' + field.value.$meta);
        }
        continue;
      }
      const value = getPath(doc, field.path);
      if (value === MISSING) {
        continue;
      }
      if ('$slice' in field.value) {
        setPath(out, field.path, applySlice(value, field.value.$slice));
      } else if ('$elemMatch' in field.value) {
        const matched = applyElemMatchProjection(value, field.value.$elemMatch);
        if (matched !== MISSING) {
          setPath(out, field.path, matched);
        }
      } else if ('$meta' in field.value) {
        if (field.value.$meta === 'textScore') {
          setPath(out, field.path, opts.textScore || doc.__textScore || 0);
        } else {
          throw new QueryError('Unknown $meta value: ' + field.value.$meta);
        }
      }
    } else if (field.kind === 'computed') {
      if (typeof opts.evaluateExpression !== 'function') {
        throw new QueryError('Computed projection requires an expression evaluator');
      }
      const value = opts.evaluateExpression(doc, field.value);
      if (value !== MISSING && value !== undefined) {
        setPath(out, field.path, clone(value));
      }
    }
  }
  return out;
}
export function positionalProjection(doc, filter, projection) {
  const analysis = analyzeProjection(projection);
  const positional = analysis.fields.filter((f) => f.path.endsWith('.$'));
  if (positional.length === 0) {
    return applyProjection(doc, projection);
  }
  const cleaned = {};
  for (const key of Object.keys(projection)) {
    if (!key.endsWith('.$')) {
      cleaned[key] = projection[key];
    }
  }
  const out = Object.keys(cleaned).length > 0 ? applyProjection(doc, cleaned) : { _id: clone(doc._id) };
  for (const field of positional) {
    const arrayPath = field.path.slice(0, -2);
    const arrayValue = getPath(doc, arrayPath);
    if (!Array.isArray(arrayValue)) {
      continue;
    }
    let index = -1;
    for (const key of Object.keys(filter || {})) {
      if (key === arrayPath || key.startsWith(arrayPath + '.')) {
        const condition = filter[key];
        for (let i = 0; i < arrayValue.length; i++) {
          const element = arrayValue[i];
          let ok = false;
          if (key === arrayPath) {
            ok = matchFieldCondition([element], condition, key);
          } else if (isPlainObject(element)) {
            const subPath = key.slice(arrayPath.length + 1);
            const subFilter = {};
            subFilter[subPath] = condition;
            ok = matches(element, subFilter);
          }
          if (ok) {
            index = i;
            break;
          }
        }
      }
      if (index >= 0) break;
    }
    if (index >= 0) {
      setPath(out, arrayPath, [clone(arrayValue[index])]);
    }
  }
  return out;
}
