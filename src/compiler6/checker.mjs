import { ErrorBag, TypeCheckError } from "./errors.mjs";
import {
  KType, T, channelType, commonOf, commonType, deferredType, elementType,
  flowType, fromTypeRef, functionType, isAssignable, isKnownTypeName,
  isNumeric, listType, mapType, numericResult, registerSubtype, setType,
} from "./types.mjs";
import { GLOBAL_NAMES } from "./stdlib.mjs";

class Scope {
  constructor(parent = null) {
    this.parent = parent;
    this.vars = new Map();
  }
  define(name, type, mutable = false, kind = "local") {
    this.vars.set(name, { type, mutable, kind });
  }
  lookup(name) {
    let scope = this;
    while (scope) {
      if (scope.vars.has(name)) return scope.vars.get(name);
      scope = scope.parent;
    }
    return null;
  }
  child() { return new Scope(this); }
}

const SUSPEND_MEMBERS = new Set([
  "await", "join", "cancelAndJoin", "send", "receive", "receiveCatching",
  "collect", "lock", "withLock", "acquire", "withPermit", "consumeEach",
  "emit", "emitAll", "first", "toList", "count", "fold", "reduce",
]);

const STRING_MEMBERS = new Set([
  "length", "lastIndex", "indices", "uppercase", "lowercase", "trim",
  "trimStart", "trimEnd", "trimIndent", "isEmpty", "isNotEmpty", "isBlank",
  "isNotBlank", "contains", "startsWith", "endsWith", "indexOf",
  "lastIndexOf", "substring", "replace", "replaceFirst", "split", "lines",
  "reversed", "repeat", "padStart", "padEnd", "first", "last",
  "firstOrNull", "lastOrNull", "get", "toInt", "toIntOrNull", "toLong",
  "toLongOrNull", "toDouble", "toDoubleOrNull", "toBoolean",
  "toBooleanStrict", "toList", "toCharArray", "map", "filter", "forEach",
  "any", "all", "count", "removePrefix", "removeSuffix", "substringBefore",
  "substringAfter", "substringBeforeLast", "substringAfterLast", "take",
  "drop", "takeLast", "dropLast", "chunked", "format", "compareTo", "plus",
  "ifEmpty", "ifBlank", "toString", "hashCode", "equals",
  "let", "also", "run", "apply", "takeIf", "takeUnless",
]);

const NUMBER_MEMBERS = new Set([
  "toInt", "toLong", "toDouble", "toFloat", "toChar", "toString",
  "compareTo", "inc", "dec", "rangeTo", "downTo", "until", "coerceAtLeast",
  "coerceAtMost", "coerceIn", "isNaN", "isInfinite", "isFinite",
  "absoluteValue", "sign", "roundToInt", "roundToLong", "pow", "plus",
  "minus", "times", "div", "rem", "hashCode", "equals",
  "let", "also", "run", "apply", "takeIf", "takeUnless",
]);

const COLLECTION_MEMBERS = new Set([
  "size", "lastIndex", "indices", "isEmpty", "isNotEmpty", "contains",
  "containsAll", "indexOf", "lastIndexOf", "first", "firstOrNull", "last",
  "lastOrNull", "single", "singleOrNull", "map", "mapIndexed", "mapNotNull",
  "filter", "filterNot", "filterNotNull", "forEach", "forEachIndexed",
  "onEach", "fold", "foldIndexed", "reduce", "reduceOrNull", "any", "all",
  "none", "count", "find", "findLast", "sum", "sumOf", "average", "min",
  "minOrNull", "max", "maxOrNull", "minBy", "minByOrNull", "maxBy",
  "maxByOrNull", "sorted", "sortedDescending", "sortedBy",
  "sortedByDescending", "reversed", "distinct", "distinctBy", "take",
  "drop", "takeWhile", "dropWhile", "flatMap", "flatten", "groupBy",
  "associate", "associateBy", "associateWith", "partition", "zip",
  "chunked", "windowed", "joinToString", "toList", "toMutableList",
  "toSet", "toMutableSet", "toMap", "asFlow", "awaitAll", "joinAll",
  "get", "getOrNull", "getOrElse", "subList", "add", "addAll", "remove",
  "removeAt", "removeAll", "retainAll", "clear", "set", "sort",
  "sortDescending", "sortBy", "reverse", "shuffled", "plus", "minus",
  "union", "intersect", "subtract", "toString", "hashCode", "equals",
  "let", "also", "run", "apply", "takeIf", "takeUnless",
]);

const MAP_MEMBERS = new Set([
  "size", "keys", "values", "entries", "get", "getValue", "getOrDefault",
  "getOrElse", "getOrPut", "containsKey", "containsValue", "isEmpty",
  "isNotEmpty", "put", "putAll", "remove", "clear", "forEach", "map",
  "mapKeys", "mapValues", "filter", "filterKeys", "filterValues", "any",
  "all", "count", "plus", "minus", "toMap", "toMutableMap", "toList",
  "toString", "hashCode", "equals", "let", "also", "run", "apply",
  "takeIf", "takeUnless",
]);

const FLOW_MEMBERS = new Set([
  "collect", "map", "filter", "filterNot", "onEach", "onStart",
  "onCompletion", "transform", "take", "drop", "distinctUntilChanged",
  "catch", "flowOn", "toList", "toSet", "first", "firstOrNull", "single",
  "count", "fold", "reduce", "launchIn", "value", "tryEmit", "emit",
  "update", "compareAndSet", "toString", "hashCode", "equals",
  "let", "also", "run", "apply", "takeIf", "takeUnless",
]);

const CHANNEL_MEMBERS = new Set([
  "send", "trySend", "receive", "tryReceive", "receiveCatching", "close",
  "cancel", "consumeEach", "receiveAsFlow", "consumeAsFlow",
  "isClosedForSend", "isClosedForReceive", "isEmpty", "toString",
  "hashCode", "equals", "let", "also", "run", "apply", "takeIf", "takeUnless",
]);

const JOB_MEMBERS = new Set([
  "cancel", "join", "start", "cancelAndJoin", "invokeOnCompletion", "await",
  "getCompletionExceptionOrNull", "isActive", "isCompleted", "isCancelled",
  "isCompletedExceptionally", "toString", "hashCode", "equals",
  "let", "also", "run", "apply", "takeIf", "takeUnless",
]);

const SCOPE_MEMBERS = new Set([
  "launch", "async", "produce", "cancel", "ensureActive", "isActive",
  "coroutineContext", "toString", "hashCode", "equals",
  "let", "also", "run", "apply", "takeIf", "takeUnless",
]);

export class TypeChecker {
  constructor(program, options = {}) {
    this.program = program;
    this.options = options;
    this.errors = new ErrorBag();
    this.classes = new Map();
    this.functions = new Map();
    this.extensions = new Map();
    this.extensionProperties = new Map();
    this.topProperties = new Map();
    this.aliases = new Map();
    this.globalScope = new Scope(null);
  }

  error(message, node) {
    this.errors.add(new TypeCheckError(message, node ? node.pos : null));
    return T.Any;
  }

  check() {
    this.collectDeclarations();
    const ctx = this.baseContext();
    for (const item of this.program.items) {
      if (item.kind === "FunDecl") this.checkFunction(item, ctx);
      else if (item.kind === "ClassDecl" || item.kind === "InterfaceDecl" || item.kind === "ObjectDecl") {
        this.checkClass(item, ctx);
      } else if (item.kind === "PropertyDecl") {
        this.checkTopProperty(item, ctx);
      } else if (item.kind === "TypeAliasDecl") {
        this.validateTypeRef(item.target, item);
      } else if (!item.isDeclaration) {
        this.checkStatement(item, this.globalScope, ctx);
      }
    }
    return this.errors.errors;
  }

  baseContext() {
    return {
      suspendAllowed: false,
      inScope: false,
      inLoop: 0,
      returnType: null,
      thisType: null,
      functionName: null,
      typeParams: new Set(),
    };
  }

  collectDeclarations() {
    for (const item of this.program.items) {
      if (item.kind === "TypeAliasDecl") {
        this.aliases.set(item.name, fromTypeRef(item.target, this.aliases));
      }
    }
    for (const item of this.program.items) {
      if (["ClassDecl", "InterfaceDecl", "ObjectDecl"].includes(item.kind)) {
        if (this.classes.has(item.name) && this.classes.get(item.name).decl !== item) {
          this.error(`Redeclaration: ${item.name}`, item);
        }
        if (!this.classes.has(item.name)) {
          this.classes.set(item.name, {
            name: item.name, decl: item, fields: new Map(), methods: new Map(),
            supertypes: [], data: Boolean(item.data),
            isInterface: item.kind === "InterfaceDecl",
            isObject: item.kind === "ObjectDecl", abstract: Boolean(item.abstract),
          });
        }
      }
    }
    for (const item of this.program.items) {
      if (["ClassDecl", "InterfaceDecl", "ObjectDecl"].includes(item.kind)) {
        this.classes.set(item.name, this.classInfo(item));
        registerSubtype(item.name, (item.supertypes ?? []).map((s) => s.name));
      } else if (item.kind === "FunDecl") {
        const sig = this.signatureOf(item);
        if (item.receiverType) {
          const receiverName = item.receiverType.name;
          if (!this.extensions.has(receiverName)) this.extensions.set(receiverName, new Map());
          const byName = this.extensions.get(receiverName);
          if (!byName.has(item.name)) byName.set(item.name, []);
          byName.get(item.name).push(sig);
        } else {
          if (!this.functions.has(item.name)) this.functions.set(item.name, []);
          this.functions.get(item.name).push(sig);
        }
      } else if (item.kind === "PropertyDecl") {
        this.topProperties.set(item.name, item);
        if (item.receiverType) {
          const receiverName = item.receiverType.name;
          if (!this.extensionProperties.has(receiverName)) this.extensionProperties.set(receiverName, new Map());
          this.extensionProperties.get(receiverName).set(item.name, item);
        } else {
          const type = item.typeRef ? this.typeFromRef(item.typeRef, item) : T.Any;
          this.globalScope.define(item.name, type, item.mutable, "property");
        }
      }
    }
  }

  classInfo(decl) {
    const fields = new Map();
    const methods = new Map();
    for (const p of decl.primaryParams ?? []) {
      if (p.property) {
        fields.set(p.name, {
          type: p.typeRef ? this.typeFromRef(p.typeRef, decl) : T.Any,
          mutable: p.property === "var",
          decl: null,
        });
      }
    }
    for (const member of decl.members ?? []) {
      if (member.kind === "PropertyDecl") {
        fields.set(member.name, {
          type: member.typeRef ? this.typeFromRef(member.typeRef, member) : T.Any,
          mutable: member.mutable,
          decl: member,
        });
      } else if (member.kind === "FunDecl") {
        if (!methods.has(member.name)) methods.set(member.name, []);
        methods.get(member.name).push(this.signatureOf(member));
      }
    }
    return {
      name: decl.name,
      decl,
      fields,
      methods,
      supertypes: (decl.supertypes ?? []).map((s) => s.name),
      data: Boolean(decl.data),
      isInterface: decl.kind === "InterfaceDecl",
      isObject: decl.kind === "ObjectDecl",
      abstract: Boolean(decl.abstract) || decl.kind === "InterfaceDecl",
    };
  }

  signatureOf(decl) {
    return {
      name: decl.name,
      decl,
      suspend: Boolean(decl.suspend),
      receiverType: decl.receiverType ? this.typeFromRef(decl.receiverType, decl) : null,
      returnType: decl.returnTypeRef ? this.typeFromRef(decl.returnTypeRef, decl) : null,
      params: (decl.params ?? []).map((p) => ({
        name: p.name,
        type: p.typeRef ? this.typeFromRef(p.typeRef, decl) : T.Any,
        hasDefault: Boolean(p.defaultValue),
        vararg: Boolean(p.vararg),
      })),
    };
  }

  typeFromRef(ref, node) {
    if (!ref) return T.Any;
    this.validateTypeRef(ref, node);
    return fromTypeRef(ref, this.aliases);
  }

  validateTypeRef(ref, node) {
    if (!ref) return;
    if (ref.function) {
      for (const p of ref.function.params) this.validateTypeRef(p, node);
      this.validateTypeRef(ref.function.returnType, node);
      if (ref.function.receiver) this.validateTypeRef(ref.function.receiver, node);
      return;
    }
    if (!isKnownTypeName(ref.name, this.classes) && !this.aliases.has(ref.name)) {
      this.error(`Unresolved type: ${ref.name}`, node ?? ref);
    }
    for (const arg of ref.args ?? []) {
      if (arg) this.validateTypeRef(arg, node);
    }
  }

  classHierarchy(name) {
    const out = [];
    const seen = new Set();
    const visit = (current) => {
      if (!current || seen.has(current)) return;
      seen.add(current);
      const info = this.classes.get(current);
      if (!info) return;
      out.push(info);
      for (const parent of info.supertypes) visit(parent);
    };
    visit(name);
    return out;
  }

