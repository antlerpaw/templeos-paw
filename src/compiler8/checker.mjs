import {
  TypeEnv, T_INT, T_FLOAT, T_STRING, T_BOOL, T_ERROR, T_ANY, T_NIL, T_VOID,
  basicType, namedType, sliceType, mapType, chanType, ptrType, funcType, tupleType,
  typeToString, isAssignable, isNumeric, isBool, isString, deref,
} from "./types.mjs";
import { knownPackages, packageMembers } from "./stdlib.mjs";
export const BUILTIN_NAMES = new Set([
  "len", "cap", "append", "make", "new", "close", "delete", "copy",
  "print", "println", "panic", "recover", "min", "max", "clear",
  "complex", "real", "imag", "true", "false", "nil", "iota",
]);
const PACKAGE_RETURN_TYPES = {
  "fmt.Sprintf": T_STRING, "fmt.Sprint": T_STRING, "fmt.Sprintln": T_STRING,
  "fmt.Errorf": T_ERROR, "errors.New": T_ERROR,
  "strings.ToUpper": T_STRING, "strings.ToLower": T_STRING,
  "strings.TrimSpace": T_STRING, "strings.Join": T_STRING,
  "strings.Contains": T_BOOL, "strings.HasPrefix": T_BOOL,
  "strings.HasSuffix": T_BOOL, "strings.Index": T_INT,
  "strings.Count": T_INT, "strings.Split": sliceType(T_STRING),
  "strings.Fields": sliceType(T_STRING), "strings.Repeat": T_STRING,
  "strings.ReplaceAll": T_STRING, "math.Sqrt": T_FLOAT,
  "math.Abs": T_FLOAT, "math.Pow": T_FLOAT, "math.Max": T_FLOAT,
  "math.Min": T_FLOAT, "math.Floor": T_FLOAT, "math.Ceil": T_FLOAT,
  "time.Now": T_INT, "time.Since": T_INT, "time.After": chanType(T_INT),
  "time.Tick": chanType(T_INT), "strconv.Itoa": T_STRING,
  "rand.Intn": T_INT, "rand.Float64": T_FLOAT,
};
const METHOD_RETURN_TYPES = {
  Error: T_STRING, String: T_STRING, Done: chanType(T_ANY),
  Err: T_ERROR, Len: T_INT, Cap: T_INT,
};
export class Checker {
  constructor(file, options = {}) {
    this.file = file;
    this.options = options;
    this.errors = [];
    this.warnings = [];
    this.typeEnv = new TypeEnv();
    this.functions = new Map();
    this.methods = new Map();
    this.globals = new Map();
    this.packages = new Map();
    this.scopes = [];
    this.currentFunc = null;
    this.loopDepth = 0;
    this.switchDepth = 0;
    this.selectDepth = 0;
    this.usedVars = new Set();
    this.declaredVars = [];
  }
  error(message, n) {
    this.errors.push({ message, line: n?.line ?? 0, col: n?.col ?? 0, severity: "error" });
  }
  warn(message, n) {
    this.warnings.push({ message, line: n?.line ?? 0, col: n?.col ?? 0, severity: "warning" });
  }
  resolve(t) {
    return this.typeEnv.resolve(t);
  }
  pushScope() {
    this.scopes.push(new Map());
  }
  popScope() {
    this.scopes.pop();
  }
  declare(name, type, n, kind = "var") {
    if (!name || name === "_") return;
    const scope = this.scopes.at(-1);
    if (scope && scope.has(name) && kind === "var" && this.options.strictRedeclare) {
      this.error(`${name} redeclared in this block`, n);
    }
    if (scope) scope.set(name, type ?? T_ANY);
    this.declaredVars.push({ name, node: n, kind });
  }
  lookup(name) {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      if (this.scopes[i].has(name)) return this.scopes[i].get(name);
    }
    if (this.globals.has(name)) return this.globals.get(name);
    if (this.functions.has(name)) {
      const fn = this.functions.get(name);
      return funcType(fn.params.map((p) => p.type), fn.results.map((r) => r.type));
    }
    if (this.packages.has(name)) return namedType(`package:${name}`);
    if (BUILTIN_NAMES.has(name)) return funcType([T_ANY], [T_ANY]);
    if (this.typeEnv.has(name)) return namedType(`type:${name}`);
    return null;
  }
  check() {
    this.collectImports();
    this.collectDecls();
    this.checkGlobals();
    for (const decl of this.file.decls) {
      if (decl.kind === "FuncDecl" || decl.kind === "MethodDecl") this.checkFunc(decl);
    }
    if (this.file.package === "main" && this.options.requireMain) {
      if (!this.functions.has("main")) this.error("function main is undeclared in the main package", this.file);
    }
    return {
      errors: this.errors,
      warnings: this.warnings,
      typeEnv: this.typeEnv,
      functions: this.functions,
      methods: this.methods,
      globals: this.globals,
      packages: this.packages,
      ok: this.errors.length === 0,
    };
  }
  collectImports() {
    const known = new Set(knownPackages());
    for (const imp of this.file.imports) {
      const alias = imp.alias ?? imp.path.split("/").at(-1);
      if (!known.has(imp.path) && !this.options.allowUnknownImports) {
        this.error(`unknown import ${JSON.stringify(imp.path)}`, imp);
      }
      if (alias !== "_" && alias !== ".") this.packages.set(alias, imp.path);
    }
  }
  collectDecls() {
    for (const decl of this.file.decls) {
      if (decl.kind === "TypeDecl") {
        if (this.typeEnv.has(decl.name) && !["int", "string", "bool"].includes(decl.name)) {
          const existing = this.typeEnv.lookup(decl.name);
          if (existing && existing.kind !== "basic") this.error(`type ${decl.name} redeclared`, decl);
        }
        this.typeEnv.define(decl.name, decl.type);
      }
    }
    for (const decl of this.file.decls) {
      if (decl.kind === "FuncDecl") {
        if (this.functions.has(decl.name) && decl.name !== "init") {
          this.error(`function ${decl.name} redeclared`, decl);
        }
        this.functions.set(decl.name, decl);
      } else if (decl.kind === "MethodDecl") {
        const recvType = deref(decl.receiver.type);
        const typeName = recvType.name ?? typeToString(recvType);
        if (!this.methods.has(typeName)) this.methods.set(typeName, new Map());
        const table = this.methods.get(typeName);
        if (table.has(decl.name)) this.error(`method ${typeName}.${decl.name} redeclared`, decl);
        table.set(decl.name, decl);
      } else if (decl.kind === "VarDecl" || decl.kind === "ConstDecl") {
        decl.names.forEach((name, i) => {
          let type = decl.type;
          if (!type && decl.values[i]) type = this.inferConstType(decl.values[i]);
          if (!type && decl.values.length === 1) type = T_ANY;
          this.globals.set(name, type ?? T_ANY);
        });
      }
    }
  }
  inferConstType(expr) {
    if (!expr) return T_ANY;
    switch (expr.kind) {
      case "IntLit": return T_INT;
      case "FloatLit": return T_FLOAT;
      case "StringLit": return T_STRING;
      case "BoolLit": return T_BOOL;
      case "NilLit": return T_NIL;
      case "Unary": return this.inferConstType(expr.expr);
      case "Binary": {
        const l = this.inferConstType(expr.left);
        const r = this.inferConstType(expr.right);
        if (["==", "!=", "<", "<=", ">", ">=", "&&", "||"].includes(expr.op)) return T_BOOL;
        if (l === T_STRING || r === T_STRING) return T_STRING;
        if (l === T_FLOAT || r === T_FLOAT) return T_FLOAT;
        return T_INT;
      }
      case "Ident":
        if (expr.name === "iota") return T_INT;
        return this.globals.get(expr.name) ?? T_ANY;
      default: return T_ANY;
    }
  }
  checkGlobals() {
    this.pushScope();
    for (const decl of this.file.decls) {
      if (decl.kind === "VarDecl" || decl.kind === "ConstDecl") {
        this.checkVarDecl(decl, true);
      }
    }
    this.popScope();
  }
  checkVarDecl(decl, isGlobal = false) {
    const valueTypes = this.inferValueList(decl.values, decl.names.length);
    decl.names.forEach((name, i) => {
      const valueType = valueTypes[i] ?? valueTypes[0] ?? T_ANY;
      const declared = decl.type ?? valueType;
      if (decl.type && decl.values.length && !isAssignable(decl.type, valueType, (t) => this.resolve(t))) {
        this.error(`cannot assign ${typeToString(valueType)} to ${name} of type ${typeToString(decl.type)}`, decl);
      }
      if (decl.kind === "ConstDecl" && decl.values.length === 0 && decl.iotaIndex === 0) {
        this.error(`missing value in const declaration of ${name}`, decl);
      }
      if (!isGlobal) this.declare(name, declared, decl, decl.kind === "ConstDecl" ? "const" : "var");
    });
  }
  checkFunc(decl) {
    const savedFunc = this.currentFunc;
    const savedLoop = this.loopDepth;
    this.currentFunc = decl;
    this.loopDepth = 0;
    this.pushScope();
    if (decl.receiver && decl.receiver.name) {
      this.declare(decl.receiver.name, decl.receiver.type, decl, "receiver");
    }
    for (const param of decl.params) {
      const type = param.variadic ? sliceType(param.type) : param.type;
      if (param.name) this.declare(param.name, type, decl, "param");
    }
    for (const result of decl.results) {
      if (result.name) this.declare(result.name, result.type, decl, "result");
    }
    if (decl.body) this.checkBlock(decl.body, false);
    this.popScope();
    this.currentFunc = savedFunc;
    this.loopDepth = savedLoop;
  }
  checkBlock(block, scoped = true) {
    if (scoped) this.pushScope();
    for (const stmt of block.stmts) this.checkStmt(stmt);
    if (scoped) this.popScope();
  }
  checkStmt(stmt) {
    if (!stmt) return;
    switch (stmt.kind) {
      case "Block": this.checkBlock(stmt); return;
      case "ExprStmt": this.infer(stmt.expr); return;
      case "VarDecl": case "ConstDecl": this.checkVarDecl(stmt); return;
      case "TypeDecl":
        this.typeEnv.define(stmt.name, stmt.type);
        return;
      case "ShortDecl": {
        const types = this.inferValueList(stmt.values, stmt.names.length);
        let anyNew = false;
        stmt.names.forEach((name, i) => {
          if (name !== "_" && !this.scopes.at(-1)?.has(name)) anyNew = true;
          this.declare(name, types[i] ?? T_ANY, stmt);
        });
        if (!anyNew && stmt.names.some((n) => n !== "_") && this.options.strictShortDecl) {
          this.error("no new variables on left side of :=", stmt);
        }
        return;
      }
      case "Assign": {
        const types = this.inferValueList(stmt.values, stmt.targets.length);
        stmt.targets.forEach((target, i) => {
          const targetType = this.inferTarget(target);
          const valueType = types[i] ?? T_ANY;
          if (stmt.op === "=" && !isAssignable(targetType, valueType, (t) => this.resolve(t))) {
            this.error(`cannot assign ${typeToString(valueType)} to ${typeToString(targetType)}`, stmt);
          }
          if (target.kind === "Ident" && target.name !== "_") {
            const existing = this.lookup(target.name);
            if (!existing) this.error(`undefined: ${target.name}`, target);
          }
        });
        return;
      }
      case "IncDec": {
        const t = this.inferTarget(stmt.target);
        if (!isNumeric(this.resolve(t)) && t !== T_ANY) {
          this.error(`invalid operation: ${stmt.op} on non-numeric ${typeToString(t)}`, stmt);
        }
        return;
      }
      case "Send": {
        const chanTypeValue = this.resolve(this.infer(stmt.chan));
        const valueType = this.infer(stmt.value);
        if (chanTypeValue.kind === "chan") {
          if (chanTypeValue.dir === "recv") this.error("send on receive-only channel", stmt);
          if (!isAssignable(chanTypeValue.elem, valueType, (t) => this.resolve(t))) {
            this.error(`cannot send ${typeToString(valueType)} on channel of ${typeToString(chanTypeValue.elem)}`, stmt);
          }
        } else if (chanTypeValue !== T_ANY) {
          this.error(`send on non-channel ${typeToString(chanTypeValue)}`, stmt);
        }
        return;
      }
      case "If": {
        this.pushScope();
        if (stmt.init) this.checkStmt(stmt.init);
        const condType = this.infer(stmt.cond);
        if (!isBool(this.resolve(condType)) && condType !== T_ANY) {
          this.error(`non-boolean condition in if statement: ${typeToString(condType)}`, stmt.cond);
        }
        this.checkBlock(stmt.then);
        if (stmt.else) this.checkStmt(stmt.else);
        this.popScope();
        return;
      }
      case "For": {
        this.pushScope();
        if (stmt.init) this.checkStmt(stmt.init);
        if (stmt.cond) {
          const condType = this.infer(stmt.cond);
          if (!isBool(this.resolve(condType)) && condType !== T_ANY) {
            this.error(`non-boolean condition in for statement: ${typeToString(condType)}`, stmt.cond);
          }
        }
        this.loopDepth++;
        this.checkBlock(stmt.body);
        this.loopDepth--;
        if (stmt.post) this.checkStmt(stmt.post);
        this.popScope();
        return;
      }
      case "Range": {
        const exprType = this.resolve(this.infer(stmt.expr));
        let keyType = T_INT;
        let valueType = T_ANY;
        if (exprType.kind === "slice" || exprType.kind === "array") valueType = exprType.elem;
        else if (exprType.kind === "map") {
          keyType = exprType.key;
          valueType = exprType.value;
        } else if (exprType.kind === "chan") {
          keyType = exprType.elem;
          valueType = null;
        } else if (exprType.name === "int") {
          valueType = null;
        } else if (isString(exprType)) {
          valueType = basicType("rune");
        } else if (exprType !== T_ANY) {
          this.error(`cannot range over ${typeToString(exprType)}`, stmt.expr);
        }
        this.pushScope();
        if (stmt.key) this.declare(stmt.key, keyType, stmt);
        if (stmt.value) {
          if (valueType === null) this.error("range over channel permits only one iteration variable", stmt);
          this.declare(stmt.value, valueType ?? T_ANY, stmt);
        }
        this.loopDepth++;
        this.checkBlock(stmt.body, false);
        this.loopDepth--;
        this.popScope();
        return;
      }
      case "Switch": {
        this.pushScope();
        if (stmt.init) this.checkStmt(stmt.init);
        const tagType = stmt.tag ? this.infer(stmt.tag) : T_BOOL;
        this.switchDepth++;
        for (const clause of stmt.cases) {
          this.pushScope();
          if (clause.values) {
            for (const value of clause.values) {
              const valueType = this.infer(value);
              if (stmt.tag && !isAssignable(tagType, valueType, (t) => this.resolve(t)) &&
                  !isAssignable(valueType, tagType, (t) => this.resolve(t))) {
                this.error(`case value ${typeToString(valueType)} does not match switch type ${typeToString(tagType)}`, value);
              }
            }
          }
          for (const inner of clause.body) this.checkStmt(inner);
          this.popScope();
        }
        this.switchDepth--;
        this.popScope();
        return;
      }
      case "TypeSwitch": {
        this.pushScope();
        if (stmt.init) this.checkStmt(stmt.init);
        this.infer(stmt.expr);
        for (const clause of stmt.cases) {
          this.pushScope();
          if (stmt.assignName) this.declare(stmt.assignName, T_ANY, stmt);
          for (const inner of clause.body) this.checkStmt(inner);
          this.popScope();
        }
        this.popScope();
        return;
      }
      case "Select": {
        this.selectDepth++;
        for (const clause of stmt.cases) {
          this.pushScope();
          if (clause.comm) this.checkStmt(clause.comm);
          for (const inner of clause.body) this.checkStmt(inner);
          this.popScope();
        }
        this.selectDepth--;
        return;
      }
      case "Return": {
        const expected = this.currentFunc ? this.currentFunc.results : [];
        if (stmt.values.length === 0 && expected.length > 0) {
          const named = expected.every((r) => r.name);
          if (!named) this.error(`not enough return values: have 0, want ${expected.length}`, stmt);
          return;
        }
        const types = this.inferValueList(stmt.values, expected.length);
        if (expected.length && types.length !== expected.length) {
          this.error(`wrong number of return values: have ${types.length}, want ${expected.length}`, stmt);
        }
        expected.forEach((result, i) => {
          const actual = types[i];
          if (actual && !isAssignable(result.type, actual, (t) => this.resolve(t))) {
            this.error(`cannot return ${typeToString(actual)} as ${typeToString(result.type)}`, stmt);
          }
        });
        return;
      }
      case "Break":
        if (this.loopDepth === 0 && this.switchDepth === 0 && this.selectDepth === 0 && !stmt.label) {
          this.error("break is not in a loop, switch, or select", stmt);
        }
        return;
      case "Continue":
        if (this.loopDepth === 0 && !stmt.label) this.error("continue is not in a loop", stmt);
        return;
      case "Fallthrough":
        if (this.switchDepth === 0) this.error("fallthrough is not in a switch", stmt);
        return;
      case "Go": case "Defer": {
        if (!stmt.call || stmt.call.kind !== "Call") {
          this.error(`${stmt.kind.toLowerCase()} requires a function call`, stmt);
        } else {
          this.infer(stmt.call);
        }
        return;
      }
      case "Labeled":
        this.checkStmt(stmt.stmt);
        return;
      case "Goto":
        this.warn("goto is parsed but not executed by PawGo", stmt);
        return;
      case "Empty":
        return;
      default:
        this.warn(`unchecked statement kind ${stmt.kind}`, stmt);
    }
  }
  inferTarget(target) {
    if (target.kind === "Ident") {
      if (target.name === "_") return T_ANY;
      const found = this.lookup(target.name);
      if (!found) {
        this.error(`undefined: ${target.name}`, target);
        return T_ANY;
      }
      return found;
    }
    return this.infer(target);
  }
  inferValueList(values, expectedCount) {
    if (!values.length) return [];
    if (values.length === 1) {
      const single = values[0];
      const t = this.infer(single);
      if (t && t.kind === "tuple") return t.elems;
      if (expectedCount > 1 && this.isTwoValueExpr(single)) {
        return [t, T_BOOL];
      }
      if (expectedCount > 1 && t === T_ANY) return Array(expectedCount).fill(T_ANY);
      return [t];
    }
    return values.map((v) => this.infer(v));
  }
  isTwoValueExpr(expr) {
    if (!expr) return false;
    if (expr.kind === "Unary" && expr.op === "<-") return true;
    if (expr.kind === "TypeAssert") return true;
    if (expr.kind === "Index") return true;
    if (expr.kind === "Paren") return this.isTwoValueExpr(expr.expr);
    return false;
  }
  infer(expr) {
    if (!expr) return T_ANY;
    switch (expr.kind) {
      case "IntLit": return T_INT;
      case "FloatLit": return T_FLOAT;
      case "StringLit": return T_STRING;
      case "BoolLit": return T_BOOL;
      case "NilLit": return T_NIL;
      case "Paren": return this.infer(expr.expr);
      case "Ident": {
        if (expr.name === "_") return T_ANY;
        this.usedVars.add(expr.name);
        const found = this.lookup(expr.name);
        if (!found) {
          this.error(`undefined: ${expr.name}`, expr);
          return T_ANY;
        }
        return found;
      }
      case "TypeExpr": return namedType(`type:${typeToString(expr.type)}`);
      case "Unary": return this.inferUnary(expr);
      case "Binary": return this.inferBinary(expr);
      case "Call": return this.inferCall(expr);
      case "Selector": return this.inferSelector(expr);
      case "Index": {
        const objType = this.resolve(deref(this.infer(expr.object)));
        this.infer(expr.index);
        if (objType.kind === "slice" || objType.kind === "array") return objType.elem;
        if (objType.kind === "map") return objType.value;
        if (isString(objType)) return basicType("byte");
        return T_ANY;
      }
      case "SliceExpr": {
        const objType = this.resolve(deref(this.infer(expr.object)));
        if (expr.low) this.infer(expr.low);
        if (expr.high) this.infer(expr.high);
        if (isString(objType)) return T_STRING;
        if (objType.kind === "slice" || objType.kind === "array") return sliceType(objType.elem);
        return T_ANY;
      }
      case "CompositeLit": return this.inferComposite(expr);
      case "FuncLit": {
        this.pushScope();
        for (const param of expr.params) {
          if (param.name) this.declare(param.name, param.variadic ? sliceType(param.type) : param.type, expr, "param");
        }
        for (const result of expr.results) {
          if (result.name) this.declare(result.name, result.type, expr, "result");
        }
        const saved = this.currentFunc;
        this.currentFunc = expr;
        this.checkBlock(expr.body, false);
        this.currentFunc = saved;
        this.popScope();
        return funcType(expr.params.map((p) => p.type), expr.results.map((r) => r.type));
      }
      case "TypeAssert": {
        this.infer(expr.object);
        return expr.type ?? T_ANY;
      }
      default:
        return T_ANY;
    }
  }
  inferUnary(expr) {
    const operand = this.infer(expr.expr);
    const resolved = this.resolve(operand);
    switch (expr.op) {
      case "!":
        if (!isBool(resolved) && operand !== T_ANY) this.error(`invalid operation: ! on ${typeToString(operand)}`, expr);
        return T_BOOL;
      case "-": case "+": case "^":
        return isNumeric(resolved) ? operand : T_ANY;
      case "<-":
        if (resolved.kind === "chan") {
          if (resolved.dir === "send") this.error("receive from send-only channel", expr);
          return resolved.elem;
        }
        if (operand !== T_ANY) this.error(`receive from non-channel ${typeToString(operand)}`, expr);
        return T_ANY;
      case "*":
        return resolved.kind === "ptr" ? resolved.elem : T_ANY;
      case "&":
        return ptrType(operand);
      default:
        return T_ANY;
    }
  }
  inferBinary(expr) {
    const left = this.infer(expr.left);
    const right = this.infer(expr.right);
    const rl = this.resolve(left);
    const rr = this.resolve(right);
    if (expr.op === "&&" || expr.op === "||") {
      if ((!isBool(rl) && left !== T_ANY) || (!isBool(rr) && right !== T_ANY)) {
        this.error(`invalid operation: ${expr.op} requires bool operands`, expr);
      }
      return T_BOOL;
    }
    if (["==", "!=", "<", "<=", ">", ">="].includes(expr.op)) return T_BOOL;
    if (expr.op === "+" && (isString(rl) || isString(rr))) {
      if (!(isString(rl) && isString(rr)) && left !== T_ANY && right !== T_ANY) {
        this.error("invalid operation: string + non-string", expr);
      }
      return T_STRING;
    }
    if (isNumeric(rl) || isNumeric(rr)) {
      if (rl.name === "float64" || rr.name === "float64") return T_FLOAT;
      return T_INT;
    }
    return T_ANY;
  }
  inferSelector(expr) {
    if (expr.object.kind === "Ident" && this.packages.has(expr.object.name)) {
      const path = this.packages.get(expr.object.name);
      const members = packageMembers(path);
      if (members.length && !members.includes(expr.name) && !this.options.allowUnknownMembers) {
        this.error(`undefined: ${expr.object.name}.${expr.name}`, expr);
      }
      const known = PACKAGE_RETURN_TYPES[`${expr.object.name}.${expr.name}`];
      if (known) return funcType([T_ANY], [known]);
      return funcType([T_ANY], [T_ANY]);
    }
    const objType = this.infer(expr.object);
    const resolved = this.resolve(deref(objType));
    if (resolved.kind === "struct") {
      const field = resolved.fields.find((f) => f.name === expr.name);
      if (field) return field.type;
    }
    const typeName = deref(objType).name ?? resolved.name;
    if (typeName && this.methods.has(typeName)) {
      const method = this.methods.get(typeName).get(expr.name);
      if (method) return funcType(method.params.map((p) => p.type), method.results.map((r) => r.type));
    }
    if (METHOD_RETURN_TYPES[expr.name]) {
      return funcType([], [METHOD_RETURN_TYPES[expr.name]]);
    }
    return T_ANY;
  }
  inferCall(expr) {
    const callee = expr.func;
    if (callee.kind === "TypeExpr") {
      for (const arg of expr.args) if (arg.kind !== "TypeExpr") this.infer(arg);
      return callee.type;
    }
    if (callee.kind === "Ident" && BUILTIN_NAMES.has(callee.name) && !this.scopes.some((s) => s.has(callee.name))) {
      return this.inferBuiltinCall(callee.name, expr);
    }
    if (callee.kind === "Ident" && this.typeEnv.has(callee.name) && !this.lookup(callee.name)?.kind?.startsWith?.("func")) {
      const isFunc = this.functions.has(callee.name);
      if (!isFunc) {
        for (const arg of expr.args) this.infer(arg);
        return namedType(callee.name);
      }
    }
    const calleeType = this.infer(callee);
    const argTypes = expr.args.map((arg) => (arg.kind === "TypeExpr" ? T_ANY : this.infer(arg)));
    if (calleeType && calleeType.kind === "func") {
      const params = calleeType.params;
      const variadic = params.length > 0 && this.isVariadicCallee(callee);
      if (!variadic && params.length && argTypes.length !== params.length && calleeType.params[0] !== T_ANY) {
        this.error(`wrong number of arguments: have ${argTypes.length}, want ${params.length}`, expr);
      }
      if (!expr.spread) params.forEach((param, i) => {
        const actual = argTypes[i];
        if (actual && param !== T_ANY && !isAssignable(param, actual, (t) => this.resolve(t))) {
          this.error(`cannot use ${typeToString(actual)} as ${typeToString(param)} in argument ${i + 1}`, expr.args[i] ?? expr);
        }
      });
      if (!calleeType.results.length) return T_VOID;
      if (calleeType.results.length === 1) return calleeType.results[0];
      return tupleType(calleeType.results);
    }
    return T_ANY;
  }
  isVariadicCallee(callee) {
    if (callee.kind === "Ident" && this.functions.has(callee.name)) {
      const fn = this.functions.get(callee.name);
      return fn.params.at(-1)?.variadic === true;
    }
    if (callee.kind === "Selector" && callee.object.kind === "Ident" && this.packages.has(callee.object.name)) return true;
    return false;
  }
  inferBuiltinCall(name, expr) {
    const argTypes = expr.args.map((arg) => (arg.kind === "TypeExpr" ? null : this.infer(arg)));
    switch (name) {
      case "len": case "cap":
        if (expr.args.length !== 1) this.error(`${name} requires one argument`, expr);
        return T_INT;
      case "append": {
        const first = argTypes[0] ?? T_ANY;
        const resolved = this.resolve(first);
        if (resolved.kind !== "slice" && resolved.kind !== "array" && first !== T_ANY) {
          this.error(`append to non-slice ${typeToString(first)}`, expr);
        }
        return first;
      }
      case "make": {
        const typeArg = expr.args[0];
        if (!typeArg || typeArg.kind !== "TypeExpr") {
          this.error("make requires a type as first argument", expr);
          return T_ANY;
        }
        const t = this.resolve(typeArg.type);
        if (!["slice", "array", "map", "chan"].includes(t.kind)) {
          this.error(`cannot make ${typeToString(typeArg.type)}`, expr);
        }
        return typeArg.type;
      }
      case "new": {
        const typeArg = expr.args[0];
        if (typeArg && typeArg.kind === "TypeExpr") return ptrType(typeArg.type);
        return ptrType(T_ANY);
      }
      case "close": {
        const t = this.resolve(argTypes[0] ?? T_ANY);
        if (t.kind !== "chan" && argTypes[0] !== T_ANY) this.error("close of non-channel", expr);
        return T_VOID;
      }
      case "delete": return T_VOID;
      case "copy": return T_INT;
      case "panic": return T_VOID;
      case "recover": return T_ANY;
      case "print": case "println": return T_VOID;
      case "min": case "max": return argTypes[0] ?? T_ANY;
      case "clear": return T_VOID;
      case "real": case "imag": return T_FLOAT;
      default: return T_ANY;
    }
  }
  inferComposite(expr) {
    const type = expr.type ?? T_ANY;
    const resolved = this.resolve(type);
    for (const element of expr.elements) {
      if (element.kind === "KeyValue") {
        if (resolved.kind === "struct" && element.keyName) {
          const field = resolved.fields.find((f) => f.name === element.keyName);
          if (!field) this.error(`unknown field ${element.keyName} in struct literal`, element);
          else {
            const valueType = this.infer(element.value);
            if (!isAssignable(field.type, valueType, (t) => this.resolve(t))) {
              this.error(`cannot assign ${typeToString(valueType)} to field ${element.keyName} of type ${typeToString(field.type)}`, element);
            }
            continue;
          }
        }
        if (element.key) this.infer(element.key);
        this.infer(element.value);
      } else {
        this.infer(element);
      }
    }
    return type;
  }
  checkInterfaceSatisfaction(typeName, ifaceType) {
    const resolved = this.resolve(ifaceType);
    if (resolved.kind !== "interface") return true;
    const table = this.methods.get(typeName) ?? new Map();
    return resolved.methods.every((m) => m.embedded || table.has(m.name));
  }
}
export function checkFile(file, options = {}) {
  return new Checker(file, options).check();
}
export function formatDiagnostics(result) {
  const all = [...result.errors, ...result.warnings];
  return all.map((d) => `${d.line}:${d.col} ${d.severity}: ${d.message}`).join("\n");
}
export { mapType, basicType };
