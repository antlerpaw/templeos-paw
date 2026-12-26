import { parseSource } from "./parser.mjs";
import { analyze, cyclomaticComplexity, nestingDepth } from "./analysis.mjs";
import { walk, functionNodes } from "./ast.mjs";
export const RULES = {
  "unused-var": { severity: "warning", description: "variable declared but never read" },
  "unused-param": { severity: "warning", description: "parameter never read" },
  "unused-import": { severity: "warning", description: "imported name never read" },
  shadowing: { severity: "warning", description: "declaration shadows an outer declaration" },
  "naming-var": { severity: "warning", description: "variables use camelCase" },
  "naming-const": { severity: "warning", description: "constants use UPPER_SNAKE_CASE" },
  "naming-fn": { severity: "warning", description: "functions use camelCase" },
  "naming-type": { severity: "warning", description: "structs and enums use PascalCase" },
  complexity: { severity: "warning", description: "cyclomatic complexity too high" },
  "nesting-depth": { severity: "warning", description: "nesting too deep" },
  "fn-length": { severity: "warning", description: "function body too long" },
  "param-count": { severity: "warning", description: "too many parameters" },
  unreachable: { severity: "error", description: "statement after return/break/continue/throw" },
  "undefined-var": { severity: "error", description: "reference to undeclared name" },
  "duplicate-decl": { severity: "error", description: "name declared twice in one scope" },
  "no-var": { severity: "warning", description: "use let or const instead of var" },
  "prefer-const": { severity: "hint", description: "let that is never reassigned" },
  "constant-condition": { severity: "warning", description: "condition is always true or false" },
  "empty-block": { severity: "hint", description: "empty block" },
  "magic-number": { severity: "hint", description: "numeric literal other than -1, 0, 1, 2" },
  "no-else-return": { severity: "hint", description: "else after return in then branch" },
  "await-in-loop": { severity: "warning", description: "await inside a loop body" },
  "self-assign": { severity: "error", description: "variable assigned to itself" },
  "duplicate-key": { severity: "error", description: "duplicate object key" },
  "empty-match": { severity: "warning", description: "match with no arms" },
  "missing-default": { severity: "hint", description: "match without wildcard arm" },
};
const CAMEL = /^[a-z_$][a-zA-Z0-9_$]*$/;
const PASCAL = /^[A-Z][a-zA-Z0-9]*$/;
const UPPER = /^[A-Z][A-Z0-9_]*$/;
export function defaultLintConfig() {
  const rules = {};
  for (const [name, rule] of Object.entries(RULES)) {
    rules[name] = rule.severity;
  }
  rules["magic-number"] = "off";
  rules["prefer-const"] = "hint";
  return {
    rules,
    options: {
      maxComplexity: 10,
      maxNesting: 4,
      maxFnLength: 60,
      maxParams: 5,
      allowedMagic: [-1, 0, 1, 2],
      ignoreUnusedPrefix: "_",
    },
  };
}
export function mergeLintConfig(base, override = {}) {
  const config = {
    rules: { ...base.rules },
    options: { ...base.options },
  };
  if (override.rules) {
    for (const [name, setting] of Object.entries(override.rules)) {
      if (setting === false) {
        config.rules[name] = "off";
      } else if (setting === true) {
        config.rules[name] = RULES[name] ? RULES[name].severity : "warning";
      } else {
        config.rules[name] = setting;
      }
    }
  }
  if (override.options) {
    Object.assign(config.options, override.options);
  }
  return config;
}
export function parseLintDirectives(comments) {
  const directives = [];
  for (const comment of comments) {
    const match = comment.text.match(/paw-lint-(disable-next-line|disable|enable)(?:\s+([a-z-]+))?/);
    if (match) {
      directives.push({
        action: match[1],
        rule: match[2] ?? null,
        line: comment.loc.line,
      });
    }
  }
  return directives;
}
function isSuppressed(diagnostic, directives) {
  let disabled = new Set();
  let disabledAll = false;
  for (const directive of directives) {
    if (directive.action === "disable-next-line") {
      if (diagnostic.loc && diagnostic.loc.line === directive.line + 1) {
        if (!directive.rule || directive.rule === diagnostic.rule) {
          return true;
        }
      }
      continue;
    }
    if (directive.line > (diagnostic.loc ? diagnostic.loc.line : 0)) {
      continue;
    }
    if (directive.action === "disable") {
      if (directive.rule) {
        disabled.add(directive.rule);
      } else {
        disabledAll = true;
      }
    }
    if (directive.action === "enable") {
      if (directive.rule) {
        disabled.delete(directive.rule);
      } else {
        disabledAll = false;
        disabled = new Set();
      }
    }
  }
  return disabledAll || disabled.has(diagnostic.rule);
}
export function lintSource(source, configOverride = {}) {
  const config = mergeLintConfig(defaultLintConfig(), configOverride);
  let parsed;
  try {
    parsed = parseSource(source);
  } catch (error) {
    return [
      {
        rule: "parse-error",
        severity: "error",
        message: error.message,
        loc: error.loc ?? null,
        source: "paw-lint",
      },
    ];
  }
  return lintProgram(parsed.program, parsed.comments, config);
}
export function lintProgram(program, comments = [], config = defaultLintConfig()) {
  const analysis = analyze(program);
  const diagnostics = [];
  const add = (rule, message, loc, fix = null) => {
    const severity = config.rules[rule];
    if (!severity || severity === "off") {
      return;
    }
    const diagnostic = {
      rule,
      severity,
      message,
      loc,
      source: "paw-lint",
    };
    if (fix) {
      diagnostic.fix = fix;
    }
    diagnostics.push(diagnostic);
  };
  checkDeclarations(analysis, config, add);
  checkReferences(analysis, add);
  checkFunctions(program, config, add);
  checkStatements(program, add);
  checkExpressions(program, config, add);
  const directives = parseLintDirectives(comments);
  const visible = diagnostics.filter((diagnostic) => !isSuppressed(diagnostic, directives));
  visible.sort((a, b) => {
    const lineA = a.loc ? a.loc.line : 0;
    const lineB = b.loc ? b.loc.line : 0;
    if (lineA !== lineB) {
      return lineA - lineB;
    }
    const colA = a.loc ? a.loc.col : 0;
    const colB = b.loc ? b.loc.col : 0;
    if (colA !== colB) {
      return colA - colB;
    }
    return a.rule.localeCompare(b.rule);
  });
  return visible;
}
function checkDeclarations(analysis, config, add) {
  const prefix = config.options.ignoreUnusedPrefix;
  for (const decl of analysis.declarations) {
    const reads = decl.references.filter((ref) => ref.access !== "write");
    const writes = decl.references.filter((ref) => ref.access !== "read");
    const ignored = prefix && decl.name.startsWith(prefix);
    if (!ignored && !decl.exported && reads.length === 0) {
      if (decl.kind === "param") {
        add("unused-param", `parameter '${decl.name}' is never read`, decl.nameLoc);
      } else if (decl.kind === "import") {
        add("unused-import", `import '${decl.name}' is never read`, decl.nameLoc);
      } else if (["let", "const", "var", "forVar", "pattern", "catch"].includes(decl.kind)) {
        add("unused-var", `variable '${decl.name}' is never read`, decl.nameLoc);
      } else if (decl.kind === "function" && decl.scope.kind !== "module") {
        add("unused-var", `function '${decl.name}' is never called`, decl.nameLoc);
      }
    }
    for (const again of decl.redeclarations) {
      add("duplicate-decl", `'${decl.name}' is already declared in this scope`, again.nameLoc);
    }
    if (decl.scope.parent) {
      const outer = decl.scope.parent.lookup(decl.name);
      if (outer && outer !== decl) {
        add("shadowing", `'${decl.name}' shadows a declaration from an outer scope`, decl.nameLoc);
      }
    }
    if (decl.kind === "var") {
      add("no-var", `use let or const instead of var for '${decl.name}'`, decl.nameLoc, {
        description: "replace var with let",
        loc: decl.node.loc,
        replacementKind: "let",
      });
    }
    if (decl.kind === "let" && decl.hasInit && writes.length === 0 && reads.length > 0) {
      add("prefer-const", `'${decl.name}' is never reassigned, use const`, decl.nameLoc);
    }
    checkNaming(decl, add);
  }
}
function checkNaming(decl, add) {
  if (decl.name === "_") {
    return;
  }
  if (decl.kind === "const") {
    if (!UPPER.test(decl.name) && !CAMEL.test(decl.name)) {
      add("naming-const", `constant '${decl.name}' should be UPPER_SNAKE_CASE or camelCase`, decl.nameLoc);
    }
    return;
  }
  if (decl.kind === "function") {
    if (!CAMEL.test(decl.name) && !PASCAL.test(decl.name)) {
      add("naming-fn", `function '${decl.name}' should be camelCase`, decl.nameLoc);
    }
    return;
  }
  if (decl.kind === "struct" || decl.kind === "enum" || decl.kind === "variant") {
    if (!PASCAL.test(decl.name)) {
      add("naming-type", `type '${decl.name}' should be PascalCase`, decl.nameLoc);
    }
    return;
  }
  if (["let", "var", "param", "forVar", "pattern", "import", "catch"].includes(decl.kind)) {
    if (!CAMEL.test(decl.name) && !UPPER.test(decl.name)) {
      add("naming-var", `variable '${decl.name}' should be camelCase`, decl.nameLoc);
    }
  }
}
function checkReferences(analysis, add) {
  for (const ref of analysis.undefinedReferences) {
    add("undefined-var", `'${ref.name}' is not declared`, ref.nameLoc);
  }
}
function checkFunctions(program, config, add) {
  for (const fn of functionNodes(program)) {
    const name = fn.name ?? "<anonymous>";
    const loc = fn.nameLoc ?? fn.loc;
    const complexity = cyclomaticComplexity(fn);
    if (complexity > config.options.maxComplexity) {
      add("complexity", `function '${name}' has complexity ${complexity} (max ${config.options.maxComplexity})`, loc);
    }
    const nesting = nestingDepth(fn.body);
    if (nesting > config.options.maxNesting) {
      add("nesting-depth", `function '${name}' nests ${nesting} levels deep (max ${config.options.maxNesting})`, loc);
    }
    if (fn.body.loc) {
      const length = fn.body.loc.endLine - fn.body.loc.line + 1;
      if (length > config.options.maxFnLength) {
        add("fn-length", `function '${name}' is ${length} lines long (max ${config.options.maxFnLength})`, loc);
      }
    }
    if (fn.params.length > config.options.maxParams) {
      add("param-count", `function '${name}' has ${fn.params.length} parameters (max ${config.options.maxParams})`, loc);
    }
  }
}
function checkStatements(program, add) {
  walk(program, (node) => {
    if (node.kind === "block" || node.kind === "program") {
      let terminated = null;
      for (const stmt of node.body) {
        if (terminated) {
          add("unreachable", `unreachable statement after ${terminated}`, stmt.loc);
        }
        if (["return", "break", "continue", "throw"].includes(stmt.kind)) {
          terminated = stmt.kind;
        }
      }
      if (node.kind === "block" && node.body.length === 0 && !node.implicit) {
        add("empty-block", "empty block", node.loc);
      }
    }
    if (node.kind === "if" || node.kind === "while" || node.kind === "doWhile") {
      if (node.cond && node.cond.kind === "literal" && typeof node.cond.value === "boolean") {
        add("constant-condition", `condition is always ${node.cond.value}`, node.cond.loc);
      }
    }
    if (node.kind === "if" && node.els) {
      const thenBody = node.then.body;
      const last = thenBody[thenBody.length - 1];
      if (last && last.kind === "return" && !node.els.elseIf) {
        add("no-else-return", "else is unnecessary after return", node.els.loc);
      }
    }
    if (node.kind === "match") {
      if (node.arms.length === 0) {
        add("empty-match", "match has no arms", node.loc);
      } else {
        const hasWildcard = node.arms.some((arm) => arm.pattern.type === "wildcard" || arm.pattern.type === "bind");
        if (!hasWildcard) {
          add("missing-default", "match has no wildcard arm", node.loc);
        }
      }
    }
  });
}
function checkExpressions(program, config, add) {
  const allowed = new Set(config.options.allowedMagic);
  walk(program, (node, parent) => {
    if (node.kind === "assign" && node.op === "=" && node.target.kind === "ident" && node.value.kind === "ident") {
      if (node.target.name === node.value.name) {
        add("self-assign", `'${node.target.name}' is assigned to itself`, node.loc);
      }
    }
    if (node.kind === "object") {
      const seen = new Set();
      for (const prop of node.props) {
        if (prop.spread) {
          continue;
        }
        if (seen.has(prop.key)) {
          add("duplicate-key", `duplicate object key '${prop.key}'`, prop.keyLoc);
        }
        seen.add(prop.key);
      }
    }
    if (node.kind === "literal" && typeof node.value === "number" && config.rules["magic-number"] !== "off") {
      const inDecl = parent && parent.kind === "decl";
      if (!allowed.has(node.value) && !inDecl) {
        add("magic-number", `magic number ${node.value}, give it a name`, node.loc);
      }
    }
  });
  checkAwaitInLoop(program, add);
}
function checkAwaitInLoop(program, add) {
  const visit = (node, loopDepth) => {
    if (!node || typeof node.kind !== "string") {
      return;
    }
    const isLoop = ["while", "doWhile", "for", "forIn", "loop"].includes(node.kind);
    const depth = isLoop ? loopDepth + 1 : loopDepth;
    if (node.kind === "unary" && node.op === "await" && loopDepth > 0) {
      add("await-in-loop", "await inside a loop runs sequentially", node.loc);
    }
    if (node.kind === "fnDecl" || node.kind === "fnExpr") {
      visit(node.body, 0);
      return;
    }
    for (const key of Object.keys(node)) {
      const value = node[key];
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item && typeof item === "object" && item.kind) {
            visit(item, depth);
          }
          if (item && item.init) {
            visit(item.init, depth);
          }
        }
      } else if (value && typeof value === "object" && value.kind) {
        visit(value, depth);
      }
    }
  };
  visit(program, 0);
}
export function applyFixes(source, diagnostics) {
  let result = source;
  const fixable = diagnostics.filter((diagnostic) => diagnostic.fix && diagnostic.fix.replacementKind);
  const edits = fixable
    .map((diagnostic) => ({
      offset: diagnostic.fix.loc.offset,
      length: 3,
      text: diagnostic.fix.replacementKind,
    }))
    .sort((a, b) => b.offset - a.offset);
  for (const edit of edits) {
    if (result.slice(edit.offset, edit.offset + edit.length) === "var") {
      result = result.slice(0, edit.offset) + edit.text + result.slice(edit.offset + edit.length);
    }
  }
  return {
    source: result,
    applied: edits.length,
  };
}
export function lintSummary(diagnostics) {
  const summary = {
    error: 0,
    warning: 0,
    hint: 0,
    information: 0,
    total: diagnostics.length,
    byRule: {},
  };
  for (const diagnostic of diagnostics) {
    if (summary[diagnostic.severity] !== undefined) {
      summary[diagnostic.severity] += 1;
    }
    summary.byRule[diagnostic.rule] = (summary.byRule[diagnostic.rule] ?? 0) + 1;
  }
  return summary;
}
export function formatDiagnostics(diagnostics, filename = "<input>") {
  return diagnostics
    .map((diagnostic) => {
      const loc = diagnostic.loc ? `${diagnostic.loc.line}:${diagnostic.loc.col}` : "1:1";
      return `${filename}:${loc} ${diagnostic.severity} ${diagnostic.message} (${diagnostic.rule})`;
    })
    .join("\n");
}