  findClassField(typeName, fieldName) {
    for (const info of this.classHierarchy(typeName)) {
      if (info.fields.has(fieldName)) return info.fields.get(fieldName);
    }
    return null;
  }

  findClassMethods(typeName, methodName) {
    for (const info of this.classHierarchy(typeName)) {
      if (info.methods.has(methodName)) return info.methods.get(methodName);
    }
    return null;
  }

  findExtension(type, name) {
    const candidates = [type.name, "Any"];
    if (["MutableList", "List"].includes(type.name)) candidates.push("List", "Collection", "Iterable");
    if (["MutableSet", "Set"].includes(type.name)) candidates.push("Set", "Collection", "Iterable");
    if (["MutableMap", "Map"].includes(type.name)) candidates.push("Map");
    for (const info of this.classHierarchy(type.name)) candidates.push(info.name);
    for (const candidate of candidates) {
      const byName = this.extensions.get(candidate);
      if (byName && byName.has(name)) return byName.get(name);
    }
    return null;
  }

  checkTopProperty(decl, ctx) {
    const propCtx = {
      ...ctx,
      thisType: decl.receiverType ? this.typeFromRef(decl.receiverType, decl) : null,
    };
    let inferred = T.Any;
    if (decl.initializer) inferred = this.infer(decl.initializer, this.globalScope, propCtx);
    if (decl.delegate) {
      const delegateType = this.infer(decl.delegate, this.globalScope, propCtx);
      inferred = delegateType.name === "Lazy" ? delegateType.args[0] ?? T.Any : T.Any;
    }
    if (decl.typeRef) {
      const declared = this.typeFromRef(decl.typeRef, decl);
      this.expectAssignable(inferred, declared, decl, `Initializer type mismatch for '${decl.name}'`);
      if (!decl.receiverType) this.globalScope.define(decl.name, declared, decl.mutable, "property");
    } else if (!decl.receiverType) {
      this.globalScope.define(decl.name, inferred, decl.mutable, "property");
    }
    if (decl.getter) this.checkAccessor(decl.getter, decl, propCtx);
    if (decl.setter) this.checkAccessor(decl.setter, decl, propCtx);
  }

  checkAccessor(accessor, decl, ctx) {
    const scope = this.globalScope.child();
    if (accessor.params && accessor.params.length > 0) {
      const p = accessor.params[0];
      scope.define(p.name, p.typeRef ? this.typeFromRef(p.typeRef, decl) : T.Any, false);
    }
    const declared = decl.typeRef ? this.typeFromRef(decl.typeRef, decl) : T.Any;
    scope.define("field", declared, true);
    const accessorCtx = { ...ctx, returnType: accessor.kind === "get" ? declared : T.Unit };
    if (accessor.exprBody) {
      const inferred = this.infer(accessor.exprBody, scope, accessorCtx);
      if (accessor.kind === "get") {
        this.expectAssignable(inferred, declared, decl, `Getter type mismatch for '${decl.name}'`);
      }
    } else if (accessor.body) {
      this.checkBlock(accessor.body, scope, accessorCtx);
    }
  }

  checkFunction(decl, ctx, thisType = null) {
    const scope = this.globalScope.child();
    const sig = this.signatureOf(decl);
    for (const p of sig.params) scope.define(p.name, p.type, false, "param");
    const returnType = sig.returnType ?? (decl.exprBody ? null : T.Unit);
    const fnCtx = {
      ...ctx,
      suspendAllowed: Boolean(decl.suspend),
      inScope: false,
      inLoop: 0,
      returnType,
      thisType: thisType ?? sig.receiverType,
      functionName: decl.name,
      typeParams: new Set((decl.typeParams ?? []).map((p) => p.name)),
    };
    for (const p of decl.params ?? []) {
      if (p.defaultValue) {
        const inferred = this.infer(p.defaultValue, scope, { ...fnCtx, suspendAllowed: false });
        const paramType = p.typeRef ? this.typeFromRef(p.typeRef, decl) : T.Any;
        this.expectAssignable(inferred, paramType, p, `Default value type mismatch for parameter '${p.name}'`);
      }
    }
    if (decl.exprBody) {
      const inferred = this.infer(decl.exprBody, scope, fnCtx);
      if (sig.returnType) {
        this.expectAssignable(inferred, sig.returnType, decl, `Return type mismatch in '${decl.name}'`);
      }
      return inferred;
    }
    if (decl.body) {
      this.checkBlock(decl.body, scope, fnCtx);
      if (sig.returnType && sig.returnType.name !== "Unit" && !this.definitelyReturns(decl.body)) {
        this.error(`Missing return statement in function '${decl.name}' returning ${sig.returnType}`, decl);
      }
    }
    return sig.returnType ?? T.Unit;
  }

  definitelyReturns(block) {
    if (!block || block.kind !== "Block") return this.statementReturns(block);
    if (block.statements.length === 0) return false;
    return this.statementReturns(block.statements[block.statements.length - 1]);
  }

  statementReturns(stmt) {
    if (!stmt) return false;
    if (stmt.kind === "Return" || stmt.kind === "Throw") return true;
    if (stmt.kind === "Block") return this.definitelyReturns(stmt);
    if (stmt.kind === "ExprStmt") return this.statementReturns(stmt.expr);
    if (stmt.kind === "If") {
      return Boolean(stmt.elseBranch)
        && this.statementReturns(stmt.thenBranch)
        && this.statementReturns(stmt.elseBranch);
    }
    if (stmt.kind === "When") {
      return stmt.branches.some((b) => b.isElse)
        && stmt.branches.every((b) => this.statementReturns(b.body));
    }
    if (stmt.kind === "Try") {
      return this.definitelyReturns(stmt.block)
        && stmt.catches.every((c) => this.definitelyReturns(c.block));
    }
    return false;
  }

  checkClass(decl, ctx) {
    const info = this.classes.get(decl.name);
    const thisType = new KType(decl.name, (decl.typeParams ?? []).map((p) => new KType(p.name)));
    const classCtx = {
      ...ctx,
      thisType,
      typeParams: new Set((decl.typeParams ?? []).map((p) => p.name)),
    };
    if (decl.data) {
      for (const p of decl.primaryParams ?? []) {
        if (!p.property) {
          this.error(`Data class primary constructor parameter '${p.name}' must be val or var`, decl);
        }
      }
      if ((decl.primaryParams ?? []).length === 0) {
        this.error("Data class must have at least one primary constructor parameter", decl);
      }
    }
    const initScope = this.globalScope.child();
    for (const p of decl.primaryParams ?? []) {
      initScope.define(p.name, p.typeRef ? this.typeFromRef(p.typeRef, decl) : T.Any, false, "param");
      if (p.defaultValue) this.infer(p.defaultValue, initScope, classCtx);
    }
    for (const ref of decl.supertypes ?? []) {
      this.validateTypeRef(ref, decl);
      for (const arg of ref.callArgs ?? []) this.infer(arg.value, initScope, classCtx);
    }
    for (const member of decl.members ?? []) {
      if (member.kind === "FunDecl") {
        this.checkFunction(member, classCtx, thisType);
      } else if (member.kind === "PropertyDecl") {
        let inferred = T.Any;
        if (member.initializer) inferred = this.infer(member.initializer, initScope, classCtx);
        if (member.delegate) {
          const delegateType = this.infer(member.delegate, initScope, classCtx);
          inferred = delegateType.name === "Lazy" ? delegateType.args[0] ?? T.Any : T.Any;
          if (info && info.fields.has(member.name) && !member.typeRef) {
            info.fields.get(member.name).type = inferred;
          }
        }
        if (member.typeRef) {
          const declared = this.typeFromRef(member.typeRef, member);
          this.expectAssignable(inferred, declared, member, `Initializer type mismatch for '${member.name}'`);
        } else if (info && info.fields.has(member.name) && member.initializer) {
          info.fields.get(member.name).type = inferred;
        }
        if (member.getter) this.checkAccessor(member.getter, member, classCtx);
        if (member.setter) this.checkAccessor(member.setter, member, classCtx);
      } else if (member.kind === "InitBlock") {
        this.checkBlock(member.body, initScope, classCtx);
      } else if (member.kind === "ConstructorDecl") {
        const scope = this.globalScope.child();
        for (const p of member.params) {
          scope.define(p.name, p.typeRef ? this.typeFromRef(p.typeRef, member) : T.Any, false, "param");
        }
        if (member.delegation) {
          for (const arg of member.delegation.args) this.infer(arg.value, scope, classCtx);
        }
        if (member.body) this.checkBlock(member.body, scope, classCtx);
      } else if (["ClassDecl", "InterfaceDecl", "ObjectDecl"].includes(member.kind)) {
        if (!this.classes.has(member.name)) this.classes.set(member.name, this.classInfo(member));
        this.checkClass(member, classCtx);
      }
    }
    if (info && !info.abstract && !info.isObject) {
      for (const parentName of info.supertypes) {
        const parent = this.classes.get(parentName);
        if (!parent || !parent.isInterface) continue;
        for (const [methodName, sigs] of parent.methods) {
          const implemented = sigs.some((s) => s.decl.body || s.decl.exprBody)
            || Boolean(this.findClassMethods(decl.name, methodName)?.some((s) => s.decl.body || s.decl.exprBody));
          if (!implemented) {
            this.error(`Class '${decl.name}' is not abstract and does not implement '${methodName}'`, decl);
          }
        }
        for (const [fieldName] of parent.fields) {
          if (!this.findClassField(decl.name, fieldName)) {
            this.error(`Class '${decl.name}' does not implement property '${fieldName}'`, decl);
          }
        }
      }
    }
  }

  expectAssignable(source, target, node, contextMessage) {
    if (!source || !target) return true;
    if (isAssignable(source, target)) return true;
    this.error(`${contextMessage}: expected ${target}, got ${source}`, node);
    return false;
  }

  narrowingFor(condition, truthyValue, scope, ctx) {
    const out = new Map();
    if (!condition) return out;
    if (condition.kind === "Binary" && condition.op === "&&") {
      if (truthyValue) {
        for (const [k, v] of this.narrowingFor(condition.left, true, scope, ctx)) out.set(k, v);
        for (const [k, v] of this.narrowingFor(condition.right, true, scope, ctx)) out.set(k, v);
      }
      return out;
    }
    if (condition.kind === "Binary" && condition.op === "||") {
      if (!truthyValue) {
        for (const [k, v] of this.narrowingFor(condition.left, false, scope, ctx)) out.set(k, v);
        for (const [k, v] of this.narrowingFor(condition.right, false, scope, ctx)) out.set(k, v);
      }
      return out;
    }
    if (condition.kind === "Unary" && condition.op === "!") {
      return this.narrowingFor(condition.operand, !truthyValue, scope, ctx);
    }
    if (condition.kind === "Binary" && (condition.op === "==" || condition.op === "!=")) {
      const identSide = condition.left.kind === "Ident" && condition.right.kind === "NullLit"
        ? condition.left
        : condition.right.kind === "Ident" && condition.left.kind === "NullLit"
          ? condition.right
          : null;
      if (identSide) {
        const isNotNullWhenTrue = condition.op === "!=";
        if (truthyValue === isNotNullWhenTrue) {
          const entry = scope.lookup(identSide.name);
          if (entry) out.set(identSide.name, entry.type.asNonNull());
        }
      }
      return out;
    }
    if (condition.kind === "IsCheck" && condition.expr.kind === "Ident") {
      const effective = truthyValue !== condition.negated;
      if (effective) {
        out.set(condition.expr.name, this.typeFromRef(condition.typeRef, condition));
      }
      return out;
    }
    return out;
  }

  scopeWithNarrowing(scope, narrowing) {
    if (narrowing.size === 0) return scope;
    const child = scope.child();
    for (const [name, type] of narrowing) {
      const entry = scope.lookup(name);
      child.define(name, type, entry ? entry.mutable : false, entry ? entry.kind : "local");
    }
    return child;
  }

  checkBlock(block, scope, ctx) {
    const blockScope = scope.child();
    let lastType = T.Unit;
    for (const stmt of block.statements) {
      lastType = this.checkStatement(stmt, blockScope, ctx);
      this.applyGuardNarrowing(stmt, blockScope, ctx);
    }
    return lastType;
  }

  applyGuardNarrowing(stmt, scope, ctx) {
    if (stmt.kind === "ExprStmt" && stmt.expr.kind === "If" && !stmt.expr.elseBranch) {
      if (this.statementReturns(stmt.expr.thenBranch)) {
        const narrowing = this.narrowingFor(stmt.expr.condition, false, scope, ctx);
        for (const [name, type] of narrowing) {
          const entry = scope.lookup(name);
          scope.define(name, type, entry ? entry.mutable : false, entry ? entry.kind : "local");
        }
      }
    }
    if ((stmt.kind === "ValDecl" || stmt.kind === "VarDecl") && stmt.initializer
      && stmt.initializer.kind === "Binary" && stmt.initializer.op === "?:"
      && stmt.initializer.left.kind === "Ident"
      && (stmt.initializer.right.kind === "Return" || stmt.initializer.right.kind === "Throw")) {
      const name = stmt.initializer.left.name;
      const entry = scope.lookup(name);
      if (entry) scope.define(name, entry.type.asNonNull(), entry.mutable, entry.kind);
    }
    if (stmt.kind === "ExprStmt" && stmt.expr.kind === "Call"
      && stmt.expr.callee.kind === "Ident"
      && ["require", "check"].includes(stmt.expr.callee.name)
      && stmt.expr.args.length > 0) {
      const narrowing = this.narrowingFor(stmt.expr.args[0].value, true, scope, ctx);
      for (const [name, type] of narrowing) {
        const entry = scope.lookup(name);
        scope.define(name, type, entry ? entry.mutable : false, entry ? entry.kind : "local");
      }
    }
  }

