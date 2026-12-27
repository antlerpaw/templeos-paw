import { basicNew, defineClass, installPrimitive } from './classes.mjs';
import { ArgumentError } from './errors.mjs';
import {
  collectionItems, makeDictionary, makeOrdered, makeSet, requireBlock,
  requireInteger, requireNumber, requireString, signalWith, sortItems, stMethod,
} from './stdlib-core.mjs';
import {
  STCharacter, STFraction, STObject, STSymbol, characterFor, hashKeyOf,
  hashString, identityOf, internSymbol,
} from './values.mjs';
export function defineMoreClasses(system) {
  const definitions = [
    ['Stream', 'Object', []], ['ReadStream', 'Stream', []],
    ['WriteStream', 'Stream', []], ['Random', 'Object', []],
    ['Date', 'Magnitude', []], ['Time', 'Magnitude', []],
    ['Duration', 'Magnitude', []], ['Stack', 'OrderedCollection', []],
    ['Queue', 'OrderedCollection', []], ['LinkedList', 'Collection', []],
    ['Matrix', 'Object', []], ['Regex', 'Object', []],
    ['Json', 'Object', []], ['Hash', 'Object', []],
    ['Base64', 'Object', []], ['Url', 'Object', []],
    ['Counter', 'Object', ['value']], ['Stopwatch', 'Object', []],
    ['IdentitySet', 'Set', []], ['IdentityDictionary', 'Dictionary', []],
    ['SortedSet', 'Set', []], ['UUID', 'Object', ['value']],
  ];
  for (const [name, superclass, instVars] of definitions) {
    defineClass(system, name, superclass, instVars, [], 'PawSmalltalk-More');
  }
  return system;
}
export function jsonToSmalltalk(ctx, value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => jsonToSmalltalk(ctx, item));
  }
  if (typeof value === 'object') {
    return makeDictionary(ctx, Object.entries(value).map(([key, entry]) => [key, jsonToSmalltalk(ctx, entry)]));
  }
  return null;
}
export function smalltalkToJson(ctx, value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') return value;
  if (value instanceof STSymbol) return value.name;
  if (value instanceof STCharacter) return value.char;
  if (value instanceof STFraction) return value.toNumber();
  if (Array.isArray(value)) return value.map((item) => smalltalkToJson(ctx, item));
  if (value instanceof STObject && value.klass.name === 'Dictionary') {
    const result = {};
    for (const entry of value.native.map.values()) {
      result[String(ctx.send(entry.key, 'displayString', []))] = smalltalkToJson(ctx, entry.value);
    }
    return result;
  }
  if (value instanceof STObject && value.native && Array.isArray(value.native.items)) {
    return value.native.items.map((item) => smalltalkToJson(ctx, item));
  }
  if (value instanceof STObject && value.native && value.native.map instanceof Map) {
    return [...value.native.map.values()].map((entry) => smalltalkToJson(
      ctx,
      entry && typeof entry === 'object' && 'value' in entry ? entry.value : entry,
    ));
  }
  return ctx.printString(value);
}
export function pad2(value) {
  return String(value).padStart(2, '0');
}
export function formatDate(ms) {
  const date = new Date(ms);
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}
export function formatTime(seconds) {
  const total = ((Math.floor(seconds) % 86400) + 86400) % 86400;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(secs)}`;
}
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function base64Encode(text) {
  const bytes = new TextEncoder().encode(text);
  let result = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const b = bytes[index + 1];
    const c = bytes[index + 2];
    result += BASE64_ALPHABET[a >> 2];
    result += BASE64_ALPHABET[((a & 3) << 4) | ((b ?? 0) >> 4)];
    result += b === undefined ? '=' : BASE64_ALPHABET[((b & 15) << 2) | ((c ?? 0) >> 6)];
    result += c === undefined ? '=' : BASE64_ALPHABET[c & 63];
  }
  return result;
}
export function base64Decode(text) {
  const clean = String(text).replace(/\s+/g, '');
  const bytes = [];
  for (let index = 0; index < clean.length; index += 4) {
    const values = [...clean.slice(index, index + 4)].map((char) => (
      char === '=' ? 0 : BASE64_ALPHABET.indexOf(char)
    ));
    if (values.some((value) => value < 0)) {
      throw new ArgumentError('Invalid Base64 input');
    }
    bytes.push((values[0] << 2) | (values[1] >> 4));
    if (clean[index + 2] !== '=') bytes.push(((values[1] & 15) << 4) | (values[2] >> 2));
    if (clean[index + 3] !== '=') bytes.push(((values[2] & 3) << 6) | values[3]);
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}
export function crc32(text) {
  let crc = 0xffffffff;
  const bytes = new TextEncoder().encode(text);
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function determinant(rows) {
  const size = rows.length;
  if (size === 0) return 1;
  if (size === 1) return rows[0][0];
  if (size === 2) return rows[0][0] * rows[1][1] - rows[0][1] * rows[1][0];
  let total = 0;
  for (let column = 0; column < size; column += 1) {
    const minor = rows.slice(1).map((row) => row.filter((_, index) => index !== column));
    total += ((column % 2 === 0) ? 1 : -1) * rows[0][column] * determinant(minor);
  }
  return total;
}
export function makeNative(ctx, className, native) {
  const instance = basicNew(ctx.system, className);
  instance.native = native;
  return instance;
}
export function arithmeticValue(ctx, left, right, selector) {
  return ctx.send(left, selector, [right]);
}
export function registerMoreStdlib(system) {
  defineMoreClasses(system);
  installPrimitive(system, 'Stream', 'next', (ctx, self, args) => {
    return ctx.send(self, 'subclassResponsibility', []);
  });
  installPrimitive(system, 'Stream', 'nextPut:', (ctx, self, args) => {
    return ctx.send(self, 'subclassResponsibility', []);
  });
  installPrimitive(system, 'Stream', 'atEnd', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Stream', 'contents', (ctx, self, args) => {
    return '';
  });
  installPrimitive(system, 'Stream', 'reset', (ctx, self, args) => {
    return self;
  });
  installPrimitive(system, 'Stream', 'position', (ctx, self, args) => {
    return 0;
  });
  installPrimitive(system, 'ReadStream', 'on:', (ctx, self, args) => {
    const stream = makeNative(ctx, 'ReadStream', { collection: typeof args[0] === 'string' ? [...args[0]].map((char) => characterFor(char)) : collectionItems(ctx, args[0]), index: 0, isString: typeof args[0] === 'string' });
    return stream;
  }, true);
  installPrimitive(system, 'ReadStream', 'next', (ctx, self, args) => {
    if (self.native.index >= self.native.collection.length) return null;
    const value = self.native.collection[self.native.index];
    self.native.index += 1;
    return value;
  });
  installPrimitive(system, 'ReadStream', 'peek', (ctx, self, args) => {
    if (self.native.index >= self.native.collection.length) return null;
    return self.native.collection[self.native.index];
  });
  installPrimitive(system, 'ReadStream', 'atEnd', (ctx, self, args) => {
    return self.native.index >= self.native.collection.length;
  });
  installPrimitive(system, 'ReadStream', 'position', (ctx, self, args) => {
    return self.native.index;
  });
  installPrimitive(system, 'ReadStream', 'reset', (ctx, self, args) => {
    self.native.index = 0;
    return self;
  });
  installPrimitive(system, 'ReadStream', 'contents', (ctx, self, args) => {
    if (self.native.isString) return self.native.collection.map((char) => char.char).join('');
    return [...self.native.collection];
  });
  installPrimitive(system, 'ReadStream', 'upToEnd', (ctx, self, args) => {
    const rest = self.native.collection.slice(self.native.index);
    self.native.index = self.native.collection.length;
    if (self.native.isString) return rest.map((char) => char.char).join('');
    return rest;
  });
  installPrimitive(system, 'ReadStream', 'next:', (ctx, self, args) => {
    const count = requireInteger(args[0], 'next:');
    const result = self.native.collection.slice(self.native.index, self.native.index + count);
    self.native.index += result.length;
    if (self.native.isString) return result.map((char) => char.char).join('');
    return result;
  });
  installPrimitive(system, 'ReadStream', 'skip:', (ctx, self, args) => {
    const count = requireInteger(args[0], 'skip:');
    self.native.index = Math.min(self.native.collection.length, Math.max(0, self.native.index + count));
    return self;
  });
  installPrimitive(system, 'ReadStream', 'upTo:', (ctx, self, args) => {
    const result = [];
    while (self.native.index < self.native.collection.length) { const value = self.native.collection[self.native.index]; self.native.index += 1; if (ctx.equals(value, args[0])) break; result.push(value); }
    if (self.native.isString) return result.map((char) => char.char).join('');
    return result;
  });
  installPrimitive(system, 'WriteStream', 'on:', (ctx, self, args) => {
    return makeNative(ctx, 'WriteStream', { items: [] });
  }, true);
  installPrimitive(system, 'WriteStream', 'nextPut:', (ctx, self, args) => {
    self.native.items.push(args[0]);
    return args[0];
  });
  installPrimitive(system, 'WriteStream', 'nextPutAll:', (ctx, self, args) => {
    if (typeof args[0] === 'string') { for (const char of args[0]) self.native.items.push(characterFor(char)); } else { for (const item of collectionItems(ctx, args[0])) self.native.items.push(item); }
    return args[0];
  });
  installPrimitive(system, 'WriteStream', 'contents', (ctx, self, args) => {
    if (self.native.items.every((item) => item instanceof STCharacter)) return self.native.items.map((item) => item.char).join('');
    return [...self.native.items];
  });
  installPrimitive(system, 'WriteStream', 'cr', (ctx, self, args) => {
    self.native.items.push(characterFor('\n'));
    return self;
  });
  installPrimitive(system, 'WriteStream', 'tab', (ctx, self, args) => {
    self.native.items.push(characterFor('\t'));
    return self;
  });
  installPrimitive(system, 'WriteStream', 'space', (ctx, self, args) => {
    self.native.items.push(characterFor(' '));
    return self;
  });
  installPrimitive(system, 'WriteStream', 'print:', (ctx, self, args) => {
    return ctx.send(self, 'nextPutAll:', [ctx.printString(args[0])]);
  });
  installPrimitive(system, 'WriteStream', 'show:', (ctx, self, args) => {
    return ctx.send(self, 'nextPutAll:', [ctx.send(args[0], 'displayString', [])]);
  });
  installPrimitive(system, 'WriteStream', 'reset', (ctx, self, args) => {
    self.native.items = [];
    return self;
  });
  installPrimitive(system, 'WriteStream', 'position', (ctx, self, args) => {
    return self.native.items.length;
  });
  installPrimitive(system, 'Random', 'seed:', (ctx, self, args) => {
    return makeNative(ctx, 'Random', { state: requireInteger(args[0], 'seed:') & 0x7fffffff });
  }, true);
  installPrimitive(system, 'Random', 'next', (ctx, self, args) => {
    self.native.state = (self.native.state * 1103515245 + 12345) & 0x7fffffff;
    return self.native.state / 0x80000000;
  });
  installPrimitive(system, 'Random', 'nextInt:', (ctx, self, args) => {
    const limit = requireInteger(args[0], 'nextInt:');
    if (limit <= 0) throw new ArgumentError('nextInt: limit must be positive');
    return Math.floor(ctx.send(self, 'next', []) * limit) + 1;
  });
  installPrimitive(system, 'Random', 'nextBetween:and:', (ctx, self, args) => {
    const low = requireInteger(args[0], 'nextBetween:and:');
    const high = requireInteger(args[1], 'nextBetween:and:');
    return low + Math.floor(ctx.send(self, 'next', []) * (high - low + 1));
  });
  installPrimitive(system, 'Random', 'boolean', (ctx, self, args) => {
    return ctx.send(self, 'next', []) < 0.5;
  });
  installPrimitive(system, 'Random', 'choice:', (ctx, self, args) => {
    const items = collectionItems(ctx, args[0]);
    if (items.length === 0) signalWith(ctx, 'Error', 'choice: from an empty collection');
    return items[Math.floor(ctx.send(self, 'next', []) * items.length)];
  });
  installPrimitive(system, 'Random', 'shuffle:', (ctx, self, args) => {
    const items = collectionItems(ctx, args[0]);
    for (let index = items.length - 1; index > 0; index -= 1) { const other = Math.floor(ctx.send(self, 'next', []) * (index + 1)); const temp = items[index]; items[index] = items[other]; items[other] = temp; }
    return items;
  });
  installPrimitive(system, 'Date', 'today', (ctx, self, args) => {
    const now = new Date();
    return makeNative(ctx, 'Date', Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }, true);
  installPrimitive(system, 'Date', 'now', (ctx, self, args) => {
    return makeNative(ctx, 'Date', Date.now());
  }, true);
  installPrimitive(system, 'Date', 'year:month:day:', (ctx, self, args) => {
    return makeNative(ctx, 'Date', Date.UTC(requireInteger(args[0], 'year:'), requireInteger(args[1], 'month:') - 1, requireInteger(args[2], 'day:')));
  }, true);
  installPrimitive(system, 'Date', 'fromString:', (ctx, self, args) => {
    const ms = Date.parse(requireString(args[0], 'fromString:'));
    if (Number.isNaN(ms)) signalWith(ctx, 'Error', 'Cannot parse date');
    return makeNative(ctx, 'Date', ms);
  }, true);
  installPrimitive(system, 'Date', 'year', (ctx, self, args) => {
    return new Date(self.native).getUTCFullYear();
  });
  installPrimitive(system, 'Date', 'month', (ctx, self, args) => {
    return new Date(self.native).getUTCMonth() + 1;
  });
  installPrimitive(system, 'Date', 'day', (ctx, self, args) => {
    return new Date(self.native).getUTCDate();
  });
  installPrimitive(system, 'Date', 'weekday', (ctx, self, args) => {
    return new Date(self.native).getUTCDay() + 1;
  });
  installPrimitive(system, 'Date', 'addDays:', (ctx, self, args) => {
    return makeNative(ctx, 'Date', self.native + requireInteger(args[0], 'addDays:') * 86400000);
  });
  installPrimitive(system, 'Date', 'subtractDate:', (ctx, self, args) => {
    return Math.round((self.native - args[0].native) / 86400000);
  });
  installPrimitive(system, 'Date', '<', (ctx, self, args) => {
    return self.native < args[0].native;
  });
  installPrimitive(system, 'Date', '=', (ctx, self, args) => {
    return args[0] instanceof STObject && args[0].klass.name === 'Date' && self.native === args[0].native;
  });
  installPrimitive(system, 'Date', 'hash', (ctx, self, args) => {
    return hashString(`date:${self.native}`);
  });
  installPrimitive(system, 'Date', 'printString', (ctx, self, args) => {
    return formatDate(self.native);
  });
  installPrimitive(system, 'Date', 'displayString', (ctx, self, args) => {
    return formatDate(self.native);
  });
  installPrimitive(system, 'Time', 'now', (ctx, self, args) => {
    const now = new Date();
    return makeNative(ctx, 'Time', now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds());
  }, true);
  installPrimitive(system, 'Time', 'hour:minute:second:', (ctx, self, args) => {
    return makeNative(ctx, 'Time', requireInteger(args[0], 'hour:') * 3600 + requireInteger(args[1], 'minute:') * 60 + requireInteger(args[2], 'second:'));
  }, true);
  installPrimitive(system, 'Time', 'hours', (ctx, self, args) => {
    return Math.floor(self.native / 3600) % 24;
  });
  installPrimitive(system, 'Time', 'minutes', (ctx, self, args) => {
    return Math.floor(self.native / 60) % 60;
  });
  installPrimitive(system, 'Time', 'seconds', (ctx, self, args) => {
    return Math.floor(self.native) % 60;
  });
  installPrimitive(system, 'Time', 'addSeconds:', (ctx, self, args) => {
    return makeNative(ctx, 'Time', self.native + requireInteger(args[0], 'addSeconds:'));
  });
  installPrimitive(system, 'Time', '<', (ctx, self, args) => {
    return self.native < args[0].native;
  });
  installPrimitive(system, 'Time', '=', (ctx, self, args) => {
    return args[0] instanceof STObject && args[0].klass.name === 'Time' && self.native === args[0].native;
  });
  installPrimitive(system, 'Time', 'printString', (ctx, self, args) => {
    return formatTime(self.native);
  });
  installPrimitive(system, 'Duration', 'seconds:', (ctx, self, args) => {
    return makeNative(ctx, 'Duration', requireNumber(args[0], 'seconds:'));
  }, true);
  installPrimitive(system, 'Duration', 'minutes:', (ctx, self, args) => {
    return makeNative(ctx, 'Duration', requireNumber(args[0], 'minutes:') * 60);
  }, true);
  installPrimitive(system, 'Duration', 'hours:', (ctx, self, args) => {
    return makeNative(ctx, 'Duration', requireNumber(args[0], 'hours:') * 3600);
  }, true);
  installPrimitive(system, 'Duration', 'days:', (ctx, self, args) => {
    return makeNative(ctx, 'Duration', requireNumber(args[0], 'days:') * 86400);
  }, true);
  installPrimitive(system, 'Duration', 'asSeconds', (ctx, self, args) => {
    return self.native;
  });
  installPrimitive(system, 'Duration', 'asMinutes', (ctx, self, args) => {
    return self.native / 60;
  });
  installPrimitive(system, 'Duration', 'asHours', (ctx, self, args) => {
    return self.native / 3600;
  });
  installPrimitive(system, 'Duration', 'asDays', (ctx, self, args) => {
    return self.native / 86400;
  });
  installPrimitive(system, 'Duration', '+', (ctx, self, args) => {
    return makeNative(ctx, 'Duration', self.native + args[0].native);
  });
  installPrimitive(system, 'Duration', '-', (ctx, self, args) => {
    return makeNative(ctx, 'Duration', self.native - args[0].native);
  });
  installPrimitive(system, 'Duration', '<', (ctx, self, args) => {
    return self.native < args[0].native;
  });
  installPrimitive(system, 'Duration', '=', (ctx, self, args) => {
    return args[0] instanceof STObject && args[0].klass.name === 'Duration' && self.native === args[0].native;
  });
  installPrimitive(system, 'Duration', 'printString', (ctx, self, args) => {
    return `${self.native} seconds`;
  });
  installPrimitive(system, 'Stack', 'push:', (ctx, self, args) => {
    self.native.items.push(args[0]);
    return args[0];
  });
  installPrimitive(system, 'Stack', 'pop', (ctx, self, args) => {
    if (self.native.items.length === 0) signalWith(ctx, 'Error', 'pop from an empty Stack');
    return self.native.items.pop();
  });
  installPrimitive(system, 'Stack', 'top', (ctx, self, args) => {
    if (self.native.items.length === 0) signalWith(ctx, 'Error', 'top of an empty Stack');
    return self.native.items[self.native.items.length - 1];
  });
  installPrimitive(system, 'Stack', 'peek', (ctx, self, args) => {
    return ctx.send(self, 'top', []);
  });
  installPrimitive(system, 'Queue', 'enqueue:', (ctx, self, args) => {
    self.native.items.push(args[0]);
    return args[0];
  });
  installPrimitive(system, 'Queue', 'dequeue', (ctx, self, args) => {
    if (self.native.items.length === 0) signalWith(ctx, 'Error', 'dequeue from an empty Queue');
    return self.native.items.shift();
  });
  installPrimitive(system, 'Queue', 'front', (ctx, self, args) => {
    if (self.native.items.length === 0) signalWith(ctx, 'Error', 'front of an empty Queue');
    return self.native.items[0];
  });
  installPrimitive(system, 'LinkedList', 'size', (ctx, self, args) => {
    return self.native.items.length;
  });
  installPrimitive(system, 'LinkedList', 'do:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'do:');
    for (const item of [...self.native.items]) ctx.callBlock(block, [item]);
    return self;
  });
  installPrimitive(system, 'LinkedList', 'add:', (ctx, self, args) => {
    self.native.items.push(args[0]);
    return args[0];
  });
  installPrimitive(system, 'LinkedList', 'addFirst:', (ctx, self, args) => {
    self.native.items.unshift(args[0]);
    return args[0];
  });
  installPrimitive(system, 'LinkedList', 'removeFirst', (ctx, self, args) => {
    if (self.native.items.length === 0) signalWith(ctx, 'Error', 'removeFirst of an empty LinkedList');
    return self.native.items.shift();
  });
  installPrimitive(system, 'LinkedList', 'first', (ctx, self, args) => {
    if (self.native.items.length === 0) signalWith(ctx, 'Error', 'first of an empty LinkedList');
    return self.native.items[0];
  });
  installPrimitive(system, 'LinkedList', 'last', (ctx, self, args) => {
    if (self.native.items.length === 0) signalWith(ctx, 'Error', 'last of an empty LinkedList');
    return self.native.items[self.native.items.length - 1];
  });
  installPrimitive(system, 'LinkedList', 'at:', (ctx, self, args) => {
    const index = requireInteger(args[0], 'at:');
    if (index < 1 || index > self.native.items.length) signalWith(ctx, 'IndexOutOfBounds', 'LinkedList index out of bounds');
    return self.native.items[index - 1];
  });
  installPrimitive(system, 'Matrix', 'rows:', (ctx, self, args) => {
    const rows = collectionItems(ctx, args[0]).map((row) => collectionItems(ctx, row));
    return makeNative(ctx, 'Matrix', { rows });
  }, true);
  installPrimitive(system, 'Matrix', 'identity:', (ctx, self, args) => {
    const size = requireInteger(args[0], 'identity:');
    const rows = Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, column) => (row === column ? 1 : 0)));
    return makeNative(ctx, 'Matrix', { rows });
  }, true);
  installPrimitive(system, 'Matrix', 'rowCount', (ctx, self, args) => {
    return self.native.rows.length;
  });
  installPrimitive(system, 'Matrix', 'columnCount', (ctx, self, args) => {
    return self.native.rows.length ? self.native.rows[0].length : 0;
  });
  installPrimitive(system, 'Matrix', 'rows', (ctx, self, args) => {
    return self.native.rows.map((row) => [...row]);
  });
  installPrimitive(system, 'Matrix', 'at:at:', (ctx, self, args) => {
    const row = requireInteger(args[0], 'at:at:');
    const column = requireInteger(args[1], 'at:at:');
    return self.native.rows[row - 1][column - 1];
  });
  installPrimitive(system, 'Matrix', 'at:at:put:', (ctx, self, args) => {
    const row = requireInteger(args[0], 'at:at:put:');
    const column = requireInteger(args[1], 'at:at:put:');
    self.native.rows[row - 1][column - 1] = args[2];
    return args[2];
  });
  installPrimitive(system, 'Matrix', 'transpose', (ctx, self, args) => {
    const rows = self.native.rows[0].map((_, column) => self.native.rows.map((row) => row[column]));
    return makeNative(ctx, 'Matrix', { rows });
  });
  installPrimitive(system, 'Matrix', '+', (ctx, self, args) => {
    const rows = self.native.rows.map((row, rowIndex) => row.map((value, columnIndex) => arithmeticValue(ctx, value, args[0].native.rows[rowIndex][columnIndex], '+')));
    return makeNative(ctx, 'Matrix', { rows });
  });
  installPrimitive(system, 'Matrix', '*', (ctx, self, args) => {
    const other = args[0].native.rows;
    const rows = self.native.rows.map((row) => other[0].map((_, column) => row.reduce((total, value, index) => total + value * other[index][column], 0)));
    return makeNative(ctx, 'Matrix', { rows });
  });
  installPrimitive(system, 'Matrix', 'determinant', (ctx, self, args) => {
    return determinant(self.native.rows);
  });
  installPrimitive(system, 'Matrix', 'sum', (ctx, self, args) => {
    return self.native.rows.flat().reduce((total, value) => total + value, 0);
  });
  installPrimitive(system, 'Matrix', 'map:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'map:');
    const rows = self.native.rows.map((row) => row.map((value) => ctx.callBlock(block, [value])));
    return makeNative(ctx, 'Matrix', { rows });
  });
  installPrimitive(system, 'Matrix', 'printString', (ctx, self, args) => {
    return `a Matrix(${self.native.rows.map((row) => row.join(' ')).join(' | ')})`;
  });
  installPrimitive(system, 'Regex', 'compile:', (ctx, self, args) => {
    return makeNative(ctx, 'Regex', { source: requireString(args[0], 'compile:'), flags: '' });
  }, true);
  installPrimitive(system, 'Regex', 'compile:flags:', (ctx, self, args) => {
    return makeNative(ctx, 'Regex', { source: requireString(args[0], 'compile:'), flags: requireString(args[1], 'flags:') });
  }, true);
  installPrimitive(system, 'Regex', 'source', (ctx, self, args) => {
    return self.native.source;
  });
  installPrimitive(system, 'Regex', 'matches:', (ctx, self, args) => {
    return new RegExp(self.native.source, self.native.flags).test(requireString(args[0], 'matches:'));
  });
  installPrimitive(system, 'Regex', 'match:', (ctx, self, args) => {
    const found = requireString(args[0], 'match:').match(new RegExp(self.native.source, self.native.flags));
    return found ? found[0] : null;
  });
  installPrimitive(system, 'Regex', 'findAll:', (ctx, self, args) => {
    const flags = self.native.flags.includes('g') ? self.native.flags : `${self.native.flags}g`;
    return [...requireString(args[0], 'findAll:').matchAll(new RegExp(self.native.source, flags))].map((found) => found[0]);
  });
  installPrimitive(system, 'Regex', 'replace:with:', (ctx, self, args) => {
    const flags = self.native.flags.includes('g') ? self.native.flags : `${self.native.flags}g`;
    return requireString(args[0], 'replace:with:').replace(new RegExp(self.native.source, flags), requireString(args[1], 'replace:with:'));
  });
  installPrimitive(system, 'Regex', 'split:', (ctx, self, args) => {
    return requireString(args[0], 'split:').split(new RegExp(self.native.source, self.native.flags));
  });
  installPrimitive(system, 'Json', 'parse:', (ctx, self, args) => {
    try { return jsonToSmalltalk(ctx, JSON.parse(requireString(args[0], 'parse:'))); } catch (error) { signalWith(ctx, 'Error', `Invalid JSON: ${error.message}`); }
  }, true);
  installPrimitive(system, 'Json', 'stringify:', (ctx, self, args) => {
    return JSON.stringify(smalltalkToJson(ctx, args[0]));
  }, true);
  installPrimitive(system, 'Json', 'prettyPrint:', (ctx, self, args) => {
    return JSON.stringify(smalltalkToJson(ctx, args[0]), null, 2);
  }, true);
  installPrimitive(system, 'Hash', 'fnv:', (ctx, self, args) => {
    let hash = 2166136261;
    for (const char of requireString(args[0], 'fnv:')) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619); }
    return hash >>> 0;
  }, true);
  installPrimitive(system, 'Hash', 'djb2:', (ctx, self, args) => {
    return hashString(requireString(args[0], 'djb2:'));
  }, true);
  installPrimitive(system, 'Hash', 'crc32:', (ctx, self, args) => {
    return crc32(requireString(args[0], 'crc32:'));
  }, true);
  installPrimitive(system, 'Hash', 'of:', (ctx, self, args) => {
    return hashString(hashKeyOf(args[0]));
  }, true);
  installPrimitive(system, 'Base64', 'encode:', (ctx, self, args) => {
    return base64Encode(requireString(args[0], 'encode:'));
  }, true);
  installPrimitive(system, 'Base64', 'decode:', (ctx, self, args) => {
    return base64Decode(requireString(args[0], 'decode:'));
  }, true);
  installPrimitive(system, 'Url', 'encode:', (ctx, self, args) => {
    return encodeURIComponent(requireString(args[0], 'encode:'));
  }, true);
  installPrimitive(system, 'Url', 'decode:', (ctx, self, args) => {
    return decodeURIComponent(requireString(args[0], 'decode:'));
  }, true);
  installPrimitive(system, 'Url', 'parseQuery:', (ctx, self, args) => {
    const text = requireString(args[0], 'parseQuery:').replace(/^\?/, '');
    const entries = text.length ? text.split('&').map((pair) => { const parts = pair.split('='); return [decodeURIComponent(parts[0]), decodeURIComponent(parts[1] ?? '')]; }) : [];
    return makeDictionary(ctx, entries);
  }, true);
  installPrimitive(system, 'Counter', 'initialize', (ctx, self, args) => {
    self.setSlot('value', 0);
    return self;
  });
  installPrimitive(system, 'Counter', 'value', (ctx, self, args) => {
    return self.slot('value') ?? 0;
  });
  installPrimitive(system, 'Counter', 'count', (ctx, self, args) => {
    return self.slot('value') ?? 0;
  });
  installPrimitive(system, 'Counter', 'increment', (ctx, self, args) => {
    self.setSlot('value', (self.slot('value') ?? 0) + 1);
    return self.slot('value');
  });
  installPrimitive(system, 'Counter', 'incrementBy:', (ctx, self, args) => {
    self.setSlot('value', (self.slot('value') ?? 0) + requireInteger(args[0], 'incrementBy:'));
    return self.slot('value');
  });
  installPrimitive(system, 'Counter', 'decrement', (ctx, self, args) => {
    self.setSlot('value', (self.slot('value') ?? 0) - 1);
    return self.slot('value');
  });
  installPrimitive(system, 'Counter', 'reset', (ctx, self, args) => {
    self.setSlot('value', 0);
    return self;
  });
  installPrimitive(system, 'Counter', 'printString', (ctx, self, args) => {
    return `a Counter(${self.slot('value') ?? 0})`;
  });
  installPrimitive(system, 'Stopwatch', 'initialize', (ctx, self, args) => {
    self.native = { start: null, elapsed: 0, running: false }
    return self;
  });
  installPrimitive(system, 'Stopwatch', 'start', (ctx, self, args) => {
    if (!self.native) self.native = { start: null, elapsed: 0, running: false }
    self.native.start = Date.now();
    self.native.running = true;
    return self;
  });
  installPrimitive(system, 'Stopwatch', 'stop', (ctx, self, args) => {
    if (self.native && self.native.running) { self.native.elapsed += Date.now() - self.native.start; self.native.running = false; }
    return self;
  });
  installPrimitive(system, 'Stopwatch', 'elapsed', (ctx, self, args) => {
    if (!self.native) return 0;
    return self.native.elapsed + (self.native.running ? Date.now() - self.native.start : 0);
  });
  installPrimitive(system, 'Stopwatch', 'isRunning', (ctx, self, args) => {
    return Boolean(self.native && self.native.running);
  });
  installPrimitive(system, 'Stopwatch', 'reset', (ctx, self, args) => {
    self.native = { start: null, elapsed: 0, running: false }
    return self;
  });
  installPrimitive(system, 'IdentitySet', 'add:', (ctx, self, args) => {
    self.native.map.set(`id:${identityOf(args[0])}`, args[0]);
    return args[0];
  });
  installPrimitive(system, 'IdentitySet', 'includes:', (ctx, self, args) => {
    return self.native.map.has(`id:${identityOf(args[0])}`);
  });
  installPrimitive(system, 'IdentitySet', 'remove:ifAbsent:', (ctx, self, args) => {
    const key = `id:${identityOf(args[0])}`;
    if (!self.native.map.has(key)) return ctx.callBlock(requireBlock(args[1], 'remove:ifAbsent:'), []);
    const value = self.native.map.get(key);
    self.native.map.delete(key);
    return value;
  });
  installPrimitive(system, 'IdentityDictionary', 'at:put:', (ctx, self, args) => {
    self.native.map.set(`id:${identityOf(args[0])}`, { key: args[0], value: args[1] });
    return args[1];
  });
  installPrimitive(system, 'IdentityDictionary', 'at:', (ctx, self, args) => {
    const entry = self.native.map.get(`id:${identityOf(args[0])}`);
    if (!entry) signalWith(ctx, 'Error', 'Key not found');
    return entry.value;
  });
  installPrimitive(system, 'IdentityDictionary', 'at:ifAbsent:', (ctx, self, args) => {
    const entry = self.native.map.get(`id:${identityOf(args[0])}`);
    if (!entry) return ctx.callBlock(requireBlock(args[1], 'at:ifAbsent:'), []);
    return entry.value;
  });
  installPrimitive(system, 'IdentityDictionary', 'includesKey:', (ctx, self, args) => {
    return self.native.map.has(`id:${identityOf(args[0])}`);
  });
  installPrimitive(system, 'SortedSet', 'do:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'do:');
    for (const item of sortItems(ctx, [...self.native.map.values()])) ctx.callBlock(block, [item]);
    return self;
  });
  installPrimitive(system, 'SortedSet', 'asArray', (ctx, self, args) => {
    return sortItems(ctx, [...self.native.map.values()]);
  });
  installPrimitive(system, 'UUID', 'new', (ctx, self, args) => {
    const hex = (count) => Array.from({ length: count }, () => Math.floor(ctx.system.nextRandom() * 16).toString(16)).join('');
    const uuid = basicNew(ctx.system, 'UUID');
    uuid.setSlot('value', `${hex(8)}-${hex(4)}-4${hex(3)}-${hex(4)}-${hex(12)}`);
    return uuid;
  }, true);
  installPrimitive(system, 'UUID', 'fromString:', (ctx, self, args) => {
    const uuid = basicNew(ctx.system, 'UUID');
    uuid.setSlot('value', requireString(args[0], 'fromString:'));
    return uuid;
  }, true);
  installPrimitive(system, 'UUID', 'value', (ctx, self, args) => {
    return self.slot('value');
  });
  installPrimitive(system, 'UUID', 'printString', (ctx, self, args) => {
    return self.slot('value');
  });
  installPrimitive(system, 'UUID', '=', (ctx, self, args) => {
    return args[0] instanceof STObject && args[0].klass.name === 'UUID' && self.slot('value') === args[0].slot('value');
  });
  stMethod(system, 'Stack', `pushAll: aCollection aCollection do: [:each | self push: each]. ^self`);
  stMethod(system, 'Queue', `enqueueAll: aCollection aCollection do: [:each | self enqueue: each]. ^self`);
  stMethod(system, 'Date', `isLeapYear | year | year := self year. ^((year \\\\ 4) = 0) and: [((year \\\\ 100) ~= 0) or: [(year \\\\ 400) = 0]]`);
  return system;
}
