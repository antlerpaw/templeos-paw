import { DiagnosticBag, Codes } from "./diagnostics.mjs";
import { isCopyType, prune, typeToString } from "./types.mjs";
import { collectIdents } from "./parser.mjs";
const MUT_METHODS = new Set(["push", "pop", "insert", "remove", "clear"]);
let nextBindingId = 1;
export class Binding {
  constructor(name, options) {
    const opts = options || {};
    this.id = nextBindingId;
    nextBindingId += 1;
    this.name = name;
    this.mut = Boolean(opts.mut);
    this.type = opts.type || null;
    this.span = opts.span || null;
    this.moved = false;
    this.movedSpan = null;
    this.borrows = [];
    this.isRef = Boolean(opts.isRef);
    this.refMut = Boolean(opts.refMut);
    this.refTarget = opts.refTarget || null;
    this.isParam = Boolean(opts.isParam);
    this.scopeId = opts.scopeId || 0;
  }
  activeBorrows() {
    return this.borrows.filter((b) => b.active);
  }
  hasSharedBorrow() {
    return this.activeBorrows().some((b) => b.kind === "shared");
  }
  hasMutBorrow() {
    return this.activeBorrows().some((b) => b.kind === "mut");
  }
}
export class BorrowChecker {
  constructor(ast, checker, bag) {
    this.ast = ast;
    this.checker = checker;
    this.bag = bag || new DiagnosticBag();
    this.scopes = [];
    this.scopeCounter = 0;
    this.pendingBorrower = null;
    this.tempBorrows = [];
    this.currentFn = null;
    this.copyNames = checker ? checker.copyNames : new Set();
  }
  isCopy(type) {
    if (!type) {
      return true;
    }
    return isCopyType(type, this.copyNames);
  }
  check() {
    this.checkItems(this.ast.items);
    return { diagnostics: this.bag };
  }
  checkItems(items) {
    for (const item of items) {
      if (item.kind === "Mod") {
        this.checkItems(item.items);
        continue;
      }
      if (item.kind === "Fn") {
        this.checkFn(item, null);
        continue;
      }
      if (item.kind === "Impl") {
        for (const method of item.methods) {
          this.checkFn(method, item);
        }
        continue;
      }
      if (item.kind === "Trait") {
        for (const method of item.methods) {
          if (method.body) {
            this.checkFn(method, null);
          }
        }
      }
    }
  }
  pushScope() {
    this.scopeCounter += 1;
    const scope = { id: this.scopeCounter, vars: new Map() };
    this.scopes.push(scope);
    return scope;
  }
  popScope() {
    const scope = this.scopes.pop();
    if (!scope) {
      return;
    }
    const dyingIds = new Set();
    for (const binding of scope.vars.values()) {
      dyingIds.add(binding.id);
    }
    for (const outer of this.scopes) {
      for (const binding of outer.vars.values()) {
        for (const borrow of binding.borrows) {
          if (borrow.borrowerId !== null && dyingIds.has(borrow.borrowerId)) {
            borrow.active = false;
          }
        }
      }
    }
    for (const binding of scope.vars.values()) {
      for (const borrow of binding.borrows) {
        borrow.active = false;
      }
    }
  }
  define(name, options) {
    const scope = this.scopes[this.scopes.length - 1];
    const binding = new Binding(name, { ...options, scopeId: scope.id });
    scope.vars.set(name, binding);
    return binding;
  }
  lookup(name) {
    for (let i = this.scopes.length - 1; i >= 0; i -= 1) {
      if (this.scopes[i].vars.has(name)) {
        return this.scopes[i].vars.get(name);
      }
    }
    return null;
  }
  allBindings() {
    const out = [];
    for (const scope of this.scopes) {
      for (const binding of scope.vars.values()) {
        out.push(binding);
      }
    }
    return out;
  }
  snapshot() {
    const state = new Map();
    for (const binding of this.allBindings()) {
      state.set(binding.id, {
        moved: binding.moved,
        movedSpan: binding.movedSpan,
        borrowCount: binding.borrows.length,
        activeFlags: binding.borrows.map((b) => b.active),
      });
    }
    return state;
  }
  restore(state) {
    for (const binding of this.allBindings()) {
      const saved = state.get(binding.id);
      if (!saved) {
        continue;
      }
      binding.moved = saved.moved;
      binding.movedSpan = saved.movedSpan;
      binding.borrows.length = saved.borrowCount;
      for (let i = 0; i < saved.activeFlags.length; i += 1) {
        binding.borrows[i].active = saved.activeFlags[i];
      }
    }
  }
  mergeMoved(stateA, stateB) {
    for (const binding of this.allBindings()) {
      const a = stateA.get(binding.id);
      const b = stateB.get(binding.id);
      if (a && b) {
        binding.moved = a.moved || b.moved;
        binding.movedSpan = a.movedSpan || b.movedSpan;
      }
    }
  }
  captureMoved() {
    const state = new Map();
    for (const binding of this.allBindings()) {
      state.set(binding.id, { moved: binding.moved, movedSpan: binding.movedSpan });
    }
    return state;
  }
  checkFn(decl, impl) {
    if (!decl.body) {
      return;
    }
    const previousFn = this.currentFn;
    this.currentFn = decl;
    this.pushScope();
    const sig = decl.signature;
    for (let i = 0; i < decl.params.length; i += 1) {
      const param = decl.params[i];
      const type = sig ? sig.paramTypes[i] : param.resolvedType;
      const pruned = prune(type);
      const isRef = Boolean(param.selfRef) || (pruned && pruned.kind === "ref");
      const refMut = Boolean(param.selfMut) || (pruned && pruned.kind === "ref" && pruned.mut);
      if (param.pattern && param.pattern.kind !== "Binding") {
        this.definePattern(param.pattern, type);
      } else {
        this.define(param.name, {
          mut: param.mut || Boolean(param.selfMut),
          type,
          span: param.span,
          isRef,
          refMut,
          refTarget: null,
          isParam: true,
        });
      }
    }
    void impl;
    this.checkBlock(decl.body, true);
    this.popScope();
    this.currentFn = previousFn;
  }
  definePattern(pattern, type) {
    if (!pattern) {
      return [];
    }
    const defined = [];
    const walk = (pat) => {
      if (!pat) {
        return;
      }
      if (pat.kind === "Binding") {
        const patType = pat.ty || type;
        const pruned = prune(patType);
        const binding = this.define(pat.name, {
          mut: pat.mut,
          type: patType,
          span: pat.span,
          isRef: Boolean(pat.ref) || (pruned && pruned.kind === "ref"),
          refMut: pruned && pruned.kind === "ref" ? pruned.mut : false,
        });
        defined.push(binding);
        if (pat.sub) {
          walk(pat.sub);
        }
        return;
      }
      if (pat.kind === "EnumPat" || pat.kind === "TuplePat" || pat.kind === "ArrayPat") {
        for (const arg of pat.args || pat.items || []) {
          walk(arg);
        }
        return;
      }
      if (pat.kind === "StructPat") {
        for (const field of pat.fields) {
          walk(field.pattern);
        }
        return;
      }
      if (pat.kind === "RefPat") {
        walk(pat.inner);
        return;
      }
      if (pat.kind === "OrPat") {
        if (pat.alternatives.length > 0) {
          walk(pat.alternatives[0]);
        }
      }
    };
    walk(pattern);
    return defined;
  }
  expireBorrows(remainingNodes) {
    const used = new Set();
    for (const node of remainingNodes) {
      if (node) {
        collectIdents(node, used);
      }
    }
    for (const binding of this.allBindings()) {
      for (const borrow of binding.borrows) {
        if (!borrow.active) {
          continue;
        }
        if (borrow.borrowerName && !used.has(borrow.borrowerName)) {
          borrow.active = false;
        }
      }
    }
  }
  releaseTempBorrowsSince(mark) {
    for (let i = mark; i < this.tempBorrows.length; i += 1) {
      this.tempBorrows[i].active = false;
    }
    this.tempBorrows.length = mark;
  }
  checkBlock(block, isFnBody) {
    this.pushScope();
    const stmts = block.stmts;
    for (let i = 0; i < stmts.length; i += 1) {
      const remaining = stmts.slice(i);
      if (block.expr) {
        remaining.push(block.expr);
      }
      this.expireBorrows(remaining);
      const tempMark = this.tempBorrows.length;
      this.checkStmt(stmts[i]);
      this.releaseTempBorrowsSince(tempMark);
    }
    if (block.expr) {
      this.expireBorrows([block.expr]);
      const tempMark = this.tempBorrows.length;
      if (isFnBody) {
        this.checkReturnValue(block.expr);
      } else {
        this.checkExpr(block.expr, "move");
      }
      this.releaseTempBorrowsSince(tempMark);
    }
    this.popScope();
  }
  checkStmt(stmt) {
    if (stmt.kind === "Let") {
      let borrowerBinding = null;
      if (stmt.pattern.kind === "Binding") {
        const initType = stmt.init ? stmt.init.ty : stmt.ty;
        const pruned = prune(initType);
        borrowerBinding = this.define(stmt.pattern.name, {
          mut: stmt.pattern.mut,
          type: initType,
          span: stmt.pattern.span,
          isRef: pruned && pruned.kind === "ref",
          refMut: pruned && pruned.kind === "ref" ? pruned.mut : false,
        });
      }
      if (stmt.init) {
        const previousPending = this.pendingBorrower;
        this.pendingBorrower = borrowerBinding;
        this.checkExpr(stmt.init, "move");
        this.pendingBorrower = previousPending;
        if (borrowerBinding) {
          this.recordRefProvenance(borrowerBinding, stmt.init);
        }
      }
      if (stmt.pattern.kind !== "Binding") {
        const initType = stmt.init ? stmt.init.ty : stmt.ty;
        this.definePattern(stmt.pattern, initType);
        if (stmt.init) {
          this.moveScrutineeIfNeeded(stmt.init, stmt.pattern);
        }
      }
      return;
    }
    if (stmt.kind === "ExprStmt") {
      this.checkExpr(stmt.expr, "copy");
      return;
    }
    if (stmt.kind === "ItemStmt") {
      if (stmt.item.kind === "Fn") {
        this.checkFn(stmt.item, null);
      }
    }
  }
  recordRefProvenance(binding, init) {
    if (!binding.isRef) {
      return;
    }
    if (init.kind === "Ref") {
      const root = this.placeRoot(init.expr);
      if (root) {
        binding.refTarget = root.name;
        binding.refMut = init.mut;
      }
      return;
    }
    if (init.kind === "Ident") {
      const source = this.lookup(init.name);
      if (source && source.isRef) {
        binding.refTarget = source.refTarget;
        binding.refMut = source.refMut;
        if (source.refTarget) {
          const target = this.lookup(source.refTarget);
          if (target) {
            this.addBorrow(target, binding.refMut ? "mut" : "shared", binding, init.span, true);
          }
        }
      }
      return;
    }
    if (init.kind === "Call" || init.kind === "MethodCall") {
      const args = init.args || [];
      for (const arg of args) {
        if (arg.kind === "Ref") {
          const root = this.placeRoot(arg.expr);
          if (root) {
            binding.refTarget = root.name;
            binding.refMut = arg.mut;
            this.addBorrow(root, arg.mut ? "mut" : "shared", binding, arg.span, true);
          }
        } else if (arg.kind === "Ident") {
          const source = this.lookup(arg.name);
          if (source && source.isRef && source.refTarget) {
            binding.refTarget = source.refTarget;
            binding.refMut = source.refMut;
            const target = this.lookup(source.refTarget);
            if (target) {
              this.addBorrow(target, binding.refMut ? "mut" : "shared", binding, arg.span, true);
            }
          }
        }
      }
      if (init.kind === "MethodCall" && init.obj.kind === "Ident") {
        const source = this.lookup(init.obj.name);
        if (source) {
          binding.refTarget = source.isRef ? source.refTarget : source.name;
        }
      }
    }
  }
  moveScrutineeIfNeeded(scrutinee, pattern) {
    if (!patternHasBinding(pattern)) {
      return;
    }
    if (scrutinee.kind === "Ident") {
      const binding = this.lookup(scrutinee.name);
      if (binding && !this.isCopy(binding.type)) {
        this.markMoved(binding, scrutinee.span);
      }
    }
  }
  placeRoot(expr) {
    let current = expr;
    while (current) {
      if (current.kind === "Ident") {
        return this.lookup(current.name);
      }
      if (current.kind === "Field" || current.kind === "Index" || current.kind === "TupleIndex") {
        current = current.obj;
        continue;
      }
      if (current.kind === "Deref") {
        current = current.expr;
        continue;
      }
      return null;
    }
    return null;
  }
  placeRootName(expr) {
    let current = expr;
    while (current) {
      if (current.kind === "Ident") {
        return current.name;
      }
      if (current.kind === "Field" || current.kind === "Index" || current.kind === "TupleIndex") {
        current = current.obj;
        continue;
      }
      if (current.kind === "Deref") {
        current = current.expr;
        continue;
      }
      return null;
    }
    return null;
  }
  isThroughDeref(expr) {
    let current = expr;
    while (current) {
      if (current.kind === "Deref") {
        return true;
      }
      if (current.kind === "Field" || current.kind === "Index" || current.kind === "TupleIndex") {
        current = current.obj;
        continue;
      }
      return false;
    }
    return false;
  }
  errorUseAfterMove(binding, span) {
    const diag = this.bag.error(
      Codes.UseAfterMove,
      "use of moved value: `" + binding.name + "`",
      span,
    );
    if (binding.movedSpan) {
      diag.label(binding.movedSpan, "value moved here");
    }
    diag.note("move occurs because `" + binding.name + "` has type `" + typeToString(binding.type) + "`, which does not implement the `Copy` trait");
    return diag;
  }
  checkNotMoved(binding, span) {
    if (binding && binding.moved) {
      this.errorUseAfterMove(binding, span);
      return false;
    }
    return true;
  }
  markMoved(binding, span) {
    if (binding.hasSharedBorrow() || binding.hasMutBorrow()) {
      const diag = this.bag.error(
        Codes.MoveWhileBorrowed,
        "cannot move out of `" + binding.name + "` because it is borrowed",
        span,
      );
      const borrow = binding.activeBorrows()[0];
      if (borrow) {
        diag.label(borrow.span, "borrow of `" + binding.name + "` occurs here");
      }
      return false;
    }
    binding.moved = true;
    binding.movedSpan = span;
    return true;
  }
  addBorrow(target, kind, borrower, span, skipConflictCheck) {
    if (!skipConflictCheck) {
      const conflict = this.checkBorrowConflict(target, kind, span);
      if (conflict) {
        return null;
      }
    }
    const borrow = {
      kind,
      borrowerId: borrower ? borrower.id : null,
      borrowerName: borrower ? borrower.name : null,
      span,
      active: true,
    };
    target.borrows.push(borrow);
    if (!borrower) {
      this.tempBorrows.push(borrow);
    }
    return borrow;
  }
  checkBorrowConflict(target, kind, span) {
    const active = target.activeBorrows();
    if (kind === "mut") {
      const shared = active.find((b) => b.kind === "shared");
      if (shared) {
        const diag = this.bag.error(
          Codes.BorrowConflictMut,
          "cannot borrow `" + target.name + "` as mutable because it is also borrowed as immutable",
          span,
        );
        diag.label(shared.span, "immutable borrow occurs here");
        return diag;
      }
      const mutBorrow = active.find((b) => b.kind === "mut");
      if (mutBorrow) {
        const diag = this.bag.error(
          Codes.BorrowConflictMut,
          "cannot borrow `" + target.name + "` as mutable more than once at a time",
          span,
        );
        diag.label(mutBorrow.span, "first mutable borrow occurs here");
        return diag;
      }
    }
    if (kind === "shared") {
      const mutBorrow = active.find((b) => b.kind === "mut");
      if (mutBorrow) {
        const diag = this.bag.error(
          Codes.BorrowConflictShared,
          "cannot borrow `" + target.name + "` as immutable because it is also borrowed as mutable",
          span,
        );
        diag.label(mutBorrow.span, "mutable borrow occurs here");
        return diag;
      }
    }
    return null;
  }
  checkReturnValue(expr) {
    if (expr.kind === "Ref") {
      const root = this.placeRoot(expr.expr);
      if (root && !root.isParam) {
        const diag = this.bag.error(
          Codes.DanglingRef,
          "cannot return reference to local variable `" + root.name + "`",
          expr.span,
        );
        diag.note("returns a reference to data owned by the current function");
      }
      this.checkExpr(expr, "copy");
      return;
    }
    if (expr.kind === "Ident") {
      const binding = this.lookup(expr.name);
      if (binding && binding.isRef && binding.refTarget) {
        const target = this.lookup(binding.refTarget);
        if (target && !target.isParam) {
          const diag = this.bag.error(
            Codes.DanglingRef,
            "cannot return reference to local variable `" + binding.refTarget + "`",
            expr.span,
          );
          diag.note("returns a reference to data owned by the current function");
        }
      }
    }
    this.checkExpr(expr, "move");
  }
  checkExpr(expr, context) {
    if (!expr) {
      return;
    }
    switch (expr.kind) {
      case "Int":
      case "Float":
      case "Bool":
      case "String":
      case "Char":
      case "Unit": {
        return;
      }
      case "Ident": {
        this.checkIdentUse(expr, context);
        return;
      }
      case "Path": {
        return;
      }
      case "Binary": {
        if (expr.op === "&&" || expr.op === "||") {
          this.checkExpr(expr.left, "copy");
          const before = this.snapshot();
          this.checkExpr(expr.right, "copy");
          const afterRight = this.captureMoved();
          this.restore(before);
          this.mergeMoved(this.captureMoved(), afterRight);
          return;
        }
        this.checkExpr(expr.left, "copy");
        this.checkExpr(expr.right, "copy");
        return;
      }
      case "Unary": {
        this.checkExpr(expr.expr, "copy");
        return;
      }
      case "Deref": {
        this.checkExpr(expr.expr, "copy");
        return;
      }
      case "Ref": {
        this.checkRef(expr);
        return;
      }
      case "Call": {
        this.checkCall(expr);
        return;
      }
      case "MethodCall": {
        this.checkMethodCall(expr);
        return;
      }
      case "Field":
      case "TupleIndex": {
        this.checkPlaceRead(expr, context);
        return;
      }
      case "Index": {
        this.checkPlaceRead(expr.obj, "copy");
        this.checkExpr(expr.index, "copy");
        return;
      }
      case "StructLit": {
        for (const field of expr.fields) {
          this.checkExpr(field.value, "move");
        }
        if (expr.rest) {
          this.checkExpr(expr.rest, "copy");
        }
        return;
      }
      case "ArrayLit": {
        for (const item of expr.items) {
          this.checkExpr(item, "move");
        }
        if (expr.repeat) {
          this.checkExpr(expr.repeat, "copy");
        }
        return;
      }
      case "TupleLit": {
        for (const item of expr.items) {
          this.checkExpr(item, "move");
        }
        return;
      }
      case "If": {
        this.checkExpr(expr.cond, "copy");
        const before = this.snapshot();
        this.checkBlock(expr.thenBlock, false);
        const afterThen = this.captureMoved();
        this.restore(before);
        if (expr.elseBlock) {
          this.checkBlock(expr.elseBlock, false);
          const afterElse = this.captureMoved();
          this.mergeMoved(afterThen, afterElse);
        } else {
          this.mergeMoved(afterThen, this.captureMoved());
        }
        return;
      }
      case "IfLet": {
        this.checkExpr(expr.scrutinee, "copy");
        const before = this.snapshot();
        this.pushScope();
        this.definePattern(expr.pattern, expr.scrutinee.ty);
        this.moveScrutineeIfNeeded(expr.scrutinee, expr.pattern);
        this.checkBlockInner(expr.thenBlock);
        this.popScope();
        const afterThen = this.captureMoved();
        this.restore(before);
        if (expr.elseBlock) {
          this.checkBlock(expr.elseBlock, false);
          const afterElse = this.captureMoved();
          this.mergeMoved(afterThen, afterElse);
        } else {
          this.mergeMoved(afterThen, this.captureMoved());
        }
        return;
      }
      case "Match": {
        this.checkMatch(expr);
        return;
      }
      case "While": {
        this.checkExpr(expr.cond, "copy");
        this.checkLoopBody(expr.body);
        return;
      }
      case "WhileLet": {
        this.checkExpr(expr.scrutinee, "copy");
        this.pushScope();
        this.definePattern(expr.pattern, expr.scrutinee.ty);
        this.checkLoopBody(expr.body);
        this.popScope();
        return;
      }
      case "Loop": {
        this.checkLoopBody(expr.body);
        return;
      }
      case "For": {
        this.checkExpr(expr.iter, "move");
        this.pushScope();
        this.definePattern(expr.pattern, null);
        this.checkLoopBody(expr.body);
        this.popScope();
        return;
      }
      case "BlockExpr": {
        this.checkBlock(expr.block, false);
        return;
      }
      case "Closure": {
        this.checkClosure(expr);
        return;
      }
      case "Assign": {
        this.checkAssign(expr);
        return;
      }
      case "Return": {
        if (expr.value) {
          this.checkReturnValue(expr.value);
        }
        return;
      }
      case "Break": {
        if (expr.value) {
          this.checkExpr(expr.value, "move");
        }
        return;
      }
      case "Continue": {
        return;
      }
      case "Range": {
        if (expr.start) {
          this.checkExpr(expr.start, "copy");
        }
        if (expr.end) {
          this.checkExpr(expr.end, "copy");
        }
        return;
      }
      case "Try": {
        this.checkExpr(expr.expr, "move");
        return;
      }
      case "Cast": {
        this.checkExpr(expr.expr, "copy");
        return;
      }
      case "MacroCall": {
        for (const arg of expr.args) {
          this.checkExpr(arg, "copy");
        }
        return;
      }
      default: {
        return;
      }
    }
  }
  checkBlockInner(block) {
    const stmts = block.stmts;
    for (let i = 0; i < stmts.length; i += 1) {
      const remaining = stmts.slice(i);
      if (block.expr) {
        remaining.push(block.expr);
      }
      this.expireBorrows(remaining);
      this.checkStmt(stmts[i]);
    }
    if (block.expr) {
      this.checkExpr(block.expr, "move");
    }
  }
  checkLoopBody(body) {
    const before = this.snapshot();
    this.checkBlock(body, false);
    const afterFirst = this.captureMoved();
    this.restore(before);
    this.checkBlock(body, false);
    const afterSecond = this.captureMoved();
    this.mergeMoved(afterFirst, afterSecond);
  }
  checkMatch(expr) {
    this.checkExpr(expr.scrutinee, "copy");
    const before = this.snapshot();
    let merged = null;
    for (const arm of expr.arms) {
      this.restore(before);
      this.pushScope();
      this.definePattern(arm.pattern, expr.scrutinee.ty);
      this.moveScrutineeIfNeeded(expr.scrutinee, arm.pattern);
      if (arm.guard) {
        this.checkExpr(arm.guard, "copy");
      }
      this.checkExpr(arm.body, "move");
      this.popScope();
      const after = this.captureMoved();
      if (merged === null) {
        merged = after;
      } else {
        for (const [id, state] of after.entries()) {
          const existing = merged.get(id);
          if (existing) {
            existing.moved = existing.moved || state.moved;
            existing.movedSpan = existing.movedSpan || state.movedSpan;
          }
        }
      }
    }
    this.restore(before);
    if (merged) {
      for (const binding of this.allBindings()) {
        const state = merged.get(binding.id);
        if (state) {
          binding.moved = state.moved;
          binding.movedSpan = state.movedSpan;
        }
      }
    }
  }
  checkIdentUse(expr, context) {
    const binding = this.lookup(expr.name);
    if (!binding) {
      return;
    }
    if (!this.checkNotMoved(binding, expr.span)) {
      return;
    }
    if (context === "move" && !this.isCopy(binding.type)) {
      this.markMoved(binding, expr.span);
      return;
    }
    if (binding.hasMutBorrow()) {
      const borrow = binding.activeBorrows().find((b) => b.kind === "mut");
      if (borrow && borrow.borrowerName !== expr.name) {
        const diag = this.bag.error(
          Codes.BorrowConflictShared,
          "cannot use `" + binding.name + "` because it was mutably borrowed",
          expr.span,
        );
        diag.label(borrow.span, "mutable borrow occurs here");
      }
    }
  }
  checkPlaceRead(expr, context) {
    const root = this.placeRoot(expr);
    if (root) {
      this.checkNotMoved(root, expr.span);
      if (root.hasMutBorrow() && !this.isThroughDeref(expr)) {
        const borrow = root.activeBorrows().find((b) => b.kind === "mut");
        if (borrow) {
          const diag = this.bag.error(
            Codes.BorrowConflictShared,
            "cannot use `" + root.name + "` because it was mutably borrowed",
            expr.span,
          );
          diag.label(borrow.span, "mutable borrow occurs here");
        }
      }
    }
    if (expr.kind === "Field" || expr.kind === "TupleIndex") {
      if (expr.obj.kind !== "Ident") {
        this.checkExpr(expr.obj, "copy");
      }
    }
    void context;
  }
  checkRef(expr) {
    const inner = expr.expr;
    if (inner.kind === "Ident" || inner.kind === "Field" || inner.kind === "Index" || inner.kind === "Deref" || inner.kind === "TupleIndex") {
      const root = this.placeRoot(inner);
      if (root) {
        this.checkNotMoved(root, inner.span);
        const throughRef = this.isThroughDeref(inner);
        if (expr.mut && !throughRef && !root.mut && !root.isRef) {
          const diag = this.bag.error(
            Codes.MutateThroughShared,
            "cannot borrow `" + root.name + "` as mutable, as it is not declared as mutable",
            expr.span,
          );
          diag.withHelp("consider changing this to be mutable: `let mut " + root.name + "`");
        }
        if (expr.mut && root.isRef && !root.refMut && throughRef) {
          this.bag.error(
            Codes.MutateThroughShared,
            "cannot borrow `" + root.name + "` as mutable, as it is behind a `&` reference",
            expr.span,
          );
        }
        const targetBinding = throughRef && root.refTarget ? this.lookup(root.refTarget) || root : root;
        const borrower = this.pendingBorrower;
        this.addBorrow(targetBinding, expr.mut ? "mut" : "shared", borrower, expr.span, false);
        return;
      }
    }
    this.checkExpr(inner, "copy");
  }
  checkCall(expr) {
    const tempMark = this.tempBorrows.length;
    if (expr.callee.kind !== "Ident" && expr.callee.kind !== "Path") {
      this.checkExpr(expr.callee, "copy");
    }
    for (const arg of expr.args) {
      this.checkExpr(arg, "move");
    }
    if (!this.pendingBorrower) {
      this.releaseTempBorrowsSince(tempMark);
    }
  }
  methodSelfKind(expr) {
    if (expr.builtinMethod) {
      if (MUT_METHODS.has(expr.builtinMethod)) {
        return "mutRef";
      }
      if (expr.builtinMethod === "clone" || expr.builtinMethod === "unwrap") {
        return "sharedRef";
      }
      return "sharedRef";
    }
    if (expr.resolvedMethod && this.checker) {
      const typeName = expr.obj.ty ? undefined : undefined;
      void typeName;
      for (const table of this.checker.methods.values()) {
        const info = table.get(expr.resolvedMethod);
        if (info) {
          const first = info.decl.params[0];
          if (first && first.isSelf) {
            if (first.selfRef) {
              return first.selfMut ? "mutRef" : "sharedRef";
            }
            return "byValue";
          }
          return "sharedRef";
        }
      }
    }
    return "sharedRef";
  }
  checkMethodCall(expr) {
    const tempMark = this.tempBorrows.length;
    const selfKind = this.methodSelfKind(expr);
    const root = this.placeRoot(expr.obj);
    if (root) {
      this.checkNotMoved(root, expr.obj.span);
      const throughRef = this.isThroughDeref(expr.obj) || root.isRef;
      if (selfKind === "mutRef") {
        if (!throughRef && !root.mut) {
          const diag = this.bag.error(
            Codes.MutateThroughShared,
            "cannot borrow `" + root.name + "` as mutable, as it is not declared as mutable",
            expr.span,
          );
          diag.withHelp("consider changing this to be mutable: `let mut " + root.name + "`");
        }
        if (root.isRef && !root.refMut) {
          this.bag.error(
            Codes.MutateThroughShared,
            "cannot borrow `" + root.name + "` as mutable, as it is behind a `&` reference",
            expr.span,
          );
        }
        const target = root.refTarget ? this.lookup(root.refTarget) || root : root;
        if (!root.isRef) {
          this.checkBorrowConflict(target, "mut", expr.span);
        }
      } else if (selfKind === "sharedRef") {
        if (!root.isRef) {
          this.checkBorrowConflict(root, "shared", expr.span);
        }
      } else if (selfKind === "byValue") {
        if (!this.isCopy(root.type) && !root.isRef) {
          this.markMoved(root, expr.obj.span);
        }
      }
    } else {
      this.checkExpr(expr.obj, "copy");
    }
    for (const arg of expr.args) {
      this.checkExpr(arg, "move");
    }
    if (!this.pendingBorrower) {
      this.releaseTempBorrowsSince(tempMark);
    }
  }
  checkClosure(expr) {
    const definedInside = new Set();
    for (const param of expr.params) {
      collectPatternNames(param.pattern, definedInside);
      definedInside.add(param.name);
    }
    const used = collectIdents(expr.body);
    const captures = [];
    for (const name of used) {
      if (definedInside.has(name)) {
        continue;
      }
      const binding = this.lookup(name);
      if (binding) {
        captures.push(binding);
      }
    }
    for (const binding of captures) {
      this.checkNotMoved(binding, expr.span);
      if (expr.move && !this.isCopy(binding.type) && !binding.isRef) {
        this.markMoved(binding, expr.span);
      } else if (this.pendingBorrower) {
        this.addBorrow(binding, "shared", this.pendingBorrower, expr.span, false);
      }
    }
    this.pushScope();
    for (const binding of captures) {
      this.define(binding.name, {
        mut: binding.mut,
        type: binding.type,
        span: binding.span,
        isRef: binding.isRef,
        refMut: binding.refMut,
      });
    }
    for (const param of expr.params) {
      if (param.pattern && param.pattern.kind !== "Binding") {
        this.definePattern(param.pattern, param.resolvedType);
      } else {
        this.define(param.name, {
          mut: param.mut,
          type: param.resolvedType,
          span: param.span,
        });
      }
    }
    this.checkBlockInner(expr.body);
    this.popScope();
  }
  checkAssign(expr) {
    const target = expr.target;
    const root = this.placeRoot(target);
    const throughDeref = this.isThroughDeref(target);
    if (root) {
      if (throughDeref) {
        if (root.isRef && !root.refMut) {
          this.bag.error(
            Codes.MutateThroughShared,
            "cannot assign to `" + root.name + "`, which is behind a `&` reference",
            target.span,
          );
        }
        if (!root.isRef && prune(target.ty) && target.kind === "Deref") {
          void 0;
        }
      } else if (target.kind === "Ident") {
        if (!root.mut) {
          const diag = this.bag.error(
            Codes.AssignImmutable,
            "cannot assign twice to immutable variable `" + root.name + "`",
            target.span,
          );
          diag.withHelp("consider making this binding mutable: `let mut " + root.name + "`");
        }
        if (root.hasSharedBorrow() || root.hasMutBorrow()) {
          const borrow = root.activeBorrows()[0];
          const diag = this.bag.error(
            Codes.AssignWhileBorrowed,
            "cannot assign to `" + root.name + "` because it is borrowed",
            target.span,
          );
          if (borrow) {
            diag.label(borrow.span, "borrow of `" + root.name + "` occurs here");
          }
        }
      } else {
        if (root.isRef && !root.refMut) {
          this.bag.error(
            Codes.MutateThroughShared,
            "cannot assign to field of `" + root.name + "`, which is behind a `&` reference",
            target.span,
          );
        } else if (!root.isRef && !root.mut) {
          const diag = this.bag.error(
            Codes.AssignImmutable,
            "cannot assign to field of immutable variable `" + root.name + "`",
            target.span,
          );
          diag.withHelp("consider making this binding mutable: `let mut " + root.name + "`");
        }
        if (!root.isRef && (root.hasSharedBorrow() || root.hasMutBorrow())) {
          const borrow = root.activeBorrows()[0];
          const diag = this.bag.error(
            Codes.AssignWhileBorrowed,
            "cannot assign to `" + root.name + "` because it is borrowed",
            target.span,
          );
          if (borrow) {
            diag.label(borrow.span, "borrow of `" + root.name + "` occurs here");
          }
        }
      }
    } else {
      this.checkExpr(target, "copy");
    }
    if (expr.op !== "=" && target.kind === "Ident" && root) {
      this.checkNotMoved(root, target.span);
    }
    this.checkExpr(expr.value, "move");
    if (root && target.kind === "Ident" && expr.op === "=") {
      root.moved = false;
      root.movedSpan = null;
      if (root.isRef) {
        this.recordRefProvenance(root, expr.value);
      }
    }
  }
}
export function patternHasBinding(pattern) {
  if (!pattern) {
    return false;
  }
  if (pattern.kind === "Binding") {
    return !pattern.ref;
  }
  if (pattern.kind === "EnumPat" || pattern.kind === "TuplePat" || pattern.kind === "ArrayPat") {
    return (pattern.args || pattern.items || []).some((p) => patternHasBinding(p));
  }
  if (pattern.kind === "StructPat") {
    return pattern.fields.some((f) => patternHasBinding(f.pattern));
  }
  if (pattern.kind === "OrPat") {
    return pattern.alternatives.some((p) => patternHasBinding(p));
  }
  return false;
}
export function collectPatternNames(pattern, out) {
  const acc = out || new Set();
  if (!pattern) {
    return acc;
  }
  if (pattern.kind === "Binding") {
    acc.add(pattern.name);
    if (pattern.sub) {
      collectPatternNames(pattern.sub, acc);
    }
  }
  if (pattern.kind === "EnumPat" || pattern.kind === "TuplePat" || pattern.kind === "ArrayPat") {
    for (const arg of pattern.args || pattern.items || []) {
      collectPatternNames(arg, acc);
    }
  }
  if (pattern.kind === "StructPat") {
    for (const field of pattern.fields) {
      collectPatternNames(field.pattern, acc);
    }
  }
  if (pattern.kind === "RefPat") {
    collectPatternNames(pattern.inner, acc);
  }
  if (pattern.kind === "OrPat") {
    for (const alt of pattern.alternatives) {
      collectPatternNames(alt, acc);
    }
  }
  return acc;
}
export function borrowCheck(ast, checker, bag) {
  const borrowChecker = new BorrowChecker(ast, checker, bag);
  const result = borrowChecker.check();
  result.borrowChecker = borrowChecker;
  return result;
}
