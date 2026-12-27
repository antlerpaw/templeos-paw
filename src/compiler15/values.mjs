import { ArgumentError } from './errors.mjs';
let nextIdentity = 1;
export function nextIdentityHash() {
  const value = nextIdentity;
  nextIdentity += 1;
  return value;
}
export class STSymbol {
  constructor(name) {
    this.name = name;
    this.identity = nextIdentityHash();
    Object.freeze(this);
  }
  get arity() {
    if (!this.name.includes(':')) {
      return 0;
    }
    return this.name.split(':').filter((part) => part.length > 0).length;
  }
  get isKeyword() {
    return this.name.endsWith(':');
  }
  get isBinary() {
    return /^[+\-*/\\~<>=@%&|?,!]+$/.test(this.name);
  }
  get isUnary() {
    return !this.isKeyword && !this.isBinary;
  }
  keywords() {
    if (!this.isKeyword) {
      return [];
    }
    return this.name.split(':').filter(Boolean).map((part) => `${part}:`);
  }
  toString() {
    return `#${this.name}`;
  }
}
const symbolPool = new Map();
export function internSymbol(name) {
  const key = String(name);
  let symbol = symbolPool.get(key);
  if (!symbol) {
    symbol = new STSymbol(key);
    symbolPool.set(key, symbol);
  }
  return symbol;
}
export function symbolPoolSize() {
  return symbolPool.size;
}
export function allInternedSymbols() {
  return [...symbolPool.values()].sort((a, b) => a.name.localeCompare(b.name));
}
export class STCharacter {
  constructor(char) {
    const text = String(char);
    if ([...text].length !== 1) {
      throw new ArgumentError(`Character must be exactly one code point, got ${JSON.stringify(text)}`);
    }
    this.char = text;
    this.codePoint = text.codePointAt(0);
    Object.freeze(this);
  }
  get isDigit() {
    return this.char >= '0' && this.char <= '9';
  }
  get isLetter() {
    return /^\p{L}$/u.test(this.char);
  }
  get isVowel() {
    return 'aeiouAEIOU'.includes(this.char);
  }
  get isWhitespace() {
    return /\s/.test(this.char);
  }
  get isUppercase() {
    return this.char === this.char.toUpperCase() && this.char !== this.char.toLowerCase();
  }
  get isLowercase() {
    return this.char === this.char.toLowerCase() && this.char !== this.char.toUpperCase();
  }
  uppercase() {
    return new STCharacter(this.char.toUpperCase());
  }
  lowercase() {
    return new STCharacter(this.char.toLowerCase());
  }
  toString() {
    return `$${this.char}`;
  }
}
const characterPool = new Map();
export function characterFor(char) {
  const key = String(char);
  let character = characterPool.get(key);
  if (!character) {
    character = new STCharacter(key);
    characterPool.set(key, character);
  }
  return character;
}
export function characterFromCodePoint(codePoint) {
  if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) {
    throw new ArgumentError(`Invalid code point: ${codePoint}`);
  }
  return characterFor(String.fromCodePoint(codePoint));
}
export function greatestCommonDivisor(a, b) {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const remainder = x % y;
    x = y;
    y = remainder;
  }
  return x;
}
export function leastCommonMultiple(a, b) {
  if (a === 0 || b === 0) {
    return 0;
  }
  return Math.abs((a / greatestCommonDivisor(a, b)) * b);
}
export class STFraction {
  constructor(numerator, denominator) {
    if (!Number.isInteger(numerator) || !Number.isInteger(denominator)) {
      throw new ArgumentError('Fraction numerator and denominator must be integers');
    }
    if (denominator === 0) {
      throw new ArgumentError('Fraction denominator must not be zero');
    }
    let num = numerator;
    let den = denominator;
    if (den < 0) {
      num = -num;
      den = -den;
    }
    const divisor = greatestCommonDivisor(num, den) || 1;
    this.numerator = num / divisor;
    this.denominator = den / divisor;
    Object.freeze(this);
  }
  static create(numerator, denominator) {
    const fraction = new STFraction(numerator, denominator);
    if (fraction.denominator === 1) {
      return fraction.numerator;
    }
    return fraction;
  }
  toNumber() {
    return this.numerator / this.denominator;
  }
  negated() {
    return STFraction.create(-this.numerator, this.denominator);
  }
  reciprocal() {
    if (this.numerator === 0) {
      throw new ArgumentError('Zero has no reciprocal');
    }
    return STFraction.create(this.denominator, this.numerator);
  }
  add(other) {
    const rhs = fractionFromValue(other);
    return STFraction.create(
      this.numerator * rhs.denominator + rhs.numerator * this.denominator,
      this.denominator * rhs.denominator,
    );
  }
  subtract(other) {
    const rhs = fractionFromValue(other);
    return STFraction.create(
      this.numerator * rhs.denominator - rhs.numerator * this.denominator,
      this.denominator * rhs.denominator,
    );
  }
  multiply(other) {
    const rhs = fractionFromValue(other);
    return STFraction.create(this.numerator * rhs.numerator, this.denominator * rhs.denominator);
  }
  divide(other) {
    const rhs = fractionFromValue(other);
    if (rhs.numerator === 0) {
      throw new ArgumentError('Division by zero');
    }
    return STFraction.create(this.numerator * rhs.denominator, this.denominator * rhs.numerator);
  }
  compare(other) {
    const rhs = fractionFromValue(other);
    const left = this.numerator * rhs.denominator;
    const right = rhs.numerator * this.denominator;
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
  }
  equals(other) {
    return other instanceof STFraction
      && this.numerator === other.numerator
      && this.denominator === other.denominator;
  }
  floor() {
    return Math.floor(this.numerator / this.denominator);
  }
  ceiling() {
    return Math.ceil(this.numerator / this.denominator);
  }
  truncated() {
    return Math.trunc(this.numerator / this.denominator);
  }
  rounded() {
    return Math.round(this.numerator / this.denominator);
  }
  toString() {
    return `${this.numerator}/${this.denominator}`;
  }
}
export function fractionFromValue(value) {
  if (value instanceof STFraction) {
    return value;
  }
  if (Number.isInteger(value)) {
    return new STFraction(value, 1);
  }
  throw new ArgumentError(`Cannot convert ${describeValue(value)} to a Fraction`);
}
export class STObject {
  constructor(klass, native = null) {
    this.klass = klass;
    this.slots = new Map();
    this.native = native;
    this.identity = nextIdentityHash();
    this.isSTObject = true;
  }
  slot(name) {
    return this.slots.has(name) ? this.slots.get(name) : null;
  }
  setSlot(name, value) {
    this.slots.set(name, value);
    return value;
  }
  hasSlot(name) {
    return this.slots.has(name);
  }
  slotNames() {
    return [...this.slots.keys()];
  }
  toString() {
    return `a ${this.klass ? this.klass.name : 'Object'}`;
  }
}
export class STClass {
  constructor(name) {
    this.name = name;
    this.superclass = null;
    this.instVarNames = [];
    this.classVarNames = [];
    this.classVars = new Map();
    this.methodDict = new Map();
    this.metaclass = null;
    this.isMetaclass = false;
    this.instanceClass = null;
    this.subclasses = new Set();
    this.comment = '';
    this.category = 'PawSmalltalk';
    this.identity = nextIdentityHash();
    this.isSTClass = true;
  }
  get isClass() {
    return true;
  }
  allInstVarNames() {
    const chain = [];
    let current = this;
    while (current) {
      chain.unshift(current);
      current = current.superclass;
    }
    const names = [];
    for (const klass of chain) {
      for (const name of klass.instVarNames) {
        if (!names.includes(name)) {
          names.push(name);
        }
      }
    }
    return names;
  }
  allClassVarNames() {
    const names = [];
    let current = this;
    while (current) {
      for (const name of current.classVarNames) {
        if (!names.includes(name)) {
          names.push(name);
        }
      }
      current = current.superclass;
    }
    return names;
  }
  inheritsFrom(other) {
    let current = this.superclass;
    while (current) {
      if (current === other) {
        return true;
      }
      current = current.superclass;
    }
    return false;
  }
  isKindOfClass(other) {
    return this === other || this.inheritsFrom(other);
  }
  allSuperclasses() {
    const result = [];
    let current = this.superclass;
    while (current) {
      result.push(current);
      current = current.superclass;
    }
    return result;
  }
  allSubclasses() {
    const result = [];
    const queue = [...this.subclasses];
    while (queue.length > 0) {
      const klass = queue.shift();
      result.push(klass);
      queue.push(...klass.subclasses);
    }
    return result;
  }
  selectors() {
    return [...this.methodDict.keys()].sort();
  }
  allSelectors() {
    const seen = new Set();
    let current = this;
    while (current) {
      for (const selector of current.methodDict.keys()) {
        seen.add(selector);
      }
      current = current.superclass;
    }
    return [...seen].sort();
  }
  toString() {
    return this.name;
  }
}
export class STBlock {
  constructor(options) {
    this.params = options.params ?? [];
    this.temps = options.temps ?? [];
    this.body = options.body ?? null;
    this.env = options.env ?? null;
    this.home = options.home ?? null;
    this.definingClass = options.definingClass ?? null;
    this.code = options.code ?? null;
    this.invoke = options.invoke ?? null;
    this.identity = nextIdentityHash();
    this.isSTBlock = true;
  }
  get arity() {
    return this.params.length;
  }
  value(...args) {
    if (!this.invoke) {
      throw new ArgumentError('Block has no executor');
    }
    return this.invoke(args);
  }
  toString() {
    return 'a BlockClosure';
  }
}
export class STMessage {
  constructor(selector, args) {
    this.selector = selector;
    this.args = args;
    this.identity = nextIdentityHash();
  }
}
export function isNil(value) {
  return value === null || value === undefined;
}
export function normalizeNil(value) {
  return value === undefined ? null : value;
}
export function typeNameOf(value) {
  if (value === null || value === undefined) return 'UndefinedObject';
  if (value === true) return 'True';
  if (value === false) return 'False';
  if (typeof value === 'number') return Number.isInteger(value) ? 'Integer' : 'Float';
  if (typeof value === 'string') return 'String';
  if (Array.isArray(value)) return 'Array';
  if (value instanceof STSymbol) return 'Symbol';
  if (value instanceof STCharacter) return 'Character';
  if (value instanceof STFraction) return 'Fraction';
  if (value instanceof STBlock) return 'BlockClosure';
  if (value instanceof STClass) return value.isMetaclass ? 'Metaclass' : 'Class';
  if (value instanceof STObject) return value.klass ? value.klass.name : 'Object';
  return typeof value;
}
export function describeValue(value) {
  if (value === null || value === undefined) return 'nil';
  if (value === true) return 'true';
  if (value === false) return 'false';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return `'${value.replaceAll("'", "''")}'`;
  if (Array.isArray(value)) return `#(${value.map((item) => describeValue(item)).join(' ')})`;
  if (value instanceof STSymbol) return `#${value.name}`;
  if (value instanceof STCharacter) return `$${value.char}`;
  if (value instanceof STFraction) return value.toString();
  if (value instanceof STBlock) return 'a BlockClosure';
  if (value instanceof STClass) return value.name;
  if (value instanceof STObject) {
    const name = value.klass ? value.klass.name : 'Object';
    const article = /^[AEIOU]/.test(name) ? 'an' : 'a';
    return `${article} ${name}`;
  }
  return String(value);
}
export function identityOf(value) {
  if (value && typeof value === 'object' && typeof value.identity === 'number') {
    return value.identity;
  }
  if (Array.isArray(value)) {
    if (!value.__pawIdentity) {
      Object.defineProperty(value, '__pawIdentity', { value: nextIdentityHash(), enumerable: false });
    }
    return value.__pawIdentity;
  }
  return hashString(`${typeNameOf(value)}:${String(value)}`);
}
export function hashString(text) {
  let hash = 5381;
  const str = String(text);
  for (let index = 0; index < str.length; index += 1) {
    hash = ((hash << 5) + hash + str.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}
export function hashKeyOf(value) {
  if (value === null || value === undefined) return 'nil:';
  if (typeof value === 'boolean') return `bool:${value}`;
  if (typeof value === 'number') return `num:${value}`;
  if (typeof value === 'string') return `str:${value}`;
  if (value instanceof STSymbol) return `sym:${value.name}`;
  if (value instanceof STCharacter) return `char:${value.codePoint}`;
  if (value instanceof STFraction) return `frac:${value.numerator}/${value.denominator}`;
  if (Array.isArray(value)) return `arr:${value.map((item) => hashKeyOf(item)).join(',')}`;
  if (value instanceof STObject && value.klass) {
    const name = value.klass.name;
    if (name === 'Point') return `point:${hashKeyOf(value.slot('x'))}@${hashKeyOf(value.slot('y'))}`;
    if (name === 'Rectangle') return `rect:${hashKeyOf(value.slot('origin'))}:${hashKeyOf(value.slot('corner'))}`;
    if (name === 'Complex') return `complex:${hashKeyOf(value.slot('real'))}:${hashKeyOf(value.slot('imaginary'))}`;
    if (name === 'Association') return `assoc:${hashKeyOf(value.slot('key'))}->${hashKeyOf(value.slot('value'))}`;
    if (name === 'Date' || name === 'Time' || name === 'Duration') return `${name}:${value.native}`;
  }
  return `id:${identityOf(value)}`;
}
export function shallowCopyValue(value) {
  if (Array.isArray(value)) {
    return [...value];
  }
  if (value instanceof STObject) {
    const copy = new STObject(value.klass, cloneNative(value.native));
    for (const [key, slotValue] of value.slots) {
      copy.slots.set(key, slotValue);
    }
    return copy;
  }
  return value;
}
export function cloneNative(native) {
  if (native === null || native === undefined) return native;
  if (Array.isArray(native)) return [...native];
  if (native instanceof Map) return new Map(native);
  if (native instanceof Set) return new Set(native);
  if (typeof native === 'object') {
    const copy = {};
    for (const [key, entry] of Object.entries(native)) {
      if (Array.isArray(entry)) copy[key] = [...entry];
      else if (entry instanceof Map) copy[key] = new Map(entry);
      else copy[key] = entry;
    }
    return copy;
  }
  return native;
}
export function deepCopyValue(value, seen = new Map()) {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (value instanceof STSymbol || value instanceof STCharacter || value instanceof STFraction || value instanceof STClass) {
    return value;
  }
  if (seen.has(value)) {
    return seen.get(value);
  }
  if (Array.isArray(value)) {
    const copy = [];
    seen.set(value, copy);
    for (const item of value) {
      copy.push(deepCopyValue(item, seen));
    }
    return copy;
  }
  if (value instanceof STObject) {
    const copy = new STObject(value.klass, cloneNativeDeep(value.native, seen));
    seen.set(value, copy);
    for (const [key, slotValue] of value.slots) {
      copy.slots.set(key, deepCopyValue(slotValue, seen));
    }
    return copy;
  }
  return value;
}
export function cloneNativeDeep(native, seen) {
  if (native === null || native === undefined || typeof native !== 'object') {
    return native;
  }
  if (Array.isArray(native)) {
    return native.map((item) => deepCopyValue(item, seen));
  }
  if (native instanceof Map) {
    const copy = new Map();
    for (const [key, entry] of native) {
      if (entry && typeof entry === 'object' && 'key' in entry && 'value' in entry) {
        copy.set(key, { key: deepCopyValue(entry.key, seen), value: deepCopyValue(entry.value, seen) });
      } else {
        copy.set(key, deepCopyValue(entry, seen));
      }
    }
    return copy;
  }
  const copy = {};
  for (const [key, entry] of Object.entries(native)) {
    copy[key] = deepCopyValue(entry, seen);
  }
  return copy;
}
export function truthiness(value) {
  if (value === true) return true;
  if (value === false) return false;
  throw new ArgumentError(`Expected a Boolean, got ${describeValue(value)}`);
}
export function selectorArity(selector) {
  const text = String(selector);
  if (text.endsWith(':')) {
    return text.split(':').filter(Boolean).length;
  }
  if (/^[+\-*/\\~<>=@%&|?,!]+$/.test(text)) {
    return 1;
  }
  return 0;
}
export function selectorKind(selector) {
  const text = String(selector);
  if (text.endsWith(':')) return 'keyword';
  if (/^[+\-*/\\~<>=@%&|?,!]+$/.test(text)) return 'binary';
  return 'unary';
}
export function isValidIdentifier(name) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(String(name));
}
export function isValidSelector(selector) {
  const text = String(selector);
  if (isValidIdentifier(text)) return true;
  if (/^[+\-*/\\~<>=@%&|?,!]+$/.test(text)) return true;
  if (/^([A-Za-z_][A-Za-z0-9_]*:)+$/.test(text)) return true;
  return false;
}
export function compareValuesBasic(left, right) {
  if (typeof left === 'number' && typeof right === 'number') {
    return left < right ? -1 : left > right ? 1 : 0;
  }
  if (left instanceof STFraction || right instanceof STFraction) {
    const a = left instanceof STFraction ? left : fractionFromValue(left);
    const b = right instanceof STFraction ? right : fractionFromValue(right);
    return a.compare(b);
  }
  if (typeof left === 'string' && typeof right === 'string') {
    return left < right ? -1 : left > right ? 1 : 0;
  }
  if (left instanceof STCharacter && right instanceof STCharacter) {
    return left.codePoint - right.codePoint;
  }
  if (left instanceof STSymbol && right instanceof STSymbol) {
    return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
  }
  throw new ArgumentError(`Cannot compare ${describeValue(left)} with ${describeValue(right)}`);
}
