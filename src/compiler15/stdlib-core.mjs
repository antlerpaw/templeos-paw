import {
  basicNew, classOf, defineClass, dispatchSignal, fixMetaclassHierarchy, installMethod,
  installPrimitive, isKindOf, lookupMethod, makeException, printValue, splitNames,
} from './classes.mjs';
import {
  ArgumentError, HandlerReturnSignal, PassSignal, ResumeSignal, RetrySignal, STSignal,
} from './errors.mjs';
import { parseMethodSource } from './parser.mjs';
import {
  STBlock, STCharacter, STClass, STFraction, STObject, STSymbol, characterFor,
  characterFromCodePoint, deepCopyValue, describeValue, greatestCommonDivisor,
  hashKeyOf, hashString, identityOf, internSymbol, leastCommonMultiple, shallowCopyValue,
} from './values.mjs';
export function stMethod(system, className, source, classSide = false) {
  return installMethod(system, className, parseMethodSource(source), classSide, 'paw-stdlib');
}
export function requireNumber(value, selector) {
  if (typeof value === 'number' || value instanceof STFraction) return value;
  throw new ArgumentError(`Expected a Number, got ${describeValue(value)}`, selector);
}
export function requireInteger(value, selector) {
  if (Number.isInteger(value)) return value;
  throw new ArgumentError(`Expected an Integer, got ${describeValue(value)}`, selector);
}
export function requireString(value, selector) {
  if (typeof value === 'string') return value;
  if (value instanceof STSymbol) return value.name;
  if (value instanceof STCharacter) return value.char;
  throw new ArgumentError(`Expected a String, got ${describeValue(value)}`, selector);
}
export function requireBoolean(value, selector) {
  if (value === true || value === false) return value;
  throw new ArgumentError(`Expected a Boolean, got ${describeValue(value)}`, selector);
}
export function requireBlock(value, selector) {
  if (value instanceof STBlock) return value;
  throw new ArgumentError(`Expected a BlockClosure, got ${describeValue(value)}`, selector);
}
export function numberValue(value) {
  return value instanceof STFraction ? value.toNumber() : value;
}
export function jsBlock(fn, arity = 1) {
  const params = Array.from({ length: arity }, (_, index) => `arg${index + 1}`);
  return new STBlock({ params, invoke: (args) => fn(...args) });
}
export function eachItem(ctx, collection, fn) {
  ctx.send(collection, 'do:', [jsBlock((item) => { fn(item); return null; }, 1)]);
}
export function intervalItems(interval) {
  const { start, stop, step } = interval.native;
  const items = [];
  if (step > 0) {
    for (let value = start; value <= stop; value += step) items.push(value);
  } else if (step < 0) {
    for (let value = start; value >= stop; value += step) items.push(value);
  }
  return items;
}
export function collectionItems(ctx, collection) {
  if (Array.isArray(collection)) return [...collection];
  if (typeof collection === 'string') return [...collection].map((char) => characterFor(char));
  if (collection instanceof STObject && collection.native) {
    if (Array.isArray(collection.native.items)) return [...collection.native.items];
    if (Array.isArray(collection.native.bytes)) return [...collection.native.bytes];
    if (collection.native.map instanceof Map) {
      return [...collection.native.map.values()].map((entry) => (
        entry && typeof entry === 'object' && 'value' in entry && 'key' in entry && !('count' in entry)
          ? entry.value : entry
      ));
    }
    if (typeof collection.native.start === 'number') return intervalItems(collection);
    if (Array.isArray(collection.native.rows)) return collection.native.rows.flat();
  }
  const items = [];
  eachItem(ctx, collection, (item) => items.push(item));
  return items;
}
export function makeOrdered(ctx, items = [], className = 'OrderedCollection') {
  const collection = basicNew(ctx.system, className);
  collection.native = { items: [...items] };
  return collection;
}
export function makeSet(ctx, items = [], className = 'Set') {
  const set = basicNew(ctx.system, className);
  set.native = { map: new Map() };
  for (const item of items) set.native.map.set(hashKeyOf(item), item);
  return set;
}
export function makeBag(ctx, items = []) {
  const bag = basicNew(ctx.system, 'Bag');
  bag.native = { map: new Map() };
  for (const item of items) {
    const key = hashKeyOf(item);
    const entry = bag.native.map.get(key);
    if (entry) entry.count += 1;
    else bag.native.map.set(key, { value: item, count: 1 });
  }
  return bag;
}
export function makeDictionary(ctx, entries = [], className = 'Dictionary') {
  const dictionary = basicNew(ctx.system, className);
  dictionary.native = { map: new Map() };
  for (const [key, value] of entries) dictionary.native.map.set(hashKeyOf(key), { key, value });
  return dictionary;
}
export function makeAssociation(ctx, key, value) {
  const association = basicNew(ctx.system, 'Association');
  association.setSlot('key', key);
  association.setSlot('value', value);
  return association;
}
export function makePoint(ctx, x, y) {
  const point = basicNew(ctx.system, 'Point');
  point.setSlot('x', x);
  point.setSlot('y', y);
  return point;
}
export function makeInterval(ctx, start, stop, step = 1) {
  const interval = basicNew(ctx.system, 'Interval');
  interval.native = { start, stop, step };
  interval.setSlot('start', start);
  interval.setSlot('stop', stop);
  interval.setSlot('step', step);
  return interval;
}
export function speciesResult(ctx, receiver, items) {
  if (Array.isArray(receiver)) return [...items];
  if (typeof receiver === 'string') {
    if (items.every((item) => item instanceof STCharacter)) {
      return items.map((item) => item.char).join('');
    }
    return [...items];
  }
  if (receiver instanceof STObject) {
    const name = receiver.klass.name;
    if (['OrderedCollection', 'Stack', 'Queue', 'LinkedList'].includes(name)) {
      return makeOrdered(ctx, items, name);
    }
    if (name === 'SortedCollection') {
      const copy = basicNew(ctx.system, 'SortedCollection');
      copy.native = { items: [...items], sortBlock: receiver.native.sortBlock };
      return copy;
    }
    if (name === 'Set' || name === 'IdentitySet' || name === 'SortedSet') {
      return makeSet(ctx, items, name);
    }
    if (name === 'Bag') return makeBag(ctx, items);
    if (name === 'ByteArray') {
      const copy = basicNew(ctx.system, 'ByteArray');
      copy.native = { bytes: [...items] };
      return copy;
    }
  }
  return makeOrdered(ctx, items);
}
export function sortItems(ctx, items, sortBlock = null) {
  const copy = [...items];
  copy.sort((left, right) => {
    if (sortBlock) {
      const result = ctx.callBlock(sortBlock, [left, right]);
      if (typeof result === 'number') return result;
      return result === true ? -1 : 1;
    }
    return ctx.compare(left, right);
  });
  return copy;
}
export function checkIndex(index, size, selector) {
  requireInteger(index, selector);
  if (index < 1 || index > size) {
    throw new ArgumentError(`Index ${index} out of bounds 1..${size}`, selector);
  }
  return index - 1;
}
export function throwSignal(exception, system = null) {
  if (system) {
    return dispatchSignal(system, exception);
  }
  throw new STSignal(exception, exception.native?.messageText ?? exception.klass.name);
}
export function signalWith(ctx, className, message) {
  const exception = makeException(ctx.system, className, message);
  return throwSignal(exception, ctx.system);
}
export function arithmetic(ctx, self, other, selector) {
  if (other instanceof STObject && other.klass.name === 'Complex') {
    return ctx.send(other, selector, [self]);
  }
  requireNumber(other, selector);
  if (selector === '/' && numberValue(other) === 0) {
    signalWith(ctx, 'ZeroDivide', 'Division by zero');
  }
  if (self instanceof STFraction || other instanceof STFraction) {
    const left = self instanceof STFraction ? self : new STFraction(self, 1);
    if (typeof other === 'number' && !Number.isInteger(other)) {
      const value = left.toNumber();
      if (selector === '+') return value + other;
      if (selector === '-') return value - other;
      if (selector === '*') return value * other;
      return value / other;
    }
    if (selector === '+') return left.add(other);
    if (selector === '-') return left.subtract(other);
    if (selector === '*') return left.multiply(other);
    return left.divide(other);
  }
  if (selector === '+') return self + other;
  if (selector === '-') return self - other;
  if (selector === '*') return self * other;
  if (Number.isInteger(self) && Number.isInteger(other)) {
    return STFraction.create(self, other);
  }
  return self / other;
}
export function compareNumber(self, other, selector) {
  requireNumber(other, selector);
  if (self instanceof STFraction || other instanceof STFraction) {
    const left = self instanceof STFraction ? self : new STFraction(self, 1);
    if (typeof other === 'number' && !Number.isInteger(other)) {
      const value = left.toNumber();
      return value < other ? -1 : value > other ? 1 : 0;
    }
    return left.compare(other);
  }
  return self < other ? -1 : self > other ? 1 : 0;
}
export function defineCoreClasses(system) {
  const definitions = [
    ['Object', null, [], []], ['Behavior', 'Object', [], []],
    ['Class', 'Behavior', [], []], ['Metaclass', 'Class', [], []],
    ['UndefinedObject', 'Object', [], []], ['Boolean', 'Object', [], []],
    ['True', 'Boolean', [], []], ['False', 'Boolean', [], []],
    ['Magnitude', 'Object', [], []], ['Number', 'Magnitude', [], []],
    ['Integer', 'Number', [], []], ['Float', 'Number', [], []],
    ['Fraction', 'Number', ['numerator', 'denominator'], []],
    ['Character', 'Magnitude', [], []], ['Collection', 'Object', [], []],
    ['SequenceableCollection', 'Collection', [], []],
    ['ArrayedCollection', 'SequenceableCollection', [], []],
    ['String', 'ArrayedCollection', [], []], ['Symbol', 'Object', [], []],
    ['Array', 'ArrayedCollection', [], []], ['ByteArray', 'ArrayedCollection', [], []],
    ['OrderedCollection', 'SequenceableCollection', [], []],
    ['SortedCollection', 'OrderedCollection', [], []],
    ['Interval', 'SequenceableCollection', ['start', 'stop', 'step'], []],
    ['Set', 'Collection', [], []], ['Dictionary', 'Collection', [], []],
    ['Bag', 'Collection', [], []], ['Association', 'Object', ['key', 'value'], []],
    ['BlockClosure', 'Object', [], []], ['Message', 'Object', ['selector', 'arguments'], []],
    ['Exception', 'Object', ['messageText', 'tag'], []], ['Error', 'Exception', [], []],
    ['MessageNotUnderstood', 'Error', ['selector', 'receiver', 'arguments'], []],
    ['ZeroDivide', 'Error', [], []], ['IndexOutOfBounds', 'Error', [], []],
    ['InvalidArgument', 'Error', [], []], ['SubclassResponsibility', 'Error', [], []],
    ['BlockCannotReturn', 'Error', [], []], ['Notification', 'Exception', [], []],
    ['Warning', 'Notification', [], []], ['Halt', 'Error', [], []],
    ['Point', 'Magnitude', ['x', 'y'], []], ['Rectangle', 'Object', ['origin', 'corner'], []],
    ['Complex', 'Number', ['real', 'imaginary'], []], ['Transcript', 'Object', [], []],
    ['Smalltalk', 'Object', [], []],
  ];
  for (const [name, superclass, instVars, classVars] of definitions) {
    defineClass(system, name, superclass, instVars, classVars, 'PawSmalltalk-Core');
  }
  fixMetaclassHierarchy(system);
  return system;
}
export function registerCoreObject(system) {
  installPrimitive(system, 'Object', 'class', (ctx, self, args) => {
    return classOf(ctx.system, self);
  });
  installPrimitive(system, 'Object', 'yourself', (ctx, self, args) => {
    return self;
  });
  installPrimitive(system, 'Object', 'printString', (ctx, self, args) => {
    return printValue(ctx.system, self);
  });
  installPrimitive(system, 'Object', 'displayString', (ctx, self, args) => {
    return printValue(ctx.system, self);
  });
  installPrimitive(system, 'Object', 'printOn:', (ctx, self, args) => {
    const stream = args[0];
    ctx.send(stream, 'nextPutAll:', [ctx.printString(self)]);
    return self;
  });
  installPrimitive(system, 'Object', 'identityHash', (ctx, self, args) => {
    return identityOf(self);
  });
  installPrimitive(system, 'Object', 'hash', (ctx, self, args) => {
    return hashString(hashKeyOf(self));
  });
  installPrimitive(system, 'Object', '==', (ctx, self, args) => {
    return self === args[0];
  });
  installPrimitive(system, 'Object', '~~', (ctx, self, args) => {
    return self !== args[0];
  });
  installPrimitive(system, 'Object', '=', (ctx, self, args) => {
    return self === args[0];
  });
  installPrimitive(system, 'Object', '~=', (ctx, self, args) => {
    return ctx.send(self, '=', [args[0]]) !== true;
  });
  installPrimitive(system, 'Object', 'isNil', (ctx, self, args) => {
    return self === null;
  });
  installPrimitive(system, 'Object', 'notNil', (ctx, self, args) => {
    return self !== null;
  });
  installPrimitive(system, 'Object', 'ifNil:', (ctx, self, args) => {
    if (self === null) return ctx.callBlock(requireBlock(args[0], 'ifNil:'), []);
    return self;
  });
  installPrimitive(system, 'Object', 'ifNotNil:', (ctx, self, args) => {
    if (self !== null) return ctx.callBlock(requireBlock(args[0], 'ifNotNil:'), [self]);
    return null;
  });
  installPrimitive(system, 'Object', 'ifNil:ifNotNil:', (ctx, self, args) => {
    if (self === null) return ctx.callBlock(requireBlock(args[0], 'ifNil:ifNotNil:'), []);
    return ctx.callBlock(requireBlock(args[1], 'ifNil:ifNotNil:'), [self]);
  });
  installPrimitive(system, 'Object', 'ifNotNil:ifNil:', (ctx, self, args) => {
    if (self !== null) return ctx.callBlock(requireBlock(args[0], 'ifNotNil:ifNil:'), [self]);
    return ctx.callBlock(requireBlock(args[1], 'ifNotNil:ifNil:'), []);
  });
  installPrimitive(system, 'Object', 'isKindOf:', (ctx, self, args) => {
    return isKindOf(ctx.system, self, args[0]);
  });
  installPrimitive(system, 'Object', 'isMemberOf:', (ctx, self, args) => {
    return classOf(ctx.system, self) === args[0];
  });
  installPrimitive(system, 'Object', 'respondsTo:', (ctx, self, args) => {
    const selector = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'respondsTo:');
    return lookupMethod(ctx.system, self, selector) !== null;
  });
  installPrimitive(system, 'Object', 'perform:', (ctx, self, args) => {
    const selector = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'perform:');
    return ctx.send(self, selector, []);
  });
  installPrimitive(system, 'Object', 'perform:with:', (ctx, self, args) => {
    const selector = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'perform:with:');
    return ctx.send(self, selector, [args[1]]);
  });
  installPrimitive(system, 'Object', 'perform:with:with:', (ctx, self, args) => {
    const selector = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'perform:with:with:');
    return ctx.send(self, selector, [args[1], args[2]]);
  });
  installPrimitive(system, 'Object', 'perform:withArguments:', (ctx, self, args) => {
    const selector = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'perform:withArguments:');
    return ctx.send(self, selector, collectionItems(ctx, args[1]));
  });
  installPrimitive(system, 'Object', 'doesNotUnderstand:', (ctx, self, args) => {
    const message = args[0];
    const selector = message instanceof STObject ? message.slot('selector') : null;
    signalWith(ctx, 'MessageNotUnderstood', `${ctx.printString(self)} does not understand ${selector ? '#' + selector.name : 'a message'}`);
  });
  installPrimitive(system, 'Object', 'error:', (ctx, self, args) => {
    signalWith(ctx, 'Error', requireString(args[0], 'error:'));
  });
  installPrimitive(system, 'Object', 'error', (ctx, self, args) => {
    signalWith(ctx, 'Error', 'Error signaled');
  });
  installPrimitive(system, 'Object', 'halt', (ctx, self, args) => {
    signalWith(ctx, 'Halt', 'Halt encountered');
  });
  installPrimitive(system, 'Object', 'assert:', (ctx, self, args) => {
    const value = args[0] instanceof STBlock ? ctx.callBlock(args[0], []) : args[0];
    if (value !== true) signalWith(ctx, 'Error', 'Assertion failed');
    return true;
  });
  installPrimitive(system, 'Object', 'assert:description:', (ctx, self, args) => {
    const value = args[0] instanceof STBlock ? ctx.callBlock(args[0], []) : args[0];
    if (value !== true) signalWith(ctx, 'Error', requireString(args[1], 'assert:description:'));
    return true;
  });
  installPrimitive(system, 'Object', 'subclassResponsibility', (ctx, self, args) => {
    signalWith(ctx, 'SubclassResponsibility', `${ctx.printString(self)} should have implemented this method in a subclass`);
  });
  installPrimitive(system, 'Object', 'shouldNotImplement', (ctx, self, args) => {
    signalWith(ctx, 'Error', 'This method should not be implemented');
  });
  installPrimitive(system, 'Object', 'notYetImplemented', (ctx, self, args) => {
    signalWith(ctx, 'Error', 'Not yet implemented');
  });
  installPrimitive(system, 'Object', 'deprecated:', (ctx, self, args) => {
    return self;
  });
  installPrimitive(system, 'Object', 'flag:', (ctx, self, args) => {
    return self;
  });
  installPrimitive(system, 'Object', 'copy', (ctx, self, args) => {
    return shallowCopyValue(self);
  });
  installPrimitive(system, 'Object', 'shallowCopy', (ctx, self, args) => {
    return shallowCopyValue(self);
  });
  installPrimitive(system, 'Object', 'deepCopy', (ctx, self, args) => {
    return deepCopyValue(self);
  });
  installPrimitive(system, 'Object', 'species', (ctx, self, args) => {
    return classOf(ctx.system, self);
  });
  installPrimitive(system, 'Object', 'initialize', (ctx, self, args) => {
    return self;
  });
  installPrimitive(system, 'Object', 'in:', (ctx, self, args) => {
    return ctx.callBlock(requireBlock(args[0], 'in:'), [self]);
  });
  installPrimitive(system, 'Object', 'className', (ctx, self, args) => {
    const klass = classOf(ctx.system, self);
    return klass ? klass.name : 'Object';
  });
  installPrimitive(system, 'Object', 'instVarNamed:', (ctx, self, args) => {
    const name = requireString(args[0], 'instVarNamed:');
    if (!(self instanceof STObject)) throw new ArgumentError('Receiver has no instance variables');
    return self.slot(name);
  });
  installPrimitive(system, 'Object', 'instVarNamed:put:', (ctx, self, args) => {
    const name = requireString(args[0], 'instVarNamed:put:');
    if (!(self instanceof STObject)) throw new ArgumentError('Receiver has no instance variables');
    self.setSlot(name, args[1]);
    return args[1];
  });
  installPrimitive(system, 'Object', 'instVarAt:', (ctx, self, args) => {
    const index = requireInteger(args[0], 'instVarAt:');
    if (!(self instanceof STObject)) throw new ArgumentError('Receiver has no instance variables');
    const names = self.klass.allInstVarNames();
    return self.slot(names[checkIndex(index, names.length, 'instVarAt:')]);
  });
  installPrimitive(system, 'Object', 'instVarAt:put:', (ctx, self, args) => {
    const index = requireInteger(args[0], 'instVarAt:put:');
    if (!(self instanceof STObject)) throw new ArgumentError('Receiver has no instance variables');
    const names = self.klass.allInstVarNames();
    self.setSlot(names[checkIndex(index, names.length, 'instVarAt:put:')], args[1]);
    return args[1];
  });
  installPrimitive(system, 'Object', 'allInstVarNames', (ctx, self, args) => {
    const klass = self instanceof STObject ? self.klass : classOf(ctx.system, self);
    return klass.allInstVarNames().map((name) => internSymbol(name));
  });
  installPrimitive(system, 'Object', 'become:', (ctx, self, args) => {
    const other = args[0];
    if (!(self instanceof STObject) || !(other instanceof STObject)) throw new ArgumentError('become: requires two objects');
    const klass = self.klass;
    const slots = self.slots;
    const native = self.native;
    self.klass = other.klass;
    self.slots = other.slots;
    self.native = other.native;
    other.klass = klass;
    other.slots = slots;
    other.native = native;
    return self;
  });
  installPrimitive(system, 'Object', 'isClass', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Object', 'isMeta', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Object', 'isBlock', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Object', 'isNumber', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Object', 'isString', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Object', 'isSymbol', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Object', 'isCharacter', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Object', 'isArray', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Object', 'isCollection', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Object', 'isDictionary', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Object', 'isSet', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Object', 'isBoolean', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Object', 'isPoint', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Object', 'isException', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Object', 'isBehavior', (ctx, self, args) => {
    return false;
  });
  installPrimitive(system, 'Behavior', 'isBehavior', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Behavior', 'new', (ctx, self, args) => {
    const instance = basicNew(ctx.system, self);
    const found = lookupMethod(ctx.system, instance, 'initialize');
    if (found && found.definingClass.name !== 'Object') ctx.send(instance, 'initialize', []);
    return instance;
  });
  installPrimitive(system, 'Behavior', 'basicNew', (ctx, self, args) => {
    return basicNew(ctx.system, self);
  });
  installPrimitive(system, 'Behavior', 'new:', (ctx, self, args) => {
    const size = requireInteger(args[0], 'new:');
    if (size < 0) throw new ArgumentError('Size must not be negative');
    if (self.name === 'Array') return Array.from({ length: size }, () => null);
    if (self.name === 'String') return ' '.repeat(size);
    if (self.name === 'ByteArray') { const bytes = basicNew(ctx.system, 'ByteArray'); bytes.native = { bytes: Array.from({ length: size }, () => 0) }; return bytes; }
    const instance = basicNew(ctx.system, self);
    if (instance.native && Array.isArray(instance.native.items)) instance.native.items = Array.from({ length: size }, () => null);
    return instance;
  });
  installPrimitive(system, 'Behavior', 'name', (ctx, self, args) => {
    return self.name;
  });
  installPrimitive(system, 'Behavior', 'superclass', (ctx, self, args) => {
    return self.superclass ?? null;
  });
  installPrimitive(system, 'Behavior', 'subclasses', (ctx, self, args) => {
    return makeSet(ctx, [...self.subclasses]);
  });
  installPrimitive(system, 'Behavior', 'allSubclasses', (ctx, self, args) => {
    return makeSet(ctx, self.allSubclasses());
  });
  installPrimitive(system, 'Behavior', 'allSuperclasses', (ctx, self, args) => {
    return self.allSuperclasses();
  });
  installPrimitive(system, 'Behavior', 'selectors', (ctx, self, args) => {
    return self.selectors().map((selector) => internSymbol(selector));
  });
  installPrimitive(system, 'Behavior', 'allSelectors', (ctx, self, args) => {
    return self.allSelectors().map((selector) => internSymbol(selector));
  });
  installPrimitive(system, 'Behavior', 'includesSelector:', (ctx, self, args) => {
    const selector = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'includesSelector:');
    return self.methodDict.has(selector);
  });
  installPrimitive(system, 'Behavior', 'canUnderstand:', (ctx, self, args) => {
    const selector = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'canUnderstand:');
    let current = self;
    while (current) { if (current.methodDict.has(selector)) return true; current = current.superclass; }
    return false;
  });
  installPrimitive(system, 'Behavior', 'instanceVariableNames', (ctx, self, args) => {
    return self.instVarNames.map((name) => internSymbol(name));
  });
  installPrimitive(system, 'Behavior', 'allInstVarNames', (ctx, self, args) => {
    return self.allInstVarNames().map((name) => internSymbol(name));
  });
  installPrimitive(system, 'Behavior', 'classVariableNames', (ctx, self, args) => {
    return self.classVarNames.map((name) => internSymbol(name));
  });
  installPrimitive(system, 'Behavior', 'comment', (ctx, self, args) => {
    return self.comment ?? '';
  });
  installPrimitive(system, 'Behavior', 'comment:', (ctx, self, args) => {
    self.comment = requireString(args[0], 'comment:');
    return self;
  });
  installPrimitive(system, 'Behavior', 'category', (ctx, self, args) => {
    return self.category ?? 'PawSmalltalk';
  });
  installPrimitive(system, 'Behavior', 'isMeta', (ctx, self, args) => {
    return self.isMetaclass === true;
  });
  installPrimitive(system, 'Behavior', 'isClass', (ctx, self, args) => {
    return self.isMetaclass !== true;
  });
  installPrimitive(system, 'Behavior', 'compile:', (ctx, self, args) => {
    const source = requireString(args[0], 'compile:');
    const target = self.isMetaclass ? self.instanceClass : self;
    const classSide = self.isMetaclass === true;
    const method = stMethod(ctx.system, target.name, source, classSide);
    return internSymbol(method.selector);
  });
  installPrimitive(system, 'Behavior', 'removeSelector:', (ctx, self, args) => {
    const selector = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'removeSelector:');
    self.methodDict.delete(selector);
    return self;
  });
  installPrimitive(system, 'Class', 'subclass:', (ctx, self, args) => {
    const name = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'subclass:');
    return defineClass(ctx.system, name, self.name, [], []);
  });
  installPrimitive(system, 'Class', 'subclass:instanceVariableNames:', (ctx, self, args) => {
    const name = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'subclass:');
    return defineClass(ctx.system, name, self.name, splitNames(requireString(args[1], 'instanceVariableNames:')), []);
  });
  installPrimitive(system, 'Class', 'subclass:instanceVariableNames:classVariableNames:', (ctx, self, args) => {
    const name = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'subclass:');
    return defineClass(ctx.system, name, self.name, splitNames(requireString(args[1], 'instanceVariableNames:')), splitNames(requireString(args[2], 'classVariableNames:')));
  });
  installPrimitive(system, 'Class', 'subclass:instanceVariableNames:classVariableNames:poolDictionaries:category:', (ctx, self, args) => {
    const name = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'subclass:');
    return defineClass(ctx.system, name, self.name, splitNames(requireString(args[1], 'instanceVariableNames:')), splitNames(requireString(args[2], 'classVariableNames:')), requireString(args[4], 'category:'));
  });
  installPrimitive(system, 'Class', 'printString', (ctx, self, args) => {
    return self.name;
  });
  installPrimitive(system, 'Metaclass', 'soleInstance', (ctx, self, args) => {
    return self.instanceClass ?? null;
  });
  installPrimitive(system, 'Metaclass', 'instanceClass', (ctx, self, args) => {
    return self.instanceClass ?? null;
  });
  installPrimitive(system, 'Metaclass', 'printString', (ctx, self, args) => {
    return self.name;
  });
  installPrimitive(system, 'UndefinedObject', 'printString', (ctx, self, args) => {
    return 'nil';
  });
  installPrimitive(system, 'UndefinedObject', 'displayString', (ctx, self, args) => {
    return '';
  });
  installPrimitive(system, 'UndefinedObject', 'isNil', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Boolean', 'isBoolean', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Boolean', 'printString', (ctx, self, args) => {
    return self ? 'true' : 'false';
  });
  installPrimitive(system, 'Boolean', 'asInteger', (ctx, self, args) => {
    return self ? 1 : 0;
  });
  installPrimitive(system, 'Boolean', 'not', (ctx, self, args) => {
    return !self;
  });
  installPrimitive(system, 'Boolean', 'xor:', (ctx, self, args) => {
    return self !== requireBoolean(args[0], 'xor:');
  });
  installPrimitive(system, 'Boolean', 'eqv:', (ctx, self, args) => {
    return self === requireBoolean(args[0], 'eqv:');
  });
  installPrimitive(system, 'Boolean', '&', (ctx, self, args) => {
    return self && requireBoolean(args[0], '&');
  });
  installPrimitive(system, 'Boolean', '|', (ctx, self, args) => {
    return self || requireBoolean(args[0], '|');
  });
  installPrimitive(system, 'Boolean', 'and:', (ctx, self, args) => {
    if (!self) return false;
    const value = args[0] instanceof STBlock ? ctx.callBlock(args[0], []) : args[0];
    return requireBoolean(value, 'and:');
  });
  installPrimitive(system, 'Boolean', 'or:', (ctx, self, args) => {
    if (self) return true;
    const value = args[0] instanceof STBlock ? ctx.callBlock(args[0], []) : args[0];
    return requireBoolean(value, 'or:');
  });
  installPrimitive(system, 'True', 'ifTrue:', (ctx, self, args) => {
    return ctx.callBlock(requireBlock(args[0], 'ifTrue:'), []);
  });
  installPrimitive(system, 'True', 'ifFalse:', (ctx, self, args) => {
    return null;
  });
  installPrimitive(system, 'True', 'ifTrue:ifFalse:', (ctx, self, args) => {
    return ctx.callBlock(requireBlock(args[0], 'ifTrue:ifFalse:'), []);
  });
  installPrimitive(system, 'True', 'ifFalse:ifTrue:', (ctx, self, args) => {
    return ctx.callBlock(requireBlock(args[1], 'ifFalse:ifTrue:'), []);
  });
  installPrimitive(system, 'False', 'ifTrue:', (ctx, self, args) => {
    return null;
  });
  installPrimitive(system, 'False', 'ifFalse:', (ctx, self, args) => {
    return ctx.callBlock(requireBlock(args[0], 'ifFalse:'), []);
  });
  installPrimitive(system, 'False', 'ifTrue:ifFalse:', (ctx, self, args) => {
    return ctx.callBlock(requireBlock(args[1], 'ifTrue:ifFalse:'), []);
  });
  installPrimitive(system, 'False', 'ifFalse:ifTrue:', (ctx, self, args) => {
    return ctx.callBlock(requireBlock(args[0], 'ifFalse:ifTrue:'), []);
  });
  installPrimitive(system, 'BlockClosure', 'isBlock', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'BlockClosure', 'arity', (ctx, self, args) => {
    return self.params.length;
  });
  installPrimitive(system, 'BlockClosure', 'numArgs', (ctx, self, args) => {
    return self.params.length;
  });
  installPrimitive(system, 'BlockClosure', 'value', (ctx, self, args) => {
    return ctx.callBlock(self, []);
  });
  installPrimitive(system, 'BlockClosure', 'value:', (ctx, self, args) => {
    return ctx.callBlock(self, [args[0]]);
  });
  installPrimitive(system, 'BlockClosure', 'value:value:', (ctx, self, args) => {
    return ctx.callBlock(self, [args[0], args[1]]);
  });
  installPrimitive(system, 'BlockClosure', 'value:value:value:', (ctx, self, args) => {
    return ctx.callBlock(self, [args[0], args[1], args[2]]);
  });
  installPrimitive(system, 'BlockClosure', 'valueWithArguments:', (ctx, self, args) => {
    return ctx.callBlock(self, collectionItems(ctx, args[0]));
  });
  installPrimitive(system, 'BlockClosure', 'cull:', (ctx, self, args) => {
    return ctx.callBlock(self, self.params.length >= 1 ? [args[0]] : []);
  });
  installPrimitive(system, 'BlockClosure', 'cull:cull:', (ctx, self, args) => {
    return ctx.callBlock(self, [args[0], args[1]].slice(0, self.params.length));
  });
  installPrimitive(system, 'BlockClosure', 'whileTrue:', (ctx, self, args) => {
    let result = null;
    let count = 0;
    while (requireBoolean(ctx.callBlock(self, []), 'whileTrue:')) { count += 1; if (count > ctx.system.iterationLimit) signalWith(ctx, 'Error', 'Iteration limit exceeded'); result = ctx.callBlock(requireBlock(args[0], 'whileTrue:'), []); }
    return result;
  });
  installPrimitive(system, 'BlockClosure', 'whileFalse:', (ctx, self, args) => {
    let result = null;
    let count = 0;
    while (!requireBoolean(ctx.callBlock(self, []), 'whileFalse:')) { count += 1; if (count > ctx.system.iterationLimit) signalWith(ctx, 'Error', 'Iteration limit exceeded'); result = ctx.callBlock(requireBlock(args[0], 'whileFalse:'), []); }
    return result;
  });
  installPrimitive(system, 'BlockClosure', 'whileTrue', (ctx, self, args) => {
    let result = null;
    let count = 0;
    while (requireBoolean(ctx.callBlock(self, []), 'whileTrue')) { count += 1; if (count > ctx.system.iterationLimit) signalWith(ctx, 'Error', 'Iteration limit exceeded'); result = true; }
    return result;
  });
  installPrimitive(system, 'BlockClosure', 'whileFalse', (ctx, self, args) => {
    let result = null;
    let count = 0;
    while (!requireBoolean(ctx.callBlock(self, []), 'whileFalse')) { count += 1; if (count > ctx.system.iterationLimit) signalWith(ctx, 'Error', 'Iteration limit exceeded'); result = true; }
    return result;
  });
  installPrimitive(system, 'BlockClosure', 'repeat', (ctx, self, args) => {
    let count = 0;
    while (true) { count += 1; if (count > ctx.system.iterationLimit) signalWith(ctx, 'Error', 'Iteration limit exceeded in repeat'); ctx.callBlock(self, []); }
  });
  installPrimitive(system, 'BlockClosure', 'ensure:', (ctx, self, args) => {
    try { return ctx.callBlock(self, []); } finally { ctx.callBlock(requireBlock(args[0], 'ensure:'), []); }
  });
  installPrimitive(system, 'BlockClosure', 'ifCurtailed:', (ctx, self, args) => {
    try { return ctx.callBlock(self, []); } catch (error) { ctx.callBlock(requireBlock(args[0], 'ifCurtailed:'), []); throw error; }
  });
  installPrimitive(system, 'BlockClosure', 'on:do:', (ctx, self, args) => {
    const handlerClass = args[0];
    const handler = requireBlock(args[1], 'on:do:');
    let attempts = 0;
    while (true) {
      const entry = { handlerClass, handler };
      ctx.system.handlerStack.push(entry);
      try {
        return ctx.callBlock(self, []);
      } catch (error) {
        if (error instanceof HandlerReturnSignal) return error.value;
        if (error instanceof RetrySignal) {
          attempts += 1;
          if (attempts > 1000) throw error;
          continue;
        }
        const signal = error instanceof PassSignal ? error.originalSignal : error;
        if (signal instanceof STSignal) {
          const exception = signal.exceptionObject;
          const classes = Array.isArray(handlerClass) ? handlerClass : [handlerClass];
          if (classes.some((klass) => isKindOf(ctx.system, exception, klass))) {
            try {
              return ctx.callBlock(handler, handler.params.length >= 1 ? [exception] : []);
            } catch (handlerError) {
              if (handlerError instanceof HandlerReturnSignal) return handlerError.value;
              if (handlerError instanceof ResumeSignal) return handlerError.value;
              if (handlerError instanceof RetrySignal) {
                attempts += 1;
                if (attempts > 1000) throw handlerError;
                continue;
              }
              if (handlerError instanceof PassSignal) throw handlerError.originalSignal;
              throw handlerError;
            }
          }
        }
        throw error;
      } finally {
        const index = ctx.system.handlerStack.indexOf(entry);
        if (index >= 0) ctx.system.handlerStack.splice(index, 1);
      }
    }
  });
  installPrimitive(system, 'BlockClosure', 'timeToRun', (ctx, self, args) => {
    const start = Date.now();
    ctx.callBlock(self, []);
    return Date.now() - start;
  });
  installPrimitive(system, 'BlockClosure', 'printString', (ctx, self, args) => {
    return 'a BlockClosure';
  });
  installPrimitive(system, 'Exception', 'isException', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Exception', 'messageText', (ctx, self, args) => {
    return self.native?.messageText ?? self.slot('messageText');
  });
  installPrimitive(system, 'Exception', 'messageText:', (ctx, self, args) => {
    if (!self.native) self.native = {}
    self.native.messageText = args[0];
    self.setSlot('messageText', args[0]);
    return self;
  });
  installPrimitive(system, 'Exception', 'tag', (ctx, self, args) => {
    return self.native?.tag ?? self.slot('tag');
  });
  installPrimitive(system, 'Exception', 'tag:', (ctx, self, args) => {
    if (!self.native) self.native = {}
    self.native.tag = args[0];
    self.setSlot('tag', args[0]);
    return self;
  });
  installPrimitive(system, 'Exception', 'description', (ctx, self, args) => {
    const text = self.native?.messageText;
    return text ? `${self.klass.name}: ${text}` : self.klass.name;
  });
  installPrimitive(system, 'Exception', 'printString', (ctx, self, args) => {
    return ctx.send(self, 'description', []);
  });
  installPrimitive(system, 'Exception', 'signal', (ctx, self, args) => {
    return throwSignal(self, ctx.system);
  });
  installPrimitive(system, 'Exception', 'signal:', (ctx, self, args) => {
    const exception = basicNew(ctx.system, self);
    exception.native.messageText = requireString(args[0], 'signal:');
    exception.setSlot('messageText', exception.native.messageText);
    return throwSignal(exception, ctx.system);
  }, true);
  installPrimitive(system, 'Exception', 'signal', (ctx, self, args) => {
    const exception = basicNew(ctx.system, self);
    return throwSignal(exception, ctx.system);
  }, true);
  installPrimitive(system, 'Exception', 'resume:', (ctx, self, args) => {
    throw new ResumeSignal(self, args[0]);
  });
  installPrimitive(system, 'Exception', 'resume', (ctx, self, args) => {
    throw new ResumeSignal(self, null);
  });
  installPrimitive(system, 'Exception', 'return:', (ctx, self, args) => {
    throw new HandlerReturnSignal(self, args[0]);
  });
  installPrimitive(system, 'Exception', 'return', (ctx, self, args) => {
    throw new HandlerReturnSignal(self, null);
  });
  installPrimitive(system, 'Exception', 'retry', (ctx, self, args) => {
    throw new RetrySignal(self);
  });
  installPrimitive(system, 'Exception', 'pass', (ctx, self, args) => {
    const signal = new STSignal(self, self.native?.messageText ?? self.klass.name);
    throw new PassSignal(signal);
  });
  installPrimitive(system, 'Exception', 'isResumable', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Exception', 'defaultAction', (ctx, self, args) => {
    return throwSignal(self, ctx.system);
  });
  installPrimitive(system, 'Magnitude', '<', (ctx, self, args) => {
    return ctx.send(self, 'subclassResponsibility', []);
  });
  installPrimitive(system, 'Magnitude', '>', (ctx, self, args) => {
    return ctx.send(args[0], '<', [self]);
  });
  installPrimitive(system, 'Magnitude', '<=', (ctx, self, args) => {
    return ctx.send(self, '<', [args[0]]) === true || ctx.send(self, '=', [args[0]]) === true;
  });
  installPrimitive(system, 'Magnitude', '>=', (ctx, self, args) => {
    return ctx.send(self, '>', [args[0]]) === true || ctx.send(self, '=', [args[0]]) === true;
  });
  installPrimitive(system, 'Magnitude', 'min:', (ctx, self, args) => {
    return ctx.send(self, '<', [args[0]]) === true ? self : args[0];
  });
  installPrimitive(system, 'Magnitude', 'max:', (ctx, self, args) => {
    return ctx.send(self, '>', [args[0]]) === true ? self : args[0];
  });
  installPrimitive(system, 'Magnitude', 'between:and:', (ctx, self, args) => {
    return ctx.send(self, '>=', [args[0]]) === true && ctx.send(self, '<=', [args[1]]) === true;
  });
  stMethod(system, 'Object', `isNotNil ^self isNil not`);
  stMethod(system, 'Magnitude', `clampBetween: low and: high ^(self max: low) min: high`);
}
export function registerCoreNumbers(system) {
  installPrimitive(system, 'Integer', '+', (ctx, self, args) => {
    return arithmetic(ctx, self, args[0], '+');
  });
  installPrimitive(system, 'Integer', '-', (ctx, self, args) => {
    return arithmetic(ctx, self, args[0], '-');
  });
  installPrimitive(system, 'Integer', '*', (ctx, self, args) => {
    return arithmetic(ctx, self, args[0], '*');
  });
  installPrimitive(system, 'Integer', '/', (ctx, self, args) => {
    return arithmetic(ctx, self, args[0], '/');
  });
  installPrimitive(system, 'Integer', '<', (ctx, self, args) => {
    return compareNumber(self, args[0], '<') < 0;
  });
  installPrimitive(system, 'Integer', '>', (ctx, self, args) => {
    return compareNumber(self, args[0], '>') > 0;
  });
  installPrimitive(system, 'Integer', '<=', (ctx, self, args) => {
    return compareNumber(self, args[0], '<=') <= 0;
  });
  installPrimitive(system, 'Integer', '>=', (ctx, self, args) => {
    return compareNumber(self, args[0], '>=') >= 0;
  });
  installPrimitive(system, 'Integer', '=', (ctx, self, args) => {
    if (typeof args[0] !== 'number' && !(args[0] instanceof STFraction)) return false;
    return compareNumber(self, args[0], '=') === 0;
  });
  installPrimitive(system, 'Integer', 'hash', (ctx, self, args) => {
    return hashString(`num:${numberValue(self)}`);
  });
  installPrimitive(system, 'Integer', 'isNumber', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Integer', 'negated', (ctx, self, args) => {
    return arithmetic(ctx, 0, self, '-');
  });
  installPrimitive(system, 'Integer', 'abs', (ctx, self, args) => {
    return numberValue(self) < 0 ? arithmetic(ctx, 0, self, '-') : self;
  });
  installPrimitive(system, 'Integer', 'squared', (ctx, self, args) => {
    return arithmetic(ctx, self, self, '*');
  });
  installPrimitive(system, 'Integer', 'cubed', (ctx, self, args) => {
    return arithmetic(ctx, arithmetic(ctx, self, self, '*'), self, '*');
  });
  installPrimitive(system, 'Integer', 'sign', (ctx, self, args) => {
    const value = numberValue(self);
    return value > 0 ? 1 : value < 0 ? -1 : 0;
  });
  installPrimitive(system, 'Integer', 'isZero', (ctx, self, args) => {
    return numberValue(self) === 0;
  });
  installPrimitive(system, 'Integer', 'isPositive', (ctx, self, args) => {
    return numberValue(self) > 0;
  });
  installPrimitive(system, 'Integer', 'isNegative', (ctx, self, args) => {
    return numberValue(self) < 0;
  });
  installPrimitive(system, 'Integer', 'reciprocal', (ctx, self, args) => {
    if (numberValue(self) === 0) signalWith(ctx, 'ZeroDivide', 'Zero has no reciprocal');
    return arithmetic(ctx, 1, self, '/');
  });
  installPrimitive(system, 'Integer', 'sqrt', (ctx, self, args) => {
    const value = numberValue(self);
    if (value < 0) signalWith(ctx, 'Error', 'Square root of a negative number');
    return Math.sqrt(value);
  });
  installPrimitive(system, 'Integer', 'sin', (ctx, self, args) => {
    return Math.sin(numberValue(self));
  });
  installPrimitive(system, 'Integer', 'cos', (ctx, self, args) => {
    return Math.cos(numberValue(self));
  });
  installPrimitive(system, 'Integer', 'tan', (ctx, self, args) => {
    return Math.tan(numberValue(self));
  });
  installPrimitive(system, 'Integer', 'arcSin', (ctx, self, args) => {
    return Math.asin(numberValue(self));
  });
  installPrimitive(system, 'Integer', 'arcCos', (ctx, self, args) => {
    return Math.acos(numberValue(self));
  });
  installPrimitive(system, 'Integer', 'arcTan', (ctx, self, args) => {
    return Math.atan(numberValue(self));
  });
  installPrimitive(system, 'Integer', 'ln', (ctx, self, args) => {
    const value = numberValue(self);
    if (value <= 0) signalWith(ctx, 'Error', 'ln of non-positive number');
    return Math.log(value);
  });
  installPrimitive(system, 'Integer', 'log', (ctx, self, args) => {
    const value = numberValue(self);
    if (value <= 0) signalWith(ctx, 'Error', 'log of non-positive number');
    return Math.log10(value);
  });
  installPrimitive(system, 'Integer', 'exp', (ctx, self, args) => {
    return Math.exp(numberValue(self));
  });
  installPrimitive(system, 'Integer', '**', (ctx, self, args) => {
    requireNumber(args[0], '**');
    return Math.pow(numberValue(self), numberValue(args[0]));
  });
  installPrimitive(system, 'Integer', 'raisedTo:', (ctx, self, args) => {
    requireNumber(args[0], 'raisedTo:');
    if (Number.isInteger(numberValue(self)) && Number.isInteger(numberValue(args[0])) && numberValue(args[0]) >= 0) return Math.pow(numberValue(self), numberValue(args[0]));
    return Math.pow(numberValue(self), numberValue(args[0]));
  });
  installPrimitive(system, 'Integer', 'asFloat', (ctx, self, args) => {
    return numberValue(self);
  });
  installPrimitive(system, 'Integer', 'floor', (ctx, self, args) => {
    return Math.floor(numberValue(self));
  });
  installPrimitive(system, 'Integer', 'ceiling', (ctx, self, args) => {
    return Math.ceil(numberValue(self));
  });
  installPrimitive(system, 'Integer', 'rounded', (ctx, self, args) => {
    return Math.round(numberValue(self));
  });
  installPrimitive(system, 'Integer', 'truncated', (ctx, self, args) => {
    return Math.trunc(numberValue(self));
  });
  installPrimitive(system, 'Integer', 'asInteger', (ctx, self, args) => {
    return Math.trunc(numberValue(self));
  });
  installPrimitive(system, 'Integer', 'fractionPart', (ctx, self, args) => {
    const value = numberValue(self);
    return value - Math.trunc(value);
  });
  installPrimitive(system, 'Integer', 'integerPart', (ctx, self, args) => {
    return Math.trunc(numberValue(self));
  });
  installPrimitive(system, 'Integer', 'closeTo:', (ctx, self, args) => {
    requireNumber(args[0], 'closeTo:');
    return Math.abs(numberValue(self) - numberValue(args[0])) < 0.0000001;
  });
  installPrimitive(system, 'Integer', 'closeTo:precision:', (ctx, self, args) => {
    requireNumber(args[0], 'closeTo:precision:');
    return Math.abs(numberValue(self) - numberValue(args[0])) <= Math.abs(numberValue(args[1]));
  });
  installPrimitive(system, 'Integer', 'printString', (ctx, self, args) => {
    return String(numberValue(self));
  });
  installPrimitive(system, 'Integer', 'displayString', (ctx, self, args) => {
    return String(numberValue(self));
  });
  installPrimitive(system, 'Integer', 'asString', (ctx, self, args) => {
    return String(numberValue(self));
  });
  installPrimitive(system, 'Integer', '@', (ctx, self, args) => {
    requireNumber(args[0], '@');
    return makePoint(ctx, self, args[0]);
  });
  installPrimitive(system, 'Integer', 'to:', (ctx, self, args) => {
    requireNumber(args[0], 'to:');
    return makeInterval(ctx, self, args[0], 1);
  });
  installPrimitive(system, 'Integer', 'to:by:', (ctx, self, args) => {
    requireNumber(args[0], 'to:by:');
    requireNumber(args[1], 'to:by:');
    return makeInterval(ctx, self, args[0], args[1]);
  });
  installPrimitive(system, 'Integer', 'to:do:', (ctx, self, args) => {
    const stop = requireNumber(args[0], 'to:do:');
    const block = requireBlock(args[1], 'to:do:');
    let count = 0;
    for (let value = numberValue(self); value <= numberValue(stop); value += 1) { count += 1; if (count > ctx.system.iterationLimit) signalWith(ctx, 'Error', 'Iteration limit exceeded'); ctx.callBlock(block, [value]); }
    return self;
  });
  installPrimitive(system, 'Integer', 'to:by:do:', (ctx, self, args) => {
    const stop = numberValue(requireNumber(args[0], 'to:by:do:'));
    const step = numberValue(requireNumber(args[1], 'to:by:do:'));
    const block = requireBlock(args[2], 'to:by:do:');
    if (step === 0) throw new ArgumentError('Step must not be zero');
    let count = 0;
    for (let value = numberValue(self); step > 0 ? value <= stop : value >= stop; value += step) { count += 1; if (count > ctx.system.iterationLimit) signalWith(ctx, 'Error', 'Iteration limit exceeded'); ctx.callBlock(block, [value]); }
    return self;
  });
  installPrimitive(system, 'Integer', 'isInteger', (ctx, self, args) => {
    return Number.isInteger(numberValue(self)) && !(self instanceof STFraction);
  });
  installPrimitive(system, 'Integer', 'isFloat', (ctx, self, args) => {
    return typeof self === 'number' && !Number.isInteger(self);
  });
  installPrimitive(system, 'Integer', 'isFraction', (ctx, self, args) => {
    return self instanceof STFraction;
  });
  installPrimitive(system, 'Float', '+', (ctx, self, args) => {
    return arithmetic(ctx, self, args[0], '+');
  });
  installPrimitive(system, 'Float', '-', (ctx, self, args) => {
    return arithmetic(ctx, self, args[0], '-');
  });
  installPrimitive(system, 'Float', '*', (ctx, self, args) => {
    return arithmetic(ctx, self, args[0], '*');
  });
  installPrimitive(system, 'Float', '/', (ctx, self, args) => {
    return arithmetic(ctx, self, args[0], '/');
  });
  installPrimitive(system, 'Float', '<', (ctx, self, args) => {
    return compareNumber(self, args[0], '<') < 0;
  });
  installPrimitive(system, 'Float', '>', (ctx, self, args) => {
    return compareNumber(self, args[0], '>') > 0;
  });
  installPrimitive(system, 'Float', '<=', (ctx, self, args) => {
    return compareNumber(self, args[0], '<=') <= 0;
  });
  installPrimitive(system, 'Float', '>=', (ctx, self, args) => {
    return compareNumber(self, args[0], '>=') >= 0;
  });
  installPrimitive(system, 'Float', '=', (ctx, self, args) => {
    if (typeof args[0] !== 'number' && !(args[0] instanceof STFraction)) return false;
    return compareNumber(self, args[0], '=') === 0;
  });
  installPrimitive(system, 'Float', 'hash', (ctx, self, args) => {
    return hashString(`num:${numberValue(self)}`);
  });
  installPrimitive(system, 'Float', 'isNumber', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Float', 'negated', (ctx, self, args) => {
    return arithmetic(ctx, 0, self, '-');
  });
  installPrimitive(system, 'Float', 'abs', (ctx, self, args) => {
    return numberValue(self) < 0 ? arithmetic(ctx, 0, self, '-') : self;
  });
  installPrimitive(system, 'Float', 'squared', (ctx, self, args) => {
    return arithmetic(ctx, self, self, '*');
  });
  installPrimitive(system, 'Float', 'cubed', (ctx, self, args) => {
    return arithmetic(ctx, arithmetic(ctx, self, self, '*'), self, '*');
  });
  installPrimitive(system, 'Float', 'sign', (ctx, self, args) => {
    const value = numberValue(self);
    return value > 0 ? 1 : value < 0 ? -1 : 0;
  });
  installPrimitive(system, 'Float', 'isZero', (ctx, self, args) => {
    return numberValue(self) === 0;
  });
  installPrimitive(system, 'Float', 'isPositive', (ctx, self, args) => {
    return numberValue(self) > 0;
  });
  installPrimitive(system, 'Float', 'isNegative', (ctx, self, args) => {
    return numberValue(self) < 0;
  });
  installPrimitive(system, 'Float', 'reciprocal', (ctx, self, args) => {
    if (numberValue(self) === 0) signalWith(ctx, 'ZeroDivide', 'Zero has no reciprocal');
    return arithmetic(ctx, 1, self, '/');
  });
  installPrimitive(system, 'Float', 'sqrt', (ctx, self, args) => {
    const value = numberValue(self);
    if (value < 0) signalWith(ctx, 'Error', 'Square root of a negative number');
    return Math.sqrt(value);
  });
  installPrimitive(system, 'Float', 'sin', (ctx, self, args) => {
    return Math.sin(numberValue(self));
  });
  installPrimitive(system, 'Float', 'cos', (ctx, self, args) => {
    return Math.cos(numberValue(self));
  });
  installPrimitive(system, 'Float', 'tan', (ctx, self, args) => {
    return Math.tan(numberValue(self));
  });
  installPrimitive(system, 'Float', 'arcSin', (ctx, self, args) => {
    return Math.asin(numberValue(self));
  });
  installPrimitive(system, 'Float', 'arcCos', (ctx, self, args) => {
    return Math.acos(numberValue(self));
  });
  installPrimitive(system, 'Float', 'arcTan', (ctx, self, args) => {
    return Math.atan(numberValue(self));
  });
  installPrimitive(system, 'Float', 'ln', (ctx, self, args) => {
    const value = numberValue(self);
    if (value <= 0) signalWith(ctx, 'Error', 'ln of non-positive number');
    return Math.log(value);
  });
  installPrimitive(system, 'Float', 'log', (ctx, self, args) => {
    const value = numberValue(self);
    if (value <= 0) signalWith(ctx, 'Error', 'log of non-positive number');
    return Math.log10(value);
  });
  installPrimitive(system, 'Float', 'exp', (ctx, self, args) => {
    return Math.exp(numberValue(self));
  });
  installPrimitive(system, 'Float', '**', (ctx, self, args) => {
    requireNumber(args[0], '**');
    return Math.pow(numberValue(self), numberValue(args[0]));
  });
  installPrimitive(system, 'Float', 'raisedTo:', (ctx, self, args) => {
    requireNumber(args[0], 'raisedTo:');
    if (Number.isInteger(numberValue(self)) && Number.isInteger(numberValue(args[0])) && numberValue(args[0]) >= 0) return Math.pow(numberValue(self), numberValue(args[0]));
    return Math.pow(numberValue(self), numberValue(args[0]));
  });
  installPrimitive(system, 'Float', 'asFloat', (ctx, self, args) => {
    return numberValue(self);
  });
  installPrimitive(system, 'Float', 'floor', (ctx, self, args) => {
    return Math.floor(numberValue(self));
  });
  installPrimitive(system, 'Float', 'ceiling', (ctx, self, args) => {
    return Math.ceil(numberValue(self));
  });
  installPrimitive(system, 'Float', 'rounded', (ctx, self, args) => {
    return Math.round(numberValue(self));
  });
  installPrimitive(system, 'Float', 'truncated', (ctx, self, args) => {
    return Math.trunc(numberValue(self));
  });
  installPrimitive(system, 'Float', 'asInteger', (ctx, self, args) => {
    return Math.trunc(numberValue(self));
  });
  installPrimitive(system, 'Float', 'fractionPart', (ctx, self, args) => {
    const value = numberValue(self);
    return value - Math.trunc(value);
  });
  installPrimitive(system, 'Float', 'integerPart', (ctx, self, args) => {
    return Math.trunc(numberValue(self));
  });
  installPrimitive(system, 'Float', 'closeTo:', (ctx, self, args) => {
    requireNumber(args[0], 'closeTo:');
    return Math.abs(numberValue(self) - numberValue(args[0])) < 0.0000001;
  });
  installPrimitive(system, 'Float', 'closeTo:precision:', (ctx, self, args) => {
    requireNumber(args[0], 'closeTo:precision:');
    return Math.abs(numberValue(self) - numberValue(args[0])) <= Math.abs(numberValue(args[1]));
  });
  installPrimitive(system, 'Float', 'printString', (ctx, self, args) => {
    return String(numberValue(self));
  });
  installPrimitive(system, 'Float', 'displayString', (ctx, self, args) => {
    return String(numberValue(self));
  });
  installPrimitive(system, 'Float', 'asString', (ctx, self, args) => {
    return String(numberValue(self));
  });
  installPrimitive(system, 'Float', '@', (ctx, self, args) => {
    requireNumber(args[0], '@');
    return makePoint(ctx, self, args[0]);
  });
  installPrimitive(system, 'Float', 'to:', (ctx, self, args) => {
    requireNumber(args[0], 'to:');
    return makeInterval(ctx, self, args[0], 1);
  });
  installPrimitive(system, 'Float', 'to:by:', (ctx, self, args) => {
    requireNumber(args[0], 'to:by:');
    requireNumber(args[1], 'to:by:');
    return makeInterval(ctx, self, args[0], args[1]);
  });
  installPrimitive(system, 'Float', 'to:do:', (ctx, self, args) => {
    const stop = requireNumber(args[0], 'to:do:');
    const block = requireBlock(args[1], 'to:do:');
    let count = 0;
    for (let value = numberValue(self); value <= numberValue(stop); value += 1) { count += 1; if (count > ctx.system.iterationLimit) signalWith(ctx, 'Error', 'Iteration limit exceeded'); ctx.callBlock(block, [value]); }
    return self;
  });
  installPrimitive(system, 'Float', 'to:by:do:', (ctx, self, args) => {
    const stop = numberValue(requireNumber(args[0], 'to:by:do:'));
    const step = numberValue(requireNumber(args[1], 'to:by:do:'));
    const block = requireBlock(args[2], 'to:by:do:');
    if (step === 0) throw new ArgumentError('Step must not be zero');
    let count = 0;
    for (let value = numberValue(self); step > 0 ? value <= stop : value >= stop; value += step) { count += 1; if (count > ctx.system.iterationLimit) signalWith(ctx, 'Error', 'Iteration limit exceeded'); ctx.callBlock(block, [value]); }
    return self;
  });
  installPrimitive(system, 'Float', 'isInteger', (ctx, self, args) => {
    return Number.isInteger(numberValue(self)) && !(self instanceof STFraction);
  });
  installPrimitive(system, 'Float', 'isFloat', (ctx, self, args) => {
    return typeof self === 'number' && !Number.isInteger(self);
  });
  installPrimitive(system, 'Float', 'isFraction', (ctx, self, args) => {
    return self instanceof STFraction;
  });
  installPrimitive(system, 'Fraction', '+', (ctx, self, args) => {
    return arithmetic(ctx, self, args[0], '+');
  });
  installPrimitive(system, 'Fraction', '-', (ctx, self, args) => {
    return arithmetic(ctx, self, args[0], '-');
  });
  installPrimitive(system, 'Fraction', '*', (ctx, self, args) => {
    return arithmetic(ctx, self, args[0], '*');
  });
  installPrimitive(system, 'Fraction', '/', (ctx, self, args) => {
    return arithmetic(ctx, self, args[0], '/');
  });
  installPrimitive(system, 'Fraction', '<', (ctx, self, args) => {
    return compareNumber(self, args[0], '<') < 0;
  });
  installPrimitive(system, 'Fraction', '>', (ctx, self, args) => {
    return compareNumber(self, args[0], '>') > 0;
  });
  installPrimitive(system, 'Fraction', '<=', (ctx, self, args) => {
    return compareNumber(self, args[0], '<=') <= 0;
  });
  installPrimitive(system, 'Fraction', '>=', (ctx, self, args) => {
    return compareNumber(self, args[0], '>=') >= 0;
  });
  installPrimitive(system, 'Fraction', '=', (ctx, self, args) => {
    if (typeof args[0] !== 'number' && !(args[0] instanceof STFraction)) return false;
    return compareNumber(self, args[0], '=') === 0;
  });
  installPrimitive(system, 'Fraction', 'hash', (ctx, self, args) => {
    return hashString(`num:${numberValue(self)}`);
  });
  installPrimitive(system, 'Fraction', 'isNumber', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Fraction', 'negated', (ctx, self, args) => {
    return arithmetic(ctx, 0, self, '-');
  });
  installPrimitive(system, 'Fraction', 'abs', (ctx, self, args) => {
    return numberValue(self) < 0 ? arithmetic(ctx, 0, self, '-') : self;
  });
  installPrimitive(system, 'Fraction', 'squared', (ctx, self, args) => {
    return arithmetic(ctx, self, self, '*');
  });
  installPrimitive(system, 'Fraction', 'cubed', (ctx, self, args) => {
    return arithmetic(ctx, arithmetic(ctx, self, self, '*'), self, '*');
  });
  installPrimitive(system, 'Fraction', 'sign', (ctx, self, args) => {
    const value = numberValue(self);
    return value > 0 ? 1 : value < 0 ? -1 : 0;
  });
  installPrimitive(system, 'Fraction', 'isZero', (ctx, self, args) => {
    return numberValue(self) === 0;
  });
  installPrimitive(system, 'Fraction', 'isPositive', (ctx, self, args) => {
    return numberValue(self) > 0;
  });
  installPrimitive(system, 'Fraction', 'isNegative', (ctx, self, args) => {
    return numberValue(self) < 0;
  });
  installPrimitive(system, 'Fraction', 'reciprocal', (ctx, self, args) => {
    if (numberValue(self) === 0) signalWith(ctx, 'ZeroDivide', 'Zero has no reciprocal');
    return arithmetic(ctx, 1, self, '/');
  });
  installPrimitive(system, 'Fraction', 'sqrt', (ctx, self, args) => {
    const value = numberValue(self);
    if (value < 0) signalWith(ctx, 'Error', 'Square root of a negative number');
    return Math.sqrt(value);
  });
  installPrimitive(system, 'Fraction', 'sin', (ctx, self, args) => {
    return Math.sin(numberValue(self));
  });
  installPrimitive(system, 'Fraction', 'cos', (ctx, self, args) => {
    return Math.cos(numberValue(self));
  });
  installPrimitive(system, 'Fraction', 'tan', (ctx, self, args) => {
    return Math.tan(numberValue(self));
  });
  installPrimitive(system, 'Fraction', 'arcSin', (ctx, self, args) => {
    return Math.asin(numberValue(self));
  });
  installPrimitive(system, 'Fraction', 'arcCos', (ctx, self, args) => {
    return Math.acos(numberValue(self));
  });
  installPrimitive(system, 'Fraction', 'arcTan', (ctx, self, args) => {
    return Math.atan(numberValue(self));
  });
  installPrimitive(system, 'Fraction', 'ln', (ctx, self, args) => {
    const value = numberValue(self);
    if (value <= 0) signalWith(ctx, 'Error', 'ln of non-positive number');
    return Math.log(value);
  });
  installPrimitive(system, 'Fraction', 'log', (ctx, self, args) => {
    const value = numberValue(self);
    if (value <= 0) signalWith(ctx, 'Error', 'log of non-positive number');
    return Math.log10(value);
  });
  installPrimitive(system, 'Fraction', 'exp', (ctx, self, args) => {
    return Math.exp(numberValue(self));
  });
  installPrimitive(system, 'Fraction', '**', (ctx, self, args) => {
    requireNumber(args[0], '**');
    return Math.pow(numberValue(self), numberValue(args[0]));
  });
  installPrimitive(system, 'Fraction', 'raisedTo:', (ctx, self, args) => {
    requireNumber(args[0], 'raisedTo:');
    if (Number.isInteger(numberValue(self)) && Number.isInteger(numberValue(args[0])) && numberValue(args[0]) >= 0) return Math.pow(numberValue(self), numberValue(args[0]));
    return Math.pow(numberValue(self), numberValue(args[0]));
  });
  installPrimitive(system, 'Fraction', 'asFloat', (ctx, self, args) => {
    return numberValue(self);
  });
  installPrimitive(system, 'Fraction', 'floor', (ctx, self, args) => {
    return Math.floor(numberValue(self));
  });
  installPrimitive(system, 'Fraction', 'ceiling', (ctx, self, args) => {
    return Math.ceil(numberValue(self));
  });
  installPrimitive(system, 'Fraction', 'rounded', (ctx, self, args) => {
    return Math.round(numberValue(self));
  });
  installPrimitive(system, 'Fraction', 'truncated', (ctx, self, args) => {
    return Math.trunc(numberValue(self));
  });
  installPrimitive(system, 'Fraction', 'asInteger', (ctx, self, args) => {
    return Math.trunc(numberValue(self));
  });
  installPrimitive(system, 'Fraction', 'fractionPart', (ctx, self, args) => {
    const value = numberValue(self);
    return value - Math.trunc(value);
  });
  installPrimitive(system, 'Fraction', 'integerPart', (ctx, self, args) => {
    return Math.trunc(numberValue(self));
  });
  installPrimitive(system, 'Fraction', 'closeTo:', (ctx, self, args) => {
    requireNumber(args[0], 'closeTo:');
    return Math.abs(numberValue(self) - numberValue(args[0])) < 0.0000001;
  });
  installPrimitive(system, 'Fraction', 'closeTo:precision:', (ctx, self, args) => {
    requireNumber(args[0], 'closeTo:precision:');
    return Math.abs(numberValue(self) - numberValue(args[0])) <= Math.abs(numberValue(args[1]));
  });
  installPrimitive(system, 'Fraction', 'printString', (ctx, self, args) => {
    return String(numberValue(self));
  });
  installPrimitive(system, 'Fraction', 'displayString', (ctx, self, args) => {
    return String(numberValue(self));
  });
  installPrimitive(system, 'Fraction', 'asString', (ctx, self, args) => {
    return String(numberValue(self));
  });
  installPrimitive(system, 'Fraction', '@', (ctx, self, args) => {
    requireNumber(args[0], '@');
    return makePoint(ctx, self, args[0]);
  });
  installPrimitive(system, 'Fraction', 'to:', (ctx, self, args) => {
    requireNumber(args[0], 'to:');
    return makeInterval(ctx, self, args[0], 1);
  });
  installPrimitive(system, 'Fraction', 'to:by:', (ctx, self, args) => {
    requireNumber(args[0], 'to:by:');
    requireNumber(args[1], 'to:by:');
    return makeInterval(ctx, self, args[0], args[1]);
  });
  installPrimitive(system, 'Fraction', 'to:do:', (ctx, self, args) => {
    const stop = requireNumber(args[0], 'to:do:');
    const block = requireBlock(args[1], 'to:do:');
    let count = 0;
    for (let value = numberValue(self); value <= numberValue(stop); value += 1) { count += 1; if (count > ctx.system.iterationLimit) signalWith(ctx, 'Error', 'Iteration limit exceeded'); ctx.callBlock(block, [value]); }
    return self;
  });
  installPrimitive(system, 'Fraction', 'to:by:do:', (ctx, self, args) => {
    const stop = numberValue(requireNumber(args[0], 'to:by:do:'));
    const step = numberValue(requireNumber(args[1], 'to:by:do:'));
    const block = requireBlock(args[2], 'to:by:do:');
    if (step === 0) throw new ArgumentError('Step must not be zero');
    let count = 0;
    for (let value = numberValue(self); step > 0 ? value <= stop : value >= stop; value += step) { count += 1; if (count > ctx.system.iterationLimit) signalWith(ctx, 'Error', 'Iteration limit exceeded'); ctx.callBlock(block, [value]); }
    return self;
  });
  installPrimitive(system, 'Fraction', 'isInteger', (ctx, self, args) => {
    return Number.isInteger(numberValue(self)) && !(self instanceof STFraction);
  });
  installPrimitive(system, 'Fraction', 'isFloat', (ctx, self, args) => {
    return typeof self === 'number' && !Number.isInteger(self);
  });
  installPrimitive(system, 'Fraction', 'isFraction', (ctx, self, args) => {
    return self instanceof STFraction;
  });
  installPrimitive(system, 'Integer', '//', (ctx, self, args) => {
    const divisor = requireNumber(args[0], '//');
    if (numberValue(divisor) === 0) signalWith(ctx, 'ZeroDivide', 'Division by zero');
    return Math.floor(self / numberValue(divisor));
  });
  installPrimitive(system, 'Integer', '\\\\', (ctx, self, args) => {
    const divisor = requireNumber(args[0], '\\\\');
    if (numberValue(divisor) === 0) signalWith(ctx, 'ZeroDivide', 'Division by zero');
    return self - Math.floor(self / numberValue(divisor)) * numberValue(divisor);
  });
  installPrimitive(system, 'Integer', 'rem:', (ctx, self, args) => {
    const divisor = requireInteger(args[0], 'rem:');
    if (divisor === 0) signalWith(ctx, 'ZeroDivide', 'Division by zero');
    return self % divisor;
  });
  installPrimitive(system, 'Integer', 'quo:', (ctx, self, args) => {
    const divisor = requireNumber(args[0], 'quo:');
    if (numberValue(divisor) === 0) signalWith(ctx, 'ZeroDivide', 'Division by zero');
    return Math.trunc(self / numberValue(divisor));
  });
  installPrimitive(system, 'Integer', 'gcd:', (ctx, self, args) => {
    return greatestCommonDivisor(self, requireInteger(args[0], 'gcd:'));
  });
  installPrimitive(system, 'Integer', 'lcm:', (ctx, self, args) => {
    return leastCommonMultiple(self, requireInteger(args[0], 'lcm:'));
  });
  installPrimitive(system, 'Integer', 'factorial', (ctx, self, args) => {
    if (self < 0) signalWith(ctx, 'Error', 'Factorial of a negative number');
    let result = 1;
    for (let value = 2; value <= self; value += 1) result *= value;
    return result;
  });
  installPrimitive(system, 'Integer', 'even', (ctx, self, args) => {
    return self % 2 === 0;
  });
  installPrimitive(system, 'Integer', 'odd', (ctx, self, args) => {
    return Math.abs(self % 2) === 1;
  });
  installPrimitive(system, 'Integer', 'isEven', (ctx, self, args) => {
    return self % 2 === 0;
  });
  installPrimitive(system, 'Integer', 'isOdd', (ctx, self, args) => {
    return Math.abs(self % 2) === 1;
  });
  installPrimitive(system, 'Integer', 'timesRepeat:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'timesRepeat:');
    for (let index = 0; index < self; index += 1) ctx.callBlock(block, []);
    return self;
  });
  installPrimitive(system, 'Integer', 'bitAnd:', (ctx, self, args) => {
    return self & requireInteger(args[0], 'bitAnd:');
  });
  installPrimitive(system, 'Integer', 'bitOr:', (ctx, self, args) => {
    return self | requireInteger(args[0], 'bitOr:');
  });
  installPrimitive(system, 'Integer', 'bitXor:', (ctx, self, args) => {
    return self ^ requireInteger(args[0], 'bitXor:');
  });
  installPrimitive(system, 'Integer', 'bitShift:', (ctx, self, args) => {
    const shift = requireInteger(args[0], 'bitShift:');
    return shift >= 0 ? self << shift : self >> -shift;
  });
  installPrimitive(system, 'Integer', '<<', (ctx, self, args) => {
    return self << requireInteger(args[0], '<<');
  });
  installPrimitive(system, 'Integer', '>>', (ctx, self, args) => {
    return self >> requireInteger(args[0], '>>');
  });
  installPrimitive(system, 'Integer', 'bitInvert', (ctx, self, args) => {
    return ~self;
  });
  installPrimitive(system, 'Integer', 'bitCount', (ctx, self, args) => {
    let value = Math.abs(self);
    let count = 0;
    while (value > 0) { count += value & 1; value >>= 1; }
    return count;
  });
  installPrimitive(system, 'Integer', 'isPrime', (ctx, self, args) => {
    if (self < 2) return false;
    for (let divisor = 2; divisor * divisor <= self; divisor += 1) { if (self % divisor === 0) return false; }
    return true;
  });
  installPrimitive(system, 'Integer', 'nextPrime', (ctx, self, args) => {
    let candidate = Math.max(2, self + 1);
    while (true) { let prime = true; for (let divisor = 2; divisor * divisor <= candidate; divisor += 1) { if (candidate % divisor === 0) { prime = false; break; } } if (prime) return candidate; candidate += 1; }
  });
  installPrimitive(system, 'Integer', 'primesUpTo', (ctx, self, args) => {
    const primes = [];
    for (let candidate = 2; candidate <= self; candidate += 1) { let prime = true; for (let divisor = 2; divisor * divisor <= candidate; divisor += 1) { if (candidate % divisor === 0) { prime = false; break; } } if (prime) primes.push(candidate); }
    return primes;
  });
  installPrimitive(system, 'Integer', 'divisors', (ctx, self, args) => {
    if (self === 0) return [];
    const result = [];
    for (let divisor = 1; divisor <= Math.abs(self); divisor += 1) { if (self % divisor === 0) result.push(divisor); }
    return result;
  });
  installPrimitive(system, 'Integer', 'digits', (ctx, self, args) => {
    return String(Math.abs(self)).split('').map((digit) => Number(digit));
  });
  installPrimitive(system, 'Integer', 'digitSum', (ctx, self, args) => {
    return String(Math.abs(self)).split('').reduce((sum, digit) => sum + Number(digit), 0);
  });
  installPrimitive(system, 'Integer', 'fibonacci', (ctx, self, args) => {
    if (self < 0) signalWith(ctx, 'Error', 'Fibonacci of a negative number');
    let a = 0;
    let b = 1;
    for (let index = 0; index < self; index += 1) { const next = a + b; a = b; b = next; }
    return a;
  });
  installPrimitive(system, 'Integer', 'triangular', (ctx, self, args) => {
    return self * (self + 1) / 2;
  });
  installPrimitive(system, 'Integer', 'isPowerOfTwo', (ctx, self, args) => {
    return self > 0 && (self & (self - 1)) === 0;
  });
  installPrimitive(system, 'Integer', 'asCharacter', (ctx, self, args) => {
    return characterFromCodePoint(self);
  });
  installPrimitive(system, 'Integer', 'asFraction', (ctx, self, args) => {
    return self;
  });
  installPrimitive(system, 'Integer', 'printStringBase:', (ctx, self, args) => {
    const base = requireInteger(args[0], 'printStringBase:');
    if (base < 2 || base > 36) throw new ArgumentError('Base must be 2..36');
    return self.toString(base).toUpperCase();
  });
  installPrimitive(system, 'Integer', 'hex', (ctx, self, args) => {
    return self.toString(16).toUpperCase();
  });
  installPrimitive(system, 'Integer', 'octal', (ctx, self, args) => {
    return self.toString(8);
  });
  installPrimitive(system, 'Integer', 'binary', (ctx, self, args) => {
    return self.toString(2);
  });
  installPrimitive(system, 'Integer', 'upTo:', (ctx, self, args) => {
    return makeInterval(ctx, self, requireInteger(args[0], 'upTo:'), 1);
  });
  installPrimitive(system, 'Integer', 'downTo:', (ctx, self, args) => {
    return makeInterval(ctx, self, requireInteger(args[0], 'downTo:'), -1);
  });
  installPrimitive(system, 'Float', 'isNaN', (ctx, self, args) => {
    return Number.isNaN(self);
  });
  installPrimitive(system, 'Float', 'isInfinite', (ctx, self, args) => {
    return self === Infinity || self === -Infinity;
  });
  installPrimitive(system, 'Float', 'isFinite', (ctx, self, args) => {
    return Number.isFinite(self);
  });
  installPrimitive(system, 'Float', 'asFraction', (ctx, self, args) => {
    const denominator = 1000000;
    return STFraction.create(Math.round(self * denominator), denominator);
  });
  installPrimitive(system, 'Float', 'printString', (ctx, self, args) => {
    if (Number.isNaN(self)) return 'Float nan';
    if (self === Infinity) return 'Float infinity';
    if (self === -Infinity) return 'Float negativeInfinity';
    return String(self);
  });
  installPrimitive(system, 'Fraction', 'numerator', (ctx, self, args) => {
    return self.numerator;
  });
  installPrimitive(system, 'Fraction', 'denominator', (ctx, self, args) => {
    return self.denominator;
  });
  installPrimitive(system, 'Fraction', 'asFraction', (ctx, self, args) => {
    return self;
  });
  installPrimitive(system, 'Fraction', 'printString', (ctx, self, args) => {
    return self.toString();
  });
  installPrimitive(system, 'Fraction', 'hash', (ctx, self, args) => {
    return hashString(`frac:${self.numerator}/${self.denominator}`);
  });
  installPrimitive(system, 'Character', 'isCharacter', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Character', 'codePoint', (ctx, self, args) => {
    return self.codePoint;
  });
  installPrimitive(system, 'Character', 'asInteger', (ctx, self, args) => {
    return self.codePoint;
  });
  installPrimitive(system, 'Character', 'value', (ctx, self, args) => {
    return self.codePoint;
  });
  installPrimitive(system, 'Character', 'asString', (ctx, self, args) => {
    return self.char;
  });
  installPrimitive(system, 'Character', 'asSymbol', (ctx, self, args) => {
    return internSymbol(self.char);
  });
  installPrimitive(system, 'Character', 'printString', (ctx, self, args) => {
    return `$${self.char}`;
  });
  installPrimitive(system, 'Character', 'displayString', (ctx, self, args) => {
    return self.char;
  });
  installPrimitive(system, 'Character', 'isDigit', (ctx, self, args) => {
    return self.isDigit;
  });
  installPrimitive(system, 'Character', 'isLetter', (ctx, self, args) => {
    return self.isLetter;
  });
  installPrimitive(system, 'Character', 'isVowel', (ctx, self, args) => {
    return self.isVowel;
  });
  installPrimitive(system, 'Character', 'isWhitespace', (ctx, self, args) => {
    return self.isWhitespace;
  });
  installPrimitive(system, 'Character', 'isSeparator', (ctx, self, args) => {
    return self.isWhitespace;
  });
  installPrimitive(system, 'Character', 'isUppercase', (ctx, self, args) => {
    return self.isUppercase;
  });
  installPrimitive(system, 'Character', 'isLowercase', (ctx, self, args) => {
    return self.isLowercase;
  });
  installPrimitive(system, 'Character', 'isAlphaNumeric', (ctx, self, args) => {
    return self.isLetter || self.isDigit;
  });
  installPrimitive(system, 'Character', 'uppercase', (ctx, self, args) => {
    return self.uppercase();
  });
  installPrimitive(system, 'Character', 'lowercase', (ctx, self, args) => {
    return self.lowercase();
  });
  installPrimitive(system, 'Character', 'digitValue', (ctx, self, args) => {
    return self.isDigit ? self.codePoint - 48 : -1;
  });
  installPrimitive(system, 'Character', '<', (ctx, self, args) => {
    if (!(args[0] instanceof STCharacter)) throw new ArgumentError('Expected a Character');
    return self.codePoint < args[0].codePoint;
  });
  installPrimitive(system, 'Character', '=', (ctx, self, args) => {
    return args[0] instanceof STCharacter && self.codePoint === args[0].codePoint;
  });
  installPrimitive(system, 'Character', 'hash', (ctx, self, args) => {
    return self.codePoint;
  });
  installPrimitive(system, 'Character', 'to:', (ctx, self, args) => {
    if (!(args[0] instanceof STCharacter)) throw new ArgumentError('Expected a Character');
    const result = [];
    for (let code = self.codePoint; code <= args[0].codePoint; code += 1) result.push(characterFromCodePoint(code));
    return result;
  });
  installPrimitive(system, 'Character', 'value:', (ctx, self, args) => {
    return characterFromCodePoint(requireInteger(args[0], 'value:'));
  }, true);
  installPrimitive(system, 'Symbol', 'isSymbol', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Symbol', 'asString', (ctx, self, args) => {
    return self.name;
  });
  installPrimitive(system, 'Symbol', 'printString', (ctx, self, args) => {
    return `#${self.name}`;
  });
  installPrimitive(system, 'Symbol', 'displayString', (ctx, self, args) => {
    return self.name;
  });
  installPrimitive(system, 'Symbol', 'arity', (ctx, self, args) => {
    return self.arity;
  });
  installPrimitive(system, 'Symbol', 'numArgs', (ctx, self, args) => {
    return self.arity;
  });
  installPrimitive(system, 'Symbol', 'isKeyword', (ctx, self, args) => {
    return self.isKeyword;
  });
  installPrimitive(system, 'Symbol', 'isBinary', (ctx, self, args) => {
    return self.isBinary;
  });
  installPrimitive(system, 'Symbol', 'isUnary', (ctx, self, args) => {
    return self.isUnary;
  });
  installPrimitive(system, 'Symbol', 'keywords', (ctx, self, args) => {
    return self.keywords().map((keyword) => internSymbol(keyword));
  });
  installPrimitive(system, 'Symbol', 'size', (ctx, self, args) => {
    return self.name.length;
  });
  installPrimitive(system, 'Symbol', '=', (ctx, self, args) => {
    return args[0] instanceof STSymbol && self.name === args[0].name;
  });
  installPrimitive(system, 'Symbol', 'hash', (ctx, self, args) => {
    return hashString(`sym:${self.name}`);
  });
  installPrimitive(system, 'Symbol', '<', (ctx, self, args) => {
    if (!(args[0] instanceof STSymbol)) throw new ArgumentError('Expected a Symbol');
    return self.name < args[0].name;
  });
  installPrimitive(system, 'Symbol', ',', (ctx, self, args) => {
    return internSymbol(self.name + requireString(args[0], ','));
  });
  installPrimitive(system, 'Symbol', 'intern:', (ctx, self, args) => {
    return internSymbol(requireString(args[0], 'intern:'));
  }, true);
  installPrimitive(system, 'Symbol', 'allSymbols', (ctx, self, args) => {
    return makeSet(ctx, ctx.system.classNames().map((name) => internSymbol(name)));
  }, true);
  stMethod(system, 'Integer', `sumToSelf | total | total := 0. 1 to: self do: [:each | total := total + each]. ^total`);
  stMethod(system, 'Number', `isBetween: low and: high ^self between: low and: high`);
  stMethod(system, 'Integer', `isDivisibleBy: aNumber ^(self \\\\ aNumber) = 0`);
}
export function registerCoreCollections(system) {
  installPrimitive(system, 'Collection', 'isCollection', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Collection', 'do:', (ctx, self, args) => {
    return ctx.send(self, 'subclassResponsibility', []);
  });
  installPrimitive(system, 'Collection', 'size', (ctx, self, args) => {
    let count = 0;
    eachItem(ctx, self, () => { count += 1; });
    return count;
  });
  installPrimitive(system, 'Collection', 'isEmpty', (ctx, self, args) => {
    return ctx.send(self, 'size', []) === 0;
  });
  installPrimitive(system, 'Collection', 'notEmpty', (ctx, self, args) => {
    return ctx.send(self, 'size', []) > 0;
  });
  installPrimitive(system, 'Collection', 'collect:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'collect:');
    const items = collectionItems(ctx, self).map((item) => ctx.callBlock(block, [item]));
    return speciesResult(ctx, self, items);
  });
  installPrimitive(system, 'Collection', 'select:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'select:');
    const items = collectionItems(ctx, self).filter((item) => requireBoolean(ctx.callBlock(block, [item]), 'select:'));
    return speciesResult(ctx, self, items);
  });
  installPrimitive(system, 'Collection', 'reject:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'reject:');
    const items = collectionItems(ctx, self).filter((item) => !requireBoolean(ctx.callBlock(block, [item]), 'reject:'));
    return speciesResult(ctx, self, items);
  });
  installPrimitive(system, 'Collection', 'detect:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'detect:');
    for (const item of collectionItems(ctx, self)) { if (requireBoolean(ctx.callBlock(block, [item]), 'detect:')) return item; }
    signalWith(ctx, 'Error', 'No element satisfies the condition');
  });
  installPrimitive(system, 'Collection', 'detect:ifNone:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'detect:ifNone:');
    for (const item of collectionItems(ctx, self)) { if (requireBoolean(ctx.callBlock(block, [item]), 'detect:ifNone:')) return item; }
    return ctx.callBlock(requireBlock(args[1], 'detect:ifNone:'), []);
  });
  installPrimitive(system, 'Collection', 'inject:into:', (ctx, self, args) => {
    let result = args[0];
    const block = requireBlock(args[1], 'inject:into:');
    for (const item of collectionItems(ctx, self)) result = ctx.callBlock(block, [result, item]);
    return result;
  });
  installPrimitive(system, 'Collection', 'includes:', (ctx, self, args) => {
    return collectionItems(ctx, self).some((item) => ctx.equals(item, args[0]));
  });
  installPrimitive(system, 'Collection', 'occurrencesOf:', (ctx, self, args) => {
    return collectionItems(ctx, self).filter((item) => ctx.equals(item, args[0])).length;
  });
  installPrimitive(system, 'Collection', 'count:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'count:');
    return collectionItems(ctx, self).filter((item) => requireBoolean(ctx.callBlock(block, [item]), 'count:')).length;
  });
  installPrimitive(system, 'Collection', 'allSatisfy:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'allSatisfy:');
    return collectionItems(ctx, self).every((item) => requireBoolean(ctx.callBlock(block, [item]), 'allSatisfy:'));
  });
  installPrimitive(system, 'Collection', 'anySatisfy:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'anySatisfy:');
    return collectionItems(ctx, self).some((item) => requireBoolean(ctx.callBlock(block, [item]), 'anySatisfy:'));
  });
  installPrimitive(system, 'Collection', 'noneSatisfy:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'noneSatisfy:');
    return !collectionItems(ctx, self).some((item) => requireBoolean(ctx.callBlock(block, [item]), 'noneSatisfy:'));
  });
  installPrimitive(system, 'Collection', 'sum', (ctx, self, args) => {
    const items = collectionItems(ctx, self);
    if (items.length === 0) return 0;
    return items.reduce((total, item) => arithmetic(ctx, total, item, '+'), 0);
  });
  installPrimitive(system, 'Collection', 'average', (ctx, self, args) => {
    const items = collectionItems(ctx, self);
    if (items.length === 0) signalWith(ctx, 'Error', 'Average of an empty collection');
    const total = items.reduce((sum, item) => arithmetic(ctx, sum, item, '+'), 0);
    return arithmetic(ctx, total, items.length, '/');
  });
  installPrimitive(system, 'Collection', 'min', (ctx, self, args) => {
    const items = collectionItems(ctx, self);
    if (items.length === 0) signalWith(ctx, 'Error', 'min of an empty collection');
    return items.reduce((best, item) => (ctx.compare(item, best) < 0 ? item : best));
  });
  installPrimitive(system, 'Collection', 'max', (ctx, self, args) => {
    const items = collectionItems(ctx, self);
    if (items.length === 0) signalWith(ctx, 'Error', 'max of an empty collection');
    return items.reduce((best, item) => (ctx.compare(item, best) > 0 ? item : best));
  });
  installPrimitive(system, 'Collection', 'asArray', (ctx, self, args) => {
    return collectionItems(ctx, self);
  });
  installPrimitive(system, 'Collection', 'asOrderedCollection', (ctx, self, args) => {
    return makeOrdered(ctx, collectionItems(ctx, self));
  });
  installPrimitive(system, 'Collection', 'asSet', (ctx, self, args) => {
    return makeSet(ctx, collectionItems(ctx, self));
  });
  installPrimitive(system, 'Collection', 'asBag', (ctx, self, args) => {
    return makeBag(ctx, collectionItems(ctx, self));
  });
  installPrimitive(system, 'Collection', 'asSortedCollection', (ctx, self, args) => {
    const sorted = basicNew(ctx.system, 'SortedCollection');
    sorted.native = { items: sortItems(ctx, collectionItems(ctx, self)), sortBlock: null }
    return sorted;
  });
  installPrimitive(system, 'Collection', 'sorted', (ctx, self, args) => {
    return speciesResult(ctx, self, sortItems(ctx, collectionItems(ctx, self)));
  });
  installPrimitive(system, 'Collection', 'sorted:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'sorted:');
    return speciesResult(ctx, self, sortItems(ctx, collectionItems(ctx, self), block));
  });
  installPrimitive(system, 'Collection', 'reversed', (ctx, self, args) => {
    return speciesResult(ctx, self, [...collectionItems(ctx, self)].reverse());
  });
  installPrimitive(system, 'Collection', 'copyWith:', (ctx, self, args) => {
    return speciesResult(ctx, self, [...collectionItems(ctx, self), args[0]]);
  });
  installPrimitive(system, 'Collection', 'copyWithout:', (ctx, self, args) => {
    return speciesResult(ctx, self, collectionItems(ctx, self).filter((item) => !ctx.equals(item, args[0])));
  });
  installPrimitive(system, 'Collection', 'copyWithoutAll:', (ctx, self, args) => {
    const removed = collectionItems(ctx, args[0]);
    return speciesResult(ctx, self, collectionItems(ctx, self).filter((item) => !removed.some((other) => ctx.equals(item, other))));
  });
  installPrimitive(system, 'Collection', 'withIndexDo:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'withIndexDo:');
    collectionItems(ctx, self).forEach((item, index) => ctx.callBlock(block, [item, index + 1]));
    return self;
  });
  installPrimitive(system, 'Collection', 'doWithIndex:', (ctx, self, args) => {
    return ctx.send(self, 'withIndexDo:', [args[0]]);
  });
  installPrimitive(system, 'Collection', 'join:', (ctx, self, args) => {
    const separator = requireString(args[0], 'join:');
    return collectionItems(ctx, self).map((item) => ctx.send(item, 'displayString', [])).join(separator);
  });
  installPrimitive(system, 'Collection', 'first:', (ctx, self, args) => {
    const count = requireInteger(args[0], 'first:');
    return speciesResult(ctx, self, collectionItems(ctx, self).slice(0, Math.max(0, count)));
  });
  installPrimitive(system, 'Collection', 'take:', (ctx, self, args) => {
    return ctx.send(self, 'first:', [args[0]]);
  });
  installPrimitive(system, 'Collection', 'drop:', (ctx, self, args) => {
    const count = requireInteger(args[0], 'drop:');
    return speciesResult(ctx, self, collectionItems(ctx, self).slice(Math.max(0, count)));
  });
  installPrimitive(system, 'Collection', 'zip:with:', (ctx, self, args) => {
    const left = collectionItems(ctx, self);
    const right = collectionItems(ctx, args[0]);
    const block = requireBlock(args[1], 'zip:with:');
    const result = [];
    for (let index = 0; index < Math.min(left.length, right.length); index += 1) result.push(ctx.callBlock(block, [left[index], right[index]]));
    return result;
  });
  installPrimitive(system, 'Collection', 'groupsOf:', (ctx, self, args) => {
    const size = requireInteger(args[0], 'groupsOf:');
    if (size <= 0) throw new ArgumentError('Group size must be positive');
    const items = collectionItems(ctx, self);
    const groups = [];
    for (let index = 0; index < items.length; index += size) groups.push(items.slice(index, index + size));
    return groups;
  });
  installPrimitive(system, 'Collection', 'pairsDo:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'pairsDo:');
    const items = collectionItems(ctx, self);
    for (let index = 0; index + 1 < items.length; index += 2) ctx.callBlock(block, [items[index], items[index + 1]]);
    return self;
  });
  installPrimitive(system, 'Collection', 'addAll:', (ctx, self, args) => {
    for (const item of collectionItems(ctx, args[0])) ctx.send(self, 'add:', [item]);
    return args[0];
  });
  installPrimitive(system, 'SequenceableCollection', 'first', (ctx, self, args) => {
    const items = collectionItems(ctx, self);
    if (items.length === 0) signalWith(ctx, 'Error', 'first of an empty collection');
    return items[0];
  });
  installPrimitive(system, 'SequenceableCollection', 'last', (ctx, self, args) => {
    const items = collectionItems(ctx, self);
    if (items.length === 0) signalWith(ctx, 'Error', 'last of an empty collection');
    return items[items.length - 1];
  });
  installPrimitive(system, 'SequenceableCollection', 'at:', (ctx, self, args) => {
    const items = collectionItems(ctx, self);
    return items[checkIndex(args[0], items.length, 'at:')];
  });
  installPrimitive(system, 'SequenceableCollection', 'at:ifAbsent:', (ctx, self, args) => {
    const items = collectionItems(ctx, self);
    const index = requireInteger(args[0], 'at:ifAbsent:');
    if (index < 1 || index > items.length) return ctx.callBlock(requireBlock(args[1], 'at:ifAbsent:'), []);
    return items[index - 1];
  });
  installPrimitive(system, 'SequenceableCollection', 'copyFrom:to:', (ctx, self, args) => {
    const items = collectionItems(ctx, self);
    const from = requireInteger(args[0], 'copyFrom:to:');
    const to = requireInteger(args[1], 'copyFrom:to:');
    return speciesResult(ctx, self, items.slice(Math.max(0, from - 1), Math.max(0, to)));
  });
  installPrimitive(system, 'SequenceableCollection', 'indexOf:', (ctx, self, args) => {
    const items = collectionItems(ctx, self);
    const index = items.findIndex((item) => ctx.equals(item, args[0]));
    return index + 1;
  });
  installPrimitive(system, 'SequenceableCollection', 'indexOf:ifAbsent:', (ctx, self, args) => {
    const items = collectionItems(ctx, self);
    const index = items.findIndex((item) => ctx.equals(item, args[0]));
    if (index === -1) return ctx.callBlock(requireBlock(args[1], 'indexOf:ifAbsent:'), []);
    return index + 1;
  });
  installPrimitive(system, 'Array', 'isArray', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Array', 'size', (ctx, self, args) => {
    return self.length;
  });
  installPrimitive(system, 'Array', 'do:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'do:');
    for (const item of [...self]) ctx.callBlock(block, [item]);
    return self;
  });
  installPrimitive(system, 'Array', 'at:', (ctx, self, args) => {
    return self[checkIndex(args[0], self.length, 'at:')];
  });
  installPrimitive(system, 'Array', 'at:put:', (ctx, self, args) => {
    self[checkIndex(args[0], self.length, 'at:put:')] = args[1];
    return args[1];
  });
  installPrimitive(system, 'Array', 'atAllPut:', (ctx, self, args) => {
    for (let index = 0; index < self.length; index += 1) self[index] = args[0];
    return self;
  });
  installPrimitive(system, 'Array', '=', (ctx, self, args) => {
    if (!Array.isArray(args[0])) return false;
    return self.length === args[0].length && self.every((item, index) => ctx.equals(item, args[0][index]));
  });
  installPrimitive(system, 'Array', 'hash', (ctx, self, args) => {
    return hashString(self.map((item) => hashKeyOf(item)).join(','));
  });
  installPrimitive(system, 'Array', ',', (ctx, self, args) => {
    return [...self, ...collectionItems(ctx, args[0])];
  });
  installPrimitive(system, 'Array', 'sort', (ctx, self, args) => {
    const sorted = sortItems(ctx, self);
    for (let index = 0; index < self.length; index += 1) self[index] = sorted[index];
    return self;
  });
  installPrimitive(system, 'Array', 'reverse', (ctx, self, args) => {
    self.reverse();
    return self;
  });
  installPrimitive(system, 'Array', 'printString', (ctx, self, args) => {
    return `#(${self.map((item) => ctx.printString(item)).join(' ')})`;
  });
  installPrimitive(system, 'Array', 'with:', (ctx, self, args) => {
    return [args[0]];
  }, true);
  installPrimitive(system, 'Array', 'with:with:', (ctx, self, args) => {
    return [args[0], args[1]];
  }, true);
  installPrimitive(system, 'Array', 'with:with:with:', (ctx, self, args) => {
    return [args[0], args[1], args[2]];
  }, true);
  installPrimitive(system, 'Array', 'withAll:', (ctx, self, args) => {
    return collectionItems(ctx, args[0]);
  }, true);
  installPrimitive(system, 'String', 'isString', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'String', 'size', (ctx, self, args) => {
    return [...self].length;
  });
  installPrimitive(system, 'String', 'do:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'do:');
    for (const char of self) ctx.callBlock(block, [characterFor(char)]);
    return self;
  });
  installPrimitive(system, 'String', 'at:', (ctx, self, args) => {
    const chars = [...self];
    return characterFor(chars[checkIndex(args[0], chars.length, 'at:')]);
  });
  installPrimitive(system, 'String', 'at:put:', (ctx, self, args) => {
    signalWith(ctx, 'Error', 'Strings are immutable in PawSmalltalk; use copyReplaceFrom:to:with:');
  });
  installPrimitive(system, 'String', ',', (ctx, self, args) => {
    return self + requireString(args[0], ',');
  });
  installPrimitive(system, 'String', '=', (ctx, self, args) => {
    return typeof args[0] === 'string' && self === args[0];
  });
  installPrimitive(system, 'String', '<', (ctx, self, args) => {
    return self < requireString(args[0], '<');
  });
  installPrimitive(system, 'String', 'hash', (ctx, self, args) => {
    return hashString(self);
  });
  installPrimitive(system, 'String', 'printString', (ctx, self, args) => {
    return `'${self.replaceAll("'", "''")}'`;
  });
  installPrimitive(system, 'String', 'displayString', (ctx, self, args) => {
    return self;
  });
  installPrimitive(system, 'String', 'asString', (ctx, self, args) => {
    return self;
  });
  installPrimitive(system, 'String', 'asSymbol', (ctx, self, args) => {
    return internSymbol(self);
  });
  installPrimitive(system, 'String', 'asUppercase', (ctx, self, args) => {
    return self.toUpperCase();
  });
  installPrimitive(system, 'String', 'asLowercase', (ctx, self, args) => {
    return self.toLowerCase();
  });
  installPrimitive(system, 'String', 'capitalized', (ctx, self, args) => {
    return self.length === 0 ? self : self[0].toUpperCase() + self.slice(1);
  });
  installPrimitive(system, 'String', 'trim', (ctx, self, args) => {
    return self.trim();
  });
  installPrimitive(system, 'String', 'trimLeft', (ctx, self, args) => {
    return self.trimStart();
  });
  installPrimitive(system, 'String', 'trimRight', (ctx, self, args) => {
    return self.trimEnd();
  });
  installPrimitive(system, 'String', 'beginsWith:', (ctx, self, args) => {
    return self.startsWith(requireString(args[0], 'beginsWith:'));
  });
  installPrimitive(system, 'String', 'endsWith:', (ctx, self, args) => {
    return self.endsWith(requireString(args[0], 'endsWith:'));
  });
  installPrimitive(system, 'String', 'includesSubstring:', (ctx, self, args) => {
    return self.includes(requireString(args[0], 'includesSubstring:'));
  });
  installPrimitive(system, 'String', 'indexOfSubstring:', (ctx, self, args) => {
    return self.indexOf(requireString(args[0], 'indexOfSubstring:')) + 1;
  });
  installPrimitive(system, 'String', 'splitBy:', (ctx, self, args) => {
    const separator = requireString(args[0], 'splitBy:');
    return separator === '' ? [...self] : self.split(separator);
  });
  installPrimitive(system, 'String', 'lines', (ctx, self, args) => {
    return self.split(/\r?\n/);
  });
  installPrimitive(system, 'String', 'words', (ctx, self, args) => {
    return self.split(/\s+/).filter((word) => word.length > 0);
  });
  installPrimitive(system, 'String', 'repeat:', (ctx, self, args) => {
    const count = requireInteger(args[0], 'repeat:');
    if (count < 0) throw new ArgumentError('Repeat count must not be negative');
    return self.repeat(count);
  });
  installPrimitive(system, 'String', 'reversed', (ctx, self, args) => {
    return [...self].reverse().join('');
  });
  installPrimitive(system, 'String', 'copyFrom:to:', (ctx, self, args) => {
    const chars = [...self];
    const from = requireInteger(args[0], 'copyFrom:to:');
    const to = requireInteger(args[1], 'copyFrom:to:');
    return chars.slice(Math.max(0, from - 1), Math.max(0, to)).join('');
  });
  installPrimitive(system, 'String', 'copyReplaceAll:with:', (ctx, self, args) => {
    return self.split(requireString(args[0], 'copyReplaceAll:with:')).join(requireString(args[1], 'copyReplaceAll:with:'));
  });
  installPrimitive(system, 'String', 'asNumber', (ctx, self, args) => {
    const text = self.trim();
    if (/^-?\d+$/.test(text)) return Number.parseInt(text, 10);
    const value = Number.parseFloat(text);
    if (Number.isNaN(value)) signalWith(ctx, 'Error', `Cannot parse number from '${self}'`);
    return value;
  });
  installPrimitive(system, 'String', 'asInteger', (ctx, self, args) => {
    const value = Number.parseInt(self.trim(), 10);
    if (Number.isNaN(value)) signalWith(ctx, 'Error', `Cannot parse integer from '${self}'`);
    return value;
  });
  installPrimitive(system, 'String', 'padLeft:', (ctx, self, args) => {
    const width = requireInteger(args[0], 'padLeft:');
    return self.padStart(width, ' ');
  });
  installPrimitive(system, 'String', 'padLeft:with:', (ctx, self, args) => {
    const width = requireInteger(args[0], 'padLeft:with:');
    return self.padStart(width, requireString(args[1], 'padLeft:with:'));
  });
  installPrimitive(system, 'String', 'padRight:', (ctx, self, args) => {
    const width = requireInteger(args[0], 'padRight:');
    return self.padEnd(width, ' ');
  });
  installPrimitive(system, 'String', 'format:', (ctx, self, args) => {
    const values = collectionItems(ctx, args[0]);
    return self.replace(/\{(\d+)\}/g, (match, index) => ctx.send(values[Number(index) - 1], 'displayString', []));
  });
  installPrimitive(system, 'String', 'first', (ctx, self, args) => {
    if (self.length === 0) signalWith(ctx, 'Error', 'first of an empty string');
    return characterFor([...self][0]);
  });
  installPrimitive(system, 'String', 'last', (ctx, self, args) => {
    const chars = [...self];
    if (chars.length === 0) signalWith(ctx, 'Error', 'last of an empty string');
    return characterFor(chars[chars.length - 1]);
  });
  installPrimitive(system, 'String', 'asArray', (ctx, self, args) => {
    return [...self].map((char) => characterFor(char));
  });
  installPrimitive(system, 'String', 'isEmpty', (ctx, self, args) => {
    return self.length === 0;
  });
  installPrimitive(system, 'String', 'notEmpty', (ctx, self, args) => {
    return self.length > 0;
  });
  installPrimitive(system, 'String', 'with:', (ctx, self, args) => {
    return requireString(args[0], 'with:');
  }, true);
  installPrimitive(system, 'ByteArray', 'size', (ctx, self, args) => {
    return self.native.bytes.length;
  });
  installPrimitive(system, 'ByteArray', 'do:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'do:');
    for (const byte of [...self.native.bytes]) ctx.callBlock(block, [byte]);
    return self;
  });
  installPrimitive(system, 'ByteArray', 'at:', (ctx, self, args) => {
    return self.native.bytes[checkIndex(args[0], self.native.bytes.length, 'at:')];
  });
  installPrimitive(system, 'ByteArray', 'at:put:', (ctx, self, args) => {
    const value = requireInteger(args[1], 'at:put:');
    if (value < 0 || value > 255) throw new ArgumentError('Byte out of range');
    self.native.bytes[checkIndex(args[0], self.native.bytes.length, 'at:put:')] = value;
    return value;
  });
  installPrimitive(system, 'ByteArray', 'asString', (ctx, self, args) => {
    return String.fromCharCode(...self.native.bytes);
  });
  installPrimitive(system, 'ByteArray', 'asArray', (ctx, self, args) => {
    return [...self.native.bytes];
  });
  installPrimitive(system, 'ByteArray', 'printString', (ctx, self, args) => {
    return `#[${self.native.bytes.join(' ')}]`;
  });
  installPrimitive(system, 'ByteArray', '=', (ctx, self, args) => {
    return args[0] instanceof STObject && args[0].klass.name === 'ByteArray' && self.native.bytes.length === args[0].native.bytes.length && self.native.bytes.every((byte, index) => byte === args[0].native.bytes[index]);
  });
  installPrimitive(system, 'OrderedCollection', 'size', (ctx, self, args) => {
    return self.native.items.length;
  });
  installPrimitive(system, 'OrderedCollection', 'do:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'do:');
    for (const item of [...self.native.items]) ctx.callBlock(block, [item]);
    return self;
  });
  installPrimitive(system, 'OrderedCollection', 'at:', (ctx, self, args) => {
    return self.native.items[checkIndex(args[0], self.native.items.length, 'at:')];
  });
  installPrimitive(system, 'OrderedCollection', 'at:put:', (ctx, self, args) => {
    self.native.items[checkIndex(args[0], self.native.items.length, 'at:put:')] = args[1];
    return args[1];
  });
  installPrimitive(system, 'OrderedCollection', 'add:', (ctx, self, args) => {
    self.native.items.push(args[0]);
    return args[0];
  });
  installPrimitive(system, 'OrderedCollection', 'addFirst:', (ctx, self, args) => {
    self.native.items.unshift(args[0]);
    return args[0];
  });
  installPrimitive(system, 'OrderedCollection', 'addLast:', (ctx, self, args) => {
    self.native.items.push(args[0]);
    return args[0];
  });
  installPrimitive(system, 'OrderedCollection', 'remove:', (ctx, self, args) => {
    const index = self.native.items.findIndex((item) => ctx.equals(item, args[0]));
    if (index === -1) signalWith(ctx, 'Error', 'Element not found for remove:');
    return self.native.items.splice(index, 1)[0];
  });
  installPrimitive(system, 'OrderedCollection', 'remove:ifAbsent:', (ctx, self, args) => {
    const index = self.native.items.findIndex((item) => ctx.equals(item, args[0]));
    if (index === -1) return ctx.callBlock(requireBlock(args[1], 'remove:ifAbsent:'), []);
    return self.native.items.splice(index, 1)[0];
  });
  installPrimitive(system, 'OrderedCollection', 'removeFirst', (ctx, self, args) => {
    if (self.native.items.length === 0) signalWith(ctx, 'Error', 'removeFirst of an empty collection');
    return self.native.items.shift();
  });
  installPrimitive(system, 'OrderedCollection', 'removeLast', (ctx, self, args) => {
    if (self.native.items.length === 0) signalWith(ctx, 'Error', 'removeLast of an empty collection');
    return self.native.items.pop();
  });
  installPrimitive(system, 'OrderedCollection', 'add:after:', (ctx, self, args) => {
    const index = self.native.items.findIndex((item) => ctx.equals(item, args[1]));
    if (index === -1) signalWith(ctx, 'Error', 'Element not found for add:after:');
    self.native.items.splice(index + 1, 0, args[0]);
    return args[0];
  });
  installPrimitive(system, 'OrderedCollection', 'add:before:', (ctx, self, args) => {
    const index = self.native.items.findIndex((item) => ctx.equals(item, args[1]));
    if (index === -1) signalWith(ctx, 'Error', 'Element not found for add:before:');
    self.native.items.splice(index, 0, args[0]);
    return args[0];
  });
  installPrimitive(system, 'OrderedCollection', ',', (ctx, self, args) => {
    return makeOrdered(ctx, [...self.native.items, ...collectionItems(ctx, args[0])]);
  });
  installPrimitive(system, 'OrderedCollection', 'sort', (ctx, self, args) => {
    self.native.items = sortItems(ctx, self.native.items);
    return self;
  });
  installPrimitive(system, 'OrderedCollection', 'reverse', (ctx, self, args) => {
    self.native.items.reverse();
    return self;
  });
  installPrimitive(system, 'OrderedCollection', 'with:', (ctx, self, args) => {
    return makeOrdered(ctx, [args[0]]);
  }, true);
  installPrimitive(system, 'OrderedCollection', 'with:with:', (ctx, self, args) => {
    return makeOrdered(ctx, [args[0], args[1]]);
  }, true);
  installPrimitive(system, 'SortedCollection', 'add:', (ctx, self, args) => {
    self.native.items.push(args[0]);
    self.native.items = sortItems(ctx, self.native.items, self.native.sortBlock);
    return args[0];
  });
  installPrimitive(system, 'SortedCollection', 'sortBlock', (ctx, self, args) => {
    return self.native.sortBlock;
  });
  installPrimitive(system, 'SortedCollection', 'sortBlock:', (ctx, self, args) => {
    self.native.sortBlock = args[0];
    self.native.items = sortItems(ctx, self.native.items, args[0]);
    return self;
  });
  installPrimitive(system, 'SortedCollection', 'withAll:', (ctx, self, args) => {
    const sorted = basicNew(ctx.system, 'SortedCollection');
    sorted.native = { items: sortItems(ctx, collectionItems(ctx, args[0])), sortBlock: null }
    return sorted;
  }, true);
  installPrimitive(system, 'SortedCollection', 'sortBlock:', (ctx, self, args) => {
    const sorted = basicNew(ctx.system, 'SortedCollection');
    sorted.native = { items: [], sortBlock: requireBlock(args[0], 'sortBlock:') }
    return sorted;
  }, true);
  installPrimitive(system, 'Interval', 'size', (ctx, self, args) => {
    return intervalItems(self).length;
  });
  installPrimitive(system, 'Interval', 'do:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'do:');
    for (const value of intervalItems(self)) ctx.callBlock(block, [value]);
    return self;
  });
  installPrimitive(system, 'Interval', 'first', (ctx, self, args) => {
    const items = intervalItems(self);
    return items.length ? items[0] : null;
  });
  installPrimitive(system, 'Interval', 'last', (ctx, self, args) => {
    const items = intervalItems(self);
    return items.length ? items[items.length - 1] : null;
  });
  installPrimitive(system, 'Interval', 'start', (ctx, self, args) => {
    return self.native.start;
  });
  installPrimitive(system, 'Interval', 'stop', (ctx, self, args) => {
    return self.native.stop;
  });
  installPrimitive(system, 'Interval', 'step', (ctx, self, args) => {
    return self.native.step;
  });
  installPrimitive(system, 'Interval', 'printString', (ctx, self, args) => {
    return `(${self.native.start} to: ${self.native.stop} by: ${self.native.step})`;
  });
  installPrimitive(system, 'Interval', 'reversed', (ctx, self, args) => {
    return makeInterval(ctx, self.native.stop, self.native.start, -self.native.step);
  });
  installPrimitive(system, 'Set', 'isSet', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Set', 'size', (ctx, self, args) => {
    return self.native.map.size;
  });
  installPrimitive(system, 'Set', 'do:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'do:');
    for (const item of [...self.native.map.values()]) ctx.callBlock(block, [item]);
    return self;
  });
  installPrimitive(system, 'Set', 'add:', (ctx, self, args) => {
    self.native.map.set(hashKeyOf(args[0]), args[0]);
    return args[0];
  });
  installPrimitive(system, 'Set', 'remove:', (ctx, self, args) => {
    const key = hashKeyOf(args[0]);
    if (!self.native.map.has(key)) signalWith(ctx, 'Error', 'Element not found for remove:');
    const value = self.native.map.get(key);
    self.native.map.delete(key);
    return value;
  });
  installPrimitive(system, 'Set', 'remove:ifAbsent:', (ctx, self, args) => {
    const key = hashKeyOf(args[0]);
    if (!self.native.map.has(key)) return ctx.callBlock(requireBlock(args[1], 'remove:ifAbsent:'), []);
    const value = self.native.map.get(key);
    self.native.map.delete(key);
    return value;
  });
  installPrimitive(system, 'Set', 'includes:', (ctx, self, args) => {
    return self.native.map.has(hashKeyOf(args[0]));
  });
  installPrimitive(system, 'Set', 'union:', (ctx, self, args) => {
    return makeSet(ctx, [...self.native.map.values(), ...collectionItems(ctx, args[0])]);
  });
  installPrimitive(system, 'Set', 'intersection:', (ctx, self, args) => {
    const other = collectionItems(ctx, args[0]);
    return makeSet(ctx, [...self.native.map.values()].filter((item) => other.some((entry) => ctx.equals(item, entry))));
  });
  installPrimitive(system, 'Set', 'difference:', (ctx, self, args) => {
    const other = collectionItems(ctx, args[0]);
    return makeSet(ctx, [...self.native.map.values()].filter((item) => !other.some((entry) => ctx.equals(item, entry))));
  });
  installPrimitive(system, 'Set', '=', (ctx, self, args) => {
    if (!(args[0] instanceof STObject) || args[0].klass.name !== 'Set') return false;
    if (self.native.map.size !== args[0].native.map.size) return false;
    return [...self.native.map.keys()].every((key) => args[0].native.map.has(key));
  });
  installPrimitive(system, 'Set', 'with:', (ctx, self, args) => {
    return makeSet(ctx, [args[0]]);
  }, true);
  installPrimitive(system, 'Set', 'with:with:', (ctx, self, args) => {
    return makeSet(ctx, [args[0], args[1]]);
  }, true);
  installPrimitive(system, 'Set', 'withAll:', (ctx, self, args) => {
    return makeSet(ctx, collectionItems(ctx, args[0]));
  }, true);
  installPrimitive(system, 'Bag', 'size', (ctx, self, args) => {
    return [...self.native.map.values()].reduce((total, entry) => total + entry.count, 0);
  });
  installPrimitive(system, 'Bag', 'do:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'do:');
    for (const entry of [...self.native.map.values()]) { for (let index = 0; index < entry.count; index += 1) ctx.callBlock(block, [entry.value]); }
    return self;
  });
  installPrimitive(system, 'Bag', 'add:', (ctx, self, args) => {
    const key = hashKeyOf(args[0]);
    const entry = self.native.map.get(key);
    if (entry) entry.count += 1; else self.native.map.set(key, { value: args[0], count: 1 });
    return args[0];
  });
  installPrimitive(system, 'Bag', 'add:withOccurrences:', (ctx, self, args) => {
    const count = requireInteger(args[1], 'add:withOccurrences:');
    for (let index = 0; index < count; index += 1) ctx.send(self, 'add:', [args[0]]);
    return args[0];
  });
  installPrimitive(system, 'Bag', 'occurrencesOf:', (ctx, self, args) => {
    const entry = self.native.map.get(hashKeyOf(args[0]));
    return entry ? entry.count : 0;
  });
  installPrimitive(system, 'Bag', 'asSet', (ctx, self, args) => {
    return makeSet(ctx, [...self.native.map.values()].map((entry) => entry.value));
  });
  installPrimitive(system, 'Dictionary', 'isDictionary', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Dictionary', 'size', (ctx, self, args) => {
    return self.native.map.size;
  });
  installPrimitive(system, 'Dictionary', 'do:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'do:');
    for (const entry of [...self.native.map.values()]) ctx.callBlock(block, [entry.value]);
    return self;
  });
  installPrimitive(system, 'Dictionary', 'at:', (ctx, self, args) => {
    const entry = self.native.map.get(hashKeyOf(args[0]));
    if (!entry) signalWith(ctx, 'Error', `Key not found: ${ctx.printString(args[0])}`);
    return entry.value;
  });
  installPrimitive(system, 'Dictionary', 'at:ifAbsent:', (ctx, self, args) => {
    const entry = self.native.map.get(hashKeyOf(args[0]));
    if (!entry) return ctx.callBlock(requireBlock(args[1], 'at:ifAbsent:'), []);
    return entry.value;
  });
  installPrimitive(system, 'Dictionary', 'at:ifPresent:', (ctx, self, args) => {
    const entry = self.native.map.get(hashKeyOf(args[0]));
    if (!entry) return null;
    return ctx.callBlock(requireBlock(args[1], 'at:ifPresent:'), [entry.value]);
  });
  installPrimitive(system, 'Dictionary', 'at:put:', (ctx, self, args) => {
    self.native.map.set(hashKeyOf(args[0]), { key: args[0], value: args[1] });
    return args[1];
  });
  installPrimitive(system, 'Dictionary', 'includesKey:', (ctx, self, args) => {
    return self.native.map.has(hashKeyOf(args[0]));
  });
  installPrimitive(system, 'Dictionary', 'includes:', (ctx, self, args) => {
    return [...self.native.map.values()].some((entry) => ctx.equals(entry.value, args[0]));
  });
  installPrimitive(system, 'Dictionary', 'keys', (ctx, self, args) => {
    return makeSet(ctx, [...self.native.map.values()].map((entry) => entry.key));
  });
  installPrimitive(system, 'Dictionary', 'values', (ctx, self, args) => {
    return [...self.native.map.values()].map((entry) => entry.value);
  });
  installPrimitive(system, 'Dictionary', 'associations', (ctx, self, args) => {
    return [...self.native.map.values()].map((entry) => makeAssociation(ctx, entry.key, entry.value));
  });
  installPrimitive(system, 'Dictionary', 'associationsDo:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'associationsDo:');
    for (const entry of [...self.native.map.values()]) ctx.callBlock(block, [makeAssociation(ctx, entry.key, entry.value)]);
    return self;
  });
  installPrimitive(system, 'Dictionary', 'keysAndValuesDo:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'keysAndValuesDo:');
    for (const entry of [...self.native.map.values()]) ctx.callBlock(block, [entry.key, entry.value]);
    return self;
  });
  installPrimitive(system, 'Dictionary', 'keysDo:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'keysDo:');
    for (const entry of [...self.native.map.values()]) ctx.callBlock(block, [entry.key]);
    return self;
  });
  installPrimitive(system, 'Dictionary', 'removeKey:', (ctx, self, args) => {
    const key = hashKeyOf(args[0]);
    if (!self.native.map.has(key)) signalWith(ctx, 'Error', 'Key not found for removeKey:');
    const value = self.native.map.get(key).value;
    self.native.map.delete(key);
    return value;
  });
  installPrimitive(system, 'Dictionary', 'removeKey:ifAbsent:', (ctx, self, args) => {
    const key = hashKeyOf(args[0]);
    if (!self.native.map.has(key)) return ctx.callBlock(requireBlock(args[1], 'removeKey:ifAbsent:'), []);
    const value = self.native.map.get(key).value;
    self.native.map.delete(key);
    return value;
  });
  installPrimitive(system, 'Dictionary', 'collect:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'collect:');
    const result = makeDictionary(ctx);
    for (const entry of self.native.map.values()) result.native.map.set(hashKeyOf(entry.key), { key: entry.key, value: ctx.callBlock(block, [entry.value]) });
    return result;
  });
  installPrimitive(system, 'Dictionary', 'select:', (ctx, self, args) => {
    const block = requireBlock(args[0], 'select:');
    const result = makeDictionary(ctx);
    for (const entry of self.native.map.values()) { if (requireBoolean(ctx.callBlock(block, [entry.value]), 'select:')) result.native.map.set(hashKeyOf(entry.key), { ...entry }); }
    return result;
  });
  installPrimitive(system, 'Dictionary', 'merge:', (ctx, self, args) => {
    const result = makeDictionary(ctx, [...self.native.map.values()].map((entry) => [entry.key, entry.value]));
    for (const entry of args[0].native.map.values()) result.native.map.set(hashKeyOf(entry.key), { ...entry });
    return result;
  });
  installPrimitive(system, 'Dictionary', 'keyAtValue:', (ctx, self, args) => {
    for (const entry of self.native.map.values()) { if (ctx.equals(entry.value, args[0])) return entry.key; }
    return null;
  });
  installPrimitive(system, 'Dictionary', 'printString', (ctx, self, args) => {
    const entries = [...self.native.map.values()].map((entry) => `${ctx.printString(entry.key)}->${ctx.printString(entry.value)}`);
    return `a Dictionary(${entries.join(' ')})`;
  });
  installPrimitive(system, 'Dictionary', 'newFrom:', (ctx, self, args) => {
    const dictionary = makeDictionary(ctx);
    for (const association of collectionItems(ctx, args[0])) dictionary.native.map.set(hashKeyOf(association.slot('key')), { key: association.slot('key'), value: association.slot('value') });
    return dictionary;
  }, true);
  installPrimitive(system, 'Association', 'key', (ctx, self, args) => {
    return self.slot('key');
  });
  installPrimitive(system, 'Association', 'value', (ctx, self, args) => {
    return self.slot('value');
  });
  installPrimitive(system, 'Association', 'key:', (ctx, self, args) => {
    self.setSlot('key', args[0]);
    return self;
  });
  installPrimitive(system, 'Association', 'value:', (ctx, self, args) => {
    self.setSlot('value', args[0]);
    return self;
  });
  installPrimitive(system, 'Association', 'printString', (ctx, self, args) => {
    return `${ctx.printString(self.slot('key'))}->${ctx.printString(self.slot('value'))}`;
  });
  installPrimitive(system, 'Association', '=', (ctx, self, args) => {
    return args[0] instanceof STObject && args[0].klass.name === 'Association' && ctx.equals(self.slot('key'), args[0].slot('key')) && ctx.equals(self.slot('value'), args[0].slot('value'));
  });
  installPrimitive(system, 'Association', 'key:value:', (ctx, self, args) => {
    return makeAssociation(ctx, args[0], args[1]);
  }, true);
  installPrimitive(system, 'Object', '->', (ctx, self, args) => {
    return makeAssociation(ctx, self, args[0]);
  });
  installPrimitive(system, 'Message', 'selector', (ctx, self, args) => {
    return self.slot('selector');
  });
  installPrimitive(system, 'Message', 'arguments', (ctx, self, args) => {
    return self.slot('arguments');
  });
  installPrimitive(system, 'Message', 'argumentCount', (ctx, self, args) => {
    return self.slot('arguments').length;
  });
  installPrimitive(system, 'Message', 'printString', (ctx, self, args) => {
    return `a Message(${ctx.printString(self.slot('selector'))})`;
  });
  stMethod(system, 'Collection', `product ^self inject: 1 into: [:total :each | total * each]`);
  stMethod(system, 'Collection', `collectAsArray: aBlock ^(self collect: aBlock) asArray`);
  stMethod(system, 'String', `linesDo: aBlock self lines do: aBlock. ^self`);
  stMethod(system, 'String', `wordsDo: aBlock self words do: aBlock. ^self`);
  stMethod(system, 'Array', `median | sorted middle | sorted := self sorted. middle := (sorted size + 1) // 2. ^sorted at: middle`);
  stMethod(system, 'Dictionary', `keysSorted ^self keys asArray sorted`);
}
export function makeComplex(ctx, real, imaginary) {
  const complex = basicNew(ctx.system, 'Complex');
  complex.setSlot('real', real);
  complex.setSlot('imaginary', imaginary);
  return complex;
}
export function complexParts(ctx, value) {
  if (value instanceof STObject && value.klass.name === 'Complex') {
    return [value.slot('real'), value.slot('imaginary')];
  }
  requireNumber(value, 'complex arithmetic');
  return [value, 0];
}
export function registerCoreGeometry(system) {
  installPrimitive(system, 'Point', 'isPoint', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Point', 'x', (ctx, self, args) => {
    return self.slot('x');
  });
  installPrimitive(system, 'Point', 'y', (ctx, self, args) => {
    return self.slot('y');
  });
  installPrimitive(system, 'Point', 'x:', (ctx, self, args) => {
    self.setSlot('x', args[0]);
    return self;
  });
  installPrimitive(system, 'Point', 'y:', (ctx, self, args) => {
    self.setSlot('y', args[0]);
    return self;
  });
  installPrimitive(system, 'Point', 'setX:setY:', (ctx, self, args) => {
    self.setSlot('x', args[0]);
    self.setSlot('y', args[1]);
    return self;
  });
  installPrimitive(system, 'Point', '+', (ctx, self, args) => {
    if (args[0] instanceof STObject && args[0].klass.name === 'Point') return makePoint(ctx, arithmetic(ctx, self.slot('x'), args[0].slot('x'), '+'), arithmetic(ctx, self.slot('y'), args[0].slot('y'), '+'));
    requireNumber(args[0], '+');
    return makePoint(ctx, arithmetic(ctx, self.slot('x'), args[0], '+'), arithmetic(ctx, self.slot('y'), args[0], '+'));
  });
  installPrimitive(system, 'Point', '-', (ctx, self, args) => {
    if (args[0] instanceof STObject && args[0].klass.name === 'Point') return makePoint(ctx, arithmetic(ctx, self.slot('x'), args[0].slot('x'), '-'), arithmetic(ctx, self.slot('y'), args[0].slot('y'), '-'));
    requireNumber(args[0], '-');
    return makePoint(ctx, arithmetic(ctx, self.slot('x'), args[0], '-'), arithmetic(ctx, self.slot('y'), args[0], '-'));
  });
  installPrimitive(system, 'Point', '*', (ctx, self, args) => {
    if (args[0] instanceof STObject && args[0].klass.name === 'Point') return makePoint(ctx, arithmetic(ctx, self.slot('x'), args[0].slot('x'), '*'), arithmetic(ctx, self.slot('y'), args[0].slot('y'), '*'));
    requireNumber(args[0], '*');
    return makePoint(ctx, arithmetic(ctx, self.slot('x'), args[0], '*'), arithmetic(ctx, self.slot('y'), args[0], '*'));
  });
  installPrimitive(system, 'Point', '/', (ctx, self, args) => {
    requireNumber(args[0], '/');
    return makePoint(ctx, arithmetic(ctx, self.slot('x'), args[0], '/'), arithmetic(ctx, self.slot('y'), args[0], '/'));
  });
  installPrimitive(system, 'Point', '=', (ctx, self, args) => {
    return args[0] instanceof STObject && args[0].klass.name === 'Point' && ctx.equals(self.slot('x'), args[0].slot('x')) && ctx.equals(self.slot('y'), args[0].slot('y'));
  });
  installPrimitive(system, 'Point', '<', (ctx, self, args) => {
    if (!(args[0] instanceof STObject) || args[0].klass.name !== 'Point') throw new ArgumentError('Expected a Point');
    return numberValue(self.slot('x')) < numberValue(args[0].slot('x')) && numberValue(self.slot('y')) < numberValue(args[0].slot('y'));
  });
  installPrimitive(system, 'Point', 'hash', (ctx, self, args) => {
    return hashString(`point:${self.slot('x')}@${self.slot('y')}`);
  });
  installPrimitive(system, 'Point', 'printString', (ctx, self, args) => {
    return `${ctx.printString(self.slot('x'))}@${ctx.printString(self.slot('y'))}`;
  });
  installPrimitive(system, 'Point', 'displayString', (ctx, self, args) => {
    return ctx.send(self, 'printString', []);
  });
  installPrimitive(system, 'Point', 'negated', (ctx, self, args) => {
    return makePoint(ctx, arithmetic(ctx, 0, self.slot('x'), '-'), arithmetic(ctx, 0, self.slot('y'), '-'));
  });
  installPrimitive(system, 'Point', 'abs', (ctx, self, args) => {
    return makePoint(ctx, Math.abs(numberValue(self.slot('x'))), Math.abs(numberValue(self.slot('y'))));
  });
  installPrimitive(system, 'Point', 'r', (ctx, self, args) => {
    return Math.hypot(numberValue(self.slot('x')), numberValue(self.slot('y')));
  });
  installPrimitive(system, 'Point', 'theta', (ctx, self, args) => {
    return Math.atan2(numberValue(self.slot('y')), numberValue(self.slot('x')));
  });
  installPrimitive(system, 'Point', 'dotProduct:', (ctx, self, args) => {
    return arithmetic(ctx, arithmetic(ctx, self.slot('x'), args[0].slot('x'), '*'), arithmetic(ctx, self.slot('y'), args[0].slot('y'), '*'), '+');
  });
  installPrimitive(system, 'Point', 'corner:', (ctx, self, args) => {
    const rectangle = basicNew(ctx.system, 'Rectangle');
    rectangle.setSlot('origin', self);
    rectangle.setSlot('corner', args[0]);
    return rectangle;
  });
  installPrimitive(system, 'Point', 'extent:', (ctx, self, args) => {
    const rectangle = basicNew(ctx.system, 'Rectangle');
    rectangle.setSlot('origin', self);
    rectangle.setSlot('corner', ctx.send(self, '+', [args[0]]));
    return rectangle;
  });
  installPrimitive(system, 'Point', 'x:y:', (ctx, self, args) => {
    return makePoint(ctx, args[0], args[1]);
  }, true);
  installPrimitive(system, 'Rectangle', 'origin', (ctx, self, args) => {
    return self.slot('origin');
  });
  installPrimitive(system, 'Rectangle', 'corner', (ctx, self, args) => {
    return self.slot('corner');
  });
  installPrimitive(system, 'Rectangle', 'origin:', (ctx, self, args) => {
    self.setSlot('origin', args[0]);
    return self;
  });
  installPrimitive(system, 'Rectangle', 'corner:', (ctx, self, args) => {
    self.setSlot('corner', args[0]);
    return self;
  });
  installPrimitive(system, 'Rectangle', 'width', (ctx, self, args) => {
    return arithmetic(ctx, self.slot('corner').slot('x'), self.slot('origin').slot('x'), '-');
  });
  installPrimitive(system, 'Rectangle', 'height', (ctx, self, args) => {
    return arithmetic(ctx, self.slot('corner').slot('y'), self.slot('origin').slot('y'), '-');
  });
  installPrimitive(system, 'Rectangle', 'extent', (ctx, self, args) => {
    return makePoint(ctx, ctx.send(self, 'width', []), ctx.send(self, 'height', []));
  });
  installPrimitive(system, 'Rectangle', 'center', (ctx, self, args) => {
    const origin = self.slot('origin');
    const corner = self.slot('corner');
    return makePoint(ctx, arithmetic(ctx, arithmetic(ctx, origin.slot('x'), corner.slot('x'), '+'), 2, '/'), arithmetic(ctx, arithmetic(ctx, origin.slot('y'), corner.slot('y'), '+'), 2, '/'));
  });
  installPrimitive(system, 'Rectangle', 'containsPoint:', (ctx, self, args) => {
    const point = args[0];
    const origin = self.slot('origin');
    const corner = self.slot('corner');
    return numberValue(point.slot('x')) >= numberValue(origin.slot('x')) && numberValue(point.slot('x')) < numberValue(corner.slot('x')) && numberValue(point.slot('y')) >= numberValue(origin.slot('y')) && numberValue(point.slot('y')) < numberValue(corner.slot('y'));
  });
  installPrimitive(system, 'Rectangle', 'intersects:', (ctx, self, args) => {
    const other = args[0];
    return numberValue(self.slot('origin').slot('x')) < numberValue(other.slot('corner').slot('x')) && numberValue(other.slot('origin').slot('x')) < numberValue(self.slot('corner').slot('x')) && numberValue(self.slot('origin').slot('y')) < numberValue(other.slot('corner').slot('y')) && numberValue(other.slot('origin').slot('y')) < numberValue(self.slot('corner').slot('y'));
  });
  installPrimitive(system, 'Rectangle', 'intersect:', (ctx, self, args) => {
    const other = args[0];
    const origin = makePoint(ctx, Math.max(numberValue(self.slot('origin').slot('x')), numberValue(other.slot('origin').slot('x'))), Math.max(numberValue(self.slot('origin').slot('y')), numberValue(other.slot('origin').slot('y'))));
    const corner = makePoint(ctx, Math.min(numberValue(self.slot('corner').slot('x')), numberValue(other.slot('corner').slot('x'))), Math.min(numberValue(self.slot('corner').slot('y')), numberValue(other.slot('corner').slot('y'))));
    const rectangle = basicNew(ctx.system, 'Rectangle');
    rectangle.setSlot('origin', origin);
    rectangle.setSlot('corner', corner);
    return rectangle;
  });
  installPrimitive(system, 'Rectangle', 'printString', (ctx, self, args) => {
    return `${ctx.printString(self.slot('origin'))} corner: ${ctx.printString(self.slot('corner'))}`;
  });
  installPrimitive(system, 'Rectangle', '=', (ctx, self, args) => {
    return args[0] instanceof STObject && args[0].klass.name === 'Rectangle' && ctx.equals(self.slot('origin'), args[0].slot('origin')) && ctx.equals(self.slot('corner'), args[0].slot('corner'));
  });
  installPrimitive(system, 'Rectangle', 'origin:corner:', (ctx, self, args) => {
    const rectangle = basicNew(ctx.system, 'Rectangle');
    rectangle.setSlot('origin', args[0]);
    rectangle.setSlot('corner', args[1]);
    return rectangle;
  }, true);
  installPrimitive(system, 'Rectangle', 'origin:extent:', (ctx, self, args) => {
    const rectangle = basicNew(ctx.system, 'Rectangle');
    rectangle.setSlot('origin', args[0]);
    rectangle.setSlot('corner', ctx.send(args[0], '+', [args[1]]));
    return rectangle;
  }, true);
  installPrimitive(system, 'Complex', 'real', (ctx, self, args) => {
    return self.slot('real');
  });
  installPrimitive(system, 'Complex', 'imaginary', (ctx, self, args) => {
    return self.slot('imaginary');
  });
  installPrimitive(system, 'Complex', 'isNumber', (ctx, self, args) => {
    return true;
  });
  installPrimitive(system, 'Complex', '+', (ctx, self, args) => {
    const other = complexParts(ctx, args[0]);
    return makeComplex(ctx, arithmetic(ctx, self.slot('real'), other[0], '+'), arithmetic(ctx, self.slot('imaginary'), other[1], '+'));
  });
  installPrimitive(system, 'Complex', '-', (ctx, self, args) => {
    const other = complexParts(ctx, args[0]);
    return makeComplex(ctx, arithmetic(ctx, self.slot('real'), other[0], '-'), arithmetic(ctx, self.slot('imaginary'), other[1], '-'));
  });
  installPrimitive(system, 'Complex', '*', (ctx, self, args) => {
    const other = complexParts(ctx, args[0]);
    const real = arithmetic(ctx, arithmetic(ctx, self.slot('real'), other[0], '*'), arithmetic(ctx, self.slot('imaginary'), other[1], '*'), '-');
    const imaginary = arithmetic(ctx, arithmetic(ctx, self.slot('real'), other[1], '*'), arithmetic(ctx, self.slot('imaginary'), other[0], '*'), '+');
    return makeComplex(ctx, real, imaginary);
  });
  installPrimitive(system, 'Complex', '/', (ctx, self, args) => {
    const other = complexParts(ctx, args[0]);
    const denominator = arithmetic(ctx, arithmetic(ctx, other[0], other[0], '*'), arithmetic(ctx, other[1], other[1], '*'), '+');
    if (numberValue(denominator) === 0) signalWith(ctx, 'ZeroDivide', 'Division by zero complex');
    const real = arithmetic(ctx, arithmetic(ctx, arithmetic(ctx, self.slot('real'), other[0], '*'), arithmetic(ctx, self.slot('imaginary'), other[1], '*'), '+'), denominator, '/');
    const imaginary = arithmetic(ctx, arithmetic(ctx, arithmetic(ctx, self.slot('imaginary'), other[0], '*'), arithmetic(ctx, self.slot('real'), other[1], '*'), '-'), denominator, '/');
    return makeComplex(ctx, real, imaginary);
  });
  installPrimitive(system, 'Complex', '=', (ctx, self, args) => {
    if (typeof args[0] === 'number' || args[0] instanceof STFraction) return numberValue(self.slot('imaginary')) === 0 && ctx.equals(self.slot('real'), args[0]);
    if (!(args[0] instanceof STObject) || args[0].klass.name !== 'Complex') return false;
    return ctx.equals(self.slot('real'), args[0].slot('real')) && ctx.equals(self.slot('imaginary'), args[0].slot('imaginary'));
  });
  installPrimitive(system, 'Complex', 'conjugate', (ctx, self, args) => {
    return makeComplex(ctx, self.slot('real'), arithmetic(ctx, 0, self.slot('imaginary'), '-'));
  });
  installPrimitive(system, 'Complex', 'abs', (ctx, self, args) => {
    return Math.hypot(numberValue(self.slot('real')), numberValue(self.slot('imaginary')));
  });
  installPrimitive(system, 'Complex', 'arg', (ctx, self, args) => {
    return Math.atan2(numberValue(self.slot('imaginary')), numberValue(self.slot('real')));
  });
  installPrimitive(system, 'Complex', 'negated', (ctx, self, args) => {
    return makeComplex(ctx, arithmetic(ctx, 0, self.slot('real'), '-'), arithmetic(ctx, 0, self.slot('imaginary'), '-'));
  });
  installPrimitive(system, 'Complex', 'squared', (ctx, self, args) => {
    return ctx.send(self, '*', [self]);
  });
  installPrimitive(system, 'Complex', 'printString', (ctx, self, args) => {
    const imaginary = self.slot('imaginary');
    const sign = numberValue(imaginary) < 0 ? '' : '+';
    return `${ctx.printString(self.slot('real'))}${sign}${ctx.printString(imaginary)}i`;
  });
  installPrimitive(system, 'Complex', 'real:imaginary:', (ctx, self, args) => {
    return makeComplex(ctx, args[0], args[1]);
  }, true);
  installPrimitive(system, 'Number', 'i', (ctx, self, args) => {
    return makeComplex(ctx, 0, self);
  });
  installPrimitive(system, 'Transcript', 'show:', (ctx, self, args) => {
    ctx.system.writeTranscript(ctx.send(args[0], 'displayString', []));
    return self;
  }, true);
  installPrimitive(system, 'Transcript', 'cr', (ctx, self, args) => {
    ctx.system.writeTranscript('\n');
    return self;
  }, true);
  installPrimitive(system, 'Transcript', 'show:cr:', (ctx, self, args) => {
    ctx.system.writeTranscript(ctx.send(args[0], 'displayString', []));
    ctx.system.writeTranscript('\n');
    return self;
  }, true);
  installPrimitive(system, 'Transcript', 'contents', (ctx, self, args) => {
    return ctx.system.transcriptContents();
  }, true);
  installPrimitive(system, 'Transcript', 'clear', (ctx, self, args) => {
    ctx.system.clearTranscript();
    return self;
  }, true);
  installPrimitive(system, 'Transcript', 'printString', (ctx, self, args) => {
    return 'Transcript';
  }, true);
  installPrimitive(system, 'Smalltalk', 'version', (ctx, self, args) => {
    return ctx.system.version;
  }, true);
  installPrimitive(system, 'Smalltalk', 'at:', (ctx, self, args) => {
    const name = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'at:');
    const value = ctx.system.globalNamed(name);
    if (value === undefined) signalWith(ctx, 'Error', `Global not found: ${name}`);
    return value;
  }, true);
  installPrimitive(system, 'Smalltalk', 'at:ifAbsent:', (ctx, self, args) => {
    const name = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'at:ifAbsent:');
    const value = ctx.system.globalNamed(name);
    if (value === undefined) return ctx.callBlock(requireBlock(args[1], 'at:ifAbsent:'), []);
    return value;
  }, true);
  installPrimitive(system, 'Smalltalk', 'at:put:', (ctx, self, args) => {
    const name = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'at:put:');
    ctx.system.setGlobal(name, args[1]);
    return args[1];
  }, true);
  installPrimitive(system, 'Smalltalk', 'globals', (ctx, self, args) => {
    return makeDictionary(ctx, [...ctx.system.globals.entries()]);
  }, true);
  installPrimitive(system, 'Smalltalk', 'allClasses', (ctx, self, args) => {
    return makeSet(ctx, [...ctx.system.classes.values()]);
  }, true);
  installPrimitive(system, 'Smalltalk', 'classNamed:', (ctx, self, args) => {
    const name = args[0] instanceof STSymbol ? args[0].name : requireString(args[0], 'classNamed:');
    return ctx.system.classNamed(name);
  }, true);
  installPrimitive(system, 'Smalltalk', 'garbageCollect', (ctx, self, args) => {
    return 0;
  }, true);
  installPrimitive(system, 'Smalltalk', 'printString', (ctx, self, args) => {
    return 'Smalltalk';
  }, true);
  stMethod(system, 'Point', `distanceTo: aPoint | dx dy | dx := self x - aPoint x. dy := self y - aPoint y. ^((dx * dx) + (dy * dy)) sqrt`);
  stMethod(system, 'Point', `translatedBy: aPoint ^self + aPoint`);
  stMethod(system, 'Point', `scaledBy: aNumber ^self * aNumber`);
  stMethod(system, 'Rectangle', `area ^self width * self height`);
  stMethod(system, 'Rectangle', `perimeter ^(self width + self height) * 2`);
}
export function registerCoreStdlib(system) {
  defineCoreClasses(system);
  registerCoreObject(system);
  registerCoreNumbers(system);
  registerCoreCollections(system);
  registerCoreGeometry(system);
  return system;
}
