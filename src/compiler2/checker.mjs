import { PawTypeError } from "./errors.mjs";
import {
  ANY,
  BOOL,
  NULL_TYPE,
  NUMBER,
  OBJECT_TYPE,
  STRING,
  UNKNOWN,
  VOID,
  arrayType,
  classType,
  commonType,
  excludeByTypeof,
  fnType,
  formatType,
  isAssignable,
  namedType,
  narrowByTypeof,
  nullableType,
  promiseType,
  removeNull,
  resolveTypeAnnotation,
  substituteType,
  tupleType,
  typeParamType,
  unifyTypeParam,
  unionType,
  widenLiteral,
} from "./types.mjs";
class TypeScope {
  constructor(parent = null) {
    this.parent = parent;
    this.vars = new Map();
  }
  define(name, type, mutable = true) {
    this.vars.set(name, { type, mutable });
  }
  lookup(name) {
    let scope = this;
    while (scope !== null) {
      if (scope.vars.has(name)) {
        return scope.vars.get(name);
      }
      scope = scope.parent;
    }
    return null;
  }
  child() {
    return new TypeScope(this);
  }
}
export class TypeChecker {
  constructor(program, options = {}) {
    this.program = program;
    this.sourceName = options.sourceName ?? program.sourceName ?? null;
    this.errors = [];
    this.classes = new Map();
    this.classHierarchy = new Map();
    this.functions = new Map();
    this.importedTypes = options.importedTypes ?? new Map();
    this.currentReturnType = null;
    this.currentClass = null;
    this.currentClassTypeParams = new Map();
    this.currentTypeParams = new Map();
    this.inAsync = false;
    this.loopDepth = 0;
  }
  error(message, at) {
    this.errors.push(
      new PawTypeError(message, at?.line ?? null, at?.col ?? null, this.sourceName),
    );
  }
  check() {
    const scope = new TypeScope();
    this.defineBuiltins(scope);
    this.collectDeclarations(this.program.body, scope);
    this.checkStatements(this.program.body, scope);
    return {
      ok: this.errors.length === 0,
      errors: this.errors,
      classes: [...this.classes.keys()],
      functions: [...this.functions.keys()],
    };
  }
  defineBuiltins(scope) {
    scope.define("print", fnType([ANY], VOID, { restType: ANY }), false);
    scope.define("len", fnType([ANY], NUMBER), false);
    scope.define("str", fnType([ANY], STRING), false);
    scope.define("num", fnType([ANY], NUMBER), false);
    scope.define("int", fnType([ANY], NUMBER), false);
    scope.define("typeOf", fnType([ANY], STRING), false);
    scope.define("assert", fnType([ANY, STRING], VOID), false);
    scope.define("range", fnType([NUMBER, NUMBER], arrayType(NUMBER)), false);
    scope.define("keys", fnType([OBJECT_TYPE], arrayType(STRING)), false);
    scope.define("values", fnType([OBJECT_TYPE], arrayType(ANY)), false);
    scope.define("entries", fnType([OBJECT_TYPE], arrayType(ANY)), false);
    scope.define("delay", fnType([NUMBER], promiseType(VOID)), false);
    scope.define("sleep", fnType([NUMBER], promiseType(VOID)), false);
    scope.define("now", fnType([], NUMBER), false);
    scope.define("clock", fnType([], NUMBER), false);
    scope.define("Math", OBJECT_TYPE, false);
    scope.define("JSON", OBJECT_TYPE, false);
    scope.define("Promise", OBJECT_TYPE, false);
    scope.define("Task", OBJECT_TYPE, false);
    scope.define("Error", classType("Error"), false);
    scope.define("TypeError", classType("TypeError"), false);
    scope.define("RangeError", classType("RangeError"), false);
    this.classHierarchy.set("TypeError", "Error");
    this.classHierarchy.set("RangeError", "Error");
    for (const [name, type] of this.importedTypes) {
      scope.define(name, type, false);
    }
  }
  collectDeclarations(statements, scope) {
    for (const statement of statements) {
      const target =
        statement.kind === "exportDecl" ? statement.declaration : statement;
      if (target.kind === "fnDecl") {
        const signature = this.functionSignature(target, this.currentTypeParams);
        this.functions.set(target.name, signature);
        scope.define(target.name, signature, false);
      } else if (target.kind === "classDecl") {
        this.registerClass(target);
        scope.define(
          target.name,
          classType(target.name, [], target),
          false,
        );
      }
    }
  }
  registerClass(declaration) {
    const typeParams = new Map();
    for (const param of declaration.typeParams ?? []) {
      typeParams.set(
        param.name,
        param.constraint ? resolveTypeAnnotation(param.constraint) : null,
      );
    }
    let superclassName = null;
    if (declaration.superclass) {
      if (declaration.superclass.kind === "ident") {
        superclassName = declaration.superclass.name;
      } else if (
        declaration.superclass.kind === "member" &&
        declaration.superclass.object.kind === "ident"
      ) {
        superclassName = declaration.superclass.property;
      }
    }
    if (superclassName !== null) {
      this.classHierarchy.set(declaration.name, superclassName);
    }
    const fields = new Map();
    const methods = new Map();
    const staticFields = new Map();
    const staticMethods = new Map();
    let constructorParams = [];
    for (const member of declaration.members) {
      if (member.memberKind === "field") {
        const fieldType = member.typeAnn
          ? resolveTypeAnnotation(member.typeAnn, typeParams)
          : UNKNOWN;
        if (member.isStatic) {
          staticFields.set(member.name, fieldType);
        } else {
          fields.set(member.name, fieldType);
        }
      } else if (member.memberKind === "method") {
        const signature = this.methodSignature(member, typeParams);
        if (member.isStatic) {
          staticMethods.set(member.name, signature);
        } else {
          methods.set(member.name, signature);
        }
      } else if (member.memberKind === "constructor") {
        constructorParams = member.params.map((param) =>
          param.typeAnn
            ? resolveTypeAnnotation(param.typeAnn, typeParams)
            : UNKNOWN,
        );
      }
    }
    this.classes.set(declaration.name, {
      declaration,
      typeParams,
      superclassName,
      fields,
      methods,
      staticFields,
      staticMethods,
      constructorParams,
    });
  }
  methodSignature(member, classTypeParams) {
    const typeParams = new Map(classTypeParams);
    for (const param of member.typeParams ?? []) {
      typeParams.set(
        param.name,
        param.constraint
          ? resolveTypeAnnotation(param.constraint, classTypeParams)
          : null,
      );
    }
    const params = member.params.map((param) =>
      param.typeAnn ? resolveTypeAnnotation(param.typeAnn, typeParams) : UNKNOWN,
    );
    let returnType = member.returnType
      ? resolveTypeAnnotation(member.returnType, typeParams)
      : UNKNOWN;
    if (member.isAsync && returnType.typeKind !== "promise") {
      returnType = promiseType(returnType);
    }
    return fnType(params, returnType, {
      typeParams: member.typeParams ?? [],
      isAsync: member.isAsync,
    });
  }
  functionSignature(declaration, outerTypeParams = new Map()) {
    const typeParams = new Map(outerTypeParams);
    for (const param of declaration.typeParams ?? []) {
      typeParams.set(
        param.name,
        param.constraint
          ? resolveTypeAnnotation(param.constraint, outerTypeParams)
          : null,
      );
    }
    const params = declaration.params.map((param) =>
      param.typeAnn ? resolveTypeAnnotation(param.typeAnn, typeParams) : UNKNOWN,
    );
    let returnType = declaration.returnType
      ? resolveTypeAnnotation(declaration.returnType, typeParams)
      : UNKNOWN;
    if (declaration.isAsync && returnType.typeKind !== "promise") {
      returnType = promiseType(returnType);
    }
    return fnType(params, returnType, {
      typeParams: declaration.typeParams ?? [],
      isAsync: declaration.isAsync,
    });
  }
  typeParamsMap(declaration, outer = new Map()) {
    const map = new Map(outer);
    for (const param of declaration.typeParams ?? []) {
      map.set(
        param.name,
        param.constraint ? resolveTypeAnnotation(param.constraint, outer) : null,
      );
    }
    return map;
  }
  resolveAnnotation(annotation) {
    const merged = new Map([
      ...this.currentClassTypeParams,
      ...this.currentTypeParams,
    ]);
    const resolved = resolveTypeAnnotation(annotation, merged);
    return this.normalizeNamed(resolved, annotation);
  }
  normalizeNamed(type, at) {
    if (type.typeKind === "named" && this.classes.has(type.name)) {
      const info = this.classes.get(type.name);
      const expected = info.declaration.typeParams?.length ?? 0;
      if (type.typeArgs.length !== 0 && type.typeArgs.length !== expected) {
        this.error(
          `class ${type.name} expects ${expected} type argument(s), got ${type.typeArgs.length}`,
          at,
        );
      }
      return classType(type.name, type.typeArgs, info.declaration);
    }
    if (type.typeKind === "array") {
      return arrayType(this.normalizeNamed(type.element, at));
    }
    if (type.typeKind === "promise") {
      return promiseType(this.normalizeNamed(type.inner, at));
    }
    if (type.typeKind === "nullable") {
      return nullableType(this.normalizeNamed(type.inner, at));
    }
    if (type.typeKind === "union") {
      return unionType(type.members.map((member) => this.normalizeNamed(member, at)));
    }
    if (type.typeKind === "tuple") {
      return tupleType(type.members.map((member) => this.normalizeNamed(member, at)));
    }
    if (type.typeKind === "fn") {
      return fnType(
        type.params.map((param) => this.normalizeNamed(param, at)),
        this.normalizeNamed(type.returnType, at),
        { typeParams: type.typeParams, isAsync: type.isAsync },
      );
    }
    return type;
  }
  expectAssignable(source, target, at, context) {
    const widened = widenLiteral(source);
    if (!isAssignable(widened, target, this.classHierarchy)) {
      this.error(
        `${context}: expected ${formatType(target)}, got ${formatType(widened)}`,
        at,
      );
      return false;
    }
    return true;
  }
  checkStatements(statements, scope) {
    for (const statement of statements) {
      this.checkStatement(statement, scope);
      if (statement.kind === "if" && !statement.alternate) {
        const consequent = statement.consequent.body;
        const last = consequent[consequent.length - 1];
        if (last && (last.kind === "return" || last.kind === "throw")) {
          const negative = this.narrowingFor(statement.test, false, scope);
          for (const [name, type] of negative) {
            scope.define(name, type, true);
          }
        }
      }
    }
  }
  checkBlock(block, scope) {
    const child = scope.child();
    this.collectDeclarations(block.body, child);
    this.checkStatements(block.body, child);
    return child;
  }
  checkStatement(statement, scope) {
    switch (statement.kind) {
      case "empty":
      case "import":
      case "exportList":
        return;
      case "exportDecl":
        this.checkStatement(statement.declaration, scope);
        return;
      case "block":
        this.checkBlock(statement, scope);
        return;
      case "decl":
        this.checkDecl(statement, scope);
        return;
      case "fnDecl":
        this.checkFunction(statement, scope);
        return;
      case "classDecl":
        this.checkClass(statement, scope);
        return;
      case "exprStmt":
        this.infer(statement.expr, scope);
        return;
      case "if":
        this.checkIf(statement, scope);
        return;
      case "while": {
        this.infer(statement.test, scope);
        this.loopDepth += 1;
        try {
          this.checkBlock(statement.body, scope);
        } finally {
          this.loopDepth -= 1;
        }
        return;
      }
      case "for":
        this.checkFor(statement, scope);
        return;
      case "forOf":
      case "forIn":
        this.checkForOf(statement, scope);
        return;
      case "return":
        this.checkReturn(statement, scope);
        return;
      case "break":
      case "continue":
        if (this.loopDepth === 0) {
          this.error(`'${statement.kind}' outside of a loop`, statement);
        }
        return;
      case "throw":
        this.infer(statement.value, scope);
        return;
      case "try":
        this.checkTry(statement, scope);
        return;
      default:
        this.error(`unknown statement kind '${statement.kind}'`, statement);
    }
  }
  checkDecl(statement, scope) {
    for (const declarator of statement.declarations) {
      const annotated = declarator.typeAnn
        ? this.resolveAnnotation(declarator.typeAnn)
        : null;
      let inferred = UNKNOWN;
      if (declarator.init) {
        inferred = this.infer(declarator.init, scope, annotated);
      }
      const finalType = annotated ?? widenLiteral(inferred);
      if (annotated && declarator.init) {
        this.expectAssignable(
          inferred,
          annotated,
          declarator,
          `variable '${declarator.name}'`,
        );
      }
      scope.define(declarator.name, finalType, statement.declKind !== "const");
    }
  }
  checkFunction(declaration, scope) {
    const typeParams = this.typeParamsMap(declaration, this.currentTypeParams);
    const signature = this.functionSignature(declaration, this.currentTypeParams);
    const child = scope.child();
    declaration.params.forEach((param, index) => {
      child.define(param.name, signature.params[index] ?? UNKNOWN, true);
      if (param.defaultValue) {
        const defaultType = this.infer(param.defaultValue, scope);
        this.expectAssignable(
          defaultType,
          signature.params[index],
          param,
          `default for parameter '${param.name}'`,
        );
      }
    });
    const previousReturn = this.currentReturnType;
    const previousTypeParams = this.currentTypeParams;
    const previousAsync = this.inAsync;
    this.currentReturnType = declaration.returnType
      ? resolveTypeAnnotation(declaration.returnType, typeParams)
      : null;
    if (this.currentReturnType !== null) {
      this.currentReturnType = this.normalizeNamed(
        this.currentReturnType,
        declaration,
      );
    }
    this.currentTypeParams = typeParams;
    this.inAsync = declaration.isAsync;
    try {
      this.checkBlock(declaration.body, child);
    } finally {
      this.currentReturnType = previousReturn;
      this.currentTypeParams = previousTypeParams;
      this.inAsync = previousAsync;
    }
  }
  checkClass(declaration, scope) {
    if (!this.classes.has(declaration.name)) {
      this.registerClass(declaration);
    }
    const info = this.classes.get(declaration.name);
    if (declaration.superclass) {
      const superType = this.infer(declaration.superclass, scope);
      if (
        superType.typeKind !== "class" &&
        superType.typeKind !== "unknown" &&
        superType.typeKind !== "any"
      ) {
        this.error(
          `class ${declaration.name} extends a non-class value of type ${formatType(superType)}`,
          declaration.superclass,
        );
      }
      if (info.superclassName && !this.classes.has(info.superclassName)) {
        const known = ["Error", "TypeError", "RangeError"];
        if (!known.includes(info.superclassName)) {
          this.error(
            `unknown superclass '${info.superclassName}'`,
            declaration.superclass,
          );
        }
      }
    }
    const previousClass = this.currentClass;
    const previousClassParams = this.currentClassTypeParams;
    this.currentClass = info;
    this.currentClassTypeParams = info.typeParams;
    try {
      for (const member of declaration.members) {
        this.checkClassMember(member, declaration, info, scope);
      }
    } finally {
      this.currentClass = previousClass;
      this.currentClassTypeParams = previousClassParams;
    }
  }
  checkClassMember(member, declaration, info, scope) {
    if (member.memberKind === "field") {
      const annotated = member.typeAnn
        ? this.resolveAnnotation(member.typeAnn)
        : null;
      if (member.init) {
        const child = scope.child();
        child.define(
          "this",
          classType(
            declaration.name,
            [...info.typeParams.keys()].map((name) => typeParamType(name)),
          ),
          false,
        );
        const inferred = this.infer(member.init, child, annotated);
        if (annotated) {
          this.expectAssignable(
            inferred,
            annotated,
            member,
            `field '${member.name}'`,
          );
        } else {
          const table = member.isStatic ? info.staticFields : info.fields;
          table.set(member.name, widenLiteral(inferred));
        }
      }
      return;
    }
    const pseudo = {
      name: member.name,
      typeParams: member.typeParams ?? [],
      params: member.params,
      returnType: member.returnType,
      body: member.body,
      isAsync: member.isAsync,
      line: member.line,
      col: member.col,
    };
    if (member.memberKind === "constructor") {
      pseudo.returnType = null;
    }
    this.checkFunction(pseudo, scope);
  }
  checkIf(statement, scope) {
    const testType = this.infer(statement.test, scope);
    if (
      testType.typeKind !== "bool" &&
      testType.typeKind !== "unknown" &&
      testType.typeKind !== "any" &&
      testType.typeKind !== "nullable" &&
      testType.typeKind !== "union"
    ) {
      this.error(
        `if condition should be bool, got ${formatType(testType)}`,
        statement.test,
      );
    }
    const positive = this.narrowingFor(statement.test, true, scope);
    const negative = this.narrowingFor(statement.test, false, scope);
    const thenScope = scope.child();
    for (const [name, type] of positive) {
      thenScope.define(name, type, true);
    }
    this.checkBlock(statement.consequent, thenScope);
    if (statement.alternate) {
      const elseScope = scope.child();
      for (const [name, type] of negative) {
        elseScope.define(name, type, true);
      }
      this.checkBlock(statement.alternate, elseScope);
    }
  }
  narrowingFor(test, positive, scope = null) {
    const result = new Map();
    if (!test) {
      return result;
    }
    if (test.kind === "binary" && (test.op === "==" || test.op === "!=")) {
      const isPositiveEquality = (test.op === "==") === positive;
      const typeofSide = this.typeofNarrowing(test.left, test.right);
      const typeofSideReversed = this.typeofNarrowing(test.right, test.left);
      const typeofInfo = typeofSide ?? typeofSideReversed;
      if (typeofInfo) {
        const current = scope?.lookup(typeofInfo.name)?.type ?? UNKNOWN;
        result.set(
          typeofInfo.name,
          isPositiveEquality
            ? narrowByTypeof(current, typeofInfo.typeName)
            : excludeByTypeof(current, typeofInfo.typeName),
        );
        return result;
      }
      const nullInfo = this.nullNarrowing(test.left, test.right, isPositiveEquality, scope);
      const nullInfoReversed = this.nullNarrowing(
        test.right,
        test.left,
        isPositiveEquality,
        scope,
      );
      const info = nullInfo ?? nullInfoReversed;
      if (info) {
        result.set(info.name, info.type);
        return result;
      }
    }
    if (test.kind === "binary" && test.op === "instanceof") {
      if (positive && test.left.kind === "ident" && test.right.kind === "ident") {
        result.set(test.left.name, classType(test.right.name));
      }
      return result;
    }
    if (test.kind === "logical" && test.op === "&&" && positive) {
      for (const [name, type] of this.narrowingFor(test.left, true, scope)) {
        result.set(name, type);
      }
      for (const [name, type] of this.narrowingFor(test.right, true, scope)) {
        result.set(name, type);
      }
      return result;
    }
    if (test.kind === "logical" && test.op === "||" && !positive) {
      for (const [name, type] of this.narrowingFor(test.left, false, scope)) {
        result.set(name, type);
      }
      for (const [name, type] of this.narrowingFor(test.right, false, scope)) {
        result.set(name, type);
      }
      return result;
    }
    if (test.kind === "unary" && test.op === "!") {
      return this.narrowingFor(test.argument, !positive, scope);
    }
    if (test.kind === "ident" && positive) {
      const current = scope?.lookup(test.name)?.type;
      result.set(test.name, current ? removeNull(current) : ANY);
    }
    return result;
  }
  typeofNarrowing(maybeTypeof, maybeString) {
    if (
      maybeTypeof.kind === "unary" &&
      maybeTypeof.op === "typeof" &&
      maybeTypeof.argument.kind === "ident" &&
      maybeString.kind === "str"
    ) {
      return { name: maybeTypeof.argument.name, typeName: maybeString.value };
    }
    return null;
  }
  nullNarrowing(maybeIdent, maybeNull, isEquality, scope = null) {
    if (maybeIdent.kind === "ident" && maybeNull.kind === "null") {
      return {
        name: maybeIdent.name,
        type: isEquality
          ? NULL_TYPE
          : removeNull(scope?.lookup(maybeIdent.name)?.type ?? ANY),
      };
    }
    return null;
  }
  checkFor(statement, scope) {
    const child = scope.child();
    if (statement.init) {
      this.checkStatement(statement.init, child);
    }
    if (statement.test) {
      this.infer(statement.test, child);
    }
    if (statement.update) {
      this.infer(statement.update, child);
    }
    this.loopDepth += 1;
    try {
      this.checkBlock(statement.body, child);
    } finally {
      this.loopDepth -= 1;
    }
  }
  checkForOf(statement, scope) {
    const iterableType = this.infer(statement.iterable, scope);
    let elementType = UNKNOWN;
    if (statement.kind === "forIn") {
      elementType = STRING;
    } else if (iterableType.typeKind === "array") {
      elementType = iterableType.element;
    } else if (iterableType.typeKind === "string") {
      elementType = STRING;
    } else if (iterableType.typeKind === "tuple") {
      elementType = unionType(iterableType.members);
    } else if (
      iterableType.typeKind !== "unknown" &&
      iterableType.typeKind !== "any"
    ) {
      this.error(
        `for-of over non-iterable type ${formatType(iterableType)}`,
        statement.iterable,
      );
    }
    const child = scope.child();
    child.define(statement.name, elementType, statement.declKind !== "const");
    this.loopDepth += 1;
    try {
      this.checkBlock(statement.body, child);
    } finally {
      this.loopDepth -= 1;
    }
  }
  checkReturn(statement, scope) {
    const valueType = statement.value ? this.infer(statement.value, scope) : VOID;
    if (this.currentReturnType !== null) {
      this.expectAssignable(
        valueType,
        this.currentReturnType,
        statement,
        "return value",
      );
    }
  }
  checkTry(statement, scope) {
    this.checkBlock(statement.block, scope);
    if (statement.handler) {
      const child = scope.child();
      if (statement.handler.param) {
        child.define(statement.handler.param, ANY, true);
      }
      this.checkBlock(statement.handler.body, child);
    }
    if (statement.finalizer) {
      this.checkBlock(statement.finalizer, scope);
    }
  }
  infer(expr, scope, expected = null) {
    if (!expr) {
      return UNKNOWN;
    }
    switch (expr.kind) {
      case "num":
        return NUMBER;
      case "str":
        return STRING;
      case "interp": {
        for (const part of expr.parts) {
          if (part.expr) {
            this.infer(part.expr, scope);
          }
        }
        return STRING;
      }
      case "bool":
        return BOOL;
      case "null":
        return NULL_TYPE;
      case "ident":
        return this.inferIdent(expr, scope);
      case "this":
        return this.inferThis(expr, scope);
      case "array":
        return this.inferArray(expr, scope, expected);
      case "object":
        return this.inferObject(expr, scope);
      case "fnExpr":
      case "arrow": {
        this.checkFunction(expr, scope);
        return this.functionSignature(expr, this.currentTypeParams);
      }
      case "call":
        return this.inferCall(expr, scope);
      case "new":
        return this.inferNew(expr, scope);
      case "member":
        return this.inferMember(expr, scope);
      case "index":
        return this.inferIndex(expr, scope);
      case "unary":
        return this.inferUnary(expr, scope);
      case "binary":
        return this.inferBinary(expr, scope);
      case "logical":
        return this.inferLogical(expr, scope);
      case "ternary": {
        this.infer(expr.test, scope);
        const consequent = this.infer(expr.consequent, scope, expected);
        const alternate = this.infer(expr.alternate, scope, expected);
        return commonType(consequent, alternate);
      }
      case "assign":
        return this.inferAssign(expr, scope);
      case "update":
        return this.inferUpdate(expr, scope);
      case "await": {
        const awaited = this.infer(expr.argument, scope);
        if (awaited.typeKind === "promise") {
          return awaited.inner;
        }
        return awaited;
      }
      case "superCall": {
        for (const arg of expr.args) {
          this.infer(arg, scope);
        }
        return VOID;
      }
      case "superMember":
        return this.inferSuperMember(expr, scope);
      case "spread":
        return this.infer(expr.argument, scope);
      default:
        return UNKNOWN;
    }
  }
  inferIdent(expr, scope) {
    const binding = scope.lookup(expr.name);
    if (binding) {
      return binding.type;
    }
    if (this.classes.has(expr.name)) {
      return classType(expr.name);
    }
    this.error(`unknown identifier '${expr.name}'`, expr);
    return UNKNOWN;
  }
  inferThis(expr, scope) {
    const binding = scope.lookup("this");
    if (binding) {
      return binding.type;
    }
    if (this.currentClass) {
      const args = [...this.currentClass.typeParams.keys()].map((name) =>
        typeParamType(name),
      );
      return classType(this.currentClass.declaration.name, args);
    }
    return UNKNOWN;
  }
  inferArray(expr, scope, expected) {
    const expectedElement =
      expected && expected.typeKind === "array" ? expected.element : null;
    const elementTypes = [];
    for (const element of expr.elements) {
      if (element.kind === "spread") {
        const spreadType = this.infer(element.argument, scope);
        if (spreadType.typeKind === "array") {
          elementTypes.push(spreadType.element);
        }
        continue;
      }
      elementTypes.push(widenLiteral(this.infer(element, scope, expectedElement)));
    }
    if (elementTypes.length === 0) {
      return arrayType(expectedElement ?? UNKNOWN);
    }
    let combined = elementTypes[0];
    for (const elementType of elementTypes.slice(1)) {
      combined = commonType(combined, elementType);
    }
    if (expected && expected.typeKind === "tuple") {
      return tupleType(elementTypes);
    }
    return arrayType(combined);
  }
  inferObject(expr, scope) {
    const fields = [];
    for (const property of expr.properties) {
      if (property.key === null) {
        this.infer(property.value, scope);
        continue;
      }
      if (property.computed) {
        this.infer(property.key, scope);
        const valueType = this.infer(property.value, scope);
        fields.push({ name: "<computed>", type: widenLiteral(valueType) });
        continue;
      }
      const valueType = this.infer(property.value, scope);
      fields.push({ name: property.key, type: widenLiteral(valueType) });
    }
    return { typeKind: "object", fields };
  }
  inferCall(expr, scope) {
    if (expr.callee.kind === "member") {
      const builtinResult = this.inferBuiltinCall(expr, scope);
      if (builtinResult !== null) {
        return builtinResult;
      }
    }
    const calleeType = this.infer(expr.callee, scope);
    const argTypes = expr.args.map((arg) =>
      arg.kind === "spread"
        ? this.infer(arg.argument, scope)
        : this.infer(arg, scope),
    );
    if (calleeType.typeKind === "class") {
      this.error(
        `class ${calleeType.name} must be constructed with new`,
        expr.callee,
      );
      return calleeType;
    }
    if (calleeType.typeKind !== "fn") {
      if (calleeType.typeKind !== "unknown" && calleeType.typeKind !== "any") {
        this.error(
          `value of type ${formatType(calleeType)} is not callable`,
          expr.callee,
        );
      }
      return UNKNOWN;
    }
    return this.checkCallSignature(calleeType, argTypes, expr);
  }
  inferBuiltinCall(expr, scope) {
    const object = expr.callee.object;
    const property = expr.callee.property;
    if (object.kind !== "ident") {
      return null;
    }
    if (object.name === "Promise" || object.name === "Task") {
      const argTypes = expr.args.map((arg) => this.infer(arg, scope));
      if (property === "all") {
        const first = argTypes[0];
        if (first && first.typeKind === "array") {
          const element =
            first.element.typeKind === "promise" ? first.element.inner : first.element;
          return promiseType(arrayType(element));
        }
        return promiseType(arrayType(ANY));
      }
      if (property === "race") {
        const first = argTypes[0];
        if (first && first.typeKind === "array") {
          const element =
            first.element.typeKind === "promise" ? first.element.inner : first.element;
          return promiseType(element);
        }
        return promiseType(ANY);
      }
      if (property === "resolve") {
        return promiseType(argTypes[0] ?? VOID);
      }
      if (property === "reject") {
        return promiseType(ANY);
      }
      if (property === "delay" || property === "sleep") {
        return promiseType(VOID);
      }
      return promiseType(ANY);
    }
    if (object.name === "Math") {
      for (const arg of expr.args) {
        const argType = this.infer(arg, scope);
        this.expectAssignable(argType, NUMBER, arg, `Math.${property} argument`);
      }
      return NUMBER;
    }
    if (object.name === "JSON") {
      for (const arg of expr.args) {
        this.infer(arg, scope);
      }
      return property === "stringify" ? STRING : ANY;
    }
    return null;
  }
  checkCallSignature(signature, argTypes, at) {
    const substitution = new Map();
    const explicit = at.typeArgs ?? null;
    const typeParams = signature.typeParams ?? [];
    if (explicit !== null) {
      if (explicit.length !== typeParams.length) {
        this.error(
          `expected ${typeParams.length} type argument(s), got ${explicit.length}`,
          at,
        );
      }
      explicit.forEach((arg, index) => {
        const param = typeParams[index];
        if (param) {
          substitution.set(param.name, this.resolveAnnotation(arg));
        }
      });
    }
    const conflicts = [];
    signature.params.forEach((paramType, index) => {
      if (argTypes[index] !== undefined) {
        unifyTypeParam(paramType, widenLiteral(argTypes[index]), substitution, conflicts);
      }
    });
    for (const conflict of conflicts) {
      this.error(
        `type parameter ${conflict.name} inferred as both ${formatType(conflict.existing)} and ${formatType(conflict.actual)}`,
        at,
      );
    }
    for (const param of typeParams) {
      if (!substitution.has(param.name)) {
        if (param.defaultType) {
          substitution.set(param.name, resolveTypeAnnotation(param.defaultType));
        } else {
          substitution.set(param.name, UNKNOWN);
        }
      }
      if (param.constraint) {
        const constraint = resolveTypeAnnotation(param.constraint);
        const actual = substitution.get(param.name);
        if (!isAssignable(actual, constraint, this.classHierarchy)) {
          this.error(
            `type argument ${formatType(actual)} does not satisfy constraint ${formatType(constraint)} for ${param.name}`,
            at,
          );
        }
      }
    }
    const required = signature.params.length;
    const hasRest = signature.restType !== null && signature.restType !== undefined;
    if (!hasRest && argTypes.length > required && required > 0) {
      this.error(
        `expected at most ${required} argument(s), got ${argTypes.length}`,
        at,
      );
    }
    signature.params.forEach((paramType, index) => {
      if (argTypes[index] === undefined) {
        return;
      }
      const expected = substituteType(paramType, substitution);
      this.expectAssignable(
        argTypes[index],
        expected,
        at.args?.[index] ?? at,
        `argument ${index + 1}`,
      );
    });
    return substituteType(signature.returnType, substitution);
  }
  inferNew(expr, scope) {
    const argTypes = expr.args.map((arg) => this.infer(arg, scope));
    let className = null;
    if (expr.callee.kind === "ident") {
      className = expr.callee.name;
    } else {
      const calleeType = this.infer(expr.callee, scope);
      if (calleeType.typeKind === "class") {
        className = calleeType.name;
      }
    }
    if (className === null) {
      return UNKNOWN;
    }
    const info = this.classes.get(className);
    if (!info) {
      if (["Error", "TypeError", "RangeError"].includes(className)) {
        if (argTypes.length > 0) {
          this.expectAssignable(argTypes[0], STRING, expr.args[0], "error message");
        }
        return classType(className);
      }
      return namedType(className);
    }
    const substitution = new Map();
    const typeParams = info.declaration.typeParams ?? [];
    if (expr.typeArgs) {
      if (expr.typeArgs.length !== typeParams.length) {
        this.error(
          `class ${className} expects ${typeParams.length} type argument(s), got ${expr.typeArgs.length}`,
          expr,
        );
      }
      expr.typeArgs.forEach((arg, index) => {
        if (typeParams[index]) {
          substitution.set(typeParams[index].name, this.resolveAnnotation(arg));
        }
      });
    }
    const conflicts = [];
    info.constructorParams.forEach((paramType, index) => {
      if (argTypes[index] !== undefined) {
        unifyTypeParam(paramType, widenLiteral(argTypes[index]), substitution, conflicts);
      }
    });
    for (const conflict of conflicts) {
      this.error(
        `type parameter ${conflict.name} inferred as both ${formatType(conflict.existing)} and ${formatType(conflict.actual)}`,
        expr,
      );
    }
    info.constructorParams.forEach((paramType, index) => {
      if (argTypes[index] === undefined) {
        return;
      }
      const expected = substituteType(paramType, substitution);
      this.expectAssignable(
        argTypes[index],
        expected,
        expr.args[index],
        `constructor argument ${index + 1} of ${className}`,
      );
    });
    const typeArgs = typeParams.map(
      (param) => substitution.get(param.name) ?? UNKNOWN,
    );
    return classType(className, typeArgs, info.declaration);
  }
  classInfoFor(type) {
    if (!type) {
      return null;
    }
    if (type.typeKind === "class" || type.typeKind === "named") {
      return this.classes.get(type.name) ?? null;
    }
    return null;
  }
  substitutionForClass(type, info) {
    const substitution = new Map();
    const params = info.declaration.typeParams ?? [];
    params.forEach((param, index) => {
      substitution.set(param.name, type.typeArgs?.[index] ?? UNKNOWN);
    });
    return substitution;
  }
  lookupMemberType(type, property, at) {
    if (!type || type.typeKind === "unknown" || type.typeKind === "any") {
      return UNKNOWN;
    }
    if (type.typeKind === "nullable") {
      this.error(
        `cannot access '${property}' on nullable type ${formatType(type)}`,
        at,
      );
      return this.lookupMemberType(type.inner, property, at);
    }
    if (type.typeKind === "union") {
      const memberTypes = type.members.map((member) =>
        this.lookupMemberType(member, property, at),
      );
      return unionType(memberTypes);
    }
    if (type.typeKind === "array") {
      return this.arrayMemberType(type, property);
    }
    if (type.typeKind === "string") {
      return this.stringMemberType(property);
    }
    if (type.typeKind === "object") {
      const field = type.fields.find((candidate) => candidate.name === property);
      if (field) {
        return field.type;
      }
      if (type.fields.length === 0) {
        return ANY;
      }
      this.error(`object type has no field '${property}'`, at);
      return UNKNOWN;
    }
    const info = this.classInfoFor(type);
    if (info) {
      return this.classMemberType(type, info, property, at, false);
    }
    if (type.typeKind === "promise") {
      if (property === "then" || property === "catch" || property === "finally") {
        return fnType([ANY], promiseType(ANY));
      }
      return UNKNOWN;
    }
    return UNKNOWN;
  }
  classMemberType(type, info, property, at, isStaticAccess) {
    const substitution = this.substitutionForClass(type, info);
    let current = info;
    const seen = new Set();
    while (current && !seen.has(current.declaration.name)) {
      seen.add(current.declaration.name);
      const fields = isStaticAccess ? current.staticFields : current.fields;
      const methods = isStaticAccess ? current.staticMethods : current.methods;
      if (fields.has(property)) {
        return substituteType(fields.get(property), substitution);
      }
      if (methods.has(property)) {
        return substituteType(methods.get(property), substitution);
      }
      if (!isStaticAccess && current.staticFields.has(property)) {
        return substituteType(current.staticFields.get(property), substitution);
      }
      if (!isStaticAccess && current.staticMethods.has(property)) {
        return substituteType(current.staticMethods.get(property), substitution);
      }
      current = current.superclassName
        ? this.classes.get(current.superclassName)
        : null;
    }
    if (property === "message" && this.isErrorClass(type.name)) {
      return STRING;
    }
    if (property === "name" && this.isErrorClass(type.name)) {
      return STRING;
    }
    this.error(`class ${type.name} has no member '${property}'`, at);
    return UNKNOWN;
  }
  isErrorClass(name) {
    let current = name;
    const seen = new Set();
    while (current && !seen.has(current)) {
      if (current === "Error") {
        return true;
      }
      seen.add(current);
      current = this.classHierarchy.get(current);
    }
    return false;
  }
  arrayMemberType(type, property) {
    const element = type.element;
    switch (property) {
      case "length":
        return NUMBER;
      case "push":
        return fnType([element], NUMBER, { restType: element });
      case "pop":
        return fnType([], nullableType(element));
      case "map":
        return fnType([fnType([element, NUMBER], UNKNOWN)], arrayType(UNKNOWN));
      case "filter":
        return fnType([fnType([element, NUMBER], BOOL)], arrayType(element));
      case "forEach":
        return fnType([fnType([element, NUMBER], VOID)], VOID);
      case "reduce":
        return fnType([ANY, ANY], ANY);
      case "join":
        return fnType([STRING], STRING);
      case "slice":
        return fnType([NUMBER, NUMBER], arrayType(element));
      case "includes":
      case "contains":
        return fnType([element], BOOL);
      case "indexOf":
        return fnType([element], NUMBER);
      case "concat":
        return fnType([arrayType(element)], arrayType(element));
      case "reverse":
      case "sort":
        return fnType([], arrayType(element));
      case "first":
      case "last":
        return nullableType(element);
      default:
        return UNKNOWN;
    }
  }
  stringMemberType(property) {
    switch (property) {
      case "length":
        return NUMBER;
      case "upper":
      case "lower":
      case "trim":
      case "toString":
        return fnType([], STRING);
      case "split":
        return fnType([STRING], arrayType(STRING));
      case "includes":
      case "contains":
      case "startsWith":
      case "endsWith":
        return fnType([STRING], BOOL);
      case "slice":
      case "substring":
        return fnType([NUMBER, NUMBER], STRING);
      case "replace":
        return fnType([STRING, STRING], STRING);
      case "indexOf":
        return fnType([STRING], NUMBER);
      case "charAt":
        return fnType([NUMBER], STRING);
      default:
        return UNKNOWN;
    }
  }
  inferMember(expr, scope) {
    if (expr.object.kind === "ident" && this.classes.has(expr.object.name)) {
      const info = this.classes.get(expr.object.name);
      const classValueType = classType(expr.object.name);
      return this.classMemberType(classValueType, info, expr.property, expr, true);
    }
    const objectType = this.infer(expr.object, scope);
    if (expr.optional) {
      const unwrapped = removeNull(objectType);
      return nullableType(this.lookupMemberType(unwrapped, expr.property, expr));
    }
    return this.lookupMemberType(objectType, expr.property, expr);
  }
  inferSuperMember(expr, scope) {
    if (!this.currentClass || !this.currentClass.superclassName) {
      this.error("super used in a class without a superclass", expr);
      return UNKNOWN;
    }
    const superInfo = this.classes.get(this.currentClass.superclassName);
    if (!superInfo) {
      return UNKNOWN;
    }
    const superType = classType(this.currentClass.superclassName);
    return this.classMemberType(superType, superInfo, expr.property, expr, false);
  }
  inferIndex(expr, scope) {
    const objectType = this.infer(expr.object, scope);
    const indexType = this.infer(expr.index, scope);
    if (objectType.typeKind === "array") {
      this.expectAssignable(indexType, NUMBER, expr.index, "array index");
      return objectType.element;
    }
    if (objectType.typeKind === "tuple") {
      if (expr.index.kind === "num") {
        const member = objectType.members[expr.index.value];
        if (member) {
          return member;
        }
        this.error(`tuple index ${expr.index.value} out of range`, expr.index);
      }
      return unionType(objectType.members);
    }
    if (objectType.typeKind === "string") {
      return STRING;
    }
    if (objectType.typeKind === "object") {
      if (expr.index.kind === "str") {
        return this.lookupMemberType(objectType, expr.index.value, expr);
      }
      return ANY;
    }
    return UNKNOWN;
  }
  inferUnary(expr, scope) {
    if (expr.op === "typeof") {
      this.infer(expr.argument, scope);
      return STRING;
    }
    const argumentType = this.infer(expr.argument, scope);
    if (expr.op === "!") {
      return BOOL;
    }
    if (expr.op === "-" || expr.op === "+" || expr.op === "~") {
      this.expectAssignable(argumentType, NUMBER, expr.argument, `operand of ${expr.op}`);
      return NUMBER;
    }
    return UNKNOWN;
  }
  inferBinary(expr, scope) {
    if (expr.op === "instanceof") {
      this.infer(expr.left, scope);
      const rightType = this.infer(expr.right, scope);
      if (
        rightType.typeKind !== "class" &&
        rightType.typeKind !== "unknown" &&
        rightType.typeKind !== "any"
      ) {
        this.error("right side of instanceof must be a class", expr.right);
      }
      return BOOL;
    }
    const leftType = widenLiteral(this.infer(expr.left, scope));
    const rightType = widenLiteral(this.infer(expr.right, scope));
    switch (expr.op) {
      case "==":
      case "!=":
      case "<":
      case "<=":
      case ">":
      case ">=":
        return BOOL;
      case "in":
        return BOOL;
      case "+":
        if (leftType.typeKind === "string" || rightType.typeKind === "string") {
          return STRING;
        }
        this.expectAssignable(leftType, NUMBER, expr.left, "left operand of +");
        this.expectAssignable(rightType, NUMBER, expr.right, "right operand of +");
        return NUMBER;
      case "-":
      case "*":
      case "/":
      case "%":
      case "**":
      case "<<":
      case ">>":
      case "&":
      case "|":
      case "^":
        this.expectAssignable(leftType, NUMBER, expr.left, `left operand of ${expr.op}`);
        this.expectAssignable(rightType, NUMBER, expr.right, `right operand of ${expr.op}`);
        return NUMBER;
      default:
        return UNKNOWN;
    }
  }
  inferLogical(expr, scope) {
    const leftType = this.infer(expr.left, scope);
    const rightType = this.infer(expr.right, scope);
    if (expr.op === "??") {
      return commonType(removeNull(leftType), rightType);
    }
    return commonType(leftType, rightType);
  }
  inferAssign(expr, scope) {
    const valueType = this.infer(expr.value, scope);
    const target = expr.target;
    if (target.kind === "ident") {
      const binding = scope.lookup(target.name);
      if (!binding) {
        this.error(`assignment to unknown identifier '${target.name}'`, target);
        return valueType;
      }
      if (!binding.mutable) {
        this.error(`cannot assign to const '${target.name}'`, target);
      }
      if (expr.op === "=") {
        this.expectAssignable(valueType, binding.type, expr.value, `assignment to '${target.name}'`);
        return binding.type;
      }
      return binding.type;
    }
    if (target.kind === "member") {
      const objectType = this.infer(target.object, scope);
      const memberType = this.lookupMemberType(objectType, target.property, target);
      if (expr.op === "=" && memberType.typeKind !== "unknown") {
        this.expectAssignable(valueType, memberType, expr.value, `assignment to '.${target.property}'`);
      }
      return memberType;
    }
    if (target.kind === "index") {
      const elementType = this.inferIndex(target, scope);
      if (expr.op === "=" && elementType.typeKind !== "unknown") {
        this.expectAssignable(valueType, elementType, expr.value, "indexed assignment");
      }
      return elementType;
    }
    return valueType;
  }
  inferUpdate(expr, scope) {
    const targetType = this.infer(expr.argument, scope);
    this.expectAssignable(targetType, NUMBER, expr.argument, `operand of ${expr.op}`);
    return NUMBER;
  }
}
export function checkTypes(program, options = {}) {
  const checker = new TypeChecker(program, options);
  return checker.check();
}
