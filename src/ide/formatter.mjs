import { parse } from "../pawlang/parser.mjs";
const PRECEDENCE = {
  or: 1, "||": 1, and: 2, "&&": 2, "==": 3, "!=": 3,
  "<": 4, ">": 4, "<=": 4, ">=": 4, in: 4, "not in": 4,
  "&": 5, "|": 5, "^": 5, "..": 6, "..<": 6,
  "<<": 7, ">>": 7, "+": 8, "-": 8, "*": 9, "/": 9, "%": 9,
};
function precedenceOf(node) {
  if (!node) return 99;
  if (node.kind === "assign") return 0;
  if (node.kind === "ternary") return 0;
  if (node.kind === "binary") return PRECEDENCE[node.op] ?? 5;
  if (node.kind === "range") return PRECEDENCE[node.inclusive ? ".." : "..<"];
  if (node.kind === "unary") return 10;
  return 99;
}
function quoteString(value) {
  return JSON.stringify(String(value));
}
export class PawFormatter {
  constructor(options = {}) {
    this.indentWidth = options.indentWidth ?? options.tabWidth ?? 2;
    this.useTabs = options.useTabs ?? false;
    this.maxLineWidth = options.maxLineWidth ?? 100;
    this.blankLineBetweenFunctions = options.blankLineBetweenFunctions ?? true;
    this.trailingNewline = options.trailingNewline ?? true;
  }
  indent(level) {
    return this.useTabs ? "\t".repeat(level) : " ".repeat(this.indentWidth * level);
  }
  format(source) {
    const text = String(source ?? "");
    if (text.trim() === "") return "";
    const ast = parse(text);
    const lines = [];
    this.formatStatements(ast.body, 0, lines, true);
    let result = lines.join("\n").replace(/\n{3,}/g, "\n\n");
    if (this.trailingNewline && !result.endsWith("\n")) result += "\n";
    return result;
  }
  formatStatements(body, level, lines, topLevel = false) {
    let previous = null;
    for (const stmt of body ?? []) {
      if (topLevel && this.blankLineBetweenFunctions && previous && (stmt.kind === "fnDecl" || previous.kind === "fnDecl")) {
        if (lines.length && lines[lines.length - 1] !== "") lines.push("");
      }
      this.formatStatement(stmt, level, lines);
      previous = stmt;
    }
  }
  formatBlock(block, level, lines) {
    this.formatStatements(block?.body ?? [], level, lines);
  }
  blockLines(block, level) {
    const lines = [];
    this.formatBlock(block, level, lines);
    return lines;
  }
  formatStatement(node, level, lines) {
    const pad = this.indent(level);
    switch (node.kind) {
      case "noop":
        lines.push(`${pad}${node.what} ${quoteString(node.name)}`);
        return;
      case "block":
        lines.push(`${pad}{`);
        this.formatBlock(node, level + 1, lines);
        lines.push(`${pad}}`);
        return;
      case "exprStmt":
        lines.push(pad + this.expr(node.expr, level));
        return;
      case "decl": {
        const parts = node.decls.map((decl) => (decl.init ? `${decl.name} = ${this.expr(decl.init, level)}` : decl.name));
        lines.push(`${pad}${node.declKind} ${parts.join(", ")}`);
        return;
      }
      case "fnDecl": {
        const params = node.params.map((p) => (p.def ? `${p.name} = ${this.expr(p.def, level)}` : p.name)).join(", ");
        const body = this.blockLines(node.body, level + 1);
        if (body.length === 0) {
          lines.push(`${pad}fn ${node.name}(${params}) {}`);
          return;
        }
        if (body.length === 1 && body[0].trim().startsWith("return ") && body[0].length < this.maxLineWidth - pad.length) {
          lines.push(`${pad}fn ${node.name}(${params}) { ${body[0].trim()} }`);
          return;
        }
        lines.push(`${pad}fn ${node.name}(${params}) {`);
        lines.push(...body);
        lines.push(`${pad}}`);
        return;
      }
      case "if":
      case "ifLet": {
        const head = node.kind === "ifLet"
          ? `if let ${node.name} = ${this.expr(node.cond, level)}`
          : `if ${this.expr(node.cond, level)}`;
        this.formatBranch(head, node.then, node.els, level, lines);
        return;
      }
      case "while":
        this.formatBranch(`while ${this.expr(node.cond, level)}`, node.body, null, level, lines);
        return;
      case "loop":
        this.formatBranch("loop", node.body, null, level, lines);
        return;
      case "forIn":
        this.formatBranch(`for ${node.name} in ${this.expr(node.iterable, level)}`, node.body, null, level, lines);
        return;
      case "for": {
        const init = node.init ? this.inlineStatement(node.init, level) : "";
        const cond = node.cond ? this.expr(node.cond, level) : "";
        const step = node.step ? this.expr(node.step, level) : "";
        this.formatBranch(`for ${init}; ${cond}; ${step}`, node.body, null, level, lines);
        return;
      }
      case "match": {
        lines.push(`${pad}match ${this.expr(node.subject, level)} {`);
        for (const arm of node.arms) {
          const pattern = this.pattern(arm.pattern, level);
          const body = this.blockLines(arm.body, level + 2);
          if (body.length === 1 && body[0].length < this.maxLineWidth) {
            lines.push(`${this.indent(level + 1)}${pattern} => ${body[0].trim()}`);
          } else {
            lines.push(`${this.indent(level + 1)}${pattern} => {`);
            lines.push(...body);
            lines.push(`${this.indent(level + 1)}}`);
          }
        }
        lines.push(`${pad}}`);
        return;
      }
      case "return":
        lines.push(node.value ? `${pad}return ${this.expr(node.value, level)}` : `${pad}return`);
        return;
      case "break":
        lines.push(`${pad}break`);
        return;
      case "continue":
        lines.push(`${pad}continue`);
        return;
      default:
        lines.push(pad + this.expr(node, level));
    }
  }
  formatBranch(head, body, els, level, lines) {
    const pad = this.indent(level);
    const bodyLines = this.blockLines(body, level + 1);
    const single = bodyLines.length === 1 && !els && bodyLines[0].trim().length + head.length < this.maxLineWidth - pad.length - 4;
    if (bodyLines.length === 0 && !els) {
      lines.push(`${pad}${head} {}`);
      return;
    }
    if (single) {
      lines.push(`${pad}${head} { ${bodyLines[0].trim()} }`);
      return;
    }
    lines.push(`${pad}${head} {`);
    lines.push(...bodyLines);
    if (!els) {
      lines.push(`${pad}}`);
      return;
    }
    if (els.body.length === 1 && els.body[0].kind === "if") {
      const nested = [];
      this.formatStatement(els.body[0], level, nested);
      lines.push(`${pad}} else ${nested[0].trim()}`);
      lines.push(...nested.slice(1));
      return;
    }
    const elseLines = this.blockLines(els, level + 1);
    if (elseLines.length === 0) {
      lines.push(`${pad}} else {}`);
      return;
    }
    lines.push(`${pad}} else {`);
    lines.push(...elseLines);
    lines.push(`${pad}}`);
  }
  inlineStatement(node, level) {
    const lines = [];
    this.formatStatement(node, 0, lines);
    return lines.join(" ").trim();
  }
  pattern(pattern, level) {
    if (pattern.type === "wildcard") return "_";
    if (pattern.type === "bind") return pattern.name;
    if (pattern.type === "tag") return `${pattern.tag}(${pattern.binds.join(", ")})`;
    return this.expr(pattern.value, level);
  }
  expr(node, level = 0, parentPrecedence = 0) {
    if (!node) return "";
    let text;
    switch (node.kind) {
      case "literal":
        text = this.literal(node.value);
        break;
      case "ident":
        text = node.name;
        break;
      case "interp":
        text = this.interp(node, level);
        break;
      case "array":
        text = this.array(node, level);
        break;
      case "object":
        text = this.object(node, level);
        break;
      case "fnExpr": {
        const params = node.params.map((p) => (p.def ? `${p.name} = ${this.expr(p.def, level)}` : p.name)).join(", ");
        const body = this.blockLines(node.body, level + 1);
        const name = node.name ? ` ${node.name}` : "";
        text = body.length === 1
          ? `fn${name}(${params}) { ${body[0].trim()} }`
          : `fn${name}(${params}) {\n${body.join("\n")}\n${this.indent(level)}}`;
        break;
      }
      case "call":
        text = `${this.expr(node.callee, level, 11)}(${node.args.map((arg) => this.argument(arg, level)).join(", ")})`;
        break;
      case "index":
        text = `${this.expr(node.object, level, 11)}[${this.expr(node.index, level)}]`;
        break;
      case "member":
        text = `${this.expr(node.object, level, 11)}.${node.name}`;
        break;
      case "unary":
        text = this.unary(node, level);
        break;
      case "binary":
        text = this.binary(node, level);
        break;
      case "range":
        text = `${this.expr(node.left, level, 7)}${node.inclusive ? ".." : "..<"}${this.expr(node.right, level, 7)}`;
        break;
      case "ternary":
        text = `${this.expr(node.cond, level, 1)} ? ${this.expr(node.then, level)} : ${this.expr(node.els, level)}`;
        break;
      case "assign":
        text = `${this.expr(node.target, level, 11)} ${node.op} ${this.expr(node.value, level)}`;
        break;
      default:
        text = node.kind;
    }
    return precedenceOf(node) < parentPrecedence ? `(${text})` : text;
  }
  literal(value) {
    if (value === null || value === undefined) return "null";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "string") return quoteString(value);
    if (typeof value === "number") {
      if (Number.isInteger(value)) return String(value);
      return String(value);
    }
    return quoteString(String(value));
  }
  interp(node, level) {
    let out = '"';
    for (const part of node.parts) {
      if (part.text !== undefined) out += part.text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
      else out += `\${${this.expr(part.expr, level)}}`;
    }
    return out + '"';
  }
  array(node, level) {
    if (node.elements.length === 0) return "[]";
    const parts = node.elements.map((el) => (el.spread ? `...${this.expr(el.value, level)}` : this.expr(el.value, level)));
    const joined = `[${parts.join(", ")}]`;
    if (joined.length <= this.maxLineWidth) return joined;
    const inner = parts.map((part) => `${this.indent(level + 1)}${part},`).join("\n");
    return `[\n${inner}\n${this.indent(level)}]`;
  }
  object(node, level) {
    if (node.props.length === 0) return "{}";
    const parts = node.props.map((prop) => {
      const key = /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(prop.key) ? prop.key : quoteString(prop.key);
      if (prop.value.kind === "ident" && prop.value.name === prop.key) return key;
      return `${key}: ${this.expr(prop.value, level)}`;
    });
    const joined = `{${parts.join(", ")}}`;
    if (joined.length <= this.maxLineWidth) return joined;
    const inner = parts.map((part) => `${this.indent(level + 1)}${part},`).join("\n");
    return `{\n${inner}\n${this.indent(level)}}`;
  }
  argument(arg, level) {
    if (arg.spread) return `...${this.expr(arg.value, level)}`;
    if (arg.name) return `${arg.name} = ${this.expr(arg.value, level)}`;
    return this.expr(arg.value, level);
  }
  unary(node, level) {
    const operand = this.expr(node.operand, level, 10);
    if (!node.prefix) return `${operand}${node.op}`;
    if (node.op === "not") return `not ${operand}`;
    if (node.op === "-" && node.operand.kind === "unary") return `- ${operand}`;
    return `${node.op}${operand}`;
  }
  binary(node, level) {
    const prec = PRECEDENCE[node.op] ?? 5;
    const left = this.expr(node.left, level, prec);
    const right = this.expr(node.right, level, prec + 1);
    return `${left} ${node.op} ${right}`;
  }
}
export function formatPawLang(source, options = {}) {
  return new PawFormatter(options).format(source);
}
export function checkFormatting(source, options = {}) {
  const text = String(source ?? "");
  try {
    const formatted = formatPawLang(text, options);
    return { ok: true, formatted, changed: formatted !== text, error: null };
  } catch (error) {
    return { ok: false, formatted: text, changed: false, error: { message: error.message, line: error.line ?? null } };
  }
}
export function formatRange(source, startLine, endLine, options = {}) {
  const lines = String(source ?? "").split("\n");
  const start = Math.max(1, startLine);
  const end = Math.min(lines.length, endLine);
  const slice = lines.slice(start - 1, end).join("\n");
  const formatted = formatPawLang(slice, options).replace(/\n$/, "");
  const result = [...lines.slice(0, start - 1), ...formatted.split("\n"), ...lines.slice(end)].join("\n");
  return result;
}
export function normalizeWhitespace(source, options = {}) {
  const tabWidth = options.tabWidth ?? 2;
  const lines = String(source ?? "").replace(/\r\n?/g, "\n").split("\n");
  const cleaned = lines.map((line) => line.replace(/\t/g, " ".repeat(tabWidth)).replace(/\s+$/, ""));
  const collapsed = [];
  let blankRun = 0;
  for (const line of cleaned) {
    if (line === "") {
      blankRun++;
      if (blankRun > 2) continue;
    } else blankRun = 0;
    collapsed.push(line);
  }
  while (collapsed.length && collapsed[collapsed.length - 1] === "") collapsed.pop();
  return collapsed.join("\n") + "\n";
}
export function reindent(source, options = {}) {
  const width = options.indentWidth ?? 2;
  const lines = String(source ?? "").split("\n");
  let depth = 0;
  const out = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed === "") {
      out.push("");
      continue;
    }
    let lineDepth = depth;
    if (trimmed.startsWith("}") || trimmed.startsWith("]") || trimmed.startsWith(")")) lineDepth = Math.max(0, depth - 1);
    out.push(" ".repeat(width * lineDepth) + trimmed);
    for (const ch of trimmed) {
      if (ch === "{" || ch === "[" || ch === "(") depth++;
      if (ch === "}" || ch === "]" || ch === ")") depth = Math.max(0, depth - 1);
    }
  }
  return out.join("\n");
}