  checkStatement(stmt, scope, ctx) {
    switch (stmt.kind) {
      case "Block":
        return this.checkBlock(stmt, scope, ctx);
      case "ExprStmt":
        return this.infer(stmt.expr, scope, ctx);
      case "ValDecl":
      case "VarDecl": {
        let inferred = T.Any;
        if (stmt.initializer) inferred = this.infer(stmt.initializer, scope, ctx);
        if (stmt.delegate) {
          const delegateType = this.infer(stmt.delegate, scope, ctx);
          inferred = delegateType.name === "Lazy" ? delegateType.args[0] ?? T.Any : T.Any;
        }
        let declared = inferred;
        if (stmt.typeRef) {
          declared = this.typeFromRef(stmt.typeRef, stmt);
          if (stmt.initializer) {
            this.expectAssignable(inferred, declared, stmt, `Type mismatch for '${stmt.name}'`);
          }
        }
        if (scope.vars.has(stmt.name)) this.error(`Redeclaration: ${stmt.name}`, stmt);
        scope.define(stmt.name, declared, stmt.mutable);
        return T.Unit;
      }
      case "DestructureDecl": {
        const inferred = this.infer(stmt.initializer, scope, ctx);
        const parts = this.destructureTypes(inferred, stmt.names.length);
        stmt.names.forEach((entry, i) => {
          const type = entry.typeRef ? this.typeFromRef(entry.typeRef, stmt) : parts[i] ?? T.Any;
          scope.define(entry.name, type, stmt.mutable);
        });
        return T.Unit;
      }
      case "FunDecl": {
        const sig = this.signatureOf(stmt);
        scope.define(stmt.name, functionType(sig.params.map((p) => p.type), sig.returnType ?? T.Unit, { suspend: sig.suspend }), false);
        this.checkFunction(stmt, ctx, ctx.thisType);
        return T.Unit;
      }
      case "ClassDecl":
      case "InterfaceDecl":
      case "ObjectDecl": {
        if (!this.classes.has(stmt.name)) this.classes.set(stmt.name, this.classInfo(stmt));
        this.checkClass(stmt, ctx);
        return T.Unit;
      }
      case "PropertyDecl": {
        let inferred = T.Any;
        if (stmt.initializer) inferred = this.infer(stmt.initializer, scope, ctx);
        const declared = stmt.typeRef ? this.typeFromRef(stmt.typeRef, stmt) : inferred;
        scope.define(stmt.name, declared, stmt.mutable);
        return T.Unit;
      }
      case "Return": {
        if (stmt.label) {
          if (stmt.value) this.infer(stmt.value, scope, ctx);
          return T.Nothing;
        }
        if (ctx.returnType === null && ctx.functionName === null) {
          if (stmt.value) this.infer(stmt.value, scope, ctx);
          return T.Nothing;
        }
        if (!stmt.value) {
          if (ctx.returnType && ctx.returnType.name !== "Unit" && ctx.returnType.name !== "Any") {
            this.error(`Return without a value in function returning ${ctx.returnType}`, stmt);
          }
          return T.Nothing;
        }
        const inferred = this.infer(stmt.value, scope, ctx);
        if (ctx.returnType) {
          this.expectAssignable(inferred, ctx.returnType, stmt, "Return type mismatch");
        }
        return T.Nothing;
      }
      case "Break":
      case "Continue": {
        if (ctx.inLoop === 0 && !stmt.label) {
          this.error(`'${stmt.kind.toLowerCase()}' is not allowed here`, stmt);
        }
        return T.Nothing;
      }
      case "Throw": {
        const inferred = this.infer(stmt.value, scope, ctx);
        if (!isAssignable(inferred, new KType("Throwable")) && inferred.name !== "Any") {
          this.error(`Throw expression must be Throwable, got ${inferred}`, stmt);
        }
        return T.Nothing;
      }
      case "For": {
        const iterableType = this.infer(stmt.iterable, scope, ctx);
        const elem = elementType(iterableType.asNonNull());
        const loopScope = scope.child();
        if (stmt.destructuring) {
          const parts = this.destructureTypes(elem, stmt.destructuring.length);
          stmt.destructuring.forEach((name, i) => loopScope.define(name, parts[i] ?? T.Any, false));
        } else {
          loopScope.define(stmt.variable, elem, false);
        }
        if (iterableType.nullable) {
          this.error(`For loop iterable must not be nullable: ${iterableType}`, stmt);
        }
        this.checkBlock(stmt.body, loopScope, { ...ctx, inLoop: ctx.inLoop + 1 });
        return T.Unit;
      }
      case "While": {
        const conditionType = this.infer(stmt.condition, scope, ctx);
        this.expectBoolean(conditionType, stmt.condition);
        const narrowing = this.narrowingFor(stmt.condition, true, scope, ctx);
        this.checkBlock(stmt.body, this.scopeWithNarrowing(scope, narrowing), { ...ctx, inLoop: ctx.inLoop + 1 });
        return T.Unit;
      }
      case "DoWhile": {
        this.checkBlock(stmt.body, scope, { ...ctx, inLoop: ctx.inLoop + 1 });
        const conditionType = this.infer(stmt.condition, scope, ctx);
        this.expectBoolean(conditionType, stmt.condition);
        return T.Unit;
      }
      default:
        return this.infer(stmt, scope, ctx);
    }
  }

  destructureTypes(type, count) {
    const base = type ? type.asNonNull() : T.Any;
    if (base.name === "Pair") return [base.args[0] ?? T.Any, base.args[1] ?? T.Any];
    if (base.name === "Triple") return [base.args[0] ?? T.Any, base.args[1] ?? T.Any, base.args[2] ?? T.Any];
    if (base.name === "MapEntry") return [base.args[0] ?? T.Any, base.args[1] ?? T.Any];
    if (["List", "MutableList", "Array"].includes(base.name)) {
      return Array.from({ length: count }, () => base.args[0] ?? T.Any);
    }
    const info = this.classes.get(base.name);
    if (info && info.data) {
      return (info.decl.primaryParams ?? []).filter((p) => p.property)
        .map((p) => p.typeRef ? this.typeFromRef(p.typeRef, info.decl) : T.Any);
    }
    return Array.from({ length: count }, () => T.Any);
  }

  expectBoolean(type, node) {
    if (type && type.name !== "Boolean" && type.name !== "Any") {
      this.error(`Condition must be Boolean, got ${type}`, node);
    }
  }

  infer(expr, scope, ctx) {
    const type = this.inferInner(expr, scope, ctx);
    expr.inferredType = type;
    return type;
  }

  inferInner(expr, scope, ctx) {
    switch (expr.kind) {
      case "IntLit": return expr.isLong ? T.Long : T.Int;
      case "DoubleLit": return T.Double;
      case "BoolLit": return T.Boolean;
      case "NullLit": return T.NothingNullable;
      case "CharLit": return T.Char;
      case "StringLit": {
        for (const part of expr.parts) {
          if (part.kind === "expr") this.infer(part.expr, scope, ctx);
        }
        return T.String;
      }
      case "Ident": return this.inferIdent(expr, scope, ctx);
      case "This": return ctx.thisType ?? T.Any;
      case "Super": return ctx.thisType ?? T.Any;
      case "Lambda": return this.checkLambda(expr, scope, ctx, {});
      case "AnonFun": {
        const lambdaCtx = { ...ctx, suspendAllowed: Boolean(expr.suspend) };
        const lambdaScope = scope.child();
        const paramTypes = expr.params.map((p) => p.typeRef ? this.typeFromRef(p.typeRef, expr) : T.Any);
        expr.params.forEach((p, i) => lambdaScope.define(p.name, paramTypes[i], false, "param"));
        let returnType = expr.returnTypeRef ? this.typeFromRef(expr.returnTypeRef, expr) : T.Unit;
        if (expr.exprBody) {
          const inferred = this.infer(expr.exprBody, lambdaScope, { ...lambdaCtx, returnType: expr.returnTypeRef ? returnType : null });
          if (!expr.returnTypeRef) returnType = inferred;
        } else if (expr.body) {
          this.checkBlock(expr.body, lambdaScope, { ...lambdaCtx, returnType });
        }
        return functionType(paramTypes, returnType, { suspend: Boolean(expr.suspend) });
      }
      case "ObjectExpr": {
        const decl = {
          kind: "ObjectDecl", name: "object", members: expr.members,
          supertypes: expr.supertypes, primaryParams: [], pos: expr.pos,
        };
        const info = this.classInfo(decl);
        this.classes.set("object", info);
        for (const member of expr.members) {
          if (member.kind === "FunDecl") this.checkFunction(member, ctx, new KType("object"));
          else if (member.kind === "PropertyDecl" && member.initializer) {
            this.infer(member.initializer, scope, ctx);
          }
        }
        return new KType("object");
      }
      case "CallableRef": {
        if (expr.name === "class") return new KType("KClass");
        if (!expr.receiver && this.functions.has(expr.name)) {
          const sig = this.functions.get(expr.name)[0];
          return functionType(sig.params.map((p) => p.type), sig.returnType ?? T.Unit, { suspend: sig.suspend });
        }
        if (expr.receiver) this.infer(expr.receiver, scope, ctx);
        return functionType([T.Any], T.Any);
      }
      case "If": {
        const conditionType = this.infer(expr.condition, scope, ctx);
        this.expectBoolean(conditionType, expr.condition);
        const thenScope = this.scopeWithNarrowing(scope, this.narrowingFor(expr.condition, true, scope, ctx));
        const elseScope = this.scopeWithNarrowing(scope, this.narrowingFor(expr.condition, false, scope, ctx));
        const thenType = this.branchType(expr.thenBranch, thenScope, ctx);
        if (!expr.elseBranch) return T.Unit;
        const elseType = this.branchType(expr.elseBranch, elseScope, ctx);
        return commonType(thenType, elseType);
      }
      case "When": return this.inferWhen(expr, scope, ctx);
      case "Try": {
        const tryType = this.checkBlock(expr.block, scope, ctx);
        const catchTypes = [];
        for (const clause of expr.catches) {
          const catchScope = scope.child();
          const catchType = clause.typeRef ? this.typeFromRef(clause.typeRef, clause) : new KType("Throwable");
          catchScope.define(clause.name, catchType, false);
          catchTypes.push(this.checkBlock(clause.block, catchScope, ctx));
        }
        if (expr.finallyBlock) this.checkBlock(expr.finallyBlock, scope, ctx);
        return commonOf([tryType, ...catchTypes]);
      }
      case "Throw": {
        this.infer(expr.value, scope, ctx);
        return T.Nothing;
      }
      case "Binary": return this.inferBinary(expr, scope, ctx);
      case "Unary": {
        const operandType = this.infer(expr.operand, scope, ctx);
        if (expr.op === "!") {
          this.expectBoolean(operandType, expr.operand);
          return T.Boolean;
        }
        if (expr.op === "++" || expr.op === "--") {
          this.checkAssignableTarget(expr.operand, scope, ctx);
          return operandType.asNonNull();
        }
        if (operandType.nullable) this.error(`Unary operator ${expr.op} cannot be applied to nullable ${operandType}`, expr);
        return operandType.asNonNull();
      }
      case "Postfix": {
        const operandType = this.infer(expr.operand, scope, ctx);
        this.checkAssignableTarget(expr.operand, scope, ctx);
        return operandType.asNonNull();
      }
      case "NotNullAssert": {
        const inner = this.infer(expr.expr, scope, ctx);
        return inner.asNonNull();
      }
      case "IsCheck": {
        this.infer(expr.expr, scope, ctx);
        this.validateTypeRef(expr.typeRef, expr);
        return T.Boolean;
      }
      case "Cast": {
        this.infer(expr.expr, scope, ctx);
        const target = this.typeFromRef(expr.typeRef, expr);
        return expr.safe ? target.asNullable() : target;
      }
      case "Assign": return this.inferAssign(expr, scope, ctx);
      case "Member": return this.inferMember(expr, scope, ctx);
      case "Index": {
        const objectType = this.infer(expr.object, scope, ctx);
        for (const index of expr.indices) this.infer(index, scope, ctx);
        if (objectType.nullable) {
          this.error(`Only safe (?.) calls are allowed on a nullable receiver of type ${objectType}`, expr);
        }
        const base = objectType.asNonNull();
        if (base.name === "String") return T.Char;
        if (base.name === "Map" || base.name === "MutableMap") return (base.args[1] ?? T.Any).asNullable();
        return elementType(base);
      }
      case "Call": return this.inferCall(expr, scope, ctx);
      case "Block": return this.checkBlock(expr, scope, ctx);
      default:
        return this.error(`Unsupported expression: ${expr.kind}`, expr);
    }
  }

