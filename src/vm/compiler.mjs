import { parse } from "../pawlang/parser.mjs";
import { Op } from "./opcodes.mjs";
import { FunctionProto } from "./chunk.mjs";
import { PawError, arith, compareValues, deepEqual, truthy } from "./values.mjs";
const BINARY_OPS = {
  "+": Op.ADD,
  "-": Op.SUBTRACT,
  "*": Op.MULTIPLY,
  "/": Op.DIVIDE,
  "%": Op.MODULO,
  "<<": Op.SHIFT_LEFT,
  ">>": Op.SHIFT_RIGHT,
  "&": Op.BIT_AND,
  "|": Op.BIT_OR,
  "^": Op.BIT_XOR,
  "==": Op.EQUAL,
  "!=": Op.NOT_EQUAL,
  "<": Op.LESS,
  ">": Op.GREATER,
  "<=": Op.LESS_EQUAL,
  ">=": Op.GREATER_EQUAL,
  "in": Op.IN,
  "not in": Op.NOT_IN,
};
const COMPARISONS = new Set(["<", ">", "<=", ">="]);
class Local {
  constructor(name, depth, isConst, slot, debugEntry) {
    this.name = name;
    this.depth = depth;
    this.isConst = isConst;
    this.slot = slot;
    this.isCaptured = false;
    this.debugEntry = debugEntry;
  }
}
class FunctionCompiler {
  constructor(enclosing, proto, type) {
    this.enclosing = enclosing;
    this.proto = proto;
    this.type = type;
    this.locals = [];
    this.upvalues = [];
    this.scopeDepth = 0;
    this.loops = [];
  }
}
export class Compiler {
  constructor(options = {}) {
    this.sourceName = options.sourceName ?? "<pawlang>";
    this.foldConstants = options.foldConstants ?? true;
    this.current = null;
    this.syntheticCounter = 0;
  }
  error(message, line) {
    throw new PawError(message, line);
  }
  proto() {
    return this.current.proto;
  }
  emit(op, line, ...operands) {
    return this.proto().emit(op, line, ...operands);
  }
  emitConstant(value, line) {
    return this.proto().emitConstant(value, line);
  }
  emitJump(op, line) {
    return this.proto().emitJump(op, line);
  }
  patchJump(operandOffset) {
    return this.proto().patchJump(operandOffset);
  }
  nameConstant(name) {
    return this.proto().addNameConstant(name);
  }
  isScriptTop() {
    return this.current.type === "script" && this.current.scopeDepth === 0;
  }
  beginScope() {
    this.current.scopeDepth++;
  }
  endScope(line) {
    const compiler = this.current;
    const leaving = compiler.locals.filter((local) => local.depth === compiler.scopeDepth);
    if (leaving.length > 0) {
      const firstSlot = Math.min(...leaving.map((local) => local.slot));
      if (leaving.some((local) => local.isCaptured)) {
        this.emit(Op.CLOSE_UPVALUES, line, firstSlot);
      }
      this.emit(Op.POP_N, line, leaving.length);
      for (const local of leaving) {
        if (local.debugEntry && local.debugEntry.end === null) {
          local.debugEntry.end = this.proto().code.length;
        }
      }
      compiler.locals = compiler.locals.filter((local) => local.depth !== compiler.scopeDepth);
    }
    compiler.scopeDepth--;
  }
  addLocal(name, depth, isConst, line, hidden = false) {
    const compiler = this.current;
    const slot = compiler.locals.length;
    const debugEntry = {
      name,
      slot,
      depth,
      isConst,
      hidden,
      start: this.proto().code.length,
      end: null,
    };
    const local = new Local(name, depth, isConst, slot, debugEntry);
    compiler.locals.push(local);
    this.proto().debugLocals.push(debugEntry);
    if (compiler.locals.length > this.proto().maxLocals) {
      this.proto().maxLocals = compiler.locals.length;
    }
    return local;
  }
  declareLocal(name, isConst, line, hidden = false) {
    return this.addLocal(name, this.current.scopeDepth, isConst, line, hidden);
  }
  syntheticName(prefix) {
    this.syntheticCounter++;
    return `$${prefix}${this.syntheticCounter}`;
  }
  resolveLocal(compiler, name) {
    for (let i = compiler.locals.length - 1; i >= 0; i--) {
      if (compiler.locals[i].name === name) return compiler.locals[i];
    }
    return null;
  }
  addUpvalue(compiler, isLocal, index, name, isConst) {
    for (let i = 0; i < compiler.upvalues.length; i++) {
      const existing = compiler.upvalues[i];
      if (existing.isLocal === isLocal && existing.index === index) return i;
    }
    compiler.upvalues.push({ isLocal, index, name, isConst });
    compiler.proto.upvalueCount = compiler.upvalues.length;
    compiler.proto.upvalueNames = compiler.upvalues.map((upvalue) => upvalue.name);
    return compiler.upvalues.length - 1;
  }
  resolveUpvalue(compiler, name) {
    if (!compiler.enclosing) return null;
    const local = this.resolveLocal(compiler.enclosing, name);
    if (local) {
      local.isCaptured = true;
      return this.addUpvalue(compiler, true, local.slot, name, local.isConst);
    }
    const upvalue = this.resolveUpvalue(compiler.enclosing, name);
    if (upvalue !== null) {
      const captured = compiler.enclosing.upvalues[upvalue];
      return this.addUpvalue(compiler, false, upvalue, name, captured.isConst);
    }
    return null;
  }
  resolve(name) {
    const local = this.resolveLocal(this.current, name);
    if (local) return { kind: "local", index: local.slot, isConst: local.isConst, local };
    const upvalue = this.resolveUpvalue(this.current, name);
    if (upvalue !== null) {
      return { kind: "upvalue", index: upvalue, isConst: this.current.upvalues[upvalue].isConst };
    }
    return { kind: "global", index: this.nameConstant(name), isConst: false };
  }
  loadVariable(name, line) {
    const resolved = this.resolve(name);
    if (resolved.kind === "local") this.emit(Op.GET_LOCAL, line, resolved.index);
    else if (resolved.kind === "upvalue") this.emit(Op.GET_UPVALUE, line, resolved.index);
    else this.emit(Op.GET_GLOBAL, line, resolved.index);
    return resolved;
  }
  storeVariable(name, line) {
    const resolved = this.resolve(name);
    if (resolved.isConst) this.error(`cannot assign to const '${name}'`, line);
    if (resolved.kind === "local") this.emit(Op.SET_LOCAL, line, resolved.index);
    else if (resolved.kind === "upvalue") this.emit(Op.SET_UPVALUE, line, resolved.index);
    else this.emit(Op.SET_GLOBAL, line, resolved.index);
    return resolved;
  }
  popToLocals(baseCount, line) {
    const compiler = this.current;
    const leaving = compiler.locals.slice(baseCount);
    if (leaving.length === 0) return;
    const firstSlot = Math.min(...leaving.map((local) => local.slot));
    if (leaving.some((local) => local.isCaptured)) {
      this.emit(Op.CLOSE_UPVALUES, line, firstSlot);
    }
    this.emit(Op.POP_N, line, leaving.length);
  }
  compileProgram(ast) {
    const proto = new FunctionProto("<script>", {
      isScript: true,
      sourceName: this.sourceName,
      declaredLine: 1,
    });
    const script = new FunctionCompiler(null, proto, "script");
    this.current = script;
    this.addLocal("", 0, true, 1, true);
    for (const stmt of ast.body) this.compileStatement(stmt);
    this.emit(Op.RETURN_RESULT, ast.line ?? 1);
    this.finishDebugLocals();
    this.current = null;
    return proto.assertValid();
  }
  finishDebugLocals() {
    for (const entry of this.proto().debugLocals) {
      if (entry.end === null) entry.end = this.proto().code.length;
    }
  }
  compileFunction(node, nameHint) {
    const name = node.name ?? nameHint ?? "<anonymous>";
    const proto = new FunctionProto(name, {
      arity: node.params.length,
      params: node.params.map((param) => ({ name: param.name, hasDefault: !!param.def })),
      sourceName: this.sourceName,
      declaredLine: node.line,
    });
    const enclosing = this.current;
    const compiler = new FunctionCompiler(enclosing, proto, "function");
    this.current = compiler;
    compiler.scopeDepth = 1;
    const selfName = node.kind === "fnExpr" ? node.name : null;
    this.addLocal(selfName ?? "", 1, false, node.line, !selfName);
    for (const param of node.params) {
      this.addLocal(param.name, 1, false, param.line ?? node.line);
    }
    node.params.forEach((param, index) => {
      const slot = index + 1;
      this.emit(Op.GET_LOCAL, param.line ?? node.line, slot);
      this.emit(Op.IS_MISSING, param.line ?? node.line);
      const jump = this.emitJump(Op.JUMP_IF_FALSE, param.line ?? node.line);
      if (param.def) {
        this.compileExpression(param.def);
        this.emit(Op.SET_LOCAL, param.line ?? node.line, slot);
        this.emit(Op.POP, param.line ?? node.line);
      } else {
        this.emit(Op.THROW_MISSING, param.line ?? node.line, this.nameConstant(param.name));
      }
      this.patchJump(jump);
    });
    for (const stmt of node.body.body) this.compileStatement(stmt);
    this.emit(Op.NIL, node.line);
    this.emit(Op.RETURN, node.line);
    this.finishDebugLocals();
    const upvalues = compiler.upvalues;
    this.current = enclosing;
    const constant = this.proto().addConstant(proto);
    const operands = [constant];
    for (const upvalue of upvalues) {
      operands.push(upvalue.isLocal ? 1 : 0);
      operands.push(upvalue.index);
    }
    this.emit(Op.CLOSURE, node.line, ...operands);
    return proto;
  }
  compileBlock(block) {
    this.beginScope();
    for (const stmt of block.body) this.compileStatement(stmt);
    this.endScope(block.line);
  }
  compileStatements(statements) {
    for (const stmt of statements) this.compileStatement(stmt);
  }
  compileStatement(node) {
    switch (node.kind) {
      case "noop":
        this.emit(Op.NIL, node.line);
        this.emit(Op.POP, node.line);
        return;
      case "block":
        this.compileBlock(node);
        return;
      case "exprStmt":
        this.compileExpression(node.expr);
        this.emit(this.isScriptTop() ? Op.SET_RESULT : Op.POP, node.line);
        return;
      case "decl":
        this.compileDecl(node);
        return;
      case "fnDecl":
        this.compileFnDecl(node);
        return;
      case "if":
        this.compileIf(node);
        return;
      case "ifLet":
        this.compileIfLet(node);
        return;
      case "while":
        this.compileWhile(node);
        return;
      case "loop":
        this.compileLoop(node);
        return;
      case "for":
        this.compileFor(node);
        return;
      case "forIn":
        this.compileForIn(node);
        return;
      case "match":
        this.compileMatch(node);
        return;
      case "return":
        if (node.value) this.compileExpression(node.value);
        else this.emit(Op.NIL, node.line);
        this.emit(Op.RETURN, node.line);
        return;
      case "break":
        this.compileBreak(node);
        return;
      case "continue":
        this.compileContinue(node);
        return;
      default:
        this.error(`unknown statement '${node.kind}'`, node.line);
    }
  }
  compileDecl(node) {
    for (const decl of node.decls) {
      if (decl.init) this.compileExpression(decl.init);
      else this.emit(Op.NIL, decl.line);
      if (this.isScriptTop()) {
        this.emit(Op.DEFINE_GLOBAL, decl.line, this.nameConstant(decl.name),
          node.declKind === "const" ? 1 : 0);
      } else {
        this.declareLocal(decl.name, node.declKind === "const", decl.line);
      }
    }
  }
  compileFnDecl(node) {
    if (this.isScriptTop()) {
      this.emit(Op.NIL, node.line);
      this.emit(Op.DEFINE_GLOBAL, node.line, this.nameConstant(node.name), 0);
      this.compileFunction(node, node.name);
      this.emit(Op.SET_GLOBAL, node.line, this.nameConstant(node.name));
      this.emit(Op.POP, node.line);
      return;
    }
    this.emit(Op.NIL, node.line);
    const local = this.declareLocal(node.name, false, node.line);
    this.compileFunction(node, node.name);
    this.emit(Op.SET_LOCAL, node.line, local.slot);
    this.emit(Op.POP, node.line);
  }
  compileIf(node) {
    this.compileExpression(node.cond);
    const elseJump = this.emitJump(Op.JUMP_IF_FALSE, node.line);
    this.compileBlock(node.then);
    if (node.els) {
      const endJump = this.emitJump(Op.JUMP, node.line);
      this.patchJump(elseJump);
      this.compileBlock(node.els);
      this.patchJump(endJump);
    } else {
      this.patchJump(elseJump);
    }
  }
  compileIfLet(node) {
    this.compileExpression(node.cond);
    this.emit(Op.DUP, node.line);
    const elseJump = this.emitJump(Op.JUMP_IF_FALSE, node.line);
    this.beginScope();
    this.declareLocal(node.name, false, node.line);
    this.compileStatements(node.then.body);
    this.endScope(node.line);
    if (node.els) {
      const endJump = this.emitJump(Op.JUMP, node.line);
      this.patchJump(elseJump);
      this.emit(Op.POP, node.line);
      this.compileBlock(node.els);
      this.patchJump(endJump);
    } else {
      this.patchJump(elseJump);
      this.emit(Op.POP, node.line);
    }
  }
  currentLoop(node) {
    const loops = this.current.loops;
    if (loops.length === 0) {
      this.error(`'${node.kind}' outside a loop`, node.line);
    }
    return loops[loops.length - 1];
  }
  compileBreak(node) {
    const loop = this.currentLoop(node);
    this.popToLocals(loop.breakBase, node.line);
    loop.breakJumps.push(this.emitJump(Op.JUMP, node.line));
  }
  compileContinue(node) {
    const loop = this.currentLoop(node);
    this.popToLocals(loop.continueBase, node.line);
    if (loop.continueTarget !== null) {
      this.proto().emitLoop(loop.continueTarget, node.line);
    } else {
      loop.continueJumps.push(this.emitJump(Op.JUMP, node.line));
    }
  }
  patchAll(jumps) {
    for (const jump of jumps) this.patchJump(jump);
  }
  compileWhile(node) {
    const base = this.current.locals.length;
    const loopStart = this.proto().code.length;
    const loop = {
      breakBase: base,
      continueBase: base,
      continueTarget: loopStart,
      breakJumps: [],
      continueJumps: [],
    };
    this.current.loops.push(loop);
    this.compileExpression(node.cond);
    const exitJump = this.emitJump(Op.JUMP_IF_FALSE, node.line);
    this.compileBlock(node.body);
    this.proto().emitLoop(loopStart, node.line);
    this.patchJump(exitJump);
    this.patchAll(loop.breakJumps);
    this.current.loops.pop();
  }
  compileLoop(node) {
    const base = this.current.locals.length;
    const loopStart = this.proto().code.length;
    const loop = {
      breakBase: base,
      continueBase: base,
      continueTarget: loopStart,
      breakJumps: [],
      continueJumps: [],
    };
    this.current.loops.push(loop);
    this.compileBlock(node.body);
    this.proto().emitLoop(loopStart, node.line);
    this.patchAll(loop.breakJumps);
    this.current.loops.pop();
  }
  compileFor(node) {
    const breakBase = this.current.locals.length;
    this.beginScope();
    if (node.init) this.compileStatement(node.init);
    const continueBase = this.current.locals.length;
    const loopStart = this.proto().code.length;
    const loop = {
      breakBase,
      continueBase,
      continueTarget: null,
      breakJumps: [],
      continueJumps: [],
    };
    this.current.loops.push(loop);
    let exitJump = null;
    if (node.cond) {
      this.compileExpression(node.cond);
      exitJump = this.emitJump(Op.JUMP_IF_FALSE, node.line);
    }
    this.compileBlock(node.body);
    this.patchAll(loop.continueJumps);
    if (node.step) {
      this.compileExpression(node.step);
      this.emit(Op.POP, node.line);
    }
    this.proto().emitLoop(loopStart, node.line);
    if (exitJump !== null) this.patchJump(exitJump);
    this.endScope(node.line);
    this.patchAll(loop.breakJumps);
    this.current.loops.pop();
  }
  compileForIn(node) {
    const breakBase = this.current.locals.length;
    this.compileExpression(node.iterable);
    this.emit(Op.TO_ITERABLE, node.line);
    this.beginScope();
    const iterLocal = this.declareLocal(this.syntheticName("iter"), true, node.line, true);
    this.emitConstant(0, node.line);
    const indexLocal = this.declareLocal(this.syntheticName("index"), false, node.line, true);
    const continueBase = this.current.locals.length;
    const loopStart = this.proto().code.length;
    const loop = {
      breakBase,
      continueBase,
      continueTarget: null,
      breakJumps: [],
      continueJumps: [],
    };
    this.current.loops.push(loop);
    this.emit(Op.GET_LOCAL, node.line, indexLocal.slot);
    this.emit(Op.GET_LOCAL, node.line, iterLocal.slot);
    this.emit(Op.LEN, node.line);
    this.emit(Op.LESS, node.line);
    const exitJump = this.emitJump(Op.JUMP_IF_FALSE, node.line);
    this.beginScope();
    this.emit(Op.GET_LOCAL, node.line, iterLocal.slot);
    this.emit(Op.GET_LOCAL, node.line, indexLocal.slot);
    this.emit(Op.GET_INDEX, node.line);
    this.declareLocal(node.name, false, node.line);
    this.compileStatements(node.body.body);
    this.endScope(node.line);
    this.patchAll(loop.continueJumps);
    this.emit(Op.INC_LOCAL, node.line, indexLocal.slot, 1, 0);
    this.emit(Op.POP, node.line);
    this.proto().emitLoop(loopStart, node.line);
    this.patchJump(exitJump);
    this.endScope(node.line);
    this.patchAll(loop.breakJumps);
    this.current.loops.pop();
  }
  compileMatch(node) {
    this.compileExpression(node.subject);
    this.beginScope();
    const subject = this.declareLocal(this.syntheticName("match"), true, node.line, true);
    const endJumps = [];
    for (const arm of node.arms) {
      const pattern = arm.pattern;
      let nextJump = null;
      if (pattern.type === "literal") {
        this.emit(Op.GET_LOCAL, arm.line, subject.slot);
        this.compileExpression(pattern.value);
        this.emit(Op.EQUAL, arm.line);
        nextJump = this.emitJump(Op.JUMP_IF_FALSE, arm.line);
      } else if (pattern.type === "tag") {
        this.emit(Op.GET_LOCAL, arm.line, subject.slot);
        this.emit(Op.TAG_MATCH, arm.line, this.nameConstant(pattern.tag));
        nextJump = this.emitJump(Op.JUMP_IF_FALSE, arm.line);
      }
      this.beginScope();
      if (pattern.type === "bind") {
        this.emit(Op.GET_LOCAL, arm.line, subject.slot);
        this.declareLocal(pattern.name, false, arm.line);
      }
      if (pattern.type === "tag") {
        pattern.binds.forEach((bindName, index) => {
          this.emit(Op.GET_LOCAL, arm.line, subject.slot);
          this.emit(Op.TAG_PAYLOAD, arm.line, index);
          this.declareLocal(bindName, false, arm.line);
        });
      }
      this.compileStatements(arm.body.body);
      this.endScope(arm.line);
      endJumps.push(this.emitJump(Op.JUMP, arm.line));
      if (nextJump !== null) this.patchJump(nextJump);
    }
    this.patchAll(endJumps);
    this.endScope(node.line);
  }
  literalValue(node) {
    if (!node || node.kind !== "literal") return { ok: false, value: null };
    return { ok: true, value: node.value };
  }
  constEval(node) {
    if (!node) return { ok: false, value: null };
    if (node.kind === "literal") return { ok: true, value: node.value };
    if (node.kind === "unary") {
      const operand = this.constEval(node.operand);
      if (!operand.ok) return operand;
      if (node.op === "!" || node.op === "not") return { ok: true, value: !truthy(operand.value) };
      if (node.op === "-" && typeof operand.value === "number") {
        return { ok: true, value: operand.value === 0 ? 0 : -operand.value };
      }
      if (node.op === "+" && typeof operand.value === "number") return operand;
      return { ok: false, value: null };
    }
    if (node.kind === "ternary") {
      const cond = this.constEval(node.cond);
      if (!cond.ok) return cond;
      return this.constEval(truthy(cond.value) ? node.then : node.els);
    }
    if (node.kind !== "binary") return { ok: false, value: null };
    if (node.op === "and" || node.op === "&&" || node.op === "or" || node.op === "||") {
      return { ok: false, value: null };
    }
    const left = this.constEval(node.left);
    const right = this.constEval(node.right);
    if (!left.ok || !right.ok) return { ok: false, value: null };
    try {
      if (COMPARISONS.has(node.op)) {
        return { ok: true, value: compareValues(node.op, left.value, right.value, node.line) };
      }
      if (node.op === "==") return { ok: true, value: deepEqual(left.value, right.value) };
      if (node.op === "!=") return { ok: true, value: !deepEqual(left.value, right.value) };
      if (node.op === "in" || node.op === "not in") return { ok: false, value: null };
      return { ok: true, value: arith(node.op, left.value, right.value, node.line) };
    } catch {
      return { ok: false, value: null };
    }
  }
  foldBinary(node) {
    if (!this.foldConstants) return false;
    const folded = this.constEval(node);
    if (!folded.ok) return false;
    this.compileLiteralValue(folded.value, node.line);
    return true;
  }
  compileLiteralValue(value, line) {
    if (value === null || value === undefined) this.emit(Op.NIL, line);
    else if (value === true) this.emit(Op.TRUE, line);
    else if (value === false) this.emit(Op.FALSE, line);
    else this.emitConstant(value, line);
  }
  compileExpression(node) {
    switch (node.kind) {
      case "literal":
        this.compileLiteralValue(node.value, node.line);
        return;
      case "interp":
        this.compileInterp(node);
        return;
      case "ident":
        this.loadVariable(node.name, node.line);
        return;
      case "array":
        this.compileArray(node);
        return;
      case "object":
        this.compileObject(node);
        return;
      case "range":
        this.compileExpression(node.left);
        this.compileExpression(node.right);
        this.emit(Op.RANGE, node.line, node.inclusive ? 1 : 0);
        return;
      case "fnExpr":
        this.compileFunction(node, null);
        return;
      case "member":
        this.compileExpression(node.object);
        this.emit(Op.GET_MEMBER, node.line, this.nameConstant(node.name));
        return;
      case "index":
        this.compileExpression(node.object);
        this.compileExpression(node.index);
        this.emit(Op.GET_INDEX, node.line);
        return;
      case "call":
        this.compileCall(node);
        return;
      case "unary":
        this.compileUnary(node);
        return;
      case "binary":
        this.compileBinary(node);
        return;
      case "ternary":
        this.compileTernary(node);
        return;
      case "assign":
        this.compileAssign(node);
        return;
      default:
        this.error(`unknown expression '${node.kind}'`, node.line);
    }
  }
  compileInterp(node) {
    this.emitConstant("", node.line);
    for (const part of node.parts) {
      if (part.text !== undefined) {
        if (part.text === "") continue;
        this.emitConstant(part.text, node.line);
      } else {
        this.compileExpression(part.expr);
        this.emit(Op.TO_STRING, node.line);
      }
      this.emit(Op.ADD, node.line);
    }
  }
  compileArray(node) {
    this.emit(Op.EMPTY_ARRAY, node.line);
    for (const element of node.elements) {
      this.compileExpression(element.value);
      this.emit(element.spread ? Op.ARRAY_EXTEND : Op.ARRAY_APPEND, node.line);
    }
  }
  compileObject(node) {
    this.emit(Op.EMPTY_OBJECT, node.line);
    for (const prop of node.props) {
      this.emit(Op.DUP, prop.line);
      this.compileExpression(prop.value);
      this.emit(Op.SET_MEMBER, prop.line, this.nameConstant(prop.key));
      this.emit(Op.POP, prop.line);
    }
  }
  compileCall(node) {
    this.compileExpression(node.callee);
    this.emit(Op.EMPTY_ARRAY, node.line);
    for (const arg of node.args) {
      if (arg.name) continue;
      this.compileExpression(arg.value);
      this.emit(arg.spread ? Op.ARRAY_EXTEND : Op.ARRAY_APPEND, node.line);
    }
    this.emit(Op.BUILD_NAMED, node.line);
    for (const arg of node.args) {
      if (!arg.name) continue;
      this.compileExpression(arg.value);
      this.emit(Op.SET_NAMED, node.line, this.nameConstant(arg.name));
    }
    this.emit(Op.CALL, node.line);
  }
  compileIncTarget(target, delta, prefix, line) {
    const prefixFlag = prefix ? 1 : 0;
    if (target.kind === "ident") {
      const resolved = this.resolve(target.name);
      if (resolved.isConst) this.error(`cannot assign to const '${target.name}'`, line);
      if (resolved.kind === "local") {
        this.emit(Op.INC_LOCAL, line, resolved.index, delta, prefixFlag);
      } else if (resolved.kind === "upvalue") {
        this.emit(Op.INC_UPVALUE, line, resolved.index, delta, prefixFlag);
      } else {
        this.emit(Op.INC_GLOBAL, line, resolved.index, delta, prefixFlag);
      }
      return;
    }
    if (target.kind === "member") {
      this.compileExpression(target.object);
      this.emit(Op.INC_MEMBER, line, this.nameConstant(target.name), delta, prefixFlag);
      return;
    }
    if (target.kind === "index") {
      this.compileExpression(target.object);
      this.compileExpression(target.index);
      this.emit(Op.INC_INDEX, line, delta, prefixFlag);
      return;
    }
    this.error("increment needs a variable", line);
  }
  compileUnary(node) {
    if (node.op === "++" || node.op === "--") {
      this.compileIncTarget(node.operand, node.op === "++" ? 1 : -1, node.prefix, node.line);
      return;
    }
    if (this.foldConstants && node.operand.kind === "literal") {
      const value = node.operand.value;
      if ((node.op === "!" || node.op === "not")) {
        this.compileLiteralValue(!truthy(value), node.line);
        return;
      }
      if (node.op === "-" && typeof value === "number") {
        this.compileLiteralValue(value === 0 ? 0 : -value, node.line);
        return;
      }
      if (node.op === "+" && typeof value === "number") {
        this.compileLiteralValue(value, node.line);
        return;
      }
    }
    this.compileExpression(node.operand);
    if (node.op === "!" || node.op === "not") this.emit(Op.NOT, node.line);
    else if (node.op === "-") this.emit(Op.NEGATE, node.line);
    else if (node.op === "+") {
      this.emitConstant(0, node.line);
      this.emit(Op.ADD, node.line);
    } else {
      this.error(`unknown operator '${node.op}'`, node.line);
    }
  }
  compileBinary(node) {
    if (node.op === "and" || node.op === "&&") {
      this.compileExpression(node.left);
      const endJump = this.emitJump(Op.JUMP_IF_FALSE_PEEK, node.line);
      this.emit(Op.POP, node.line);
      this.compileExpression(node.right);
      this.patchJump(endJump);
      return;
    }
    if (node.op === "or" || node.op === "||") {
      this.compileExpression(node.left);
      const endJump = this.emitJump(Op.JUMP_IF_TRUE_PEEK, node.line);
      this.emit(Op.POP, node.line);
      this.compileExpression(node.right);
      this.patchJump(endJump);
      return;
    }
    if (this.foldBinary(node)) return;
    const opcode = BINARY_OPS[node.op];
    if (opcode === undefined) this.error(`unknown operator '${node.op}'`, node.line);
    this.compileExpression(node.left);
    this.compileExpression(node.right);
    this.emit(opcode, node.line);
  }
  compileTernary(node) {
    this.compileExpression(node.cond);
    const elseJump = this.emitJump(Op.JUMP_IF_FALSE, node.line);
    this.compileExpression(node.then);
    const endJump = this.emitJump(Op.JUMP, node.line);
    this.patchJump(elseJump);
    this.compileExpression(node.els);
    this.patchJump(endJump);
  }
  compileAssign(node) {
    const target = node.target;
    const compound = node.op !== "=";
    const arithOp = compound ? BINARY_OPS[node.op.slice(0, -1)] : null;
    if (compound && arithOp === undefined) {
      this.error(`unknown assignment operator '${node.op}'`, node.line);
    }
    if (target.kind === "ident") {
      if (compound) this.loadVariable(target.name, target.line);
      this.compileExpression(node.value);
      if (compound) this.emit(arithOp, node.line);
      this.storeVariable(target.name, target.line);
      return;
    }
    if (target.kind === "member") {
      this.compileExpression(target.object);
      if (compound) {
        this.emit(Op.DUP, target.line);
        this.emit(Op.GET_MEMBER, target.line, this.nameConstant(target.name));
      }
      this.compileExpression(node.value);
      if (compound) this.emit(arithOp, node.line);
      this.emit(Op.SET_MEMBER, target.line, this.nameConstant(target.name));
      return;
    }
    if (target.kind === "index") {
      this.compileExpression(target.object);
      this.compileExpression(target.index);
      if (compound) {
        this.emit(Op.DUP2, target.line);
        this.emit(Op.GET_INDEX, target.line);
      }
      this.compileExpression(node.value);
      if (compound) this.emit(arithOp, node.line);
      this.emit(Op.SET_INDEX, target.line);
      return;
    }
    this.error("invalid assignment target", node.line);
  }
}
export function compileAst(ast, options = {}) {
  return new Compiler(options).compileProgram(ast);
}
export function compile(source, options = {}) {
  if (typeof source !== "string") throw new PawError("source must be a string");
  return compileAst(parse(source), options);
}
export function compileExpressionSource(source, options = {}) {
  const ast = parse(source);
  if (ast.body.length !== 1 || ast.body[0].kind !== "exprStmt") {
    throw new PawError("expected a single expression");
  }
  return compile(source, options);
}
