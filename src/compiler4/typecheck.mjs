import { DiagnosticBag, Codes } from "./diagnostics.mjs";
import {
  freshVar,
  conType,
  refType,
  fnType,
  tupleType,
  arrayType,
  unitType,
  intType,
  floatType,
  boolType,
  stringType,
  strType,
  charType,
  optionType,
  resultType,
  neverType,
  prune,
  unify,
  tryUnify,
  typeToString,
  isCopyType,
  derefType,
  baseTypeName,
  cloneType,
  generalize,
  freeVars,
  defaultNumeric,
  PRIMITIVES,
  INT_TYPES,
  FLOAT_TYPES,
  Scheme,
} from "./types.mjs";
export const BUILTIN_FUNCTIONS = new Set([
  "println",
  "print",
  "eprintln",
  "panic",
  "assert",
  "len",
  "to_string",
  "abs",
  "min",
  "max",
  "sqrt",
  "floor",
  "ceil",
  "pow",
  "clone",
  "str_len",
  "int_to_string",
  "parse_int",
  "exit",
]);
export const BUILTIN_METHODS = new Set([
  "len",
  "is_empty",
  "push",
  "pop",
  "clone",
  "unwrap",
  "unwrap_or",
  "is_some",
  "is_none",
  "is_ok",
  "is_err",
  "to_string",
  "contains",
  "iter",
  "into_iter",
  "trim",
  "to_uppercase",
  "to_lowercase",
  "abs",
  "sqrt",
  "pow",
  "min",
  "max",
  "map",
  "expect",
  "ok",
  "err",
  "first",
  "last",
  "get",
  "insert",
  "remove",
  "clear",
  "sum",
]);
function levenshtein(a, b) {
  const rows = [];
  for (let i = 0; i <= a.length; i += 1) {
    rows.push([i]);
  }
  for (let j = 0; j <= b.length; j += 1) {
    rows[0][j] = j;
  }
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
    }
  }
  return rows[a.length][b.length];
}
export function suggestName(name, candidates) {
  let best = null;
  let bestDist = 3;
  for (const candidate of candidates) {
    const dist = levenshtein(name, candidate);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}
export class Env {
  constructor(parent) {
    this.parent = parent || null;
    this.vars = new Map();
  }
  define(name, entry) {
    this.vars.set(name, entry);
    return entry;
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
  has(name) {
    return this.lookup(name) !== null;
  }
  child() {
    return new Env(this);
  }
  allNames(out) {
    const acc = out || new Set();
    for (const name of this.vars.keys()) {
      acc.add(name);
    }
    if (this.parent) {
      this.parent.allNames(acc);
    }
    return acc;
  }
  freeVarIds(out) {
    const acc = out || new Set();
    for (const entry of this.vars.values()) {
      if (entry.type) {
        for (const id of freeVars(entry.type).keys()) {
          acc.add(id);
        }
      }
    }
    if (this.parent) {
      this.parent.freeVarIds(acc);
    }
    return acc;
  }
}
export class TypeChecker {
  constructor(ast, bag) {
    this.ast = ast;
    this.bag = bag || new DiagnosticBag();
    this.structs = new Map();
    this.enums = new Map();
    this.traits = new Map();
    this.functions = new Map();
    this.methods = new Map();
    this.impls = [];
    this.aliases = new Map();
    this.consts = new Map();
    this.copyNames = new Set();
    this.variantIndex = new Map();
    this.currentReturn = null;
    this.currentSelfType = null;
    this.loopBreakTypes = [];
    this.inFunction = null;
    this.registerPrelude();
  }
  registerPrelude() {
    const tVar = freshVar({ name: "T" });
    this.enums.set("Option", {
      kind: "Enum",
      name: "Option",
      generics: [{ name: "T" }],
      variants: [
        { name: "Some", fields: [{ form: "path", name: "T", args: [] }] },
        { name: "None", fields: [] },
      ],
      derives: ["Clone"],
      prelude: true,
    });
    this.enums.set("Result", {
      kind: "Enum",
      name: "Result",
      generics: [{ name: "T" }, { name: "E" }],
      variants: [
        { name: "Ok", fields: [{ form: "path", name: "T", args: [] }] },
        { name: "Err", fields: [{ form: "path", name: "E", args: [] }] },
      ],
      derives: ["Clone"],
      prelude: true,
    });
    void tVar;
    this.rebuildVariantIndex();
  }
  rebuildVariantIndex() {
    this.variantIndex = new Map();
    for (const enumDecl of this.enums.values()) {
      for (const variant of enumDecl.variants) {
        if (!this.variantIndex.has(variant.name)) {
          this.variantIndex.set(variant.name, []);
        }
        this.variantIndex.get(variant.name).push({ enumDecl, variant });
      }
    }
  }
  check() {
    this.collectDeclarations(this.ast.items);
    this.rebuildVariantIndex();
    this.registerSignatures(this.ast.items);
    this.validateTraitImpls();
    this.checkBodies(this.ast.items);
    return {
      diagnostics: this.bag,
      structs: this.structs,
      enums: this.enums,
      traits: this.traits,
      functions: this.functions,
      methods: this.methods,
      impls: this.impls,
      copyNames: this.copyNames,
    };
  }
  collectDeclarations(items) {
    for (const item of items) {
      if (item.kind === "Mod") {
        this.collectDeclarations(item.items);
        continue;
      }
      if (item.kind === "Struct") {
        if (this.structs.has(item.name) || this.enums.has(item.name)) {
          this.bag.error(
            Codes.DuplicateDef,
            "the name `" + item.name + "` is defined multiple times",
            item.nameSpan || item.span,
          );
        }
        this.structs.set(item.name, item);
        if ((item.derives || []).includes("Copy")) {
          this.copyNames.add(item.name);
        }
        continue;
      }
      if (item.kind === "Enum") {
        if (this.enums.has(item.name) && !this.enums.get(item.name).prelude) {
          this.bag.error(
            Codes.DuplicateDef,
            "the name `" + item.name + "` is defined multiple times",
            item.nameSpan || item.span,
          );
        }
        this.enums.set(item.name, item);
        if ((item.derives || []).includes("Copy")) {
          this.copyNames.add(item.name);
        }
        continue;
      }
      if (item.kind === "Trait") {
        this.traits.set(item.name, item);
        continue;
      }
      if (item.kind === "TypeAlias") {
        this.aliases.set(item.name, item);
        continue;
      }
      if (item.kind === "Impl") {
        this.impls.push(item);
        continue;
      }
      if (item.kind === "Const") {
        this.consts.set(item.name, item);
      }
    }
  }
  genericMapFor(generics) {
    const map = new Map();
    for (const generic of generics || []) {
      map.set(generic.name, freshVar({ name: generic.name }));
    }
    return map;
  }
  resolveType(node, genericMap, selfType) {
    if (!node) {
      return freshVar();
    }
    if (node.form === "unit") {
      return unitType();
    }
    if (node.form === "never") {
      return neverType();
    }
    if (node.form === "ref") {
      const inner = this.resolveType(node.inner, genericMap, selfType);
      return refType(node.mut, inner, node.lifetime);
    }
    if (node.form === "tuple") {
      const items = node.items.map((item) => this.resolveType(item, genericMap, selfType));
      return tupleType(items);
    }
    if (node.form === "array") {
      return arrayType(this.resolveType(node.inner, genericMap, selfType));
    }
    if (node.form === "fn") {
      const params = node.params.map((p) => this.resolveType(p, genericMap, selfType));
      const ret = this.resolveType(node.ret, genericMap, selfType);
      return fnType(params, ret);
    }
    if (node.form === "path") {
      const name = node.name;
      if (name === "Self" && selfType) {
        return selfType;
      }
      if (genericMap && genericMap.has(name)) {
        return genericMap.get(name);
      }
      if (this.aliases.has(name)) {
        const alias = this.aliases.get(name);
        const aliasMap = new Map();
        const aliasGenerics = alias.generics || [];
        for (let i = 0; i < aliasGenerics.length; i += 1) {
          const argNode = node.args[i];
          if (argNode) {
            aliasMap.set(aliasGenerics[i].name, this.resolveType(argNode, genericMap, selfType));
          } else {
            aliasMap.set(aliasGenerics[i].name, freshVar());
          }
        }
        return this.resolveType(alias.target, aliasMap, selfType);
      }
      const args = (node.args || []).map((arg) => this.resolveType(arg, genericMap, selfType));
      if (PRIMITIVES.has(name)) {
        return conType(name, []);
      }
      if (name === "Vec") {
        return arrayType(args[0] || freshVar());
      }
      if (name === "Box" || name === "Rc" || name === "Arc") {
        return args[0] || freshVar();
      }
      if (this.structs.has(name)) {
        const decl = this.structs.get(name);
        const padded = this.padArgs(args, (decl.generics || []).length);
        return conType(name, padded);
      }
      if (this.enums.has(name)) {
        const decl = this.enums.get(name);
        const padded = this.padArgs(args, (decl.generics || []).length);
        return conType(name, padded);
      }
      if (/^[A-Z]$/.test(name) || /^[A-Z][A-Za-z0-9]*$/.test(name) && name.length <= 2) {
        return freshVar({ name });
      }
      const candidates = [
        ...this.structs.keys(),
        ...this.enums.keys(),
        ...PRIMITIVES,
        "Vec",
        "Option",
        "Result",
      ];
      const suggestion = suggestName(name, candidates);
      const diag = this.bag.error(
        Codes.UnknownType,
        "cannot find type `" + name + "` in this scope",
        node.span,
      );
      if (suggestion) {
        diag.withHelp("a type with a similar name exists: `" + suggestion + "`");
      }
      return freshVar({ name });
    }
    return freshVar();
  }
  padArgs(args, count) {
    const out = [...args];
    while (out.length < count) {
      out.push(freshVar());
    }
    return out;
  }
  selfTypeForImpl(impl) {
    const genericMap = this.genericMapFor(impl.generics);
    const type = this.resolveType(impl.typeNode, genericMap, null);
    return { type, genericMap };
  }
  signatureForFn(decl, selfType, extraGenerics) {
    const genericMap = this.genericMapFor(decl.generics);
    if (extraGenerics) {
      for (const [key, value] of extraGenerics.entries()) {
        if (!genericMap.has(key)) {
          genericMap.set(key, value);
        }
      }
    }
    const paramTypes = [];
    const inputRefs = [];
    for (const param of decl.params) {
      if (param.isSelf) {
        let selfParamType = selfType || freshVar();
        if (param.selfRef) {
          const lifetime = param.lifetime || null;
          selfParamType = refType(param.selfMut, selfParamType, lifetime);
          inputRefs.push({ lifetime, isSelf: true, param });
        }
        paramTypes.push(selfParamType);
        param.resolvedType = selfParamType;
        continue;
      }
      let paramType = null;
      if (param.typeNode) {
        paramType = this.resolveType(param.typeNode, genericMap, selfType);
      } else {
        paramType = freshVar();
      }
      paramTypes.push(paramType);
      param.resolvedType = paramType;
      this.collectInputRefs(paramType, inputRefs, param);
    }
    let returnType = null;
    if (decl.returnType) {
      returnType = this.resolveType(decl.returnType, genericMap, selfType);
    } else {
      returnType = unitType();
    }
    this.checkLifetimeElision(decl, inputRefs, returnType);
    const type = fnType(paramTypes, returnType);
    const quantified = [];
    for (const variable of genericMap.values()) {
      quantified.push(variable);
    }
    for (const variable of freeVars(type).values()) {
      if (!quantified.some((q) => q.id === variable.id)) {
        if (variable.name && /^[A-Z]/.test(variable.name)) {
          quantified.push(variable);
        }
      }
    }
    return {
      type,
      paramTypes,
      returnType,
      genericMap,
      scheme: new Scheme(quantified, type),
    };
  }
  collectInputRefs(type, out, param) {
    const p = prune(type);
    if (!p) {
      return;
    }
    if (p.kind === "ref") {
      out.push({ lifetime: p.lifetime, isSelf: false, param });
      return;
    }
    if (p.kind === "con") {
      for (const arg of p.args) {
        this.collectInputRefs(arg, out, param);
      }
    }
  }
  checkLifetimeElision(decl, inputRefs, returnType) {
    const ret = prune(returnType);
    if (!ret || ret.kind !== "ref") {
      return;
    }
    if (ret.lifetime) {
      const declared = new Set(decl.lifetimes || []);
      const fromInputs = new Set(inputRefs.map((r) => r.lifetime).filter(Boolean));
      if (!declared.has(ret.lifetime) && !fromInputs.has(ret.lifetime)) {
        const diag = this.bag.error(
          Codes.LifetimeMismatch,
          "use of undeclared lifetime name `'" + ret.lifetime + "`",
          decl.returnType ? decl.returnType.span : decl.span,
        );
        diag.withHelp("declare the lifetime in the generic parameter list");
      }
      return;
    }
    const selfRef = inputRefs.find((r) => r.isSelf);
    if (selfRef) {
      ret.lifetime = selfRef.lifetime || "self";
      decl.elidedLifetime = ret.lifetime;
      return;
    }
    if (inputRefs.length === 1) {
      ret.lifetime = inputRefs[0].lifetime || "a";
      decl.elidedLifetime = ret.lifetime;
      return;
    }
    if (inputRefs.length === 0) {
      return;
    }
    const diag = this.bag.error(
      Codes.MissingLifetime,
      "missing lifetime specifier",
      decl.returnType ? decl.returnType.span : decl.span,
    );
    diag.note("this function's return type contains a borrowed value, but the signature does not say which input it is borrowed from");
    diag.withHelp("consider introducing a named lifetime parameter");
  }
  registerSignatures(items) {
    for (const item of items) {
      if (item.kind === "Mod") {
        this.registerSignatures(item.items);
        continue;
      }
      if (item.kind === "Fn") {
        if (this.functions.has(item.name)) {
          this.bag.error(
            Codes.DuplicateDef,
            "the name `" + item.name + "` is defined multiple times",
            item.nameSpan || item.span,
          );
        }
        const sig = this.signatureForFn(item, null, null);
        item.signature = sig;
        this.functions.set(item.name, { decl: item, sig, mangled: item.name });
        continue;
      }
      if (item.kind === "Impl") {
        const { type: selfType, genericMap } = this.selfTypeForImpl(item);
        item.selfType = selfType;
        const typeName = item.typeName || baseTypeName(selfType);
        if (!this.methods.has(typeName)) {
          this.methods.set(typeName, new Map());
        }
        for (const method of item.methods) {
          const sig = this.signatureForFn(method, selfType, genericMap);
          method.signature = sig;
          method.ownerType = typeName;
          method.traitName = item.traitName;
          const mangled = item.traitName
            ? typeName + "__" + item.traitName + "__" + method.name
            : typeName + "__" + method.name;
          method.mangled = mangled;
          const table = this.methods.get(typeName);
          const existing = table.get(method.name);
          if (!existing || !item.traitName) {
            table.set(method.name, { decl: method, sig, mangled, traitName: item.traitName });
          }
          if (!table.has(mangled)) {
            table.set(mangled, { decl: method, sig, mangled, traitName: item.traitName });
          }
        }
      }
    }
  }
  validateTraitImpls() {
    for (const impl of this.impls) {
      if (!impl.traitName) {
        continue;
      }
      const trait = this.traits.get(impl.traitName);
      if (!trait) {
        if (["Clone", "Copy", "Debug", "Display", "Default", "PartialEq", "Eq", "Hash"].includes(impl.traitName)) {
          continue;
        }
        this.bag.error(
          Codes.UnknownType,
          "cannot find trait `" + impl.traitName + "` in this scope",
          impl.span,
        );
        continue;
      }
      for (const required of trait.methods) {
        if (required.body) {
          continue;
        }
        const provided = impl.methods.find((m) => m.name === required.name);
        if (!provided) {
          const diag = this.bag.error(
            Codes.MissingTraitMethod,
            "not all trait items implemented, missing: `" + required.name + "`",
            impl.span,
          );
          diag.note(
            "`" + impl.typeName + "` must implement `" + required.name + "` from trait `" + impl.traitName + "`",
          );
          continue;
        }
        if (provided.params.length !== required.params.length) {
          this.bag.error(
            Codes.TypeMismatch,
            "method `" + required.name + "` has " + provided.params.length +
              " parameters but the trait declaration has " + required.params.length,
            provided.span,
          );
        }
      }
    }
  }
  checkBodies(items) {
    for (const item of items) {
      if (item.kind === "Mod") {
        this.checkBodies(item.items);
        continue;
      }
      if (item.kind === "Fn") {
        this.checkFnBody(item, null);
        continue;
      }
      if (item.kind === "Impl") {
        for (const method of item.methods) {
          this.checkFnBody(method, item.selfType);
        }
        continue;
      }
      if (item.kind === "Trait") {
        for (const method of item.methods) {
          if (method.body) {
            const genericMap = this.genericMapFor(item.generics);
            const selfType = conType("Self", []);
            const sig = this.signatureForFn(method, selfType, genericMap);
            method.signature = sig;
            this.checkFnBody(method, selfType);
          }
        }
        continue;
      }
      if (item.kind === "Const") {
        const env = new Env(null);
        const genericMap = new Map();
        const declared = this.resolveType(item.typeNode, genericMap, null);
        const actual = this.checkExpr(item.value, env);
        this.expectUnify(declared, actual, item.value.span, "mismatched types in constant");
        item.resolvedType = declared;
      }
    }
  }
  checkFnBody(decl, selfType) {
    if (!decl.body) {
      return;
    }
    const sig = decl.signature || this.signatureForFn(decl, selfType, null);
    decl.signature = sig;
    const env = new Env(null);
    for (let i = 0; i < decl.params.length; i += 1) {
      const param = decl.params[i];
      const paramType = sig.paramTypes[i];
      if (param.pattern && param.pattern.kind !== "Binding") {
        this.bindPattern(param.pattern, paramType, env);
      } else {
        env.define(param.name, {
          type: paramType,
          mut: param.mut || Boolean(param.selfMut),
          span: param.span,
          isParam: true,
        });
      }
    }
    const previousReturn = this.currentReturn;
    const previousSelf = this.currentSelfType;
    const previousFn = this.inFunction;
    this.currentReturn = sig.returnType;
    this.currentSelfType = selfType;
    this.inFunction = decl;
    const bodyType = this.checkBlock(decl.body, env);
    this.expectUnify(
      sig.returnType,
      bodyType,
      decl.body.span,
      "mismatched types: expected `" + typeToString(sig.returnType) + "`, found `" + typeToString(bodyType) + "` as the return type of `" + decl.name + "`",
    );
    defaultNumeric(sig.returnType);
    this.currentReturn = previousReturn;
    this.currentSelfType = previousSelf;
    this.inFunction = previousFn;
  }
  expectUnify(expected, actual, span, contextMessage) {
    const err = tryUnify(expected, actual);
    if (err) {
      const message = contextMessage || err.message;
      const diag = this.bag.error(Codes.TypeMismatch, message, span);
      diag.label(span, "expected `" + typeToString(expected) + "`, found `" + typeToString(actual) + "`");
      return false;
    }
    return true;
  }
  checkBlock(block, env) {
    const scope = env.child();
    block.env = scope;
    for (const stmt of block.stmts) {
      this.checkStmt(stmt, scope);
    }
    if (block.expr) {
      const type = this.checkExpr(block.expr, scope);
      block.ty = type;
      return type;
    }
    block.ty = unitType();
    return block.ty;
  }
  checkStmt(stmt, env) {
    if (stmt.kind === "Let") {
      let initType = freshVar();
      if (stmt.init) {
        initType = this.checkExpr(stmt.init, env);
      }
      if (stmt.typeNode) {
        const genericMap = new Map();
        const annotated = this.resolveType(stmt.typeNode, genericMap, this.currentSelfType);
        this.expectUnify(annotated, initType, stmt.init ? stmt.init.span : stmt.span);
        initType = annotated;
      }
      const envFree = env.freeVarIds();
      const scheme = generalize(initType, envFree);
      this.bindPattern(stmt.pattern, initType, env, scheme);
      stmt.ty = initType;
      return unitType();
    }
    if (stmt.kind === "ExprStmt") {
      const type = this.checkExpr(stmt.expr, env);
      stmt.ty = type;
      return unitType();
    }
    if (stmt.kind === "ItemStmt") {
      const item = stmt.item;
      if (item.kind === "Fn") {
        const sig = this.signatureForFn(item, null, null);
        item.signature = sig;
        this.functions.set(item.name, { decl: item, sig, mangled: item.name });
        env.define(item.name, { type: sig.type, scheme: sig.scheme, mut: false, span: item.span });
        this.checkFnBody(item, null);
      }
      return unitType();
    }
    return unitType();
  }
  bindPattern(pattern, type, env, scheme) {
    if (!pattern) {
      return;
    }
    pattern.ty = type;
    if (pattern.kind === "Wildcard") {
      return;
    }
    if (pattern.kind === "Binding") {
      env.define(pattern.name, {
        type,
        scheme: scheme || null,
        mut: Boolean(pattern.mut),
        span: pattern.span,
      });
      if (pattern.sub) {
        this.bindPattern(pattern.sub, type, env);
      }
      return;
    }
    if (pattern.kind === "LiteralPat") {
      if (typeof pattern.value === "number") {
        this.expectUnify(type, Number.isInteger(pattern.value) ? freshVar({ numeric: true }) : floatType(), pattern.span);
      } else if (typeof pattern.value === "boolean") {
        this.expectUnify(type, boolType(), pattern.span);
      } else if (typeof pattern.value === "string") {
        this.expectUnify(type, stringType(), pattern.span);
      }
      return;
    }
    if (pattern.kind === "RefPat") {
      const inner = freshVar();
      this.expectUnify(type, refType(pattern.mut, inner), pattern.span);
      this.bindPattern(pattern.inner, inner, env);
      return;
    }
    if (pattern.kind === "TuplePat") {
      const items = pattern.items.map(() => freshVar());
      this.expectUnify(type, tupleType(items), pattern.span);
      for (let i = 0; i < pattern.items.length; i += 1) {
        this.bindPattern(pattern.items[i], items[i], env);
      }
      return;
    }
    if (pattern.kind === "ArrayPat") {
      const elem = freshVar();
      this.expectUnify(type, arrayType(elem), pattern.span);
      for (const item of pattern.items) {
        this.bindPattern(item, elem, env);
      }
      return;
    }
    if (pattern.kind === "OrPat") {
      for (const alt of pattern.alternatives) {
        this.bindPattern(alt, type, env);
      }
      return;
    }
    if (pattern.kind === "EnumPat") {
      const info = this.lookupVariant(pattern.parts, pattern.span);
      if (!info) {
        for (const arg of pattern.args) {
          this.bindPattern(arg, freshVar(), env);
        }
        return;
      }
      pattern.enumName = info.enumDecl.name;
      pattern.variantName = info.variant.name;
      const enumType = this.instantiateEnumType(info.enumDecl);
      this.expectUnify(type, enumType, pattern.span);
      const subst = this.substForEnum(enumType, info.enumDecl);
      const fieldTypes = info.variant.fields.map((fieldNode) => {
        return this.resolveType(fieldNode, subst, null);
      });
      if (pattern.args.length !== fieldTypes.length) {
        if (!(fieldTypes.length === 0 && pattern.args.length === 0)) {
          this.bag.error(
            Codes.ArgCount,
            "this pattern has " + pattern.args.length + " fields, but the corresponding tuple variant has " + fieldTypes.length + " fields",
            pattern.span,
          );
        }
      }
      for (let i = 0; i < pattern.args.length; i += 1) {
        this.bindPattern(pattern.args[i], fieldTypes[i] || freshVar(), env);
      }
      return;
    }
    if (pattern.kind === "StructPat") {
      const decl = this.structs.get(pattern.name);
      if (!decl) {
        const enumInfo = this.lookupVariant(pattern.parts, pattern.span);
        if (enumInfo && enumInfo.variant.namedFields) {
          pattern.enumName = enumInfo.enumDecl.name;
          pattern.variantName = enumInfo.variant.name;
          const enumType = this.instantiateEnumType(enumInfo.enumDecl);
          this.expectUnify(type, enumType, pattern.span);
          const subst = this.substForEnum(enumType, enumInfo.enumDecl);
          for (const field of pattern.fields) {
            const named = enumInfo.variant.namedFields.find((f) => f.name === field.name);
            if (!named) {
              this.bag.error(Codes.UnknownField, "variant `" + pattern.name + "` has no field named `" + field.name + "`", field.span);
              this.bindPattern(field.pattern, freshVar(), env);
            } else {
              const fieldType = this.resolveType(named.typeNode, subst, null);
              this.bindPattern(field.pattern, fieldType, env);
            }
          }
          return;
        }
        this.bag.error(Codes.UnknownType, "cannot find struct `" + pattern.name + "` in this scope", pattern.span);
        for (const field of pattern.fields) {
          this.bindPattern(field.pattern, freshVar(), env);
        }
        return;
      }
      const structType = this.instantiateStructType(decl);
      this.expectUnify(type, structType, pattern.span);
      const subst = this.substForStruct(structType, decl);
      for (const field of pattern.fields) {
        const declared = decl.fields.find((f) => f.name === field.name);
        if (!declared) {
          this.bag.error(
            Codes.UnknownField,
            "struct `" + pattern.name + "` has no field named `" + field.name + "`",
            field.span,
          );
          this.bindPattern(field.pattern, freshVar(), env);
        } else {
          const fieldType = this.resolveType(declared.typeNode, subst, null);
          this.bindPattern(field.pattern, fieldType, env);
        }
      }
      return;
    }
  }
  instantiateStructType(decl) {
    const args = (decl.generics || []).map(() => freshVar());
    return conType(decl.name, args);
  }
  instantiateEnumType(decl) {
    const args = (decl.generics || []).map(() => freshVar());
    return conType(decl.name, args);
  }
  substForStruct(structType, decl) {
    const map = new Map();
    const p = prune(structType);
    const generics = decl.generics || [];
    for (let i = 0; i < generics.length; i += 1) {
      map.set(generics[i].name, p.args[i] || freshVar());
    }
    return map;
  }
  substForEnum(enumType, decl) {
    const map = new Map();
    const p = prune(enumType);
    const generics = decl.generics || [];
    for (let i = 0; i < generics.length; i += 1) {
      map.set(generics[i].name, p.args[i] || freshVar());
    }
    return map;
  }
  lookupVariant(parts, span) {
    if (parts.length >= 2) {
      const enumName = parts[parts.length - 2];
      const variantName = parts[parts.length - 1];
      const decl = this.enums.get(enumName);
      if (!decl) {
        this.bag.error(Codes.UnknownType, "cannot find type `" + enumName + "` in this scope", span);
        return null;
      }
      const variant = decl.variants.find((v) => v.name === variantName);
      if (!variant) {
        const diag = this.bag.error(
          Codes.UnknownVariant,
          "no variant named `" + variantName + "` found for enum `" + enumName + "`",
          span,
        );
        const suggestion = suggestName(variantName, decl.variants.map((v) => v.name));
        if (suggestion) {
          diag.withHelp("there is a variant with a similar name: `" + suggestion + "`");
        }
        return null;
      }
      return { enumDecl: decl, variant };
    }
    const name = parts[0];
    const candidates = this.variantIndex.get(name) || [];
    if (candidates.length === 1) {
      return candidates[0];
    }
    if (candidates.length > 1) {
      return candidates[0];
    }
    return null;
  }
  builtinFnType(name) {
    switch (name) {
      case "println":
      case "print":
      case "eprintln": {
        return fnType([freshVar()], unitType());
      }
      case "panic": {
        return fnType([stringType()], neverType());
      }
      case "assert": {
        return fnType([boolType()], unitType());
      }
      case "len":
      case "str_len": {
        return fnType([freshVar()], intType());
      }
      case "to_string":
      case "int_to_string": {
        return fnType([freshVar()], stringType());
      }
      case "abs": {
        const numeric = freshVar({ numeric: true });
        return fnType([numeric], numeric);
      }
      case "min":
      case "max": {
        const t = freshVar();
        return fnType([t, t], t);
      }
      case "sqrt":
      case "floor":
      case "ceil": {
        return fnType([floatType()], floatType());
      }
      case "pow": {
        const numeric = freshVar({ numeric: true });
        return fnType([numeric, numeric], numeric);
      }
      case "clone": {
        const t = freshVar();
        return fnType([t], t);
      }
      case "parse_int": {
        return fnType([stringType()], resultType(intType(), stringType()));
      }
      case "exit": {
        return fnType([intType()], neverType());
      }
      default: {
        return fnType([], freshVar());
      }
    }
  }
  checkExpr(expr, env) {
    const type = this.checkExprInner(expr, env);
    expr.ty = type;
    return type;
  }
  checkExprInner(expr, env) {
    switch (expr.kind) {
      case "Int": {
        return freshVar({ numeric: true });
      }
      case "Float": {
        return floatType();
      }
      case "Bool": {
        return boolType();
      }
      case "String": {
        return stringType();
      }
      case "Char": {
        return charType();
      }
      case "Unit": {
        return unitType();
      }
      case "Ident": {
        return this.checkIdent(expr, env);
      }
      case "Path": {
        return this.checkPath(expr, env);
      }
      case "Binary": {
        return this.checkBinary(expr, env);
      }
      case "Unary": {
        const inner = this.checkExpr(expr.expr, env);
        if (expr.op === "!") {
          const p = prune(inner);
          if (p.kind === "con" && p.name === "bool") {
            return boolType();
          }
          this.expectUnify(inner, freshVar({ numeric: true }), expr.span);
          return inner;
        }
        this.expectUnify(inner, freshVar({ numeric: true }), expr.span);
        return inner;
      }
      case "Deref": {
        const inner = this.checkExpr(expr.expr, env);
        const p = prune(inner);
        if (p.kind === "ref") {
          return p.inner;
        }
        if (p.kind === "var") {
          const elem = freshVar();
          this.expectUnify(inner, refType(false, elem), expr.span);
          return elem;
        }
        this.bag.error(Codes.TypeMismatch, "type `" + typeToString(inner) + "` cannot be dereferenced", expr.span);
        return freshVar();
      }
      case "Ref": {
        const inner = this.checkExpr(expr.expr, env);
        return refType(expr.mut, inner, expr.lifetime);
      }
      case "Call": {
        return this.checkCall(expr, env);
      }
      case "MethodCall": {
        return this.checkMethodCall(expr, env);
      }
      case "Field": {
        return this.checkField(expr, env);
      }
      case "TupleIndex": {
        const objType = this.checkExpr(expr.obj, env);
        const base = derefType(objType);
        if (base.kind === "tuple") {
          return base.items[expr.index] || freshVar();
        }
        if (base.kind === "con" && this.structs.has(base.name)) {
          const decl = this.structs.get(base.name);
          const field = decl.fields[expr.index];
          if (field) {
            const subst = this.substForStruct(base, decl);
            return this.resolveType(field.typeNode, subst, null);
          }
        }
        return freshVar();
      }
      case "Index": {
        const objType = this.checkExpr(expr.obj, env);
        const indexType = this.checkExpr(expr.index, env);
        this.expectUnify(indexType, intType(), expr.index.span);
        const base = derefType(objType);
        if (base.kind === "array") {
          return base.inner;
        }
        if (base.kind === "con" && (base.name === "String" || base.name === "str")) {
          return charType();
        }
        if (base.kind === "var") {
          const elem = freshVar();
          this.expectUnify(base, arrayType(elem), expr.span);
          return elem;
        }
        this.bag.error(Codes.NotIndexable, "type `" + typeToString(objType) + "` cannot be indexed", expr.span);
        return freshVar();
      }
      case "StructLit": {
        return this.checkStructLit(expr, env);
      }
      case "ArrayLit": {
        const elem = freshVar();
        for (const item of expr.items) {
          const itemType = this.checkExpr(item, env);
          this.expectUnify(elem, itemType, item.span);
        }
        if (expr.repeat) {
          const repeatType = this.checkExpr(expr.repeat, env);
          this.expectUnify(repeatType, intType(), expr.repeat.span);
        }
        return arrayType(elem);
      }
      case "TupleLit": {
        const items = expr.items.map((item) => this.checkExpr(item, env));
        return tupleType(items);
      }
      case "If": {
        const condType = this.checkExpr(expr.cond, env);
        this.expectUnify(boolType(), condType, expr.cond.span, "mismatched types: expected `bool`, found `" + typeToString(condType) + "`");
        const thenType = this.checkBlock(expr.thenBlock, env);
        if (expr.elseBlock) {
          const elseType = this.checkBlock(expr.elseBlock, env);
          this.expectUnify(thenType, elseType, expr.span, "`if` and `else` have incompatible types");
          return thenType;
        }
        return unitType();
      }
      case "IfLet": {
        const scrutType = this.checkExpr(expr.scrutinee, env);
        const thenEnv = env.child();
        this.bindPattern(expr.pattern, scrutType, thenEnv);
        const thenType = this.checkBlock(expr.thenBlock, thenEnv);
        if (expr.elseBlock) {
          const elseType = this.checkBlock(expr.elseBlock, env);
          this.expectUnify(thenType, elseType, expr.span);
          return thenType;
        }
        return unitType();
      }
      case "Match": {
        return this.checkMatch(expr, env);
      }
      case "While": {
        const condType = this.checkExpr(expr.cond, env);
        this.expectUnify(boolType(), condType, expr.cond.span);
        this.loopBreakTypes.push(unitType());
        this.checkBlock(expr.body, env);
        this.loopBreakTypes.pop();
        return unitType();
      }
      case "WhileLet": {
        const scrutType = this.checkExpr(expr.scrutinee, env);
        const bodyEnv = env.child();
        this.bindPattern(expr.pattern, scrutType, bodyEnv);
        this.loopBreakTypes.push(unitType());
        this.checkBlock(expr.body, bodyEnv);
        this.loopBreakTypes.pop();
        return unitType();
      }
      case "Loop": {
        const breakType = freshVar();
        this.loopBreakTypes.push(breakType);
        this.checkBlock(expr.body, env);
        this.loopBreakTypes.pop();
        return breakType;
      }
      case "For": {
        const iterType = this.checkExpr(expr.iter, env);
        const elemType = this.iterElemType(iterType, expr.iter);
        const bodyEnv = env.child();
        this.bindPattern(expr.pattern, elemType, bodyEnv);
        this.loopBreakTypes.push(unitType());
        this.checkBlock(expr.body, bodyEnv);
        this.loopBreakTypes.pop();
        return unitType();
      }
      case "BlockExpr": {
        return this.checkBlock(expr.block, env);
      }
      case "Closure": {
        return this.checkClosure(expr, env);
      }
      case "Assign": {
        return this.checkAssign(expr, env);
      }
      case "Return": {
        let valueType = unitType();
        if (expr.value) {
          valueType = this.checkExpr(expr.value, env);
        }
        if (this.currentReturn) {
          this.expectUnify(this.currentReturn, valueType, expr.span, "mismatched types in return");
        }
        return neverType();
      }
      case "Break": {
        let valueType = unitType();
        if (expr.value) {
          valueType = this.checkExpr(expr.value, env);
        }
        if (this.loopBreakTypes.length === 0) {
          this.bag.error(Codes.BreakOutside, "`break` outside of a loop", expr.span);
        } else {
          const target = this.loopBreakTypes[this.loopBreakTypes.length - 1];
          this.expectUnify(target, valueType, expr.span);
        }
        return neverType();
      }
      case "Continue": {
        if (this.loopBreakTypes.length === 0) {
          this.bag.error(Codes.BreakOutside, "`continue` outside of a loop", expr.span);
        }
        return neverType();
      }
      case "Range": {
        if (expr.start) {
          const startType = this.checkExpr(expr.start, env);
          this.expectUnify(startType, intType(), expr.start.span);
        }
        if (expr.end) {
          const endType = this.checkExpr(expr.end, env);
          this.expectUnify(endType, intType(), expr.end.span);
        }
        return conType("Range", [intType()]);
      }
      case "Try": {
        const inner = this.checkExpr(expr.expr, env);
        const base = derefType(inner);
        if (base.kind === "con" && base.name === "Option") {
          return base.args[0] || freshVar();
        }
        if (base.kind === "con" && base.name === "Result") {
          return base.args[0] || freshVar();
        }
        if (base.kind === "var") {
          const ok = freshVar();
          const err = freshVar();
          this.expectUnify(base, resultType(ok, err), expr.span);
          return ok;
        }
        this.bag.error(
          Codes.TypeMismatch,
          "the `?` operator can only be applied to values that implement `Try`, found `" + typeToString(inner) + "`",
          expr.span,
        );
        return freshVar();
      }
      case "Cast": {
        this.checkExpr(expr.expr, env);
        const genericMap = new Map();
        return this.resolveType(expr.typeNode, genericMap, this.currentSelfType);
      }
      case "MacroCall": {
        return this.checkMacro(expr, env);
      }
      default: {
        return freshVar();
      }
    }
  }
  iterElemType(iterType, node) {
    const base = derefType(iterType);
    if (base.kind === "array") {
      return base.inner;
    }
    if (base.kind === "con" && base.name === "Range") {
      return intType();
    }
    if (base.kind === "con" && (base.name === "String" || base.name === "str")) {
      return charType();
    }
    if (base.kind === "var") {
      const elem = freshVar();
      this.expectUnify(base, arrayType(elem), node.span);
      return elem;
    }
    this.bag.error(
      Codes.TypeMismatch,
      "`" + typeToString(iterType) + "` is not an iterator",
      node.span,
    );
    return freshVar();
  }
  checkIdent(expr, env) {
    const entry = env.lookup(expr.name);
    if (entry) {
      expr.binding = entry;
      if (entry.scheme) {
        return entry.scheme.instantiate();
      }
      return entry.type;
    }
    if (this.functions.has(expr.name)) {
      expr.callKind = "function";
      expr.resolvedName = expr.name;
      const info = this.functions.get(expr.name);
      return info.sig.scheme.instantiate();
    }
    if (BUILTIN_FUNCTIONS.has(expr.name)) {
      expr.callKind = "builtin";
      expr.resolvedName = expr.name;
      return this.builtinFnType(expr.name);
    }
    if (this.consts.has(expr.name)) {
      expr.callKind = "const";
      expr.resolvedName = expr.name;
      const decl = this.consts.get(expr.name);
      if (decl.resolvedType) {
        return decl.resolvedType;
      }
      return this.resolveType(decl.typeNode, new Map(), null);
    }
    const variantInfo = this.lookupVariant([expr.name], null);
    if (variantInfo) {
      expr.callKind = "variant";
      expr.variantInfo = {
        typeName: variantInfo.enumDecl.name,
        variant: variantInfo.variant.name,
      };
      const enumType = this.instantiateEnumType(variantInfo.enumDecl);
      if (variantInfo.variant.fields.length === 0) {
        return enumType;
      }
      const subst = this.substForEnum(enumType, variantInfo.enumDecl);
      const params = variantInfo.variant.fields.map((fieldNode) => {
        return this.resolveType(fieldNode, subst, null);
      });
      return fnType(params, enumType);
    }
    if (this.structs.has(expr.name)) {
      const decl = this.structs.get(expr.name);
      if (decl.tupleFields) {
        expr.callKind = "structCtor";
        expr.resolvedName = expr.name;
        const structType = this.instantiateStructType(decl);
        const subst = this.substForStruct(structType, decl);
        const params = decl.tupleFields.map((fieldNode) => {
          return this.resolveType(fieldNode, subst, null);
        });
        return fnType(params, structType);
      }
    }
    const candidates = [...env.allNames(), ...this.functions.keys(), ...BUILTIN_FUNCTIONS];
    const suggestion = suggestName(expr.name, candidates);
    const diag = this.bag.error(
      Codes.UnknownName,
      "cannot find value `" + expr.name + "` in this scope",
      expr.span,
    );
    if (suggestion) {
      diag.withHelp("a local variable with a similar name exists: `" + suggestion + "`");
    }
    return freshVar();
  }
  checkPath(expr, env) {
    void env;
    const parts = expr.parts;
    if (parts.length >= 2) {
      const variantInfo = this.lookupVariant(parts, expr.span);
      if (variantInfo) {
        expr.callKind = "variant";
        expr.variantInfo = {
          typeName: variantInfo.enumDecl.name,
          variant: variantInfo.variant.name,
        };
        const enumType = this.instantiateEnumType(variantInfo.enumDecl);
        if (variantInfo.variant.fields.length === 0) {
          return enumType;
        }
        const subst = this.substForEnum(enumType, variantInfo.enumDecl);
        const params = variantInfo.variant.fields.map((fieldNode) => {
          return this.resolveType(fieldNode, subst, null);
        });
        return fnType(params, enumType);
      }
      const typeName = parts[parts.length - 2];
      const member = parts[parts.length - 1];
      const table = this.methods.get(typeName);
      if (table && table.has(member)) {
        const info = table.get(member);
        expr.callKind = "function";
        expr.resolvedName = info.mangled;
        return info.sig.scheme.instantiate();
      }
      if (this.functions.has(member)) {
        expr.callKind = "function";
        expr.resolvedName = member;
        return this.functions.get(member).sig.scheme.instantiate();
      }
    }
    this.bag.error(
      Codes.UnknownName,
      "cannot find value `" + parts.join("::") + "` in this scope",
      expr.span,
    );
    return freshVar();
  }
  checkBinary(expr, env) {
    const op = expr.op;
    if (op === "&&" || op === "||") {
      const left = this.checkExpr(expr.left, env);
      const right = this.checkExpr(expr.right, env);
      this.expectUnify(boolType(), left, expr.left.span);
      this.expectUnify(boolType(), right, expr.right.span);
      return boolType();
    }
    const left = this.checkExpr(expr.left, env);
    const right = this.checkExpr(expr.right, env);
    if (op === "==" || op === "!=" || op === "<" || op === "<=" || op === ">" || op === ">=") {
      const leftBase = derefType(left);
      const rightBase = derefType(right);
      if (!(leftBase.kind === "con" && rightBase.kind === "con" && leftBase.name !== rightBase.name)) {
        this.expectUnify(left, right, expr.span);
      } else if (INT_TYPES.has(leftBase.name) && INT_TYPES.has(rightBase.name)) {
        void 0;
      } else if (FLOAT_TYPES.has(leftBase.name) && FLOAT_TYPES.has(rightBase.name)) {
        void 0;
      } else {
        this.expectUnify(left, right, expr.span);
      }
      return boolType();
    }
    if (op === "+" ) {
      const leftBase = derefType(left);
      const rightBase = derefType(right);
      const leftIsString = leftBase.kind === "con" && (leftBase.name === "String" || leftBase.name === "str");
      const rightIsString = rightBase.kind === "con" && (rightBase.name === "String" || rightBase.name === "str");
      if (leftIsString || rightIsString) {
        return stringType();
      }
    }
    if (op === "<<" || op === ">>") {
      this.expectUnify(left, freshVar({ numeric: true }), expr.left.span);
      this.expectUnify(right, intType(), expr.right.span);
      return left;
    }
    this.expectUnify(left, right, expr.span, "mismatched types in binary operation `" + op + "`");
    const base = derefType(left);
    if (base.kind === "con" && base.name === "bool" && ["&", "|", "^"].includes(op)) {
      return boolType();
    }
    if (base.kind === "con" && !INT_TYPES.has(base.name) && !FLOAT_TYPES.has(base.name)) {
      if (!(op === "+" && (base.name === "String" || base.name === "str"))) {
        this.bag.error(
          Codes.TypeMismatch,
          "cannot apply binary operator `" + op + "` to type `" + typeToString(left) + "`",
          expr.span,
        );
      }
    }
    return left;
  }
  checkCall(expr, env) {
    const callee = expr.callee;
    if (callee.kind === "Ident" || callee.kind === "Path") {
      const calleeType = this.checkExpr(callee, env);
      expr.callKind = callee.callKind || "closure";
      expr.resolvedName = callee.resolvedName || null;
      expr.variantInfo = callee.variantInfo || null;
      return this.applyCallType(expr, calleeType, env);
    }
    const calleeType = this.checkExpr(callee, env);
    expr.callKind = "closure";
    return this.applyCallType(expr, calleeType, env);
  }
  applyCallType(expr, calleeType, env) {
    const argTypes = expr.args.map((arg) => this.checkExpr(arg, env));
    const base = derefType(calleeType);
    if (base.kind === "fn") {
      if (argTypes.length !== base.params.length) {
        const variadic = expr.callKind === "builtin" && ["println", "print", "eprintln"].includes(expr.resolvedName);
        if (!variadic) {
          this.bag.error(
            Codes.ArgCount,
            "this function takes " + base.params.length + " argument" +
              (base.params.length === 1 ? "" : "s") + " but " + argTypes.length +
              (argTypes.length === 1 ? " argument was" : " arguments were") + " supplied",
            expr.span,
          );
        }
      }
      const count = Math.min(argTypes.length, base.params.length);
      for (let i = 0; i < count; i += 1) {
        this.expectUnify(base.params[i], argTypes[i], expr.args[i].span);
      }
      return base.ret;
    }
    if (base.kind === "var") {
      const ret = freshVar();
      this.expectUnify(base, fnType(argTypes, ret), expr.span);
      return ret;
    }
    this.bag.error(
      Codes.NotCallable,
      "expected function, found `" + typeToString(calleeType) + "`",
      expr.callee.span,
    );
    return freshVar();
  }
  checkMethodCall(expr, env) {
    const objType = this.checkExpr(expr.obj, env);
    const base = derefType(objType);
    const typeName = baseTypeName(objType);
    const table = typeName ? this.methods.get(typeName) : null;
    if (table && table.has(expr.name)) {
      const info = table.get(expr.name);
      expr.resolvedMethod = info.mangled;
      expr.builtinMethod = null;
      const sigType = info.sig.scheme.instantiate();
      const fn = prune(sigType);
      const argTypes = expr.args.map((arg) => this.checkExpr(arg, env));
      if (fn.kind === "fn") {
        const expectedArgs = fn.params.length - 1;
        if (argTypes.length !== expectedArgs) {
          this.bag.error(
            Codes.ArgCount,
            "this method takes " + expectedArgs + " argument" + (expectedArgs === 1 ? "" : "s") +
              " but " + argTypes.length + " were supplied",
            expr.span,
          );
        }
        const count = Math.min(argTypes.length, Math.max(0, fn.params.length - 1));
        for (let i = 0; i < count; i += 1) {
          this.expectUnify(fn.params[i + 1], argTypes[i], expr.args[i].span);
        }
        if (fn.params.length > 0) {
          const selfParam = prune(fn.params[0]);
          if (selfParam.kind === "ref") {
            const selfInner = prune(selfParam.inner);
            if (selfInner.kind === "con" && base.kind === "con" && selfInner.name === base.name) {
              for (let i = 0; i < Math.min(selfInner.args.length, base.args.length); i += 1) {
                tryUnify(selfInner.args[i], base.args[i]);
              }
            }
          }
        }
        return fn.ret;
      }
      return freshVar();
    }
    if (BUILTIN_METHODS.has(expr.name) || base.kind === "array" || (base.kind === "con" && ["String", "str", "Option", "Result"].includes(base.name)) || (base.kind === "con" && (INT_TYPES.has(base.name) || FLOAT_TYPES.has(base.name)))) {
      return this.checkBuiltinMethod(expr, env, objType, base);
    }
    const argTypes = expr.args.map((arg) => this.checkExpr(arg, env));
    void argTypes;
    const candidates = table ? [...table.keys()] : [...BUILTIN_METHODS];
    const suggestion = suggestName(expr.name, candidates);
    const diag = this.bag.error(
      Codes.UnknownMethod,
      "no method named `" + expr.name + "` found for type `" + typeToString(objType) + "`",
      expr.nameSpan || expr.span,
    );
    if (suggestion) {
      diag.withHelp("there is a method with a similar name: `" + suggestion + "`");
    }
    return freshVar();
  }
  checkBuiltinMethod(expr, env, objType, base) {
    expr.builtinMethod = expr.name;
    expr.resolvedMethod = null;
    const argTypes = expr.args.map((arg) => this.checkExpr(arg, env));
    switch (expr.name) {
      case "len": {
        return intType();
      }
      case "is_empty": {
        return boolType();
      }
      case "push": {
        if (base.kind === "array" && argTypes[0]) {
          this.expectUnify(base.inner, argTypes[0], expr.args[0].span);
        }
        return unitType();
      }
      case "pop": {
        if (base.kind === "array") {
          return optionType(base.inner);
        }
        return optionType(freshVar());
      }
      case "clone": {
        return cloneType(objType, new Map());
      }
      case "unwrap": {
        if (base.kind === "con" && (base.name === "Option" || base.name === "Result")) {
          return base.args[0] || freshVar();
        }
        return objType;
      }
      case "unwrap_or": {
        if (base.kind === "con" && (base.name === "Option" || base.name === "Result")) {
          const inner = base.args[0] || freshVar();
          if (argTypes[0]) {
            this.expectUnify(inner, argTypes[0], expr.args[0].span);
          }
          return inner;
        }
        return objType;
      }
      case "expect": {
        if (base.kind === "con" && (base.name === "Option" || base.name === "Result")) {
          return base.args[0] || freshVar();
        }
        return objType;
      }
      case "is_some":
      case "is_none":
      case "is_ok":
      case "is_err":
      case "contains": {
        return boolType();
      }
      case "to_string": {
        return stringType();
      }
      case "iter":
      case "into_iter": {
        return objType;
      }
      case "trim":
      case "to_uppercase":
      case "to_lowercase": {
        return stringType();
      }
      case "abs":
      case "sqrt": {
        return objType;
      }
      case "pow": {
        return objType;
      }
      case "min":
      case "max": {
        if (argTypes[0]) {
          this.expectUnify(objType, argTypes[0], expr.args[0].span);
        }
        return objType;
      }
      case "map": {
        const ret = freshVar();
        if (argTypes[0]) {
          const argFn = prune(argTypes[0]);
          if (argFn.kind === "fn") {
            return optionType(argFn.ret);
          }
        }
        return optionType(ret);
      }
      case "ok": {
        if (base.kind === "con" && base.name === "Result") {
          return optionType(base.args[0] || freshVar());
        }
        return optionType(freshVar());
      }
      case "err": {
        if (base.kind === "con" && base.name === "Result") {
          return optionType(base.args[1] || freshVar());
        }
        return optionType(freshVar());
      }
      case "first":
      case "last": {
        if (base.kind === "array") {
          return optionType(base.inner);
        }
        return optionType(freshVar());
      }
      case "get": {
        if (base.kind === "array") {
          return optionType(base.inner);
        }
        return optionType(freshVar());
      }
      case "insert":
      case "remove":
      case "clear": {
        return unitType();
      }
      case "sum": {
        if (base.kind === "array") {
          return base.inner;
        }
        return intType();
      }
      default: {
        const diag = this.bag.error(
          Codes.UnknownMethod,
          "no method named `" + expr.name + "` found for type `" + typeToString(objType) + "`",
          expr.nameSpan || expr.span,
        );
        void diag;
        return freshVar();
      }
    }
  }
  checkField(expr, env) {
    const objType = this.checkExpr(expr.obj, env);
    const base = derefType(objType);
    if (base.kind === "con" && this.structs.has(base.name)) {
      const decl = this.structs.get(base.name);
      const field = decl.fields.find((f) => f.name === expr.name);
      if (!field) {
        const diag = this.bag.error(
          Codes.UnknownField,
          "no field `" + expr.name + "` on type `" + base.name + "`",
          expr.nameSpan || expr.span,
        );
        const suggestion = suggestName(expr.name, decl.fields.map((f) => f.name));
        if (suggestion) {
          diag.withHelp("a field with a similar name exists: `" + suggestion + "`");
        }
        return freshVar();
      }
      const subst = this.substForStruct(base, decl);
      return this.resolveType(field.typeNode, subst, null);
    }
    if (base.kind === "con" && this.enums.has(base.name)) {
      this.bag.error(
        Codes.UnknownField,
        "no field `" + expr.name + "` on type `" + base.name + "`",
        expr.nameSpan || expr.span,
      );
      return freshVar();
    }
    if (base.kind === "tuple") {
      const index = parseInt(expr.name, 10);
      if (!Number.isNaN(index)) {
        return base.items[index] || freshVar();
      }
    }
    if (base.kind === "var") {
      return freshVar();
    }
    this.bag.error(
      Codes.UnknownField,
      "no field `" + expr.name + "` on type `" + typeToString(objType) + "`",
      expr.nameSpan || expr.span,
    );
    return freshVar();
  }
  checkStructLit(expr, env) {
    const decl = this.structs.get(expr.name);
    if (!decl) {
      const variantInfo = this.lookupVariant([expr.name], null);
      if (variantInfo && variantInfo.variant.namedFields) {
        expr.isEnumLit = true;
        expr.variantInfo = {
          typeName: variantInfo.enumDecl.name,
          variant: variantInfo.variant.name,
        };
        const enumType = this.instantiateEnumType(variantInfo.enumDecl);
        const subst = this.substForEnum(enumType, variantInfo.enumDecl);
        for (const field of expr.fields) {
          const valueType = this.checkExpr(field.value, env);
          const named = variantInfo.variant.namedFields.find((f) => f.name === field.name);
          if (named) {
            const fieldType = this.resolveType(named.typeNode, subst, null);
            this.expectUnify(fieldType, valueType, field.value.span);
          }
        }
        return enumType;
      }
      this.bag.error(
        Codes.UnknownType,
        "cannot find struct `" + expr.name + "` in this scope",
        expr.span,
      );
      for (const field of expr.fields) {
        this.checkExpr(field.value, env);
      }
      return freshVar();
    }
    const structType = this.instantiateStructType(decl);
    const subst = this.substForStruct(structType, decl);
    const provided = new Set();
    for (const field of expr.fields) {
      provided.add(field.name);
      const valueType = this.checkExpr(field.value, env);
      const declared = decl.fields.find((f) => f.name === field.name);
      if (!declared) {
        this.bag.error(
          Codes.UnknownField,
          "struct `" + expr.name + "` has no field named `" + field.name + "`",
          field.span,
        );
      } else {
        const fieldType = this.resolveType(declared.typeNode, subst, null);
        this.expectUnify(fieldType, valueType, field.value.span);
      }
    }
    if (expr.rest) {
      const restType = this.checkExpr(expr.rest, env);
      this.expectUnify(structType, restType, expr.rest.span);
    } else {
      const missing = decl.fields.filter((f) => !provided.has(f.name));
      if (missing.length > 0) {
        const names = missing.map((f) => "`" + f.name + "`").join(", ");
        this.bag.error(
          Codes.MissingField,
          "missing fields " + names + " in initializer of `" + expr.name + "`",
          expr.span,
        );
      }
    }
    return structType;
  }
  checkMatch(expr, env) {
    const scrutType = this.checkExpr(expr.scrutinee, env);
    const resultType = freshVar();
    let hasWildcard = false;
    const coveredVariants = new Set();
    let coveredTrue = false;
    let coveredFalse = false;
    for (const arm of expr.arms) {
      const armEnv = env.child();
      this.bindPattern(arm.pattern, scrutType, armEnv);
      if (arm.pattern.kind === "Wildcard" || arm.pattern.kind === "Binding") {
        if (!arm.guard) {
          hasWildcard = true;
        }
      }
      if (arm.pattern.kind === "EnumPat" && !arm.guard) {
        coveredVariants.add(arm.pattern.name);
      }
      if (arm.pattern.kind === "LiteralPat" && arm.pattern.value === true) {
        coveredTrue = true;
      }
      if (arm.pattern.kind === "LiteralPat" && arm.pattern.value === false) {
        coveredFalse = true;
      }
      if (arm.guard) {
        const guardType = this.checkExpr(arm.guard, armEnv);
        this.expectUnify(boolType(), guardType, arm.guard.span);
      }
      const bodyType = this.checkExpr(arm.body, armEnv);
      this.expectUnify(resultType, bodyType, arm.body.span, "match arms have incompatible types");
    }
    if (!hasWildcard) {
      const base = derefType(scrutType);
      if (base.kind === "con" && this.enums.has(base.name)) {
        const decl = this.enums.get(base.name);
        const missing = decl.variants.filter((v) => !coveredVariants.has(v.name));
        if (missing.length > 0) {
          const names = missing.map((v) => "`" + v.name + "`").join(", ");
          const diag = this.bag.error(
            Codes.NonExhaustive,
            "non-exhaustive patterns: " + names + " not covered",
            expr.span,
          );
          diag.withHelp("ensure that all possible cases are being handled by adding a match arm with a wildcard pattern or an explicit pattern for each variant");
        }
      } else if (base.kind === "con" && base.name === "bool") {
        if (!(coveredTrue && coveredFalse)) {
          this.bag.error(
            Codes.NonExhaustive,
            "non-exhaustive patterns: `true` or `false` not covered",
            expr.span,
          );
        }
      } else if (expr.arms.length === 0) {
        this.bag.error(Codes.NonExhaustive, "non-exhaustive patterns: match has no arms", expr.span);
      }
    }
    return resultType;
  }
  checkClosure(expr, env) {
    const closureEnv = env.child();
    const paramTypes = [];
    for (const param of expr.params) {
      let paramType = null;
      if (param.typeNode) {
        paramType = this.resolveType(param.typeNode, new Map(), this.currentSelfType);
      } else {
        paramType = freshVar();
      }
      param.resolvedType = paramType;
      paramTypes.push(paramType);
      if (param.pattern && param.pattern.kind !== "Binding") {
        this.bindPattern(param.pattern, paramType, closureEnv);
      } else {
        closureEnv.define(param.name, { type: paramType, mut: param.mut, span: param.span });
      }
    }
    let expectedReturn = null;
    if (expr.returnType) {
      expectedReturn = this.resolveType(expr.returnType, new Map(), this.currentSelfType);
    }
    const previousReturn = this.currentReturn;
    if (expectedReturn) {
      this.currentReturn = expectedReturn;
    }
    const bodyType = this.checkBlock(expr.body, closureEnv);
    this.currentReturn = previousReturn;
    if (expectedReturn) {
      this.expectUnify(expectedReturn, bodyType, expr.body.span);
      return fnType(paramTypes, expectedReturn);
    }
    return fnType(paramTypes, bodyType);
  }
  checkAssign(expr, env) {
    const targetType = this.checkExpr(expr.target, env);
    const valueType = this.checkExpr(expr.value, env);
    if (expr.op === "=") {
      this.expectUnify(targetType, valueType, expr.value.span);
    } else {
      const baseOp = expr.op.slice(0, -1);
      if (baseOp === "+" ) {
        const targetBase = derefType(targetType);
        if (targetBase.kind === "con" && targetBase.name === "String") {
          return unitType();
        }
      }
      this.expectUnify(targetType, valueType, expr.value.span);
    }
    return unitType();
  }
  checkMacro(expr, env) {
    const argTypes = expr.args.map((arg) => this.checkExpr(arg, env));
    switch (expr.name) {
      case "println":
      case "print":
      case "eprintln":
      case "dbg": {
        return unitType();
      }
      case "format": {
        return stringType();
      }
      case "panic": {
        return neverType();
      }
      case "assert":
      case "assert_eq":
      case "assert_ne": {
        if (expr.name !== "assert" && argTypes.length >= 2) {
          this.expectUnify(argTypes[0], argTypes[1], expr.span);
        }
        return unitType();
      }
      case "vec": {
        const elem = freshVar();
        for (let i = 0; i < argTypes.length; i += 1) {
          this.expectUnify(elem, argTypes[i], expr.args[i].span);
        }
        return arrayType(elem);
      }
      case "todo":
      case "unimplemented":
      case "unreachable": {
        return neverType();
      }
      default: {
        this.bag.error(
          Codes.UnknownName,
          "cannot find macro `" + expr.name + "` in this scope",
          expr.span,
        );
        return freshVar();
      }
    }
  }
  isCopy(type) {
    return isCopyType(type, this.copyNames);
  }
}
export function typeCheck(ast, bag) {
  const checker = new TypeChecker(ast, bag);
  const result = checker.check();
  result.checker = checker;
  return result;
}