  branchType(branch, scope, ctx) {
    if (branch.kind === "Block") return this.checkBlock(branch, scope, ctx);
    return this.checkStatement(branch, scope, ctx);
  }

  inferIdent(expr, scope, ctx) {
    const entry = scope.lookup(expr.name);
    if (entry) return entry.type;
    if (expr.name === "isActive" && (ctx.inScope || ctx.suspendAllowed)) return T.Boolean;
    if (expr.name === "coroutineContext" && ctx.inScope) return T.CoroutineScope;
    if (ctx.thisType) {
      const field = this.findClassField(ctx.thisType.name, expr.name);
      if (field) return field.type;
      const methods = this.findClassMethods(ctx.thisType.name, expr.name);
      if (methods) {
        const sig = methods[0];
        return functionType(sig.params.map((p) => p.type), sig.returnType ?? T.Unit, { suspend: sig.suspend });
      }
      const memberType = this.memberType(ctx.thisType, expr.name, expr, ctx);
      if (memberType) return memberType;
    }
    if (this.classes.has(expr.name)) {
      const info = this.classes.get(expr.name);
      return info.isObject ? new KType(expr.name) : new KType("KClass", [new KType(expr.name)]);
    }
    if (this.functions.has(expr.name)) {
      const sig = this.functions.get(expr.name)[0];
      return functionType(sig.params.map((p) => p.type), sig.returnType ?? T.Unit, { suspend: sig.suspend });
    }
    if (expr.name === "PI" || expr.name === "E") return T.Double;
    if (expr.name === "Dispatchers") return new KType("Dispatchers");
    if (expr.name === "CoroutineStart") return new KType("CoroutineStart");
    if (expr.name === "NonCancellable") return new KType("NonCancellable");
    if (expr.name === "Unit") return T.Unit;
    if (GLOBAL_NAMES.has(expr.name)) return functionType([T.Any], T.Any);
    return this.error(`Unresolved reference: ${expr.name}`, expr);
  }

  inferWhen(expr, scope, ctx) {
    let subjectType = null;
    let whenScope = scope;
    if (expr.subjectDecl) {
      whenScope = scope.child();
      this.checkStatement(expr.subjectDecl, whenScope, ctx);
      const entry = whenScope.lookup(expr.subjectDecl.name);
      subjectType = entry ? entry.type : T.Any;
    } else if (expr.subject) {
      subjectType = this.infer(expr.subject, scope, ctx);
    }
    const branchTypes = [];
    let hasElse = false;
    for (const branch of expr.branches) {
      if (branch.isElse) hasElse = true;
      let branchScope = whenScope;
      for (const condition of branch.conditions) {
        if (condition.kind === "value") {
          const valueType = this.infer(condition.expr, whenScope, ctx);
          if (!expr.subject && !expr.subjectDecl) this.expectBoolean(valueType, condition.expr);
        } else if (condition.kind === "in") {
          this.infer(condition.expr, whenScope, ctx);
        } else if (condition.kind === "is") {
          this.validateTypeRef(condition.typeRef, branch);
          if (expr.subject && expr.subject.kind === "Ident" && !condition.negated) {
            const narrowing = new Map([[expr.subject.name, this.typeFromRef(condition.typeRef, branch)]]);
            branchScope = this.scopeWithNarrowing(whenScope, narrowing);
          }
          if (expr.subjectDecl && !condition.negated) {
            const narrowing = new Map([[expr.subjectDecl.name, this.typeFromRef(condition.typeRef, branch)]]);
            branchScope = this.scopeWithNarrowing(whenScope, narrowing);
          }
        }
      }
      branchTypes.push(this.branchType(branch.body, branchScope, ctx));
    }
    if (!hasElse && subjectType && subjectType.name === "Boolean") {
      /* boolean when without else is allowed as statement */
    }
    return branchTypes.length ? commonOf(branchTypes) : T.Unit;
  }

  inferBinary(expr, scope, ctx) {
    const op = expr.op;
    if (op === "&&" || op === "||") {
      const leftType = this.infer(expr.left, scope, ctx);
      this.expectBoolean(leftType, expr.left);
      const narrowing = this.narrowingFor(expr.left, op === "&&", scope, ctx);
      const rightType = this.infer(expr.right, this.scopeWithNarrowing(scope, narrowing), ctx);
      this.expectBoolean(rightType, expr.right);
      return T.Boolean;
    }
    if (op === "?:") {
      const leftType = this.infer(expr.left, scope, ctx);
      const rightType = this.infer(expr.right, scope, ctx);
      if (!leftType.nullable && leftType.name !== "Any") {
        return leftType;
      }
      return commonType(leftType.asNonNull(), rightType);
    }
    const leftType = this.infer(expr.left, scope, ctx);
    const rightType = this.infer(expr.right, scope, ctx);
    switch (op) {
      case "==":
      case "!=":
      case "===":
      case "!==":
        return T.Boolean;
      case "<":
      case ">":
      case "<=":
      case ">=": {
        if (leftType.nullable || rightType.nullable) {
          this.error(`Comparison cannot be applied to nullable types ${leftType} and ${rightType}`, expr);
        }
        return T.Boolean;
      }
      case "in":
      case "!in":
        return T.Boolean;
      case "..":
      case "..<":
      case "downTo":
      case "until": {
        const base = leftType.asNonNull();
        if (base.name === "Char") return new KType("CharRange");
        if (base.name === "Long") return new KType("LongRange");
        return new KType("IntRange");
      }
      case "step":
        return leftType.asNonNull();
      case "to":
        return new KType("Pair", [leftType, rightType]);
      case "union":
      case "intersect":
      case "subtract":
        return setType(elementType(leftType.asNonNull()));
      case "shl":
      case "shr":
      case "ushr":
      case "and":
      case "or":
      case "xor":
        return leftType.name === "Boolean" ? T.Boolean : T.Int;
      case "+": {
        if (leftType.name === "String") return T.String;
        if (["List", "MutableList", "Set", "MutableSet", "Map", "MutableMap"].includes(leftType.asNonNull().name)) {
          return leftType.asNonNull();
        }
        if (leftType.name === "Char") return rightType.name === "String" ? T.String : T.Char;
        if (isNumeric(leftType) && isNumeric(rightType)) return numericResult(leftType, rightType);
        if (leftType.name === "Any" || rightType.name === "Any") return T.Any;
        const extension = this.findExtension(leftType.asNonNull(), "plus")
          ?? (this.findClassMethods(leftType.name, "plus") ? [] : null);
        if (extension) return T.Any;
        this.error(`Operator '+' cannot be applied to ${leftType} and ${rightType}`, expr);
        return T.Any;
      }
      case "-":
      case "*":
      case "/":
      case "%": {
        if (leftType.name === "Char" && rightType.name === "Char" && op === "-") return T.Int;
        if (leftType.name === "Char") return T.Char;
        if (["List", "MutableList", "Set", "MutableSet"].includes(leftType.asNonNull().name) && op === "-") {
          return leftType.asNonNull();
        }
        if (isNumeric(leftType) && isNumeric(rightType)) return numericResult(leftType, rightType);
        if (leftType.name === "Any" || rightType.name === "Any") return T.Any;
        const methodName = { "-": "minus", "*": "times", "/": "div", "%": "rem" }[op];
        if (this.findExtension(leftType.asNonNull(), methodName) || this.findClassMethods(leftType.name, methodName)) {
          return T.Any;
        }
        this.error(`Operator '${op}' cannot be applied to ${leftType} and ${rightType}`, expr);
        return T.Any;
      }
      default:
        return T.Any;
    }
  }

  checkAssignableTarget(target, scope, ctx) {
    if (target.kind === "Ident") {
      const entry = scope.lookup(target.name);
      if (entry && !entry.mutable) {
        this.error(`Val cannot be reassigned: ${target.name}`, target);
      }
      if (!entry && ctx.thisType) {
        const field = this.findClassField(ctx.thisType.name, target.name);
        if (field && !field.mutable) this.error(`Val cannot be reassigned: ${target.name}`, target);
      }
    }
    if (target.kind === "Member") {
      const receiverType = this.infer(target.object, scope, ctx);
      const field = this.findClassField(receiverType.asNonNull().name, target.name);
      if (field && !field.mutable) this.error(`Val cannot be reassigned: ${target.name}`, target);
    }
  }

  inferAssign(expr, scope, ctx) {
    const valueType = this.infer(expr.value, scope, ctx);
    if (expr.target.kind === "Ident") {
      const entry = scope.lookup(expr.target.name);
      if (entry) {
        if (!entry.mutable) this.error(`Val cannot be reassigned: ${expr.target.name}`, expr.target);
        if (expr.op === "=") {
          this.expectAssignable(valueType, entry.type, expr, `Type mismatch in assignment to '${expr.target.name}'`);
        }
      } else if (ctx.thisType) {
        const field = this.findClassField(ctx.thisType.name, expr.target.name);
        if (field) {
          if (!field.mutable) this.error(`Val cannot be reassigned: ${expr.target.name}`, expr.target);
          if (expr.op === "=") this.expectAssignable(valueType, field.type, expr, "Type mismatch in assignment");
        } else {
          this.error(`Unresolved reference: ${expr.target.name}`, expr.target);
        }
      } else {
        this.error(`Unresolved reference: ${expr.target.name}`, expr.target);
      }
      return T.Unit;
    }
    if (expr.target.kind === "Member") {
      const receiverType = this.infer(expr.target.object, scope, ctx);
      if (receiverType.nullable && !expr.target.safe) {
        this.error(`Only safe (?.) calls are allowed on a nullable receiver of type ${receiverType}`, expr.target);
      }
      const field = this.findClassField(receiverType.asNonNull().name, expr.target.name);
      if (field) {
        if (!field.mutable) this.error(`Val cannot be reassigned: ${expr.target.name}`, expr.target);
        if (expr.op === "=") this.expectAssignable(valueType, field.type, expr, "Type mismatch in assignment");
      } else if (receiverType.asNonNull().name === "MutableStateFlow" && expr.target.name === "value") {
        if (expr.op === "=") {
          this.expectAssignable(valueType, receiverType.args[0] ?? T.Any, expr, "Type mismatch in assignment");
        }
      } else if (this.classes.has(receiverType.asNonNull().name)) {
        this.error(`Unresolved reference: ${expr.target.name} on ${receiverType}`, expr.target);
      }
      return T.Unit;
    }
    if (expr.target.kind === "Index") {
      this.infer(expr.target.object, scope, ctx);
      for (const index of expr.target.indices) this.infer(index, scope, ctx);
      return T.Unit;
    }
    return T.Unit;
  }

  memberType(receiverType, name, node, ctx) {
    const base = receiverType.asNonNull();
    const elem = elementType(base);
    switch (base.name) {
      case "String":
        if (name === "length" || name === "lastIndex") return T.Int;
        if (name === "indices") return new KType("IntRange");
        return null;
      case "List":
      case "MutableList":
      case "Set":
      case "MutableSet":
        if (name === "size" || name === "lastIndex") return T.Int;
        if (name === "indices") return new KType("IntRange");
        return null;
      case "Map":
      case "MutableMap":
        if (name === "size") return T.Int;
        if (name === "keys") return setType(base.args[0] ?? T.Any);
        if (name === "values") return listType(base.args[1] ?? T.Any);
        if (name === "entries") return setType(new KType("MapEntry", base.args));
        return null;
      case "Pair":
        if (name === "first" || name === "key") return base.args[0] ?? T.Any;
        if (name === "second" || name === "value") return base.args[1] ?? T.Any;
        return null;
      case "Triple":
        if (name === "first") return base.args[0] ?? T.Any;
        if (name === "second") return base.args[1] ?? T.Any;
        if (name === "third") return base.args[2] ?? T.Any;
        return null;
      case "IntRange":
      case "LongRange":
      case "CharRange":
        if (["first", "last", "start", "endInclusive"].includes(name)) return elem;
        if (name === "step") return T.Int;
        return null;
      case "Job":
      case "Deferred":
        if (["isActive", "isCompleted", "isCancelled", "isCompletedExceptionally"].includes(name)) return T.Boolean;
        return null;
      case "CoroutineScope":
        if (name === "isActive") return T.Boolean;
        if (name === "coroutineContext") return T.CoroutineScope;
        return null;
      case "Channel":
        if (["isClosedForSend", "isClosedForReceive", "isEmpty"].includes(name)) return T.Boolean;
        return null;
      case "MutableStateFlow":
      case "StateFlow":
        if (name === "value") return elem;
        return null;
      case "Mutex":
        if (name === "isLocked") return T.Boolean;
        return null;
      case "Semaphore":
        if (name === "availablePermits") return T.Int;
        return null;
      case "Char":
        if (name === "code") return T.Int;
        return null;
      case "Dispatchers":
        if (["Main", "IO", "Default", "Unconfined"].includes(name)) return new KType("CoroutineDispatcher");
        return null;
      case "CoroutineStart":
        if (["DEFAULT", "LAZY", "UNDISPATCHED", "ATOMIC"].includes(name)) return new KType("CoroutineStart");
        return null;
      default: {
        const field = this.findClassField(base.name, name);
        if (field) return field.type;
        if (name === "message" && base.name.endsWith("Exception")) return T.String.asNullable();
        if (name === "simpleName" || name === "qualifiedName") return T.String.asNullable();
        return null;
      }
    }
  }

