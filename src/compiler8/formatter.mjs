import { typeToString } from "./types.mjs";
export class Formatter {
  constructor(options = {}) {
    this.indentUnit = options.indent ?? "\t";
    this.level = 0;
  }
  pad() {
    return this.indentUnit.repeat(this.level);
  }
  formatFile(file) {
    const parts = [`package ${file.package}`, ""];
    if (file.imports.length === 1) {
      parts.push(`import ${this.formatImport(file.imports[0])}`, "");
    } else if (file.imports.length > 1) {
      parts.push("import (");
      for (const imp of file.imports) parts.push(`\t${this.formatImport(imp)}`);
      parts.push(")", "");
    }
    file.decls.forEach((decl, i) => {
      if (i > 0) parts.push("");
      parts.push(this.formatDecl(decl));
    });
    return `${parts.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
  }
  formatImport(imp) {
    const alias = imp.alias ? `${imp.alias} ` : "";
    return `${alias}${JSON.stringify(imp.path)}`;
  }
  formatDecl(decl) {
    switch (decl.kind) {
      case "FuncDecl":
      case "MethodDecl":
        return this.formatFuncDecl(decl);
      case "VarDecl":
        return this.formatVarDecl(decl, "var");
      case "ConstDecl":
        return this.formatVarDecl(decl, "const");
      case "TypeDecl":
        return `type ${decl.name}${decl.alias ? " =" : ""} ${typeToString(decl.type)}`;
      default:
        return `// unsupported decl ${decl.kind}`;
    }
  }
  formatVarDecl(decl, keyword) {
    let out = `${keyword} ${decl.names.join(", ")}`;
    if (decl.type) out += ` ${typeToString(decl.type)}`;
    if (decl.values.length) out += ` = ${decl.values.map((v) => this.formatExpr(v)).join(", ")}`;
    return out;
  }
  formatParams(params) {
    return params.map((p) => {
      const type = `${p.variadic ? "..." : ""}${typeToString(p.type)}`;
      return p.name ? `${p.name} ${type}` : type;
    }).join(", ");
  }
  formatResults(results) {
    if (!results.length) return "";
    if (results.length === 1 && !results[0].name) return ` ${typeToString(results[0].type)}`;
    return ` (${this.formatParams(results)})`;
  }
  formatFuncDecl(decl) {
    let head = "func ";
    if (decl.receiver) {
      head += `(${decl.receiver.name ? `${decl.receiver.name} ` : ""}${typeToString(decl.receiver.type)}) `;
    }
    head += `${decl.name}(${this.formatParams(decl.params)})${this.formatResults(decl.results)}`;
    if (!decl.body) return head;
    return `${head} ${this.formatBlock(decl.body)}`;
  }
  formatBlock(block) {
    if (!block.stmts.length) return "{}";
    this.level++;
    const lines = block.stmts.map((stmt) => `${this.pad()}${this.formatStmt(stmt)}`);
    this.level--;
    return `{\n${lines.join("\n")}\n${this.pad()}}`;
  }
  formatStmtList(stmts) {
    this.level++;
    const lines = stmts.map((stmt) => `${this.pad()}${this.formatStmt(stmt)}`);
    this.level--;
    return lines.join("\n");
  }
  formatStmt(stmt) {
    switch (stmt.kind) {
      case "Block":
        return this.formatBlock(stmt);
      case "ExprStmt":
        return this.formatExpr(stmt.expr);
      case "VarDecl":
        return this.formatVarDecl(stmt, "var");
      case "ConstDecl":
        return this.formatVarDecl(stmt, "const");
      case "TypeDecl":
        return `type ${stmt.name} ${typeToString(stmt.type)}`;
      case "ShortDecl":
        return `${stmt.names.join(", ")} := ${stmt.values.map((v) => this.formatExpr(v)).join(", ")}`;
      case "Assign":
        return `${stmt.targets.map((t) => this.formatExpr(t)).join(", ")} ${stmt.op} ${stmt.values.map((v) => this.formatExpr(v)).join(", ")}`;
      case "IncDec":
        return `${this.formatExpr(stmt.target)}${stmt.op}`;
      case "Send":
        return `${this.formatExpr(stmt.chan)} <- ${this.formatExpr(stmt.value)}`;
      case "Return":
        return stmt.values.length ? `return ${stmt.values.map((v) => this.formatExpr(v)).join(", ")}` : "return";
      case "Break":
        return stmt.label ? `break ${stmt.label}` : "break";
      case "Continue":
        return stmt.label ? `continue ${stmt.label}` : "continue";
      case "Fallthrough":
        return "fallthrough";
      case "Go":
        return `go ${this.formatExpr(stmt.call)}`;
      case "Defer":
        return `defer ${this.formatExpr(stmt.call)}`;
      case "If":
        return this.formatIf(stmt);
      case "For":
        return this.formatFor(stmt);
      case "Range":
        return this.formatRange(stmt);
      case "Switch":
        return this.formatSwitch(stmt);
      case "TypeSwitch":
        return this.formatTypeSwitch(stmt);
      case "Select":
        return this.formatSelect(stmt);
      case "Labeled":
        return `${stmt.label}:\n${this.pad()}${this.formatStmt(stmt.stmt)}`;
      case "Goto":
        return `goto ${stmt.label}`;
      case "Empty":
        return "";
      default:
        return `// unsupported stmt ${stmt.kind}`;
    }
  }
  formatIf(stmt) {
    let out = "if ";
    if (stmt.init) out += `${this.formatStmt(stmt.init)}; `;
    out += `${this.formatExpr(stmt.cond)} ${this.formatBlock(stmt.then)}`;
    if (stmt.else) {
      if (stmt.else.kind === "If") out += ` else ${this.formatIf(stmt.else)}`;
      else out += ` else ${this.formatBlock(stmt.else)}`;
    }
    return out;
  }
  formatFor(stmt) {
    let head = "for";
    if (stmt.init || stmt.post) {
      const init = stmt.init ? this.formatStmt(stmt.init) : "";
      const cond = stmt.cond ? this.formatExpr(stmt.cond) : "";
      const post = stmt.post ? this.formatStmt(stmt.post) : "";
      head += ` ${init}; ${cond}; ${post}`;
    } else if (stmt.cond) {
      head += ` ${this.formatExpr(stmt.cond)}`;
    }
    return `${head} ${this.formatBlock(stmt.body)}`;
  }
  formatRange(stmt) {
    let head = "for ";
    const names = [stmt.key, stmt.value].filter(Boolean);
    if (names.length) head += `${names.join(", ")} ${stmt.isDecl ? ":=" : "="} `;
    head += `range ${this.formatExpr(stmt.expr)}`;
    return `${head} ${this.formatBlock(stmt.body)}`;
  }
  formatSwitch(stmt) {
    let head = "switch";
    if (stmt.init) head += ` ${this.formatStmt(stmt.init)};`;
    if (stmt.tag) head += ` ${this.formatExpr(stmt.tag)}`;
    const lines = [`${head} {`];
    for (const clause of stmt.cases) {
      if (clause.values === null) lines.push(`${this.pad()}default:`);
      else lines.push(`${this.pad()}case ${clause.values.map((v) => this.formatExpr(v)).join(", ")}:`);
      if (clause.body.length) lines.push(this.formatStmtList(clause.body));
    }
    lines.push(`${this.pad()}}`);
    return lines.join("\n");
  }
  formatTypeSwitch(stmt) {
    let head = "switch ";
    if (stmt.assignName) head += `${stmt.assignName} := `;
    head += `${this.formatExpr(stmt.expr)}.(type) {`;
    const lines = [head];
    for (const clause of stmt.cases) {
      if (!clause.types) lines.push(`${this.pad()}default:`);
      else {
        const types = clause.types.map((t) => (t === null ? "nil" : typeToString(t))).join(", ");
        lines.push(`${this.pad()}case ${types}:`);
      }
      if (clause.body.length) lines.push(this.formatStmtList(clause.body));
    }
    lines.push(`${this.pad()}}`);
    return lines.join("\n");
  }
  formatSelect(stmt) {
    const lines = ["select {"];
    for (const clause of stmt.cases) {
      if (!clause.comm) lines.push(`${this.pad()}default:`);
      else lines.push(`${this.pad()}case ${this.formatStmt(clause.comm)}:`);
      if (clause.body.length) lines.push(this.formatStmtList(clause.body));
    }
    lines.push(`${this.pad()}}`);
    return lines.join("\n");
  }
  formatExpr(expr) {
    if (!expr) return "";
    switch (expr.kind) {
      case "Ident": return expr.name;
      case "IntLit": return String(expr.value);
      case "FloatLit": return String(expr.value);
      case "StringLit": return JSON.stringify(expr.value);
      case "BoolLit": return expr.value ? "true" : "false";
      case "NilLit": return "nil";
      case "Paren": return `(${this.formatExpr(expr.expr)})`;
      case "Unary":
        if (expr.op === "<-") return `<-${this.formatExpr(expr.expr)}`;
        return `${expr.op}${this.formatExpr(expr.expr)}`;
      case "Binary":
        return `${this.formatOperand(expr.left, expr.op)} ${expr.op} ${this.formatOperand(expr.right, expr.op)}`;
      case "Selector":
        return `${this.formatExpr(expr.object)}.${expr.name}`;
      case "Index":
        return `${this.formatExpr(expr.object)}[${this.formatExpr(expr.index)}]`;
      case "SliceExpr": {
        const low = expr.low ? this.formatExpr(expr.low) : "";
        const high = expr.high ? this.formatExpr(expr.high) : "";
        const max = expr.max ? `:${this.formatExpr(expr.max)}` : "";
        return `${this.formatExpr(expr.object)}[${low}:${high}${max}]`;
      }
      case "Call": {
        const args = expr.args.map((a) => this.formatExpr(a)).join(", ");
        return `${this.formatExpr(expr.func)}(${args}${expr.spread ? "..." : ""})`;
      }
      case "TypeExpr":
        return typeToString(expr.type);
      case "TypeAssert":
        return `${this.formatExpr(expr.object)}.(${expr.type ? typeToString(expr.type) : "type"})`;
      case "FuncLit": {
        const head = `func(${this.formatParams(expr.params)})${this.formatResults(expr.results)}`;
        return `${head} ${this.formatBlock(expr.body)}`;
      }
      case "CompositeLit":
        return this.formatComposite(expr);
      case "KeyValue": {
        const key = expr.keyName ?? this.formatExpr(expr.key);
        return `${key}: ${this.formatExpr(expr.value)}`;
      }
      default:
        return `/* ${expr.kind} */`;
    }
  }
  formatOperand(expr, parentOp) {
    const text = this.formatExpr(expr);
    if (expr.kind === "Binary" && expr.op !== parentOp) return `(${text})`;
    return text;
  }
  formatComposite(expr) {
    const type = expr.type ? typeToString(expr.type) : "";
    if (!expr.elements.length) return `${type}{}`;
    const elements = expr.elements.map((e) => this.formatExpr(e)).join(", ");
    return `${type}{${elements}}`;
  }
}
export function formatFile(file, options = {}) {
  return new Formatter(options).formatFile(file);
}
export function formatExpr(expr) {
  return new Formatter().formatExpr(expr);
}
export function formatStmt(stmt) {
  return new Formatter().formatStmt(stmt);
}
