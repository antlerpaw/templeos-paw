import { compileExpression, compileMethod, disassemble, verifyCode } from './bytecode.mjs';
import {
  PawSystem, allSelectorsInSystem, canUnderstand, classOf, defineClass,
  implementorsOf, installMethod, isKindOf, lookupMethod, printValue, sendersOf,
} from './classes.mjs';
import { describeError } from './errors.mjs';
import { formatMethodSource, formatSource } from './formatter.mjs';
import { Interpreter } from './interpreter.mjs';
import { parseExpression, parseMethodSource, splitChunks } from './parser.mjs';
import { registerCoreStdlib } from './stdlib-core.mjs';
import { registerMoreStdlib } from './stdlib-more.mjs';
import { STClass, STObject, describeValue, internSymbol } from './values.mjs';
import { BytecodeVM } from './vm.mjs';
export function createSystem(options = {}) {
  const system = new PawSystem(options);
  registerCoreStdlib(system);
  registerMoreStdlib(system);
  return system;
}
export class PawSmalltalk {
  constructor(options = {}) {
    this.system = createSystem(options);
    this.interpreter = new Interpreter(this.system);
    this.vm = new BytecodeVM(this.system);
    this.engine = options.engine ?? 'interpreter';
    this.history = [];
  }
  evaluate(source, options = {}) {
    const engine = options.engine ?? this.engine;
    const ast = parseExpression(source);
    const result = engine === 'vm'
      ? this.vm.evaluateSequence(ast)
      : this.interpreter.evaluateSequence(ast);
    this.history.push({ source, engine, result: this.printString(result) });
    return result;
  }
  evaluateVM(source) {
    return this.evaluate(source, { engine: 'vm' });
  }
  evaluateInterpreter(source) {
    return this.evaluate(source, { engine: 'interpreter' });
  }
  printString(value) {
    if (value instanceof STObject || value instanceof STClass) {
      const found = lookupMethod(this.system, value, 'printString');
      if (found && found.definingClass.name !== 'Object') {
        return this.send(value, 'printString', []);
      }
    }
    return printValue(this.system, value);
  }
  displayString(value) {
    if (typeof value === 'string') return value;
    return this.send(value, 'displayString', []);
  }
  send(receiver, selector, args = []) {
    return this.engine === 'vm'
      ? this.vm.send(receiver, selector, args)
      : this.interpreter.send(receiver, selector, args);
  }
  defineClass(name, superclassName = 'Object', instVars = [], classVars = [], category = 'User') {
    return defineClass(this.system, name, superclassName, instVars, classVars, category);
  }
  defineMethod(className, source, options = {}) {
    const ast = parseMethodSource(source);
    return installMethod(
      this.system,
      className,
      ast,
      options.classSide ?? false,
      options.category ?? 'user',
    );
  }
  defineClassMethod(className, source, options = {}) {
    return this.defineMethod(className, source, { ...options, classSide: true });
  }
  classNamed(name) {
    return this.system.classNamed(name);
  }
  globalNamed(name) {
    return this.system.globalNamed(name);
  }
  setGlobal(name, value) {
    return this.system.setGlobal(name, value);
  }
  classOf(value) {
    return classOf(this.system, value);
  }
  isKindOf(value, className) {
    return isKindOf(this.system, value, className);
  }
  canUnderstand(receiver, selector) {
    return canUnderstand(this.system, receiver, selector);
  }
  compile(source) {
    const ast = parseExpression(source);
    const code = compileExpression(ast);
    return { ast, code, disassembly: disassemble(code), verification: verifyCode(code) };
  }
  compileMethod(className, source, classSide = false) {
    const ast = parseMethodSource(source);
    const code = compileMethod(ast);
    const method = installMethod(this.system, className, ast, classSide, 'user');
    method.bytecode = code;
    return { ast, code, method, disassembly: disassemble(code) };
  }
  disassemble(source) {
    return disassemble(compileExpression(parseExpression(source)));
  }
  format(source) {
    return formatSource(source);
  }
  formatMethod(source) {
    return formatMethodSource(source);
  }
  differential(source) {
    const interpreterSystem = new PawSmalltalk({ engine: 'interpreter' });
    const vmSystem = new PawSmalltalk({ engine: 'vm' });
    let interpreterResult;
    let vmResult;
    let interpreterError = null;
    let vmError = null;
    try {
      interpreterResult = interpreterSystem.printString(interpreterSystem.evaluate(source));
    } catch (error) {
      interpreterError = describeError(error);
    }
    try {
      vmResult = vmSystem.printString(vmSystem.evaluate(source));
    } catch (error) {
      vmError = describeError(error);
    }
    const equal = interpreterError === vmError && interpreterResult === vmResult;
    return {
      source,
      equal,
      interpreter: interpreterResult ?? null,
      vm: vmResult ?? null,
      interpreterError,
      vmError,
    };
  }
  differentialAll(sources) {
    return sources.map((source) => this.differential(source));
  }
  fileIn(source) {
    const chunks = splitChunks(source).map((chunk) => chunk.trim()).filter(Boolean);
    const results = [];
    let methodClass = null;
    let methodClassSide = false;
    for (const chunk of chunks) {
      const methodsMatch = chunk.match(/^([A-Za-z_][A-Za-z0-9_]*)(\s+class)?\s+methodsFor:\s*'[^']*'$/);
      if (methodsMatch) {
        methodClass = methodsMatch[1];
        methodClassSide = Boolean(methodsMatch[2]);
        continue;
      }
      if (methodClass && !/subclass:/.test(chunk)) {
        const method = this.defineMethod(methodClass, chunk, { classSide: methodClassSide });
        results.push({ kind: 'method', className: methodClass, selector: method.selector });
        continue;
      }
      methodClass = null;
      methodClassSide = false;
      const value = this.evaluate(chunk);
      results.push({ kind: 'expression', value: this.printString(value) });
    }
    return results;
  }
  transcriptContents() {
    return this.system.transcriptContents();
  }
  clearTranscript() {
    this.system.clearTranscript();
    return this;
  }
  stats() {
    return this.system.stats();
  }
  classNames() {
    return this.system.classNames();
  }
  selectors() {
    return allSelectorsInSystem(this.system);
  }
  implementorsOf(selector) {
    return implementorsOf(this.system, selector);
  }
  sendersOf(selector) {
    return sendersOf(this.system, selector);
  }
  methodsOf(className, classSide = false) {
    const klass = this.system.requireClass(className);
    const target = classSide ? klass.metaclass : klass;
    return target.selectors();
  }
  snapshot() {
    const userClasses = [];
    for (const klass of this.system.classes.values()) {
      if (klass.category === 'User') {
        userClasses.push({
          name: klass.name,
          superclass: klass.superclass ? klass.superclass.name : null,
          instVars: [...klass.instVarNames],
          classVars: [...klass.classVarNames],
        });
      }
    }
    return {
      version: this.system.version,
      classes: userClasses,
      methods: this.system.methodSources
        .filter((entry) => entry.source)
        .map((entry) => ({ ...entry })),
      globals: [...this.system.globals.keys()].sort(),
    };
  }
  restoreSnapshot(snapshot) {
    for (const entry of snapshot.classes ?? []) {
      this.defineClass(entry.name, entry.superclass ?? 'Object', entry.instVars, entry.classVars);
    }
    for (const entry of snapshot.methods ?? []) {
      if (this.system.classNamed(entry.className) && entry.source) {
        this.defineMethod(entry.className, entry.source, { classSide: entry.classSide });
      }
    }
    return this;
  }
  describe(value) {
    return describeValue(value);
  }
  symbol(name) {
    return internSymbol(name);
  }
  reset() {
    this.system = createSystem();
    this.interpreter = new Interpreter(this.system);
    this.vm = new BytecodeVM(this.system);
    this.history = [];
    return this;
  }
}
export function evaluate(source, options = {}) {
  return new PawSmalltalk(options).evaluate(source);
}
export function evaluatePrint(source, options = {}) {
  const smalltalk = new PawSmalltalk(options);
  return smalltalk.printString(smalltalk.evaluate(source));
}
export function differential(source) {
  return new PawSmalltalk().differential(source);
}