  knownMemberSet(receiverType) {
    const base = receiverType.asNonNull();
    if (base.name === "String") return STRING_MEMBERS;
    if (isNumeric(base) || base.name === "Char") return NUMBER_MEMBERS;
    if (base.name === "Boolean") return new Set(["not", "and", "or", "xor", "compareTo", "toString", "hashCode", "equals", "let", "also", "run", "apply", "takeIf", "takeUnless"]);
    if (["List", "MutableList", "Set", "MutableSet", "Collection", "Iterable", "Array"].includes(base.name)) return COLLECTION_MEMBERS;
    if (["Map", "MutableMap"].includes(base.name)) return MAP_MEMBERS;
    if (["Flow", "StateFlow", "MutableStateFlow"].includes(base.name)) return FLOW_MEMBERS;
    if (base.name === "Channel") return CHANNEL_MEMBERS;
    if (["Job", "Deferred"].includes(base.name)) return JOB_MEMBERS;
    if (base.name === "CoroutineScope") return SCOPE_MEMBERS;
    if (["IntRange", "LongRange", "CharRange"].includes(base.name)) {
      return new Set([...COLLECTION_MEMBERS, "first", "last", "step", "start", "endInclusive", "contains", "random"]);
    }
    if (base.name === "FlowCollector") return new Set(["emit", "emitAll", "toString", "let", "also", "run", "apply"]);
    if (base.name === "ProducerScope") return new Set(["send", "trySend", "close", "launch", "async", "isActive", "ensureActive", "toString", "let", "also", "run", "apply"]);
    if (base.name === "Mutex") return new Set(["lock", "unlock", "tryLock", "withLock", "isLocked", "toString", "let", "also", "run", "apply"]);
    if (base.name === "Semaphore") return new Set(["acquire", "release", "tryAcquire", "withPermit", "availablePermits", "toString", "let", "also", "run", "apply"]);
    if (["Pair", "Triple"].includes(base.name)) {
      return new Set(["first", "second", "third", "key", "value", "toList", "copy", "toString", "hashCode", "equals", "let", "also", "run", "apply", "takeIf", "takeUnless"]);
    }
    return null;
  }

  inferMember(expr, scope, ctx) {
    const receiverType = this.infer(expr.object, scope, ctx);
    if (receiverType.nullable && !expr.safe && !["toString", "hashCode", "equals"].includes(expr.name)) {
      this.error(
        `Only safe (?.) or non-null asserted (!!.) calls are allowed on a nullable receiver of type ${receiverType}`,
        expr,
      );
    }
    const base = receiverType.asNonNull();
    let result = this.memberType(receiverType, expr.name, expr, ctx);
    if (!result) {
      const extensionProps = this.extensionProperties.get(base.name);
      if (extensionProps && extensionProps.has(expr.name)) {
        const decl = extensionProps.get(expr.name);
        result = decl.typeRef ? this.typeFromRef(decl.typeRef, decl) : T.Any;
      }
    }
    if (!result) {
      const methods = this.findClassMethods(base.name, expr.name);
      if (methods) {
        const sig = methods[0];
        result = functionType(sig.params.map((p) => p.type), sig.returnType ?? T.Unit, { suspend: sig.suspend });
      }
    }
    if (!result && base.name === "KClass") {
      const className = base.args[0] ? base.args[0].name : null;
      if (className) {
        const field = this.findClassField(className, expr.name);
        if (field) result = field.type;
        const methods = this.findClassMethods(className, expr.name);
        if (methods) {
          const sig = methods[0];
          result = functionType(sig.params.map((p) => p.type), sig.returnType ?? T.Unit, { suspend: sig.suspend });
        }
      }
      if (!result && ["simpleName", "qualifiedName"].includes(expr.name)) result = T.String.asNullable();
      if (!result) result = T.Any;
    }
    if (!result) {
      const known = this.knownMemberSet(receiverType);
      if (known && !known.has(expr.name) && !this.findExtension(base, expr.name)) {
        this.error(`Unresolved reference: ${expr.name} on ${receiverType}`, expr);
      } else if (this.classes.has(base.name) && !this.findExtension(base, expr.name)) {
        this.error(`Unresolved reference: ${expr.name} on ${receiverType}`, expr);
      }
      result = T.Any;
    }
    return expr.safe ? result.asNullable() : result;
  }

  checkLambda(lambda, scope, ctx, opts) {
    const lambdaScope = scope.child();
    const expectedParams = opts.paramTypes ?? [];
    const paramTypes = [];
    if (lambda.params === null) {
      const itType = expectedParams.length > 0 ? expectedParams[0] : T.Any;
      lambdaScope.define("it", itType, false, "param");
      paramTypes.push(itType);
    } else {
      lambda.params.forEach((p, i) => {
        if (p.destructuring) {
          const sourceType = expectedParams[i] ?? T.Any;
          const parts = this.destructureTypes(sourceType, p.destructuring.length);
          p.destructuring.forEach((name, idx) => lambdaScope.define(name, parts[idx] ?? T.Any, false, "param"));
          paramTypes.push(sourceType);
        } else {
          const type = p.typeRef ? this.typeFromRef(p.typeRef, lambda) : expectedParams[i] ?? T.Any;
          lambdaScope.define(p.name, type, false, "param");
          paramTypes.push(type);
        }
      });
    }
    const lambdaCtx = {
      ...ctx,
      suspendAllowed: opts.suspendAllowed ?? ctx.suspendAllowed,
      inScope: opts.inScope ?? ctx.inScope,
      thisType: opts.thisType ?? ctx.thisType,
      returnType: opts.boundary ? null : ctx.returnType,
      inLoop: opts.boundary ? 0 : ctx.inLoop,
    };
    const returnType = this.checkBlock(lambda.body, lambdaScope, lambdaCtx);
    const finalReturn = opts.returnType ?? returnType;
    return functionType(paramTypes, finalReturn, { suspend: Boolean(lambdaCtx.suspendAllowed) });
  }

  lambdaArgType(callNode, scope, ctx, opts) {
    const lambda = callNode.args.length > 0 ? callNode.args[callNode.args.length - 1].value : null;
    if (!lambda || lambda.kind !== "Lambda") {
      if (lambda) this.infer(lambda, scope, ctx);
      return T.Any;
    }
    const fnType = this.checkLambda(lambda, scope, ctx, opts);
    return fnType.returnType ?? T.Unit;
  }

  inferCallArgs(callNode, scope, ctx, skipLastLambda = false) {
    const types = [];
    const namedTypes = new Map();
    callNode.args.forEach((arg, i) => {
      if (skipLastLambda && i === callNode.args.length - 1 && arg.value.kind === "Lambda") return;
      const type = this.infer(arg.value, scope, ctx);
      if (arg.name) namedTypes.set(arg.name, type);
      else types.push(type);
    });
    return { types, namedTypes };
  }

  checkCallAgainstSignature(sig, callNode, argTypes, namedTypes, ctx) {
    if (sig.suspend && !ctx.suspendAllowed) {
      this.error(`Suspend function '${sig.name}' should be called only from a coroutine or another suspend function`, callNode);
    }
    const params = sig.params;
    const required = params.filter((p) => !p.hasDefault && !p.vararg).length;
    const total = argTypes.length + namedTypes.size;
    const hasVararg = params.some((p) => p.vararg);
    if (total < required || (!hasVararg && total > params.length)) {
      this.error(
        `Wrong number of arguments for '${sig.name}': expected ${required}${hasVararg ? "+" : params.length !== required ? `..${params.length}` : ""}, got ${total}`,
        callNode,
      );
      return;
    }
    let argIndex = 0;
    for (const p of params) {
      let argType = null;
      if (namedTypes.has(p.name)) argType = namedTypes.get(p.name);
      else if (p.vararg) {
        while (argIndex < argTypes.length) {
          this.expectAssignable(argTypes[argIndex], p.type, callNode, `Argument type mismatch for parameter '${p.name}'`);
          argIndex++;
        }
        continue;
      } else if (argIndex < argTypes.length) {
        argType = argTypes[argIndex++];
      }
      if (argType) {
        this.expectAssignable(argType, p.type, callNode, `Argument type mismatch for parameter '${p.name}'`);
      }
    }
    for (const key of namedTypes.keys()) {
      if (!params.some((p) => p.name === key)) {
        this.error(`No parameter with name '${key}' in '${sig.name}'`, callNode);
      }
    }
  }

  pickSignature(sigs, argCount, namedCount) {
    let best = null;
    let bestScore = -1;
    for (const sig of sigs) {
      const required = sig.params.filter((p) => !p.hasDefault && !p.vararg).length;
      const hasVararg = sig.params.some((p) => p.vararg);
      const total = argCount + namedCount;
      if (total < required || (!hasVararg && total > sig.params.length)) continue;
      const score = 100 - Math.abs(sig.params.length - total) * 10;
      if (score > bestScore) { bestScore = score; best = sig; }
    }
    return best ?? sigs[0];
  }

  inferCall(expr, scope, ctx) {
    const callee = expr.callee;
    if (callee.kind === "Member") return this.inferMemberCall(expr, scope, ctx);
    if (callee.kind !== "Ident") {
      const calleeType = this.infer(callee, scope, ctx);
      const { types, namedTypes } = this.inferCallArgs(expr, scope, ctx);
      if (calleeType.name === "Function") {
        if (calleeType.suspend && !ctx.suspendAllowed) {
          this.error("Suspend function should be called only from a coroutine or another suspend function", expr);
        }
        return calleeType.returnType ?? T.Unit;
      }
      return T.Any;
    }
    const name = callee.name;
    const local = scope.lookup(name);
    if (local && local.type.name === "Function") {
      const { types } = this.inferCallArgs(expr, scope, ctx);
      if (local.type.suspend && !ctx.suspendAllowed) {
        this.error(`Suspend function '${name}' should be called only from a coroutine or another suspend function`, expr);
      }
      return local.type.returnType ?? T.Unit;
    }
    if (ctx.thisType) {
      const methods = this.findClassMethods(ctx.thisType.name, name);
      if (methods) {
        const sig = this.pickSignature(methods, expr.args.length, 0);
        const { types, namedTypes } = this.inferCallArgs(expr, scope, ctx);
        this.checkCallAgainstSignature(sig, expr, types, namedTypes, ctx);
        return sig.returnType ?? T.Unit;
      }
      const memberResult = this.inferImplicitThisCall(name, expr, scope, ctx);
      if (memberResult) return memberResult;
    }
    if (this.classes.has(name)) {
      const info = this.classes.get(name);
      if (info.isObject) {
        this.error(`Object '${name}' cannot be constructed`, expr);
        this.inferCallArgs(expr, scope, ctx);
        return new KType(name);
      }
      if (info.isInterface) {
        this.error(`Interface '${name}' cannot be constructed`, expr);
        this.inferCallArgs(expr, scope, ctx);
        return new KType(name);
      }
      const sig = {
        name,
        suspend: false,
        params: (info.decl.primaryParams ?? []).map((p) => ({
          name: p.name,
          type: p.typeRef ? this.typeFromRef(p.typeRef, info.decl) : T.Any,
          hasDefault: Boolean(p.defaultValue),
          vararg: Boolean(p.vararg),
        })),
      };
      const { types, namedTypes } = this.inferCallArgs(expr, scope, ctx);
      this.checkCallAgainstSignature(sig, expr, types, namedTypes, ctx);
      const typeArgs = (expr.typeArgs ?? []).map((ref) => ref ? this.typeFromRef(ref, expr) : T.Any);
      return new KType(name, typeArgs);
    }
    if (this.functions.has(name)) {
      const sig = this.pickSignature(this.functions.get(name), expr.args.length, 0);
      const { types, namedTypes } = this.inferCallArgs(expr, scope, ctx);
      this.checkCallAgainstSignature(sig, expr, types, namedTypes, ctx);
      return sig.returnType ?? T.Unit;
    }
    if (GLOBAL_NAMES.has(name)) return this.inferBuiltinCall(name, expr, scope, ctx);
    if (local) {
      this.inferCallArgs(expr, scope, ctx);
      return T.Any;
    }
    this.inferCallArgs(expr, scope, ctx);
    return this.error(`Unresolved reference: ${name}`, callee);
  }

