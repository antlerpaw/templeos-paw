import {
  assignVariable, basicNew, canUnderstand, classOf, createEnvironment,
  definingClassOfEnv, homeOfEnv, isKindOf, lookupMethod, makeException,
  dispatchSignal, printValue, resolveVariable, selfOfEnv, signalException,
} from './classes.mjs';
import {
  ArgumentError, MessageNotUnderstoodError, PassSignal, ReturnSignal,
  STSignal, wrapPrimitiveError,
} from './errors.mjs';
import {
  STBlock, STClass, STMessage, STObject, describeValue, internSymbol, normalizeNil,
} from './values.mjs';
let nextHomeId = 1;
export function makeHome(selector) {
  const home = { id: nextHomeId, selector, active: true };
  nextHomeId += 1;
  return home;
}
export function cloneLiteralValue(system, node) {
  if (node.type === 'ArrayLiteral') {
    return node.elements.map((element) => cloneLiteralElement(system, element));
  }
  if (node.type === 'ByteArrayLiteral') {
    const byteArray = basicNew(system, 'ByteArray');
    byteArray.native = { bytes: [...node.bytes] };
    return byteArray;
  }
  return node.value;
}
export function cloneLiteralElement(system, element) {
  if (element && typeof element === 'object' && element.type === 'ArrayLiteral') {
    return element.elements.map((nested) => cloneLiteralElement(system, nested));
  }
  if (element && typeof element === 'object' && element.type === 'ByteArrayLiteral') {
    const byteArray = basicNew(system, 'ByteArray');
    byteArray.native = { bytes: [...element.bytes] };
    return byteArray;
  }
  return element;
}
export function makeContext(system, engine) {
  const ctx = {
    system,
    engine,
    send(receiver, selector, args = []) {
      return engine.send(receiver, selector, args);
    },
    sendSuper(receiver, selector, args, definingClass) {
      return engine.sendSuper(receiver, selector, args, definingClass);
    },
    callBlock(block, args = []) {
      return callBlockValue(system, block, args);
    },
    classOf(value) {
      return classOf(system, value);
    },
    isKindOf(value, className) {
      return isKindOf(system, value, className);
    },
    canUnderstand(receiver, selector) {
      return canUnderstand(system, receiver, selector);
    },
    printString(value) {
      if (value instanceof STObject || value instanceof STClass) {
        const found = lookupMethod(system, value, 'printString');
        if (found && found.definingClass.name !== 'Object') {
          return engine.send(value, 'printString', []);
        }
      }
      return printValue(system, value);
    },
    displayString(value) {
      if (typeof value === 'string') return value;
      return ctx.printString(value);
    },
    signal(className, message) {
      signalException(system, className, message);
    },
    makeException(className, message) {
      return makeException(system, className, message);
    },
    basicNew(className) {
      return basicNew(system, className);
    },
    equals(left, right) {
      return engine.send(left, '=', [right]) === true;
    },
    compare(left, right) {
      if (engine.send(left, '<', [right]) === true) return -1;
      if (engine.send(left, '>', [right]) === true) return 1;
      return 0;
    },
  };
  return ctx;
}
export function callBlockValue(system, block, args = []) {
  if (!(block instanceof STBlock)) {
    throw new ArgumentError(`Expected a BlockClosure, got ${describeValue(block)}`);
  }
  if (args.length !== block.params.length) {
    throw new ArgumentError(
      `Block expects ${block.params.length} argument(s), got ${args.length}`,
    );
  }
  system.blockValueCount += 1;
  if (!block.invoke) {
    throw new ArgumentError('Block has no executor');
  }
  return normalizeNil(block.invoke(args));
}
export class Interpreter {
  constructor(system) {
    this.system = system;
    this.ctx = makeContext(system, this);
    this.depth = 0;
  }
  evaluateSequence(sequence, env = null) {
    const home = makeHome('evaluate');
    const topEnv = env ?? createEnvironment(null, null, null, home);
    if (!topEnv.home) topEnv.home = home;
    try {
      return normalizeNil(this.executeSequence(sequence, topEnv));
    } catch (error) {
      if (error instanceof ReturnSignal && error.home === home) {
        return normalizeNil(error.value);
      }
      throw error;
    } finally {
      home.active = false;
    }
  }
  evaluateWithSelf(sequence, selfValue, definingClass = null) {
    const home = makeHome('evaluateWithSelf');
    const env = createEnvironment(null, selfValue, definingClass, home);
    try {
      return normalizeNil(this.executeSequence(sequence, env));
    } catch (error) {
      if (error instanceof ReturnSignal && error.home === home) {
        return normalizeNil(error.value);
      }
      throw error;
    } finally {
      home.active = false;
    }
  }
  executeSequence(sequence, env) {
    for (const temp of sequence.temps) {
      if (!env.vars.has(temp)) {
        env.vars.set(temp, null);
      }
    }
    let result = null;
    for (const statement of sequence.statements) {
      result = this.executeNode(statement, env);
    }
    return normalizeNil(result);
  }
  executeNode(node, env) {
    switch (node.type) {
      case 'Sequence':
        return this.executeSequence(node, env);
      case 'Literal':
        return node.value;
      case 'ArrayLiteral':
      case 'ByteArrayLiteral':
        return cloneLiteralValue(this.system, node);
      case 'Variable':
        return resolveVariable(this.system, env, node.name, node.position);
      case 'Self':
        return selfOfEnv(env);
      case 'Super':
        return selfOfEnv(env);
      case 'Assignment': {
        const value = this.executeNode(node.value, env);
        return assignVariable(this.system, env, node.name, normalizeNil(value), node.position);
      }
      case 'Return': {
        const value = this.executeNode(node.value, env);
        const home = homeOfEnv(env);
        if (!home || !home.active) {
          signalException(this.system, 'BlockCannotReturn', 'Block cannot return from a method that has already returned');
        }
        throw new ReturnSignal(home, normalizeNil(value));
      }
      case 'Block':
        return this.makeBlock(node, env);
      case 'DynamicArray':
        return node.elements.map((element) => normalizeNil(this.executeNode(element, env)));
      case 'Message':
        return this.executeMessage(node, env);
      case 'Cascade':
        return this.executeCascade(node, env);
      default:
        throw new ArgumentError(`Cannot execute AST node type ${node.type}`);
    }
  }
  executeMessage(node, env) {
    const isSuper = node.receiver.type === 'Super';
    const receiver = this.executeNode(node.receiver, env);
    const args = node.args.map((arg) => normalizeNil(this.executeNode(arg, env)));
    if (isSuper) {
      return this.sendSuper(receiver, node.selector, args, definingClassOfEnv(env));
    }
    return this.send(receiver, node.selector, args);
  }
  executeCascade(node, env) {
    const receiver = this.executeNode(node.receiver, env);
    for (const message of node.messages) {
      const args = message.args.map((arg) => normalizeNil(this.executeNode(arg, env)));
      this.send(receiver, message.selector, args);
    }
    return normalizeNil(receiver);
  }
  makeBlock(node, env) {
    const home = homeOfEnv(env);
    const definingClass = definingClassOfEnv(env);
    const selfValue = selfOfEnv(env);
    const block = new STBlock({
      params: [...node.params],
      temps: [...node.temps],
      body: node.body,
      env,
      home,
      definingClass,
    });
    block.invoke = (args) => {
      const blockEnv = createEnvironment(env, selfValue, definingClass, home);
      node.params.forEach((param, index) => {
        blockEnv.vars.set(param, normalizeNil(args[index]));
      });
      return normalizeNil(this.executeSequence(node.body, blockEnv));
    };
    return block;
  }
  send(receiver, selector, args = []) {
    return this.performSend(receiver, selector, args, null);
  }
  sendSuper(receiver, selector, args, definingClass) {
    const startClass = definingClass ? definingClass.superclass : null;
    if (!startClass) {
      return this.messageNotUnderstood(receiver, selector, args);
    }
    return this.performSend(receiver, selector, args, startClass);
  }
  performSend(receiver, selector, args, startClass) {
    this.system.sendCount += 1;
    const found = lookupMethod(this.system, receiver, selector, startClass);
    if (!found) {
      return this.messageNotUnderstood(receiver, selector, args);
    }
    return this.invokeMethod(receiver, found.method, found.definingClass, args);
  }
  invokeMethod(receiver, method, definingClass, args) {
    if (args.length !== method.params.length) {
      throw new ArgumentError(
        `Selector ${method.selector} expects ${method.params.length} argument(s), got ${args.length}`,
        method.selector,
      );
    }
    if (method.kind === 'primitive') {
      try {
        return normalizeNil(method.fn(this.ctx, receiver, args));
      } catch (error) {
        throw wrapPrimitiveError(error, method.selector);
      }
    }
    const home = makeHome(method.selector);
    const env = createEnvironment(null, receiver, definingClass, home);
    method.params.forEach((param, index) => {
      env.vars.set(param, normalizeNil(args[index]));
    });
    for (const temp of method.temps) {
      env.vars.set(temp, null);
    }
    this.depth += 1;
    try {
      this.executeSequence(method.body, env);
      return receiver;
    } catch (error) {
      if (error instanceof ReturnSignal && error.home === home) {
        return normalizeNil(error.value);
      }
      throw error;
    } finally {
      this.depth -= 1;
      home.active = false;
    }
  }
  messageNotUnderstood(receiver, selector, args) {
    if (selector !== 'doesNotUnderstand:') {
      const handler = lookupMethod(this.system, receiver, 'doesNotUnderstand:');
      if (handler && handler.definingClass.name !== 'Object') {
        const message = basicNew(this.system, 'Message');
        message.native = { selector: internSymbol(selector), arguments: [...args] };
        message.setSlot('selector', internSymbol(selector));
        message.setSlot('arguments', [...args]);
        return this.invokeMethod(receiver, handler.method, handler.definingClass, [message]);
      }
    }
    const description = printValue(this.system, receiver);
    const exception = makeException(
      this.system,
      'MessageNotUnderstood',
      `${description} does not understand #${selector}`,
    );
    exception.native.selector = internSymbol(selector);
    exception.native.receiver = receiver;
    exception.native.arguments = [...args];
    return dispatchSignal(this.system, exception);
  }
  perform(receiver, selector, args = []) {
    return this.send(receiver, selector, args);
  }
}
export function createInterpreter(system) {
  return new Interpreter(system);
}
export function evaluateWithInterpreter(system, sequence) {
  return new Interpreter(system).evaluateSequence(sequence);
}
export function isExceptionOfClass(system, exceptionObject, handlerClass) {
  if (!handlerClass) return false;
  if (handlerClass instanceof STClass) {
    return isKindOf(system, exceptionObject, handlerClass);
  }
  return false;
}
export function rethrowPass(error) {
  if (error instanceof PassSignal) {
    throw error.originalSignal;
  }
  throw error;
}
export function messageObject(system, selector, args) {
  const message = new STMessage(selector, args);
  const object = basicNew(system, 'Message');
  object.native = { selector: internSymbol(selector), arguments: [...args] };
  object.setSlot('selector', internSymbol(selector));
  object.setSlot('arguments', [...args]);
  object.jsMessage = message;
  return object;
}
