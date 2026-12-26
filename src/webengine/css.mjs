import { parseSelectorList, serializeSelectorList } from "./selectors.mjs";
export class CSSSyntaxError extends SyntaxError {
  constructor(message, position) {
    super(`${message} at ${position}`);
    this.name = "CSSSyntaxError";
    this.position = position;
  }
}
export function stripCSSComments(input) {
  const s = String(input);
  let out = "";
  let i = 0;
  let quote = null;
  while (i < s.length) {
    const ch = s[i];
    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < s.length) {
        out += s[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === "/" && s[i + 1] === "*") {
      const end = s.indexOf("*/", i + 2);
      const stop = end < 0 ? s.length : end + 2;
      out += " ".repeat(stop - i);
      i = stop;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}
export function splitTopLevel(input, separator = ",") {
  const s = String(input);
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    else if (ch === separator && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts;
}
export function splitValueTokens(input) {
  const s = String(input).trim();
  const tokens = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length) break;
    if (s[i] === "," || s[i] === "/") {
      tokens.push(s[i]);
      i++;
      continue;
    }
    const start = i;
    let depth = 0;
    let quote = null;
    while (i < s.length) {
      const ch = s[i];
      if (quote) {
        if (ch === "\\") i++;
        else if (ch === quote) quote = null;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "(" || ch === "[") depth++;
      else if (ch === ")" || ch === "]") depth--;
      else if (depth === 0 && (/\s/.test(ch) || ch === ",")) break;
      else if (depth === 0 && ch === "/" && i > start) break;
      i++;
    }
    tokens.push(s.slice(start, i));
  }
  return tokens;
}
export class CSSDeclaration {
  constructor(property, value, important = false) {
    this.property = property;
    this.value = value;
    this.important = important;
  }
  toString() {
    return `${this.property}: ${this.value}${this.important ? " !important" : ""};`;
  }
}
export function parseDeclarations(input) {
  const s = stripCSSComments(input);
  const declarations = [];
  const chunks = splitTopLevel(s, ";");
  for (const chunk of chunks) {
    const text = chunk.trim();
    if (!text) continue;
    let depth = 0;
    let quote = null;
    let colon = -1;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quote) {
        if (ch === "\\") i++;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "(" || ch === "[") depth++;
      else if (ch === ")" || ch === "]") depth--;
      else if (ch === ":" && depth === 0) {
        colon = i;
        break;
      }
    }
    if (colon < 0) continue;
    let property = text.slice(0, colon).trim();
    if (!property.startsWith("--")) property = property.toLowerCase();
    if (!/^(--)?[A-Za-z_-][A-Za-z0-9_-]*$/.test(property)) continue;
    let value = text.slice(colon + 1).trim();
    let important = false;
    const imp = /!\s*important\s*$/i.exec(value);
    if (imp) {
      important = true;
      value = value.slice(0, imp.index).trim();
    }
    if (value === "") continue;
    declarations.push(new CSSDeclaration(property, value, important));
  }
  return declarations;
}
export class CSSStyleDeclaration {
  constructor(declarations = []) {
    this._map = new Map();
    for (const d of declarations) this.setProperty(d.property, d.value,
      d.important ? "important" : "");
  }
  get length() {
    return this._map.size;
  }
  item(index) {
    return [...this._map.keys()][index] ?? "";
  }
  getPropertyValue(property) {
    const key = property.startsWith("--") ? property : property.toLowerCase();
    return this._map.get(key)?.value ?? "";
  }
  getPropertyPriority(property) {
    const key = property.startsWith("--") ? property : property.toLowerCase();
    return this._map.get(key)?.important ? "important" : "";
  }
  setProperty(property, value, priority = "") {
    const key = property.startsWith("--") ? property :
      String(property).toLowerCase();
    if (value === null || value === "") {
      this._map.delete(key);
      return;
    }
    const important = priority === "important";
    const existing = this._map.get(key);
    if (existing?.important && !important) return;
    this._map.set(key, new CSSDeclaration(key, String(value).trim(), important));
  }
  removeProperty(property) {
    const key = property.startsWith("--") ? property : property.toLowerCase();
    const old = this.getPropertyValue(key);
    this._map.delete(key);
    return old;
  }
  get cssText() {
    return [...this._map.values()].map((d) => d.toString()).join(" ");
  }
  set cssText(text) {
    this._map.clear();
    for (const d of parseDeclarations(text)) {
      this.setProperty(d.property, d.value, d.important ? "important" : "");
    }
  }
  entries() {
    return [...this._map.values()];
  }
  [Symbol.iterator]() {
    return this._map.keys();
  }
}
export function parseMediaQuery(input) {
  const text = String(input).trim().toLowerCase();
  if (!text) return { modifier: null, type: "all", conditions: [], raw: input };
  const parts = text.split(/\s+and\s+/).map((p) => p.trim()).filter(Boolean);
  let modifier = null;
  let type = "all";
  const conditions = [];
  for (const part of parts) {
    if (part.startsWith("(")) {
      const inner = part.replace(/^\(|\)$/g, "").trim();
      const colon = inner.indexOf(":");
      if (colon >= 0) {
        conditions.push({ feature: inner.slice(0, colon).trim(),
          value: inner.slice(colon + 1).trim() });
      } else {
        conditions.push({ feature: inner, value: null });
      }
    } else {
      const words = part.split(/\s+/);
      for (const word of words) {
        if (word === "not" || word === "only") modifier = word;
        else type = word;
      }
    }
  }
  return { modifier, type, conditions, raw: input };
}
export function parseMediaQueryList(input) {
  return splitTopLevel(String(input)).map((q) => parseMediaQuery(q));
}
export function evaluateMediaQuery(query, env) {
  const typeMatches = query.type === "all" || query.type === env.type;
  let ok = typeMatches;
  if (ok) {
    for (const cond of query.conditions) {
      if (!evaluateMediaCondition(cond, env)) {
        ok = false;
        break;
      }
    }
  }
  return query.modifier === "not" ? !ok : ok;
}
function mediaLength(value, env) {
  const parsed = parseLength(value, { fontSize: 16, rootFontSize: 16,
    viewportWidth: env.width, viewportHeight: env.height });
  return parsed === null ? NaN : parsed;
}
export function evaluateMediaCondition(cond, env) {
  const { feature, value } = cond;
  if (feature === "width") return env.width === mediaLength(value, env);
  if (feature === "min-width") return env.width >= mediaLength(value, env);
  if (feature === "max-width") return env.width <= mediaLength(value, env);
  if (feature === "height") return env.height === mediaLength(value, env);
  if (feature === "min-height") return env.height >= mediaLength(value, env);
  if (feature === "max-height") return env.height <= mediaLength(value, env);
  if (feature === "orientation") {
    const actual = env.width >= env.height ? "landscape" : "portrait";
    return actual === value;
  }
  if (feature === "aspect-ratio" || feature === "min-aspect-ratio" ||
      feature === "max-aspect-ratio") {
    const [a, b] = String(value).split("/").map(Number);
    if (!a || !b) return false;
    const ratio = env.width / env.height;
    const wanted = a / b;
    if (feature === "aspect-ratio") return Math.abs(ratio - wanted) < 0.01;
    if (feature === "min-aspect-ratio") return ratio >= wanted;
    return ratio <= wanted;
  }
  if (feature === "prefers-color-scheme") {
    return (env.colorScheme || "light") === value;
  }
  if (feature === "prefers-reduced-motion") {
    return value === "reduce" ? Boolean(env.reducedMotion) :
      !env.reducedMotion;
  }
  if (feature === "hover") {
    const hover = env.hover ?? "hover";
    return value === null ? hover !== "none" : hover === value;
  }
  if (feature === "pointer") return (env.pointer || "fine") === value;
  if (feature === "resolution" || feature === "min-resolution" ||
      feature === "max-resolution") {
    const dppx = parseFloat(value) || 1;
    const actual = env.devicePixelRatio || 1;
    if (feature === "resolution") return actual === dppx;
    if (feature === "min-resolution") return actual >= dppx;
    return actual <= dppx;
  }
  if (feature === "color") return true;
  if (feature === "monochrome") return value === "0" || value === null ?
    true : false;
  return false;
}
export function evaluateMediaList(list, env) {
  const normalized = { type: "screen", width: 1024, height: 768, ...env };
  return list.some((q) => evaluateMediaQuery(q, normalized));
}
export class CSSRule {
  constructor(type) {
    this.type = type;
    this.parentRule = null;
    this.parentStyleSheet = null;
  }
}
export class CSSStyleRule extends CSSRule {
  constructor(selectorText, declarations, order) {
    super(1);
    this.selectorText = selectorText;
    this.selectors = parseSelectorList(selectorText);
    this.style = new CSSStyleDeclaration(declarations);
    this.order = order;
  }
  get cssText() {
    return `${serializeSelectorList(this.selectors)} { ${this.style.cssText} }`;
  }
}
export class CSSMediaRule extends CSSRule {
  constructor(conditionText, rules) {
    super(4);
    this.conditionText = conditionText;
    this.media = parseMediaQueryList(conditionText);
    this.cssRules = rules;
    for (const rule of rules) rule.parentRule = this;
  }
  get cssText() {
    const inner = this.cssRules.map((r) => r.cssText).join("\n");
    return `@media ${this.conditionText} {\n${inner}\n}`;
  }
}
export class CSSSupportsRule extends CSSRule {
  constructor(conditionText, rules) {
    super(12);
    this.conditionText = conditionText;
    this.cssRules = rules;
    for (const rule of rules) rule.parentRule = this;
  }
  get cssText() {
    const inner = this.cssRules.map((r) => r.cssText).join("\n");
    return `@supports ${this.conditionText} {\n${inner}\n}`;
  }
}
export class CSSKeyframesRule extends CSSRule {
  constructor(name, frames) {
    super(7);
    this.name = name;
    this.cssRules = frames;
  }
  get cssText() {
    const inner = this.cssRules.map((f) =>
      `${f.keyText} { ${f.style.cssText} }`).join("\n");
    return `@keyframes ${this.name} {\n${inner}\n}`;
  }
}
export class CSSFontFaceRule extends CSSRule {
  constructor(declarations) {
    super(5);
    this.style = new CSSStyleDeclaration(declarations);
  }
  get cssText() {
    return `@font-face { ${this.style.cssText} }`;
  }
}
export class CSSImportRule extends CSSRule {
  constructor(href, mediaText) {
    super(3);
    this.href = href;
    this.mediaText = mediaText;
    this.media = mediaText ? parseMediaQueryList(mediaText) : [];
  }
  get cssText() {
    return `@import url(${JSON.stringify(this.href)})` +
      (this.mediaText ? ` ${this.mediaText}` : "") + ";";
  }
}
export class CSSPageRule extends CSSRule {
  constructor(selectorText, declarations) {
    super(6);
    this.selectorText = selectorText;
    this.style = new CSSStyleDeclaration(declarations);
  }
  get cssText() {
    return `@page ${this.selectorText} { ${this.style.cssText} }`;
  }
}
export class CSSLayerRule extends CSSRule {
  constructor(name, rules) {
    super(13);
    this.name = name;
    this.cssRules = rules;
    for (const rule of rules) rule.parentRule = this;
  }
  get cssText() {
    const inner = this.cssRules.map((r) => r.cssText).join("\n");
    return `@layer ${this.name} {\n${inner}\n}`;
  }
}
export class CSSStyleSheet {
  constructor(rules = [], href = null) {
    this.cssRules = rules;
    this.href = href;
    this.disabled = false;
    this.ownerNode = null;
    for (const rule of rules) rule.parentStyleSheet = this;
  }
  get rules() {
    return this.cssRules;
  }
  insertRule(text, index = this.cssRules.length) {
    const sheet = parseStyleSheet(text);
    if (!sheet.cssRules.length) throw new CSSSyntaxError("empty rule", 0);
    const rule = sheet.cssRules[0];
    rule.parentStyleSheet = this;
    this.cssRules.splice(index, 0, rule);
    return index;
  }
  deleteRule(index) {
    if (index < 0 || index >= this.cssRules.length) {
      throw new RangeError("index out of range");
    }
    this.cssRules.splice(index, 1);
  }
  replaceSync(text) {
    const sheet = parseStyleSheet(text, this.href);
    this.cssRules = sheet.cssRules;
    for (const rule of this.cssRules) rule.parentStyleSheet = this;
  }
  toString() {
    return this.cssRules.map((r) => r.cssText).join("\n");
  }
}
let ruleOrder = 0;
class StylesheetParser {
  constructor(input) {
    this.s = stripCSSComments(input);
    this.i = 0;
    this.errors = [];
  }
  get eof() {
    return this.i >= this.s.length;
  }
  skipWs() {
    while (!this.eof && /[ \t\n\r\f]/.test(this.s[this.i])) this.i++;
  }
  readPrelude() {
    const start = this.i;
    let depth = 0;
    let quote = null;
    while (!this.eof) {
      const ch = this.s[this.i];
      if (quote) {
        if (ch === "\\") this.i++;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "(" || ch === "[") {
        depth++;
      } else if (ch === ")" || ch === "]") {
        depth--;
      } else if (depth === 0 && (ch === "{" || ch === ";" || ch === "}")) {
        break;
      }
      this.i++;
    }
    return this.s.slice(start, this.i).trim();
  }
  readBlock() {
    if (this.s[this.i] !== "{") return "";
    this.i++;
    const start = this.i;
    let depth = 1;
    let quote = null;
    while (!this.eof) {
      const ch = this.s[this.i];
      if (quote) {
        if (ch === "\\") this.i++;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          const body = this.s.slice(start, this.i);
          this.i++;
          return body;
        }
      }
      this.i++;
    }
    this.errors.push("unclosed block");
    return this.s.slice(start);
  }
  parseRules(endAtBrace = false) {
    const rules = [];
    while (true) {
      this.skipWs();
      if (this.eof) break;
      if (this.s[this.i] === "}") {
        if (endAtBrace) break;
        this.i++;
        continue;
      }
      if (this.s.startsWith("<!--", this.i)) {
        this.i += 4;
        continue;
      }
      if (this.s.startsWith("-->", this.i)) {
        this.i += 3;
        continue;
      }
      const prelude = this.readPrelude();
      if (this.eof) {
        if (prelude) this.errors.push(`dangling prelude ${prelude}`);
        break;
      }
      const terminator = this.s[this.i];
      if (terminator === ";") {
        this.i++;
        const rule = this.makeStatementRule(prelude);
        if (rule) rules.push(rule);
        continue;
      }
      if (terminator === "}") {
        if (prelude) this.errors.push(`dangling ${prelude}`);
        continue;
      }
      const body = this.readBlock();
      const rule = this.makeBlockRule(prelude, body);
      if (rule) {
        if (Array.isArray(rule)) rules.push(...rule);
        else rules.push(rule);
      }
    }
    return rules;
  }
  makeStatementRule(prelude) {
    const m = /^@([A-Za-z-]+)\s*([\s\S]*)$/.exec(prelude);
    if (!m) return null;
    const name = m[1].toLowerCase();
    const rest = m[2].trim();
    if (name === "import") {
      const urlMatch = /^url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\)\s*([\s\S]*)$/
        .exec(rest) || /^(?:"([^"]*)"|'([^']*)')\s*([\s\S]*)$/.exec(rest);
      if (!urlMatch) return null;
      const href = (urlMatch[1] ?? urlMatch[2] ?? urlMatch[3] ?? "").trim();
      const media = (urlMatch[4] ?? "").trim();
      return new CSSImportRule(href, media);
    }
    if (name === "charset" || name === "namespace") return null;
    if (name === "layer") {
      return splitTopLevel(rest).map((n) => new CSSLayerRule(n.trim(), []));
    }
    return null;
  }
  makeBlockRule(prelude, body) {
    const at = /^@([A-Za-z-]+)\s*([\s\S]*)$/.exec(prelude);
    if (at) {
      const name = at[1].toLowerCase();
      const rest = at[2].trim();
      if (name === "media") {
        const inner = new StylesheetParser(body).parseRules();
        return new CSSMediaRule(rest, inner);
      }
      if (name === "supports") {
        const inner = new StylesheetParser(body).parseRules();
        return new CSSSupportsRule(rest, inner);
      }
      if (name === "layer") {
        const inner = new StylesheetParser(body).parseRules();
        return new CSSLayerRule(rest, inner);
      }
      if (name === "font-face") return new CSSFontFaceRule(parseDeclarations(body));
      if (name === "page") return new CSSPageRule(rest, parseDeclarations(body));
      if (name === "keyframes" || name.endsWith("-keyframes")) {
        const frames = [];
        const sub = new StylesheetParser(body);
        while (true) {
          sub.skipWs();
          if (sub.eof) break;
          const keyText = sub.readPrelude();
          if (sub.s[sub.i] !== "{") break;
          const frameBody = sub.readBlock();
          const offsets = splitTopLevel(keyText).map((k) => {
            const t = k.trim().toLowerCase();
            if (t === "from") return 0;
            if (t === "to") return 1;
            return parseFloat(t) / 100;
          });
          frames.push({ keyText: keyText.trim(), offsets,
            style: new CSSStyleDeclaration(parseDeclarations(frameBody)) });
        }
        return new CSSKeyframesRule(rest, frames);
      }
      if (name === "container") {
        const inner = new StylesheetParser(body).parseRules();
        const rule = new CSSMediaRule("all", inner);
        rule.type = 14;
        rule.conditionText = rest;
        return rule;
      }
      this.errors.push(`unknown at-rule @${name}`);
      return null;
    }
    if (!prelude) return null;
    try {
      return new CSSStyleRule(prelude, parseDeclarations(body), ruleOrder++);
    } catch (err) {
      this.errors.push(`bad selector ${prelude}: ${err.message}`);
      return null;
    }
  }
}
export function parseStyleSheet(input, href = null) {
  const parser = new StylesheetParser(input);
  const rules = parser.parseRules();
  const sheet = new CSSStyleSheet(rules, href);
  sheet.errors = parser.errors;
  return sheet;
}
export function flattenRules(rules, env, layerOrder = []) {
  const out = [];
  const walk = (list, mediaOk, layer) => {
    for (const rule of list) {
      if (rule instanceof CSSStyleRule) {
        if (mediaOk) out.push({ rule, layer });
      } else if (rule instanceof CSSMediaRule) {
        walk(rule.cssRules,
          mediaOk && evaluateMediaList(rule.media, env), layer);
      } else if (rule instanceof CSSSupportsRule) {
        walk(rule.cssRules,
          mediaOk && evaluateSupports(rule.conditionText), layer);
      } else if (rule instanceof CSSLayerRule) {
        if (rule.name && !layerOrder.includes(rule.name)) {
          layerOrder.push(rule.name);
        }
        walk(rule.cssRules, mediaOk, rule.name || layer);
      }
    }
  };
  walk(rules, true, null);
  return out;
}
export function evaluateSupports(condition) {
  const text = String(condition).trim();
  const not = /^not\s+/.test(text);
  const body = not ? text.replace(/^not\s+/, "") : text;
  const parts = splitSupports(body);
  let result;
  if (parts.op === "and") result = parts.items.every(evaluateSupports);
  else if (parts.op === "or") result = parts.items.some(evaluateSupports);
  else {
    const m = /^\(\s*(--)?([A-Za-z-]+)\s*:\s*([\s\S]+)\)$/.exec(body);
    if (m) {
      result = KNOWN_PROPERTIES.has(m[2].toLowerCase()) || Boolean(m[1]);
    } else if (/^selector\(/.test(body)) {
      try {
        parseSelectorList(body.slice(9, -1));
        result = true;
      } catch {
        result = false;
      }
    } else {
      result = false;
    }
  }
  return not ? !result : result;
}
function splitSupports(text) {
  for (const op of ["and", "or"]) {
    const parts = [];
    let depth = 0;
    let start = 0;
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (depth === 0 && text.startsWith(` ${op} `, i)) {
        parts.push(text.slice(start, i));
        i += op.length + 2;
        start = i;
        continue;
      }
      i++;
    }
    if (parts.length) {
      parts.push(text.slice(start));
      return { op, items: parts.map((p) => p.trim()) };
    }
  }
  return { op: null, items: [text] };
}
export const KNOWN_PROPERTIES = new Set([
  "display", "position", "width", "height", "min-width", "max-width",
  "min-height", "max-height", "margin", "margin-top", "margin-right",
  "margin-bottom", "margin-left", "padding", "padding-top", "padding-right",
  "padding-bottom", "padding-left", "border", "border-width", "border-style",
  "border-color", "border-radius", "color", "background", "background-color",
  "font", "font-size", "font-family", "font-weight", "font-style",
  "line-height", "text-align", "text-decoration", "letter-spacing",
  "word-spacing", "white-space", "vertical-align", "visibility", "opacity",
  "overflow", "overflow-x", "overflow-y", "flex", "flex-direction",
  "flex-wrap", "justify-content", "align-items", "align-content",
  "align-self", "gap", "row-gap", "column-gap", "grid-template-columns",
  "grid-template-rows", "grid-column", "grid-row", "order", "flex-grow",
  "flex-shrink", "flex-basis", "top", "right", "bottom", "left", "z-index",
  "box-sizing", "float", "clear", "cursor", "pointer-events", "transform",
  "transition", "animation", "object-fit", "aspect-ratio", "inset",
  "list-style", "list-style-type", "text-transform", "text-indent",
  "text-shadow", "box-shadow", "outline", "resize", "user-select",
]);
export const NAMED_COLORS = {
  transparent: [0, 0, 0, 0], black: [0, 0, 0, 1], silver: [192, 192, 192, 1],
  gray: [128, 128, 128, 1], grey: [128, 128, 128, 1], white: [255, 255, 255, 1],
  maroon: [128, 0, 0, 1], red: [255, 0, 0, 1], purple: [128, 0, 128, 1],
  fuchsia: [255, 0, 255, 1], green: [0, 128, 0, 1], lime: [0, 255, 0, 1],
  olive: [128, 128, 0, 1], yellow: [255, 255, 0, 1], navy: [0, 0, 128, 1],
  blue: [0, 0, 255, 1], teal: [0, 128, 128, 1], aqua: [0, 255, 255, 1],
  orange: [255, 165, 0, 1], pink: [255, 192, 203, 1], brown: [165, 42, 42, 1],
  gold: [255, 215, 0, 1], coral: [255, 127, 80, 1], salmon: [250, 128, 114, 1],
  khaki: [240, 230, 140, 1], beige: [245, 245, 220, 1], ivory: [255, 255, 240, 1],
  lavender: [230, 230, 250, 1], violet: [238, 130, 238, 1],
  indigo: [75, 0, 130, 1], crimson: [220, 20, 60, 1],
  tomato: [255, 99, 71, 1], turquoise: [64, 224, 208, 1],
  skyblue: [135, 206, 235, 1], steelblue: [70, 130, 180, 1],
  seagreen: [46, 139, 87, 1], forestgreen: [34, 139, 34, 1],
  darkgreen: [0, 100, 0, 1], darkblue: [0, 0, 139, 1],
  darkred: [139, 0, 0, 1], darkgray: [169, 169, 169, 1],
  darkgrey: [169, 169, 169, 1], lightgray: [211, 211, 211, 1],
  lightgrey: [211, 211, 211, 1], lightblue: [173, 216, 230, 1],
  lightgreen: [144, 238, 144, 1], lightpink: [255, 182, 193, 1],
  hotpink: [255, 105, 180, 1], deeppink: [255, 20, 147, 1],
  mediumblue: [0, 0, 205, 1], royalblue: [65, 105, 225, 1],
  midnightblue: [25, 25, 112, 1], slategray: [112, 128, 144, 1],
  dimgray: [105, 105, 105, 1], gainsboro: [220, 220, 220, 1],
  whitesmoke: [245, 245, 245, 1], snow: [255, 250, 250, 1],
  rebeccapurple: [102, 51, 153, 1], aquamarine: [127, 255, 212, 1],
  chocolate: [210, 105, 30, 1], firebrick: [178, 34, 34, 1],
  goldenrod: [218, 165, 32, 1], orchid: [218, 112, 214, 1],
  plum: [221, 160, 221, 1], peru: [205, 133, 63, 1], sienna: [160, 82, 45, 1],
  tan: [210, 180, 140, 1], wheat: [245, 222, 179, 1],
};
export function clampByte(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}
export function parseColor(input) {
  if (input === null || input === undefined) return null;
  if (typeof input === "object" && "r" in input) {
    return { r: clampByte(input.r), g: clampByte(input.g),
      b: clampByte(input.b), a: input.a ?? 1 };
  }
  const s = String(input).trim().toLowerCase();
  if (NAMED_COLORS[s]) {
    const [r, g, b, a] = NAMED_COLORS[s];
    return { r, g, b, a };
  }
  if (s === "currentcolor") return { currentColor: true, r: 0, g: 0, b: 0, a: 1 };
  const hex = /^#([0-9a-f]{3,8})$/.exec(s);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      return { r: parseInt(h[0] + h[0], 16), g: parseInt(h[1] + h[1], 16),
        b: parseInt(h[2] + h[2], 16),
        a: h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1 };
    }
    if (h.length === 6 || h.length === 8) {
      return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
    }
    return null;
  }
  const fn = /^(rgba?|hsla?|hwb)\(([\s\S]+)\)$/.exec(s);
  if (fn) {
    const body = fn[2].replace(/\//g, " , ");
    const parts = body.split(/[,\s]+/).filter(Boolean);
    const channel = (v) => v.endsWith("%") ?
      clampByte(parseFloat(v) * 2.55) : clampByte(parseFloat(v));
    const alpha = (v) => v === undefined ? 1 :
      v.endsWith("%") ? parseFloat(v) / 100 : parseFloat(v);
    if (fn[1].startsWith("rgb")) {
      if (parts.length < 3) return null;
      return { r: channel(parts[0]), g: channel(parts[1]),
        b: channel(parts[2]), a: alpha(parts[3]) };
    }
    if (fn[1].startsWith("hsl")) {
      if (parts.length < 3) return null;
      const h = ((parseFloat(parts[0]) % 360) + 360) % 360;
      const sat = parseFloat(parts[1]) / 100;
      const light = parseFloat(parts[2]) / 100;
      return { ...hslToRgb(h, sat, light), a: alpha(parts[3]) };
    }
    if (fn[1] === "hwb") {
      const h = ((parseFloat(parts[0]) % 360) + 360) % 360;
      const white = parseFloat(parts[1]) / 100;
      const black = parseFloat(parts[2]) / 100;
      const base = hslToRgb(h, 1, 0.5);
      const mix = (v) => clampByte(v * (1 - white - black) + 255 * white);
      return { r: mix(base.r), g: mix(base.g), b: mix(base.b),
        a: alpha(parts[3]) };
    }
  }
  return null;
}
export function hslToRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rgb;
  if (h < 60) rgb = [c, x, 0];
  else if (h < 120) rgb = [x, c, 0];
  else if (h < 180) rgb = [0, c, x];
  else if (h < 240) rgb = [0, x, c];
  else if (h < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  return { r: clampByte((rgb[0] + m) * 255), g: clampByte((rgb[1] + m) * 255),
    b: clampByte((rgb[2] + m) * 255) };
}
export function colorToString(color) {
  if (!color) return "transparent";
  if (color.a >= 1) return `rgb(${color.r}, ${color.g}, ${color.b})`;
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${color.a})`;
}
export function blendColors(fg, bg) {
  const a = fg.a + bg.a * (1 - fg.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (f, b) => clampByte((f * fg.a + b * bg.a * (1 - fg.a)) / a);
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b), a };
}
export const ABSOLUTE_UNITS = { px: 1, pt: 96 / 72, pc: 16, in: 96,
  cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6 };
export function parseLength(input, context = {}) {
  if (input === null || input === undefined) return null;
  if (typeof input === "number") return input;
  const s = String(input).trim().toLowerCase();
  if (s === "auto" || s === "none" || s === "normal" || s === "inherit" ||
      s === "initial" || s === "unset") return null;
  if (s.startsWith("calc(") && s.endsWith(")")) {
    return evaluateCalc(s.slice(5, -1), context);
  }
  if (s.startsWith("min(") && s.endsWith(")")) {
    const values = splitTopLevel(s.slice(4, -1))
      .map((v) => parseLength(v, context)).filter((v) => v !== null);
    return values.length ? Math.min(...values) : null;
  }
  if (s.startsWith("max(") && s.endsWith(")")) {
    const values = splitTopLevel(s.slice(4, -1))
      .map((v) => parseLength(v, context)).filter((v) => v !== null);
    return values.length ? Math.max(...values) : null;
  }
  if (s.startsWith("clamp(") && s.endsWith(")")) {
    const values = splitTopLevel(s.slice(6, -1))
      .map((v) => parseLength(v, context));
    if (values.some((v) => v === null)) return null;
    return Math.max(values[0], Math.min(values[1], values[2]));
  }
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))([a-z%]*)$/.exec(s);
  if (!m) {
    const keywords = { thin: 1, medium: 3, thick: 5,
      "xx-small": 9, "x-small": 10, small: 13, large: 18, "x-large": 24,
      "xx-large": 32, "xxx-large": 48 };
    if (s in keywords) return keywords[s];
    return null;
  }
  const value = parseFloat(m[1]);
  const unit = m[2];
  if (unit === "" || unit === "px") return value;
  if (ABSOLUTE_UNITS[unit]) return value * ABSOLUTE_UNITS[unit];
  if (unit === "em") return value * (context.fontSize ?? 16);
  if (unit === "rem") return value * (context.rootFontSize ?? 16);
  if (unit === "ex") return value * (context.fontSize ?? 16) * 0.5;
  if (unit === "ch") return value * (context.fontSize ?? 16) * 0.6;
  if (unit === "vw") return value * (context.viewportWidth ?? 1024) / 100;
  if (unit === "vh") return value * (context.viewportHeight ?? 768) / 100;
  if (unit === "vmin") {
    return value * Math.min(context.viewportWidth ?? 1024,
      context.viewportHeight ?? 768) / 100;
  }
  if (unit === "vmax") {
    return value * Math.max(context.viewportWidth ?? 1024,
      context.viewportHeight ?? 768) / 100;
  }
  if (unit === "%") {
    if (context.percentBase === undefined || context.percentBase === null) {
      return null;
    }
    return value * context.percentBase / 100;
  }
  return null;
}
export function isPercentage(input) {
  return /%$/.test(String(input).trim());
}
export function evaluateCalc(expr, context = {}) {
  const tokens = [];
  const s = String(expr);
  let i = 0;
  while (i < s.length) {
    if (/\s/.test(s[i])) {
      i++;
      continue;
    }
    if ("+-*/()".includes(s[i])) {
      if ((s[i] === "-" || s[i] === "+") &&
          /[0-9.]/.test(s[i + 1] || "") &&
          (tokens.length === 0 || tokens.at(-1).type === "op" ||
           tokens.at(-1).value === "(")) {
        // fall through to number
      } else {
        tokens.push({ type: "op", value: s[i] });
        i++;
        continue;
      }
    }
    const m = /^[+-]?(?:\d+\.?\d*|\.\d+)[a-z%]*/i.exec(s.slice(i));
    if (m) {
      tokens.push({ type: "value", value: m[0] });
      i += m[0].length;
      continue;
    }
    const fn = /^(calc|min|max|clamp)\(/i.exec(s.slice(i));
    if (fn) {
      let depth = 1;
      let j = i + fn[0].length;
      while (j < s.length && depth > 0) {
        if (s[j] === "(") depth++;
        else if (s[j] === ")") depth--;
        j++;
      }
      tokens.push({ type: "value", value: s.slice(i, j) });
      i = j;
      continue;
    }
    return null;
  }
  let pos = 0;
  const peek = () => tokens[pos];
  function parseExpr() {
    let left = parseTerm();
    while (peek()?.type === "op" && (peek().value === "+" || peek().value === "-")) {
      const op = tokens[pos++].value;
      const right = parseTerm();
      if (left === null || right === null) return null;
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }
  function parseTerm() {
    let left = parseFactor();
    while (peek()?.type === "op" && (peek().value === "*" || peek().value === "/")) {
      const op = tokens[pos++].value;
      const right = parseFactor();
      if (left === null || right === null) return null;
      if (op === "/" && right === 0) return null;
      left = op === "*" ? left * right : left / right;
    }
    return left;
  }
  function parseFactor() {
    const token = tokens[pos++];
    if (!token) return null;
    if (token.type === "op" && token.value === "(") {
      const value = parseExpr();
      if (tokens[pos]?.value === ")") pos++;
      return value;
    }
    if (token.type === "op" && token.value === "-") {
      const value = parseFactor();
      return value === null ? null : -value;
    }
    return parseLength(token.value, context);
  }
  const result = parseExpr();
  if (pos !== tokens.length) return null;
  return result;
}
export function expandBoxShorthand(value) {
  const tokens = splitValueTokens(value).filter((t) => t !== ",");
  if (tokens.length === 1) {
    return { top: tokens[0], right: tokens[0], bottom: tokens[0], left: tokens[0] };
  }
  if (tokens.length === 2) {
    return { top: tokens[0], right: tokens[1], bottom: tokens[0], left: tokens[1] };
  }
  if (tokens.length === 3) {
    return { top: tokens[0], right: tokens[1], bottom: tokens[2], left: tokens[1] };
  }
  if (tokens.length >= 4) {
    return { top: tokens[0], right: tokens[1], bottom: tokens[2], left: tokens[3] };
  }
  return null;
}
const BORDER_STYLES = new Set(["none", "hidden", "dotted", "dashed", "solid",
  "double", "groove", "ridge", "inset", "outset"]);
export function expandDeclaration(decl) {
  const { property, value, important } = decl;
  const make = (p, v) => new CSSDeclaration(p, v, important);
  if (["margin", "padding", "border-width", "border-style",
      "border-color", "inset"].includes(property)) {
    const box = expandBoxShorthand(value);
    if (!box) return [decl];
    if (property === "inset") {
      return [make("top", box.top), make("right", box.right),
        make("bottom", box.bottom), make("left", box.left)];
    }
    if (property.startsWith("border-")) {
      const kind = property.slice(7);
      return ["top", "right", "bottom", "left"]
        .map((side) => make(`border-${side}-${kind}`, box[side]));
    }
    return ["top", "right", "bottom", "left"]
      .map((side) => make(`${property}-${side}`, box[side]));
  }
  if (property === "border" || /^border-(top|right|bottom|left)$/.test(property)) {
    const tokens = splitValueTokens(value);
    let width = "medium";
    let style = "none";
    let color = "currentcolor";
    for (const token of tokens) {
      if (BORDER_STYLES.has(token.toLowerCase())) style = token.toLowerCase();
      else if (parseLength(token) !== null ||
          ["thin", "medium", "thick"].includes(token.toLowerCase())) width = token;
      else color = token;
    }
    if (value.trim() === "0" || value.trim() === "none") {
      width = "0";
      style = "none";
    }
    const sides = property === "border" ?
      ["top", "right", "bottom", "left"] : [property.slice(7)];
    const out = [];
    for (const side of sides) {
      out.push(make(`border-${side}-width`, width));
      out.push(make(`border-${side}-style`, style));
      out.push(make(`border-${side}-color`, color));
    }
    return out;
  }
  if (property === "background") {
    const tokens = splitValueTokens(value);
    const colorToken = tokens.find((t) => parseColor(t) !== null);
    const out = [make("background-color", colorToken || "transparent")];
    const image = tokens.find((t) => /^(url|linear-gradient|radial-gradient)\(/.test(t));
    if (image) out.push(make("background-image", image));
    return out;
  }
  if (property === "font") {
    const m = /^(?:(italic|oblique|normal)\s+)?(?:(bold|bolder|lighter|[1-9]00|normal)\s+)?([0-9.]+[a-z%]+)(?:\/(\S+))?\s+([\s\S]+)$/i
      .exec(value.trim());
    if (!m) return [decl];
    const out = [];
    if (m[1]) out.push(make("font-style", m[1]));
    if (m[2]) out.push(make("font-weight", m[2]));
    out.push(make("font-size", m[3]));
    if (m[4]) out.push(make("line-height", m[4]));
    out.push(make("font-family", m[5]));
    return out;
  }
  if (property === "flex") {
    const tokens = splitValueTokens(value);
    if (value.trim() === "none") {
      return [make("flex-grow", "0"), make("flex-shrink", "0"),
        make("flex-basis", "auto")];
    }
    if (tokens.length === 1 && /^\d*\.?\d+$/.test(tokens[0])) {
      return [make("flex-grow", tokens[0]), make("flex-shrink", "1"),
        make("flex-basis", "0%")];
    }
    return [make("flex-grow", tokens[0] || "0"),
      make("flex-shrink", tokens[1] || "1"),
      make("flex-basis", tokens[2] || "0%")];
  }
  if (property === "gap") {
    const tokens = splitValueTokens(value);
    return [make("row-gap", tokens[0]), make("column-gap", tokens[1] || tokens[0])];
  }
  if (property === "overflow") {
    const tokens = splitValueTokens(value);
    return [make("overflow-x", tokens[0]),
      make("overflow-y", tokens[1] || tokens[0])];
  }
  if (property === "border-radius") {
    const box = expandBoxShorthand(value.split("/")[0]);
    if (!box) return [decl];
    return [make("border-top-left-radius", box.top),
      make("border-top-right-radius", box.right),
      make("border-bottom-right-radius", box.bottom),
      make("border-bottom-left-radius", box.left)];
  }
  if (property === "list-style") {
    const tokens = splitValueTokens(value);
    const type = tokens.find((t) => ["none", "disc", "circle", "square",
      "decimal", "lower-alpha", "upper-alpha", "lower-roman",
      "upper-roman"].includes(t));
    return type ? [make("list-style-type", type)] : [decl];
  }
  if (property === "text-decoration") {
    const tokens = splitValueTokens(value);
    const line = tokens.filter((t) => ["none", "underline", "overline",
      "line-through"].includes(t)).join(" ") || "none";
    return [make("text-decoration-line", line)];
  }
  return [decl];
}
export function expandDeclarations(declarations) {
  const out = [];
  for (const decl of declarations) out.push(...expandDeclaration(decl));
  return out;
}
export function resolveVariables(value, customProperties, seen = new Set()) {
  let result = String(value);
  let guard = 0;
  while (result.includes("var(") && guard++ < 32) {
    const start = result.indexOf("var(");
    let depth = 1;
    let i = start + 4;
    while (i < result.length && depth > 0) {
      if (result[i] === "(") depth++;
      else if (result[i] === ")") depth--;
      i++;
    }
    if (depth !== 0) return null;
    const inner = result.slice(start + 4, i - 1);
    const commaParts = splitTopLevel(inner);
    const name = commaParts[0].trim();
    if (!name.startsWith("--")) return null;
    if (seen.has(name)) return null;
    let replacement;
    if (customProperties.has(name)) {
      const nextSeen = new Set(seen);
      nextSeen.add(name);
      replacement = resolveVariables(customProperties.get(name),
        customProperties, nextSeen);
      if (replacement === null) return null;
    } else if (commaParts.length > 1) {
      replacement = commaParts.slice(1).join(",").trim();
    } else {
      return null;
    }
    result = result.slice(0, start) + replacement + result.slice(i);
  }
  return result.trim();
}
export function parseFontFamily(value) {
  return splitTopLevel(String(value)).map((part) =>
    part.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
}
export function parseGridTemplate(value) {
  const s = String(value).trim();
  if (s === "none" || !s) return [];
  const tokens = splitValueTokens(s);
  const tracks = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const repeat = /^repeat\((\d+|auto-fill|auto-fit),([\s\S]+)\)$/.exec(token);
    if (repeat) {
      const inner = parseGridTemplate(repeat[2]);
      if (repeat[1] === "auto-fill" || repeat[1] === "auto-fit") {
        tracks.push({ type: "repeat-auto", mode: repeat[1], tracks: inner });
      } else {
        const count = parseInt(repeat[1], 10);
        for (let k = 0; k < count; k++) tracks.push(...inner.map((t) => ({ ...t })));
      }
      continue;
    }
    const minmax = /^minmax\(([^,]+),([\s\S]+)\)$/.exec(token);
    if (minmax) {
      tracks.push({ type: "minmax", min: minmax[1].trim(), max: minmax[2].trim() });
      continue;
    }
    if (token.endsWith("fr")) {
      tracks.push({ type: "fr", value: parseFloat(token) || 1 });
      continue;
    }
    if (token === "auto") {
      tracks.push({ type: "auto", value: "auto" });
      continue;
    }
    tracks.push({ type: "length", value: token });
  }
  return tracks;
}
export function parseTransform(value) {
  const s = String(value).trim();
  if (s === "none" || !s) return [];
  const out = [];
  const re = /([A-Za-z]+)\(([^)]*)\)/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const args = splitTopLevel(m[2]).flatMap((p) =>
      p.trim().split(/\s+/)).filter(Boolean);
    out.push({ fn: m[1], args });
  }
  return out;
}
export function transformMatrix(value, context = {}) {
  let matrix = [1, 0, 0, 1, 0, 0];
  const multiply = (m, n) => [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
  for (const { fn, args } of parseTransform(value)) {
    const len = (v) => parseLength(v, context) ?? 0;
    const angle = (v) => {
      const n = parseFloat(v);
      if (v.endsWith("rad")) return n;
      if (v.endsWith("turn")) return n * Math.PI * 2;
      if (v.endsWith("grad")) return n * Math.PI / 200;
      return n * Math.PI / 180;
    };
    let next = null;
    if (fn === "translate") next = [1, 0, 0, 1, len(args[0]), len(args[1] || "0")];
    else if (fn === "translateX") next = [1, 0, 0, 1, len(args[0]), 0];
    else if (fn === "translateY") next = [1, 0, 0, 1, 0, len(args[0])];
    else if (fn === "scale") {
      const sx = parseFloat(args[0]);
      const sy = args[1] !== undefined ? parseFloat(args[1]) : sx;
      next = [sx, 0, 0, sy, 0, 0];
    } else if (fn === "scaleX") next = [parseFloat(args[0]), 0, 0, 1, 0, 0];
    else if (fn === "scaleY") next = [1, 0, 0, parseFloat(args[0]), 0, 0];
    else if (fn === "rotate") {
      const a = angle(args[0]);
      next = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
    } else if (fn === "skewX") next = [1, 0, Math.tan(angle(args[0])), 1, 0, 0];
    else if (fn === "skewY") next = [1, Math.tan(angle(args[0])), 0, 1, 0, 0];
    else if (fn === "matrix") next = args.map(Number);
    if (next) matrix = multiply(matrix, next);
  }
  return matrix;
}
export function applyMatrix(matrix, x, y) {
  return { x: matrix[0] * x + matrix[2] * y + matrix[4],
    y: matrix[1] * x + matrix[3] * y + matrix[5] };
}
