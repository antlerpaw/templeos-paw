import { DiagnosticBag, ErrorCodes, didYouMean } from "./diagnostics.mjs";
import {
  TypeEnv, tName, tVar, tFun, tTuple, TInt, TDouble, TString, TBool, TUnit, TAny,
  TNothing, tOption, tList, tEither, tMap, tSet, showType, isAny, isNumeric,
  numericJoin, substitute, unify, emptyRow, rowUnion, rowWithout, rowIsSubset, showRow,
} from "./types.mjs";
import { EffectRegistry } from "./effects.mjs";
import { BUILTIN_NAMES } from "./stdlib.mjs";
import { patternBindings, patternConstructorName, isWildcardPattern } from "./ast.mjs";
const BUILTIN_TYPES = {
  List: "List", Vector: "List", Seq: "List", Array: "List", Set: "Set", Map: "Map",
  Some: "Option", None: "Option", Nil: "List", Left: "Either", Right: "Either",
};
const BUILTIN_FN_TYPES = {
  println: tFun([TAny], TUnit), print: tFun([TAny], TUnit),
  assert: tFun([TBool], TUnit), require: tFun([TBool], TUnit),
  range: tFun([TInt, TInt], tList(TInt)),
  min: tFun([TInt, TInt], TInt), max: tFun([TInt, TInt], TInt),
  abs: tFun([TInt], TInt), sqrt: tFun([TDouble], TDouble),
  pow: tFun([TDouble, TDouble], TDouble),
  floor: tFun([TDouble], TInt), ceil: tFun([TDouble], TInt), round: tFun([TDouble], TInt),
  parseInt: tFun([TString], TInt), parseDouble: tFun([TString], TDouble),
  str: tFun([TAny], TString), toString: tFun([TAny], TString),
  typeOf: tFun([TAny], TString), length: tFun([TAny], TInt),
  identity: tFun([tVar("A")], tVar("A")),
  stateHandler: tFun([TAny], tName("Handler", [tName("State")])),
  stateHandlerWithFinal: tFun([TAny], tName("Handler", [tName("State")])),
  readerHandler: tFun([TAny], tName("Handler", [tName("Reader")])),
  writerHandler: tFun([], tName("Handler", [tName("Writer")])),
  exceptionHandler: tFun([], tName("Handler", [tName("Exception")])),
  optionHandler: tFun([], tName("Handler", [tName("Exception")])),
  asyncHandler: tFun([], tName("Handler", [tName("Async")])),
  asyncHandlerWithTime: tFun([], tName("Handler", [tName("Async")])),
  nondetHandler: tFun([], tName("Handler", [tName("Nondet")])),
  choiceHandler: tFun([], tName("Handler", [tName("Choice")])),
  ioHandler: tFun([], tName("Handler", [tName("IO")])),
  twiceInt: tFun([TInt], TInt), thriceInt: tFun([TInt], TInt),
  isEven: tFun([TInt], TBool), isOdd: tFun([TInt], TBool),
  clampInt: tFun([TInt, TInt, TInt], TInt), signInt: tFun([TInt], TInt),
  sumInts: tFun([tList(TInt)], TInt), productInts: tFun([tList(TInt)], TInt),
  countEven: tFun([tList(TInt)], TInt), squares: tFun([tList(TInt)], tList(TInt)),
  replicateInt: tFun([TInt, TInt], tList(TInt)),
  rangeInts: tFun([TInt, TInt], tList(TInt)),
  greet: tFun([TString], TString), shout: tFun([TString], TString),
  optionOrZero: tFun([tOption(TInt)], TInt),
  eitherOrZero: tFun([tEither(TString, TInt)], TInt),
};
class Scope {
  constructor(parent = null) {
    this.parent = parent;
    this.vars = new Map();
  }
  define(name, info) {
    this.vars.set(name, info);
  }
  lookup(name) {
    let scope = this;
    while (scope) {
      if (scope.vars.has(name)) return scope.vars.get(name);
      scope = scope.parent;
    }
    return null;
  }
  names() {
    const out = new Set();
    let scope = this;
    while (scope) {
      for (const k of scope.vars.keys()) out.add(k);
      scope = scope.parent;
    }
    return [...out];
  }
  child() {
    return new Scope(this);
  }
}
export class Checker {
  constructor(source = null, bag = new DiagnosticBag(source), options = {}) {
    this.knownNames = options.known ?? new Map();
    this.source = source;
    this.bag = bag;
    this.typeEnv = new TypeEnv();
    this.effects = new EffectRegistry();
    this.classes = new Map();
    this.objects = new Map();
    this.sealedChildren = new Map();
    this.globalScope = new Scope();
    this.currentEffects = emptyRow();
    this.currentReturnType = null;
    this.currentClass = null;
    this.loopDepth = 0;
    this.inferredTypes = new Map();
    this.registerBuiltins();
  }
  registerBuiltins() {
    for (const name of BUILTIN_NAMES) {
      const fnType = BUILTIN_FN_TYPES[name];
      if (fnType) this.globalScope.define(name, { type: fnType, mutable: false, kind: "def" });
      else if (name === "None") this.globalScope.define(name, { type: tOption(TAny), mutable: false, kind: "val" });
      else if (name === "Nil") this.globalScope.define(name, { type: tList(TAny), mutable: false, kind: "val" });
      else this.globalScope.define(name, { type: TAny, mutable: false, kind: "val" });
    }
    for (const [name, type] of this.knownNames) {
      this.globalScope.define(name, { type: type ?? TAny, mutable: true, kind: "val" });
    }
    for (const name of ["math", "string", "list", "io", "std", "Math"]) {
      this.globalScope.define(name, { type: tName("Module"), mutable: false, kind: "object" });
    }
  }
  error(message, pos, suggestion = null, code = ErrorCodes.TypeMismatch) {
    this.bag.error(message, pos, suggestion, code);
  }
  checkNullableType(type, pos) {
    if (!type) return;
    if (type.kind === "nullable") {
      this.error(`nullable type ${showType(type)} is forbidden in PawScala`, pos, `use Option[${showType(type.inner)}] instead of ${showType(type)}`, ErrorCodes.Nullable);
      return;
    }
    if (type.kind === "named") type.args.forEach((a) => this.checkNullableType(a, pos));
    if (type.kind === "tuple") type.items.forEach((a) => this.checkNullableType(a, pos));
    if (type.kind === "fun") {
      type.params.forEach((a) => this.checkNullableType(a, pos));
      this.checkNullableType(type.result, pos);
    }
  }
  checkTypeKnown(type, pos) {
    if (!type) return;
    this.checkNullableType(type, pos);
    if (type.kind === "named") {
      const known = new Set([
        "Int", "Double", "String", "Boolean", "Unit", "Any", "Nothing", "Char", "Long",
        "Float", "Byte", "Short", "List", "Map", "Set", "Option", "Either", "Future",
        "Seq", "Vector", "Array", "Handler", "Module", "AnyVal", "AnyRef", "Some",
        "None", "Left", "Right", "Nil", "Tuple2", "Pair",
      ]);
      if (!known.has(type.name) && !this.classes.has(type.name) && !/^[A-Z]$/.test(type.name)) {
        this.bag.warn(`unknown type '${type.name}'`, pos, didYouMean(type.name, [...known, ...this.classes.keys()]), "W310");
      }
      type.args.forEach((a) => this.checkTypeKnown(a, pos));
    }
    if (type.kind === "tuple") type.items.forEach((a) => this.checkTypeKnown(a, pos));
    if (type.kind === "fun") {
      type.params.forEach((a) => this.checkTypeKnown(a, pos));
      this.checkTypeKnown(type.result, pos);
    }
  }
  expectType(actual, expected, pos, what = "value") {
    if (!expected || isAny(expected) || isAny(actual)) return true;
    if (this.typeEnv.isSubtype(actual, expected)) return true;
    this.error(`${what} has type ${showType(actual)} but ${showType(expected)} was expected`, pos,
      expected.kind === "named" && expected.name === "Option" ? `wrap it in Some(...) or use None` : null);
    return false;
  }
  collectDeclarations(items, scope) {
    for (const item of items) {
      if (item.kind === "ClassDecl" || item.kind === "TraitDecl") {
        const parents = item.parents.map((p) => p.name);
        const fields = (item.params ?? []).map((p) => ({ name: p.name, type: p.type ?? TAny, mutable: p.fieldKind === "var" }));
        const methods = new Map();
        for (const member of item.members) {
          if (member.kind === "DefDecl") {
            methods.set(member.name, {
              params: member.params.map((p) => p.type ?? TAny),
              result: member.returnType ?? TAny,
              effects: member.effects ?? emptyRow(),
              isAbstract: member.isAbstract,
              typeParams: member.typeParams,
            });
          }
          if (member.kind === "ValDecl" && member.name) fields.push({ name: member.name, type: member.type ?? TAny, mutable: false });
          if (member.kind === "VarDecl" && member.name) fields.push({ name: member.name, type: member.type ?? TAny, mutable: true });
        }
        this.classes.set(item.name, {
          name: item.name, parents, typeParams: item.typeParams, fields, methods,
          isCase: item.isCase ?? false, isSealed: item.isSealed ?? false,
          isTrait: item.kind === "TraitDecl", node: item,
        });
        this.typeEnv.registerClass(item.name, parents.length ? parents : ["AnyRef"], item.typeParams, fields, methods);
        for (const parent of parents) {
          if (!this.sealedChildren.has(parent)) this.sealedChildren.set(parent, []);
          this.sealedChildren.get(parent).push(item.name);
        }
        scope.define(item.name, { type: TAny, mutable: false, kind: "class" });
      } else if (item.kind === "ObjectDecl") {
        const parents = item.parents.map((p) => p.name);
        const methods = new Map();
        const fields = [];
        for (const member of item.members) {
          if (member.kind === "DefDecl") methods.set(member.name, { params: member.params.map((p) => p.type ?? TAny), result: member.returnType ?? TAny, effects: member.effects ?? emptyRow() });
          if ((member.kind === "ValDecl" || member.kind === "VarDecl") && member.name) fields.push({ name: member.name, type: member.type ?? TAny, mutable: member.kind === "VarDecl" });
        }
        this.classes.set(item.name, { name: item.name, parents, typeParams: [], fields, methods, isObject: true, node: item });
        this.typeEnv.registerClass(item.name, parents.length ? parents : ["AnyRef"], [], fields, methods);
        for (const parent of parents) {
          if (!this.sealedChildren.has(parent)) this.sealedChildren.set(parent, []);
          this.sealedChildren.get(parent).push(item.name);
        }
        scope.define(item.name, { type: tName(item.name), mutable: false, kind: "object" });
      } else if (item.kind === "EffectDecl") {
        this.effects.declare(item.name, item.typeParams, item.ops.map((op) => ({
          name: op.name,
          params: op.params.map((p) => p.type ?? TAny),
          returnType: op.returnType ?? TAny,
        })), item.pos);
      } else if (item.kind === "TypeAlias" && item.target) {
        this.typeEnv.aliases.set(item.name, item.target);
      } else if (item.kind === "DefDecl") {
        scope.define(item.name, {
          type: tFun(item.params.map((p) => p.type ?? TAny), item.returnType ?? TAny, item.effects ?? emptyRow()),
          mutable: false, kind: "def", typeParams: item.typeParams, node: item,
        });
      }
    }
  }
  checkProgram(program) {
    this.collectDeclarations(program.items, this.globalScope);
    let lastType = TUnit;
    for (const item of program.items) {
      lastType = this.checkStatement(item, this.globalScope);
    }
    return { type: lastType, diagnostics: this.bag, effects: this.currentEffects };
  }
  checkStatement(node, scope) {
    const type = this.checkNode(node, scope);
    if (node?.id) this.inferredTypes.set(node.id, type);
    return type;
  }
  checkBlockItems(items, scope) {
    this.collectDeclarations(items, scope);
    let last = TUnit;
    items.forEach((item, idx) => {
      last = this.checkStatement(item, scope);
      if (idx < items.length - 1 && item.kind === "Return") {
        this.bag.warn("unreachable code after return", items[idx + 1].pos, null, "W390");
      }
    });
    return items.length ? last : TUnit;
  }
  checkNode(node, scope) {
    if (!node) return TUnit;
    switch (node.kind) {
      case "Program": return this.checkBlockItems(node.items, scope);
      case "Block": return this.checkBlockItems(node.items, scope.child());
      case "IntLit": return TInt;
      case "DoubleLit": return TDouble;
      case "StringLit": case "CharLit": return TString;
      case "BoolLit": return TBool;
      case "UnitLit": return TUnit;
      case "NullLit":
        this.error("null is forbidden in PawScala", node.pos, "use None for a missing value, or Some(x) for a present one", ErrorCodes.Nullable);
        return TNothing;
      case "InterpString":
        for (const part of node.parts) if (part.kind === "expr") this.checkNode(part.expr, scope);
        return TString;
      case "Ident": return this.checkIdent(node, scope);
      case "This": return this.currentClass ? tName(this.currentClass) : TAny;
      case "Super": return TAny;
      case "ImportDecl": return this.checkImport(node, scope);
      case "ValDecl": case "VarDecl": return this.checkValVar(node, scope);
      case "DefDecl": return this.checkDef(node, scope);
      case "ClassDecl": case "TraitDecl": return this.checkClass(node, scope);
      case "ObjectDecl": return this.checkObject(node, scope);
      case "EffectDecl": return this.checkEffectDecl(node);
      case "TypeAlias":
        if (node.target) this.checkTypeKnown(node.target, node.pos);
        return TUnit;
      case "Binary": {
        const binaryType = this.checkBinary(node, scope);
        node.inferredType = binaryType;
        return binaryType;
      }
      case "Unary": return this.checkUnary(node, scope);
      case "Call": return this.checkCall(node, scope);
      case "Select": return this.checkSelect(node, scope);
      case "ApplyType": return this.checkNode(node.target, scope);
      case "Lambda": return this.checkLambda(node, scope, null);
      case "If": return this.checkIf(node, scope);
      case "While": case "DoWhile": return this.checkWhile(node, scope);
      case "ForComp": return this.checkForComp(node, scope);
      case "Match": return this.checkMatch(node, scope);
      case "Try": return this.checkTry(node, scope);
      case "Throw": this.checkNode(node.expr, scope); return TNothing;
      case "Return": return this.checkReturn(node, scope);
      case "Break": case "Continue":
        if (this.loopDepth === 0) this.error(`${node.kind.toLowerCase()} outside a loop`, node.pos, null, ErrorCodes.Return);
        return TNothing;
      case "Assign": return this.checkAssign(node, scope);
      case "TupleLit": return tTuple(node.items.map((x) => this.checkNode(x, scope)));
      case "ListLit": {
        const elems = node.items.map((x) => this.checkNode(x, scope));
        return tList(elems.reduce((a, b) => this.typeEnv.join(a, b), TNothing));
      }
      case "New": return this.checkNode(node.expr, scope);
      case "Perform": return this.checkPerform(node, scope);
      case "Handle": return this.checkHandle(node, scope);
      default: return TAny;
    }
  }
  checkIdent(node, scope) {
    const info = scope.lookup(node.name);
    if (info) return info.type;
    if (this.classes.has(node.name)) return TAny;
    const suggestion = didYouMean(node.name, [...scope.names(), ...this.classes.keys()]);
    this.error(`unknown name '${node.name}'`, node.pos, suggestion, ErrorCodes.UnknownName);
    return TAny;
  }
  checkImport(node, scope) {
    const knownModules = ["math", "string", "list", "io", "std"];
    const root = node.path[0];
    if (root && !knownModules.includes(root)) {
      this.error(`unknown module '${root}' in import`, node.pos, didYouMean(root, knownModules), ErrorCodes.UnknownName);
      return TUnit;
    }
    if (node.names) {
      for (const name of node.names) scope.define(name, { type: BUILTIN_FN_TYPES[name] ?? TAny, mutable: false, kind: "import" });
    } else if (node.path.length > 1 && !node.wildcard) {
      const name = node.path[node.path.length - 1];
      scope.define(name, { type: BUILTIN_FN_TYPES[name] ?? TAny, mutable: false, kind: "import" });
    }
    return TUnit;
  }
  checkValVar(node, scope) {
    this.checkTypeKnown(node.type, node.pos);
    const initType = node.init ? this.checkNode(node.init, scope) : TAny;
    if (node.type && node.init) this.expectType(initType, node.type, node.pos, `${node.kind === "ValDecl" ? "val" : "var"} ${node.name ?? ""}`);
    const declaredType = node.type ?? initType;
    if (node.pattern) {
      for (const name of patternBindings(node.pattern)) {
        scope.define(name, { type: TAny, mutable: node.kind === "VarDecl", kind: "val" });
      }
    } else if (node.name) {
      scope.define(node.name, { type: declaredType, mutable: node.kind === "VarDecl", kind: node.kind === "ValDecl" ? "val" : "var" });
    }
    return TUnit;
  }
  checkDef(node, scope) {
    for (const p of node.params) {
      this.checkTypeKnown(p.type, p.pos ?? node.pos);
      if (p.defaultValue) {
        const dt = this.checkNode(p.defaultValue, scope);
        if (p.type) this.expectType(dt, p.type, p.pos ?? node.pos, `default for ${p.name}`);
      }
    }
    this.checkTypeKnown(node.returnType, node.pos);
    if (!scope.lookup(node.name) || scope.lookup(node.name).node !== node) {
      scope.define(node.name, {
        type: tFun(node.params.map((p) => p.type ?? TAny), node.returnType ?? TAny, node.effects ?? emptyRow()),
        mutable: false, kind: "def", typeParams: node.typeParams, node,
      });
    }
    if (!node.body) return TUnit;
    const bodyScope = scope.child();
    for (const p of node.params) bodyScope.define(p.name, { type: p.type ?? TAny, mutable: false, kind: "param" });
    const savedEffects = this.currentEffects;
    const savedReturn = this.currentReturnType;
    this.currentEffects = emptyRow();
    this.currentReturnType = node.returnType;
    const bodyType = this.checkNode(node.body, bodyScope);
    const usedEffects = this.currentEffects;
    this.currentEffects = savedEffects;
    this.currentReturnType = savedReturn;
    if (node.returnType) this.expectType(bodyType, node.returnType, node.pos, `return value of ${node.name}`);
    if (node.effects && !rowIsSubset(usedEffects, node.effects)) {
      const missing = [...usedEffects.effects].filter((e) => !node.effects.effects.has(e) && !node.effects.rowVar);
      this.error(`def ${node.name} performs ${missing.join(", ")} but its effect row is${showRow(node.effects) || " empty"}`,
        node.pos, `add ${missing.join(", ")} to the effect row, or handle it inside ${node.name}`, ErrorCodes.Effect);
    }
    if (!node.returnType && scope.lookup(node.name)) {
      scope.lookup(node.name).type = tFun(node.params.map((p) => p.type ?? TAny), bodyType, usedEffects);
    }
    return TUnit;
  }
  checkClass(node, scope) {
    const savedClass = this.currentClass;
    this.currentClass = node.name;
    const classScope = scope.child();
    for (const p of node.params ?? []) {
      this.checkTypeKnown(p.type, p.pos ?? node.pos);
      classScope.define(p.name, { type: p.type ?? TAny, mutable: p.fieldKind === "var", kind: "field" });
      if (p.defaultValue) this.checkNode(p.defaultValue, scope);
    }
    this.collectDeclarations(node.members, classScope);
    for (const member of node.members) this.checkStatement(member, classScope);
    const info = this.classes.get(node.name);
    for (const parentName of info?.parents ?? []) {
      const parent = this.classes.get(parentName);
      if (!parent) continue;
      for (const [methodName, method] of parent.methods) {
        if (method.isAbstract && !info.methods.has(methodName) && node.kind === "ClassDecl") {
          this.error(`class ${node.name} does not implement abstract method ${methodName} from ${parentName}`,
            node.pos, `add def ${methodName}(...) to ${node.name}`, ErrorCodes.Abstract);
        }
      }
    }
    this.currentClass = savedClass;
    return TUnit;
  }
  checkObject(node, scope) {
    const savedClass = this.currentClass;
    this.currentClass = node.name;
    const objScope = scope.child();
    this.collectDeclarations(node.members, objScope);
    for (const member of node.members) this.checkStatement(member, objScope);
    this.currentClass = savedClass;
    return TUnit;
  }
  checkEffectDecl(node) {
    const seen = new Set();
    for (const op of node.ops) {
      if (seen.has(op.name)) this.error(`duplicate operation ${op.name} in effect ${node.name}`, op.pos, null, ErrorCodes.Duplicate);
      seen.add(op.name);
      for (const p of op.params) this.checkTypeKnown(p.type, p.pos ?? node.pos);
      this.checkTypeKnown(op.returnType, node.pos);
    }
    return TUnit;
  }
  checkBinary(node, scope) {
    if (node.op === "&&" || node.op === "||") {
      const lt = this.checkNode(node.left, scope);
      const rt = this.checkNode(node.right, scope);
      this.expectType(lt, TBool, node.left.pos, "left operand");
      this.expectType(rt, TBool, node.right.pos, "right operand");
      return TBool;
    }
    if (node.op === "|>") {
      const lt = this.checkNode(node.left, scope);
      const rt = this.checkNode(node.right, scope);
      if (rt.kind === "fun") return rt.result;
      return TAny;
    }
    const lt = this.checkNode(node.left, scope);
    const rt = this.checkNode(node.right, scope);
    switch (node.op) {
      case "==": case "!=": case "<": case ">": case "<=": case ">=":
        return TBool;
      case "->":
        return tTuple([lt, rt]);
      case "::": {
        const elem = rt.kind === "named" && rt.name === "List" ? this.typeEnv.join(lt, rt.args[0] ?? TAny) : lt;
        return tList(elem);
      }
      case "++": {
        if (lt.kind === "named" && lt.name === "List") {
          const elem = rt.kind === "named" && rt.name === "List" ? this.typeEnv.join(lt.args[0] ?? TAny, rt.args[0] ?? TAny) : lt.args[0] ?? TAny;
          return tList(elem);
        }
        if (lt === TString || rt === TString || lt.name === "String" || rt.name === "String") return TString;
        return lt;
      }
      case "+":
        if (lt.name === "String" || rt.name === "String") return TString;
        if (isNumeric(lt) && isNumeric(rt)) return numericJoin(lt, rt);
        if (isAny(lt) || isAny(rt)) return TAny;
        this.error(`cannot add ${showType(lt)} and ${showType(rt)}`, node.pos, "use ++ for lists and + for numbers or strings");
        return TAny;
      case "-": case "*": case "/": case "%":
        if (isNumeric(lt) && isNumeric(rt)) return numericJoin(lt, rt);
        if (isAny(lt) || isAny(rt)) return TAny;
        this.error(`operator ${node.op} needs numbers, got ${showType(lt)} and ${showType(rt)}`, node.pos);
        return TAny;
      default:
        return TAny;
    }
  }
  checkUnary(node, scope) {
    const t = this.checkNode(node.expr, scope);
    if (node.op === "!") {
      this.expectType(t, TBool, node.expr.pos, "operand of !");
      return TBool;
    }
    if (node.op === "-" || node.op === "+") {
      if (!isNumeric(t) && !isAny(t)) this.error(`unary ${node.op} needs a number, got ${showType(t)}`, node.pos);
      return t;
    }
    return t;
  }
  methodType(receiverType, name) {
    if (!receiverType) return null;
    if (receiverType.kind === "named") {
      const elem = receiverType.args[0] ?? TAny;
      if (receiverType.name === "List" || receiverType.name === "Vector" || receiverType.name === "Seq") {
        const table = {
          length: TInt, size: TInt, isEmpty: TBool, nonEmpty: TBool, head: elem,
          headOption: tOption(elem), last: elem, tail: tList(elem), reverse: tList(elem),
          sum: elem, product: elem, min: elem, max: elem, sorted: tList(elem),
          distinct: tList(elem), toSet: tSet(elem), mkString: TString, toString: TString,
          map: tFun([tFun([elem], tVar("B"))], tList(tVar("B"))),
          filter: tFun([tFun([elem], TBool)], tList(elem)),
          flatMap: tFun([tFun([elem], tList(tVar("B")))], tList(tVar("B"))),
          foreach: tFun([tFun([elem], TUnit)], TUnit),
          foldLeft: tFun([tVar("B"), tFun([tVar("B"), elem], tVar("B"))], tVar("B")),
          contains: tFun([elem], TBool), exists: tFun([tFun([elem], TBool)], TBool),
          forall: tFun([tFun([elem], TBool)], TBool), find: tFun([tFun([elem], TBool)], tOption(elem)),
          count: tFun([tFun([elem], TBool)], TInt), take: tFun([TInt], tList(elem)),
          drop: tFun([TInt], tList(elem)), zipWithIndex: tList(tTuple([elem, TInt])),
        };
        return table[name] ?? null;
      }
      if (receiverType.name === "Option" || receiverType.name === "Some" || receiverType.name === "None") {
        const table = {
          isDefined: TBool, isEmpty: TBool, isSome: TBool, isNone: TBool, get: elem,
          getOrElse: tFun([elem], elem), map: tFun([tFun([elem], tVar("B"))], tOption(tVar("B"))),
          flatMap: tFun([tFun([elem], tOption(tVar("B")))], tOption(tVar("B"))),
          filter: tFun([tFun([elem], TBool)], tOption(elem)), toList: tList(elem),
          contains: tFun([elem], TBool), toString: TString,
        };
        return table[name] ?? null;
      }
      if (receiverType.name === "Either" || receiverType.name === "Left" || receiverType.name === "Right") {
        const right = receiverType.args[1] ?? receiverType.args[0] ?? TAny;
        const left = receiverType.args[0] ?? TAny;
        const table = {
          isRight: TBool, isLeft: TBool,
          map: tFun([tFun([right], tVar("B"))], tEither(left, tVar("B"))),
          flatMap: tFun([tFun([right], tEither(left, tVar("B")))], tEither(left, tVar("B"))),
          getOrElse: tFun([right], right), toOption: tOption(right), toString: TString,
        };
        return table[name] ?? null;
      }
      if (receiverType.name === "Map") {
        const key = receiverType.args[0] ?? TAny;
        const value = receiverType.args[1] ?? TAny;
        const table = {
          size: TInt, length: TInt, isEmpty: TBool, get: tFun([key], tOption(value)),
          apply: tFun([key], value), contains: tFun([key], TBool),
          keys: tList(key), values: tList(value), toList: tList(tTuple([key, value])),
          getOrElse: tFun([key, value], value), toString: TString,
        };
        return table[name] ?? null;
      }
      if (receiverType.name === "String") {
        const table = {
          length: TInt, size: TInt, isEmpty: TBool, nonEmpty: TBool,
          toUpperCase: TString, toLowerCase: TString, upper: TString, lower: TString,
          trim: TString, reverse: TString, toString: TString, head: TString, tail: TString,
          contains: tFun([TString], TBool), startsWith: tFun([TString], TBool),
          endsWith: tFun([TString], TBool), split: tFun([TString], tList(TString)),
          substring: tFun([TInt, TInt], TString), replace: tFun([TString, TString], TString),
          toInt: TInt, toDouble: TDouble, toList: tList(TString), indexOf: tFun([TString], TInt),
        };
        return table[name] ?? null;
      }
      if (isNumeric(receiverType)) {
        const table = {
          toInt: TInt, toDouble: TDouble, toLong: tName("Long"), toString: TString,
          abs: receiverType, signum: TInt, floor: TInt, ceil: TInt, round: TInt, sqrt: TDouble,
        };
        return table[name] ?? null;
      }
      const cls = this.classes.get(receiverType.name);
      if (cls) {
        const field = cls.fields.find((f) => f.name === name);
        if (field) return field.type;
        const method = cls.methods.get(name);
        if (method) return tFun(method.params, method.result, method.effects);
        for (const parent of cls.parents) {
          const parentType = this.methodType(tName(parent, receiverType.args), name);
          if (parentType) return parentType;
        }
        if (name === "toString") return TString;
        if (name === "copy" && cls.isCase) return tFun(cls.fields.map((f) => f.type), tName(cls.name, receiverType.args));
      }
    }
    if (receiverType.kind === "tuple" && /^_\d+$/.test(name)) {
      const idx = parseInt(name.slice(1), 10) - 1;
      return receiverType.items[idx] ?? TAny;
    }
    if (name === "toString") return TString;
    return null;
  }
  checkSelect(node, scope) {
    if (node.target.kind === "Ident" && this.classes.has(node.target.name)) {
      const cls = this.classes.get(node.target.name);
      const method = cls.methods.get(node.name);
      if (method) return tFun(method.params, method.result, method.effects);
      const field = cls.fields.find((f) => f.name === node.name);
      if (field) return field.type;
      return TAny;
    }
    const targetType = this.checkNode(node.target, scope);
    const mt = this.methodType(targetType, node.name);
    if (mt) return mt;
    if (!isAny(targetType)) {
      this.bag.warn(`unknown member '${node.name}' on ${showType(targetType)}`, node.pos, null, "W320");
    }
    return TAny;
  }
  checkCall(node, scope) {
    const argTypes = node.args.map((a) => {
      if (a.value.kind === "Lambda") return null;
      return this.checkNode(a.value, scope);
    });
    let calleeType;
    let calleeName = null;
    if (node.callee.kind === "Ident") {
      calleeName = node.callee.name;
      if (BUILTIN_TYPES[calleeName] && !this.classes.has(calleeName)) {
        return this.checkBuiltinCtor(calleeName, node, scope, argTypes);
      }
      if (this.classes.has(calleeName)) {
        return this.checkConstructor(calleeName, node, scope, argTypes);
      }
      calleeType = this.checkNode(node.callee, scope);
    } else if (node.callee.kind === "Select") {
      calleeName = node.callee.name;
      calleeType = this.checkSelect(node.callee, scope);
    } else {
      calleeType = this.checkNode(node.callee, scope);
    }
    node.args.forEach((a, i) => {
      if (a.value.kind === "Lambda") {
        const expected = calleeType?.kind === "fun" ? calleeType.params[i] : null;
        argTypes[i] = this.checkLambda(a.value, scope, expected?.kind === "fun" ? expected : null);
      }
    });
    if (!calleeType || calleeType.kind !== "fun") return TAny;
    const subst = new Map();
    const required = calleeType.params.length;
    const given = node.args.length;
    const flexible = ["println", "print", "str", "List", "Set", "Map"].includes(calleeName);
    if (!flexible && given > required && required > 0) {
      this.error(`${calleeName ?? "function"} takes ${required} argument(s) but ${given} were given`, node.pos, null, ErrorCodes.Arity);
    }
    node.args.forEach((a, i) => {
      const paramType = calleeType.params[i];
      if (!paramType) return;
      unify(paramType, argTypes[i], subst, this.typeEnv);
      const expected = substitute(paramType, subst);
      if (!a.name) this.expectType(argTypes[i], expected, a.value.pos, `argument ${i + 1} of ${calleeName ?? "function"}`);
    });
    if (calleeType.effects) this.currentEffects = rowUnion(this.currentEffects, calleeType.effects);
    return substitute(calleeType.result, subst);
  }
  checkBuiltinCtor(name, node, scope, argTypes) {
    node.args.forEach((a, i) => {
      if (a.value.kind === "Lambda") argTypes[i] = this.checkLambda(a.value, scope, null);
    });
    switch (name) {
      case "List": case "Vector": case "Seq": case "Array": {
        const elem = argTypes.reduce((a, b) => this.typeEnv.join(a, b), TNothing);
        return tList(elem);
      }
      case "Set": {
        const elem = argTypes.reduce((a, b) => this.typeEnv.join(a, b), TNothing);
        return tSet(elem);
      }
      case "Map": {
        let key = TNothing; let value = TNothing;
        for (const t of argTypes) {
          if (t?.kind === "tuple" && t.items.length === 2) {
            key = this.typeEnv.join(key, t.items[0]);
            value = this.typeEnv.join(value, t.items[1]);
          }
        }
        return tMap(key, value);
      }
      case "Some": return tOption(argTypes[0] ?? TAny);
      case "None": return tOption(TAny);
      case "Nil": return tList(TAny);
      case "Left": return tEither(argTypes[0] ?? TAny, TAny);
      case "Right": return tEither(TAny, argTypes[0] ?? TAny);
      default: return TAny;
    }
  }
  checkConstructor(name, node, scope, argTypes) {
    const cls = this.classes.get(name);
    node.args.forEach((a, i) => {
      if (a.value.kind === "Lambda") argTypes[i] = this.checkLambda(a.value, scope, null);
    });
    const params = cls.node?.params ?? cls.fields.map((f) => ({ name: f.name, type: f.type }));
    const subst = new Map();
    (cls.typeParams ?? []).forEach((tp, i) => {
      if (node.typeArgs?.[i]) subst.set(tp, node.typeArgs[i]);
    });
    node.args.forEach((a, i) => {
      let param = null;
      if (a.name) param = params.find((p) => p.name === a.name);
      else param = params[i];
      if (!param) {
        if (params.length > 0) this.error(`${name} constructor has no parameter ${a.name ?? i + 1}`, a.value.pos, null, ErrorCodes.Arity);
        return;
      }
      unify(param.type ?? TAny, argTypes[i], subst, this.typeEnv);
      this.expectType(argTypes[i], substitute(param.type ?? TAny, subst), a.value.pos, `argument ${param.name} of ${name}`);
    });
    const typeArgs = (cls.typeParams ?? []).map((tp) => subst.get(tp) ?? TAny);
    return tName(name, typeArgs);
  }
  checkLambda(node, scope, expected) {
    const lambdaScope = scope.child();
    const paramTypes = node.params.map((p, i) => {
      const t = p.type ?? expected?.params?.[i] ?? TAny;
      this.checkTypeKnown(p.type, p.pos ?? node.pos);
      lambdaScope.define(p.name, { type: t, mutable: false, kind: "param" });
      return t;
    });
    const savedEffects = this.currentEffects;
    this.currentEffects = emptyRow();
    const bodyType = this.checkNode(node.body, lambdaScope);
    const lambdaEffects = this.currentEffects;
    this.currentEffects = savedEffects;
    return tFun(paramTypes, bodyType, lambdaEffects);
  }
  checkIf(node, scope) {
    const condType = this.checkNode(node.cond, scope);
    this.expectType(condType, TBool, node.cond.pos, "if condition");
    const thenType = this.checkNode(node.thenBranch, scope);
    if (!node.elseBranch) return TUnit;
    const elseType = this.checkNode(node.elseBranch, scope);
    return this.typeEnv.join(thenType, elseType);
  }
  checkWhile(node, scope) {
    const condType = this.checkNode(node.cond, scope);
    this.expectType(condType, TBool, node.cond.pos, "while condition");
    this.loopDepth++;
    this.checkNode(node.body, scope);
    this.loopDepth--;
    return TUnit;
  }
  elementTypeOf(t) {
    if (!t) return TAny;
    if (t.kind === "named" && ["List", "Set", "Option", "Seq", "Vector"].includes(t.name)) return t.args[0] ?? TAny;
    if (t.kind === "named" && t.name === "Map") return tTuple([t.args[0] ?? TAny, t.args[1] ?? TAny]);
    if (t.name === "String") return TString;
    return TAny;
  }
  bindPattern(pattern, scrutineeType, scope, pos) {
    if (!pattern) return;
    switch (pattern.kind) {
      case "PatternVar":
        scope.define(pattern.name, { type: scrutineeType ?? TAny, mutable: false, kind: "pattern" });
        break;
      case "PatternWildcard":
        break;
      case "PatternLit":
        break;
      case "PatternCtor": {
        const cls = this.classes.get(pattern.name);
        if (pattern.name === "Some") {
          const elem = scrutineeType?.args?.[0] ?? TAny;
          pattern.args.forEach((a) => this.bindPattern(a, elem, scope, pos));
        } else if (pattern.name === "Left" || pattern.name === "Right") {
          const elem = pattern.name === "Left" ? scrutineeType?.args?.[0] ?? TAny : scrutineeType?.args?.[1] ?? scrutineeType?.args?.[0] ?? TAny;
          pattern.args.forEach((a) => this.bindPattern(a, elem, scope, pos));
        } else if (pattern.name === "List") {
          const elem = scrutineeType?.args?.[0] ?? TAny;
          pattern.args.forEach((a) => this.bindPattern(a, elem, scope, pos));
        } else if (cls) {
          const fields = cls.node?.params ?? cls.fields;
          pattern.args.forEach((a, i) => this.bindPattern(a, fields[i]?.type ?? TAny, scope, pos));
        } else if (!["None", "Nil"].includes(pattern.name)) {
          this.bag.warn(`unknown constructor '${pattern.name}' in pattern`, pattern.pos, didYouMean(pattern.name, [...this.classes.keys(), "Some", "None", "Left", "Right", "List", "Nil"]), "W350");
          pattern.args.forEach((a) => this.bindPattern(a, TAny, scope, pos));
        }
        break;
      }
      case "PatternTuple":
        pattern.items.forEach((a, i) => this.bindPattern(a, scrutineeType?.items?.[i] ?? TAny, scope, pos));
        break;
      case "PatternCons": {
        const elem = scrutineeType?.args?.[0] ?? TAny;
        this.bindPattern(pattern.head, elem, scope, pos);
        this.bindPattern(pattern.tail, scrutineeType ?? tList(elem), scope, pos);
        break;
      }
      case "PatternAlt":
        pattern.options.forEach((o) => this.bindPattern(o, scrutineeType, scope, pos));
        break;
      case "PatternTyped":
        if (pattern.name) scope.define(pattern.name, { type: pattern.type ?? scrutineeType ?? TAny, mutable: false, kind: "pattern" });
        if (pattern.inner) this.bindPattern(pattern.inner, scrutineeType, scope, pos);
        break;
      default:
        break;
    }
  }
  checkMatch(node, scope) {
    const scrutineeType = this.checkNode(node.scrutinee, scope);
    let result = TNothing;
    let hasWildcard = false;
    const covered = new Set();
    for (const clause of node.cases) {
      const caseScope = scope.child();
      this.bindPattern(clause.pattern, scrutineeType, caseScope, clause.pos);
      if (isWildcardPattern(clause.pattern) || clause.pattern.kind === "PatternVar") hasWildcard = true;
      const ctor = patternConstructorName(clause.pattern);
      if (ctor) covered.add(ctor);
      if (clause.pattern.kind === "PatternAlt") {
        for (const o of clause.pattern.options) {
          const c = patternConstructorName(o);
          if (c) covered.add(c);
        }
      }
      if (clause.guard) {
        const guardType = this.checkNode(clause.guard, caseScope);
        this.expectType(guardType, TBool, clause.guard.pos, "match guard");
      }
      const bodyType = this.checkNode(clause.body, caseScope);
      result = this.typeEnv.join(result, bodyType);
    }
    if (!hasWildcard && scrutineeType?.kind === "named") {
      const name = scrutineeType.name;
      let expected = null;
      if (name === "Option" || name === "Some" || name === "None") expected = ["Some", "None"];
      else if (name === "Either" || name === "Left" || name === "Right") expected = ["Left", "Right"];
      else if (name === "Boolean") expected = [];
      else if (this.classes.get(name)?.isSealed) expected = this.sealedChildren.get(name) ?? [];
      if (expected && expected.length) {
        const missing = expected.filter((c) => !covered.has(c));
        if (missing.length) {
          this.error(`match on ${showType(scrutineeType)} is not exhaustive: missing ${missing.join(", ")}`,
            node.pos, `add case ${missing[0]}... or a wildcard case _ => ...`, ErrorCodes.Exhaustive);
        }
      }
    }
    return result;
  }
  checkTry(node, scope) {
    const bodyType = this.checkNode(node.body, scope);
    let result = bodyType;
    for (const clause of node.catchCases) {
      const caseScope = scope.child();
      this.bindPattern(clause.pattern, TAny, caseScope, clause.pos);
      if (clause.guard) this.checkNode(clause.guard, caseScope);
      const catchType = this.checkNode(clause.body, caseScope);
      result = this.typeEnv.join(result, catchType);
    }
    if (node.finallyBody) this.checkNode(node.finallyBody, scope);
    return result;
  }
  checkReturn(node, scope) {
    const t = node.expr ? this.checkNode(node.expr, scope) : TUnit;
    if (this.currentReturnType) this.expectType(t, this.currentReturnType, node.pos, "returned value");
    return TNothing;
  }
  checkAssign(node, scope) {
    const valueType = this.checkNode(node.value, scope);
    if (node.target.kind === "Ident") {
      const info = scope.lookup(node.target.name);
      if (!info) {
        this.error(`unknown name '${node.target.name}' in assignment`, node.target.pos, didYouMean(node.target.name, scope.names()), ErrorCodes.UnknownName);
      } else if (!info.mutable) {
        this.error(`cannot reassign ${info.kind} ${node.target.name}`, node.pos, `declare it with var if it needs to change`, ErrorCodes.Immutable);
      } else {
        this.expectType(valueType, info.type, node.pos, `assignment to ${node.target.name}`);
      }
    } else if (node.target.kind === "Select") {
      const targetType = this.checkNode(node.target.target, scope);
      const cls = targetType?.kind === "named" ? this.classes.get(targetType.name) : null;
      const field = cls?.fields.find((f) => f.name === node.target.name);
      if (field && !field.mutable) {
        this.error(`cannot reassign val field ${node.target.name}`, node.pos, "declare the field with var", ErrorCodes.Immutable);
      }
      if (field) this.expectType(valueType, field.type, node.pos, `assignment to ${node.target.name}`);
    }
    return TUnit;
  }
  checkForComp(node, scope) {
    let currentScope = scope;
    let lastElem = TAny;
    for (const gen of node.generators) {
      if (gen.kind === "guard") {
        const gt = this.checkNode(gen.expr, currentScope);
        this.expectType(gt, TBool, gen.expr.pos, "for-comprehension guard");
      } else if (gen.kind === "gen") {
        const collType = this.checkNode(gen.expr, currentScope);
        lastElem = this.elementTypeOf(collType);
        const child = currentScope.child();
        this.bindPattern(gen.pattern, lastElem, child, gen.pos);
        currentScope = child;
      } else if (gen.kind === "val") {
        const valueType = this.checkNode(gen.expr, currentScope);
        const child = currentScope.child();
        this.bindPattern(gen.pattern, valueType, child, gen.pos);
        currentScope = child;
      }
    }
    if (node.yieldBody) {
      const bodyType = this.checkNode(node.yieldBody, currentScope);
      return tList(bodyType);
    }
    if (node.body) this.checkNode(node.body, currentScope);
    return TUnit;
  }
  checkPerform(node, scope) {
    const argTypes = node.args.map((a) => this.checkNode(a.value, scope));
    let effect = node.effect;
    if (!effect) {
      const found = this.effects.findEffectForOp(node.op);
      if (found.length === 1) effect = found[0];
      else {
        this.error(`perform ${node.op} needs an effect name`, node.pos, "write perform Effect.op(...)", ErrorCodes.Effect);
        return TAny;
      }
    }
    if (!this.effects.has(effect)) {
      this.error(`unknown effect '${effect}'`, node.pos, didYouMean(effect, this.effects.effectNames()) ?? `declare it with effect ${effect} { ... }`, ErrorCodes.Effect);
      return TAny;
    }
    if (!this.effects.hasOp(effect, node.op)) {
      this.error(`effect ${effect} has no operation '${node.op}'`, node.pos,
        didYouMean(node.op, this.effects.opNames(effect)) ?? `operations are: ${this.effects.opNames(effect).join(", ")}`, ErrorCodes.Effect);
      return TAny;
    }
    this.currentEffects = rowUnion(this.currentEffects, { effects: new Set([effect]), rowVar: null });
    const op = this.effects.get(effect).ops.get(node.op);
    const returnType = op.returnType;
    if (typeof returnType === "string") {
      if (returnType === "Unit") return TUnit;
      if (returnType === "Boolean") return TBool;
      if (returnType === "String") return TString;
      if (returnType === "Int") return TInt;
      if (returnType === "Nothing") return TNothing;
      return TAny;
    }
    return returnType ?? TAny;
  }
  handlerEffectOf(node, scope) {
    if (node.clauses) {
      const first = node.clauses.find((c) => !c.isReturn && c.effect);
      return first?.effect ?? null;
    }
    if (node.handlerExpr?.kind === "Call" && node.handlerExpr.callee.kind === "Ident") {
      const table = {
        stateHandler: "State", stateHandlerWithFinal: "State", readerHandler: "Reader",
        writerHandler: "Writer", exceptionHandler: "Exception", optionHandler: "Exception",
        asyncHandler: "Async", asyncHandlerWithTime: "Async", nondetHandler: "Nondet",
        choiceHandler: "Choice", ioHandler: "IO",
      };
      return table[node.handlerExpr.callee.name] ?? null;
    }
    if (node.handlerExpr?.kind === "Ident") return null;
    return null;
  }
  checkHandle(node, scope) {
    const handledEffect = this.handlerEffectOf(node, scope);
    const savedEffects = this.currentEffects;
    this.currentEffects = emptyRow();
    const bodyType = this.checkNode(node.body, scope);
    const bodyEffects = this.currentEffects;
    this.currentEffects = savedEffects;
    let resultType = bodyType;
    if (node.handlerExpr) this.checkNode(node.handlerExpr, scope);
    if (node.clauses) {
      for (const clause of node.clauses) {
        const clauseScope = scope.child();
        if (clause.isReturn) {
          clauseScope.define(clause.params[0] ?? "_", { type: bodyType, mutable: false, kind: "pattern" });
          const clauseType = this.checkNode(clause.body, clauseScope);
          resultType = clauseType;
        } else {
          const effect = clause.effect ?? handledEffect;
          if (effect && !this.effects.has(effect)) {
            this.error(`handler for unknown effect '${effect}'`, clause.pos, didYouMean(effect, this.effects.effectNames()), ErrorCodes.Effect);
          } else if (effect && !this.effects.hasOp(effect, clause.op)) {
            this.error(`effect ${effect} has no operation '${clause.op}' to handle`, clause.pos,
              `operations are: ${this.effects.opNames(effect).join(", ")}`, ErrorCodes.Effect);
          }
          for (const param of clause.params) clauseScope.define(param, { type: TAny, mutable: false, kind: "param" });
          clauseScope.define("resume", { type: tFun([TAny], resultType), mutable: false, kind: "def" });
          this.checkNode(clause.body, clauseScope);
        }
      }
    }
    if (handledEffect === "Writer") resultType = tTuple([bodyType, tList(TAny)]);
    if (handledEffect === "Exception" && node.handlerExpr) resultType = tEither(TAny, bodyType);
    if (handledEffect === "Nondet" || handledEffect === "Choice") resultType = tList(bodyType);
    const remaining = handledEffect ? rowWithout(bodyEffects, handledEffect) : bodyEffects;
    this.currentEffects = rowUnion(this.currentEffects, remaining);
    return resultType;
  }
}
export function check(program, source = null, bag = new DiagnosticBag(source), options = {}) {
  const checker = new Checker(source, bag, options);
  const result = checker.checkProgram(program);
  return { ...result, checker, diagnostics: bag };
}