  inferImplicitThisCall(name, expr, scope, ctx) {
    const thisType = ctx.thisType;
    if (!thisType) return null;
    const known = this.knownMemberSet(thisType);
    if (!known || !known.has(name)) {
      const extension = this.findExtension(thisType.asNonNull(), name);
      if (!extension) return null;
      const sig = this.pickSignature(extension, expr.args.length, 0);
      const { types, namedTypes } = this.inferCallArgs(expr, scope, ctx);
      this.checkCallAgainstSignature(sig, expr, types, namedTypes, ctx);
      return sig.returnType ?? T.Unit;
    }
    const fakeMember = { kind: "Member", pos: expr.pos, object: { kind: "This", pos: expr.pos }, name, safe: false };
    const fakeCall = { ...expr, callee: fakeMember };
    return this.inferMemberCall(fakeCall, scope, ctx);
  }

  requireSuspend(name, expr, ctx) {
    if (!ctx.suspendAllowed) {
      this.error(`Suspend function '${name}' should be called only from a coroutine or another suspend function`, expr);
    }
  }

  requireScope(name, expr, ctx) {
    if (!ctx.inScope) {
      this.error(`'${name}' requires a CoroutineScope receiver (for example inside runBlocking or coroutineScope)`, expr);
    }
  }

  inferBuiltinCall(name, expr, scope, ctx) {
    const typeArg = (index = 0) => {
      const ref = (expr.typeArgs ?? [])[index];
      return ref ? this.typeFromRef(ref, expr) : null;
    };
    switch (name) {
      case "println":
      case "print":
        this.inferCallArgs(expr, scope, ctx);
        return T.Unit;
      case "listOf":
      case "mutableListOf":
      case "arrayListOf":
      case "arrayOf":
      case "intArrayOf":
      case "doubleArrayOf": {
        const { types } = this.inferCallArgs(expr, scope, ctx);
        const elem = typeArg() ?? (types.length ? commonOf(types) : T.Any);
        return listType(elem, name.startsWith("mutable") || name.startsWith("arrayList") || name.includes("ArrayOf"));
      }
      case "emptyList":
        return listType(typeArg() ?? T.Any);
      case "listOfNotNull": {
        const { types } = this.inferCallArgs(expr, scope, ctx);
        const elem = types.length ? commonOf(types).asNonNull() : T.Any;
        return listType(elem);
      }
      case "setOf":
      case "mutableSetOf":
      case "hashSetOf": {
        const { types } = this.inferCallArgs(expr, scope, ctx);
        return setType(typeArg() ?? (types.length ? commonOf(types) : T.Any), name !== "setOf");
      }
      case "emptySet":
        return setType(typeArg() ?? T.Any);
      case "mapOf":
      case "mutableMapOf":
      case "hashMapOf":
      case "linkedMapOf": {
        const { types } = this.inferCallArgs(expr, scope, ctx);
        const key = types.length && types[0].name === "Pair" ? types[0].args[0] : T.Any;
        const value = types.length && types[0].name === "Pair" ? commonOf(types.map((t) => t.args[1] ?? T.Any)) : T.Any;
        return mapType(typeArg(0) ?? key, typeArg(1) ?? value, name !== "mapOf");
      }
      case "emptyMap":
        return mapType(typeArg(0) ?? T.Any, typeArg(1) ?? T.Any);
      case "Pair": {
        const { types } = this.inferCallArgs(expr, scope, ctx);
        return new KType("Pair", [types[0] ?? T.Any, types[1] ?? T.Any]);
      }
      case "Triple": {
        const { types } = this.inferCallArgs(expr, scope, ctx);
        return new KType("Triple", [types[0] ?? T.Any, types[1] ?? T.Any, types[2] ?? T.Any]);
      }
      case "Channel":
        this.inferCallArgs(expr, scope, ctx);
        return channelType(typeArg() ?? T.Any);
      case "MutableStateFlow": {
        const { types } = this.inferCallArgs(expr, scope, ctx);
        return new KType("MutableStateFlow", [typeArg() ?? types[0] ?? T.Any]);
      }
      case "Mutex":
        return new KType("Mutex");
      case "Semaphore":
        this.inferCallArgs(expr, scope, ctx);
        return new KType("Semaphore");
      case "StringBuilder":
        this.inferCallArgs(expr, scope, ctx);
        return new KType("StringBuilder");
      case "Regex":
        this.inferCallArgs(expr, scope, ctx);
        return new KType("Regex");
      case "Random":
        this.inferCallArgs(expr, scope, ctx);
        return new KType("Random");
      case "delay":
      case "yield": {
        this.requireSuspend(name, expr, ctx);
        const { types } = this.inferCallArgs(expr, scope, ctx);
        if (name === "delay" && types.length > 0 && !isNumeric(types[0]) && types[0].name !== "Any") {
          this.error(`delay expects Long milliseconds, got ${types[0]}`, expr);
        }
        return T.Unit;
      }
      case "ensureActive":
        return T.Unit;
      case "launch": {
        this.requireScope(name, expr, ctx);
        this.inferNonLambdaArgs(expr, scope, ctx);
        this.lambdaArgType(expr, scope, ctx, {
          paramTypes: [],
          suspendAllowed: true,
          inScope: true,
          thisType: T.CoroutineScope,
          boundary: true,
        });
        return T.Job;
      }
      case "async": {
        this.requireScope(name, expr, ctx);
        this.inferNonLambdaArgs(expr, scope, ctx);
        const returnType = this.lambdaArgType(expr, scope, ctx, {
          paramTypes: [],
          suspendAllowed: true,
          inScope: true,
          thisType: T.CoroutineScope,
          boundary: true,
        });
        return deferredType(returnType);
      }
      case "produce": {
        this.requireScope(name, expr, ctx);
        this.inferNonLambdaArgs(expr, scope, ctx);
        this.lambdaArgType(expr, scope, ctx, {
          paramTypes: [],
          suspendAllowed: true,
          inScope: true,
          thisType: new KType("ProducerScope", [T.Any]),
          boundary: true,
        });
        return channelType(typeArg() ?? T.Any);
      }
      case "runBlocking": {
        this.inferNonLambdaArgs(expr, scope, ctx);
        return this.lambdaArgType(expr, scope, ctx, {
          paramTypes: [],
          suspendAllowed: true,
          inScope: true,
          thisType: T.CoroutineScope,
          boundary: true,
        });
      }
      case "coroutineScope":
      case "supervisorScope": {
        this.requireSuspend(name, expr, ctx);
        return this.lambdaArgType(expr, scope, ctx, {
          paramTypes: [],
          suspendAllowed: true,
          inScope: true,
          thisType: T.CoroutineScope,
          boundary: true,
        });
      }
      case "withTimeout": {
        this.requireSuspend(name, expr, ctx);
        this.inferNonLambdaArgs(expr, scope, ctx);
        return this.lambdaArgType(expr, scope, ctx, {
          paramTypes: [],
          suspendAllowed: true,
          inScope: true,
          thisType: T.CoroutineScope,
          boundary: true,
        });
      }
      case "withTimeoutOrNull": {
        this.requireSuspend(name, expr, ctx);
        this.inferNonLambdaArgs(expr, scope, ctx);
        const returnType = this.lambdaArgType(expr, scope, ctx, {
          paramTypes: [],
          suspendAllowed: true,
          inScope: true,
          thisType: T.CoroutineScope,
          boundary: true,
        });
        return returnType.asNullable();
      }
      case "withContext": {
        this.requireSuspend(name, expr, ctx);
        this.inferNonLambdaArgs(expr, scope, ctx);
        return this.lambdaArgType(expr, scope, ctx, {
          paramTypes: [],
          suspendAllowed: true,
          inScope: true,
          thisType: T.CoroutineScope,
          boundary: true,
        });
      }
      case "awaitAll": {
        this.requireSuspend(name, expr, ctx);
        const { types } = this.inferCallArgs(expr, scope, ctx);
        const first = types[0];
        if (first && first.name === "List") {
          const elem = elementType(first);
          return listType(elem.name === "Deferred" ? elem.args[0] ?? T.Any : T.Any);
        }
        return listType(first && first.name === "Deferred" ? first.args[0] ?? T.Any : T.Any);
      }
      case "joinAll":
        this.requireSuspend(name, expr, ctx);
        this.inferCallArgs(expr, scope, ctx);
        return T.Unit;
      case "flow": {
        const returnType = this.lambdaArgType(expr, scope, ctx, {
          paramTypes: [],
          suspendAllowed: true,
          inScope: false,
          thisType: new KType("FlowCollector", [typeArg() ?? T.Any]),
          boundary: true,
        });
        return flowType(typeArg() ?? T.Any);
      }
      case "channelFlow": {
        this.lambdaArgType(expr, scope, ctx, {
          paramTypes: [],
          suspendAllowed: true,
          inScope: true,
          thisType: new KType("ProducerScope", [typeArg() ?? T.Any]),
          boundary: true,
        });
        return flowType(typeArg() ?? T.Any);
      }
      case "flowOf": {
        const { types } = this.inferCallArgs(expr, scope, ctx);
        return flowType(typeArg() ?? (types.length ? commonOf(types) : T.Any));
      }
      case "emptyFlow":
        return flowType(typeArg() ?? T.Any);
      case "lazy": {
        const returnType = this.lambdaArgType(expr, scope, ctx, {
          paramTypes: [],
          suspendAllowed: false,
          inScope: false,
          boundary: true,
        });
        return new KType("Lazy", [returnType]);
      }
      case "repeat": {
        this.inferNonLambdaArgs(expr, scope, ctx);
        this.lambdaArgType(expr, scope, ctx, { paramTypes: [T.Int] });
        return T.Unit;
      }
      case "check":
      case "require": {
        const { types } = this.inferCallArgs(expr, scope, ctx, true);
        if (types.length > 0) this.expectBoolean(types[0], expr.args[0].value);
        if (expr.args.length > 1 && expr.args[expr.args.length - 1].value.kind === "Lambda") {
          this.lambdaArgType(expr, scope, ctx, { paramTypes: [] });
        }
        return T.Unit;
      }
      case "error":
      case "TODO":
        this.inferCallArgs(expr, scope, ctx);
        return T.Nothing;
      case "measureTimeMillis":
        this.lambdaArgType(expr, scope, ctx, { paramTypes: [], boundary: true });
        return T.Long;
      case "buildList": {
        this.lambdaArgType(expr, scope, ctx, {
          paramTypes: [],
          thisType: listType(typeArg() ?? T.Any, true),
          boundary: true,
        });
        return listType(typeArg() ?? T.Any);
      }
      case "buildSet": {
        this.lambdaArgType(expr, scope, ctx, {
          paramTypes: [],
          thisType: setType(typeArg() ?? T.Any, true),
          boundary: true,
        });
        return setType(typeArg() ?? T.Any);
      }
      case "buildMap": {
        this.lambdaArgType(expr, scope, ctx, {
          paramTypes: [],
          thisType: mapType(T.Any, T.Any, true),
          boundary: true,
        });
        return mapType(T.Any, T.Any);
      }
      case "minOf":
      case "maxOf": {
        const { types } = this.inferCallArgs(expr, scope, ctx);
        return types.length ? commonOf(types) : T.Any;
      }
      case "abs": {
        const { types } = this.inferCallArgs(expr, scope, ctx);
        return types[0] ?? T.Int;
      }
      case "sqrt":
      case "pow":
      case "floor":
      case "ceil":
      case "round":
      case "sin":
      case "cos":
      case "tan":
      case "exp":
      case "ln":
      case "log10":
        this.inferCallArgs(expr, scope, ctx);
        return T.Double;
      default: {
        this.inferCallArgs(expr, scope, ctx);
        if (name.endsWith("Exception") || name === "Exception") return new KType(name);
        return T.Any;
      }
    }
  }

  inferNonLambdaArgs(expr, scope, ctx) {
    expr.args.forEach((arg, i) => {
      if (i === expr.args.length - 1 && arg.value.kind === "Lambda") return;
      this.infer(arg.value, scope, ctx);
    });
  }

