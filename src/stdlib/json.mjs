export class JsonParseError extends SyntaxError {
  constructor(message, position, text) {
    const before = String(text).slice(0, position);
    const line = before.split('\n').length;
    const column = position - before.lastIndexOf('\n');
    super(`${message} at line ${line}, column ${column} (offset ${position})`);
    this.name = 'JsonParseError';
    this.position = position;
    this.line = line;
    this.column = column;
  }
}
export function parseJson(text, { reviver = null, maxDepth = 512 } = {}) {
  const source = String(text);
  let pos = 0;
  const fail = (message, at = pos) => { throw new JsonParseError(message, at, source); };
  const skipWhitespace = () => {
    while (pos < source.length && ' \t\n\r'.includes(source[pos])) pos++;
  };
  const parseValue = (depth) => {
    if (depth > maxDepth) fail('maximum nesting depth exceeded');
    skipWhitespace();
    if (pos >= source.length) fail('unexpected end of JSON input');
    const ch = source[pos];
    if (ch === '{') return parseObject(depth);
    if (ch === '[') return parseArray(depth);
    if (ch === '"') return parseString();
    if (ch === 't') return parseLiteral('true', true);
    if (ch === 'f') return parseLiteral('false', false);
    if (ch === 'n') return parseLiteral('null', null);
    if (ch === '-' || (ch >= '0' && ch <= '9')) return parseNumber();
    fail(`unexpected token ${JSON.stringify(ch)}`);
  };
  const parseLiteral = (word, value) => {
    if (!source.startsWith(word, pos)) fail(`invalid literal, expected ${word}`);
    pos += word.length;
    return value;
  };
  const parseNumber = () => {
    const start = pos;
    if (source[pos] === '-') pos++;
    if (source[pos] === '0') pos++;
    else if (source[pos] >= '1' && source[pos] <= '9') {
      while (source[pos] >= '0' && source[pos] <= '9') pos++;
    } else fail('invalid number', start);
    if (source[pos] === '.') {
      pos++;
      if (!(source[pos] >= '0' && source[pos] <= '9')) fail('invalid number: digit expected after decimal point');
      while (source[pos] >= '0' && source[pos] <= '9') pos++;
    }
    if (source[pos] === 'e' || source[pos] === 'E') {
      pos++;
      if (source[pos] === '+' || source[pos] === '-') pos++;
      if (!(source[pos] >= '0' && source[pos] <= '9')) fail('invalid number: digit expected in exponent');
      while (source[pos] >= '0' && source[pos] <= '9') pos++;
    }
    return Number(source.slice(start, pos));
  };
  const parseString = () => {
    const start = pos;
    pos++;
    let out = '';
    while (pos < source.length) {
      const ch = source[pos++];
      if (ch === '"') return out;
      if (ch === '\\') {
        if (pos >= source.length) break;
        const esc = source[pos++];
        if (esc === '"') out += '"';
        else if (esc === '\\') out += '\\';
        else if (esc === '/') out += '/';
        else if (esc === 'b') out += '\b';
        else if (esc === 'f') out += '\f';
        else if (esc === 'n') out += '\n';
        else if (esc === 'r') out += '\r';
        else if (esc === 't') out += '\t';
        else if (esc === 'u') {
          const hex = source.slice(pos, pos + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('invalid unicode escape');
          pos += 4;
          const code = parseInt(hex, 16);
          if (code >= 0xd800 && code <= 0xdbff && source.startsWith('\\u', pos)) {
            const hex2 = source.slice(pos + 2, pos + 6);
            if (/^[0-9a-fA-F]{4}$/.test(hex2)) {
              const low = parseInt(hex2, 16);
              if (low >= 0xdc00 && low <= 0xdfff) {
                pos += 6;
                out += String.fromCodePoint(0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00));
                continue;
              }
            }
          }
          out += String.fromCharCode(code);
        } else fail(`invalid escape \\${esc}`, pos - 2);
      } else if (ch < ' ') {
        fail('unescaped control character in string', pos - 1);
      } else {
        out += ch;
      }
    }
    fail('unterminated string', start);
  };
  const parseArray = (depth) => {
    pos++;
    const out = [];
    skipWhitespace();
    if (source[pos] === ']') { pos++; return out; }
    for (;;) {
      out.push(parseValue(depth + 1));
      skipWhitespace();
      if (source[pos] === ']') { pos++; return out; }
      if (source[pos] !== ',') fail('expected "," or "]" in array');
      pos++;
    }
  };
  const parseObject = (depth) => {
    pos++;
    const out = {};
    skipWhitespace();
    if (source[pos] === '}') { pos++; return out; }
    for (;;) {
      skipWhitespace();
      if (source[pos] !== '"') fail('expected string key in object');
      const key = parseString();
      skipWhitespace();
      if (source[pos] !== ':') fail('expected ":" after object key');
      pos++;
      const value = parseValue(depth + 1);
      if (key === '__proto__') {
        Object.defineProperty(out, key, { value, enumerable: true, configurable: true, writable: true });
      } else {
        out[key] = value;
      }
      skipWhitespace();
      if (source[pos] === '}') { pos++; return out; }
      if (source[pos] !== ',') fail('expected "," or "}" in object');
      pos++;
    }
  };
  const value = parseValue(0);
  skipWhitespace();
  if (pos !== source.length) fail('unexpected trailing characters');
  if (!reviver) return value;
  const walk = (holder, key) => {
    let current = holder[key];
    if (current && typeof current === 'object') {
      for (const childKey of Object.keys(current)) {
        const child = walk(current, childKey);
        if (child === undefined) delete current[childKey];
        else current[childKey] = child;
      }
    }
    return reviver.call(holder, key, current);
  };
  return walk({ '': value }, '');
}
function quoteString(str) {
  let out = '"';
  for (const ch of String(str)) {
    const code = ch.codePointAt(0);
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, '0')}`;
    else out += ch;
  }
  return `${out}"`;
}
export function stringifyJson(value, { indent = 0, replacer = null, sortKeys = false } = {}) {
  const gap = typeof indent === 'number' ? ' '.repeat(Math.min(10, Math.max(0, indent))) : String(indent).slice(0, 10);
  const seen = new Set();
  const serialize = (key, current, holder, level) => {
    let val = current;
    if (val && typeof val === 'object' && typeof val.toJSON === 'function') val = val.toJSON(key);
    if (replacer) {
      if (Array.isArray(replacer)) {
        if (holder && !Array.isArray(holder) && key !== '' && !replacer.includes(key)) return undefined;
      } else {
        val = replacer.call(holder, key, val);
      }
    }
    if (val === null) return 'null';
    if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'null';
    if (typeof val === 'boolean') return String(val);
    if (typeof val === 'string') return quoteString(val);
    if (typeof val === 'bigint') throw new TypeError('BigInt cannot be serialized to JSON');
    if (typeof val !== 'object') return undefined;
    if (seen.has(val)) throw new TypeError('circular structure cannot be serialized to JSON');
    seen.add(val);
    try {
      const pad = gap.repeat(level + 1);
      const closePad = gap.repeat(level);
      if (Array.isArray(val)) {
        if (!val.length) return '[]';
        const items = val.map((item, i) => serialize(String(i), item, val, level + 1) ?? 'null');
        if (!gap) return `[${items.join(',')}]`;
        return `[\n${items.map((item) => pad + item).join(',\n')}\n${closePad}]`;
      }
      let keys = Object.keys(val);
      if (sortKeys) keys = keys.sort();
      const entries = [];
      for (const childKey of keys) {
        const serialized = serialize(childKey, val[childKey], val, level + 1);
        if (serialized !== undefined) entries.push([childKey, serialized]);
      }
      if (!entries.length) return '{}';
      if (!gap) return `{${entries.map(([k, v]) => `${quoteString(k)}:${v}`).join(',')}}`;
      return `{\n${entries.map(([k, v]) => `${pad}${quoteString(k)}: ${v}`).join(',\n')}\n${closePad}}`;
    } finally {
      seen.delete(val);
    }
  };
  return serialize('', value, { '': value }, 0);
}
export function deepClone(value) {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);
  if (value instanceof Map) return new Map([...value].map(([k, v]) => [deepClone(k), deepClone(v)]));
  if (value instanceof Set) return new Set([...value].map(deepClone));
  if (ArrayBuffer.isView(value)) return value.slice();
  if (Array.isArray(value)) return value.map(deepClone);
  const out = {};
  for (const key of Object.keys(value)) out[key] = deepClone(value[key]);
  return out;
}
export function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a !== 'object') return false;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof RegExp && b instanceof RegExp) return a.source === b.source && a.flags === b.flags;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (a instanceof Map && b instanceof Map) {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) if (!b.has(k) || !deepEqual(v, b.get(k))) return false;
    return true;
  }
  if (a instanceof Set && b instanceof Set) {
    if (a.size !== b.size) return false;
    for (const v of a) if (!b.has(v)) return false;
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
}
export function getPath(object, path, defaultValue = undefined) {
  const parts = Array.isArray(path) ? path : String(path).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let cur = object;
  for (const part of parts) {
    if (cur == null || !(part in Object(cur))) return defaultValue;
    cur = cur[part];
  }
  return cur;
}
export function setPath(object, path, value) {
  const parts = Array.isArray(path) ? path : String(path).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  if (!parts.length) throw new RangeError('path must not be empty');
  let cur = object;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (cur[part] == null || typeof cur[part] !== 'object') {
      cur[part] = /^\d+$/.test(parts[i + 1]) ? [] : {};
    }
    cur = cur[part];
  }
  cur[parts.at(-1)] = value;
  return object;
}
export function flattenObject(object, { separator = '.', prefix = '' } = {}) {
  const out = {};
  const walk = (value, path) => {
    if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
      const keys = Object.keys(value);
      if (!keys.length) { if (path) out[path] = value; return; }
      for (const key of keys) walk(value[key], path ? `${path}${separator}${key}` : key);
    } else {
      out[path] = value;
    }
  };
  walk(object, prefix);
  return out;
}
export function unflattenObject(flat, { separator = '.' } = {}) {
  const out = {};
  for (const [path, value] of Object.entries(flat)) {
    setPath(out, path.split(separator), value);
  }
  return out;
}
function escapePointer(token) {
  return String(token).replace(/~/g, '~0').replace(/\//g, '~1');
}
function unescapePointer(token) {
  return String(token).replace(/~1/g, '/').replace(/~0/g, '~');
}
export function jsonDiff(before, after, path = '') {
  const ops = [];
  if (deepEqual(before, after)) return ops;
  const bothObjects = before && after && typeof before === 'object' && typeof after === 'object' &&
    !Array.isArray(before) && !Array.isArray(after);
  const bothArrays = Array.isArray(before) && Array.isArray(after);
  if (bothObjects) {
    for (const key of Object.keys(before)) {
      if (!Object.hasOwn(after, key)) ops.push({ op: 'remove', path: `${path}/${escapePointer(key)}` });
      else ops.push(...jsonDiff(before[key], after[key], `${path}/${escapePointer(key)}`));
    }
    for (const key of Object.keys(after)) {
      if (!Object.hasOwn(before, key)) ops.push({ op: 'add', path: `${path}/${escapePointer(key)}`, value: deepClone(after[key]) });
    }
    return ops;
  }
  if (bothArrays) {
    const common = Math.min(before.length, after.length);
    for (let i = 0; i < common; i++) ops.push(...jsonDiff(before[i], after[i], `${path}/${i}`));
    for (let i = before.length - 1; i >= after.length; i--) ops.push({ op: 'remove', path: `${path}/${i}` });
    for (let i = before.length; i < after.length; i++) ops.push({ op: 'add', path: `${path}/${i}`, value: deepClone(after[i]) });
    return ops;
  }
  return [{ op: 'replace', path, value: deepClone(after) }];
}
export function applyJsonPatch(document, ops) {
  let root = deepClone(document);
  const resolveParent = (path) => {
    const parts = path.split('/').slice(1).map(unescapePointer);
    let parent = root;
    for (const part of parts.slice(0, -1)) {
      parent = Array.isArray(parent) ? parent[Number(part)] : parent[part];
      if (parent == null) throw new Error(`patch path does not exist: ${path}`);
    }
    return { parent, key: parts.at(-1), parts };
  };
  for (const op of ops) {
    if (op.path === '') {
      if (op.op === 'remove') root = undefined;
      else if (op.op === 'add' || op.op === 'replace') root = deepClone(op.value);
      else throw new Error(`unsupported patch op: ${op.op}`);
      continue;
    }
    const { parent, key } = resolveParent(op.path);
    if (Array.isArray(parent)) {
      const index = key === '-' ? parent.length : Number(key);
      if (op.op === 'add') parent.splice(index, 0, deepClone(op.value));
      else if (op.op === 'remove') parent.splice(index, 1);
      else if (op.op === 'replace') parent[index] = deepClone(op.value);
      else throw new Error(`unsupported patch op: ${op.op}`);
    } else if (parent && typeof parent === 'object') {
      if (op.op === 'remove') delete parent[key];
      else if (op.op === 'add' || op.op === 'replace') parent[key] = deepClone(op.value);
      else throw new Error(`unsupported patch op: ${op.op}`);
    } else {
      throw new Error(`patch parent is not a container: ${op.path}`);
    }
  }
  return root;
}
export function jsonPointerGet(document, pointer) {
  if (pointer === '') return document;
  if (!String(pointer).startsWith('/')) throw new SyntaxError('JSON pointer must start with "/"');
  let cur = document;
  for (const raw of String(pointer).slice(1).split('/')) {
    const key = unescapePointer(raw);
    if (cur == null) return undefined;
    cur = Array.isArray(cur) ? cur[Number(key)] : cur[key];
  }
  return cur;
}
export function stableStringify(value) {
  return stringifyJson(value, { sortKeys: true });
}
export function* walkJson(value, path = []) {
  yield { path, value };
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) yield* walkJson(value[i], [...path, i]);
  } else if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) yield* walkJson(value[key], [...path, key]);
  }
}
export function pick(object, keys) {
  const out = {};
  for (const key of keys) if (Object.hasOwn(object, key)) out[key] = object[key];
  return out;
}
export function omit(object, keys) {
  const banned = new Set(keys);
  const out = {};
  for (const key of Object.keys(object)) if (!banned.has(key)) out[key] = object[key];
  return out;
}
export function mergeDeep(target, ...sources) {
  const out = deepClone(target);
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    for (const key of Object.keys(source)) {
      const incoming = source[key];
      if (incoming && typeof incoming === 'object' && !Array.isArray(incoming) &&
          out[key] && typeof out[key] === 'object' && !Array.isArray(out[key])) {
        out[key] = mergeDeep(out[key], incoming);
      } else {
        out[key] = deepClone(incoming);
      }
    }
  }
  return out;
}
