import { parseSource } from "./parser.mjs";
import { escapeString } from "./lexer.mjs";
export const DEFAULT_FORMAT_OPTIONS = {
  indent: 2,
  maxWidth: 100,
  semicolons: false,
  quote: '"',
  trailingComma: true,
};
const PRECEDENCE = {
  or: 1,
  "||": 1,
  and: 2,
  "&&": 2,
  "==": 3,
  "!=": 3,
  "<": 4,
  ">": 4,
  "<=": 4,
  ">=": 4,
  in: 4,
  "not in": 4,
  "..": 5,
  "..<": 5,
  "..=": 5,
  "|": 6,
  "^": 7,
  "&": 8,
  "<<": 9,
  ">>": 9,
  "+": 10,
  "-": 10,
  "*": 11,
  "/": 11,
  "%": 11,
  "**": 12,
  "??": 1,
};
export class Formatter {
  constructor(options = {}) {
    this.options = { ...DEFAULT_FORMAT_OPTIONS, ...options };
    this.indentText = " ".repeat(this.options.indent);
  }
  formatProgram(program) {
    const lines = [];
    this.formatStatements(program.body, 0, lines);
    if (program.trailingComments) {
      for (const comment of program.trailingComments) {
        lines.push(this.formatComment(comment, 0));
      }
    }
    const text = lines.join("\n").replace(/\n{3,}/g, "\n\n");
    return text ? text + "\n" : "";
  }
  formatComment(comment, depth) {
    const pad = this.indentText.repeat(depth);
    if (comment.kind === "docLine") {
      return `${pad}/// ${comment.text}`.trimEnd();
    }
    if (comment.kind === "line") {
      return comment.text ? `${pad}// ${comment.text}` : `${pad}//`;
    }
    const body = comment.text.split("\n");
    if (body.length === 1) {
      const marker = comment.kind === "docBlock" ? "/**" : "/*";
      return `${pad}${marker} ${body[0]} */`;
    }
    const marker = comment.kind === "docBlock" ? "/**" : "/*";
    const lines = [`${pad}${marker}`];
    for (const line of body) {
      lines.push(line ? `${pad} * ${line}` : `${pad} *`);
    }
    lines.push(`${pad} */`);
    return lines.join("\n");
  }
  formatStatements(body, depth, lines) {
    let previousEndLine = null;
    for (const stmt of body) {
      if (stmt.leadingComments) {
        for (const comment of stmt.leadingComments) {
          if (previousEndLine !== null && comment.loc.line - previousEndLine > 1 && lines.length > 0 && lines[lines.length - 1] !== "") {
            lines.push("");
          }
          lines.push(this.formatComment(comment, depth));
          previousEndLine = comment.loc.endLine;
        }
      } else if (previousEndLine !== null && stmt.loc && stmt.loc.line - previousEndLine > 1) {
        if (lines.length > 0 && lines[lines.length - 1] !== "") {
          lines.push("");
        }
      }
      lines.push(this.formatStatement(stmt, depth));
      if (stmt.loc) {
        previousEndLine = stmt.loc.endLine;
      }
    }
  }
  semi() {
    return this.options.semicolons ? ";" : "";
  }
  formatBlock(block, depth) {
    if (!block || block.body.length === 0) {
      return "{}";
    }
    const lines = [];
    this.formatStatements(block.body, depth + 1, lines);
    const pad = this.indentText.repeat(depth);
    return `{\n${lines.join("\n")}\n${pad}}`;
  }
  formatParams(params) {
    return params
      .map((param) => {
        let text = param.rest ? "..." : "";
        text += param.name;
        if (param.def) {
          text += ` = ${this.formatExpr(param.def, 0)}`;
        }
        return text;
      })
      .join(", ");
  }
  formatStatement(stmt, depth) {
    const pad = this.indentText.repeat(depth);
    const exported = stmt.exported && stmt.kind !== "export" ? "pub " : "";
    switch (stmt.kind) {
      case "decl": {
        const parts = stmt.decls.map((decl) => {
          return decl.init ? `${decl.name} = ${this.formatExpr(decl.init, 0)}` : decl.name;
        });
        return `${pad}${exported}${stmt.declKind} ${parts.join(", ")}${this.semi()}`;
      }
      case "fnDecl": {
        const asyncText = stmt.async ? "async " : "";
        if (stmt.body.arrow && stmt.body.body.length === 1 && stmt.body.body[0].kind === "return") {
          const value = stmt.body.body[0].value;
          return `${pad}${exported}${asyncText}fn ${stmt.name}(${this.formatParams(stmt.params)}) => ${this.formatExpr(value, 0)}${this.semi()}`;
        }
        return `${pad}${exported}${asyncText}fn ${stmt.name}(${this.formatParams(stmt.params)}) ${this.formatBlock(stmt.body, depth)}`;
      }
      case "if":
      case "ifLet": {
        return pad + exported + this.formatIf(stmt, depth);
      }
      case "while": {
        return `${pad}while ${this.formatExpr(stmt.cond, 0)} ${this.formatBlock(stmt.body, depth)}`;
      }
      case "doWhile": {
        return `${pad}do ${this.formatBlock(stmt.body, depth)} while ${this.formatExpr(stmt.cond, 0)}${this.semi()}`;
      }
      case "loop": {
        return `${pad}loop ${this.formatBlock(stmt.body, depth)}`;
      }
      case "forIn": {
        return `${pad}for ${stmt.name} ${stmt.mode} ${this.formatExpr(stmt.iterable, 0)} ${this.formatBlock(stmt.body, depth)}`;
      }
      case "for": {
        const init = stmt.init ? this.formatForPart(stmt.init) : "";
        const cond = stmt.cond ? this.formatExpr(stmt.cond, 0) : "";
        const step = stmt.step ? this.formatExpr(stmt.step, 0) : "";
        return `${pad}for ${init}; ${cond}; ${step} ${this.formatBlock(stmt.body, depth)}`;
      }
      case "return": {
        return stmt.value ? `${pad}return ${this.formatExpr(stmt.value, 0)}${this.semi()}` : `${pad}return${this.semi()}`;
      }
      case "break": {
        return `${pad}break${this.semi()}`;
      }
      case "continue": {
        return `${pad}continue${this.semi()}`;
      }
      case "throw": {
        return `${pad}throw ${this.formatExpr(stmt.value, 0)}${this.semi()}`;
      }
      case "exprStmt": {
        return `${pad}${this.formatExpr(stmt.expr, 0)}${this.semi()}`;
      }
      case "block": {
        return pad + this.formatBlock(stmt, depth);
      }
      case "match": {
        return pad + this.formatMatch(stmt, depth);
      }
      case "try": {
        let text = `${pad}try ${this.formatBlock(stmt.body, depth)}`;
        if (stmt.catchBody) {
          const param = stmt.catchParam ? ` (${stmt.catchParam.name})` : "";
          text += ` catch${param} ${this.formatBlock(stmt.catchBody, depth)}`;
        }
        if (stmt.finallyBody) {
          text += ` finally ${this.formatBlock(stmt.finallyBody, depth)}`;
        }
        return text;
      }
      case "import": {
        if (stmt.sideEffect) {
          return `${pad}import ${escapeString(stmt.source, this.options.quote)}${this.semi()}`;
        }
        const names = stmt.names
          .map((name) => {
            if (name.name === "default") {
              return name.alias;
            }
            return name.alias === name.name ? name.name : `${name.name} as ${name.alias}`;
          })
          .join(", ");
        const isDefault = stmt.names.length === 1 && stmt.names[0].name === "default";
        const clause = isDefault ? names : `{ ${names} }`;
        const from = stmt.source ? ` from ${escapeString(stmt.source, this.options.quote)}` : "";
        return `${pad}import ${clause}${from}${this.semi()}`;
      }
      case "export": {
        if (stmt.declaration) {
          const inner = this.formatStatement(stmt.declaration, depth).trimStart();
          const cleaned = inner.startsWith("pub ") ? inner.slice(4) : inner;
          return `${pad}export ${cleaned}`;
        }
        const names = stmt.names.map((name) => name.name).join(", ");
        return `${pad}export { ${names} }${this.semi()}`;
      }
      case "struct": {
        if (stmt.fields.length === 0) {
          return `${pad}${exported}struct ${stmt.name} {}`;
        }
        const lines = stmt.fields.map((field) => {
          const def = field.def ? ` = ${this.formatExpr(field.def, 0)}` : "";
          return `${this.indentText.repeat(depth + 1)}${field.name}${def},`;
        });
        return `${pad}${exported}struct ${stmt.name} {\n${lines.join("\n")}\n${pad}}`;
      }
      case "enum": {
        if (stmt.variants.length === 0) {
          return `${pad}${exported}enum ${stmt.name} {}`;
        }
        const lines = stmt.variants.map((variant) => {
          let text = variant.name;
          if (variant.params.length > 0) {
            text += `(${variant.params.map((param) => param.name).join(", ")})`;
          }
          if (variant.value) {
            text += ` = ${this.formatExpr(variant.value, 0)}`;
          }
          return `${this.indentText.repeat(depth + 1)}${text},`;
        });
        return `${pad}${exported}enum ${stmt.name} {\n${lines.join("\n")}\n${pad}}`;
      }
      default: {
        return `${pad}${this.formatExpr(stmt, 0)}${this.semi()}`;
      }
    }
  }
  formatForPart(part) {
    if (part.kind === "decl") {
      const parts = part.decls.map((decl) => {
        return decl.init ? `${decl.name} = ${this.formatExpr(decl.init, 0)}` : decl.name;
      });
      return `${part.declKind} ${parts.join(", ")}`;
    }
    return this.formatExpr(part.expr, 0);
  }
  formatIf(stmt, depth) {
    const head = stmt.kind === "ifLet" ? `if ${stmt.name} = ${this.formatExpr(stmt.cond, 0)}` : `if ${this.formatExpr(stmt.cond, 0)}`;
    let text = `${head} ${this.formatBlock(stmt.then, depth)}`;
    if (stmt.els) {
      if (stmt.els.elseIf && stmt.els.body.length === 1) {
        text += ` else ${this.formatIf(stmt.els.body[0], depth)}`;
      } else {
        text += ` else ${this.formatBlock(stmt.els, depth)}`;
      }
    }
    return text;
  }
  formatPattern(pattern) {
    switch (pattern.type) {
      case "wildcard":
        return "_";
      case "bind":
        return pattern.name;
      case "tag":
        return `${pattern.tag}(${pattern.binds.map((bind) => this.formatPattern(bind)).join(", ")})`;
      case "array":
        return `[${pattern.elements.map((element) => this.formatPattern(element)).join(", ")}]`;
      case "literal":
        return this.formatExpr(pattern.value, 0);
      default:
        return "_";
    }
  }
  formatMatch(stmt, depth) {
    const pad = this.indentText.repeat(depth);
    const armPad = this.indentText.repeat(depth + 1);
    if (stmt.arms.length === 0) {
      return `match ${this.formatExpr(stmt.subject, 0)} {}`;
    }
    const lines = stmt.arms.map((arm) => {
      const guard = arm.guard ? ` if ${this.formatExpr(arm.guard, 0)}` : "";
      const single = arm.body.body.length === 1 && !arm.body.body[0].leadingComments;
      if (single && arm.body.implicit) {
        const inner = this.formatStatement(arm.body.body[0], 0).trim();
        return `${armPad}${this.formatPattern(arm.pattern)}${guard} => ${inner}`;
      }
      return `${armPad}${this.formatPattern(arm.pattern)}${guard} => ${this.formatBlock(arm.body, depth + 1)}`;
    });
    return `match ${this.formatExpr(stmt.subject, 0)} {\n${lines.join("\n")}\n${pad}}`;
  }
  formatExpr(node, parentPrecedence) {
    if (!node) {
      return "null";
    }
    switch (node.kind) {
      case "literal": {
        if (typeof node.value === "string") {
          return escapeString(node.value, this.options.quote);
        }
        if (node.value === null) {
          return "null";
        }
        return String(node.value);
      }
      case "ident": {
        return node.name;
      }
      case "interp": {
        let text = '"';
        for (const part of node.parts) {
          if (part.text !== undefined) {
            text += escapeString(part.text, '"').slice(1, -1).replace(/\$\{/g, "\\${");
          } else {
            text += "${" + this.formatExpr(part.expr, 0) + "}";
          }
        }
        return text + '"';
      }
      case "array": {
        const elements = node.elements.map((element) => this.formatExpr(element, 0));
        const joined = elements.join(", ");
        if (node.tuple) {
          return `(${joined})`;
        }
        if (joined.length > this.options.maxWidth && elements.length > 1) {
          const inner = elements.map((element) => `  ${element},`).join("\n");
          return `[\n${inner}\n]`;
        }
        return `[${joined}]`;
      }
      case "object": {
        if (node.props.length === 0) {
          return "{}";
        }
        const parts = node.props.map((prop) => {
          if (prop.spread) {
            return `...${this.formatExpr(prop.value, 0)}`;
          }
          if (prop.shorthand) {
            return prop.key;
          }
          if (prop.value.kind === "fnExpr" && prop.value.name === prop.key) {
            return `${prop.key}(${this.formatParams(prop.value.params)}) ${this.formatBlock(prop.value.body, 0)}`;
          }
          const key = /^[A-Za-z_$][\w$]*$/.test(prop.key) ? prop.key : escapeString(prop.key, this.options.quote);
          return `${key}: ${this.formatExpr(prop.value, 0)}`;
        });
        return `{ ${parts.join(", ")} }`;
      }
      case "spread": {
        return `...${this.formatExpr(node.value, 0)}`;
      }
      case "call": {
        const args = node.args.map((arg) => this.formatExpr(arg, 0)).join(", ");
        return `${this.formatExpr(node.callee, 13)}(${args})`;
      }
      case "index": {
        return `${this.formatExpr(node.object, 13)}[${this.formatExpr(node.index, 0)}]`;
      }
      case "member": {
        const dot = node.optional ? "?." : ".";
        return `${this.formatExpr(node.object, 13)}${dot}${node.name}`;
      }
      case "unary": {
        if (node.prefix) {
          const space = ["not", "await", "yield"].includes(node.op) ? " " : "";
          return `${node.op}${space}${this.formatExpr(node.operand, 12)}`;
        }
        return `${this.formatExpr(node.operand, 13)}${node.op}`;
      }
      case "binary":
      case "range": {
        const precedence = PRECEDENCE[node.op] ?? 5;
        const left = this.formatExpr(node.left, precedence);
        const right = this.formatExpr(node.right, precedence + (node.op === "**" ? 0 : 1));
        const text = `${left} ${node.op} ${right}`;
        return precedence < parentPrecedence ? `(${text})` : text;
      }
      case "ternary": {
        const text = `${this.formatExpr(node.cond, 1)} ? ${this.formatExpr(node.then, 0)} : ${this.formatExpr(node.els, 0)}`;
        return parentPrecedence > 0 ? `(${text})` : text;
      }
      case "assign": {
        const text = `${this.formatExpr(node.target, 0)} ${node.op} ${this.formatExpr(node.value, 0)}`;
        return parentPrecedence > 0 ? `(${text})` : text;
      }
      case "fnExpr": {
        const asyncText = node.async ? "async " : "";
        if (node.arrow) {
          const params = node.params.length === 1 && !node.params[0].def && !node.params[0].rest ? node.params[0].name : `(${this.formatParams(node.params)})`;
          if (node.body.arrow) {
            const value = node.body.body[0].value;
            return `${params} => ${this.formatExpr(value, 0)}`;
          }
          return `${params} => ${this.formatBlock(node.body, 0)}`;
        }
        const name = node.name ? ` ${node.name}` : "";
        return `${asyncText}fn${name}(${this.formatParams(node.params)}) ${this.formatBlock(node.body, 0)}`;
      }
      case "match": {
        return this.formatMatch(node, 0);
      }
      case "if":
      case "ifLet": {
        return this.formatIf(node, 0);
      }
      default: {
        return this.formatStatement(node, 0).trim();
      }
    }
  }
}
export function formatAst(program, options = {}) {
  return new Formatter(options).formatProgram(program);
}
export function formatSource(source, options = {}) {
  const { program } = parseSource(source);
  return formatAst(program, options);
}
export function isFormatted(source, options = {}) {
  try {
    return formatSource(source, options) === source;
  } catch {
    return false;
  }
}
export function formatRange(source, startLine, endLine, options = {}) {
  const lines = source.split("\n");
  const slice = lines.slice(startLine - 1, endLine).join("\n");
  const formatted = formatSource(slice, options).replace(/\n$/, "");
  const out = [...lines.slice(0, startLine - 1), ...formatted.split("\n"), ...lines.slice(endLine)];
  return out.join("\n");
}