  inferMemberCall(expr, scope, ctx) {
    const member = expr.callee;
    const receiverType = this.infer(member.object, scope, ctx);
    const name = member.name;
    if (receiverType.nullable && !member.safe && !["toString", "hashCode", "equals"].includes(name)) {
      this.error(
        `Only safe (?.) or non-null asserted (!!.) calls are allowed on a nullable receiver of type ${receiverType}`,
        member,
      );
    }
    const base = receiverType.asNonNull();
    const elem = elementType(base);
    let result = null;

    const classMethods = this.findClassMethods(base.name, name);
    if (classMethods) {
      const sig = this.pickSignature(classMethods, expr.args.length, 0);
      const { types, namedTypes } = this.inferCallArgs(expr, scope, ctx);
      this.checkCallAgainstSignature(sig, expr, types, namedTypes, ctx);
      result = sig.returnType ?? T.Unit;
    } else if (base.name === "KClass" && base.args[0]) {
      const className = base.args[0].name;
      const methods = this.findClassMethods(className, name);
      if (methods) {
        const sig = this.pickSignature(methods, expr.args.length, 0);
        const { types, namedTypes } = this.inferCallArgs(expr, scope, ctx);
        this.checkCallAgainstSignature(sig, expr, types, namedTypes, ctx);
        result = sig.returnType ?? T.Unit;
      }
    }

    if (result === null && ["let", "also", "run", "apply", "takeIf", "takeUnless"].includes(name)) {
      const effectiveReceiver = member.safe ? receiverType.asNonNull() : receiverType;
      if (name === "let") {
        result = this.lambdaArgType(expr, scope, ctx, { paramTypes: [effectiveReceiver] });
      } else if (name === "also") {
        this.lambdaArgType(expr, scope, ctx, { paramTypes: [effectiveReceiver] });
        result = effectiveReceiver;
      } else if (name === "run") {
        result = this.lambdaArgType(expr, scope, ctx, { paramTypes: [], thisType: effectiveReceiver });
      } else if (name === "apply") {
        this.lambdaArgType(expr, scope, ctx, { paramTypes: [], thisType: effectiveReceiver });
        result = effectiveReceiver;
      } else {
        this.lambdaArgType(expr, scope, ctx, { paramTypes: [effectiveReceiver] });
        result = effectiveReceiver.asNullable();
      }
    }

    if (result === null && base.name === "CoroutineScope" && ["launch", "async", "produce"].includes(name)) {
      this.inferNonLambdaArgs(expr, scope, ctx);
      const lambdaReturn = this.lambdaArgType(expr, scope, ctx, {
        paramTypes: [],
        suspendAllowed: true,
        inScope: true,
        thisType: name === "produce" ? new KType("ProducerScope", [T.Any]) : T.CoroutineScope,
        boundary: true,
      });
      result = name === "launch" ? T.Job : name === "async" ? deferredType(lambdaReturn) : channelType(T.Any);
    }

    if (result === null && base.name === "FlowCollector" && ["emit", "emitAll"].includes(name)) {
      this.requireSuspend(name, expr, ctx);
      this.inferCallArgs(expr, scope, ctx);
      result = T.Unit;
    }
    if (result === null && base.name === "ProducerScope" && ["launch", "async"].includes(name)) {
      this.inferNonLambdaArgs(expr, scope, ctx);
      const lambdaReturn = this.lambdaArgType(expr, scope, ctx, {
        paramTypes: [], suspendAllowed: true, inScope: true,
        thisType: T.CoroutineScope, boundary: true,
      });
      result = name === "launch" ? T.Job : deferredType(lambdaReturn);
    }
    if (result === null && base.name === "ProducerScope" && ["send", "trySend", "close"].includes(name)) {
      if (name === "send") this.requireSuspend(name, expr, ctx);
      const { types } = this.inferCallArgs(expr, scope, ctx);
      if (name !== "close" && types.length > 0) {
        this.expectAssignable(types[0], elem, expr, "Producer send type mismatch");
      }
      result = name === "trySend" ? T.Boolean : T.Unit;
    }
    if (result === null && base.name === "Channel" && ["send", "trySend"].includes(name)) {
      if (name === "send") this.requireSuspend(name, expr, ctx);
      const { types } = this.inferCallArgs(expr, scope, ctx);
      if (types.length > 0) {
        this.expectAssignable(types[0], elem, expr, `Channel send type mismatch`);
      }
      result = name === "send" ? T.Unit : T.Boolean;
    }

    if (result === null) {
      const extension = this.findExtension(base, name);
      if (extension) {
        const sig = this.pickSignature(extension, expr.args.length, 0);
        const { types, namedTypes } = this.inferCallArgs(expr, scope, ctx);
        this.checkCallAgainstSignature(sig, expr, types, namedTypes, ctx);
        result = sig.returnType ?? T.Unit;
      }
    }

    if (result === null) {
      result = this.inferStdlibMemberCall(base, elem, name, expr, scope, ctx);
    }

    if (result === null) {
      const known = this.knownMemberSet(receiverType);
      if (known && !known.has(name)) {
        this.error(`Unresolved reference: ${name} on ${receiverType}`, member);
      } else if (this.classes.has(base.name)) {
        this.error(`Unresolved reference: ${name} on ${receiverType}`, member);
      }
      this.inferCallArgs(expr, scope, ctx);
      result = T.Any;
    }

    if (SUSPEND_MEMBERS.has(name) && this.isSuspendMember(base, name)) {
      this.requireSuspend(name, expr, ctx);
    }
    return member.safe ? result.asNullable() : result;
  }

  isSuspendMember(base, name) {
    if (name === "await") return base.name === "Deferred";
    if (["join", "cancelAndJoin"].includes(name)) return ["Job", "Deferred"].includes(base.name);
    if (["send", "receive", "receiveCatching", "consumeEach"].includes(name)) return ["Channel", "ProducerScope"].includes(base.name);
    if (["collect", "first", "toList", "count", "fold", "reduce"].includes(name)) {
      return ["Flow", "StateFlow", "MutableStateFlow"].includes(base.name);
    }
    if (["lock", "withLock"].includes(name)) return base.name === "Mutex";
    if (["acquire", "withPermit"].includes(name)) return base.name === "Semaphore";
    if (["emit", "emitAll"].includes(name)) return ["FlowCollector", "MutableStateFlow", "StateFlow"].includes(base.name);
    return false;
  }

  inferStdlibMemberCall(base, elem, name, expr, scope, ctx) {
    const lambdaReturn = (paramTypes, opts = {}) => this.lambdaArgType(expr, scope, ctx, { paramTypes, ...opts });
    const plainArgs = () => this.inferCallArgs(expr, scope, ctx).types;

    if (name === "toString") { plainArgs(); return T.String; }
    if (name === "hashCode") { plainArgs(); return T.Int; }
    if (name === "equals") { plainArgs(); return T.Boolean; }

    if (["Job", "Deferred"].includes(base.name)) {
      switch (name) {
        case "await": plainArgs(); return elem;
        case "join":
        case "cancel":
        case "cancelAndJoin":
        case "invokeOnCompletion": plainArgs(); return T.Unit;
        case "start": plainArgs(); return T.Boolean;
        case "getCompletionExceptionOrNull": plainArgs(); return new KType("Throwable").asNullable();
        default: return null;
      }
    }
    if (base.name === "CoroutineScope") {
      if (name === "cancel" || name === "ensureActive") { plainArgs(); return T.Unit; }
      return null;
    }
    if (base.name === "Channel") {
      switch (name) {
        case "receive": plainArgs(); return elem;
        case "tryReceive":
        case "receiveCatching": plainArgs(); return elem.asNullable();
        case "close": plainArgs(); return T.Boolean;
        case "cancel": plainArgs(); return T.Unit;
        case "consumeEach":
          lambdaReturn([elem]);
          return T.Unit;
        case "receiveAsFlow":
        case "consumeAsFlow": plainArgs(); return flowType(elem);
        default: return null;
      }
    }
    if (["Flow", "StateFlow", "MutableStateFlow"].includes(base.name)) {
      switch (name) {
        case "collect":
          if (expr.args.length > 0) lambdaReturn([elem]);
          return T.Unit;
        case "map": return flowType(lambdaReturn([elem]));
        case "filter":
        case "filterNot":
          lambdaReturn([elem]);
          return flowType(elem);
        case "onEach":
          lambdaReturn([elem]);
          return flowType(elem);
        case "onStart":
        case "onCompletion":
        case "catch":
          lambdaReturn([T.Any], { thisType: new KType("FlowCollector", [elem]) });
          return flowType(elem);
        case "transform":
          lambdaReturn([elem], { thisType: new KType("FlowCollector", [T.Any]) });
          return flowType(T.Any);
        case "take":
        case "drop":
        case "distinctUntilChanged":
        case "flowOn":
          plainArgs();
          return flowType(elem);
        case "toList": plainArgs(); return listType(elem);
        case "toSet": plainArgs(); return setType(elem);
        case "first": plainArgs(); return elem;
        case "firstOrNull": plainArgs(); return elem.asNullable();
        case "single": plainArgs(); return elem;
        case "count":
          if (expr.args.length > 0) lambdaReturn([elem]);
          return T.Int;
        case "fold": {
          const initialTypes = this.inferNonLambdaArgTypes(expr, scope, ctx);
          const accType = initialTypes[0] ?? T.Any;
          return lambdaReturn([accType, elem]);
        }
        case "reduce":
          lambdaReturn([elem, elem]);
          return elem;
        case "launchIn": plainArgs(); return T.Job;
        case "tryEmit": plainArgs(); return T.Boolean;
        case "emit": plainArgs(); return T.Unit;
        case "update":
          lambdaReturn([elem]);
          return T.Unit;
        case "compareAndSet": plainArgs(); return T.Boolean;
        default: return null;
      }
    }
    if (base.name === "Mutex") {
      if (["lock", "unlock"].includes(name)) { plainArgs(); return T.Unit; }
      if (name === "tryLock") { plainArgs(); return T.Boolean; }
      if (name === "withLock") return lambdaReturn([]);
      return null;
    }
    if (base.name === "Semaphore") {
      if (["acquire", "release"].includes(name)) { plainArgs(); return T.Unit; }
      if (name === "tryAcquire") { plainArgs(); return T.Boolean; }
      if (name === "withPermit") return lambdaReturn([]);
      return null;
    }
    if (base.name === "String") return this.inferStringMember(name, expr, scope, ctx);
    if (isNumeric(base) || base.name === "Char") return this.inferNumberMember(base, name, expr, scope, ctx);
    if (base.name === "Boolean") {
      plainArgs();
      if (["not", "and", "or", "xor"].includes(name)) return T.Boolean;
      if (name === "compareTo") return T.Int;
      return null;
    }
    if (["List", "MutableList", "Set", "MutableSet", "Collection", "Iterable", "Array",
      "IntRange", "LongRange", "CharRange"].includes(base.name)) {
      return this.inferCollectionMember(base, elem, name, expr, scope, ctx);
    }
    if (["Map", "MutableMap"].includes(base.name)) {
      return this.inferMapMember(base, name, expr, scope, ctx);
    }
    if (base.name === "Pair") {
      plainArgs();
      if (name === "toList") return listType(commonType(base.args[0] ?? T.Any, base.args[1] ?? T.Any));
      if (name === "copy") return base;
      return null;
    }
    if (base.name === "Triple") {
      plainArgs();
      if (name === "toList") return listType(T.Any);
      return null;
    }
    if (base.name === "StringBuilder") {
      plainArgs();
      if (["append", "appendLine", "insert", "delete", "clear", "reverse"].includes(name)) return base;
      if (["isEmpty", "isNotEmpty"].includes(name)) return T.Boolean;
      return null;
    }
    if (base.name === "Regex") {
      plainArgs();
      if (["matches", "containsMatchIn"].includes(name)) return T.Boolean;
      if (name === "find") return T.String.asNullable();
      if (name === "findAll" || name === "split") return listType(T.String);
      if (name === "replace") return T.String;
      return null;
    }
    if (base.name === "Random") {
      plainArgs();
      if (name === "nextInt") return T.Int;
      if (name === "nextLong") return T.Long;
      if (name === "nextDouble") return T.Double;
      if (name === "nextBoolean") return T.Boolean;
      return null;
    }
    if (base.data || this.classes.get(base.name)?.data) {
      if (name === "copy") { plainArgs(); return base; }
      if (/^component[1-9][0-9]*$/.test(name)) {
        plainArgs();
        const info = this.classes.get(base.name);
        const props = (info.decl.primaryParams ?? []).filter((p) => p.property);
        const index = parseInt(name.slice("component".length), 10) - 1;
        const p = props[index];
        return p && p.typeRef ? this.typeFromRef(p.typeRef, info.decl) : T.Any;
      }
    }
    return null;
  }

  inferNonLambdaArgTypes(expr, scope, ctx) {
    const types = [];
    expr.args.forEach((arg, i) => {
      if (i === expr.args.length - 1 && arg.value.kind === "Lambda") return;
      types.push(this.infer(arg.value, scope, ctx));
    });
    return types;
  }

