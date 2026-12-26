import { collectIdents } from "./parser.mjs";
import { collectPatternNames } from "./borrow.mjs";
export function varOperand(name) {
  return { kind: "var", name };
}
export function constOperand(value) {
  return { kind: "const", value };
}
export class Scope {
  constructor(parent) {
    this.parent = parent || null;
    this.vars = new Map();
  }
  define(name, unique) {
    this.vars.set(name, unique);
    return unique;
  }
  lookup(name) {
    if (this.vars.has(name)) {
      return this.vars.get(name);
    }
    if (this.parent) {
      return this.parent.lookup(name);
    }
    return null;
  }
  child() {
    return new Scope(this);
  }
  allNames(out) {
    const acc = out || new Map();
    if (this.parent) {
      this.parent.allNames(acc);
    }
    for (const [name, unique] of this.vars.entries()) {
      acc.set(name, unique);
    }
    return acc;
  }
}
export class FunctionBuilder {
  constructor(lowerer, name, span) {
    this.lowerer = lowerer;
    this.name = name;
    this.span = span;
    this.blocks = [];
    this.blockCounter = 0;
    this.tempCounter = 0;
    this.varCounter = 0;
    this.loopStack = [];
    this.current = null;
    this.params = [];
  }
  newBlock(hint) {
    const id = this.blockCounter;
    this.blockCounter += 1;
    const block = { label: (hint || "bb") + id, instrs: [], term: null };
    this.blocks.push(block);
    return block;
  }
  setBlock(block) {
    this.current = block;
  }
  freshTemp() {
    const id = this.tempCounter;
    this.tempCounter += 1;
    return "%t" + id;
  }
  freshVar(base) {
    const id = this.varCounter;
    this.varCounter += 1;
    return base + "$" + id;
  }
  emit(instr) {
    if (this.current.term) {
      const dead = this.newBlock("dead");
      this.current = dead;
    }
    this.current.instrs.push(instr);
    return instr;
  }
  emitDst(instr) {
    const dst = this.freshTemp();
    instr.dst = dst;
    this.emit(instr);
    return varOperand(dst);
  }
  terminate(term) {
    if (!this.current.term) {
      this.current.term = term;
    }
  }
  jumpTo(block) {
    this.terminate({ op: "jump", target: block.label });
    this.current = block;
  }
  branchTo(cond, thenBlock, elseBlock) {
    this.terminate({
      op: "branch",
      cond,
      then: thenBlock.label,
      else: elseBlock.label,
    });
  }
  copyTo(dstName, operand) {
    this.emit({ op: "copy", dst: dstName, src: operand });
    return varOperand(dstName);
  }
  finish(returnOperand) {
    if (!this.current.term) {
      this.current.term = { op: "return", value: returnOperand || constOperand(null) };
    }
    for (const block of this.blocks) {
      if (!block.term) {
        block.term = { op: "return", value: constOperand(null) };
      }
    }
    return {
      name: this.name,
      params: this.params,
      blocks: this.blocks,
      entry: this.blocks[0] ? this.blocks[0].label : "bb0",
      span: this.span,
    };
  }
}
export class Lowerer {
  constructor(ast, checker) {
    this.ast = ast;
    this.checker = checker;
    this.functions = [];
    this.functionNames = new Set();
    this.closureCounter = 0;
    this.consts = new Map();
    this.collectConsts(ast.items);
  }
  collectConsts(items) {
    for (const item of items) {
      if (item.kind === "Const") {
        this.consts.set(item.name, item);
      }
      if (item.kind === "Mod") {
        this.collectConsts(item.items);
      }
    }
  }
  lower() {
    this.lowerItems(this.ast.items);
    return {
      functions: this.functions,
      consts: this.consts,
      structs: this.checker ? this.checker.structs : new Map(),
      enums: this.checker ? this.checker.enums : new Map(),
    };
  }
  addFunction(fn) {
    if (this.functionNames.has(fn.name)) {
      const existing = this.functions.findIndex((f) => f.name === fn.name);
      if (existing >= 0) {
        this.functions[existing] = fn;
        return fn;
      }
    }
    this.functionNames.add(fn.name);
    this.functions.push(fn);
    return fn;
  }
  lowerItems(items) {
    for (const item of items) {
      if (item.kind === "Mod") {
        this.lowerItems(item.items);
        continue;
      }
      if (item.kind === "Fn" && item.body) {
        this.lowerFn(item, item.name);
        continue;
      }
      if (item.kind === "Impl") {
        for (const method of item.methods) {
          if (method.body) {
            this.lowerFn(method, method.mangled || item.typeName + "__" + method.name);
          }
        }
        if (item.traitName && this.checker) {
          const trait = this.checker.traits.get(item.traitName);
          if (trait) {
            for (const traitMethod of trait.methods) {
              const provided = item.methods.some((m) => m.name === traitMethod.name);
              if (!provided && traitMethod.body) {
                const mangled = item.typeName + "__" + item.traitName + "__" + traitMethod.name;
                this.lowerFn(traitMethod, mangled);
              }
            }
          }
        }
      }
    }
  }
  lowerFn(decl, name) {
    const builder = new FunctionBuilder(this, name, decl.span);
    const entry = builder.newBlock("entry");
    builder.setBlock(entry);
    const env = new Scope(null);
    const paramPatterns = [];
    for (const param of decl.params) {
      const unique = builder.freshVar(param.name);
      builder.params.push(unique);
      env.define(param.name, unique);
      if (param.pattern && param.pattern.kind !== "Binding") {
        paramPatterns.push({ pattern: param.pattern, operand: varOperand(unique) });
      }
    }
    for (const entryPattern of paramPatterns) {
      this.bindPattern(builder, entryPattern.pattern, entryPattern.operand, env);
    }
    const result = this.lowerBlock(builder, decl.body, env);
    const fn = builder.finish(result);
    fn.declName = decl.name;
    this.addFunction(fn);
    return fn;
  }
  lowerBlock(builder, block, env) {
    const scope = env.child();
    for (const stmt of block.stmts) {
      this.lowerStmt(builder, stmt, scope);
    }
    if (block.expr) {
      return this.lowerExpr(builder, block.expr, scope);
    }
    return constOperand(null);
  }
  lowerStmt(builder, stmt, env) {
    if (stmt.kind === "Let") {
      let operand = constOperand(null);
      if (stmt.init) {
        operand = this.lowerExpr(builder, stmt.init, env);
      }
      this.bindPattern(builder, stmt.pattern, operand, env);
      return;
    }
    if (stmt.kind === "ExprStmt") {
      this.lowerExpr(builder, stmt.expr, env);
      return;
    }
    if (stmt.kind === "ItemStmt") {
      if (stmt.item.kind === "Fn" && stmt.item.body) {
        this.lowerFn(stmt.item, stmt.item.name);
      }
    }
  }
  bindPattern(builder, pattern, operand, env) {
    if (!pattern) {
      return;
    }
    if (pattern.kind === "Wildcard" || pattern.kind === "LiteralPat") {
      return;
    }
    if (pattern.kind === "Binding") {
      const unique = builder.freshVar(pattern.name);
      env.define(pattern.name, unique);
      builder.copyTo(unique, operand);
      if (pattern.sub) {
        this.bindPattern(builder, pattern.sub, operand, env);
      }
      return;
    }
    if (pattern.kind === "RefPat") {
      this.bindPattern(builder, pattern.inner, operand, env);
      return;
    }
    if (pattern.kind === "EnumPat") {
      for (let i = 0; i < pattern.args.length; i += 1) {
        const payload = builder.emitDst({ op: "payload", obj: operand, index: i });
        this.bindPattern(builder, pattern.args[i], payload, env);
      }
      return;
    }
    if (pattern.kind === "StructPat") {
      for (const field of pattern.fields) {
        let value = null;
        if (pattern.enumName) {
          const index = this.namedVariantFieldIndex(pattern.enumName, pattern.variantName, field.name);
          value = builder.emitDst({ op: "payload", obj: operand, index });
        } else {
          value = builder.emitDst({ op: "field", obj: operand, name: field.name });
        }
        this.bindPattern(builder, field.pattern, value, env);
      }
      return;
    }
    if (pattern.kind === "TuplePat") {
      for (let i = 0; i < pattern.items.length; i += 1) {
        const item = builder.emitDst({ op: "tupleGet", obj: operand, index: i });
        this.bindPattern(builder, pattern.items[i], item, env);
      }
      return;
    }
    if (pattern.kind === "ArrayPat") {
      for (let i = 0; i < pattern.items.length; i += 1) {
        const item = builder.emitDst({
          op: "index",
          obj: operand,
          index: constOperand(i),
        });
        this.bindPattern(builder, pattern.items[i], item, env);
      }
      return;
    }
    if (pattern.kind === "OrPat") {
      if (pattern.alternatives.length > 0) {
        this.bindPattern(builder, pattern.alternatives[0], operand, env);
      }
    }
  }
  namedVariantFieldIndex(enumName, variantName, fieldName) {
    if (!this.checker) {
      return 0;
    }
    const decl = this.checker.enums.get(enumName);
    if (!decl) {
      return 0;
    }
    const variant = decl.variants.find((v) => v.name === variantName);
    if (!variant || !variant.namedFields) {
      return 0;
    }
    const index = variant.namedFields.findIndex((f) => f.name === fieldName);
    return index < 0 ? 0 : index;
  }
  lowerExpr(builder, expr, env) {
    switch (expr.kind) {
      case "Int":
      case "Float":
      case "Bool":
      case "String":
      case "Char": {
        return constOperand(expr.value);
      }
      case "Unit": {
        return constOperand(null);
      }
      case "Ident": {
        return this.lowerIdent(builder, expr, env);
      }
      case "Path": {
        if (expr.variantInfo) {
          return builder.emitDst({
            op: "makeEnum",
            typeName: expr.variantInfo.typeName,
            variant: expr.variantInfo.variant,
            args: [],
          });
        }
        return constOperand(null);
      }
      case "Binary": {
        return this.lowerBinary(builder, expr, env);
      }
      case "Unary": {
        const inner = this.lowerExpr(builder, expr.expr, env);
        return builder.emitDst({ op: "un", operator: expr.op, operand: inner });
      }
      case "Deref": {
        const inner = this.lowerExpr(builder, expr.expr, env);
        return builder.emitDst({ op: "deref", operand: inner });
      }
      case "Ref": {
        return this.lowerRef(builder, expr, env);
      }
      case "Call": {
        return this.lowerCall(builder, expr, env);
      }
      case "MethodCall": {
        return this.lowerMethodCall(builder, expr, env);
      }
      case "Field": {
        const obj = this.lowerExpr(builder, expr.obj, env);
        return builder.emitDst({ op: "field", obj, name: expr.name });
      }
      case "TupleIndex": {
        const obj = this.lowerExpr(builder, expr.obj, env);
        const ty = expr.obj.ty;
        if (ty && ty.kind === "con") {
          return builder.emitDst({ op: "field", obj, name: String(expr.index) });
        }
        return builder.emitDst({ op: "tupleGet", obj, index: expr.index });
      }
      case "Index": {
        const obj = this.lowerExpr(builder, expr.obj, env);
        const index = this.lowerExpr(builder, expr.index, env);
        return builder.emitDst({ op: "index", obj, index });
      }
      case "StructLit": {
        return this.lowerStructLit(builder, expr, env);
      }
      case "ArrayLit": {
        if (expr.repeat) {
          const item = this.lowerExpr(builder, expr.items[0], env);
          const count = this.lowerExpr(builder, expr.repeat, env);
          return builder.emitDst({ op: "arrayRepeat", item, count });
        }
        const items = expr.items.map((item) => this.lowerExpr(builder, item, env));
        return builder.emitDst({ op: "makeArray", items });
      }
      case "TupleLit": {
        const items = expr.items.map((item) => this.lowerExpr(builder, item, env));
        return builder.emitDst({ op: "makeTuple", items });
      }
      case "If": {
        return this.lowerIf(builder, expr, env);
      }
      case "IfLet": {
        return this.lowerIfLet(builder, expr, env);
      }
      case "Match": {
        return this.lowerMatch(builder, expr, env);
      }
      case "While": {
        return this.lowerWhile(builder, expr, env);
      }
      case "WhileLet": {
        return this.lowerWhileLet(builder, expr, env);
      }
      case "Loop": {
        return this.lowerLoop(builder, expr, env);
      }
      case "For": {
        return this.lowerFor(builder, expr, env);
      }
      case "BlockExpr": {
        return this.lowerBlock(builder, expr.block, env);
      }
      case "Closure": {
        return this.lowerClosure(builder, expr, env);
      }
      case "Assign": {
        this.lowerAssign(builder, expr, env);
        return constOperand(null);
      }
      case "Return": {
        let value = constOperand(null);
        if (expr.value) {
          value = this.lowerExpr(builder, expr.value, env);
        }
        builder.terminate({ op: "return", value });
        const dead = builder.newBlock("afterReturn");
        builder.setBlock(dead);
        return constOperand(null);
      }
      case "Break": {
        let value = constOperand(null);
        if (expr.value) {
          value = this.lowerExpr(builder, expr.value, env);
        }
        const loop = builder.loopStack[builder.loopStack.length - 1];
        if (loop) {
          if (loop.resultVar) {
            builder.copyTo(loop.resultVar, value);
          }
          builder.terminate({ op: "jump", target: loop.breakLabel });
          const dead = builder.newBlock("afterBreak");
          builder.setBlock(dead);
        }
        return constOperand(null);
      }
      case "Continue": {
        const loop = builder.loopStack[builder.loopStack.length - 1];
        if (loop) {
          builder.terminate({ op: "jump", target: loop.continueLabel });
          const dead = builder.newBlock("afterContinue");
          builder.setBlock(dead);
        }
        return constOperand(null);
      }
      case "Range": {
        const start = expr.start ? this.lowerExpr(builder, expr.start, env) : constOperand(0);
        const end = expr.end ? this.lowerExpr(builder, expr.end, env) : constOperand(0);
        return builder.emitDst({
          op: "range",
          start,
          end,
          inclusive: expr.inclusive,
        });
      }
      case "Try": {
        return this.lowerTry(builder, expr, env);
      }
      case "Cast": {
        const inner = this.lowerExpr(builder, expr.expr, env);
        const targetName = expr.typeNode && expr.typeNode.form === "path" ? expr.typeNode.name : null;
        return builder.emitDst({ op: "cast", operand: inner, target: targetName });
      }
      case "MacroCall": {
        return this.lowerMacro(builder, expr, env);
      }
      default: {
        return constOperand(null);
      }
    }
  }
  lowerIdent(builder, expr, env) {
    const unique = env.lookup(expr.name);
    if (unique) {
      return varOperand(unique);
    }
    if (expr.variantInfo) {
      return builder.emitDst({
        op: "makeEnum",
        typeName: expr.variantInfo.typeName,
        variant: expr.variantInfo.variant,
        args: [],
      });
    }
    if (this.consts.has(expr.name)) {
      const decl = this.consts.get(expr.name);
      return this.lowerExpr(builder, decl.value, env);
    }
    if (expr.callKind === "function" || expr.callKind === "builtin") {
      return builder.emitDst({ op: "fnRef", name: expr.resolvedName || expr.name });
    }
    return constOperand(null);
  }
  lowerBinary(builder, expr, env) {
    if (expr.op === "&&" || expr.op === "||") {
      const resultVar = builder.freshVar("logic");
      const left = this.lowerExpr(builder, expr.left, env);
      builder.copyTo(resultVar, left);
      const rightBlock = builder.newBlock("logicRight");
      const endBlock = builder.newBlock("logicEnd");
      if (expr.op === "&&") {
        builder.branchTo(left, rightBlock, endBlock);
      } else {
        builder.branchTo(left, endBlock, rightBlock);
      }
      builder.setBlock(rightBlock);
      const right = this.lowerExpr(builder, expr.right, env);
      builder.copyTo(resultVar, right);
      builder.jumpTo(endBlock);
      return varOperand(resultVar);
    }
    const left = this.lowerExpr(builder, expr.left, env);
    const right = this.lowerExpr(builder, expr.right, env);
    return builder.emitDst({
      op: "bin",
      operator: expr.op,
      left,
      right,
    });
  }
  lowerRef(builder, expr, env) {
    const inner = expr.expr;
    if (inner.kind === "Ident") {
      const unique = env.lookup(inner.name);
      if (unique) {
        return builder.emitDst({ op: "makeRef", targetVar: unique, mut: expr.mut });
      }
    }
    if (inner.kind === "Field") {
      const obj = this.lowerExpr(builder, inner.obj, env);
      return builder.emitDst({
        op: "makeRefField",
        obj,
        name: inner.name,
        mut: expr.mut,
      });
    }
    if (inner.kind === "Index") {
      const obj = this.lowerExpr(builder, inner.obj, env);
      const index = this.lowerExpr(builder, inner.index, env);
      return builder.emitDst({
        op: "makeRefIndex",
        obj,
        index,
        mut: expr.mut,
      });
    }
    if (inner.kind === "Deref") {
      return this.lowerExpr(builder, inner.expr, env);
    }
    const value = this.lowerExpr(builder, inner, env);
    return builder.emitDst({ op: "makeRefValue", value, mut: expr.mut });
  }
  lowerCall(builder, expr, env) {
    const args = expr.args.map((arg) => this.lowerExpr(builder, arg, env));
    if (expr.callKind === "variant" && expr.variantInfo) {
      return builder.emitDst({
        op: "makeEnum",
        typeName: expr.variantInfo.typeName,
        variant: expr.variantInfo.variant,
        args,
      });
    }
    if (expr.callKind === "structCtor") {
      const fields = {};
      for (let i = 0; i < args.length; i += 1) {
        fields[String(i)] = args[i];
      }
      return builder.emitDst({
        op: "makeStruct",
        typeName: expr.resolvedName,
        fields,
      });
    }
    if (expr.callKind === "builtin") {
      return builder.emitDst({
        op: "builtin",
        name: expr.resolvedName,
        args,
      });
    }
    if (expr.callKind === "function") {
      return builder.emitDst({
        op: "call",
        callee: expr.resolvedName,
        args,
      });
    }
    const callee = this.lowerExpr(builder, expr.callee, env);
    return builder.emitDst({
      op: "callValue",
      callee,
      args,
    });
  }
  lowerMethodCall(builder, expr, env) {
    const obj = this.lowerExpr(builder, expr.obj, env);
    const args = expr.args.map((arg) => this.lowerExpr(builder, arg, env));
    if (expr.resolvedMethod) {
      return builder.emitDst({
        op: "call",
        callee: expr.resolvedMethod,
        args: [obj, ...args],
      });
    }
    return builder.emitDst({
      op: "builtinMethod",
      name: expr.builtinMethod || expr.name,
      obj,
      args,
    });
  }
  lowerStructLit(builder, expr, env) {
    if (expr.isEnumLit && expr.variantInfo) {
      const decl = this.checker ? this.checker.enums.get(expr.variantInfo.typeName) : null;
      const variant = decl ? decl.variants.find((v) => v.name === expr.variantInfo.variant) : null;
      const ordered = [];
      if (variant && variant.namedFields) {
        for (const named of variant.namedFields) {
          const field = expr.fields.find((f) => f.name === named.name);
          if (field) {
            ordered.push(this.lowerExpr(builder, field.value, env));
          } else {
            ordered.push(constOperand(null));
          }
        }
      } else {
        for (const field of expr.fields) {
          ordered.push(this.lowerExpr(builder, field.value, env));
        }
      }
      return builder.emitDst({
        op: "makeEnum",
        typeName: expr.variantInfo.typeName,
        variant: expr.variantInfo.variant,
        args: ordered,
      });
    }
    const fields = {};
    for (const field of expr.fields) {
      fields[field.name] = this.lowerExpr(builder, field.value, env);
    }
    if (expr.rest) {
      const rest = this.lowerExpr(builder, expr.rest, env);
      return builder.emitDst({
        op: "makeStructRest",
        typeName: expr.name,
        fields,
        rest,
      });
    }
    return builder.emitDst({
      op: "makeStruct",
      typeName: expr.name,
      fields,
    });
  }
  lowerIf(builder, expr, env) {
    const resultVar = builder.freshVar("ifResult");
    builder.copyTo(resultVar, constOperand(null));
    const cond = this.lowerExpr(builder, expr.cond, env);
    const thenBlock = builder.newBlock("then");
    const elseBlock = builder.newBlock("else");
    const endBlock = builder.newBlock("ifEnd");
    builder.branchTo(cond, thenBlock, elseBlock);
    builder.setBlock(thenBlock);
    const thenValue = this.lowerBlock(builder, expr.thenBlock, env);
    builder.copyTo(resultVar, thenValue);
    builder.jumpTo(endBlock);
    builder.setBlock(elseBlock);
    if (expr.elseBlock) {
      const elseValue = this.lowerBlock(builder, expr.elseBlock, env);
      builder.copyTo(resultVar, elseValue);
    }
    builder.jumpTo(endBlock);
    return varOperand(resultVar);
  }
  lowerIfLet(builder, expr, env) {
    const resultVar = builder.freshVar("ifLetResult");
    builder.copyTo(resultVar, constOperand(null));
    const scrutinee = this.lowerExpr(builder, expr.scrutinee, env);
    const scrutVar = builder.freshVar("scrut");
    builder.copyTo(scrutVar, scrutinee);
    const test = this.patternTest(builder, expr.pattern, varOperand(scrutVar));
    const thenBlock = builder.newBlock("ifLetThen");
    const elseBlock = builder.newBlock("ifLetElse");
    const endBlock = builder.newBlock("ifLetEnd");
    builder.branchTo(test, thenBlock, elseBlock);
    builder.setBlock(thenBlock);
    const thenEnv = env.child();
    this.bindPattern(builder, expr.pattern, varOperand(scrutVar), thenEnv);
    const thenValue = this.lowerBlock(builder, expr.thenBlock, thenEnv);
    builder.copyTo(resultVar, thenValue);
    builder.jumpTo(endBlock);
    builder.setBlock(elseBlock);
    if (expr.elseBlock) {
      const elseValue = this.lowerBlock(builder, expr.elseBlock, env);
      builder.copyTo(resultVar, elseValue);
    }
    builder.jumpTo(endBlock);
    return varOperand(resultVar);
  }
  patternTest(builder, pattern, operand) {
    if (!pattern) {
      return constOperand(true);
    }
    if (pattern.kind === "Wildcard" || pattern.kind === "Binding") {
      return constOperand(true);
    }
    if (pattern.kind === "LiteralPat") {
      return builder.emitDst({
        op: "bin",
        operator: "==",
        left: operand,
        right: constOperand(pattern.value),
      });
    }
    if (pattern.kind === "EnumPat") {
      const variantTest = builder.emitDst({
        op: "isVariant",
        obj: operand,
        variant: pattern.name,
      });
      let result = variantTest;
      for (let i = 0; i < pattern.args.length; i += 1) {
        const sub = pattern.args[i];
        if (sub.kind === "Wildcard" || sub.kind === "Binding") {
          continue;
        }
        const payload = builder.emitDst({ op: "payload", obj: operand, index: i });
        const subTest = this.patternTest(builder, sub, payload);
        result = builder.emitDst({
          op: "bin",
          operator: "&&",
          left: result,
          right: subTest,
        });
      }
      return result;
    }
    if (pattern.kind === "StructPat") {
      let result = constOperand(true);
      if (pattern.enumName) {
        result = builder.emitDst({
          op: "isVariant",
          obj: operand,
          variant: pattern.variantName,
        });
      }
      for (const field of pattern.fields) {
        if (field.pattern.kind === "Wildcard" || field.pattern.kind === "Binding") {
          continue;
        }
        let value = null;
        if (pattern.enumName) {
          const index = this.namedVariantFieldIndex(pattern.enumName, pattern.variantName, field.name);
          value = builder.emitDst({ op: "payload", obj: operand, index });
        } else {
          value = builder.emitDst({ op: "field", obj: operand, name: field.name });
        }
        const subTest = this.patternTest(builder, field.pattern, value);
        result = builder.emitDst({
          op: "bin",
          operator: "&&",
          left: result,
          right: subTest,
        });
      }
      return result;
    }
    if (pattern.kind === "TuplePat") {
      let result = constOperand(true);
      for (let i = 0; i < pattern.items.length; i += 1) {
        const item = builder.emitDst({ op: "tupleGet", obj: operand, index: i });
        const subTest = this.patternTest(builder, pattern.items[i], item);
        result = builder.emitDst({
          op: "bin",
          operator: "&&",
          left: result,
          right: subTest,
        });
      }
      return result;
    }
    if (pattern.kind === "ArrayPat") {
      let result = constOperand(true);
      for (let i = 0; i < pattern.items.length; i += 1) {
        const item = builder.emitDst({
          op: "index",
          obj: operand,
          index: constOperand(i),
        });
        const subTest = this.patternTest(builder, pattern.items[i], item);
        result = builder.emitDst({
          op: "bin",
          operator: "&&",
          left: result,
          right: subTest,
        });
      }
      return result;
    }
    if (pattern.kind === "RefPat") {
      const inner = builder.emitDst({ op: "deref", operand });
      return this.patternTest(builder, pattern.inner, inner);
    }
    if (pattern.kind === "OrPat") {
      let result = constOperand(false);
      for (const alt of pattern.alternatives) {
        const altTest = this.patternTest(builder, alt, operand);
        result = builder.emitDst({
          op: "bin",
          operator: "||",
          left: result,
          right: altTest,
        });
      }
      return result;
    }
    return constOperand(true);
  }
  lowerMatch(builder, expr, env) {
    const resultVar = builder.freshVar("matchResult");
    builder.copyTo(resultVar, constOperand(null));
    const scrutinee = this.lowerExpr(builder, expr.scrutinee, env);
    const scrutVar = builder.freshVar("scrut");
    builder.copyTo(scrutVar, scrutinee);
    const endBlock = builder.newBlock("matchEnd");
    for (const arm of expr.arms) {
      const test = this.patternTest(builder, arm.pattern, varOperand(scrutVar));
      const armBlock = builder.newBlock("arm");
      const nextBlock = builder.newBlock("nextArm");
      builder.branchTo(test, armBlock, nextBlock);
      builder.setBlock(armBlock);
      const armEnv = env.child();
      this.bindPattern(builder, arm.pattern, varOperand(scrutVar), armEnv);
      if (arm.guard) {
        const guard = this.lowerExpr(builder, arm.guard, armEnv);
        const guardOk = builder.newBlock("guardOk");
        builder.branchTo(guard, guardOk, nextBlock);
        builder.setBlock(guardOk);
      }
      const bodyValue = this.lowerExpr(builder, arm.body, armEnv);
      builder.copyTo(resultVar, bodyValue);
      builder.jumpTo(endBlock);
      builder.setBlock(nextBlock);
    }
    builder.emit({
      op: "builtin",
      name: "panic",
      args: [constOperand("non-exhaustive match")],
      dst: builder.freshTemp(),
    });
    builder.jumpTo(endBlock);
    return varOperand(resultVar);
  }
  lowerWhile(builder, expr, env) {
    const header = builder.newBlock("whileHeader");
    const bodyBlock = builder.newBlock("whileBody");
    const exitBlock = builder.newBlock("whileExit");
    builder.jumpTo(header);
    const cond = this.lowerExpr(builder, expr.cond, env);
    builder.branchTo(cond, bodyBlock, exitBlock);
    builder.setBlock(bodyBlock);
    builder.loopStack.push({
      breakLabel: exitBlock.label,
      continueLabel: header.label,
      resultVar: null,
    });
    this.lowerBlock(builder, expr.body, env);
    builder.loopStack.pop();
    builder.jumpTo(header);
    builder.setBlock(exitBlock);
    return constOperand(null);
  }
  lowerWhileLet(builder, expr, env) {
    const header = builder.newBlock("whileLetHeader");
    const bodyBlock = builder.newBlock("whileLetBody");
    const exitBlock = builder.newBlock("whileLetExit");
    builder.jumpTo(header);
    const scrutinee = this.lowerExpr(builder, expr.scrutinee, env);
    const scrutVar = builder.freshVar("scrut");
    builder.copyTo(scrutVar, scrutinee);
    const test = this.patternTest(builder, expr.pattern, varOperand(scrutVar));
    builder.branchTo(test, bodyBlock, exitBlock);
    builder.setBlock(bodyBlock);
    const bodyEnv = env.child();
    this.bindPattern(builder, expr.pattern, varOperand(scrutVar), bodyEnv);
    builder.loopStack.push({
      breakLabel: exitBlock.label,
      continueLabel: header.label,
      resultVar: null,
    });
    this.lowerBlock(builder, expr.body, bodyEnv);
    builder.loopStack.pop();
    builder.jumpTo(header);
    builder.setBlock(exitBlock);
    return constOperand(null);
  }
  lowerLoop(builder, expr, env) {
    const resultVar = builder.freshVar("loopResult");
    builder.copyTo(resultVar, constOperand(null));
    const header = builder.newBlock("loopHeader");
    const exitBlock = builder.newBlock("loopExit");
    builder.jumpTo(header);
    builder.loopStack.push({
      breakLabel: exitBlock.label,
      continueLabel: header.label,
      resultVar,
    });
    this.lowerBlock(builder, expr.body, env);
    builder.loopStack.pop();
    builder.jumpTo(header);
    builder.setBlock(exitBlock);
    return varOperand(resultVar);
  }
  lowerFor(builder, expr, env) {
    const iterable = this.lowerExpr(builder, expr.iter, env);
    const iterVar = builder.freshVar("iter");
    builder.copyTo(iterVar, iterable);
    const indexVar = builder.freshVar("index");
    builder.copyTo(indexVar, constOperand(0));
    const header = builder.newBlock("forHeader");
    const bodyBlock = builder.newBlock("forBody");
    const incrementBlock = builder.newBlock("forIncrement");
    const exitBlock = builder.newBlock("forExit");
    builder.jumpTo(header);
    const length = builder.emitDst({
      op: "builtin",
      name: "len",
      args: [varOperand(iterVar)],
    });
    const hasNext = builder.emitDst({
      op: "bin",
      operator: "<",
      left: varOperand(indexVar),
      right: length,
    });
    builder.branchTo(hasNext, bodyBlock, exitBlock);
    builder.setBlock(bodyBlock);
    const item = builder.emitDst({
      op: "index",
      obj: varOperand(iterVar),
      index: varOperand(indexVar),
    });
    const bodyEnv = env.child();
    this.bindPattern(builder, expr.pattern, item, bodyEnv);
    builder.loopStack.push({
      breakLabel: exitBlock.label,
      continueLabel: incrementBlock.label,
      resultVar: null,
    });
    this.lowerBlock(builder, expr.body, bodyEnv);
    builder.loopStack.pop();
    builder.jumpTo(incrementBlock);
    const nextIndex = builder.emitDst({
      op: "bin",
      operator: "+",
      left: varOperand(indexVar),
      right: constOperand(1),
    });
    builder.copyTo(indexVar, nextIndex);
    builder.jumpTo(header);
    builder.setBlock(exitBlock);
    return constOperand(null);
  }
  lowerClosure(builder, expr, env) {
    const definedInside = new Set();
    for (const param of expr.params) {
      collectPatternNames(param.pattern, definedInside);
      definedInside.add(param.name);
    }
    const used = collectIdents(expr.body);
    const captureNames = [];
    const captureUniques = [];
    for (const name of used) {
      if (definedInside.has(name)) {
        continue;
      }
      const unique = env.lookup(name);
      if (unique) {
        captureNames.push(name);
        captureUniques.push(unique);
      }
    }
    const closureId = this.closureCounter;
    this.closureCounter += 1;
    const closureName = "__closure" + closureId;
    const closureBuilder = new FunctionBuilder(this, closureName, expr.span);
    const entry = closureBuilder.newBlock("entry");
    closureBuilder.setBlock(entry);
    const closureEnv = new Scope(null);
    for (let i = 0; i < captureNames.length; i += 1) {
      const paramName = closureBuilder.freshVar(captureNames[i]);
      closureBuilder.params.push(paramName);
      closureEnv.define(captureNames[i], paramName);
    }
    const paramPatterns = [];
    for (const param of expr.params) {
      const unique = closureBuilder.freshVar(param.name);
      closureBuilder.params.push(unique);
      closureEnv.define(param.name, unique);
      if (param.pattern && param.pattern.kind !== "Binding") {
        paramPatterns.push({ pattern: param.pattern, operand: varOperand(unique) });
      }
    }
    for (const entryPattern of paramPatterns) {
      this.bindPattern(closureBuilder, entryPattern.pattern, entryPattern.operand, closureEnv);
    }
    const result = this.lowerBlock(closureBuilder, expr.body, closureEnv);
    const fn = closureBuilder.finish(result);
    fn.isClosure = true;
    fn.captureCount = captureNames.length;
    this.addFunction(fn);
    const captures = captureUniques.map((unique) => varOperand(unique));
    return builder.emitDst({
      op: "closure",
      funcName: closureName,
      captures,
    });
  }
  loadPlace(builder, target, env) {
    if (target.kind === "Ident") {
      const unique = env.lookup(target.name);
      return varOperand(unique || target.name);
    }
    if (target.kind === "Field") {
      const obj = this.lowerExpr(builder, target.obj, env);
      return builder.emitDst({ op: "field", obj, name: target.name });
    }
    if (target.kind === "Index") {
      const obj = this.lowerExpr(builder, target.obj, env);
      const index = this.lowerExpr(builder, target.index, env);
      return builder.emitDst({ op: "index", obj, index });
    }
    if (target.kind === "Deref") {
      const inner = this.lowerExpr(builder, target.expr, env);
      return builder.emitDst({ op: "deref", operand: inner });
    }
    if (target.kind === "TupleIndex") {
      const obj = this.lowerExpr(builder, target.obj, env);
      return builder.emitDst({ op: "tupleGet", obj, index: target.index });
    }
    return this.lowerExpr(builder, target, env);
  }
  storePlace(builder, target, value, env) {
    if (target.kind === "Ident") {
      const unique = env.lookup(target.name);
      builder.copyTo(unique || target.name, value);
      return;
    }
    if (target.kind === "Field") {
      const obj = this.lowerExpr(builder, target.obj, env);
      builder.emit({ op: "storeField", obj, name: target.name, value });
      return;
    }
    if (target.kind === "Index") {
      const obj = this.lowerExpr(builder, target.obj, env);
      const index = this.lowerExpr(builder, target.index, env);
      builder.emit({ op: "storeIndex", obj, index, value });
      return;
    }
    if (target.kind === "Deref") {
      const ref = this.lowerExpr(builder, target.expr, env);
      builder.emit({ op: "storeDeref", ref, value });
      return;
    }
    if (target.kind === "TupleIndex") {
      const obj = this.lowerExpr(builder, target.obj, env);
      builder.emit({ op: "storeTuple", obj, index: target.index, value });
      return;
    }
  }
  lowerAssign(builder, expr, env) {
    if (expr.op === "=") {
      const value = this.lowerExpr(builder, expr.value, env);
      this.storePlace(builder, expr.target, value, env);
      return;
    }
    const baseOp = expr.op.slice(0, -1);
    const current = this.loadPlace(builder, expr.target, env);
    const rhs = this.lowerExpr(builder, expr.value, env);
    const combined = builder.emitDst({
      op: "bin",
      operator: baseOp,
      left: current,
      right: rhs,
    });
    this.storePlace(builder, expr.target, combined, env);
  }
  lowerTry(builder, expr, env) {
    const value = this.lowerExpr(builder, expr.expr, env);
    const valueVar = builder.freshVar("tryValue");
    builder.copyTo(valueVar, value);
    const isErr = builder.emitDst({
      op: "isVariant",
      obj: varOperand(valueVar),
      variant: "Err",
    });
    const isNone = builder.emitDst({
      op: "isVariant",
      obj: varOperand(valueVar),
      variant: "None",
    });
    const shouldReturn = builder.emitDst({
      op: "bin",
      operator: "||",
      left: isErr,
      right: isNone,
    });
    const returnBlock = builder.newBlock("tryReturn");
    const okBlock = builder.newBlock("tryOk");
    builder.branchTo(shouldReturn, returnBlock, okBlock);
    builder.setBlock(returnBlock);
    builder.terminate({ op: "return", value: varOperand(valueVar) });
    builder.setBlock(okBlock);
    return builder.emitDst({
      op: "payload",
      obj: varOperand(valueVar),
      index: 0,
    });
  }
  lowerMacro(builder, expr, env) {
    if (expr.name === "vec") {
      const items = expr.args.map((arg) => this.lowerExpr(builder, arg, env));
      return builder.emitDst({ op: "makeArray", items });
    }
    const args = expr.args.map((arg) => this.lowerExpr(builder, arg, env));
    return builder.emitDst({
      op: "builtin",
      name: expr.name,
      args,
    });
  }
}
export function lowerToIR(ast, checker) {
  const lowerer = new Lowerer(ast, checker);
  return lowerer.lower();
}
export function printIR(ir) {
  const lines = [];
  for (const fn of ir.functions) {
    const params = fn.params.join(", ");
    lines.push("fn " + fn.name + "(" + params + ") {");
    for (const block of fn.blocks) {
      lines.push("  " + block.label + ":");
      for (const instr of block.instrs) {
        lines.push("    " + printInstr(instr));
      }
      lines.push("    " + printTerm(block.term));
    }
    lines.push("}");
  }
  return lines.join("\n");
}
export function operandToString(operand) {
  if (!operand) {
    return "unit";
  }
  if (operand.kind === "var") {
    return operand.name;
  }
  if (typeof operand.value === "string") {
    return JSON.stringify(operand.value);
  }
  if (operand.value === null) {
    return "()";
  }
  return String(operand.value);
}
export function printInstr(instr) {
  const dst = instr.dst ? instr.dst + " = " : "";
  switch (instr.op) {
    case "copy": {
      return dst + operandToString(instr.src);
    }
    case "const": {
      return dst + operandToString(constOperand(instr.value));
    }
    case "bin": {
      return dst + operandToString(instr.left) + " " + instr.operator + " " + operandToString(instr.right);
    }
    case "un": {
      return dst + instr.operator + operandToString(instr.operand);
    }
    case "call": {
      const args = instr.args.map(operandToString).join(", ");
      return dst + "call " + instr.callee + "(" + args + ")";
    }
    case "callValue": {
      const args = instr.args.map(operandToString).join(", ");
      return dst + "call " + operandToString(instr.callee) + "(" + args + ")";
    }
    case "builtin": {
      const args = instr.args.map(operandToString).join(", ");
      return dst + "builtin " + instr.name + "(" + args + ")";
    }
    case "builtinMethod": {
      const args = instr.args.map(operandToString).join(", ");
      return dst + operandToString(instr.obj) + "." + instr.name + "(" + args + ")";
    }
    case "makeStruct": {
      const fields = Object.keys(instr.fields)
        .map((key) => key + ": " + operandToString(instr.fields[key]))
        .join(", ");
      return dst + instr.typeName + " { " + fields + " }";
    }
    case "makeEnum": {
      const args = instr.args.map(operandToString).join(", ");
      return dst + instr.typeName + "::" + instr.variant + "(" + args + ")";
    }
    case "field": {
      return dst + operandToString(instr.obj) + "." + instr.name;
    }
    case "index": {
      return dst + operandToString(instr.obj) + "[" + operandToString(instr.index) + "]";
    }
    default: {
      return dst + instr.op;
    }
  }
}
export function printTerm(term) {
  if (!term) {
    return "unreachable";
  }
  if (term.op === "return") {
    return "return " + operandToString(term.value);
  }
  if (term.op === "jump") {
    return "goto " + term.target;
  }
  if (term.op === "branch") {
    return "branch " + operandToString(term.cond) + " ? " + term.then + " : " + term.else;
  }
  return term.op;
}
export function countInstrs(ir) {
  let total = 0;
  for (const fn of ir.functions) {
    for (const block of fn.blocks) {
      total += block.instrs.length + 1;
    }
  }
  return total;
}
