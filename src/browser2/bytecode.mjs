import { collectVarNames, collectPatternNames, collectFunctionDecls, collectLexicalDecls } from './environment.mjs';
import { unsupported, typeError } from './errors.mjs';
import { cloneAst } from './ast.mjs';
export const Op = {
  CONST: 'CONST', UNDEFINED: 'UNDEFINED', NULL: 'NULL', TRUE: 'TRUE', FALSE: 'FALSE',
  POP: 'POP', DUP: 'DUP', SWAP: 'SWAP', LOAD: 'LOAD', STORE: 'STORE',
  DECLARE: 'DECLARE', INIT: 'INIT', TYPEOF_NAME: 'TYPEOF_NAME',
  ENTER_SCOPE: 'ENTER_SCOPE', EXIT_SCOPE: 'EXIT_SCOPE', COPY_SCOPE: 'COPY_SCOPE',
  ADD: 'ADD', SUB: 'SUB', MUL: 'MUL', DIV: 'DIV', MOD: 'MOD', POW: 'POW',
  EQ: 'EQ', NE: 'NE', SEQ: 'SEQ', SNE: 'SNE', LT: 'LT', GT: 'GT', LE: 'LE', GE: 'GE',
  BITAND: 'BITAND', BITOR: 'BITOR', BITXOR: 'BITXOR', SHL: 'SHL', SHR: 'SHR', USHR: 'USHR',
  IN: 'IN', INSTANCEOF: 'INSTANCEOF', NOT: 'NOT', NEG: 'NEG', POS: 'POS',
  BITNOT: 'BITNOT', TYPEOF: 'TYPEOF', VOID: 'VOID', IS_UNDEFINED: 'IS_UNDEFINED',
  JUMP: 'JUMP', JUMP_IF_FALSE: 'JUMP_IF_FALSE', JUMP_IF_TRUE: 'JUMP_IF_TRUE',
  JUMP_IF_FALSE_KEEP: 'JUMP_IF_FALSE_KEEP', JUMP_IF_TRUE_KEEP: 'JUMP_IF_TRUE_KEEP',
  JUMP_IF_NULLISH_KEEP: 'JUMP_IF_NULLISH_KEEP',
  JUMP_IF_NOT_NULLISH_KEEP: 'JUMP_IF_NOT_NULLISH_KEEP',
  CALL: 'CALL', CALL_SPREAD: 'CALL_SPREAD', NEW: 'NEW', NEW_SPREAD: 'NEW_SPREAD',
  RETURN: 'RETURN', THROW: 'THROW', PUSH_HANDLER: 'PUSH_HANDLER', POP_HANDLER: 'POP_HANDLER',
  MAKE_FUNCTION: 'MAKE_FUNCTION', MAKE_ARRAY: 'MAKE_ARRAY', APPEND: 'APPEND',
  APPEND_HOLE: 'APPEND_HOLE', ARRAY_SPREAD: 'ARRAY_SPREAD', ITER_TO_ARRAY: 'ITER_TO_ARRAY',
  MAKE_OBJECT: 'MAKE_OBJECT', MERGE_OBJECT: 'MERGE_OBJECT', OBJECT_REST: 'OBJECT_REST',
  GET_PROP: 'GET_PROP', GET_INDEX: 'GET_INDEX', SET_PROP: 'SET_PROP', SET_INDEX: 'SET_INDEX',
  DEFINE_METHOD: 'DEFINE_METHOD', DELETE_INDEX: 'DELETE_INDEX',
  GET_THIS: 'GET_THIS', GET_ITERATOR: 'GET_ITERATOR', ITER_NEXT: 'ITER_NEXT',
  BUILD_TEMPLATE: 'BUILD_TEMPLATE', MAKE_TEMPLATE_STRINGS: 'MAKE_TEMPLATE_STRINGS',
  SET_COMPLETION: 'SET_COMPLETION', RETURN_COMPLETION: 'RETURN_COMPLETION',
  LOAD_ARG: 'LOAD_ARG', LOAD_REST_ARG: 'LOAD_REST_ARG', MAKE_ARGUMENTS: 'MAKE_ARGUMENTS',
  INIT_VAR: 'INIT_VAR', SET_FUNCTION_NAME: 'SET_FUNCTION_NAME', FOR_IN_KEYS: 'FOR_IN_KEYS',
};
const BINARY_OPS = {
  '+': Op.ADD, '-': Op.SUB, '*': Op.MUL, '/': Op.DIV, '%': Op.MOD, '**': Op.POW,
  '==': Op.EQ, '!=': Op.NE, '===': Op.SEQ, '!==': Op.SNE,
  '<': Op.LT, '>': Op.GT, '<=': Op.LE, '>=': Op.GE,
  '&': Op.BITAND, '|': Op.BITOR, '^': Op.BITXOR,
  '<<': Op.SHL, '>>': Op.SHR, '>>>': Op.USHR,
  in: Op.IN, instanceof: Op.INSTANCEOF,
};
export function foldConstants(root) {
  const ast = cloneAst(root);
  const visit = (node) => {
    if (!node || typeof node !== 'object') return node;
    for (const key of Object.keys(node)) {
      const value = node[key];
      if (Array.isArray(value)) node[key] = value.map((item) => visit(item));
      else if (value && typeof value === 'object' && value.type) node[key] = visit(value);
    }
    if (node.type === 'Binary' && node.left.type === 'Literal' && node.right.type === 'Literal') {
      const folded = foldBinary(node.operator, node.left.value, node.right.value);
      if (folded !== undefined || node.operator === '===') {
        return { type: 'Literal', value: folded, line: node.line, col: node.col };
      }
    }
    if (node.type === 'Unary' && node.argument.type === 'Literal') {
      const folded = foldUnary(node.operator, node.argument.value);
      if (folded !== undefined) return { type: 'Literal', value: folded, line: node.line, col: node.col };
    }
    if (node.type === 'Conditional' && node.test.type === 'Literal') {
      return node.test.value ? node.consequent : node.alternate;
    }
    if (node.type === 'Logical' && node.left.type === 'Literal') {
      if (node.operator === '&&') return node.left.value ? node.right : node.left;
      if (node.operator === '||') return node.left.value ? node.left : node.right;
      if (node.operator === '??') return node.left.value === null || node.left.value === undefined ? node.right : node.left;
    }
    return node;
  };
  return visit(ast);
}
function foldBinary(operator, left, right) {
  const numeric = typeof left === 'number' && typeof right === 'number';
  switch (operator) {
    case '+':
      if (numeric || typeof left === 'string' || typeof right === 'string') return left + right;
      return undefined;
    case '-': return numeric ? left - right : undefined;
    case '*': return numeric ? left * right : undefined;
    case '/': return numeric ? left / right : undefined;
    case '%': return numeric ? left % right : undefined;
    case '**': return numeric ? left ** right : undefined;
    case '===': return left === right;
    case '!==': return left !== right;
    case '==': return left == right;
    case '!=': return left != right;
    case '<': return numeric || (typeof left === 'string' && typeof right === 'string') ? left < right : undefined;
    case '>': return numeric || (typeof left === 'string' && typeof right === 'string') ? left > right : undefined;
    case '<=': return numeric ? left <= right : undefined;
    case '>=': return numeric ? left >= right : undefined;
    case '&': return numeric ? left & right : undefined;
    case '|': return numeric ? left | right : undefined;
    case '^': return numeric ? left ^ right : undefined;
    case '<<': return numeric ? left << right : undefined;
    case '>>': return numeric ? left >> right : undefined;
    case '>>>': return numeric ? left >>> right : undefined;
    default: return undefined;
  }
}
function foldUnary(operator, value) {
  switch (operator) {
    case '!': return !value;
    case '-': return typeof value === 'number' ? -value : undefined;
    case '+': return typeof value === 'number' ? value : undefined;
    case '~': return typeof value === 'number' ? ~value : undefined;
    case 'typeof': return value === null ? 'object' : typeof value;
    case 'void': return undefined;
    default: return undefined;
  }
}
export class Chunk {
  constructor(name = '<main>') {
    this.name = name;
    this.code = [];
    this.constants = [];
    this.functions = [];
    this.params = [];
    this.isArrow = false;
    this.expression = false;
  }
}
class Compiler {
  constructor(name) {
    this.chunk = new Chunk(name);
    this.contexts = [];
    this.scopeDepth = 0;
    this.handlerDepth = 0;
    this.hiddenSeq = 0;
  }
  emit(op, a = null, b = null, node = null) {
    this.chunk.code.push({ op, a, b, line: node ? node.line || 0 : 0, col: node ? node.col || 0 : 0 });
    return this.chunk.code.length - 1;
  }
  constant(value) {
    const index = this.chunk.constants.findIndex((item) => Object.is(item, value));
    if (index >= 0) return index;
    this.chunk.constants.push(value);
    return this.chunk.constants.length - 1;
  }
  emitConst(value, node = null) {
    if (value === undefined) return this.emit(Op.UNDEFINED, null, null, node);
    if (value === null) return this.emit(Op.NULL, null, null, node);
    if (value === true) return this.emit(Op.TRUE, null, null, node);
    if (value === false) return this.emit(Op.FALSE, null, null, node);
    return this.emit(Op.CONST, this.constant(value), null, node);
  }
  patch(index, target = this.chunk.code.length) {
    this.chunk.code[index].a = target;
  }
  hidden() {
    this.hiddenSeq += 1;
    return `*hidden${this.hiddenSeq}*`;
  }
  declareHidden(node = null) {
    const name = this.hidden();
    this.emit(Op.DECLARE, this.constant(name), 'let', node);
    return name;
  }
  storeHidden(name, node = null) {
    this.emit(Op.INIT, this.constant(name), null, node);
  }
  loadName(name, node = null) {
    this.emit(Op.LOAD, this.constant(name), null, node);
  }
  enterScope(node = null) {
    this.emit(Op.ENTER_SCOPE, null, null, node);
    this.scopeDepth += 1;
  }
  exitScope(node = null) {
    this.emit(Op.EXIT_SCOPE, null, null, node);
    this.scopeDepth -= 1;
  }
  compileProgram(ast) {
    this.hoist(ast.body);
    this.declareLexicals(ast.body);
    this.compileStatements(ast.body);
    this.emit(Op.RETURN_COMPLETION);
    return this.chunk;
  }
  compileFunction(node, name) {
    this.chunk.params = node.params;
    this.chunk.isArrow = node.type === 'ArrowFunction';
    this.chunk.expression = Boolean(node.expression);
    for (let i = 0; i < node.params.length; i += 1) {
      const param = node.params[i];
      if (param.type === 'RestElement') {
        this.emit(Op.LOAD_REST_ARG, i, null, param);
        this.compilePatternStore(param.argument, 'declare', param);
      } else {
        this.emit(Op.LOAD_ARG, i, null, param);
        this.compilePatternStore(param, 'declare', param);
      }
    }
    if (!this.chunk.isArrow) this.emit(Op.MAKE_ARGUMENTS);
    if (node.expression) {
      this.compileExpr(node.body);
      this.emit(Op.RETURN, null, null, node);
      return this.chunk;
    }
    this.hoist(node.body.body);
    this.declareLexicals(node.body.body);
    this.compileStatements(node.body.body);
    this.emit(Op.UNDEFINED);
    this.emit(Op.RETURN);
    return this.chunk;
  }
  hoist(statements) {
    for (const name of collectVarNames(statements)) {
      this.emit(Op.DECLARE, this.constant(name), 'var');
      this.emit(Op.UNDEFINED);
      this.emit(Op.INIT_VAR, this.constant(name));
    }
    for (const decl of collectFunctionDecls(statements)) {
      this.compileFunctionValue(decl, decl.id.name);
      this.emit(Op.DECLARE, this.constant(decl.id.name), 'function');
      this.emit(Op.INIT, this.constant(decl.id.name), null, decl);
    }
  }
  declareLexicals(statements) {
    for (const entry of collectLexicalDecls(statements)) {
      this.emit(Op.DECLARE, this.constant(entry.name), entry.kind, entry.node);
    }
    if (this.scopeDepth > 0) {
      for (const decl of collectFunctionDecls(statements)) {
        this.compileFunctionValue(decl, decl.id.name);
        this.emit(Op.DECLARE, this.constant(decl.id.name), 'function');
        this.emit(Op.INIT, this.constant(decl.id.name), null, decl);
      }
    }
  }
  compileFunctionValue(node, name) {
    const sub = new Compiler(name || '<anonymous>');
    const chunk = sub.compileFunction(node, name);
    const index = this.chunk.functions.length;
    this.chunk.functions.push(chunk);
    this.emit(Op.MAKE_FUNCTION, index, null, node);
  }
  compileStatements(statements) {
    for (const stmt of statements) this.compileStatement(stmt);
  }
  compileBlock(block) {
    this.enterScope(block);
    this.declareLexicals(block.body);
    this.compileStatements(block.body);
    this.exitScope(block);
  }
  unwindTo(context, node) {
    for (let i = this.handlerDepth; i > context.handlerDepth; i -= 1) this.emit(Op.POP_HANDLER, null, null, node);
    for (let i = this.scopeDepth; i > context.scopeDepth; i -= 1) this.emit(Op.EXIT_SCOPE, null, null, node);
  }
  compileStatement(node, label = null) {
    switch (node.type) {
      case 'Empty':
        return;
      case 'Block':
        this.compileBlock(node);
        return;
      case 'ExprStmt':
        this.compileExpr(node.expression);
        this.emit(Op.SET_COMPLETION, null, null, node);
        return;
      case 'VarDecl':
        this.compileVarDecl(node);
        return;
      case 'FunctionDecl':
        return;
      case 'ClassDecl':
        throw unsupported('classes in bytecode VM (use interpreter)', node);
      case 'If': {
        this.compileExpr(node.test);
        const elseJump = this.emit(Op.JUMP_IF_FALSE, null, null, node);
        this.compileStatement(node.consequent);
        if (node.alternate) {
          const endJump = this.emit(Op.JUMP, null, null, node);
          this.patch(elseJump);
          this.compileStatement(node.alternate);
          this.patch(endJump);
        } else {
          this.patch(elseJump);
        }
        return;
      }
      case 'While':
        this.compileWhile(node, label);
        return;
      case 'DoWhile':
        this.compileDoWhile(node, label);
        return;
      case 'For':
        this.compileFor(node, label);
        return;
      case 'ForOf':
        this.compileForOf(node, label);
        return;
      case 'ForIn':
        this.compileForIn(node, label);
        return;
      case 'Return':
        if (node.argument) this.compileExpr(node.argument);
        else this.emit(Op.UNDEFINED, null, null, node);
        this.emit(Op.RETURN, null, null, node);
        return;
      case 'Break':
        this.compileBreak(node);
        return;
      case 'Continue':
        this.compileContinue(node);
        return;
      case 'Throw':
        this.compileExpr(node.argument);
        this.emit(Op.THROW, null, null, node);
        return;
      case 'Try':
        this.compileTry(node);
        return;
      case 'Switch':
        this.compileSwitch(node);
        return;
      case 'Labeled': {
        const context = {
          type: 'label', label: node.label, breaks: [], continues: [],
          scopeDepth: this.scopeDepth, handlerDepth: this.handlerDepth,
        };
        this.contexts.push(context);
        this.compileStatement(node.body, node.label);
        this.contexts.pop();
        for (const jump of context.breaks) this.patch(jump);
        return;
      }
      case 'Debugger':
        return;
      case 'ImportDecl':
      case 'ExportList':
        throw unsupported('modules in bytecode VM (use interpreter)', node);
      case 'ExportDecl':
        this.compileStatement(node.declaration);
        return;
      case 'ExportDefault':
        throw unsupported('modules in bytecode VM (use interpreter)', node);
      default:
        throw unsupported(`statement ${node.type} in bytecode VM`, node);
    }
  }
  compileVarDecl(node) {
    for (const decl of node.declarations) {
      if (!decl.init && node.kind === 'var' && decl.id.type === 'Identifier') continue;
      if (decl.init) {
        this.compileExpr(decl.init);
        if (decl.id.type === 'Identifier' && (decl.init.type === 'ArrowFunction' || decl.init.type === 'FunctionExpr')) {
          this.emit(Op.SET_FUNCTION_NAME, this.constant(decl.id.name), null, decl);
        }
      } else {
        this.emit(Op.UNDEFINED, null, null, decl);
      }
      this.compilePatternStore(decl.id, node.kind === 'var' ? 'var' : 'declare', decl);
    }
  }
  loopContext(label, extra = {}) {
    return {
      type: 'loop', label, breaks: [], continues: [],
      scopeDepth: this.scopeDepth, handlerDepth: this.handlerDepth, ...extra,
    };
  }
  finishLoop(context) {
    for (const jump of context.breaks) this.patch(jump);
  }
  compileWhile(node, label) {
    const context = this.loopContext(label);
    this.contexts.push(context);
    const loopStart = this.chunk.code.length;
    this.compileExpr(node.test);
    const exitJump = this.emit(Op.JUMP_IF_FALSE, null, null, node);
    this.compileStatement(node.body);
    const continueTarget = this.chunk.code.length;
    this.emit(Op.JUMP, loopStart, null, node);
    this.patch(exitJump);
    this.contexts.pop();
    for (const jump of context.continues) this.patch(jump, continueTarget);
    this.finishLoop(context);
  }
  compileDoWhile(node, label) {
    const context = this.loopContext(label);
    this.contexts.push(context);
    const loopStart = this.chunk.code.length;
    this.compileStatement(node.body);
    const continueTarget = this.chunk.code.length;
    this.compileExpr(node.test);
    this.emit(Op.JUMP_IF_TRUE, loopStart, null, node);
    this.contexts.pop();
    for (const jump of context.continues) this.patch(jump, continueTarget);
    this.finishLoop(context);
  }
  compileFor(node, label) {
    const isLexical = node.init && node.init.type === 'VarDecl' && node.init.kind !== 'var';
    let names = null;
    if (isLexical) {
      this.enterScope(node);
      names = [];
      for (const decl of node.init.declarations) {
        for (const name of collectPatternNames(decl.id)) {
          names.push(name);
          this.emit(Op.DECLARE, this.constant(name), node.init.kind, decl);
        }
      }
      this.compileVarDecl(node.init);
    } else if (node.init) {
      if (node.init.type === 'VarDecl') this.compileVarDecl(node.init);
      else {
        this.compileExpr(node.init);
        this.emit(Op.POP, null, null, node);
      }
    }
    const context = this.loopContext(label);
    this.contexts.push(context);
    const loopStart = this.chunk.code.length;
    let exitJump = null;
    if (node.test) {
      this.compileExpr(node.test);
      exitJump = this.emit(Op.JUMP_IF_FALSE, null, null, node);
    }
    this.compileStatement(node.body);
    const continueTarget = this.chunk.code.length;
    if (isLexical) this.emit(Op.COPY_SCOPE, this.constant(names), null, node);
    if (node.update) {
      this.compileExpr(node.update);
      this.emit(Op.POP, null, null, node);
    }
    this.emit(Op.JUMP, loopStart, null, node);
    if (exitJump !== null) this.patch(exitJump);
    this.contexts.pop();
    for (const jump of context.continues) this.patch(jump, continueTarget);
    this.finishLoop(context);
    if (isLexical) this.exitScope(node);
  }
  compileForOf(node, label) {
    this.compileExpr(node.right);
    this.emit(Op.GET_ITERATOR, null, null, node);
    const iterName = this.declareHidden(node);
    this.storeHidden(iterName, node);
    const context = this.loopContext(label);
    this.contexts.push(context);
    const loopStart = this.chunk.code.length;
    this.loadName(iterName, node);
    this.emit(Op.ITER_NEXT, null, null, node);
    this.emit(Op.DUP, null, null, node);
    this.emit(Op.GET_PROP, this.constant('done'), null, node);
    const exitJump = this.emit(Op.JUMP_IF_TRUE, null, null, node);
    this.emit(Op.GET_PROP, this.constant('value'), null, node);
    const isLexical = node.left.type === 'VarDecl' && node.left.kind !== 'var';
    if (isLexical) {
      this.enterScope(node);
      const decl = node.left.declarations[0];
      for (const name of collectPatternNames(decl.id)) {
        this.emit(Op.DECLARE, this.constant(name), node.left.kind, decl);
      }
      this.compilePatternStore(decl.id, 'declare', node);
    } else if (node.left.type === 'VarDecl') {
      this.compilePatternStore(node.left.declarations[0].id, 'var', node);
    } else {
      this.compilePatternStore(node.left, 'assign', node);
    }
    this.compileStatement(node.body);
    if (isLexical) this.exitScope(node);
    const continueTarget = this.chunk.code.length;
    this.emit(Op.JUMP, loopStart, null, node);
    this.patch(exitJump);
    this.emit(Op.POP, null, null, node);
    this.contexts.pop();
    for (const jump of context.continues) this.patch(jump, continueTarget);
    this.finishLoop(context);
  }
  compileForIn(node, label) {
    this.compileExpr(node.right);
    this.emit(Op.FOR_IN_KEYS, null, null, node);
    const keysName = this.declareHidden(node);
    this.storeHidden(keysName, node);
    const indexName = this.declareHidden(node);
    this.emitConst(0, node);
    this.storeHidden(indexName, node);
    const context = this.loopContext(label);
    this.contexts.push(context);
    const loopStart = this.chunk.code.length;
    this.loadName(indexName, node);
    this.loadName(keysName, node);
    this.emit(Op.GET_PROP, this.constant('length'), null, node);
    this.emit(Op.LT, null, null, node);
    const exitJump = this.emit(Op.JUMP_IF_FALSE, null, null, node);
    this.loadName(keysName, node);
    this.loadName(indexName, node);
    this.emit(Op.GET_INDEX, null, null, node);
    const isLexical = node.left.type === 'VarDecl' && node.left.kind !== 'var';
    if (isLexical) {
      this.enterScope(node);
      const decl = node.left.declarations[0];
      for (const name of collectPatternNames(decl.id)) {
        this.emit(Op.DECLARE, this.constant(name), node.left.kind, decl);
      }
      this.compilePatternStore(decl.id, 'declare', node);
    } else if (node.left.type === 'VarDecl') {
      this.compilePatternStore(node.left.declarations[0].id, 'var', node);
    } else {
      this.compilePatternStore(node.left, 'assign', node);
    }
    this.compileStatement(node.body);
    if (isLexical) this.exitScope(node);
    const continueTarget = this.chunk.code.length;
    this.loadName(indexName, node);
    this.emitConst(1, node);
    this.emit(Op.ADD, null, null, node);
    this.emit(Op.STORE, this.constant(indexName), null, node);
    this.emit(Op.JUMP, loopStart, null, node);
    this.patch(exitJump);
    this.contexts.pop();
    for (const jump of context.continues) this.patch(jump, continueTarget);
    this.finishLoop(context);
  }
  compileTry(node) {
    if (node.finalizer) throw unsupported('try/finally in bytecode VM (use interpreter)', node);
    const handlerJump = this.emit(Op.PUSH_HANDLER, null, null, node);
    this.handlerDepth += 1;
    this.contexts.push({ type: 'try', breaks: [], continues: [], scopeDepth: this.scopeDepth, handlerDepth: this.handlerDepth });
    this.compileBlock(node.block);
    this.contexts.pop();
    this.handlerDepth -= 1;
    this.emit(Op.POP_HANDLER, null, null, node);
    const endJump = this.emit(Op.JUMP, null, null, node);
    this.patch(handlerJump);
    if (node.handler) {
      this.enterScope(node);
      if (node.handler.param) {
        for (const name of collectPatternNames(node.handler.param)) {
          this.emit(Op.DECLARE, this.constant(name), 'let', node);
        }
        this.compilePatternStore(node.handler.param, 'declare', node);
      } else {
        this.emit(Op.POP, null, null, node);
      }
      this.declareLexicals(node.handler.body.body);
      this.compileStatements(node.handler.body.body);
      this.exitScope(node);
    } else {
      this.emit(Op.POP, null, null, node);
      this.emit(Op.UNDEFINED, null, null, node);
      this.emit(Op.THROW, null, null, node);
    }
    this.patch(endJump);
  }
  compileSwitch(node) {
    this.compileExpr(node.discriminant);
    const discName = this.declareHidden(node);
    this.storeHidden(discName, node);
    this.enterScope(node);
    for (const switchCase of node.cases) this.declareLexicals(switchCase.consequent);
    const context = {
      type: 'switch', label: null, breaks: [], continues: [],
      scopeDepth: this.scopeDepth - 1, handlerDepth: this.handlerDepth,
    };
    const caseJumps = [];
    let defaultJump = null;
    for (const switchCase of node.cases) {
      if (switchCase.test === null) {
        defaultJump = this.emit(Op.JUMP, null, null, switchCase);
        caseJumps.push(null);
      } else {
        this.loadName(discName, switchCase);
        this.compileExpr(switchCase.test);
        this.emit(Op.SEQ, null, null, switchCase);
        caseJumps.push(this.emit(Op.JUMP_IF_TRUE, null, null, switchCase));
      }
    }
    const endJump = this.emit(Op.JUMP, null, null, node);
    this.contexts.push(context);
    node.cases.forEach((switchCase, index) => {
      if (caseJumps[index] !== null) this.patch(caseJumps[index]);
      if (switchCase.test === null && defaultJump !== null) this.patch(defaultJump);
      this.compileStatements(switchCase.consequent);
    });
    this.contexts.pop();
    this.patch(endJump);
    this.exitScope(node);
    for (const jump of context.breaks) this.patch(jump);
  }
  compileBreak(node) {
    for (let i = this.contexts.length - 1; i >= 0; i -= 1) {
      const context = this.contexts[i];
      if (node.label && context.label !== node.label) continue;
      if (!node.label && context.type !== 'loop' && context.type !== 'switch') continue;
      this.unwindTo(context, node);
      context.breaks.push(this.emit(Op.JUMP, null, null, node));
      return;
    }
    throw typeError('Illegal break statement', node);
  }
  compileContinue(node) {
    for (let i = this.contexts.length - 1; i >= 0; i -= 1) {
      const context = this.contexts[i];
      if (context.type !== 'loop') continue;
      if (node.label && context.label !== node.label) continue;
      this.unwindTo(context, node);
      context.continues.push(this.emit(Op.JUMP, null, null, node));
      return;
    }
    throw typeError('Illegal continue statement', node);
  }
  compilePatternStore(pattern, mode, node = null) {
    switch (pattern.type) {
      case 'Identifier': {
        if (mode === 'assign') this.emit(Op.STORE, this.constant(pattern.name), null, pattern);
        else if (mode === 'var') {
          this.emit(Op.DECLARE, this.constant(pattern.name), 'var', pattern);
          this.emit(Op.INIT, this.constant(pattern.name), null, pattern);
        } else {
          this.emit(Op.DECLARE, this.constant(pattern.name), 'let', pattern);
          this.emit(Op.INIT, this.constant(pattern.name), null, pattern);
        }
        return;
      }
      case 'Member': {
        const valueName = this.declareHidden(node);
        this.storeHidden(valueName, node);
        this.compileMemberObjectAndKey(pattern);
        this.loadName(valueName, node);
        this.emit(Op.SET_INDEX, null, null, pattern);
        this.emit(Op.POP, null, null, pattern);
        return;
      }
      case 'AssignmentPattern': {
        this.emit(Op.DUP, null, null, pattern);
        this.emit(Op.IS_UNDEFINED, null, null, pattern);
        const skipJump = this.emit(Op.JUMP_IF_FALSE, null, null, pattern);
        this.emit(Op.POP, null, null, pattern);
        this.compileExpr(pattern.right);
        this.patch(skipJump);
        this.compilePatternStore(pattern.left, mode, node);
        return;
      }
      case 'RestElement':
        this.compilePatternStore(pattern.argument, mode, node);
        return;
      case 'ObjectPattern': {
        this.emit(Op.CHECK_DESTRUCTURABLE, null, null, pattern);
        const picked = [];
        for (const prop of pattern.properties) {
          if (prop.type === 'RestElement') {
            this.emit(Op.DUP, null, null, prop);
            this.emit(Op.OBJECT_REST, this.constant(picked), null, prop);
            this.compilePatternStore(prop.argument, mode, node);
            continue;
          }
          this.emit(Op.DUP, null, null, prop);
          if (prop.computed) {
            this.compileExpr(prop.key);
            this.emit(Op.GET_INDEX, null, null, prop);
          } else {
            const key = prop.key.type === 'Identifier' ? prop.key.name : String(prop.key.value);
            picked.push(key);
            this.emit(Op.GET_PROP, this.constant(key), null, prop);
          }
          this.compilePatternStore(prop.value, mode, node);
        }
        this.emit(Op.POP, null, null, pattern);
        return;
      }
      case 'ArrayPattern': {
        this.emit(Op.ITER_TO_ARRAY, null, null, pattern);
        for (let i = 0; i < pattern.elements.length; i += 1) {
          const element = pattern.elements[i];
          if (element === null) continue;
          this.emit(Op.DUP, null, null, element);
          if (element.type === 'RestElement') {
            this.emitConst(i, element);
            this.emit(Op.ARRAY_SLICE_FROM, null, null, element);
            this.compilePatternStore(element.argument, mode, node);
          } else {
            this.emitConst(i, element);
            this.emit(Op.GET_INDEX, null, null, element);
            this.compilePatternStore(element, mode, node);
          }
        }
        this.emit(Op.POP, null, null, pattern);
        return;
      }
      default:
        throw unsupported(`pattern ${pattern.type} in bytecode VM`, pattern);
    }
  }
  compileMemberObjectAndKey(node) {
    if (node.object.type === 'Super') throw unsupported('super in bytecode VM (use interpreter)', node);
    this.compileExpr(node.object);
    if (node.computed) this.compileExpr(node.property);
    else this.emitConst(node.property.name, node);
  }
  compileExpr(node) {
    switch (node.type) {
      case 'Literal':
        this.emitConst(node.value, node);
        return;
      case 'Identifier':
        this.loadName(node.name, node);
        return;
      case 'This':
        this.emit(Op.GET_THIS, null, null, node);
        return;
      case 'ArrayLiteral': {
        this.emit(Op.MAKE_ARRAY, 0, null, node);
        for (const element of node.elements) {
          if (element === null) {
            this.emit(Op.APPEND_HOLE, null, null, node);
          } else if (element.type === 'Spread') {
            this.compileExpr(element.argument);
            this.emit(Op.ARRAY_SPREAD, null, null, element);
          } else {
            this.compileExpr(element);
            this.emit(Op.APPEND, null, null, element);
          }
        }
        return;
      }
      case 'ObjectLiteral':
        this.compileObjectLiteral(node);
        return;
      case 'FunctionExpr': {
        if (node.id) {
          this.enterScope(node);
          this.emit(Op.DECLARE, this.constant(node.id.name), 'const', node);
          this.compileFunctionValue(node, node.id.name);
          this.emit(Op.DUP, null, null, node);
          this.emit(Op.INIT, this.constant(node.id.name), null, node);
          this.exitScope(node);
        } else {
          this.compileFunctionValue(node, '');
        }
        return;
      }
      case 'ArrowFunction':
        this.compileFunctionValue(node, '');
        return;
      case 'ClassExpr':
        throw unsupported('classes in bytecode VM (use interpreter)', node);
      case 'TemplateLiteral': {
        for (const expr of node.expressions) this.compileExpr(expr);
        this.emit(Op.BUILD_TEMPLATE, this.constant(node.quasis), node.expressions.length, node);
        return;
      }
      case 'TaggedTemplate':
        this.compileTaggedTemplate(node);
        return;
      case 'Member': {
        this.compileMemberObjectAndKey(node);
        this.emit(Op.GET_INDEX, null, null, node);
        return;
      }
      case 'Chain':
        throw unsupported('optional chaining in bytecode VM (use interpreter)', node);
      case 'Call':
        this.compileCall(node);
        return;
      case 'New': {
        this.compileExpr(node.callee);
        if (node.arguments.some((arg) => arg.type === 'Spread')) {
          this.compileArgumentArray(node.arguments);
          this.emit(Op.NEW_SPREAD, null, null, node);
        } else {
          for (const arg of node.arguments) this.compileExpr(arg);
          this.emit(Op.NEW, node.arguments.length, null, node);
        }
        return;
      }
      case 'Unary':
        this.compileUnary(node);
        return;
      case 'Update':
        this.compileUpdate(node);
        return;
      case 'Binary': {
        this.compileExpr(node.left);
        this.compileExpr(node.right);
        this.emit(BINARY_OPS[node.operator], null, null, node);
        return;
      }
      case 'Logical': {
        this.compileExpr(node.left);
        let jump;
        if (node.operator === '&&') jump = this.emit(Op.JUMP_IF_FALSE_KEEP, null, null, node);
        else if (node.operator === '||') jump = this.emit(Op.JUMP_IF_TRUE_KEEP, null, null, node);
        else jump = this.emit(Op.JUMP_IF_NOT_NULLISH_KEEP, null, null, node);
        this.emit(Op.POP, null, null, node);
        this.compileExpr(node.right);
        this.patch(jump);
        return;
      }
      case 'Conditional': {
        this.compileExpr(node.test);
        const elseJump = this.emit(Op.JUMP_IF_FALSE, null, null, node);
        this.compileExpr(node.consequent);
        const endJump = this.emit(Op.JUMP, null, null, node);
        this.patch(elseJump);
        this.compileExpr(node.alternate);
        this.patch(endJump);
        return;
      }
      case 'Assignment':
        this.compileAssignment(node);
        return;
      case 'Sequence': {
        node.expressions.forEach((expr, index) => {
          this.compileExpr(expr);
          if (index < node.expressions.length - 1) this.emit(Op.POP, null, null, expr);
        });
        return;
      }
      case 'ImportExpr':
        throw unsupported('dynamic import in bytecode VM (use interpreter)', node);
      case 'Super':
        throw unsupported('super in bytecode VM (use interpreter)', node);
      default:
        throw unsupported(`expression ${node.type} in bytecode VM`, node);
    }
  }
  compileObjectLiteral(node) {
    this.emit(Op.MAKE_OBJECT, null, null, node);
    for (const prop of node.properties) {
      if (prop.type === 'Spread') {
        this.compileExpr(prop.argument);
        this.emit(Op.MERGE_OBJECT, null, null, prop);
        continue;
      }
      if (prop.kind === 'get' || prop.kind === 'set' || prop.kind === 'method') {
        const keyName = prop.computed ? null : prop.key.type === 'Identifier' ? prop.key.name : String(prop.key.value);
        if (prop.computed) this.compileExpr(prop.key);
        this.compileFunctionValue(prop.value, keyName || '');
        if (prop.computed) this.emit(Op.DEFINE_METHOD_COMPUTED, null, prop.kind, prop);
        else this.emit(Op.DEFINE_METHOD, this.constant(keyName), prop.kind, prop);
        continue;
      }
      this.emit(Op.DUP, null, null, prop);
      if (prop.computed) {
        this.compileExpr(prop.key);
        this.compileExpr(prop.value);
        this.emit(Op.SET_INDEX, null, null, prop);
      } else {
        const key = prop.key.type === 'Identifier' ? prop.key.name : String(prop.key.value);
        this.compileExpr(prop.value);
        if (key === '__proto__') this.emit(Op.SET_PROTO, null, null, prop);
        else this.emit(Op.SET_PROP, this.constant(key), null, prop);
      }
      this.emit(Op.POP, null, null, prop);
    }
  }
  compileArgumentArray(argNodes) {
    this.emit(Op.MAKE_ARRAY, 0, null, null);
    for (const arg of argNodes) {
      if (arg.type === 'Spread') {
        this.compileExpr(arg.argument);
        this.emit(Op.ARRAY_SPREAD, null, null, arg);
      } else {
        this.compileExpr(arg);
        this.emit(Op.APPEND, null, null, arg);
      }
    }
  }
  compileCall(node) {
    if (node.callee.type === 'Super') throw unsupported('super() in bytecode VM (use interpreter)', node);
    const hasSpread = node.arguments.some((arg) => arg.type === 'Spread');
    if (node.callee.type === 'Member') {
      this.compileExpr(node.callee.object);
      this.emit(Op.DUP, null, null, node);
      if (node.callee.computed) {
        this.compileExpr(node.callee.property);
        this.emit(Op.GET_INDEX, null, null, node.callee);
      } else {
        this.emit(Op.GET_PROP, this.constant(node.callee.property.name), null, node.callee);
      }
      this.emit(Op.SWAP, null, null, node);
    } else {
      this.compileExpr(node.callee);
      this.emit(Op.UNDEFINED, null, null, node);
    }
    if (hasSpread) {
      this.compileArgumentArray(node.arguments);
      this.emit(Op.CALL_SPREAD, null, null, node);
    } else {
      for (const arg of node.arguments) this.compileExpr(arg);
      this.emit(Op.CALL, node.arguments.length, null, node);
    }
  }
  compileTaggedTemplate(node) {
    if (node.tag.type === 'Member') {
      this.compileExpr(node.tag.object);
      this.emit(Op.DUP, null, null, node);
      if (node.tag.computed) {
        this.compileExpr(node.tag.property);
        this.emit(Op.GET_INDEX, null, null, node.tag);
      } else {
        this.emit(Op.GET_PROP, this.constant(node.tag.property.name), null, node.tag);
      }
      this.emit(Op.SWAP, null, null, node);
    } else {
      this.compileExpr(node.tag);
      this.emit(Op.UNDEFINED, null, null, node);
    }
    this.emit(Op.MAKE_TEMPLATE_STRINGS, this.constant({ quasis: node.quasi.quasis, raw: node.quasi.raw }), null, node);
    for (const expr of node.quasi.expressions) this.compileExpr(expr);
    this.emit(Op.CALL, node.quasi.expressions.length + 1, null, node);
  }
  compileUnary(node) {
    if (node.operator === 'typeof' && node.argument.type === 'Identifier') {
      this.emit(Op.TYPEOF_NAME, this.constant(node.argument.name), null, node);
      return;
    }
    if (node.operator === 'delete') {
      if (node.argument.type === 'Member') {
        this.compileMemberObjectAndKey(node.argument);
        this.emit(Op.DELETE_INDEX, null, null, node);
      } else if (node.argument.type === 'Identifier') {
        this.emit(Op.FALSE, null, null, node);
      } else {
        this.compileExpr(node.argument);
        this.emit(Op.POP, null, null, node);
        this.emit(Op.TRUE, null, null, node);
      }
      return;
    }
    this.compileExpr(node.argument);
    const ops = { '!': Op.NOT, '~': Op.BITNOT, '+': Op.POS, '-': Op.NEG, typeof: Op.TYPEOF, void: Op.VOID };
    this.emit(ops[node.operator], null, null, node);
  }
  compileUpdate(node) {
    const deltaOp = node.operator === '++' ? Op.ADD : Op.SUB;
    if (node.argument.type === 'Identifier') {
      this.loadName(node.argument.name, node);
      this.emit(Op.POS, null, null, node);
      if (!node.prefix) this.emit(Op.DUP, null, null, node);
      this.emitConst(1, node);
      this.emit(deltaOp, null, null, node);
      if (node.prefix) this.emit(Op.DUP, null, null, node);
      this.emit(Op.STORE, this.constant(node.argument.name), null, node);
      return;
    }
    if (node.argument.type === 'Member') {
      this.compileMemberObjectAndKey(node.argument);
      const keyName = this.declareHidden(node);
      this.storeHidden(keyName, node);
      const objName = this.declareHidden(node);
      this.storeHidden(objName, node);
      this.loadName(objName, node);
      this.loadName(keyName, node);
      this.emit(Op.GET_INDEX, null, null, node);
      this.emit(Op.POS, null, null, node);
      if (!node.prefix) this.emit(Op.DUP, null, null, node);
      this.emitConst(1, node);
      this.emit(deltaOp, null, null, node);
      const valueName = this.declareHidden(node);
      this.storeHidden(valueName, node);
      this.loadName(objName, node);
      this.loadName(keyName, node);
      this.loadName(valueName, node);
      this.emit(Op.SET_INDEX, null, null, node);
      this.emit(Op.POP, null, null, node);
      if (node.prefix) this.loadName(valueName, node);
      return;
    }
    throw typeError('Invalid update target', node);
  }
  compileAssignment(node) {
    const operator = node.operator;
    if (operator === '=') {
      if (node.left.type === 'Identifier') {
        this.compileExpr(node.right);
        this.emit(Op.DUP, null, null, node);
        this.emit(Op.STORE, this.constant(node.left.name), null, node);
        return;
      }
      if (node.left.type === 'Member') {
        this.compileMemberObjectAndKey(node.left);
        this.compileExpr(node.right);
        this.emit(Op.SET_INDEX, null, null, node);
        return;
      }
      this.compileExpr(node.right);
      this.emit(Op.DUP, null, null, node);
      this.compilePatternStore(node.left, 'assign', node);
      return;
    }
    if (operator === '&&=' || operator === '||=' || operator === '??=') {
      this.compileLogicalAssignment(node);
      return;
    }
    const binaryOp = BINARY_OPS[operator.slice(0, -1)];
    if (node.left.type === 'Identifier') {
      this.loadName(node.left.name, node);
      this.compileExpr(node.right);
      this.emit(binaryOp, null, null, node);
      this.emit(Op.DUP, null, null, node);
      this.emit(Op.STORE, this.constant(node.left.name), null, node);
      return;
    }
    if (node.left.type === 'Member') {
      this.compileMemberObjectAndKey(node.left);
      const keyName = this.declareHidden(node);
      this.storeHidden(keyName, node);
      const objName = this.declareHidden(node);
      this.storeHidden(objName, node);
      this.loadName(objName, node);
      this.loadName(keyName, node);
      this.emit(Op.GET_INDEX, null, null, node);
      this.compileExpr(node.right);
      this.emit(binaryOp, null, null, node);
      const valueName = this.declareHidden(node);
      this.storeHidden(valueName, node);
      this.loadName(objName, node);
      this.loadName(keyName, node);
      this.loadName(valueName, node);
      this.emit(Op.SET_INDEX, null, null, node);
      return;
    }
    throw typeError('Invalid assignment target', node);
  }
  compileLogicalAssignment(node) {
    const jumpOp = node.operator === '&&=' ? Op.JUMP_IF_FALSE_KEEP : node.operator === '||=' ? Op.JUMP_IF_TRUE_KEEP : Op.JUMP_IF_NOT_NULLISH_KEEP;
    if (node.left.type === 'Identifier') {
      this.loadName(node.left.name, node);
      const skipJump = this.emit(jumpOp, null, null, node);
      this.emit(Op.POP, null, null, node);
      this.compileExpr(node.right);
      this.emit(Op.DUP, null, null, node);
      this.emit(Op.STORE, this.constant(node.left.name), null, node);
      this.patch(skipJump);
      return;
    }
    if (node.left.type === 'Member') {
      this.compileMemberObjectAndKey(node.left);
      const keyName = this.declareHidden(node);
      this.storeHidden(keyName, node);
      const objName = this.declareHidden(node);
      this.storeHidden(objName, node);
      this.loadName(objName, node);
      this.loadName(keyName, node);
      this.emit(Op.GET_INDEX, null, null, node);
      const skipJump = this.emit(jumpOp, null, null, node);
      this.emit(Op.POP, null, null, node);
      this.compileExpr(node.right);
      const valueName = this.declareHidden(node);
      this.storeHidden(valueName, node);
      this.loadName(objName, node);
      this.loadName(keyName, node);
      this.loadName(valueName, node);
      this.emit(Op.SET_INDEX, null, null, node);
      this.patch(skipJump);
      return;
    }
    throw typeError('Invalid assignment target', node);
  }
}
Op.CHECK_DESTRUCTURABLE = 'CHECK_DESTRUCTURABLE';
Op.ARRAY_SLICE_FROM = 'ARRAY_SLICE_FROM';
Op.DEFINE_METHOD_COMPUTED = 'DEFINE_METHOD_COMPUTED';
Op.SET_PROTO = 'SET_PROTO';
export function compile(ast, options = {}) {
  const prepared = options.optimize === false ? ast : foldConstants(ast);
  const compiler = new Compiler(options.name || '<main>');
  const chunk = compiler.compileProgram(prepared);
  threadJumps(chunk);
  validateChunk(chunk);
  return chunk;
}
export function threadJumps(chunk) {
  const jumpOps = new Set([Op.JUMP, Op.JUMP_IF_FALSE, Op.JUMP_IF_TRUE, Op.JUMP_IF_FALSE_KEEP, Op.JUMP_IF_TRUE_KEEP, Op.JUMP_IF_NULLISH_KEEP, Op.JUMP_IF_NOT_NULLISH_KEEP]);
  for (const instruction of chunk.code) {
    if (!jumpOps.has(instruction.op)) continue;
    let target = instruction.a;
    const seen = new Set();
    while (target !== null && target < chunk.code.length && chunk.code[target].op === Op.JUMP && !seen.has(target)) {
      seen.add(target);
      target = chunk.code[target].a;
    }
    if (target !== null && target !== instruction.a) instruction.a = target;
  }
  for (const fn of chunk.functions) threadJumps(fn);
  return chunk;
}
export function validateChunk(chunk) {
  const problems = [];
  chunk.code.forEach((instruction, index) => {
    if (instruction.op.startsWith('JUMP') || instruction.op === Op.PUSH_HANDLER) {
      if (typeof instruction.a !== 'number' || instruction.a < 0 || instruction.a > chunk.code.length) {
        problems.push(`instruction ${index} ${instruction.op} has invalid target ${instruction.a}`);
      }
    }
    if (instruction.op === Op.CONST && (instruction.a < 0 || instruction.a >= chunk.constants.length)) {
      problems.push(`instruction ${index} CONST index out of range`);
    }
    if (instruction.op === Op.MAKE_FUNCTION && (instruction.a < 0 || instruction.a >= chunk.functions.length)) {
      problems.push(`instruction ${index} MAKE_FUNCTION index out of range`);
    }
  });
  if (problems.length > 0) throw typeError(`Invalid bytecode: ${problems[0]}`);
  for (const fn of chunk.functions) validateChunk(fn);
  return true;
}
export function disassemble(chunk, indent = '') {
  const lines = [`${indent}== ${chunk.name} (${chunk.code.length} instructions, ${chunk.constants.length} constants) ==`];
  chunk.code.forEach((instruction, index) => {
    let operand = '';
    if (instruction.a !== null && instruction.a !== undefined) {
      operand = ` ${instruction.a}`;
      if (instruction.op === Op.CONST || instruction.op === Op.LOAD || instruction.op === Op.STORE || instruction.op === Op.GET_PROP || instruction.op === Op.SET_PROP) {
        const value = chunk.constants[instruction.a];
        operand += ` (${typeof value === 'string' ? JSON.stringify(value) : String(value)})`;
      }
    }
    if (instruction.b !== null && instruction.b !== undefined) operand += ` ${instruction.b}`;
    const where = instruction.line ? ` ; ${instruction.line}:${instruction.col}` : '';
    lines.push(`${indent}${String(index).padStart(4, '0')} ${instruction.op}${operand}${where}`);
  });
  for (const fn of chunk.functions) lines.push(disassemble(fn, `${indent}  `));
  return lines.join('\n');
}
export function chunkStats(chunk) {
  let instructions = chunk.code.length;
  let constants = chunk.constants.length;
  let functions = chunk.functions.length;
  const byOp = {};
  for (const instruction of chunk.code) byOp[instruction.op] = (byOp[instruction.op] || 0) + 1;
  for (const fn of chunk.functions) {
    const sub = chunkStats(fn);
    instructions += sub.instructions;
    constants += sub.constants;
    functions += sub.functions;
    for (const [op, count] of Object.entries(sub.byOp)) byOp[op] = (byOp[op] || 0) + count;
  }
  return { instructions, constants, functions, byOp };
}
