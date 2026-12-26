import { Chunk, Op } from "./bytecode.mjs";
import { PawSyntaxError } from "./errors.mjs";
import { collectExports, collectImports } from "./ast.mjs";
const BINARY_OPS = new Map([
  ["+", Op.ADD],
  ["-", Op.SUB],
  ["*", Op.MUL],
  ["/", Op.DIV],
  ["%", Op.MOD],
  ["**", Op.POW],
  ["==", Op.EQ],
  ["!=", Op.NEQ],
  ["<", Op.LT],
  ["<=", Op.LTE],
  [">", Op.GT],
  [">=", Op.GTE],
  ["&", Op.BIT_AND],
  ["|", Op.BIT_OR],
  ["^", Op.BIT_XOR],
  ["<<", Op.SHL],
  [">>", Op.SHR],
  ["instanceof", Op.INSTANCEOF],
  ["in", Op.IN],
]);
const COMPOUND_OPS = new Map([
  ["+=", "+"],
  ["-=", "-"],
  ["*=", "*"],
  ["/=", "/"],
  ["%=", "%"],
  ["**=", "**"],
  ["&=", "&"],
  ["|=", "|"],
  ["^=", "^"],
  ["<<=", "<<"],
  [">>=", ">>"],
]);
class FnContext {
  constructor(compiler, chunk, parent, options = {}) {
    this.compiler = compiler;
    this.chunk = chunk;
    this.parent = parent;
    this.scopes = [new Map()];
    this.localCount = 1;
    this.upvalues = [];
    this.upvalueIndex = new Map();
    this.loopStack = [];
    this.handlerDepth = 0;
    this.completionDepth = 0;
    this.isModule = options.isModule ?? false;
    this.isConstructor = options.isConstructor ?? false;
    this.className = options.className ?? null;
    this.hasSuperclass = options.hasSuperclass ?? false;
    this.resultSlot = -1;
  }
  pushScope() {
    this.scopes.push(new Map());
  }
  popScope() {
    this.scopes.pop();
  }
  declare(name, mutable = true) {
    const scope = this.scopes[this.scopes.length - 1];
    if (scope.has(name)) {
      return scope.get(name);
    }
    const slot = this.localCount;
    this.localCount += 1;
    const binding = { slot, mutable, name };
    scope.set(name, binding);
    return binding;
  }
  declareParam(name, index) {
    const scope = this.scopes[0];
    const binding = { slot: index + 1, mutable: true, name };
    scope.set(name, binding);
    this.localCount = Math.max(this.localCount, index + 2);
    return binding;
  }
  lookupLocal(name) {
    for (let index = this.scopes.length - 1; index >= 0; index -= 1) {
      if (this.scopes[index].has(name)) {
        return this.scopes[index].get(name);
      }
    }
    return null;
  }
  resolveUpvalue(name) {
    if (this.parent === null) {
      return -1;
    }
    if (this.upvalueIndex.has(name)) {
      return this.upvalueIndex.get(name);
    }
    const parentLocal = this.parent.lookupLocal(name);
    let descriptor;
    if (parentLocal !== null) {
      descriptor = { name, isLocal: true, index: parentLocal.slot };
    } else {
      const parentUpvalue = this.parent.resolveUpvalue(name);
      if (parentUpvalue === -1) {
        return -1;
      }
      descriptor = { name, isLocal: false, index: parentUpvalue };
    }
    const index = this.upvalues.length;
    this.upvalues.push(descriptor);
    this.upvalueIndex.set(name, index);
    return index;
  }
  resolve(name) {
    const local = this.lookupLocal(name);
    if (local !== null) {
      return { kind: "local", slot: local.slot, mutable: local.mutable };
    }
    const upvalue = this.resolveUpvalue(name);
    if (upvalue !== -1) {
      return { kind: "upvalue", index: upvalue, mutable: true };
    }
    return { kind: "global", name, mutable: true };
  }
  emit(op, operands, at) {
    return this.chunk.emit(op, operands, at);
  }
  finish() {
    this.chunk.localCount = this.localCount;
    this.chunk.upvalueCount = this.upvalues.length;
    return this.chunk;
  }
}
export class Compiler {
  constructor(options = {}) {
    this.sourceName = options.sourceName ?? null;
    this.exports = [];
    this.imports = [];
  }
  compileModule(program) {
    this.exports = collectExports(program);
    this.imports = collectImports(program);
    const chunk = new Chunk("<module>", {
      isModule: true,
      isAsync: true,
      arity: 0,
      sourceName: this.sourceName,
    });
    const context = new FnContext(this, chunk, null, { isModule: true });
    context.resultSlot = context.declare("<result>").slot;
    chunk.resultSlot = context.resultSlot;
    this.predeclareBlock(context, program.body);
    for (const importEntry of this.imports) {
      for (const specifier of importEntry.specifiers) {
        const binding = context.lookupLocal(specifier.local) ??
          context.declare(specifier.local, false);
        context.emit(
          Op.IMPORT_BIND,
          [binding.slot, specifier.imported, importEntry.source],
          importEntry,
        );
      }
    }
    this.emitHoistedFunctions(context, program.body);
    for (const statement of program.body) {
      this.compileTopLevelStatement(context, statement);
    }
    for (const exportEntry of this.exports) {
      this.compileLoadName(context, exportEntry.local, program);
      context.emit(Op.EXPORT, [exportEntry.exported], program);
    }
    context.emit(Op.LOAD_LOCAL, [context.resultSlot], program);
    context.emit(Op.RETURN, [], program);
    return context.finish();
  }
  compileTopLevelStatement(context, statement) {
    if (statement.kind === "import" || statement.kind === "exportList") {
      return;
    }
    if (statement.kind === "fnDecl") {
      return;
    }
    if (statement.kind === "exportDecl" && statement.declaration.kind === "fnDecl") {
      return;
    }
    if (statement.kind === "exprStmt") {
      this.compileExpr(context, statement.expr);
      context.emit(Op.DUP, [], statement);
      context.emit(Op.STORE_LOCAL, [context.resultSlot], statement);
      context.emit(Op.POP, [], statement);
      return;
    }
    this.compileStatement(context, statement);
  }
  predeclareBlock(context, statements) {
    for (const statement of statements) {
      const target =
        statement.kind === "exportDecl" ? statement.declaration : statement;
      if (target.kind === "decl") {
        for (const declarator of target.declarations) {
          context.declare(declarator.name, target.declKind !== "const");
        }
      } else if (target.kind === "fnDecl" || target.kind === "classDecl") {
        context.declare(target.name, false);
      } else if (target.kind === "import") {
        for (const specifier of target.specifiers) {
          context.declare(specifier.local, false);
        }
      }
    }
  }
  emitHoistedFunctions(context, statements) {
    for (const statement of statements) {
      const target =
        statement.kind === "exportDecl" ? statement.declaration : statement;
      if (target.kind === "fnDecl") {
        this.compileFunctionValue(context, target, target.name);
        const binding = context.lookupLocal(target.name);
        context.emit(Op.STORE_LOCAL, [binding.slot], target);
      }
    }
  }
  compileBlock(context, block) {
    context.pushScope();
    this.predeclareBlock(context, block.body);
    this.emitHoistedFunctions(context, block.body);
    for (const statement of block.body) {
      if (statement.kind === "fnDecl") {
        continue;
      }
      this.compileStatement(context, statement);
    }
    context.popScope();
  }
  compileStatement(context, statement) {
    switch (statement.kind) {
      case "empty":
      case "import":
      case "exportList":
        return;
      case "block":
        this.compileBlock(context, statement);
        return;
      case "decl":
        this.compileDecl(context, statement);
        return;
      case "fnDecl": {
        this.compileFunctionValue(context, statement, statement.name);
        const binding = context.lookupLocal(statement.name);
        if (binding) {
          context.emit(Op.STORE_LOCAL, [binding.slot], statement);
        } else {
          context.emit(Op.STORE_GLOBAL, [statement.name], statement);
        }
        return;
      }
      case "classDecl":
        this.compileClassDecl(context, statement);
        return;
      case "exportDecl":
        this.compileStatement(context, statement.declaration);
        return;
      case "exprStmt":
        this.compileExpr(context, statement.expr);
        context.emit(Op.POP, [], statement);
        return;
      case "if":
        this.compileIf(context, statement);
        return;
      case "while":
        this.compileWhile(context, statement);
        return;
      case "for":
        this.compileFor(context, statement);
        return;
      case "forOf":
        this.compileForOf(context, statement, false);
        return;
      case "forIn":
        this.compileForOf(context, statement, true);
        return;
      case "return":
        if (statement.value) {
          this.compileExpr(context, statement.value);
        } else if (context.isConstructor) {
          context.emit(Op.LOAD_THIS, [], statement);
        } else {
          context.emit(Op.NULL, [], statement);
        }
        context.emit(Op.RETURN, [], statement);
        return;
      case "break":
        this.compileBreakContinue(context, statement, true);
        return;
      case "continue":
        this.compileBreakContinue(context, statement, false);
        return;
      case "try":
        this.compileTry(context, statement);
        return;
      case "throw":
        this.compileExpr(context, statement.value);
        context.emit(Op.THROW, [], statement);
        return;
      default:
        throw new PawSyntaxError(
          `cannot compile statement '${statement.kind}'`,
          statement.line,
          statement.col,
          this.sourceName,
        );
    }
  }
  compileDecl(context, statement) {
    for (const declarator of statement.declarations) {
      if (declarator.init) {
        this.compileExpr(context, declarator.init);
      } else {
        context.emit(Op.NULL, [], declarator);
      }
      const binding =
        context.lookupLocal(declarator.name) ??
        context.declare(declarator.name, statement.declKind !== "const");
      context.emit(Op.STORE_LOCAL, [binding.slot], declarator);
    }
  }
  compileIf(context, statement) {
    this.compileExpr(context, statement.test);
    const elseJump = context.chunk.emitJump(Op.JUMP_IF_FALSE, statement);
    this.compileBlock(context, statement.consequent);
    if (statement.alternate) {
      const endJump = context.chunk.emitJump(Op.JUMP, statement);
      context.chunk.patchJump(elseJump);
      this.compileBlock(context, statement.alternate);
      context.chunk.patchJump(endJump);
    } else {
      context.chunk.patchJump(elseJump);
    }
  }
  compileWhile(context, statement) {
    const loopStart = context.chunk.here();
    this.compileExpr(context, statement.test);
    const exitJump = context.chunk.emitJump(Op.JUMP_IF_FALSE, statement);
    const loop = {
      breakJumps: [],
      continueJumps: [],
      continueTarget: loopStart,
      handlerDepth: context.handlerDepth,
      completionDepth: context.completionDepth,
      cleanup: null,
    };
    context.loopStack.push(loop);
    this.compileBlock(context, statement.body);
    context.loopStack.pop();
    context.chunk.emit(Op.JUMP, [loopStart], statement);
    const end = context.chunk.here();
    context.chunk.patchJump(exitJump, end);
    for (const jump of loop.breakJumps) {
      context.chunk.patchJump(jump, end);
    }
  }
  compileFor(context, statement) {
    context.pushScope();
    if (statement.init) {
      if (statement.init.kind === "decl") {
        this.predeclareBlock(context, [statement.init]);
      }
      this.compileStatement(context, statement.init);
    }
    const loopStart = context.chunk.here();
    let exitJump = null;
    if (statement.test) {
      this.compileExpr(context, statement.test);
      exitJump = context.chunk.emitJump(Op.JUMP_IF_FALSE, statement);
    }
    const loop = {
      breakJumps: [],
      continueJumps: [],
      continueTarget: null,
      handlerDepth: context.handlerDepth,
      completionDepth: context.completionDepth,
      cleanup: null,
    };
    context.loopStack.push(loop);
    this.compileBlock(context, statement.body);
    context.loopStack.pop();
    const updateStart = context.chunk.here();
    for (const jump of loop.continueJumps) {
      context.chunk.patchJump(jump, updateStart);
    }
    if (statement.update) {
      this.compileExpr(context, statement.update);
      context.emit(Op.POP, [], statement);
    }
    context.chunk.emit(Op.JUMP, [loopStart], statement);
    const end = context.chunk.here();
    if (exitJump !== null) {
      context.chunk.patchJump(exitJump, end);
    }
    for (const jump of loop.breakJumps) {
      context.chunk.patchJump(jump, end);
    }
    context.popScope();
  }
  compileForOf(context, statement, isKeys) {
    this.compileExpr(context, statement.iterable);
    context.emit(isKeys ? Op.KEYS_INIT : Op.ITER_INIT, [], statement);
    context.pushScope();
    const binding = context.declare(
      statement.name,
      statement.declKind !== "const",
    );
    const loopStart = context.chunk.here();
    const doneJump = context.chunk.emitJump(Op.ITER_NEXT, statement);
    context.emit(Op.STORE_LOCAL, [binding.slot], statement);
    const loop = {
      breakJumps: [],
      continueJumps: [],
      continueTarget: loopStart,
      handlerDepth: context.handlerDepth,
      completionDepth: context.completionDepth,
      cleanup: "popIterator",
    };
    context.loopStack.push(loop);
    this.compileBlock(context, statement.body);
    context.loopStack.pop();
    context.chunk.emit(Op.JUMP, [loopStart], statement);
    const breakCleanup = context.chunk.here();
    context.emit(Op.POP, [], statement);
    const end = context.chunk.here();
    context.chunk.patchJump(doneJump, end);
    for (const jump of loop.breakJumps) {
      context.chunk.patchJump(jump, breakCleanup);
    }
    context.popScope();
  }
  compileBreakContinue(context, statement, isBreak) {
    const loop = context.loopStack[context.loopStack.length - 1];
    if (!loop) {
      throw new PawSyntaxError(
        `'${isBreak ? "break" : "continue"}' outside of a loop`,
        statement.line,
        statement.col,
        this.sourceName,
      );
    }
    const jump = context.chunk.emitJump(Op.UNWIND_JUMP, statement, [
      loop.handlerDepth,
      loop.completionDepth,
    ]);
    if (isBreak) {
      loop.breakJumps.push(jump);
    } else if (loop.continueTarget !== null) {
      context.chunk.patchJump(jump, loop.continueTarget);
    } else {
      loop.continueJumps.push(jump);
    }
  }
  compileTry(context, statement) {
    const savedPending = this.pendingFinallyPatches ?? [];
    this.pendingFinallyPatches = [];
    const hasCatch = statement.handler !== null;
    const hasFinally = statement.finalizer !== null;
    const pushIndex = context.emit(Op.PUSH_HANDLER, [null, null], statement);
    context.handlerDepth += 1;
    this.compileBlock(context, statement.block);
    context.handlerDepth -= 1;
    context.emit(Op.POP_HANDLER, [], statement);
    let normalToFinallyJump = null;
    const endJumps = [];
    if (hasFinally) {
      normalToFinallyJump = context.chunk.emitJump(Op.JUMP, statement);
    } else if (hasCatch) {
      endJumps.push(context.chunk.emitJump(Op.JUMP, statement));
    }
    let catchTarget = null;
    let catchToFinallyJump = null;
    if (hasCatch) {
      catchTarget = context.chunk.here();
      context.pushScope();
      let paramBinding = null;
      if (statement.handler.param) {
        paramBinding = context.declare(statement.handler.param, true);
      }
      let catchPushIndex = null;
      if (hasFinally) {
        catchPushIndex = context.emit(Op.PUSH_HANDLER, [null, null], statement);
        context.handlerDepth += 1;
      }
      if (paramBinding) {
        context.emit(Op.STORE_LOCAL, [paramBinding.slot], statement.handler);
      } else {
        context.emit(Op.POP, [], statement.handler);
      }
      this.compileBlock(context, statement.handler.body);
      if (hasFinally) {
        context.handlerDepth -= 1;
        context.emit(Op.POP_HANDLER, [], statement);
        catchToFinallyJump = context.chunk.emitJump(Op.JUMP, statement);
        context.chunk.patchOperand(catchPushIndex, 1, -2);
        this.pendingFinallyPatches = this.pendingFinallyPatches ?? [];
        this.pendingFinallyPatches.push(catchPushIndex);
      } else {
        endJumps.push(context.chunk.emitJump(Op.JUMP, statement));
      }
      context.popScope();
    }
    if (hasFinally) {
      const normalEntry = context.chunk.here();
      context.emit(Op.ENTER_FINALLY, [], statement.finalizer);
      const finallyBody = context.chunk.here();
      context.completionDepth += 1;
      this.compileBlock(context, statement.finalizer);
      context.completionDepth -= 1;
      context.emit(Op.END_FINALLY, [], statement.finalizer);
      const end = context.chunk.here();
      context.chunk.patchOperand(pushIndex, 0, catchTarget);
      context.chunk.patchOperand(pushIndex, 1, finallyBody);
      if (normalToFinallyJump !== null) {
        context.chunk.patchJump(normalToFinallyJump, normalEntry);
      }
      if (catchToFinallyJump !== null) {
        context.chunk.patchJump(catchToFinallyJump, normalEntry);
      }
      for (const patchIndex of this.pendingFinallyPatches ?? []) {
        if (context.chunk.code[patchIndex].operands[1] === -2) {
          context.chunk.patchOperand(patchIndex, 1, finallyBody);
        }
      }
      this.pendingFinallyPatches = savedPending;
      return;
    }
    this.pendingFinallyPatches = savedPending;
    context.chunk.patchOperand(pushIndex, 0, catchTarget);
    context.chunk.patchOperand(pushIndex, 1, null);
    for (const jump of endJumps) {
      context.chunk.patchJump(jump);
    }
  }
  compileFunctionValue(context, declaration, name) {
    const chunk = this.compileFunction(context, declaration, name);
    const descriptors = chunk.upvalueDescriptors ?? [];
    const constantIndex = context.chunk.addConstant({
      chunk,
      upvalues: descriptors,
    });
    context.emit(Op.MAKE_CLOSURE, [constantIndex], declaration);
  }
  compileFunction(parentContext, declaration, name, options = {}) {
    const chunk = new Chunk(name ?? declaration.name ?? "<anonymous>", {
      isAsync: declaration.isAsync ?? false,
      isConstructor: options.isConstructor ?? false,
      arity: declaration.params.length,
      paramNames: declaration.params.map((param) => param.name),
      sourceName: this.sourceName,
    });
    const context = new FnContext(this, chunk, parentContext, {
      isConstructor: options.isConstructor ?? false,
      className: options.className ?? null,
      hasSuperclass: options.hasSuperclass ?? false,
    });
    declaration.params.forEach((param, index) => {
      context.declareParam(param.name, index);
      if (param.rest) {
        chunk.restIndex = index;
      }
    });
    declaration.params.forEach((param, index) => {
      if (param.defaultValue) {
        const binding = context.lookupLocal(param.name);
        context.emit(Op.LOAD_LOCAL, [binding.slot], param);
        const skipJump = context.chunk.emitJump(Op.JUMP_IF_NOT_NULL, param);
        this.compileExpr(context, param.defaultValue);
        context.emit(Op.STORE_LOCAL, [binding.slot], param);
        context.chunk.patchJump(skipJump);
      }
    });
    if (options.isConstructor) {
      this.compileConstructorBody(context, declaration, options);
    } else {
      this.compileBlock(context, declaration.body);
      context.emit(Op.NULL, [], declaration);
      context.emit(Op.RETURN, [], declaration);
    }
    const finished = context.finish();
    finished.upvalueDescriptors = context.upvalues.map((upvalue) => ({
      isLocal: upvalue.isLocal,
      index: upvalue.index,
      name: upvalue.name,
    }));
    return finished;
  }
  compileConstructorBody(context, declaration, options) {
    const statements = declaration.body.body;
    const superIndex = statements.findIndex(
      (statement) =>
        statement.kind === "exprStmt" && statement.expr.kind === "superCall",
    );
    context.pushScope();
    this.predeclareBlock(context, statements);
    this.emitHoistedFunctions(context, statements);
    if (options.hasSuperclass && superIndex === -1) {
      context.emit(Op.CALL_SUPER, [0], declaration);
      context.emit(Op.POP, [], declaration);
      context.emit(Op.INIT_FIELDS, ["instance"], declaration);
    } else if (!options.hasSuperclass) {
      context.emit(Op.INIT_FIELDS, ["instance"], declaration);
    }
    statements.forEach((statement, index) => {
      if (statement.kind === "fnDecl") {
        return;
      }
      this.compileStatement(context, statement);
      if (options.hasSuperclass && index === superIndex) {
        context.emit(Op.INIT_FIELDS, ["instance"], statement);
      }
    });
    context.popScope();
    context.emit(Op.LOAD_THIS, [], declaration);
    context.emit(Op.RETURN, [], declaration);
  }
  compileClassDecl(context, statement) {
    if (statement.superclass) {
      this.compileExpr(context, statement.superclass);
    } else {
      context.emit(Op.NULL, [], statement);
    }
    const spec = this.buildClassSpec(context, statement);
    const constantIndex = context.chunk.addConstant(spec);
    context.emit(Op.MAKE_CLASS, [constantIndex], statement);
    context.emit(Op.DUP, [], statement);
    const binding =
      context.lookupLocal(statement.name) ?? context.declare(statement.name, false);
    context.emit(Op.STORE_LOCAL, [binding.slot], statement);
    context.emit(Op.INIT_FIELDS, ["static"], statement);
    context.emit(Op.POP, [], statement);
  }
  buildClassSpec(context, statement) {
    const methods = [];
    const fields = [];
    const staticFields = [];
    let constructorSpec = null;
    for (const member of statement.members) {
      if (member.memberKind === "method") {
        const chunk = this.compileFunction(context, member, member.name, {
          className: statement.name,
          hasSuperclass: statement.superclass !== null,
        });
        methods.push({
          name: member.name,
          isStatic: member.isStatic,
          isAsync: member.isAsync,
          chunk,
          upvalues: chunk.upvalueDescriptors,
        });
      } else if (member.memberKind === "constructor") {
        const chunk = this.compileFunction(context, member, "constructor", {
          isConstructor: true,
          className: statement.name,
          hasSuperclass: statement.superclass !== null,
        });
        constructorSpec = {
          chunk,
          upvalues: chunk.upvalueDescriptors,
        };
      } else if (member.memberKind === "field") {
        const initDeclaration = {
          name: `<field ${member.name}>`,
          params: [],
          isAsync: false,
          body: {
            kind: "block",
            line: member.line,
            col: member.col,
            body: [
              {
                kind: "return",
                line: member.line,
                col: member.col,
                value: member.init ?? {
                  kind: "null",
                  value: null,
                  line: member.line,
                  col: member.col,
                },
              },
            ],
          },
          line: member.line,
          col: member.col,
        };
        const initChunk = this.compileFunction(
          context,
          initDeclaration,
          initDeclaration.name,
          { className: statement.name },
        );
        const fieldSpec = {
          name: member.name,
          isStatic: member.isStatic,
          initChunk,
          upvalues: initChunk.upvalueDescriptors,
        };
        if (member.isStatic) {
          staticFields.push(fieldSpec);
        } else {
          fields.push(fieldSpec);
        }
      }
    }
    return {
      name: statement.name,
      hasSuperclass: statement.superclass !== null,
      methods,
      fields,
      staticFields,
      constructor: constructorSpec,
    };
  }
  compileLoadName(context, name, at) {
    const resolved = context.resolve(name);
    if (resolved.kind === "local") {
      context.emit(Op.LOAD_LOCAL, [resolved.slot], at);
    } else if (resolved.kind === "upvalue") {
      context.emit(Op.LOAD_UPVALUE, [resolved.index], at);
    } else {
      context.emit(Op.LOAD_GLOBAL, [name], at);
    }
  }
  compileStoreName(context, name, at) {
    const resolved = context.resolve(name);
    if (resolved.kind === "local") {
      context.emit(Op.STORE_LOCAL, [resolved.slot], at);
    } else if (resolved.kind === "upvalue") {
      context.emit(Op.STORE_UPVALUE, [resolved.index], at);
    } else {
      context.emit(Op.STORE_GLOBAL, [name], at);
    }
  }
  compileExpr(context, expr) {
    switch (expr.kind) {
      case "num":
      case "str": {
        const index = context.chunk.addConstant(expr.value);
        context.emit(Op.CONST, [index], expr);
        return;
      }
      case "bool":
        context.emit(expr.value ? Op.TRUE : Op.FALSE, [], expr);
        return;
      case "null":
        context.emit(Op.NULL, [], expr);
        return;
      case "ident":
        this.compileLoadName(context, expr.name, expr);
        return;
      case "this":
        context.emit(Op.LOAD_THIS, [], expr);
        return;
      case "interp":
        this.compileInterp(context, expr);
        return;
      case "array":
        this.compileArray(context, expr);
        return;
      case "object":
        this.compileObject(context, expr);
        return;
      case "fnExpr":
      case "arrow":
        this.compileFunctionValue(context, expr, expr.name ?? "<anonymous>");
        return;
      case "call":
        this.compileCall(context, expr);
        return;
      case "new":
        this.compileNew(context, expr);
        return;
      case "member":
        this.compileMember(context, expr);
        return;
      case "index":
        this.compileExpr(context, expr.object);
        this.compileExpr(context, expr.index);
        context.emit(Op.GET_INDEX, [], expr);
        return;
      case "unary":
        this.compileUnary(context, expr);
        return;
      case "binary":
        this.compileExpr(context, expr.left);
        this.compileExpr(context, expr.right);
        context.emit(BINARY_OPS.get(expr.op), [], expr);
        return;
      case "logical":
        this.compileLogical(context, expr);
        return;
      case "ternary": {
        this.compileExpr(context, expr.test);
        const elseJump = context.chunk.emitJump(Op.JUMP_IF_FALSE, expr);
        this.compileExpr(context, expr.consequent);
        const endJump = context.chunk.emitJump(Op.JUMP, expr);
        context.chunk.patchJump(elseJump);
        this.compileExpr(context, expr.alternate);
        context.chunk.patchJump(endJump);
        return;
      }
      case "assign":
        this.compileAssign(context, expr);
        return;
      case "update":
        this.compileUpdate(context, expr);
        return;
      case "await":
        this.compileExpr(context, expr.argument);
        context.emit(Op.AWAIT, [], expr);
        return;
      case "superCall": {
        const spread = expr.args.some((arg) => arg.kind === "spread");
        if (spread) {
          this.compileArgumentArray(context, expr.args, expr);
          context.emit(Op.CALL_SUPER, ["spread"], expr);
        } else {
          for (const arg of expr.args) {
            this.compileExpr(context, arg);
          }
          context.emit(Op.CALL_SUPER, [expr.args.length], expr);
        }
        return;
      }
      case "superMember":
        context.emit(Op.GET_SUPER, [expr.property], expr);
        return;
      case "spread":
        this.compileExpr(context, expr.argument);
        return;
      default:
        throw new PawSyntaxError(
          `cannot compile expression '${expr.kind}'`,
          expr.line,
          expr.col,
          this.sourceName,
        );
    }
  }
  compileInterp(context, expr) {
    for (const part of expr.parts) {
      if (part.text !== undefined) {
        const index = context.chunk.addConstant(part.text);
        context.emit(Op.CONST, [index], expr);
      } else {
        this.compileExpr(context, part.expr);
      }
    }
    context.emit(Op.BUILD_STRING, [expr.parts.length], expr);
  }
  compileArray(context, expr) {
    context.emit(Op.MAKE_ARRAY, [0], expr);
    for (const element of expr.elements) {
      if (element.kind === "spread") {
        this.compileExpr(context, element.argument);
        context.emit(Op.SPREAD_ARRAY, [], element);
      } else {
        this.compileExpr(context, element);
        context.emit(Op.ARRAY_PUSH, [], element);
      }
    }
  }
  compileObject(context, expr) {
    context.emit(Op.MAKE_OBJECT, [[]], expr);
    for (const property of expr.properties) {
      if (property.key === null) {
        this.compileExpr(context, property.value.argument);
        context.emit(Op.OBJECT_SPREAD, [], property);
        continue;
      }
      context.emit(Op.DUP, [], property);
      if (property.computed) {
        this.compileExpr(context, property.key);
        this.compileExpr(context, property.value);
        context.emit(Op.SET_INDEX, [], property);
      } else {
        this.compileExpr(context, property.value);
        context.emit(Op.SET_MEMBER, [property.key], property);
      }
      context.emit(Op.POP, [], property);
    }
  }
  compileArgumentArray(context, args, at) {
    context.emit(Op.MAKE_ARRAY, [0], at);
    for (const arg of args) {
      if (arg.kind === "spread") {
        this.compileExpr(context, arg.argument);
        context.emit(Op.SPREAD_ARRAY, [], arg);
      } else {
        this.compileExpr(context, arg);
        context.emit(Op.ARRAY_PUSH, [], arg);
      }
    }
  }
  compileCall(context, expr) {
    const hasSpread = expr.args.some((arg) => arg.kind === "spread");
    if (expr.callee.kind === "member" && !expr.callee.optional) {
      this.compileExpr(context, expr.callee.object);
      if (hasSpread) {
        this.compileArgumentArray(context, expr.args, expr);
        context.emit(Op.CALL_METHOD, [expr.callee.property, "spread"], expr);
      } else {
        for (const arg of expr.args) {
          this.compileExpr(context, arg);
        }
        context.emit(
          Op.CALL_METHOD,
          [expr.callee.property, expr.args.length],
          expr,
        );
      }
      return;
    }
    if (expr.callee.kind === "superMember") {
      context.emit(Op.GET_SUPER, [expr.callee.property], expr.callee);
      if (hasSpread) {
        this.compileArgumentArray(context, expr.args, expr);
        context.emit(Op.CALL, ["spread"], expr);
      } else {
        for (const arg of expr.args) {
          this.compileExpr(context, arg);
        }
        context.emit(Op.CALL, [expr.args.length], expr);
      }
      return;
    }
    this.compileExpr(context, expr.callee);
    if (hasSpread) {
      this.compileArgumentArray(context, expr.args, expr);
      context.emit(Op.CALL, ["spread"], expr);
    } else {
      for (const arg of expr.args) {
        this.compileExpr(context, arg);
      }
      context.emit(Op.CALL, [expr.args.length], expr);
    }
  }
  compileNew(context, expr) {
    this.compileExpr(context, expr.callee);
    const hasSpread = expr.args.some((arg) => arg.kind === "spread");
    if (hasSpread) {
      this.compileArgumentArray(context, expr.args, expr);
      context.emit(Op.NEW, ["spread"], expr);
    } else {
      for (const arg of expr.args) {
        this.compileExpr(context, arg);
      }
      context.emit(Op.NEW, [expr.args.length], expr);
    }
  }
  compileMember(context, expr) {
    this.compileExpr(context, expr.object);
    if (expr.optional) {
      context.emit(Op.DUP, [], expr);
      const getJump = context.chunk.emitJump(Op.JUMP_IF_NOT_NULL, expr);
      const endJump = context.chunk.emitJump(Op.JUMP, expr);
      context.chunk.patchJump(getJump);
      context.emit(Op.GET_MEMBER, [expr.property], expr);
      context.chunk.patchJump(endJump);
      return;
    }
    context.emit(Op.GET_MEMBER, [expr.property], expr);
  }
  compileUnary(context, expr) {
    this.compileExpr(context, expr.argument);
    switch (expr.op) {
      case "!":
        context.emit(Op.NOT, [], expr);
        return;
      case "-":
        context.emit(Op.NEG, [], expr);
        return;
      case "+":
        context.emit(Op.CONST, [context.chunk.addConstant(0)], expr);
        context.emit(Op.ADD, [], expr);
        return;
      case "~":
        context.emit(Op.BIT_NOT, [], expr);
        return;
      case "typeof":
        context.emit(Op.TYPEOF, [], expr);
        return;
      default:
        throw new PawSyntaxError(
          `unknown unary operator '${expr.op}'`,
          expr.line,
          expr.col,
          this.sourceName,
        );
    }
  }
  compileLogical(context, expr) {
    this.compileExpr(context, expr.left);
    context.emit(Op.DUP, [], expr);
    let jump;
    if (expr.op === "&&" || expr.op === "and") {
      jump = context.chunk.emitJump(Op.JUMP_IF_FALSE, expr);
    } else if (expr.op === "||" || expr.op === "or") {
      jump = context.chunk.emitJump(Op.JUMP_IF_TRUE, expr);
    } else if (expr.op === "??") {
      jump = context.chunk.emitJump(Op.JUMP_IF_NOT_NULL, expr);
    } else {
      throw new PawSyntaxError(
        `unknown logical operator '${expr.op}'`,
        expr.line,
        expr.col,
        this.sourceName,
      );
    }
    context.emit(Op.POP, [], expr);
    this.compileExpr(context, expr.right);
    context.chunk.patchJump(jump);
  }
  compileAssign(context, expr) {
    const target = expr.target;
    if (expr.op === "=") {
      if (target.kind === "ident") {
        this.compileExpr(context, expr.value);
        context.emit(Op.DUP, [], expr);
        this.compileStoreName(context, target.name, target);
        return;
      }
      if (target.kind === "member") {
        this.compileExpr(context, target.object);
        this.compileExpr(context, expr.value);
        context.emit(Op.SET_MEMBER, [target.property], expr);
        return;
      }
      this.compileExpr(context, target.object);
      this.compileExpr(context, target.index);
      this.compileExpr(context, expr.value);
      context.emit(Op.SET_INDEX, [], expr);
      return;
    }
    if (expr.op === "&&=" || expr.op === "||=" || expr.op === "??=") {
      this.compileLogicalAssign(context, expr);
      return;
    }
    const binaryOp = COMPOUND_OPS.get(expr.op);
    if (!binaryOp) {
      throw new PawSyntaxError(
        `unknown assignment operator '${expr.op}'`,
        expr.line,
        expr.col,
        this.sourceName,
      );
    }
    if (target.kind === "ident") {
      this.compileLoadName(context, target.name, target);
      this.compileExpr(context, expr.value);
      context.emit(BINARY_OPS.get(binaryOp), [], expr);
      context.emit(Op.DUP, [], expr);
      this.compileStoreName(context, target.name, target);
      return;
    }
    if (target.kind === "member") {
      this.compileExpr(context, target.object);
      this.compileExpr(context, expr.value);
      context.emit(Op.ASSIGN_MEMBER_OP, [target.property, binaryOp], expr);
      return;
    }
    this.compileExpr(context, target.object);
    this.compileExpr(context, target.index);
    this.compileExpr(context, expr.value);
    context.emit(Op.ASSIGN_INDEX_OP, [binaryOp], expr);
  }
  compileLogicalAssign(context, expr) {
    const target = expr.target;
    if (target.kind === "member") {
      this.compileExpr(context, target.object);
      this.compileExpr(context, expr.value);
      context.emit(Op.ASSIGN_MEMBER_OP, [target.property, expr.op.slice(0, -1)], expr);
      return;
    }
    if (target.kind === "index") {
      this.compileExpr(context, target.object);
      this.compileExpr(context, target.index);
      this.compileExpr(context, expr.value);
      context.emit(Op.ASSIGN_INDEX_OP, [expr.op.slice(0, -1)], expr);
      return;
    }
    this.compileLoadName(context, target.name, target);
    context.emit(Op.DUP, [], expr);
    let jump;
    if (expr.op === "&&=") {
      jump = context.chunk.emitJump(Op.JUMP_IF_FALSE, expr);
    } else if (expr.op === "||=") {
      jump = context.chunk.emitJump(Op.JUMP_IF_TRUE, expr);
    } else {
      jump = context.chunk.emitJump(Op.JUMP_IF_NOT_NULL, expr);
    }
    context.emit(Op.POP, [], expr);
    this.compileExpr(context, expr.value);
    context.chunk.patchJump(jump);
    context.emit(Op.DUP, [], expr);
    this.compileStoreName(context, target.name, target);
  }
  compileLoadTarget(context, target) {
    if (target.kind === "member") {
      this.compileExpr(context, target.object);
      context.emit(Op.GET_MEMBER, [target.property], target);
    } else if (target.kind === "index") {
      this.compileExpr(context, target.object);
      this.compileExpr(context, target.index);
      context.emit(Op.GET_INDEX, [], target);
    } else {
      this.compileLoadName(context, target.name, target);
    }
  }
  compileUpdate(context, expr) {
    const delta = expr.op === "++" ? 1 : -1;
    const target = expr.argument;
    if (target.kind === "ident") {
      this.compileLoadName(context, target.name, target);
      if (!expr.prefix) {
        context.emit(Op.DUP, [], expr);
      }
      const one = context.chunk.addConstant(1);
      context.emit(Op.CONST, [one], expr);
      context.emit(delta === 1 ? Op.ADD : Op.SUB, [], expr);
      if (expr.prefix) {
        context.emit(Op.DUP, [], expr);
      }
      this.compileStoreName(context, target.name, target);
      return;
    }
    if (target.kind === "member") {
      this.compileExpr(context, target.object);
      context.emit(
        Op.UPDATE_MEMBER,
        [target.property, delta, expr.prefix],
        expr,
      );
      return;
    }
    this.compileExpr(context, target.object);
    this.compileExpr(context, target.index);
    context.emit(Op.UPDATE_INDEX, [delta, expr.prefix], expr);
  }
}
export function compileProgram(program, options = {}) {
  const compiler = new Compiler(options);
  const chunk = compiler.compileModule(program);
  return {
    chunk,
    exports: compiler.exports,
    imports: compiler.imports,
  };
}
