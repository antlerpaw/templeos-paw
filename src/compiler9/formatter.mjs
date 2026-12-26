// PawPHP formatter: pretty-prints a parsed program back to PHP source.
import { parse } from "./parser.mjs";
export class Formatter {
  constructor(options = {}) {
    this.indentUnit = options.indent || "    ";
    this.braceOnNewLine = options.braceOnNewLine !== false;
  }
  format(source) {
    const ast = typeof source === "string" ? parse(source) : source;
    const lines = [];
    let inPhp = false;
    for (const stmt of ast.body) {
      if (stmt.kind === "html") {
        if (inPhp) {
          lines.push("?>");
          inPhp = false;
        }
        lines.push(stmt.value.replace(/\n$/, ""));
        continue;
      }
      if (!inPhp) {
        lines.push("<?php");
        inPhp = true;
      }
      lines.push(...this.formatStatement(stmt, 0));
    }
    if (!inPhp && lines.length === 0) {
      lines.push("<?php");
    }
    return lines.join("\n") + "\n";
  }
  pad(level) {
    return this.indentUnit.repeat(level);
  }
  formatBlock(body, level) {
    const lines = [];
    for (const stmt of body) {
      lines.push(...this.formatStatement(stmt, level));
    }
    return lines;
  }
  braceLines(header, body, level) {
    const pad = this.pad(level);
    const lines = [];
    if (this.braceOnNewLine) {
      lines.push(pad + header);
      lines.push(pad + "{");
    } else {
      lines.push(pad + header + " {");
    }
    lines.push(...this.formatBlock(body, level + 1));
    lines.push(pad + "}");
    return lines;
  }
  formatStatement(stmt, level) {
    const pad = this.pad(level);
    switch (stmt.kind) {
      case "html":
        return [stmt.value];
      case "empty":
        return [pad + ";"];
      case "echo":
        return [pad + "echo " + stmt.exprs.map((e) => this.formatExpr(e, level)).join(", ") + ";"];
      case "expr_stmt":
        return [pad + this.formatExpr(stmt.expr, level) + ";"];
      case "return":
        return [pad + "return" + (stmt.expr ? " " + this.formatExpr(stmt.expr, level) : "") + ";"];
      case "throw":
        return [pad + "throw " + this.formatExpr(stmt.expr, level) + ";"];
      case "break":
        return [pad + "break" + (stmt.level > 1 ? " " + stmt.level : "") + ";"];
      case "continue":
        return [pad + "continue" + (stmt.level > 1 ? " " + stmt.level : "") + ";"];
      case "block":
        return this.braceLines("", stmt.body, level).map((line, idx) => {
          if (idx === 0) return pad + "{";
          return line;
        }).filter((line, idx) => !(idx === 1 && line.trim() === "{"));
      case "if": {
        const lines = [];
        stmt.branches.forEach((branch, idx) => {
          const keyword = idx === 0 ? "if" : "elseif";
          if (idx > 0 && lines.length > 0) {
            lines[lines.length - 1] = lines[lines.length - 1] + ` ${keyword} (${this.formatExpr(branch.cond, level)})`;
            if (this.braceOnNewLine) lines.push(pad + "{");
            else lines[lines.length - 1] += " {";
          } else {
            lines.push(...this.braceLines(
              `${keyword} (${this.formatExpr(branch.cond, level)})`,
              branch.body, level,
            ).slice(0, -1));
            lines.push(pad + "}");
            return;
          }
          lines.push(...this.formatBlock(branch.body, level + 1));
          lines.push(pad + "}");
        });
        if (stmt.elseBody) {
          lines[lines.length - 1] = pad + "} else";
          if (this.braceOnNewLine) lines.push(pad + "{");
          else lines[lines.length - 1] += " {";
          lines.push(...this.formatBlock(stmt.elseBody, level + 1));
          lines.push(pad + "}");
        }
        return lines;
      }
      case "while":
        return this.braceLines(
          `while (${this.formatExpr(stmt.cond, level)})`, stmt.body, level,
        );
      case "do_while": {
        const lines = this.braceLines("do", stmt.body, level);
        lines[lines.length - 1] = pad + `} while (${this.formatExpr(stmt.cond, level)});`;
        return lines;
      }
      case "for": {
        const init = stmt.init.map((e) => this.formatExpr(e, level)).join(", ");
        const cond = stmt.cond.map((e) => this.formatExpr(e, level)).join(", ");
        const loop = stmt.loop.map((e) => this.formatExpr(e, level)).join(", ");
        return this.braceLines(`for (${init}; ${cond}; ${loop})`, stmt.body, level);
      }
      case "foreach": {
        const source = this.formatExpr(stmt.source, level);
        const ref = stmt.byRef ? "&" : "";
        const target = stmt.keyTarget
          ? `${this.formatExpr(stmt.keyTarget, level)} => ${ref}${this.formatExpr(stmt.valueTarget, level)}`
          : `${ref}${this.formatExpr(stmt.valueTarget, level)}`;
        return this.braceLines(`foreach (${source} as ${target})`, stmt.body, level);
      }
      case "switch": {
        const lines = [];
        lines.push(pad + `switch (${this.formatExpr(stmt.subject, level)})`);
        lines.push(pad + "{");
        for (const switchCase of stmt.cases) {
          if (switchCase.value === null) {
            lines.push(this.pad(level + 1) + "default:");
          } else {
            lines.push(this.pad(level + 1) + `case ${this.formatExpr(switchCase.value, level + 1)}:`);
          }
          lines.push(...this.formatBlock(switchCase.body, level + 2));
        }
        lines.push(pad + "}");
        return lines;
      }
      case "try": {
        const lines = [];
        lines.push(pad + "try");
        lines.push(pad + "{");
        lines.push(...this.formatBlock(stmt.body, level + 1));
        for (const catchClause of stmt.catches) {
          const types = catchClause.types.join(" | ");
          const varPart = catchClause.varName ? ` $${catchClause.varName}` : "";
          lines.push(pad + `} catch (${types}${varPart}) {`);
          lines.push(...this.formatBlock(catchClause.body, level + 1));
        }
        if (stmt.finallyBody) {
          lines.push(pad + "} finally {");
          lines.push(...this.formatBlock(stmt.finallyBody, level + 1));
        }
        lines.push(pad + "}");
        return lines;
      }
      case "function_decl": {
        const params = this.formatParams(stmt.params, level);
        const returnType = stmt.returnType ? `: ${stmt.returnType}` : "";
        const ref = stmt.byRefReturn ? "&" : "";
        return this.braceLines(
          `function ${ref}${stmt.name}(${params})${returnType}`,
          stmt.body, level,
        );
      }
      case "class_decl": {
        const mods = [];
        if (stmt.abstract) mods.push("abstract");
        if (stmt.final) mods.push("final");
        if (stmt.readonly) mods.push("readonly");
        let header = [...mods, "class", stmt.name].join(" ");
        if (stmt.parent) header += ` extends ${stmt.parent}`;
        if (stmt.interfaces.length > 0) header += ` implements ${stmt.interfaces.join(", ")}`;
        return this.formatClassLike(header, stmt.members, level);
      }
      case "interface_decl": {
        let header = `interface ${stmt.name}`;
        if (stmt.parents.length > 0) header += ` extends ${stmt.parents.join(", ")}`;
        return this.formatClassLike(header, stmt.members, level);
      }
      case "trait_decl":
        return this.formatClassLike(`trait ${stmt.name}`, stmt.members, level);
      case "enum_decl": {
        let header = `enum ${stmt.name}`;
        if (stmt.backing) header += `: ${stmt.backing}`;
        if (stmt.interfaces.length > 0) header += ` implements ${stmt.interfaces.join(", ")}`;
        const lines = [pad + header, pad + "{"];
        for (const enumCase of stmt.cases) {
          const value = enumCase.value
            ? ` = ${this.formatExpr(enumCase.value, level + 1)}` : "";
          lines.push(this.pad(level + 1) + `case ${enumCase.name}${value};`);
        }
        for (const member of stmt.members) {
          lines.push(...this.formatMember(member, level + 1));
        }
        lines.push(pad + "}");
        return lines;
      }
      case "global":
        return [pad + "global " + stmt.vars.map((v) => "$" + v).join(", ") + ";"];
      case "static_var": {
        const decls = stmt.decls.map((d) => {
          return "$" + d.name + (d.init ? " = " + this.formatExpr(d.init, level) : "");
        });
        return [pad + "static " + decls.join(", ") + ";"];
      }
      case "unset":
        return [pad + "unset(" + stmt.targets.map((t) => this.formatExpr(t, level)).join(", ") + ");"];
      case "namespace": {
        if (stmt.body) {
          const lines = [pad + `namespace ${stmt.name}`, pad + "{"];
          lines.push(...this.formatBlock(stmt.body, level + 1));
          lines.push(pad + "}");
          return lines;
        }
        return [pad + `namespace ${stmt.name};`];
      }
      case "use_import": {
        const parts = stmt.aliases.map((a) => {
          const base = a.path.split("\\").pop();
          return a.alias === base ? a.path : `${a.path} as ${a.alias}`;
        });
        return [pad + "use " + parts.join(", ") + ";"];
      }
      case "label":
        return [pad + stmt.label + ":"];
      case "goto":
        return [pad + "goto " + stmt.label + ";"];
      default:
        return [pad + `/* ${stmt.kind} */`];
    }
  }
  formatClassLike(header, members, level) {
    const pad = this.pad(level);
    const lines = [pad + header, pad + "{"];
    members.forEach((member, idx) => {
      if (idx > 0) lines.push("");
      lines.push(...this.formatMember(member, level + 1));
    });
    lines.push(pad + "}");
    return lines;
  }
  formatMember(member, level) {
    const pad = this.pad(level);
    switch (member.kind) {
      case "trait_use": {
        if (member.adaptations.length === 0) {
          return [pad + "use " + member.traits.join(", ") + ";"];
        }
        const lines = [pad + "use " + member.traits.join(", ") + " {"];
        for (const adaptation of member.adaptations) {
          if (adaptation.kind === "insteadof") {
            lines.push(this.pad(level + 1) +
              `${adaptation.trait}::${adaptation.method} insteadof ${adaptation.others.join(", ")};`);
          } else {
            const traitPart = adaptation.trait ? `${adaptation.trait}::` : "";
            const vis = adaptation.visibility ? adaptation.visibility + " " : "";
            const alias = adaptation.alias || "";
            lines.push(this.pad(level + 1) + `${traitPart}${adaptation.method} as ${vis}${alias};`);
          }
        }
        lines.push(pad + "}");
        return lines;
      }
      case "class_const": {
        const consts = member.consts.map((c) =>
          `${c.name} = ${this.formatExpr(c.value, level)}`);
        return [pad + `${member.visibility} const ${consts.join(", ")};`];
      }
      case "property": {
        const mods = [member.visibility];
        if (member.static) mods.push("static");
        if (member.readonly) mods.push("readonly");
        if (member.type) mods.push(member.type);
        const props = member.props.map((p) =>
          "$" + p.name + (p.init ? " = " + this.formatExpr(p.init, level) : ""));
        return [pad + mods.join(" ") + " " + props.join(", ") + ";"];
      }
      case "method": {
        const mods = [];
        if (member.abstract) mods.push("abstract");
        if (member.final) mods.push("final");
        mods.push(member.visibility);
        if (member.static) mods.push("static");
        const params = this.formatParams(member.params, level);
        const returnType = member.returnType ? `: ${member.returnType}` : "";
        const ref = member.byRefReturn ? "&" : "";
        const header = `${mods.join(" ")} function ${ref}${member.name}(${params})${returnType}`;
        if (member.body === null) return [pad + header + ";"];
        return this.braceLines(header, member.body, level);
      }
      default:
        return [pad + `/* ${member.kind} */`];
    }
  }
  formatParams(params, level) {
    return params.map((param) => {
      const parts = [];
      if (param.modifiers && param.modifiers.length > 0) {
        parts.push(param.modifiers.join(" "));
      }
      if (param.type) parts.push(param.type);
      let name = "";
      if (param.byRef) name += "&";
      if (param.variadic) name += "...";
      name += "$" + param.name;
      parts.push(name);
      let text = parts.join(" ");
      if (param.defaultValue) {
        text += " = " + this.formatExpr(param.defaultValue, level);
      }
      return text;
    }).join(", ");
  }
  formatArgs(args, level) {
    return args.map((arg) => {
      let text = "";
      if (arg.spread) text += "...";
      if (arg.named) text += arg.named + ": ";
      text += this.formatExpr(arg.expr, level);
      return text;
    }).join(", ");
  }
  formatExpr(node, level = 0) {
    if (!node) return "";
    switch (node.kind) {
      case "number":
        return String(node.value);
      case "string":
        return quoteSingle(node.value);
      case "bool":
        return node.value ? "true" : "false";
      case "null":
        return "null";
      case "literal_key":
        return typeof node.value === "string" ? quoteSingle(node.value) : String(node.value);
      case "interp": {
        let out = '"';
        for (const part of node.parts) {
          if (part.kind === "lit") {
            out += part.value
              .replace(/\\/g, "\\\\")
              .replace(/"/g, '\\"')
              .replace(/\$/g, "\\$");
          } else {
            out += "{$" + stripLeadingDollar(this.formatExpr(part.expr, level)) + "}";
            if (!this.formatExpr(part.expr, level).startsWith("$")) {
              out = out.replace("{$", "{");
            }
          }
        }
        return out + '"';
      }
      case "backtick":
        return "`" + node.parts.map((p) =>
          p.kind === "lit" ? p.value : "{$" + stripLeadingDollar(this.formatExpr(p.expr, level)) + "}",
        ).join("") + "`";
      case "var":
        return "$".repeat(node.dollars || 1) + node.name;
      case "var_expr":
        return "${" + this.formatExpr(node.expr, level) + "}";
      case "const":
        return node.name;
      case "array": {
        if (node.items.length === 0) return "[]";
        const items = node.items.map((item) => {
          let text = "";
          if (item.spread) text += "...";
          if (item.key) {
            text += this.formatExpr(item.key, level) + " => ";
            if (item.byRef) text += "&";
            text += this.formatExpr(item.value, level);
          } else {
            if (item.byRef) text += "&";
            text += this.formatExpr(item.value, level);
          }
          return text;
        });
        return "[" + items.join(", ") + "]";
      }
      case "assign": {
        const ref = node.byRef ? "&" : "";
        return `${this.formatExpr(node.target, level)} ${node.op} ${ref}${this.formatExpr(node.value, level)}`;
      }
      case "binary":
        return `${this.formatExpr(node.left, level)} ${node.op} ${this.formatExpr(node.right, level)}`;
      case "unary":
        return node.op + this.formatExpr(node.expr, level);
      case "cast":
        return `(${node.castType}) ${this.formatExpr(node.expr, level)}`;
      case "ternary": {
        const thenPart = node.thenExpr ? this.formatExpr(node.thenExpr, level) : "";
        return `${this.formatExpr(node.cond, level)} ? ${thenPart} : ${this.formatExpr(node.elseExpr, level)}`;
      }
      case "coalesce":
        return `${this.formatExpr(node.left, level)} ?? ${this.formatExpr(node.right, level)}`;
      case "isset":
        return `isset(${node.args.map((a) => this.formatExpr(a, level)).join(", ")})`;
      case "empty":
        return `empty(${node.args.map((a) => this.formatExpr(a, level)).join(", ")})`;
      case "print_expr":
        return `print ${this.formatExpr(node.expr, level)}`;
      case "index": {
        const index = node.index ? this.formatExpr(node.index, level) : "";
        return `${this.formatExpr(node.target, level)}[${index}]`;
      }
      case "prop": {
        const name = node.dynamic
          ? "{$" + stripLeadingDollar(this.formatExpr(node.name, level)) + "}"
          : node.name;
        const op = node.nullsafe ? "?->" : "->";
        return `${this.formatExpr(node.target, level)}${op}${name}`;
      }
      case "method_call": {
        const name = node.dynamic
          ? "{$" + stripLeadingDollar(this.formatExpr(node.name, level)) + "}"
          : node.name;
        const op = node.nullsafe ? "?->" : "->";
        return `${this.formatExpr(node.target, level)}${op}${name}(${this.formatArgs(node.args, level)})`;
      }
      case "func_call":
        return `${node.name}(${this.formatArgs(node.args, level)})`;
      case "call":
        return `${this.formatExpr(node.callee, level)}(${this.formatArgs(node.args, level)})`;
      case "static_call": {
        const name = node.dynamic ? this.formatExpr(node.name, level) : node.name;
        return `${this.formatExpr(node.target, level)}::${name}(${this.formatArgs(node.args, level)})`;
      }
      case "static_prop":
        return `${this.formatExpr(node.target, level)}::$${node.name}`;
      case "class_const_access": {
        const name = node.dynamic ? this.formatExpr(node.name, level) : node.name;
        return `${this.formatExpr(node.target, level)}::${name}`;
      }
      case "new": {
        const classPart = node.classExpr.kind === "const"
          ? node.classExpr.name
          : this.formatExpr(node.classExpr, level);
        return `new ${classPart}(${this.formatArgs(node.args, level)})`;
      }
      case "new_dynamic":
        return `new ${this.formatExpr(node.classExpr, level)}(${this.formatArgs(node.args, level)})`;
      case "new_anon": {
        let header = `new class(${this.formatArgs(node.args, level)})`;
        if (node.parent) header += ` extends ${node.parent}`;
        if (node.interfaces.length > 0) header += ` implements ${node.interfaces.join(", ")}`;
        const memberLines = node.members.flatMap((m) => this.formatMember(m, level + 1));
        return header + " {\n" + memberLines.join("\n") + "\n" + this.pad(level) + "}";
      }
      case "clone":
        return `clone ${this.formatExpr(node.expr, level)}`;
      case "instanceof": {
        const classPart = node.classExpr.kind === "const"
          ? node.classExpr.name
          : this.formatExpr(node.classExpr, level);
        return `${this.formatExpr(node.expr, level)} instanceof ${classPart}`;
      }
      case "closure": {
        const params = this.formatParams(node.params, level);
        const usePart = node.useVars.length > 0
          ? ` use (${node.useVars.map((u) => (u.byRef ? "&" : "") + "$" + u.name).join(", ")})`
          : "";
        const returnType = node.returnType ? `: ${node.returnType}` : "";
        const staticPart = node.isStatic ? "static " : "";
        const bodyLines = this.formatBlock(node.body, level + 1);
        return `${staticPart}function (${params})${usePart}${returnType} {\n${bodyLines.join("\n")}\n${this.pad(level)}}`;
      }
      case "arrow": {
        const params = this.formatParams(node.params, level);
        const returnType = node.returnType ? `: ${node.returnType}` : "";
        const staticPart = node.isStatic ? "static " : "";
        return `${staticPart}fn(${params})${returnType} => ${this.formatExpr(node.expr, level)}`;
      }
      case "match": {
        const arms = node.arms.map((arm) => {
          const conds = arm.conds === null
            ? "default"
            : arm.conds.map((c) => this.formatExpr(c, level)).join(", ");
          return this.pad(level + 1) + `${conds} => ${this.formatExpr(arm.value, level)},`;
        });
        return `match (${this.formatExpr(node.subject, level)}) {\n${arms.join("\n")}\n${this.pad(level)}}`;
      }
      case "yield": {
        if (node.key) {
          return `yield ${this.formatExpr(node.key, level)} => ${this.formatExpr(node.value, level)}`;
        }
        if (node.value) return `yield ${this.formatExpr(node.value, level)}`;
        return "yield";
      }
      case "yield_from":
        return `yield from ${this.formatExpr(node.expr, level)}`;
      case "throw_expr":
        return `throw ${this.formatExpr(node.expr, level)}`;
      case "eval":
        return `eval(${this.formatExpr(node.expr, level)})`;
      case "include":
        return `${node.mode} ${this.formatExpr(node.expr, level)}`;
      case "pre_incdec":
        return node.op + this.formatExpr(node.expr, level);
      case "post_incdec":
        return this.formatExpr(node.expr, level) + node.op;
      default:
        return `/* ${node.kind} */`;
    }
  }
}
function quoteSingle(text) {
  return "'" + String(text).replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
}
function stripLeadingDollar(text) {
  return text.startsWith("$") ? text.slice(1) : text;
}
export function formatPhp(source, options = {}) {
  return new Formatter(options).format(source);
}
export function checkFormatting(source, options = {}) {
  const formatted = formatPhp(source, options);
  const reformatted = formatPhp(formatted, options);
  return {
    formatted,
    stable: formatted === reformatted,
    changed: formatted !== String(source),
  };
}
