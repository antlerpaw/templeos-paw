import { parse } from "./parser.mjs";
import { escapeStringLiteral } from "./values.mjs";
const PRECEDENCE = {
  "||": 1,
  "&&": 2,
  "==": 3,
  "!=": 3,
  "===": 3,
  "=~": 3,
  "!~": 3,
  "<=>": 3,
  "<": 4,
  ">": 4,
  "<=": 4,
  ">=": 4,
  "|": 5,
  "^": 5,
  "&": 6,
  "<<": 7,
  ">>": 7,
  "+": 8,
  "-": 8,
  "*": 9,
  "/": 9,
  "%": 9,
  "**": 10,
};
export class Formatter {
  constructor(options = {}) {
    this.indentSize = options.indent ?? 2;
    this.maxLineLength = options.maxLineLength ?? 100;
  }
  format(source, filename = "(pawruby)") {
    const program = parse(source, filename);
    const lines = this.formatStatements(program.body, 0);
    if (lines.length === 0) {
      return "";
    }
    return `${lines.join("\n")}\n`;
  }
  indent(level) {
    return " ".repeat(level * this.indentSize);
  }
  formatStatements(statements, level) {
    const lines = [];
    for (const statement of statements) {
      lines.push(...this.formatStatement(statement, level));
    }
    return lines;
  }
  formatStatement(node, level) {
    const pad = this.indent(level);
    switch (node.type) {
      case "if":
      case "unless":
        return this.formatIf(node, level);
      case "while":
      case "until": {
        if (node.post) {
          const body = node.body.map((item) => this.formatExpr(item)).join("; ");
          return [`${pad}${body} ${node.type} ${this.formatExpr(node.condition)}`];
        }
        const lines = [`${pad}${node.type} ${this.formatExpr(node.condition)}`];
        lines.push(...this.formatStatements(node.body, level + 1));
        lines.push(`${pad}end`);
        return lines;
      }
      case "for": {
        const lines = [`${pad}for ${node.variables.join(", ")} in ${this.formatExpr(node.collection)}`];
        lines.push(...this.formatStatements(node.body, level + 1));
        lines.push(`${pad}end`);
        return lines;
      }
      case "case":
        return this.formatCase(node, level);
      case "beginRescue":
        return this.formatBeginRescue(node, level, "begin");
      case "beginExpr": {
        const lines = [`${pad}begin`];
        lines.push(...this.formatStatements(node.body, level + 1));
        lines.push(`${pad}end`);
        return lines;
      }
      case "def":
        return this.formatDef(node, level);
      case "classDef":
      case "moduleDef":
        return this.formatClass(node, level);
      case "alias":
        return [`${pad}alias ${node.newName} ${node.oldName}`];
      case "undef":
        return [`${pad}undef ${node.names.join(", ")}`];
      case "beginBlock": {
        const lines = [`${pad}BEGIN {`];
        lines.push(...this.formatStatements(node.body, level + 1));
        lines.push(`${pad}}`);
        return lines;
      }
      case "endBlock": {
        const lines = [`${pad}END {`];
        lines.push(...this.formatStatements(node.body, level + 1));
        lines.push(`${pad}}`);
        return lines;
      }
      default:
        return [`${pad}${this.formatExpr(node)}`];
    }
  }
  formatIf(node, level) {
    const pad = this.indent(level);
    if (node.thenBody.length === 1 && !node.elseBody && node.elsifClauses.length === 0) {
      const single = this.formatExpr(node.thenBody[0]);
      const line = `${pad}${single} ${node.type} ${this.formatExpr(node.condition)}`;
      if (line.length <= this.maxLineLength && this.isSimpleStatement(node.thenBody[0])) {
        return [line];
      }
    }
    const lines = [`${pad}${node.type} ${this.formatExpr(node.condition)}`];
    lines.push(...this.formatStatements(node.thenBody, level + 1));
    for (const clause of node.elsifClauses) {
      lines.push(`${pad}elsif ${this.formatExpr(clause.condition)}`);
      lines.push(...this.formatStatements(clause.body, level + 1));
    }
    if (node.elseBody) {
      lines.push(`${pad}else`);
      lines.push(...this.formatStatements(node.elseBody, level + 1));
    }
    lines.push(`${pad}end`);
    return lines;
  }
  isSimpleStatement(node) {
    return !["if", "unless", "while", "until", "case", "def", "classDef", "moduleDef", "beginRescue"].includes(node.type);
  }
  formatCase(node, level) {
    const pad = this.indent(level);
    const subject = node.subject ? ` ${this.formatExpr(node.subject)}` : "";
    const lines = [`${pad}case${subject}`];
    for (const clause of node.clauses) {
      if (clause.pattern) {
        const guard = clause.guard ? ` ${clause.guardUnless ? "unless" : "if"} ${this.formatExpr(clause.guard)}` : "";
        lines.push(`${pad}in ${this.formatPattern(clause.pattern)}${guard}`);
        lines.push(...this.formatStatements(clause.body, level + 1));
        continue;
      }
      const values = clause.values.map((item) => {
        if (item.kind === "splat") return `*${this.formatExpr(item.expr)}`;
        return this.formatExpr(item.expr);
      });
      lines.push(`${pad}when ${values.join(", ")}`);
      lines.push(...this.formatStatements(clause.body, level + 1));
    }
    if (node.elseBody) {
      lines.push(`${pad}else`);
      lines.push(...this.formatStatements(node.elseBody, level + 1));
    }
    lines.push(`${pad}end`);
    return lines;
  }
  formatBeginRescue(node, level, keyword) {
    const pad = this.indent(level);
    const lines = [];
    if (keyword) {
      lines.push(`${pad}${keyword}`);
    }
    lines.push(...this.formatStatements(node.body, level + 1));
    for (const clause of node.rescues) {
      lines.push(`${pad}${this.formatRescueHead(clause)}`);
      lines.push(...this.formatStatements(clause.body, level + 1));
    }
    if (node.elseBody) {
      lines.push(`${pad}else`);
      lines.push(...this.formatStatements(node.elseBody, level + 1));
    }
    if (node.ensureBody) {
      lines.push(`${pad}ensure`);
      lines.push(...this.formatStatements(node.ensureBody, level + 1));
    }
    if (keyword) {
      lines.push(`${pad}end`);
    }
    return lines;
  }
  formatRescueHead(clause) {
    let head = "rescue";
    if (clause.classes.length > 0) {
      const names = clause.classes.map((item) => {
        if (item.kind === "splat") return `*${this.formatExpr(item.expr)}`;
        return this.formatExpr(item.expr);
      });
      head += ` ${names.join(", ")}`;
    }
    if (clause.variable) {
      head += ` => ${clause.variable}`;
    }
    return head;
  }
  formatDef(node, level) {
    const pad = this.indent(level);
    const receiver = node.receiver ? `${this.formatExpr(node.receiver)}.` : "";
    const params = this.formatParams(node.params);
    const head = params ? `def ${receiver}${node.name}(${params})` : `def ${receiver}${node.name}`;
    if (node.endless && node.body.length === 1) {
      const value = node.body[0].values[0].expr;
      return [`${pad}${head} = ${this.formatExpr(value)}`];
    }
    const lines = [`${pad}${head}`];
    if (node.rescues.length > 0 || node.elseBody || node.ensureBody) {
      lines.push(...this.formatBodyWithRescue(node, level));
    } else {
      lines.push(...this.formatStatements(node.body, level + 1));
    }
    lines.push(`${pad}end`);
    return lines;
  }
  formatBodyWithRescue(node, level) {
    const pad = this.indent(level);
    const lines = [];
    lines.push(...this.formatStatements(node.body, level + 1));
    for (const clause of node.rescues) {
      lines.push(`${pad}${this.formatRescueHead(clause)}`);
      lines.push(...this.formatStatements(clause.body, level + 1));
    }
    if (node.elseBody) {
      lines.push(`${pad}else`);
      lines.push(...this.formatStatements(node.elseBody, level + 1));
    }
    if (node.ensureBody) {
      lines.push(`${pad}ensure`);
      lines.push(...this.formatStatements(node.ensureBody, level + 1));
    }
    return lines;
  }
  formatClass(node, level) {
    const pad = this.indent(level);
    let head;
    if (node.singletonTarget) {
      head = `class << ${this.formatExpr(node.singletonTarget)}`;
    } else if (node.type === "moduleDef") {
      head = `module ${this.formatExpr(node.namePath)}`;
    } else {
      head = `class ${this.formatExpr(node.namePath)}`;
      if (node.superclass) {
        head += ` < ${this.formatExpr(node.superclass)}`;
      }
    }
    const lines = [`${pad}${head}`];
    if (node.rescues.length > 0 || node.elseBody || node.ensureBody) {
      lines.push(...this.formatBodyWithRescue(node, level));
    } else {
      lines.push(...this.formatStatements(node.body, level + 1));
    }
    lines.push(`${pad}end`);
    return lines;
  }
  formatPattern(pattern) {
    switch (pattern.type) {
      case "patternWildcard":
        return "_";
      case "patternBinding":
        return pattern.name;
      case "patternValue":
        return this.formatExpr(pattern.expr);
      case "patternPin":
        return `^${this.formatExpr(pattern.expr)}`;
      case "patternAlt":
        return pattern.alternatives.map((item) => this.formatPattern(item)).join(" | ");
      case "patternArray": {
        const parts = pattern.elements.map((item) => this.formatPattern(item));
        if (pattern.rest) parts.push(pattern.rest === "..." ? "..." : `*${pattern.rest === "*" ? "" : pattern.rest}`);
        return `[${parts.join(", ")}]`;
      }
      case "patternHash": {
        const parts = pattern.pairs.map((pair) => {
          if (pair.pattern.type === "patternBinding" && pair.pattern.name === pair.key) return `${pair.key}:`;
          return `${pair.key}: ${this.formatPattern(pair.pattern)}`;
        });
        if (pattern.rest) parts.push(pattern.rest === "**nil" ? "**nil" : `**${pattern.rest === "**" ? "" : pattern.rest}`);
        return `{ ${parts.join(", ")} }`;
      }
      case "patternClass": {
        if (pattern.hashPattern) {
          const inner = pattern.hashPattern.pairs.map((pair) => `${pair.key}: ${this.formatPattern(pair.pattern)}`);
          return `${this.formatExpr(pattern.classExpr)}[${inner.join(", ")}]`;
        }
        const parts = pattern.elements.map((item) => this.formatPattern(item));
        return `${this.formatExpr(pattern.classExpr)}[${parts.join(", ")}]`;
      }
      default:
        return "_";
    }
  }
  formatParams(params) {
    if (params.forwardAll) return "...";
    const parts = [];
    for (const name of params.required) {
      if (typeof name === "string") parts.push(name);
      else parts.push(`(${name.names.join(", ")})`);
    }
    for (const item of params.optional) {
      parts.push(`${item.name} = ${this.formatExpr(item.default)}`);
    }
    if (params.rest) {
      parts.push(params.rest === "*" ? "*" : `*${params.rest}`);
    }
    for (const name of params.post) {
      if (typeof name === "string") parts.push(name);
      else parts.push(`(${name.names.join(", ")})`);
    }
    for (const item of params.keywords) {
      if (item.default) parts.push(`${item.name}: ${this.formatExpr(item.default)}`);
      else parts.push(`${item.name}:`);
    }
    if (params.keywordRest) {
      parts.push(params.keywordRest === "**" ? "**" : `**${params.keywordRest}`);
    }
    if (params.noKeywords) {
      parts.push("**nil");
    }
    if (params.block) {
      parts.push(params.block === "&" ? "&" : `&${params.block}`);
    }
    return parts.join(", ");
  }
  formatArguments(args, kwargs, blockPass) {
    const parts = [];
    for (const item of args) {
      if (item.kind === "forwardAll") parts.push("...");
      else if (item.kind === "anonSplat") parts.push("*");
      else if (item.kind === "anonKwSplat") parts.push("**");
      else if (item.kind === "splat") parts.push(`*${this.formatExpr(item.expr)}`);
      else if (item.kind === "kwSplat") parts.push(`**${this.formatExpr(item.expr)}`);
      else if (item.kind === "kwSplatNil") parts.push("**nil");
      else parts.push(this.formatExpr(item.expr));
    }
    for (const item of kwargs) {
      parts.push(`${item.name}: ${this.formatExpr(item.expr)}`);
    }
    if (blockPass) {
      parts.push(`&${this.formatExpr(blockPass)}`);
    }
    return parts.join(", ");
  }
  formatExpr(node, parentPrecedence = 0) {
    switch (node.type) {
      case "int":
      case "float":
        return String(node.value);
      case "string":
        return this.formatParts(node.parts, '"');
      case "symbol": {
        if (node.parts.length === 1 && node.parts[0].kind === "text") {
          const name = node.parts[0].value;
          if (/^[A-Za-z_]\w*[?!=]?$/.test(name)) return `:${name}`;
          return `:"${escapeStringLiteral(name)}"`;
        }
        return `:"${this.formatPartsInner(node.parts)}"`;
      }
      case "regexp":
        return `/${this.formatPartsInner(node.parts, true)}/${node.flags}`;
      case "nil":
        return "nil";
      case "true":
        return "true";
      case "false":
        return "false";
      case "self":
        return "self";
      case "currentMethod":
        return "__method__";
      case "localVar":
      case "ivar":
      case "cvar":
      case "gvar":
        return node.name;
      case "const":
        return node.scope === "top" ? `::${node.name}` : node.name;
      case "constPath":
        return `${this.formatExpr(node.scope)}::${node.name}`;
      case "arrayLiteral": {
        const parts = node.elements.map((item) => {
          if (item.kind === "splat") return `*${this.formatExpr(item.expr)}`;
          return this.formatExpr(item.expr);
        });
        return `[${parts.join(", ")}]`;
      }
      case "hashLiteral": {
        if (node.pairs.length === 0) return "{}";
        const parts = node.pairs.map((pair) => {
          if (pair.kind === "splat") return `**${this.formatExpr(pair.expr)}`;
          if (pair.key.type === "symbol" && pair.key.parts.length === 1 && pair.key.parts[0].kind === "text") {
            const name = pair.key.parts[0].value;
            if (/^[A-Za-z_]\w*$/.test(name)) {
              return `${name}: ${this.formatExpr(pair.value)}`;
            }
          }
          return `${this.formatExpr(pair.key)} => ${this.formatExpr(pair.value)}`;
        });
        return `{ ${parts.join(", ")} }`;
      }
      case "range": {
        const left = node.begin ? this.formatExpr(node.begin, 0) : "";
        const right = node.end ? this.formatExpr(node.end, 0) : "";
        const dots = node.excludeEnd ? "..." : "..";
        const text = `${left}${dots}${right}`;
        return parentPrecedence > 0 ? `(${text})` : text;
      }
      case "assign":
        return `${this.formatExpr(node.target)} = ${this.formatExpr(node.value)}`;
      case "opAssign":
        return `${this.formatExpr(node.target)} ${node.op} ${this.formatExpr(node.value)}`;
      case "multipleAssign": {
        const targets = node.targets.map((target, index) => {
          if (index === node.splatIndex) {
            if (target.type === "splatTarget") return "*";
            return `*${this.formatExpr(target)}`;
          }
          return this.formatExpr(target);
        });
        const values = node.values.map((item) => {
          if (item.kind === "splat") return `*${this.formatExpr(item.expr)}`;
          return this.formatExpr(item.expr);
        });
        return `${targets.join(", ")} = ${values.join(", ")}`;
      }
      case "destructureTarget":
        return `(${node.targets.map((target) => this.formatExpr(target)).join(", ")})`;
      case "binary": {
        const precedence = PRECEDENCE[node.op] || 5;
        const left = this.formatExpr(node.left, precedence);
        const right = this.formatExpr(node.right, precedence + (node.op === "**" ? 0 : 1));
        const text = `${left} ${node.op} ${right}`;
        return precedence < parentPrecedence ? `(${text})` : text;
      }
      case "logical": {
        const precedence = node.op === "||" || node.op === "or" ? 1 : 2;
        const left = this.formatExpr(node.left, precedence);
        const right = this.formatExpr(node.right, precedence + 1);
        const text = `${left} ${node.op} ${right}`;
        return precedence < parentPrecedence ? `(${text})` : text;
      }
      case "unary": {
        if (node.op === "not") return `not ${this.formatExpr(node.expr, 1)}`;
        return `${node.op}${this.formatExpr(node.expr, 11)}`;
      }
      case "ternary":
        return `${this.formatExpr(node.condition, 1)} ? ${this.formatExpr(node.thenExpr)} : ${this.formatExpr(node.elseExpr)}`;
      case "call":
      case "safeCall":
        return this.formatCall(node);
      case "index": {
        const args = this.formatArguments(node.args, node.kwargs, null);
        return `${this.formatExpr(node.receiver, 12)}[${args}]`;
      }
      case "superCall": {
        if (node.args === null) return `super${this.formatBlockSuffix(node.block)}`;
        const args = this.formatArguments(node.args, node.kwargs, node.blockPass);
        return `super(${args})${this.formatBlockSuffix(node.block)}`;
      }
      case "yield": {
        const args = this.formatArguments(node.args, node.kwargs, null);
        return args ? `yield(${args})` : "yield";
      }
      case "return":
      case "break":
      case "next": {
        if (!node.values || node.values.length === 0) return node.type;
        const values = node.values.map((item) => this.formatExpr(item.expr));
        return `${node.type} ${values.join(", ")}`;
      }
      case "redo":
        return "redo";
      case "retry":
        return "retry";
      case "lambda": {
        const params = this.formatParams(node.params);
        const body = node.body.map((item) => this.formatStatement(item, 0).join("\n")).join("\n");
        if (node.body.length === 1 && this.isSimpleStatement(node.body[0])) {
          return `->(${params}) { ${this.formatExpr(node.body[0])} }`;
        }
        return `->(${params}) {\n${body}\n}`;
      }
      case "defined":
        return `defined?(${this.formatExpr(node.expr)})`;
      case "patternMatch":
        return `${this.formatExpr(node.expr)} ${node.raiseOnFail ? "=>" : "in"} ${this.formatPattern(node.pattern)}`;
      case "modifierRescue":
        return `${this.formatExpr(node.expr)} rescue ${this.formatExpr(node.fallback)}`;
      case "xstring":
        return `\`${this.formatPartsInner(node.expr.parts)}\``;
      case "splatExpr":
        return `*${this.formatExpr(node.expr)}`;
      case "if":
      case "unless":
      case "while":
      case "until":
      case "case":
      case "beginRescue":
      case "beginExpr":
      case "def":
      case "classDef":
      case "moduleDef": {
        const lines = this.formatStatement(node, 0);
        return lines.join("\n");
      }
      default:
        return `nil`;
    }
  }
  formatParts(parts, quote) {
    return `${quote}${this.formatPartsInner(parts)}${quote}`;
  }
  formatPartsInner(parts, isRegexp = false) {
    let out = "";
    for (const part of parts) {
      if (part.kind === "text") {
        out += isRegexp ? part.value : escapeStringLiteral(part.value);
      } else {
        out += `#{${this.formatExpr(part.expr)}}`;
      }
    }
    return out;
  }
  formatCall(node) {
    const argsText = this.formatArguments(node.args, node.kwargs, node.blockPass);
    let text;
    if (node.receiver) {
      const receiver = this.formatExpr(node.receiver, 12);
      const dot = node.type === "safeCall" ? "&." : ".";
      if (node.args.length === 0 && node.kwargs.length === 0 && !node.blockPass) {
        text = `${receiver}${dot}${node.name}`;
      } else {
        text = `${receiver}${dot}${node.name}(${argsText})`;
      }
    } else if (node.bare && node.args.length === 0) {
      text = node.name;
    } else if (node.parenthesized || node.args.length > 0 || node.kwargs.length > 0) {
      text = argsText ? `${node.name}(${argsText})` : `${node.name}()`;
      if (!node.parenthesized && this.isCommandStyle(node)) {
        text = `${node.name} ${argsText}`;
      }
    } else {
      text = node.name;
    }
    text += this.formatBlockSuffix(node.block);
    return text;
  }
  isCommandStyle(node) {
    return ["puts", "print", "p", "pp", "raise", "attr_accessor", "attr_reader", "attr_writer", "include", "extend", "prepend", "private", "protected", "public", "require", "require_relative"].includes(node.name);
  }
  formatBlockSuffix(block) {
    if (!block) {
      return "";
    }
    const params = this.formatParams(block.params);
    const paramText = params ? ` |${params}|` : "";
    if (block.brace) {
      if (block.body.length === 0) {
        return ` {${paramText} }`;
      }
      if (block.body.length === 1 && this.isSimpleStatement(block.body[0])) {
        return ` {${paramText} ${this.formatExpr(block.body[0])} }`;
      }
      const lines = this.formatStatements(block.body, 1);
      return ` {${paramText}\n${lines.join("\n")}\n}`;
    }
    const lines = this.formatStatements(block.body, 1);
    if (lines.length === 0) {
      return ` do${paramText}\nend`;
    }
    return ` do${paramText}\n${lines.join("\n")}\nend`;
  }
}
export function formatPawRuby(source, options = {}) {
  const formatter = new Formatter(options);
  return formatter.format(source, options.filename || "(pawruby)");
}
