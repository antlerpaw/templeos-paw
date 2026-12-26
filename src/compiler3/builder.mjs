import {
  BasicBlock, IRFunction, IRModule, Instruction, Terminator,
  constValue, varValue, isVar, normalizeValue,
} from "./ir.mjs";

export function asValue(input, type = "i32") {
  if (typeof input === "number" || typeof input === "boolean") return constValue(input, type);
  if (typeof input === "string") return varValue(input.replace(/^%/, ""), type);
  if (input && (input.kind === "const" || input.kind === "var")) return input;
  throw new Error(`cannot convert ${String(input)} to IR value`);
}
export class ModuleBuilder {
  constructor(name = "module") {
    this.module = new IRModule(name);
  }
  declareFunction(name, params = [], returnType = "i32", options = {}) {
    return this.module.createFunction(name, params, returnType, { ...options, declaration: true });
  }
  defineFunction(name, params = [], returnType = "i32", options = {}) {
    const fn = this.module.createFunction(name, params, returnType, options);
    return new FunctionBuilder(this.module, fn);
  }
  addGlobal(name, type = "i32", initial = 0) {
    return this.module.addGlobal(name, type, initial);
  }
  build() {
    return this.module;
  }
}
export class FunctionBuilder {
  constructor(module, fn) {
    this.module = module;
    this.fn = fn;
    this.block = null;
    this.counter = 0;
  }
  createBlock(label) {
    const actual = label ?? this.fn.freshLabel("bb");
    const block = this.fn.addBlock(actual);
    if (!this.block) this.block = block;
    return block;
  }
  entryBlock(label = "entry") {
    const block = this.createBlock(label);
    this.block = block;
    return block;
  }
  setInsertPoint(blockOrLabel) {
    const block = typeof blockOrLabel === "string" ? this.fn.blockByLabel(blockOrLabel) : blockOrLabel;
    if (!block) throw new Error(`no block ${blockOrLabel}`);
    this.block = block;
    return block;
  }
  get insertBlock() {
    if (!this.block) throw new Error(`no insert block in @${this.fn.name}; call entryBlock()`);
    return this.block;
  }
  param(name) {
    const param = this.fn.params.find((p) => p.name === name);
    if (!param) throw new Error(`no parameter %${name} in @${this.fn.name}`);
    return varValue(param.name, param.type);
  }
  params() {
    return this.fn.params.map((p) => varValue(p.name, p.type));
  }
  fresh(base = "t") {
    return this.fn.freshName(base);
  }
  emit(instruction) {
    this.insertBlock.append(instruction);
    return instruction.dest ? varValue(instruction.dest, instruction.type) : null;
  }
  emitNamed(op, name, args, options = {}) {
    const dest = options.dest === null ? null : (name ?? this.fresh(op));
    return this.emit(new Instruction(op, dest, args, options));
  }
  const(value, type = "i32") {
    return constValue(value, type);
  }
  materializeConst(value, type = "i32", name) {
    const dest = name ?? this.fresh("c");
    return this.emit(new Instruction("const", dest, [constValue(value, type)], { type }));
  }
  binop(op, left, right, options = {}) {
    const type = options.type ?? left?.type ?? "i32";
    const resultType = options.resultType ?? (["eq", "ne", "lt", "le", "gt", "ge", "feq", "flt", "fle"].includes(op) ? "i1" : type);
    const a = asValue(left, type);
    const b = asValue(right, type);
    return this.emitNamed(op, options.name, [a, b], { type: resultType, meta: options.meta });
  }
  add(left, right, options) { return this.binop("add", left, right, options); }
  sub(left, right, options) { return this.binop("sub", left, right, options); }
  mul(left, right, options) { return this.binop("mul", left, right, options); }
  div(left, right, options) { return this.binop("div", left, right, options); }
  mod(left, right, options) { return this.binop("mod", left, right, options); }
  and(left, right, options) { return this.binop("and", left, right, options); }
  or(left, right, options) { return this.binop("or", left, right, options); }
  xor(left, right, options) { return this.binop("xor", left, right, options); }
  shl(left, right, options) { return this.binop("shl", left, right, options); }
  shr(left, right, options) { return this.binop("shr", left, right, options); }
  sar(left, right, options) { return this.binop("sar", left, right, options); }
  eq(left, right, options) { return this.binop("eq", left, right, options); }
  ne(left, right, options) { return this.binop("ne", left, right, options); }
  lt(left, right, options) { return this.binop("lt", left, right, options); }
  le(left, right, options) { return this.binop("le", left, right, options); }
  gt(left, right, options) { return this.binop("gt", left, right, options); }
  ge(left, right, options) { return this.binop("ge", left, right, options); }
  fadd(left, right, options = {}) { return this.binop("fadd", left, right, { type: "f64", ...options }); }
  fsub(left, right, options = {}) { return this.binop("fsub", left, right, { type: "f64", ...options }); }
  fmul(left, right, options = {}) { return this.binop("fmul", left, right, { type: "f64", ...options }); }
  fdiv(left, right, options = {}) { return this.binop("fdiv", left, right, { type: "f64", ...options }); }
  unop(op, value, options = {}) {
    const type = options.type ?? value?.type ?? "i32";
    return this.emitNamed(op, options.name, [asValue(value, type)], { type });
  }
  neg(value, options) { return this.unop("neg", value, options); }
  not(value, options) { return this.unop("not", value, options); }
  fneg(value, options = {}) { return this.unop("fneg", value, { type: "f64", ...options }); }
  copy(value, options = {}) {
    const type = options.type ?? value?.type ?? "i32";
    return this.emitNamed("copy", options.name, [asValue(value, type)], { type });
  }
  select(cond, whenTrue, whenFalse, options = {}) {
    const type = options.type ?? whenTrue?.type ?? "i32";
    return this.emitNamed("select", options.name, [
      asValue(cond, "i1"), asValue(whenTrue, type), asValue(whenFalse, type),
    ], { type });
  }
  cast(op, value, toType, options = {}) {
    return this.emitNamed(op, options.name, [asValue(value)], { type: toType });
  }
  zext(value, toType = "i32", options) { return this.cast("zext", value, toType, options); }
  sext(value, toType = "i32", options) { return this.cast("sext", value, toType, options); }
  trunc(value, toType = "i8", options) { return this.cast("trunc", value, toType, options); }
  sitofp(value, options) { return this.cast("sitofp", value, "f64", options); }
  fptosi(value, options) { return this.cast("fptosi", value, "i32", options); }
  alloca(allocType = "i32", options = {}) {
    const dest = options.name ?? this.fresh("ptr");
    const instruction = new Instruction("alloca", dest, [], {
      type: "ptr", allocType, allocSize: options.size ?? 1, meta: options.meta,
    });
    this.insertBlock.append(instruction);
    return varValue(dest, "ptr");
  }
  load(pointer, options = {}) {
    const type = options.type ?? "i32";
    return this.emitNamed("load", options.name, [asValue(pointer, "ptr")], { type, pure: false });
  }
  store(pointer, value, options = {}) {
    const type = options.type ?? value?.type ?? "i32";
    const instruction = new Instruction("store", null, [asValue(pointer, "ptr"), asValue(value, type)], { type: "void" });
    this.insertBlock.append(instruction);
    return instruction;
  }
  gep(pointer, index, options = {}) {
    const scale = options.scale ?? 1;
    const base = asValue(pointer, "ptr");
    const offset = scale === 1 ? asValue(index) : this.mul(asValue(index), constValue(scale));
    return this.emitNamed("add", options.name, [
      varValue(base.name, "i64"), offset,
    ], { type: "ptr" });
  }
  call(callee, args = [], options = {}) {
    const calleeFn = this.module.functionByName(callee);
    const type = options.type ?? calleeFn?.returnType ?? "i32";
    const values = args.map((arg, index) => asValue(arg, calleeFn?.params[index]?.type ?? arg?.type ?? "i32"));
    if (type === "void") {
      const instruction = new Instruction("call", null, values, { type, callee, pure: options.pure ?? calleeFn?.pure ?? false });
      this.insertBlock.append(instruction);
      return null;
    }
    return this.emitNamed("call", options.name, values, {
      type, callee, pure: options.pure ?? calleeFn?.pure ?? false, meta: options.meta,
    });
  }
  phi(type = "i32", incoming = [], options = {}) {
    const dest = options.name ?? this.fresh("phi");
    const instruction = new Instruction("phi", dest, [], {
      type,
      incoming: incoming.map((entry) => ({
        value: asValue(entry.value, type),
        block: typeof entry.block === "string" ? entry.block : entry.block.label,
      })),
    });
    this.insertBlock.prependPhi(instruction);
    return varValue(dest, type);
  }
  addPhiIncoming(phiValue, value, block) {
    const name = isVar(phiValue) ? phiValue.name : phiValue;
    for (const candidate of this.fn.blocks) {
      const instruction = candidate.instructions.find((i) => i.dest === name && i.op === "phi");
      if (instruction) {
        instruction.incoming.push({
          value: asValue(value, instruction.type),
          block: typeof block === "string" ? block : block.label,
        });
        return instruction;
      }
    }
    throw new Error(`phi %${name} not found`);
  }
  ret(value) {
    const terminator = value === undefined || value === null
      ? Terminator.ret(null)
      : Terminator.ret(asValue(value, this.fn.returnType));
    this.insertBlock.setTerminator(terminator);
    return terminator;
  }
  br(target) {
    const label = typeof target === "string" ? target : target.label;
    const terminator = Terminator.br(label);
    this.insertBlock.setTerminator(terminator);
    return terminator;
  }
  condbr(cond, trueTarget, falseTarget) {
    const terminator = Terminator.condbr(
      asValue(cond, "i1"),
      typeof trueTarget === "string" ? trueTarget : trueTarget.label,
      typeof falseTarget === "string" ? falseTarget : falseTarget.label,
    );
    this.insertBlock.setTerminator(terminator);
    return terminator;
  }
  switchOn(cond, cases, defaultTarget) {
    const terminator = Terminator.switchOn(
      asValue(cond),
      cases.map((c) => ({ value: c.value, target: typeof c.target === "string" ? c.target : c.target.label })),
      typeof defaultTarget === "string" ? defaultTarget : defaultTarget.label,
    );
    this.insertBlock.setTerminator(terminator);
    return terminator;
  }
  unreachable() {
    const terminator = Terminator.unreachable();
    this.insertBlock.setTerminator(terminator);
    return terminator;
  }
  ifThenElse(cond, buildThen, buildElse, options = {}) {
    const origin = this.insertBlock;
    const thenBlock = this.createBlock(options.thenLabel ?? this.fn.freshLabel("then"));
    const elseBlock = this.createBlock(options.elseLabel ?? this.fn.freshLabel("else"));
    const mergeBlock = this.createBlock(options.mergeLabel ?? this.fn.freshLabel("merge"));
    this.setInsertPoint(origin);
    this.condbr(cond, thenBlock, elseBlock);
    this.setInsertPoint(thenBlock);
    const thenValue = buildThen ? buildThen(this) : null;
    const thenEnd = this.insertBlock;
    if (!thenEnd.terminator) this.br(mergeBlock);
    this.setInsertPoint(elseBlock);
    const elseValue = buildElse ? buildElse(this) : null;
    const elseEnd = this.insertBlock;
    if (!elseEnd.terminator) this.br(mergeBlock);
    this.setInsertPoint(mergeBlock);
    let result = null;
    if (thenValue !== null && thenValue !== undefined && elseValue !== null && elseValue !== undefined) {
      result = this.phi(options.type ?? thenValue.type ?? "i32", [
        { value: asValue(thenValue), block: thenEnd.label },
        { value: asValue(elseValue), block: elseEnd.label },
      ], { name: options.name });
    }
    return { thenBlock, elseBlock, mergeBlock, result };
  }
  whileLoop(buildCondition, buildBody, options = {}) {
    const origin = this.insertBlock;
    const header = this.createBlock(options.headerLabel ?? this.fn.freshLabel("loop.header"));
    const body = this.createBlock(options.bodyLabel ?? this.fn.freshLabel("loop.body"));
    const exit = this.createBlock(options.exitLabel ?? this.fn.freshLabel("loop.exit"));
    this.setInsertPoint(origin);
    if (!origin.terminator) this.br(header);
    this.setInsertPoint(header);
    const cond = buildCondition(this, { header, body, exit, origin });
    if (!this.insertBlock.terminator) this.condbr(cond, body, exit);
    this.setInsertPoint(body);
    if (buildBody) buildBody(this, { header, body, exit, origin });
    if (!this.insertBlock.terminator) this.br(header);
    this.setInsertPoint(exit);
    return { header, body, exit };
  }
  countedLoop(start, endExclusive, buildBody, options = {}) {
    const counterPtr = this.alloca("i32", { name: options.counterName ?? this.fresh("i.ptr") });
    this.store(counterPtr, asValue(start));
    const originLabel = this.insertBlock.label;
    let headerPhi = null;
    const loop = this.whileLoop(
      (builder, blocks) => {
        const current = builder.load(counterPtr, { name: builder.fresh("i") });
        headerPhi = current;
        return builder.lt(current, asValue(endExclusive));
      },
      (builder) => {
        const current = builder.load(counterPtr, { name: builder.fresh("i.body") });
        if (buildBody) buildBody(builder, current);
        const next = builder.add(current, constValue(1));
        builder.store(counterPtr, next);
      },
      options,
    );
    return { ...loop, counterPtr, originLabel, headerPhi };
  }
  finish() {
    for (const block of this.fn.blocks) {
      if (!block.terminator) {
        block.setTerminator(this.fn.returnType === "void" ? Terminator.ret(null) : Terminator.ret(constValue(0, this.fn.returnType)));
      }
    }
    return this.fn;
  }
}
export function buildModule(name, define) {
  const builder = new ModuleBuilder(name);
  define(builder);
  return builder.build();
}
export function simpleFunction(module, name, params, returnType, build) {
  const builder = new FunctionBuilder(module, module.createFunction(name, params, returnType));
  builder.entryBlock("entry");
  build(builder, builder.params());
  builder.finish();
  return builder.fn;
}
