import { escapeHtml } from "./utils.mjs";
export const DEFAULT_FILTERS = {
  upper: (value) => String(value ?? "").toUpperCase(),
  lower: (value) => String(value ?? "").toLowerCase(),
  capitalize: (value) => {
    const text = String(value ?? "");
    return text ? text[0].toUpperCase() + text.slice(1) : text;
  },
  title: (value) => String(value ?? "").replace(/\b\w/g, (letter) => letter.toUpperCase()),
  trim: (value) => String(value ?? "").trim(),
  length: (value) => (value === null || value === undefined ? 0 : value.length ?? String(value).length),
  reverse: (value) => (Array.isArray(value) ? [...value].reverse() : String(value ?? "").split("").reverse().join("")),
  join: (value, separator = ", ") => (Array.isArray(value) ? value.join(separator) : String(value ?? "")),
  default: (value, fallback = "") => (value === null || value === undefined || value === "" ? fallback : value),
  json: (value) => JSON.stringify(value ?? null),
  escape: (value) => escapeHtml(value),
  raw: (value) => String(value ?? ""),
  urlencode: (value) => encodeURIComponent(String(value ?? "")),
  round: (value, digits = 0) => Number(Number(value || 0).toFixed(Number(digits))),
  number: (value, digits = 2) => Number(value || 0).toFixed(Number(digits)),
  pluralize: (value, singular = "", plural = "s") => (Number(value) === 1 ? singular : plural),
  first: (value) => (Array.isArray(value) || typeof value === "string" ? value[0] : value),
  last: (value) => (Array.isArray(value) || typeof value === "string" ? value[value.length - 1] : value),
  keys: (value) => (value && typeof value === "object" ? Object.keys(value) : []),
  values: (value) => (value && typeof value === "object" ? Object.values(value) : []),
  date: (value) => {
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
  },
  truncate: (value, length = 80, suffix = "...") => {
    const text = String(value ?? "");
    const max = Number(length);
    return text.length > max ? text.slice(0, max) + suffix : text;
  },
};
function splitFilterArgs(text) {
  const parts = [];
  let current = "";
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      current += char;
      if (char === quote && text[i - 1] !== "\\") quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === "|") {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim() || parts.length) parts.push(current.trim());
  return parts;
}
function parseLiteral(token, context) {
  const text = String(token).trim();
  if (text === "true") return true;
  if (text === "false") return false;
  if (text === "null") return null;
  if (text === "undefined") return undefined;
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return Number(text);
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1).replace(/\\n/g, "\n").replace(/\\t/g, "\t");
  }
  return resolvePath(text, context);
}
function parseCallArgs(text) {
  const args = [];
  let current = "";
  let quote = null;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      current += char;
      if (char === quote && text[i - 1] !== "\\") quote = null;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    if (char === "(" || char === "[") depth++;
    if (char === ")" || char === "]") depth--;
    if (char === "," && depth === 0) {
      args.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) args.push(current.trim());
  return args;
}
export function resolvePath(path, context) {
  const text = String(path || "").trim();
  if (!text) return undefined;
  if (text === "this" || text === ".") return context.current;
  if (text.startsWith("@")) {
    return context.meta ? context.meta[text.slice(1)] : undefined;
  }
  if (text.startsWith("../")) {
    const parent = context.parent || { current: context.root, root: context.root, meta: {} };
    return resolvePath(text.slice(3), parent);
  }
  const parts = text.split(".");
  let value;
  let startIndex = 0;
  if (parts[0] === "this") {
    value = context.current;
    startIndex = 1;
  } else if (context.current && typeof context.current === "object" && parts[0] in context.current) {
    value = context.current;
  } else if (context.root && typeof context.root === "object" && parts[0] in context.root) {
    value = context.root;
  } else if (context.locals && parts[0] in context.locals) {
    value = context.locals;
  } else {
    return undefined;
  }
  for (let i = startIndex; i < parts.length; i++) {
    if (value === null || value === undefined) return undefined;
    value = value[parts[i]];
  }
  return value;
}
export function evaluateExpression(expression, context, engine) {
  const parts = splitFilterArgs(String(expression || "").trim());
  if (!parts.length) return undefined;
  let value = parseLiteral(parts[0], context);
  for (const filterPart of parts.slice(1)) {
    const match = filterPart.match(/^([A-Za-z0-9_]+)(?:\((.*)\))?$/s);
    if (!match) throw new Error(`Invalid template filter: ${filterPart}`);
    const name = match[1];
    const filter = engine.filters[name];
    if (!filter) throw new Error(`Unknown template filter: ${name}`);
    const args = match[2] === undefined || match[2].trim() === ""
      ? []
      : parseCallArgs(match[2]).map((arg) => parseLiteral(arg, context));
    value = filter(value, ...args);
  }
  return value;
}
export function evaluateCondition(expression, context, engine) {
  const text = String(expression || "").trim();
  if (text.startsWith("!")) return !evaluateCondition(text.slice(1), context, engine);
  const orParts = text.split(/\s+\|\|\s+/);
  if (orParts.length > 1) return orParts.some((part) => evaluateCondition(part, context, engine));
  const andParts = text.split(/\s+&&\s+/);
  if (andParts.length > 1) return andParts.every((part) => evaluateCondition(part, context, engine));
  const comparison = text.match(/^(.+?)\s*(===|!==|==|!=|>=|<=|>|<)\s*(.+)$/);
  if (comparison) {
    const left = evaluateExpression(comparison[1], context, engine);
    const right = evaluateExpression(comparison[3], context, engine);
    switch (comparison[2]) {
      case "===": return left === right;
      case "!==": return left !== right;
      case "==": return left == right;
      case "!=": return left != right;
      case ">": return left > right;
      case "<": return left < right;
      case ">=": return left >= right;
      case "<=": return left <= right;
      default: return false;
    }
  }
  const value = evaluateExpression(text, context, engine);
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(value);
}
export function tokenizeTemplate(template) {
  const source = String(template ?? "");
  const tokens = [];
  const pattern = /\{\{\{([\s\S]*?)\}\}\}|\{\{([\s\S]*?)\}\}/g;
  let cursor = 0;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    if (match.index > cursor) tokens.push({ type: "text", value: source.slice(cursor, match.index) });
    if (match[1] !== undefined) {
      tokens.push({ type: "raw", value: match[1].trim() });
    } else {
      const inner = match[2].trim();
      if (inner.startsWith("!")) tokens.push({ type: "comment", value: inner.slice(1).trim() });
      else if (inner.startsWith("#")) tokens.push({ type: "open", value: inner.slice(1).trim() });
      else if (inner.startsWith("/")) tokens.push({ type: "close", value: inner.slice(1).trim() });
      else if (inner === "else") tokens.push({ type: "else", value: "else" });
      else if (inner.startsWith(">")) tokens.push({ type: "partial", value: inner.slice(1).trim() });
      else tokens.push({ type: "variable", value: inner });
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < source.length) tokens.push({ type: "text", value: source.slice(cursor) });
  return tokens;
}
export function parseTemplate(template) {
  const tokens = tokenizeTemplate(template);
  const root = { type: "root", children: [] };
  const stack = [{ node: root, branch: "children" }];
  const currentChildren = () => {
    const top = stack[stack.length - 1];
    return top.node[top.branch];
  };
  for (const token of tokens) {
    if (token.type === "open") {
      const space = token.value.indexOf(" ");
      const name = space === -1 ? token.value : token.value.slice(0, space);
      const expression = space === -1 ? "" : token.value.slice(space + 1).trim();
      const node = {
        type: "block",
        name,
        expression,
        children: [],
        elseChildren: [],
      };
      currentChildren().push(node);
      stack.push({ node, branch: "children" });
      continue;
    }
    if (token.type === "else") {
      const top = stack[stack.length - 1];
      if (!top || top.node.type !== "block") throw new Error("Unexpected {{else}} in template");
      top.branch = "elseChildren";
      continue;
    }
    if (token.type === "close") {
      const top = stack.pop();
      if (!top || top.node.type !== "block" || top.node.name !== token.value) {
        throw new Error(`Mismatched template closing tag: ${token.value}`);
      }
      continue;
    }
    currentChildren().push(token);
  }
  if (stack.length !== 1) {
    throw new Error(`Unclosed template block: ${stack[stack.length - 1].node.name}`);
  }
  return root;
}
export class TemplateEngine {
  constructor(options = {}) {
    this.filters = { ...DEFAULT_FILTERS, ...(options.filters || {}) };
    this.partials = { ...(options.partials || {}) };
    this.helpers = { ...(options.helpers || {}) };
    this.cache = new Map();
    this.autoescape = options.autoescape ?? true;
  }
  registerFilter(name, fn) {
    this.filters[name] = fn;
    return this;
  }
  registerPartial(name, template) {
    this.partials[name] = template;
    return this;
  }
  registerHelper(name, fn) {
    this.helpers[name] = fn;
    return this;
  }
  compile(template) {
    const key = String(template);
    if (!this.cache.has(key)) this.cache.set(key, parseTemplate(key));
    const ast = this.cache.get(key);
    return (data = {}, options = {}) => this.renderAst(ast, data, options);
  }
  render(template, data = {}, options = {}) {
    return this.compile(template)(data, options);
  }
  renderAst(ast, data, options = {}) {
    const context = {
      current: data,
      root: data,
      parent: null,
      meta: {},
      locals: options.locals || {},
    };
    return this.renderNodes(ast.children, context, options);
  }
  renderNodes(nodes, context, options = {}) {
    let out = "";
    for (const node of nodes) out += this.renderNode(node, context, options);
    return out;
  }
  renderNode(node, context, options = {}) {
    if (node.type === "text") return node.value;
    if (node.type === "comment") return "";
    if (node.type === "raw") {
      const value = evaluateExpression(node.value, context, this);
      return value === null || value === undefined ? "" : String(value);
    }
    if (node.type === "variable") {
      const helperMatch = node.value.match(/^([A-Za-z0-9_]+)\s+(.+)$/s);
      if (helperMatch && this.helpers[helperMatch[1]]) {
        const args = parseCallArgs(helperMatch[2].replace(/\s+/g, ",")).map((arg) => parseLiteral(arg, context));
        const value = this.helpers[helperMatch[1]](...args, context);
        return this.autoescape ? escapeHtml(value ?? "") : String(value ?? "");
      }
      const value = evaluateExpression(node.value, context, this);
      const text = value === null || value === undefined ? "" : String(value);
      return this.autoescape ? escapeHtml(text) : text;
    }
    if (node.type === "partial") {
      const space = node.value.indexOf(" ");
      const name = space === -1 ? node.value : node.value.slice(0, space);
      const expression = space === -1 ? "" : node.value.slice(space + 1).trim();
      const partial = this.partials[name];
      if (partial === undefined) throw new Error(`Unknown template partial: ${name}`);
      const data = expression ? evaluateExpression(expression, context, this) : context.current;
      return this.render(partial, data, options);
    }
    if (node.type === "block") return this.renderBlock(node, context, options);
    return "";
  }
  renderBlock(node, context, options = {}) {
    if (node.name === "if") {
      const branch = evaluateCondition(node.expression, context, this) ? node.children : node.elseChildren;
      return this.renderNodes(branch, context, options);
    }
    if (node.name === "unless") {
      const branch = !evaluateCondition(node.expression, context, this) ? node.children : node.elseChildren;
      return this.renderNodes(branch, context, options);
    }
    if (node.name === "each") {
      const value = evaluateExpression(node.expression, context, this);
      if (!value || (Array.isArray(value) && value.length === 0)) {
        return this.renderNodes(node.elseChildren, context, options);
      }
      let out = "";
      if (Array.isArray(value)) {
        value.forEach((item, index) => {
          const child = {
            current: item,
            root: context.root,
            parent: context,
            locals: context.locals,
            meta: {
              index,
              first: index === 0,
              last: index === value.length - 1,
              length: value.length,
            },
          };
          out += this.renderNodes(node.children, child, options);
        });
        return out;
      }
      if (typeof value === "object") {
        const entries = Object.entries(value);
        entries.forEach(([key, item], index) => {
          const child = {
            current: item,
            root: context.root,
            parent: context,
            locals: context.locals,
            meta: { key, index, first: index === 0, last: index === entries.length - 1 },
          };
          out += this.renderNodes(node.children, child, options);
        });
        return out;
      }
      return this.renderNodes(node.elseChildren, context, options);
    }
    if (node.name === "with") {
      const value = evaluateExpression(node.expression, context, this);
      if (!value) return this.renderNodes(node.elseChildren, context, options);
      const child = {
        current: value,
        root: context.root,
        parent: context,
        locals: context.locals,
        meta: context.meta,
      };
      return this.renderNodes(node.children, child, options);
    }
    if (this.helpers[node.name]) {
      const value = evaluateExpression(node.expression, context, this);
      const inner = this.renderNodes(node.children, context, options);
      return String(this.helpers[node.name](value, inner, context) ?? "");
    }
    throw new Error(`Unknown template block: ${node.name}`);
  }
}
export function createTemplateEngine(options = {}) {
  return new TemplateEngine(options);
}
export function renderTemplate(template, data = {}, options = {}) {
  const engine = options.engine || new TemplateEngine(options);
  return engine.render(template, data, options);
}
export function templateMiddleware(options = {}) {
  const engine = options.engine || new TemplateEngine(options);
  const views = options.views || {};
  return async function templateMiddlewareFn(ctx, next) {
    ctx.render = (templateOrName, data = {}) => {
      const template = views[templateOrName] ?? templateOrName;
      const html = engine.render(template, { ...ctx.state, ...data });
      ctx.res.html(html);
      return html;
    };
    ctx.templateEngine = engine;
    await next();
  };
}
