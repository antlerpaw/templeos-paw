import { cloneAst, expressionContainsKind, isPureExpression } from "./ast.mjs";
export class Optimizer {
  constructor(options = {}) {
    this.foldConstants = options.foldConstants ?? true;
    this.eliminateDeadCode = options.eliminateDeadCode ?? true;
    this.inlineSmallFunctions = options.inlineSmallFunctions ?? true;
    this.maxInlineNodes = options.maxInlineNodes ?? 24;
    this.stats = {
      folded: 0,
      identities: 0,
      deadBranches: 0,
      deadStatements: 0,
      inlined: 0,
      simplifiedLogical: 0,
    };
    this.inlineCandidates = new Map();
  }
  optimize(program) {
    const copy = cloneAst(program);
    if (this.inlineSmallFunctions) {
      this.collectInlineCandidates(copy.body);
    }
    copy.body = this.optimizeStatements(copy.body, true);
    return { program: copy, stats: { ...this.stats } };
  }
  collectInlineCandidates(statements) {
    for (const statement of statements) {
      const target =
        statement.kind === "exportDecl" ? statement.declaration : statement;
      if (target.kind !== "fnDecl" || target.isAsync) {
        continue;
      }
      const candidate = this.inlineCandidateFor(target);
      if (candidate !== null) {
        this.inlineCandidates.set(target.name, candidate);
      }
    }
  }
  inlineCandidateFor(declaration) {
    const body = declaration.body.body;
    if (body.length !== 1 || body[0].kind !== "return" || !body[0].value) {
      return null;
    }
    const expr = body[0].value;
    const forbidden = new Set([
      "call",
      "new",
      "await",
      "assign",
      "update",
      "this",
      "superCall",
      "superMember",
      "fnExpr",
      "arrow",
    ]);
    if (expressionContainsKind(expr, forbidden)) {
      return null;
    }
    if (this.countExpressionNodes(expr) > this.maxInlineNodes) {
      return null;
    }
    const paramNames = declaration.params.map((param) => param.name);
    if (declaration.params.some((param) => param.rest || param.defaultValue)) {
      return null;
    }
    const uses = new Map(paramNames.map((name) => [name, 0]));
    this.countIdentifierUses(expr, uses);
    for (const [name, count] of uses) {
      if (count === 0) {
        continue;
      }
      if (name === declaration.name) {
        return null;
      }
    }
    return {
      name: declaration.name,
      params: paramNames,
      uses,
      expr,
    };
  }
  countExpressionNodes(expr) {
    let count = 0;
    const visit = (value) => {
      if (!value || typeof value !== "object") {
        return;
      }
      if (typeof value.kind === "string") {
        count += 1;
      }
      for (const field of Object.values(value)) {
        if (Array.isArray(field)) {
          field.forEach(visit);
        } else if (field && typeof field === "object") {
          visit(field);
        }
      }
    };
    visit(expr);
    return count;
  }
  countIdentifierUses(expr, uses) {
    if (!expr || typeof expr !== "object") {
      return;
    }
    if (expr.kind === "ident" && uses.has(expr.name)) {
      uses.set(expr.name, uses.get(expr.name) + 1);
    }
    for (const field of Object.values(expr)) {
      if (Array.isArray(field)) {
        for (const item of field) {
          this.countIdentifierUses(item, uses);
        }
      } else if (field && typeof field === "object") {
        this.countIdentifierUses(field, uses);
      }
    }
  }
  optimizeStatements(statements, topLevel = false) {
    const result = [];
    let terminated = false;
    for (const statement of statements) {
      if (terminated && this.eliminateDeadCode) {
        if (statement.kind === "fnDecl" || statement.kind === "classDecl") {
          result.push(this.optimizeStatement(statement));
          continue;
        }
        this.stats.deadStatements += 1;
        continue;
      }
      const optimized = this.optimizeStatement(statement);
      if (optimized === null) {
        continue;
      }
      if (Array.isArray(optimized)) {
        result.push(...optimized);
        continue;
      }
      result.push(optimized);
      if (this.isTerminator(optimized)) {
        terminated = true;
      }
    }
    return result;
  }
  isTerminator(statement) {
    return ["return", "throw", "break", "continue"].includes(statement.kind);
  }
  optimizeBlock(block) {
    if (!block) {
      return block;
    }
    return { ...block, body: this.optimizeStatements(block.body, false) };
  }
  optimizeStatement(statement) {
    switch (statement.kind) {
      case "block":
        return this.optimizeBlock(statement);
      case "decl":
        return {
          ...statement,
          declarations: statement.declarations.map((declarator) => ({
            ...declarator,
            init: declarator.init ? this.optimizeExpr(declarator.init) : null,
          })),
        };
      case "fnDecl":
        return { ...statement, body: this.optimizeBlock(statement.body) };
      case "classDecl":
        return this.optimizeClass(statement);
      case "exprStmt":
        return { ...statement, expr: this.optimizeExpr(statement.expr) };
      case "if":
        return this.optimizeIf(statement);
      case "while":
        return this.optimizeWhile(statement);
      case "for":
        return {
          ...statement,
          init: statement.init ? this.optimizeStatement(statement.init) : null,
          test: statement.test ? this.optimizeExpr(statement.test) : null,
          update: statement.update ? this.optimizeExpr(statement.update) : null,
          body: this.optimizeBlock(statement.body),
        };
      case "forOf":
      case "forIn":
        return {
          ...statement,
          iterable: this.optimizeExpr(statement.iterable),
          body: this.optimizeBlock(statement.body),
        };
      case "return":
        return {
          ...statement,
          value: statement.value ? this.optimizeExpr(statement.value) : null,
        };
      case "throw":
        return { ...statement, value: this.optimizeExpr(statement.value) };
      case "try":
        return {
          ...statement,
          block: this.optimizeBlock(statement.block),
          handler: statement.handler
            ? { ...statement.handler, body: this.optimizeBlock(statement.handler.body) }
            : null,
          finalizer: statement.finalizer
            ? this.optimizeBlock(statement.finalizer)
            : null,
        };
      case "exportDecl":
        return {
          ...statement,
          declaration: this.optimizeStatement(statement.declaration),
        };
      default:
        return statement;
    }
  }
  optimizeClass(statement) {
    const members = statement.members.map((member) => {
      if (member.memberKind === "field") {
        return {
          ...member,
          init: member.init ? this.optimizeExpr(member.init) : null,
        };
      }
      return { ...member, body: this.optimizeBlock(member.body) };
    });
    return {
      ...statement,
      superclass: statement.superclass
        ? this.optimizeExpr(statement.superclass)
        : null,
      members,
    };
  }
  optimizeIf(statement) {
    const test = this.optimizeExpr(statement.test);
    const consequent = this.optimizeBlock(statement.consequent);
    const alternate = statement.alternate
      ? this.optimizeBlock(statement.alternate)
      : null;
    if (this.eliminateDeadCode && this.isLiteral(test)) {
      this.stats.deadBranches += 1;
      if (this.truthy(test)) {
        return consequent.body;
      }
      return alternate ? alternate.body : null;
    }
    return { ...statement, test, consequent, alternate };
  }
  optimizeWhile(statement) {
    const test = this.optimizeExpr(statement.test);
    const body = this.optimizeBlock(statement.body);
    if (this.eliminateDeadCode && this.isLiteral(test) && !this.truthy(test)) {
      this.stats.deadBranches += 1;
      return null;
    }
    return { ...statement, test, body };
  }
  isLiteral(expr) {
    return ["num", "str", "bool", "null"].includes(expr.kind);
  }
  truthy(expr) {
    if (expr.kind === "null") {
      return false;
    }
    return Boolean(expr.value);
  }
  literalNode(value, at) {
    if (value === null || value === undefined) {
      return { kind: "null", value: null, line: at.line, col: at.col };
    }
    if (typeof value === "number") {
      return { kind: "num", value, line: at.line, col: at.col };
    }
    if (typeof value === "string") {
      return { kind: "str", value, line: at.line, col: at.col };
    }
    if (typeof value === "boolean") {
      return { kind: "bool", value, line: at.line, col: at.col };
    }
    return null;
  }
  optimizeExpr(expr) {
    if (!expr) {
      return expr;
    }
    switch (expr.kind) {
      case "num":
      case "str":
      case "bool":
      case "null":
      case "ident":
      case "this":
        return expr;
      case "interp":
        return this.optimizeInterp(expr);
      case "array":
        return {
          ...expr,
          elements: expr.elements.map((element) => this.optimizeExpr(element)),
        };
      case "object":
        return {
          ...expr,
          properties: expr.properties.map((property) => ({
            ...property,
            key:
              property.computed && typeof property.key === "object"
                ? this.optimizeExpr(property.key)
                : property.key,
            value: this.optimizeExpr(property.value),
          })),
        };
      case "fnExpr":
      case "arrow":
        return { ...expr, body: this.optimizeBlock(expr.body) };
      case "call":
        return this.optimizeCall(expr);
      case "new":
        return {
          ...expr,
          callee: this.optimizeExpr(expr.callee),
          args: expr.args.map((arg) => this.optimizeExpr(arg)),
        };
      case "member":
        return { ...expr, object: this.optimizeExpr(expr.object) };
      case "index":
        return {
          ...expr,
          object: this.optimizeExpr(expr.object),
          index: this.optimizeExpr(expr.index),
        };
      case "unary":
        return this.optimizeUnary(expr);
      case "binary":
        return this.optimizeBinary(expr);
      case "logical":
        return this.optimizeLogical(expr);
      case "ternary":
        return this.optimizeTernary(expr);
      case "assign":
        return {
          ...expr,
          target: this.optimizeExpr(expr.target),
          value: this.optimizeExpr(expr.value),
        };
      case "update":
        return { ...expr, argument: this.optimizeExpr(expr.argument) };
      case "await":
        return { ...expr, argument: this.optimizeExpr(expr.argument) };
      case "superCall":
        return {
          ...expr,
          args: expr.args.map((arg) => this.optimizeExpr(arg)),
        };
      case "spread":
        return { ...expr, argument: this.optimizeExpr(expr.argument) };
      default:
        return expr;
    }
  }
  optimizeInterp(expr) {
    const parts = expr.parts.map((part) => {
      if (part.text !== undefined) {
        return part;
      }
      return { expr: this.optimizeExpr(part.expr) };
    });
    if (this.foldConstants && parts.every((part) => part.text !== undefined || this.isLiteral(part.expr))) {
      let text = "";
      for (const part of parts) {
        if (part.text !== undefined) {
          text += part.text;
        } else {
          text += String(part.expr.value ?? "null");
        }
      }
      this.stats.folded += 1;
      return this.literalNode(text, expr);
    }
    return { ...expr, parts };
  }
  optimizeCall(expr) {
    const callee = this.optimizeExpr(expr.callee);
    const args = expr.args.map((arg) => this.optimizeExpr(arg));
    const optimized = { ...expr, callee, args };
    if (!this.inlineSmallFunctions || callee.kind !== "ident") {
      return optimized;
    }
    const candidate = this.inlineCandidates.get(callee.name);
    if (!candidate || args.length !== candidate.params.length) {
      return optimized;
    }
    if (args.some((arg) => arg.kind === "spread")) {
      return optimized;
    }
    const safe = candidate.params.every((name, index) => {
      const uses = candidate.uses.get(name) ?? 0;
      if (uses <= 1) {
        return true;
      }
      return this.isLiteral(args[index]) || args[index].kind === "ident";
    });
    if (!safe) {
      return optimized;
    }
    const substitution = new Map();
    candidate.params.forEach((name, index) => {
      substitution.set(name, args[index]);
    });
    this.stats.inlined += 1;
    return this.optimizeExpr(this.substituteExpr(candidate.expr, substitution));
  }
  substituteExpr(expr, substitution) {
    if (!expr || typeof expr !== "object") {
      return expr;
    }
    if (expr.kind === "ident" && substitution.has(expr.name)) {
      return cloneAst(substitution.get(expr.name));
    }
    const copy = { ...expr };
    for (const [key, field] of Object.entries(copy)) {
      if (Array.isArray(field)) {
        copy[key] = field.map((item) =>
          item && typeof item === "object" && item.kind
            ? this.substituteExpr(item, substitution)
            : item,
        );
      } else if (field && typeof field === "object" && field.kind) {
        copy[key] = this.substituteExpr(field, substitution);
      }
    }
    return copy;
  }
  optimizeUnary(expr) {
    const argument = this.optimizeExpr(expr.argument);
    const optimized = { ...expr, argument };
    if (!this.foldConstants) {
      return optimized;
    }
    if (expr.op === "typeof" && this.isLiteral(argument)) {
      const typeName =
        argument.kind === "num"
          ? "number"
          : argument.kind === "str"
            ? "string"
            : argument.kind === "bool"
              ? "boolean"
              : "object";
      this.stats.folded += 1;
      return this.literalNode(typeName, expr);
    }
    if (!this.isLiteral(argument)) {
      if (expr.op === "!" && argument.kind === "unary" && argument.op === "!") {
        this.stats.identities += 1;
        return argument.argument;
      }
      return optimized;
    }
    let value;
    switch (expr.op) {
      case "!":
        value = !this.truthy(argument);
        break;
      case "-":
        value = -argument.value;
        break;
      case "+":
        value = +argument.value;
        break;
      case "~":
        value = ~argument.value;
        break;
      default:
        return optimized;
    }
    this.stats.folded += 1;
    return this.literalNode(value, expr) ?? optimized;
  }
  optimizeBinary(expr) {
    const left = this.optimizeExpr(expr.left);
    const right = this.optimizeExpr(expr.right);
    const optimized = { ...expr, left, right };
    if (this.foldConstants && this.isLiteral(left) && this.isLiteral(right)) {
      const folded = this.foldBinary(expr.op, left, right);
      if (folded !== undefined) {
        this.stats.folded += 1;
        return this.literalNode(folded, expr) ?? optimized;
      }
    }
    const identity = this.binaryIdentity(expr.op, left, right);
    if (identity !== null) {
      this.stats.identities += 1;
      return identity;
    }
    return optimized;
  }
  foldBinary(op, left, right) {
    const a = left.kind === "null" ? null : left.value;
    const b = right.kind === "null" ? null : right.value;
    switch (op) {
      case "+":
        return a + b;
      case "-":
        return a - b;
      case "*":
        return a * b;
      case "/":
        return b === 0 ? undefined : a / b;
      case "%":
        return b === 0 ? undefined : a % b;
      case "**":
        return a ** b;
      case "==":
        return a === b;
      case "!=":
        return a !== b;
      case "<":
        return a < b;
      case "<=":
        return a <= b;
      case ">":
        return a > b;
      case ">=":
        return a >= b;
      case "<<":
        return a << b;
      case ">>":
        return a >> b;
      case "&":
        return a & b;
      case "|":
        return a | b;
      case "^":
        return a ^ b;
      default:
        return undefined;
    }
  }
  binaryIdentity(op, left, right) {
    const isNum = (expr, value) => expr.kind === "num" && expr.value === value;
    if (op === "+" && isNum(right, 0) && isPureExpression(left)) {
      return left;
    }
    if (op === "+" && isNum(left, 0) && isPureExpression(right)) {
      return right;
    }
    if (op === "-" && isNum(right, 0)) {
      return left;
    }
    if (op === "*" && isNum(right, 1)) {
      return left;
    }
    if (op === "*" && isNum(left, 1)) {
      return right;
    }
    if (op === "*" && isNum(right, 0) && isPureExpression(left)) {
      return { kind: "num", value: 0, line: right.line, col: right.col };
    }
    if (op === "/" && isNum(right, 1)) {
      return left;
    }
    if (op === "**" && isNum(right, 1)) {
      return left;
    }
    if (op === "**" && isNum(right, 0) && isPureExpression(left)) {
      return { kind: "num", value: 1, line: right.line, col: right.col };
    }
    return null;
  }
  optimizeLogical(expr) {
    const left = this.optimizeExpr(expr.left);
    const right = this.optimizeExpr(expr.right);
    const optimized = { ...expr, left, right };
    if (!this.foldConstants || !this.isLiteral(left)) {
      return optimized;
    }
    this.stats.simplifiedLogical += 1;
    if (expr.op === "&&" || expr.op === "and") {
      return this.truthy(left) ? right : left;
    }
    if (expr.op === "||" || expr.op === "or") {
      return this.truthy(left) ? left : right;
    }
    if (expr.op === "??") {
      return left.kind === "null" ? right : left;
    }
    return optimized;
  }
  optimizeTernary(expr) {
    const test = this.optimizeExpr(expr.test);
    const consequent = this.optimizeExpr(expr.consequent);
    const alternate = this.optimizeExpr(expr.alternate);
    if (this.eliminateDeadCode && this.isLiteral(test)) {
      this.stats.deadBranches += 1;
      return this.truthy(test) ? consequent : alternate;
    }
    return { ...expr, test, consequent, alternate };
  }
}
export function optimize(program, options = {}) {
  if (options.enabled === false) {
    return {
      program,
      stats: {
        folded: 0,
        identities: 0,
        deadBranches: 0,
        deadStatements: 0,
        inlined: 0,
        simplifiedLogical: 0,
      },
    };
  }
  const optimizer = new Optimizer(options);
  return optimizer.optimize(program);
}