  inferStringMember(name, expr, scope, ctx) {
    const lambdaReturn = (paramTypes) => this.lambdaArgType(expr, scope, ctx, { paramTypes });
    switch (name) {
      case "uppercase":
      case "lowercase":
      case "trim":
      case "trimStart":
      case "trimEnd":
      case "trimIndent":
      case "reversed":
      case "repeat":
      case "padStart":
      case "padEnd":
      case "replace":
      case "replaceFirst":
      case "removePrefix":
      case "removeSuffix":
      case "substringBefore":
      case "substringAfter":
      case "substringBeforeLast":
      case "substringAfterLast":
      case "take":
      case "drop":
      case "takeLast":
      case "dropLast":
      case "substring":
      case "format":
      case "plus":
        this.inferCallArgs(expr, scope, ctx);
        return T.String;
      case "isEmpty":
      case "isNotEmpty":
      case "isBlank":
      case "isNotBlank":
      case "contains":
      case "startsWith":
      case "endsWith":
      case "toBoolean":
      case "toBooleanStrict":
        this.inferCallArgs(expr, scope, ctx);
        return T.Boolean;
      case "indexOf":
      case "lastIndexOf":
      case "toInt":
      case "compareTo":
        this.inferCallArgs(expr, scope, ctx);
        return T.Int;
      case "toIntOrNull":
        this.inferCallArgs(expr, scope, ctx);
        return T.Int.asNullable();
      case "toLong":
        this.inferCallArgs(expr, scope, ctx);
        return T.Long;
      case "toLongOrNull":
        this.inferCallArgs(expr, scope, ctx);
        return T.Long.asNullable();
      case "toDouble":
        this.inferCallArgs(expr, scope, ctx);
        return T.Double;
      case "toDoubleOrNull":
        this.inferCallArgs(expr, scope, ctx);
        return T.Double.asNullable();
      case "split":
      case "lines":
      case "chunked":
        this.inferCallArgs(expr, scope, ctx);
        return listType(T.String);
      case "first":
      case "last":
      case "get":
        if (expr.args.length > 0 && expr.args[expr.args.length - 1].value.kind === "Lambda") lambdaReturn([T.Char]);
        else this.inferCallArgs(expr, scope, ctx);
        return T.Char;
      case "firstOrNull":
      case "lastOrNull":
        this.inferCallArgs(expr, scope, ctx);
        return T.Char.asNullable();
      case "toList":
      case "toCharArray":
        return listType(T.Char);
      case "map":
        return listType(lambdaReturn([T.Char]));
      case "filter":
        lambdaReturn([T.Char]);
        return T.String;
      case "forEach":
        lambdaReturn([T.Char]);
        return T.Unit;
      case "any":
      case "all":
        if (expr.args.length > 0) lambdaReturn([T.Char]);
        return T.Boolean;
      case "count":
        if (expr.args.length > 0) lambdaReturn([T.Char]);
        return T.Int;
      case "ifEmpty":
      case "ifBlank":
        lambdaReturn([]);
        return T.String;
      default:
        return null;
    }
  }

  inferNumberMember(base, name, expr, scope, ctx) {
    this.inferCallArgs(expr, scope, ctx);
    switch (name) {
      case "toInt":
      case "compareTo":
      case "sign":
      case "roundToInt":
      case "code":
        return T.Int;
      case "toLong":
      case "roundToLong":
        return T.Long;
      case "toDouble":
      case "toFloat":
      case "pow":
        return T.Double;
      case "toChar":
      case "uppercaseChar":
      case "lowercaseChar":
        return T.Char;
      case "uppercase":
      case "lowercase":
        return T.String;
      case "isNaN":
      case "isInfinite":
      case "isFinite":
      case "isDigit":
      case "isLetter":
      case "isLetterOrDigit":
      case "isWhitespace":
      case "isUpperCase":
      case "isLowerCase":
        return T.Boolean;
      case "digitToInt":
        return T.Int;
      case "rangeTo":
      case "downTo":
      case "until":
        return new KType(base.name === "Char" ? "CharRange" : base.name === "Long" ? "LongRange" : "IntRange");
      case "inc":
      case "dec":
      case "coerceAtLeast":
      case "coerceAtMost":
      case "coerceIn":
      case "absoluteValue":
      case "plus":
      case "minus":
      case "times":
      case "div":
      case "rem":
        return base;
      default:
        return null;
    }
  }

  inferCollectionMember(base, elem, name, expr, scope, ctx) {
    const lambdaReturn = (paramTypes) => this.lambdaArgType(expr, scope, ctx, { paramTypes });
    const plainArgs = () => this.inferCallArgs(expr, scope, ctx).types;
    const isSet = ["Set", "MutableSet"].includes(base.name);
    switch (name) {
      case "isEmpty":
      case "isNotEmpty":
      case "contains":
      case "containsAll":
      case "any":
      case "all":
      case "none":
        if (expr.args.length > 0 && expr.args[expr.args.length - 1].value.kind === "Lambda") lambdaReturn([elem]);
        else plainArgs();
        return T.Boolean;
      case "indexOf":
      case "lastIndexOf":
      case "count":
        if (expr.args.length > 0 && expr.args[expr.args.length - 1].value.kind === "Lambda") lambdaReturn([elem]);
        else plainArgs();
        return T.Int;
      case "first":
      case "last":
      case "single":
      case "get":
      case "removeAt":
        if (expr.args.length > 0 && expr.args[expr.args.length - 1].value.kind === "Lambda") lambdaReturn([elem]);
        else plainArgs();
        return elem;
      case "firstOrNull":
      case "lastOrNull":
      case "singleOrNull":
      case "find":
      case "findLast":
      case "getOrNull":
        if (expr.args.length > 0 && expr.args[expr.args.length - 1].value.kind === "Lambda") lambdaReturn([elem]);
        else plainArgs();
        return elem.asNullable();
      case "getOrElse": {
        this.inferNonLambdaArgTypes(expr, scope, ctx);
        lambdaReturn([T.Int]);
        return elem;
      }
      case "map":
        return listType(lambdaReturn([elem]));
      case "mapIndexed":
        return listType(lambdaReturn([T.Int, elem]));
      case "mapNotNull":
        return listType(lambdaReturn([elem]).asNonNull());
      case "filter":
      case "filterNot":
      case "distinctBy":
      case "takeWhile":
      case "dropWhile":
        lambdaReturn([elem]);
        return isSet ? setType(elem) : listType(elem);
      case "filterNotNull":
        plainArgs();
        return listType(elem.asNonNull());
      case "forEach":
        lambdaReturn([elem]);
        return T.Unit;
      case "forEachIndexed":
        lambdaReturn([T.Int, elem]);
        return T.Unit;
      case "onEach":
        lambdaReturn([elem]);
        return base;
      case "fold": {
        const initial = this.inferNonLambdaArgTypes(expr, scope, ctx);
        return lambdaReturn([initial[0] ?? T.Any, elem]);
      }
      case "foldIndexed": {
        const initial = this.inferNonLambdaArgTypes(expr, scope, ctx);
        return lambdaReturn([T.Int, initial[0] ?? T.Any, elem]);
      }
      case "reduce":
      case "reduceOrNull":
        lambdaReturn([elem, elem]);
        return name === "reduce" ? elem : elem.asNullable();
      case "sum":
        plainArgs();
        return elem.name === "Double" ? T.Double : T.Int;
      case "sumOf":
        return lambdaReturn([elem]);
      case "average":
        plainArgs();
        return T.Double;
      case "min":
      case "max":
      case "minOrNull":
      case "maxOrNull":
        plainArgs();
        return elem.asNullable();
      case "minBy":
      case "maxBy":
      case "minByOrNull":
      case "maxByOrNull":
        lambdaReturn([elem]);
        return elem.asNullable();
      case "sorted":
      case "sortedDescending":
      case "reversed":
      case "distinct":
      case "subList":
      case "take":
      case "drop":
        plainArgs();
        return listType(elem);
      case "sortedBy":
      case "sortedByDescending":
        lambdaReturn([elem]);
        return listType(elem);
      case "flatMap": {
        const inner = lambdaReturn([elem]);
        return listType(elementType(inner.asNonNull()));
      }
      case "flatten":
        plainArgs();
        return listType(elementType(elem.asNonNull()));
      case "groupBy": {
        const key = lambdaReturn([elem]);
        return mapType(key, listType(elem));
      }
      case "associate": {
        const pair = lambdaReturn([elem]);
        return mapType(pair.args[0] ?? T.Any, pair.args[1] ?? T.Any);
      }
      case "associateBy": {
        const key = lambdaReturn([elem]);
        return mapType(key, elem);
      }
      case "associateWith": {
        const value = lambdaReturn([elem]);
        return mapType(elem, value);
      }
      case "partition":
        lambdaReturn([elem]);
        return new KType("Pair", [listType(elem), listType(elem)]);
      case "zip": {
        const types = this.inferNonLambdaArgTypes(expr, scope, ctx);
        const otherElem = types.length ? elementType(types[0].asNonNull()) : T.Any;
        if (expr.args.length > 1) return listType(lambdaReturn([elem, otherElem]));
        return listType(new KType("Pair", [elem, otherElem]));
      }
      case "chunked": {
        this.inferNonLambdaArgTypes(expr, scope, ctx);
        if (expr.args.length > 1) return listType(lambdaReturn([listType(elem)]));
        return listType(listType(elem));
      }
      case "windowed":
        plainArgs();
        return listType(listType(elem));
      case "joinToString": {
        const hasLambda = expr.args.length > 0 && expr.args[expr.args.length - 1].value.kind === "Lambda";
        if (hasLambda) {
          this.inferNonLambdaArgTypes(expr, scope, ctx);
          lambdaReturn([elem]);
        } else plainArgs();
        return T.String;
      }
      case "toList":
        plainArgs();
        return listType(elem);
      case "toMutableList":
        plainArgs();
        return listType(elem, true);
      case "toSet":
        plainArgs();
        return setType(elem);
      case "toMutableSet":
        plainArgs();
        return setType(elem, true);
      case "toMap": {
        plainArgs();
        return mapType(elem.args?.[0] ?? T.Any, elem.args?.[1] ?? T.Any);
      }
      case "asFlow":
        plainArgs();
        return flowType(elem);
      case "awaitAll":
        plainArgs();
        return listType(elem.name === "Deferred" ? elem.args[0] ?? T.Any : T.Any);
      case "joinAll":
        plainArgs();
        return T.Unit;
      case "add":
      case "addAll":
      case "remove":
      case "removeAll":
      case "retainAll":
        if (expr.args.length > 0 && expr.args[expr.args.length - 1].value.kind === "Lambda") lambdaReturn([elem]);
        else plainArgs();
        return T.Boolean;
      case "clear":
      case "sort":
      case "sortDescending":
      case "reverse":
        plainArgs();
        return T.Unit;
      case "sortBy":
        lambdaReturn([elem]);
        return T.Unit;
      case "set":
        plainArgs();
        return elem;
      case "shuffled":
        plainArgs();
        return listType(elem);
      case "plus":
      case "minus":
        plainArgs();
        return isSet ? setType(elem) : listType(elem);
      case "union":
      case "intersect":
      case "subtract":
        plainArgs();
        return setType(elem);
      case "contains":
        plainArgs();
        return T.Boolean;
      case "random":
        plainArgs();
        return elem;
      case "step":
        plainArgs();
        return base;
      default:
        return null;
    }
  }

  inferMapMember(base, name, expr, scope, ctx) {
    const keyType = base.args[0] ?? T.Any;
    const valueType = base.args[1] ?? T.Any;
    const entryType = new KType("MapEntry", [keyType, valueType]);
    const lambdaReturn = (paramTypes) => this.lambdaArgType(expr, scope, ctx, { paramTypes });
    switch (name) {
      case "get":
        this.inferCallArgs(expr, scope, ctx);
        return valueType.asNullable();
      case "getValue":
      case "getOrDefault":
        this.inferCallArgs(expr, scope, ctx);
        return valueType;
      case "getOrElse":
        this.inferNonLambdaArgTypes(expr, scope, ctx);
        lambdaReturn([]);
        return valueType;
      case "getOrPut":
        this.inferNonLambdaArgTypes(expr, scope, ctx);
        lambdaReturn([]);
        return valueType;
      case "containsKey":
      case "containsValue":
      case "isEmpty":
      case "isNotEmpty":
      case "any":
      case "all":
        if (expr.args.length > 0 && expr.args[expr.args.length - 1].value.kind === "Lambda") lambdaReturn([entryType]);
        else this.inferCallArgs(expr, scope, ctx);
        return T.Boolean;
      case "put":
      case "remove":
        this.inferCallArgs(expr, scope, ctx);
        return valueType.asNullable();
      case "putAll":
      case "clear":
      case "forEach":
        if (expr.args.length > 0 && expr.args[expr.args.length - 1].value.kind === "Lambda") lambdaReturn([entryType]);
        else this.inferCallArgs(expr, scope, ctx);
        return T.Unit;
      case "count":
        if (expr.args.length > 0 && expr.args[expr.args.length - 1].value.kind === "Lambda") lambdaReturn([entryType]);
        else this.inferCallArgs(expr, scope, ctx);
        return T.Int;
      case "map":
        return listType(lambdaReturn([entryType]));
      case "mapKeys":
        return mapType(lambdaReturn([entryType]), valueType);
      case "mapValues":
        return mapType(keyType, lambdaReturn([entryType]));
      case "filter":
        lambdaReturn([entryType]);
        return mapType(keyType, valueType);
      case "filterKeys":
        lambdaReturn([keyType]);
        return mapType(keyType, valueType);
      case "filterValues":
        lambdaReturn([valueType]);
        return mapType(keyType, valueType);
      case "plus":
      case "minus":
      case "toMap":
        this.inferCallArgs(expr, scope, ctx);
        return mapType(keyType, valueType);
      case "toMutableMap":
        this.inferCallArgs(expr, scope, ctx);
        return mapType(keyType, valueType, true);
      case "toList":
        this.inferCallArgs(expr, scope, ctx);
        return listType(new KType("Pair", [keyType, valueType]));
      default:
        return null;
    }
  }
}

export function checkProgram(program, options = {}) {
  const checker = new TypeChecker(program, options);
  const errors = checker.check();
  if (options.collect) return errors;
  checker.errors.throwIfAny(options.source ?? null);
  return errors;
}
