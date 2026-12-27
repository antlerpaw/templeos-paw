import { parseModule, parseExpressions } from "./parser.mjs";
import { formatAtomName } from "./values.mjs";
const PRECEDENCE = {
  "!": 1,
  "=": 2,
  orelse: 3,
  andalso: 4,
  "==": 5,
  "/=": 5,
  "=<": 5,
  "<": 5,
  ">=": 5,
  ">": 5,
  "=:=": 5,
  "=/=": 5,
  "++": 6,
  "--": 6,
  "+": 7,
  "-": 7,
  bor: 7,
  bxor: 7,
  bsl: 7,
  bsr: 7,
  or: 7,
  xor: 7,
  "*": 8,
  "/": 8,
  div: 8,
  rem: 8,
  band: 8,
  and: 8,
};
export class Formatter {
  constructor(options = {}) {
    this.indentSize = options.indent || 4;
    this.maxWidth = options.maxWidth || 100;
  }
  indent(level) {
    return " ".repeat(level * this.indentSize);
  }
  formatModule(source) {
    const ast = typeof source === "string" ? parseModule(source) : source;
    const parts = [];
    if (ast.name) {
      parts.push("-module(" + formatAtomName(ast.name) + ").");
    }
    if (ast.exports.length > 0) {
      const refs = ast.exports.map((item) => item.name + "/" + item.arity).join(", ");
      parts.push("-export([" + refs + "]).");
    }
    for (const imported of ast.imports) {
      const refs = imported.functions.map((item) => item.name + "/" + item.arity).join(", ");
      parts.push("-import(" + imported.module + ", [" + refs + "]).");
    }
    for (const record of Object.values(ast.records)) {
      const fields = record.fields
        .map((field) => {
          if (field.defaultValue) {
            return field.name + " = " + this.formatExpression(field.defaultValue, 0);
          }
          return field.name;
        })
        .join(", ");
      parts.push("-record(" + record.name + ", {" + fields + "}).");
    }
    for (const pair of Object.entries(ast.attributes)) {
      if (pair[0] === "define") continue;
      for (const value of pair[1]) {
        parts.push("-" + pair[0] + "(" + this.formatExpression(value, 0) + ").");
      }
    }
    if (parts.length > 0) {
      parts.push("");
    }
    for (const definition of ast.functionList) {
      parts.push(this.formatFunction(definition));
      parts.push("");
    }
    return parts.join("\n").trimEnd() + "\n";
  }
  formatFunction(definition) {
    const clauses = definition.clauses.map((clause, index) => {
      const params = clause.params.map((param) => this.formatPattern(param)).join(", ");
      let head = definition.name + "(" + params + ")";
      if (clause.guard) {
        head += " when " + this.formatExpression(clause.guard, 0);
      }
      head += " ->";
      const body = this.formatBody(clause.body, 1);
      const terminator = index === definition.clauses.length - 1 ? "." : ";";
      return head + "\n" + body + terminator;
    });
    return clauses.join("\n");
  }
  formatBody(body, level) {
    return body
      .map((expression) => this.indent(level) + this.formatExpression(expression, level))
      .join(",\n");
  }
  formatClauses(clauses, level) {
    return clauses
      .map((clause) => {
        let head = this.indent(level) + this.formatPattern(clause.pattern);
        if (clause.guard) {
          head += " when " + this.formatExpression(clause.guard, level);
        }
        head += " ->\n";
        head += this.formatBody(clause.body, level + 1);
        return head;
      })
      .join(";\n");
  }
  formatPattern(pattern) {
    switch (pattern.kind) {
      case "variable":
        return pattern.name;
      case "pin":
        return "^" + pattern.name;
      case "atom":
        return formatAtomName(pattern.value);
      case "literal":
        return formatLiteral(pattern.value);
      case "tuplePattern":
        return "{" + pattern.items.map((item) => this.formatPattern(item)).join(", ") + "}";
      case "listPattern": {
        const inner = pattern.items.map((item) => this.formatPattern(item)).join(", ");
        if (pattern.tail) {
          const separator = inner ? " | " : "";
          return "[" + inner + separator + this.formatPattern(pattern.tail) + "]";
        }
        return "[" + inner + "]";
      }
      case "mapPattern": {
        const inner = pattern.entries
          .map(
            (entry) =>
              this.formatExpression(entry.key, 0) + " := " + this.formatPattern(entry.value),
          )
          .join(", ");
        return "#{" + inner + "}";
      }
      case "patternAlias":
        return this.formatPattern(pattern.left) + " = " + this.formatPattern(pattern.right);
      case "recordPattern": {
        const fields = pattern.fields
          .map((field) => field.name + " = " + this.formatPattern(field.pattern))
          .join(", ");
        return "#" + pattern.record + "{" + fields + "}";
      }
      case "binaryPattern": {
        const segments = pattern.segments
          .map((segment) => this.formatBinarySegment(segment, true))
          .join(", ");
        return "<<" + segments + ">>";
      }
      default:
        return pattern.kind;
    }
  }
  formatBinarySegment(segment, isPattern) {
    let text = isPattern
      ? this.formatPattern(segment.pattern)
      : this.formatExpression(segment.expr, 0);
    if (segment.size) {
      text += ":" + this.formatExpression(segment.size, 0);
    }
    if (segment.type) {
      text += "/" + segment.type;
    }
    return text;
  }
  formatExpression(node, level = 0, parentPrecedence = 0) {
    switch (node.kind) {
      case "literal":
        return formatLiteral(node.value);
      case "atom":
        return formatAtomName(node.value);
      case "variable":
        return node.name;
      case "tuple":
        return "{" + node.items.map((item) => this.formatExpression(item, level)).join(", ") + "}";
      case "list": {
        const inner = node.items.map((item) => this.formatExpression(item, level)).join(", ");
        if (node.tail) {
          return "[" + inner + " | " + this.formatExpression(node.tail, level) + "]";
        }
        return "[" + inner + "]";
      }
      case "map": {
        const inner = node.entries
          .map(
            (entry) =>
              this.formatExpression(entry.key, level) +
              " " +
              entry.mode +
              " " +
              this.formatExpression(entry.value, level),
          )
          .join(", ");
        return "#{" + inner + "}";
      }
      case "mapUpdate": {
        const inner = node.entries
          .map(
            (entry) =>
              this.formatExpression(entry.key, level) +
              " " +
              entry.mode +
              " " +
              this.formatExpression(entry.value, level),
          )
          .join(", ");
        return this.formatExpression(node.expr, level, 9) + "#{" + inner + "}";
      }
      case "binary": {
        if (node.op) {
          return this.formatBinaryOp(node, level, parentPrecedence);
        }
        const segments = node.segments
          .map((segment) => this.formatBinarySegment(segment, false))
          .join(", ");
        return "<<" + segments + ">>";
      }
      case "match": {
        const text =
          this.formatPattern(node.pattern) + " = " + this.formatExpression(node.expr, level, 2);
        return parentPrecedence > 2 ? "(" + text + ")" : text;
      }
      case "send": {
        const text =
          this.formatExpression(node.target, level, 2) +
          " ! " +
          this.formatExpression(node.message, level, 1);
        return parentPrecedence > 1 ? "(" + text + ")" : text;
      }
      case "unary": {
        const separator = node.op === "not" || node.op === "bnot" ? " " : "";
        return node.op + separator + this.formatExpression(node.expr, level, 9);
      }
      case "call": {
        const args = node.args.map((arg) => this.formatExpression(arg, level)).join(", ");
        return node.name + "(" + args + ")";
      }
      case "remoteCall": {
        const args = node.args.map((arg) => this.formatExpression(arg, level)).join(", ");
        return (
          this.formatExpression(node.module, level, 10) +
          ":" +
          this.formatExpression(node.func, level, 10) +
          "(" +
          args +
          ")"
        );
      }
      case "callVariable": {
        const args = node.args.map((arg) => this.formatExpression(arg, level)).join(", ");
        return this.formatExpression(node.callee, level, 10) + "(" + args + ")";
      }
      case "fun": {
        const clauses = node.clauses
          .map((clause) => {
            const params = clause.params.map((param) => this.formatPattern(param)).join(", ");
            let head = "(" + params + ")";
            if (clause.guard) {
              head += " when " + this.formatExpression(clause.guard, level);
            }
            head += " -> ";
            head += clause.body
              .map((expression) => this.formatExpression(expression, level))
              .join(", ");
            return head;
          })
          .join("; ");
        const selfName = node.selfName ? node.selfName : "";
        return "fun " + selfName + clauses + " end";
      }
      case "funRef": {
        if (node.module) {
          return "fun " + node.module + ":" + node.name + "/" + node.arity;
        }
        return "fun " + node.name + "/" + node.arity;
      }
      case "case": {
        const head = "case " + this.formatExpression(node.expr, level) + " of\n";
        const clauses = this.formatClauses(node.clauses, level + 1);
        return head + clauses + "\n" + this.indent(level) + "end";
      }
      case "if": {
        const clauses = node.clauses
          .map((clause) => {
            const head =
              this.indent(level + 1) + this.formatExpression(clause.guard, level + 1) + " ->\n";
            return head + this.formatBody(clause.body, level + 2);
          })
          .join(";\n");
        return "if\n" + clauses + "\n" + this.indent(level) + "end";
      }
      case "receive": {
        let text = "receive\n";
        if (node.clauses.length > 0) {
          text += this.formatClauses(node.clauses, level + 1);
        }
        if (node.afterTimeout) {
          if (node.clauses.length > 0) text += "\n";
          text += this.indent(level + 1) + "after " + this.formatExpression(node.afterTimeout, level);
          text += " ->\n" + this.formatBody(node.afterBody, level + 2);
        }
        text += "\n" + this.indent(level) + "end";
        return text;
      }
      case "try": {
        let text = "try\n" + this.formatBody(node.body, level + 1);
        if (node.ofClauses) {
          text += "\nof\n" + this.formatClauses(node.ofClauses, level + 1);
        }
        if (node.catchClauses.length > 0) {
          text += "\ncatch\n";
          text += node.catchClauses
            .map((clause) => {
              let head = this.indent(level + 1);
              if (clause.errorClass && typeof clause.errorClass === "string") {
                head += clause.errorClass + ":";
              }
              head += this.formatPattern(clause.pattern);
              if (clause.guard) {
                head += " when " + this.formatExpression(clause.guard, level);
              }
              head += " ->\n" + this.formatBody(clause.body, level + 2);
              return head;
            })
            .join(";\n");
        }
        if (node.afterBody) {
          text += "\nafter\n" + this.formatBody(node.afterBody, level + 1);
        }
        text += "\n" + this.indent(level) + "end";
        return text;
      }
      case "begin": {
        const body = node.body
          .map((expression) => this.formatExpression(expression, level))
          .join(", ");
        return "begin " + body + " end";
      }
      case "listComprehension": {
        const qualifiers = node.qualifiers
          .map((qualifier) => this.formatQualifier(qualifier, level))
          .join(", ");
        return "[" + this.formatExpression(node.expr, level) + " || " + qualifiers + "]";
      }
      case "mapComprehension": {
        const qualifiers = node.qualifiers
          .map((qualifier) => this.formatQualifier(qualifier, level))
          .join(", ");
        return (
          "#{" +
          this.formatExpression(node.key, level) +
          " => " +
          this.formatExpression(node.value, level) +
          " || " +
          qualifiers +
          "}"
        );
      }
      case "recordCreate": {
        const fields = node.fields
          .map((field) => field.name + " = " + this.formatExpression(field.value, level))
          .join(", ");
        return "#" + node.record + "{" + fields + "}";
      }
      case "recordAccess":
        return (
          this.formatExpression(node.expr, level, 10) +
          "#" +
          node.record +
          "." +
          node.field
        );
      case "recordUpdate": {
        const fields = node.fields
          .map((field) => field.name + " = " + this.formatExpression(field.value, level))
          .join(", ");
        return this.formatExpression(node.expr, level, 10) + "#" + node.record + "{" + fields + "}";
      }
      case "macro": {
        if (node.args) {
          const args = node.args.map((arg) => this.formatExpression(arg, level)).join(", ");
          return "?" + node.name + "(" + args + ")";
        }
        return "?" + node.name;
      }
      case "maybe": {
        let text = "maybe\n" + this.formatBody(node.body, level + 1);
        if (node.elseClauses.length > 0) {
          text += "\nelse\n" + this.formatClauses(node.elseClauses, level + 1);
        }
        text += "\n" + this.indent(level) + "end";
        return text;
      }
      default:
        return node.kind;
    }
  }
  formatQualifier(qualifier, level) {
    if (qualifier.kind === "generator") {
      return (
        this.formatPattern(qualifier.pattern) +
        " <- " +
        this.formatExpression(qualifier.source, level)
      );
    }
    if (qualifier.kind === "binaryGenerator") {
      return (
        this.formatPattern(qualifier.pattern) +
        " <= " +
        this.formatExpression(qualifier.source, level)
      );
    }
    return this.formatExpression(qualifier.expr, level);
  }
  formatBinaryOp(node, level, parentPrecedence) {
    const precedence = PRECEDENCE[node.op] || 5;
    const left = this.formatExpression(node.left, level, precedence);
    const right = this.formatExpression(node.right, level, precedence + 1);
    const text = left + " " + node.op + " " + right;
    if (precedence < parentPrecedence) {
      return "(" + text + ")";
    }
    return text;
  }
  formatExpressions(source) {
    const expressions = parseExpressions(source);
    return (
      expressions.map((expression) => this.formatExpression(expression, 0)).join(",\n") + "."
    );
  }
}
export function formatLiteral(value) {
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  return String(value);
}
export function formatSource(source, options = {}) {
  const formatter = new Formatter(options);
  const text = String(source);
  if (text.includes("-module") || /^\s*-[a-z]+\(/.test(text)) {
    return formatter.formatModule(text);
  }
  try {
    return formatter.formatModule(text);
  } catch (error) {
    return formatter.formatExpressions(text) + "\n";
  }
}
export function formatModule(source, options = {}) {
  return new Formatter(options).formatModule(source);
}
export function isFormatted(source, options = {}) {
  return formatSource(source, options) === String(source);
}
