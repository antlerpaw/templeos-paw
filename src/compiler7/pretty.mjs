import { showType } from "./types.mjs";
const PREC = { "|>": 1, "||": 2, "&&": 3, "==": 4, "!=": 4, "<": 5, ">": 5, "<=": 5, ">=": 5, "::": 6, "++": 6, "+": 7, "-": 7, "*": 8, "/": 8, "%": 8, "->": 0 };
export class PrettyPrinter {
  constructor(options = {}) {
    this.indentSize = options.indent ?? 2;
  }
  print(program) {
    if (program.kind === "Program") return program.items.map((item) => this.printNode(item, 0)).join("\n");
    return this.printNode(program, 0);
  }
  indent(level) {
    return " ".repeat(level * this.indentSize);
  }
  printItems(items, level) {
    return items.map((item) => this.indent(level) + this.printNode(item, level)).join("\n");
  }
  printParams(params) {
    return "(" + params.map((p) => {
      let text = (p.fieldKind ? p.fieldKind + " " : "") + p.name;
      if (p.type) text += ": " + showType(p.type);
      if (p.isVarargs) text += "*";
      if (p.defaultValue) text += " = " + this.printNode(p.defaultValue, 0);
      return text;
    }).join(", ") + ")";
  }
  printTypeParams(typeParams) {
    if (!typeParams?.length) return "";
    return "[" + typeParams.join(", ") + "]";
  }
  printParents(parents) {
    if (!parents?.length) return "";
    return " extends " + parents.map((p) => showType(p)).join(" with ");
  }
  printNode(n, level = 0) {
    if (!n) return "";
    switch (n.kind) {
      case "Program": return this.print(n);
      case "Block": {
        if (!n.items.length) return "{}";
        return "{\n" + this.printItems(n.items, level + 1) + "\n" + this.indent(level) + "}";
      }
      case "IntLit": case "DoubleLit": return String(n.value);
      case "StringLit": return JSON.stringify(n.value);
      case "CharLit": return `'${n.value}'`;
      case "BoolLit": return n.value ? "true" : "false";
      case "UnitLit": return "()";
      case "NullLit": return "null";
      case "InterpString": {
        const inner = n.parts.map((p) => p.kind === "text" ? p.value.replace(/\$/g, "$$") : "${" + this.printNode(p.expr, level) + "}").join("");
        return `s"${inner}"`;
      }
      case "Ident": return n.name;
      case "This": return "this";
      case "Super": return "super";
      case "ImportDecl": {
        let text = "import " + n.path.join(".");
        if (n.wildcard) text += "._";
        if (n.names) text += ".{" + n.names.join(", ") + "}";
        return text;
      }
      case "ValDecl": case "VarDecl": {
        const keyword = n.kind === "ValDecl" ? "val" : "var";
        const lazy = n.isLazy ? "lazy " : "";
        const name = n.pattern ? this.printPattern(n.pattern) : n.name;
        const type = n.type ? ": " + showType(n.type) : "";
        const init = n.init ? " = " + this.printNode(n.init, level) : "";
        return `${lazy}${keyword} ${name}${type}${init}`;
      }
      case "DefDecl": {
        let text = `def ${n.name}${this.printTypeParams(n.typeParams)}${this.printParams(n.params)}`;
        if (n.returnType) text += ": " + showType(n.returnType);
        if (n.effects && (n.effects.effects.size || n.effects.rowVar)) {
          const parts = [...n.effects.effects];
          if (n.effects.rowVar) parts.push(".." + n.effects.rowVar);
          text += " ! {" + parts.join(", ") + "}";
        }
        if (n.body) text += " = " + this.printNode(n.body, level);
        return text;
      }
      case "ClassDecl": {
        const mods = [n.isSealed ? "sealed" : null, n.isAbstract ? "abstract" : null, n.isCase ? "case" : null].filter(Boolean).join(" ");
        const head = `${mods ? mods + " " : ""}class ${n.name}${this.printTypeParams(n.typeParams)}${this.printParams(n.params)}${this.printParents(n.parents)}`;
        if (!n.members.length) return head;
        return head + " {\n" + this.printItems(n.members, level + 1) + "\n" + this.indent(level) + "}";
      }
      case "TraitDecl": {
        const head = `${n.isSealed ? "sealed " : ""}trait ${n.name}${this.printTypeParams(n.typeParams)}${this.printParents(n.parents)}`;
        if (!n.members.length) return head;
        return head + " {\n" + this.printItems(n.members, level + 1) + "\n" + this.indent(level) + "}";
      }
      case "ObjectDecl": {
        const head = `${n.isCase ? "case " : ""}object ${n.name}${this.printParents(n.parents)}`;
        if (!n.members.length) return head;
        return head + " {\n" + this.printItems(n.members, level + 1) + "\n" + this.indent(level) + "}";
      }
      case "EffectDecl": {
        const ops = n.ops.map((op) => {
          const params = "(" + op.params.map((p) => p.name + (p.type ? ": " + showType(p.type) : "")).join(", ") + ")";
          return this.indent(level + 1) + `def ${op.name}${params}` + (op.returnType ? ": " + showType(op.returnType) : "");
        }).join("\n");
        return `effect ${n.name}${this.printTypeParams(n.typeParams)} {\n${ops}\n${this.indent(level)}}`;
      }
      case "TypeAlias":
        return `type ${n.name}${this.printTypeParams(n.typeParams)}` + (n.target ? " = " + showType(n.target) : "");
      case "Binary": {
        const prec = PREC[n.op] ?? 5;
        const left = this.printChild(n.left, level, prec);
        const right = this.printChild(n.right, level, prec + 1);
        return `${left} ${n.op} ${right}`;
      }
      case "Unary":
        return n.op + this.printChild(n.expr, level, 9);
      case "Call": {
        const callee = this.printChild(n.callee, level, 10);
        const typeArgs = n.typeArgs?.length ? "[" + n.typeArgs.map(showType).join(", ") + "]" : "";
        const args = n.args.map((a) => (a.name ? a.name + " = " : "") + this.printNode(a.value, level)).join(", ");
        return `${callee}${typeArgs}(${args})`;
      }
      case "Select":
        return this.printChild(n.target, level, 10) + "." + n.name;
      case "ApplyType":
        return this.printNode(n.target, level) + "[" + n.typeArgs.map(showType).join(", ") + "]";
      case "Lambda": {
        const params = n.params.length === 1 && !n.params[0].type
          ? n.params[0].name
          : this.printParams(n.params);
        return `${params} => ${this.printNode(n.body, level)}`;
      }
      case "If": {
        let text = `if (${this.printNode(n.cond, level)}) ${this.printNode(n.thenBranch, level)}`;
        if (n.elseBranch) text += ` else ${this.printNode(n.elseBranch, level)}`;
        return text;
      }
      case "While":
        return `while (${this.printNode(n.cond, level)}) ${this.printNode(n.body, level)}`;
      case "DoWhile":
        return `do ${this.printNode(n.body, level)} while (${this.printNode(n.cond, level)})`;
      case "ForComp": {
        const gens = n.generators.map((g) => {
          if (g.kind === "guard") return "if " + this.printNode(g.expr, level);
          const op = g.kind === "gen" ? "<-" : "=";
          return `${this.printPattern(g.pattern)} ${op} ${this.printNode(g.expr, level)}`;
        }).join("; ");
        if (n.yieldBody) return `for (${gens}) yield ${this.printNode(n.yieldBody, level)}`;
        return `for (${gens}) ${this.printNode(n.body, level)}`;
      }
      case "Match": {
        const cases = n.cases.map((c) => {
          const guard = c.guard ? " if " + this.printNode(c.guard, level + 1) : "";
          return this.indent(level + 1) + `case ${this.printPattern(c.pattern)}${guard} => ${this.printNode(c.body, level + 1)}`;
        }).join("\n");
        return `${this.printNode(n.scrutinee, level)} match {\n${cases}\n${this.indent(level)}}`;
      }
      case "Try": {
        let text = `try ${this.printNode(n.body, level)}`;
        if (n.catchCases.length) {
          const cases = n.catchCases.map((c) => this.indent(level + 1) + `case ${this.printPattern(c.pattern)} => ${this.printNode(c.body, level + 1)}`).join("\n");
          text += ` catch {\n${cases}\n${this.indent(level)}}`;
        }
        if (n.finallyBody) text += ` finally ${this.printNode(n.finallyBody, level)}`;
        return text;
      }
      case "Throw": return "throw " + this.printNode(n.expr, level);
      case "Return": return "return" + (n.expr ? " " + this.printNode(n.expr, level) : "");
      case "Break": return "break";
      case "Continue": return "continue";
      case "Assign": return `${this.printNode(n.target, level)} = ${this.printNode(n.value, level)}`;
      case "TupleLit": return "(" + n.items.map((x) => this.printNode(x, level)).join(", ") + ")";
      case "ListLit": return "List(" + n.items.map((x) => this.printNode(x, level)).join(", ") + ")";
      case "New": return "new " + this.printNode(n.expr, level);
      case "Perform": {
        const args = n.args.map((a) => this.printNode(a.value, level)).join(", ");
        return `perform ${n.effect ? n.effect + "." : ""}${n.op}(${args})`;
      }
      case "Handle": {
        let text = `handle ${this.printNode(n.body, level)} with `;
        if (n.clauses) {
          const clauses = n.clauses.map((c) => {
            const head = c.isReturn
              ? `case return ${c.params[0] ?? "_"}`
              : `case ${c.effect ? c.effect + "." : ""}${c.op}(${c.params.join(", ")})`;
            return this.indent(level + 1) + head + " => " + this.printNode(c.body, level + 1);
          }).join("\n");
          text += "{\n" + clauses + "\n" + this.indent(level) + "}";
        } else {
          text += this.printNode(n.handlerExpr, level);
        }
        return text;
      }
      default:
        return `<${n.kind}>`;
    }
  }
  printChild(n, level, parentPrec) {
    const text = this.printNode(n, level);
    if (n.kind === "Binary" && (PREC[n.op] ?? 5) < parentPrec) return "(" + text + ")";
    if (n.kind === "Lambda" || n.kind === "If" || n.kind === "Match" || n.kind === "Handle") return "(" + text + ")";
    return text;
  }
  printPattern(p) {
    if (!p) return "_";
    switch (p.kind) {
      case "PatternWildcard": return "_";
      case "PatternVar": return p.name;
      case "PatternLit": return p.unit ? "()" : typeof p.value === "string" ? JSON.stringify(p.value) : String(p.value);
      case "PatternCtor": return p.args.length ? `${p.name}(${p.args.map((a) => this.printPattern(a)).join(", ")})` : p.name;
      case "PatternTuple": return "(" + p.items.map((a) => this.printPattern(a)).join(", ") + ")";
      case "PatternCons": return `${this.printPattern(p.head)} :: ${this.printPattern(p.tail)}`;
      case "PatternAlt": return p.options.map((a) => this.printPattern(a)).join(" | ");
      case "PatternTyped": return p.type ? `${p.name}: ${showType(p.type)}` : `${p.name} @ ${this.printPattern(p.inner)}`;
      default: return "_";
    }
  }
}
export function prettyPrint(program, options = {}) {
  return new PrettyPrinter(options).print(program);
}
