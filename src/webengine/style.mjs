import {
  parseStyleSheet, parseDeclarations, expandDeclarations, flattenRules,
  resolveVariables, parseLength, parseColor, colorToString,
  CSSStyleDeclaration,
} from "./css.mjs";
import {
  matchComplex, specificityOfComplex, compareSpecificity, descendants,
} from "./selectors.mjs";
export const INHERITED_PROPERTIES = new Set([
  "color", "font-family", "font-size", "font-style", "font-weight",
  "font-variant", "line-height", "letter-spacing", "word-spacing",
  "text-align", "text-indent", "text-transform", "white-space",
  "visibility", "cursor", "direction", "list-style-type",
  "list-style-position", "border-collapse", "border-spacing",
  "caption-side", "empty-cells", "quotes", "tab-size", "hyphens",
  "word-break", "overflow-wrap", "text-shadow", "pointer-events",
]);
export const INITIAL_VALUES = {
  display: "inline", position: "static", top: "auto", right: "auto",
  bottom: "auto", left: "auto", width: "auto", height: "auto",
  "min-width": "auto", "min-height": "auto", "max-width": "none",
  "max-height": "none", "margin-top": "0", "margin-right": "0",
  "margin-bottom": "0", "margin-left": "0", "padding-top": "0",
  "padding-right": "0", "padding-bottom": "0", "padding-left": "0",
  "border-top-width": "0", "border-right-width": "0",
  "border-bottom-width": "0", "border-left-width": "0",
  "border-top-style": "none", "border-right-style": "none",
  "border-bottom-style": "none", "border-left-style": "none",
  "border-top-color": "currentcolor", "border-right-color": "currentcolor",
  "border-bottom-color": "currentcolor", "border-left-color": "currentcolor",
  "border-top-left-radius": "0", "border-top-right-radius": "0",
  "border-bottom-right-radius": "0", "border-bottom-left-radius": "0",
  color: "rgb(0, 0, 0)", "background-color": "transparent",
  "background-image": "none", "font-size": "16px",
  "font-family": "serif", "font-weight": "400", "font-style": "normal",
  "line-height": "normal", "text-align": "start", "letter-spacing": "normal",
  "word-spacing": "normal", "white-space": "normal", visibility: "visible",
  opacity: "1", "overflow-x": "visible", "overflow-y": "visible",
  "box-sizing": "content-box", float: "none", clear: "none",
  "z-index": "auto", "vertical-align": "baseline", cursor: "auto",
  direction: "ltr", "list-style-type": "disc", "text-indent": "0",
  "text-transform": "none", "flex-direction": "row", "flex-wrap": "nowrap",
  "justify-content": "normal", "align-items": "normal",
  "align-content": "normal", "align-self": "auto", "flex-grow": "0",
  "flex-shrink": "1", "flex-basis": "auto", order: "0",
  "row-gap": "normal", "column-gap": "normal",
  "grid-template-columns": "none", "grid-template-rows": "none",
  "grid-column": "auto", "grid-row": "auto", transform: "none",
  "object-fit": "fill", "aspect-ratio": "auto", "pointer-events": "auto",
  "text-decoration-line": "none", "border-collapse": "separate",
  "justify-items": "normal", "justify-self": "auto",
  "align-self": "auto", "overflow-wrap": "normal", "word-break": "normal",
  "outline-style": "none", "outline-width": "medium",
  "outline-color": "currentcolor", "outline-offset": "0",
  "box-shadow": "none", "text-shadow": "none",
  "transform-origin": "50% 50%", "background-repeat": "repeat",
  "background-position": "0% 0%", "background-size": "auto",
  "list-style-position": "outside", "border-spacing": "0",
  "caption-side": "top", "empty-cells": "show", "tab-size": "8",
  "font-variant": "normal", "hyphens": "manual",
};
export const UA_STYLESHEET = `
html, body, div, p, section, article, aside, header, footer, main, nav,
figure, figcaption, blockquote, pre, form, fieldset, address, hgroup,
search, details, summary, dialog { display: block; }
head, title, meta, link, style, script, noscript, template, base {
  display: none; }
body { margin: 8px; }
h1 { font-size: 2em; font-weight: bold; margin: 0.67em 0; }
h2 { font-size: 1.5em; font-weight: bold; margin: 0.83em 0; }
h3 { font-size: 1.17em; font-weight: bold; margin: 1em 0; }
h4 { font-size: 1em; font-weight: bold; margin: 1.33em 0; }
h5 { font-size: 0.83em; font-weight: bold; margin: 1.67em 0; }
h6 { font-size: 0.67em; font-weight: bold; margin: 2.33em 0; }
p { margin: 1em 0; }
ul, ol { display: block; margin: 1em 0; padding-left: 40px; }
li { display: list-item; }
dl { display: block; margin: 1em 0; }
dt { display: block; }
dd { display: block; margin-left: 40px; }
a { color: rgb(0, 0, 238); text-decoration: underline; cursor: pointer; }
strong, b { font-weight: bold; }
em, i, cite, var, address, dfn { font-style: italic; }
code, kbd, samp, tt { font-family: monospace; }
pre { font-family: monospace; white-space: pre; margin: 1em 0; }
small { font-size: smaller; }
sub { vertical-align: sub; font-size: smaller; }
sup { vertical-align: super; font-size: smaller; }
mark { background-color: yellow; color: black; }
table { display: table; border-collapse: separate; border-spacing: 2px; }
thead { display: table-header-group; }
tbody { display: table-row-group; }
tfoot { display: table-footer-group; }
tr { display: table-row; }
td, th { display: table-cell; padding: 1px; }
th { font-weight: bold; text-align: center; }
caption { display: table-caption; text-align: center; }
input, button, select, textarea { display: inline-block;
  font-family: sans-serif; font-size: 13.33px; }
button { padding: 1px 6px; text-align: center; cursor: pointer;
  background-color: rgb(239, 239, 239); border: 2px outset rgb(118, 118, 118); }
input { padding: 1px 2px; background-color: white;
  border: 2px inset rgb(118, 118, 118); }
textarea { padding: 2px; background-color: white; white-space: pre-wrap;
  border: 1px solid rgb(118, 118, 118); }
select { background-color: rgb(239, 239, 239); }
img, video, canvas, svg, iframe, embed, object { display: inline-block; }
hr { display: block; margin: 0.5em auto; border: 1px inset gray;
  height: 2px; box-sizing: border-box; }
blockquote { margin: 1em 40px; }
figure { margin: 1em 40px; }
fieldset { margin: 0 2px; padding: 0.35em 0.75em 0.625em;
  border: 2px groove rgb(192, 192, 192); }
legend { padding: 0 2px; }
[hidden] { display: none; }
center { display: block; text-align: center; }
u, ins { text-decoration: underline; }
s, strike, del { text-decoration: line-through; }
`;
export const ORIGIN = { UA: 0, USER: 1, AUTHOR: 2, INLINE: 3 };
export class ComputedStyle {
  constructor(values, customProperties, fontSizePx, rootFontSizePx) {
    this._values = values;
    this.customProperties = customProperties;
    this.fontSizePx = fontSizePx;
    this.rootFontSizePx = rootFontSizePx;
  }
  getPropertyValue(property) {
    const key = property.startsWith("--") ? property : property.toLowerCase();
    if (key.startsWith("--")) return this.customProperties.get(key) ?? "";
    return this._values.get(key) ?? INITIAL_VALUES[key] ?? "";
  }
  get(property) {
    return this.getPropertyValue(property);
  }
  has(property) {
    return this._values.has(property);
  }
  entries() {
    return [...this._values.entries()];
  }
  get cssText() {
    return this.entries().map(([k, v]) => `${k}: ${v};`).join(" ");
  }
  length(property, context = {}) {
    const value = this.getPropertyValue(property);
    return parseLength(value, {
      fontSize: this.fontSizePx,
      rootFontSize: this.rootFontSizePx,
      ...context,
    });
  }
  color(property) {
    const value = this.getPropertyValue(property);
    const parsed = parseColor(value);
    if (parsed?.currentColor) return parseColor(this.getPropertyValue("color"));
    return parsed;
  }
  keyword(property) {
    return this.getPropertyValue(property).trim().toLowerCase();
  }
  number(property, fallback = 0) {
    const n = parseFloat(this.getPropertyValue(property));
    return Number.isNaN(n) ? fallback : n;
  }
}
function declarationRank(candidate) {
  const origin = candidate.origin;
  const important = candidate.declaration.important;
  if (important) {
    if (origin === ORIGIN.UA) return 6;
    if (origin === ORIGIN.USER) return 5;
    return 4;
  }
  if (origin === ORIGIN.INLINE) return 3;
  if (origin === ORIGIN.AUTHOR) return 2;
  if (origin === ORIGIN.USER) return 1;
  return 0;
}
export function compareCandidates(a, b, layerOrder = []) {
  const rankDiff = declarationRank(a) - declarationRank(b);
  if (rankDiff !== 0) return rankDiff;
  const important = a.declaration.important;
  const layerRank = (layer) => {
    if (layer === null || layer === undefined) return important ? -1 : 9999;
    const idx = layerOrder.indexOf(layer);
    return important ? -idx : idx;
  };
  const layerDiff = layerRank(a.layer) - layerRank(b.layer);
  if (layerDiff !== 0) return layerDiff;
  const inlineA = a.origin === ORIGIN.INLINE ? 1 : 0;
  const inlineB = b.origin === ORIGIN.INLINE ? 1 : 0;
  if (inlineA !== inlineB) return inlineA - inlineB;
  const specDiff = compareSpecificity(a.specificity, b.specificity);
  if (specDiff !== 0) return specDiff;
  return a.order - b.order;
}
export class StyleEngine {
  constructor(options = {}) {
    this.viewport = { width: options.width ?? 1024,
      height: options.height ?? 768 };
    this.mediaEnv = { type: "screen", width: this.viewport.width,
      height: this.viewport.height, colorScheme: options.colorScheme || "light",
      reducedMotion: Boolean(options.reducedMotion),
      hover: options.hover || "hover", pointer: options.pointer || "fine",
      devicePixelRatio: options.devicePixelRatio || 1 };
    this.uaSheet = parseStyleSheet(UA_STYLESHEET);
    this.userSheet = options.userStylesheet ?
      parseStyleSheet(options.userStylesheet) : null;
    this.externalSheets = new Map();
    this.layerOrder = [];
  }
  setViewport(width, height) {
    this.viewport = { width, height };
    this.mediaEnv.width = width;
    this.mediaEnv.height = height;
  }
  collectAuthorSheets(document) {
    const sheets = [];
    const elements = document.querySelectorAll("style, link");
    for (const el of elements) {
      if (el.localName === "style") {
        const media = el.getAttribute("media");
        const sheet = parseStyleSheet(el.textContent);
        sheet.ownerNode = el;
        if (media) {
          const wrapped = parseStyleSheet(
            `@media ${media} { ${el.textContent} }`);
          wrapped.ownerNode = el;
          sheets.push(wrapped);
        } else {
          sheets.push(sheet);
        }
      } else if (el.localName === "link") {
        const rel = (el.getAttribute("rel") || "").toLowerCase();
        if (!rel.split(/\s+/).includes("stylesheet")) continue;
        const href = el.getAttribute("href") || "";
        const css = this.externalSheets.get(href) ??
          this.externalSheets.get(new URL(href, document.URL).href);
        if (css !== undefined) {
          const sheet = parseStyleSheet(css, href);
          sheet.ownerNode = el;
          sheets.push(sheet);
        }
      }
    }
    return sheets;
  }
  addExternalSheet(href, css) {
    this.externalSheets.set(href, css);
  }
  flattenAll(document, extraSheets = []) {
    this.layerOrder = [];
    const groups = [];
    groups.push({ origin: ORIGIN.UA,
      flat: flattenRules(this.uaSheet.cssRules, this.mediaEnv,
        this.layerOrder) });
    if (this.userSheet) {
      groups.push({ origin: ORIGIN.USER,
        flat: flattenRules(this.userSheet.cssRules, this.mediaEnv,
          this.layerOrder) });
    }
    const authorSheets = [...this.collectAuthorSheets(document),
      ...extraSheets];
    for (const sheet of authorSheets) {
      groups.push({ origin: ORIGIN.AUTHOR,
        flat: flattenRules(sheet.cssRules, this.mediaEnv, this.layerOrder) });
    }
    document._styleSheets = authorSheets;
    return groups;
  }
  candidatesFor(element, groups) {
    const byProperty = new Map();
    const push = (candidate) => {
      for (const expanded of expandDeclarations([candidate.declaration])) {
        const entry = { ...candidate, declaration: expanded };
        const list = byProperty.get(expanded.property) || [];
        list.push(entry);
        byProperty.set(expanded.property, list);
      }
    };
    for (const group of groups) {
      for (const { rule, layer } of group.flat) {
        let bestSpec = null;
        for (const complex of rule.selectors) {
          if (matchComplex(element, complex,
              element.ownerDocument?.documentElement)) {
            const spec = specificityOfComplex(complex);
            if (!bestSpec || compareSpecificity(spec, bestSpec) > 0) {
              bestSpec = spec;
            }
          }
        }
        if (!bestSpec) continue;
        for (const declaration of rule.style.entries()) {
          push({ declaration, origin: group.origin, specificity: bestSpec,
            order: rule.order, layer });
        }
      }
    }
    const inline = element.getAttribute("style");
    if (inline) {
      const declarations = parseDeclarations(inline);
      declarations.forEach((declaration, idx) => {
        push({ declaration, origin: ORIGIN.INLINE, specificity: [0, 0, 0],
          order: 1000000 + idx, layer: null });
      });
    }
    const presentational = presentationalHints(element);
    presentational.forEach((declaration, idx) => {
      push({ declaration, origin: ORIGIN.AUTHOR, specificity: [0, 0, 0],
        order: -1000 + idx, layer: null });
    });
    return byProperty;
  }
  computeDocument(document, extraSheets = []) {
    const groups = this.flattenAll(document, extraSheets);
    const styles = new Map();
    const root = document.documentElement;
    if (!root) return styles;
    let rootFontSize = 16;
    const visit = (element, parentStyle) => {
      const style = this.computeElement(element, groups, parentStyle,
        rootFontSize, element === root);
      if (element === root) rootFontSize = style.fontSizePx;
      style.rootFontSizePx = rootFontSize;
      styles.set(element, style);
      element._computedStyle = style;
      for (const child of element.children) visit(child, style);
    };
    visit(root, null);
    return styles;
  }
  computeElement(element, groups, parentStyle, rootFontSize, isRoot) {
    const byProperty = this.candidatesFor(element, groups);
    const winners = new Map();
    for (const [property, list] of byProperty) {
      const sorted = [...list].sort((a, b) =>
        compareCandidates(a, b, this.layerOrder));
      winners.set(property, sorted.at(-1));
    }
    const custom = new Map(parentStyle ? parentStyle.customProperties : []);
    for (const [property, winner] of winners) {
      if (property.startsWith("--")) {
        const value = winner.declaration.value.trim();
        if (value === "initial") custom.delete(property);
        else if (value !== "inherit" && value !== "unset") {
          custom.set(property, value);
        }
      }
    }
    const parentFontSize = parentStyle ? parentStyle.fontSizePx : 16;
    const values = new Map();
    const resolveValue = (property) => {
      const winner = winners.get(property);
      const inherited = INHERITED_PROPERTIES.has(property);
      const parentValue = parentStyle ?
        parentStyle.getPropertyValue(property) : null;
      if (!winner) {
        if (inherited && parentValue !== null && parentValue !== "") {
          return parentValue;
        }
        return INITIAL_VALUES[property] ?? "";
      }
      let raw = winner.declaration.value.trim();
      if (raw.includes("var(")) {
        const resolved = resolveVariables(raw, custom);
        if (resolved === null) {
          if (inherited && parentValue) return parentValue;
          return INITIAL_VALUES[property] ?? "";
        }
        raw = resolved;
      }
      const keyword = raw.toLowerCase();
      if (keyword === "inherit") {
        return parentValue ?? INITIAL_VALUES[property] ?? "";
      }
      if (keyword === "initial") return INITIAL_VALUES[property] ?? "";
      if (keyword === "unset") {
        if (inherited && parentValue) return parentValue;
        return INITIAL_VALUES[property] ?? "";
      }
      if (keyword === "revert") {
        return inherited && parentValue ? parentValue :
          INITIAL_VALUES[property] ?? "";
      }
      return raw;
    };
    const properties = new Set([...Object.keys(INITIAL_VALUES),
      ...winners.keys(), ...INHERITED_PROPERTIES]);
    for (const property of properties) {
      if (property.startsWith("--")) continue;
      values.set(property, resolveValue(property));
    }
    let fontSizePx = resolveFontSize(values.get("font-size"), parentFontSize,
      isRoot ? 16 : rootFontSize, this.viewport);
    if (fontSizePx === null || Number.isNaN(fontSizePx)) {
      fontSizePx = parentFontSize;
    }
    values.set("font-size", `${fontSizePx}px`);
    const weight = values.get("font-weight");
    values.set("font-weight", String(resolveFontWeight(weight,
      parentStyle ? parseInt(parentStyle.getPropertyValue("font-weight")) || 400 : 400)));
    const colorValue = values.get("color");
    const parsedColor = parseColor(colorValue);
    if (parsedColor && !parsedColor.currentColor) {
      values.set("color", colorToString(parsedColor));
    } else if (colorValue.toLowerCase() === "currentcolor") {
      values.set("color", parentStyle ?
        parentStyle.getPropertyValue("color") : "rgb(0, 0, 0)");
    }
    for (const side of ["top", "right", "bottom", "left"]) {
      const styleProp = `border-${side}-style`;
      const widthProp = `border-${side}-width`;
      const styleValue = (values.get(styleProp) || "none").toLowerCase();
      if (styleValue === "none" || styleValue === "hidden") {
        values.set(widthProp, "0px");
      }
    }
    const display = (values.get("display") || "inline").toLowerCase();
    const position = (values.get("position") || "static").toLowerCase();
    const floatValue = (values.get("float") || "none").toLowerCase();
    if (position === "absolute" || position === "fixed" || floatValue !== "none") {
      values.set("display", blockifyDisplay(display));
      if (position === "absolute" || position === "fixed") {
        values.set("float", "none");
      }
    }
    if (element.parentElement) {
      const parentDisplay = element.parentElement._computedStyle ?
        element.parentElement._computedStyle.keyword("display") : "";
      if (parentDisplay === "flex" || parentDisplay === "inline-flex" ||
          parentDisplay === "grid" || parentDisplay === "inline-grid") {
        values.set("display", blockifyDisplay(display));
      }
    }
    return new ComputedStyle(values, custom, fontSizePx,
      isRoot ? fontSizePx : rootFontSize);
  }
  getComputedStyle(element, document) {
    if (element._computedStyle) return element._computedStyle;
    const doc = document || element.ownerDocument;
    this.computeDocument(doc);
    return element._computedStyle;
  }
}
export function blockifyDisplay(display) {
  const map = { inline: "block", "inline-block": "block",
    "inline-flex": "flex", "inline-grid": "grid", "inline-table": "table",
    "run-in": "block" };
  return map[display] || display;
}
export function resolveFontSize(value, parentFontSize, rootFontSize, viewport) {
  if (!value) return parentFontSize;
  const s = String(value).trim().toLowerCase();
  const keywords = { "xx-small": 9, "x-small": 10, small: 13, medium: 16,
    large: 18, "x-large": 24, "xx-large": 32, "xxx-large": 48 };
  if (s in keywords) return keywords[s];
  if (s === "smaller") return parentFontSize / 1.2;
  if (s === "larger") return parentFontSize * 1.2;
  return parseLength(s, { fontSize: parentFontSize, rootFontSize,
    viewportWidth: viewport?.width ?? 1024,
    viewportHeight: viewport?.height ?? 768, percentBase: parentFontSize });
}
export function resolveFontWeight(value, parentWeight) {
  const s = String(value || "400").trim().toLowerCase();
  if (s === "normal") return 400;
  if (s === "bold") return 700;
  if (s === "bolder") {
    if (parentWeight < 350) return 400;
    if (parentWeight < 550) return 700;
    return 900;
  }
  if (s === "lighter") {
    if (parentWeight > 750) return 700;
    if (parentWeight > 550) return 400;
    return 100;
  }
  const n = parseInt(s, 10);
  return Number.isNaN(n) ? 400 : Math.max(1, Math.min(1000, n));
}
export function presentationalHints(element) {
  const out = [];
  const add = (property, value) => {
    out.push({ property, value, important: false });
  };
  const bgcolor = element.getAttribute("bgcolor");
  if (bgcolor) add("background-color", bgcolor);
  const text = element.getAttribute("text");
  if (text && element.localName === "body") add("color", text);
  const align = element.getAttribute("align");
  if (align) {
    const value = align.toLowerCase();
    if (["left", "right", "center", "justify"].includes(value)) {
      add("text-align", value);
    }
    if (element.localName === "img" &&
        ["left", "right"].includes(value)) add("float", value);
    if (element.localName === "table" && value === "center") {
      add("margin-left", "auto");
      add("margin-right", "auto");
    }
  }
  const width = element.getAttribute("width");
  if (width && ["img", "table", "td", "th", "canvas", "video", "hr",
      "col"].includes(element.localName)) {
    add("width", /^\d+$/.test(width) ? `${width}px` : width);
  }
  const height = element.getAttribute("height");
  const bothDimensions = width && height &&
    ["img", "canvas", "video"].includes(element.localName);
  if (height && !bothDimensions &&
      ["img", "table", "td", "th", "canvas", "video"]
      .includes(element.localName)) {
    add("height", /^\d+$/.test(height) ? `${height}px` : height);
  }
  if (element.localName === "font") {
    const color = element.getAttribute("color");
    if (color) add("color", color);
    const face = element.getAttribute("face");
    if (face) add("font-family", face);
    const size = element.getAttribute("size");
    if (size) {
      const sizes = ["10px", "13px", "16px", "18px", "24px", "32px", "48px"];
      const idx = Math.max(1, Math.min(7, parseInt(size, 10) || 3));
      add("font-size", sizes[idx - 1]);
    }
  }
  const border = element.getAttribute("border");
  if (border !== null && element.localName === "table") {
    const n = parseInt(border, 10) || 0;
    if (n > 0) add("border", `${n}px outset gray`);
  }
  if (element.localName === "center") add("text-align", "center");
  return out;
}
export function inlineStyleOf(element) {
  const decl = new CSSStyleDeclaration(
    parseDeclarations(element.getAttribute("style") || ""));
  const originalSet = decl.setProperty.bind(decl);
  decl.setProperty = (property, value, priority) => {
    originalSet(property, value, priority);
    element.setAttribute("style", decl.cssText);
  };
  decl.removeProperty = (property) => {
    const old = decl.getPropertyValue(property);
    decl._map.delete(property.toLowerCase());
    element.setAttribute("style", decl.cssText);
    return old;
  };
  return decl;
}
export function attachStyleAccessors(document) {
  for (const el of descendants(document)) {
    Object.defineProperty(el, "style", {
      configurable: true,
      enumerable: true,
      get() {
        return inlineStyleOf(this);
      },
      set(value) {
        this.setAttribute("style", String(value));
      },
    });
  }
}
