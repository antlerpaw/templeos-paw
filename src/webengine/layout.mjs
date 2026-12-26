import { parseGridTemplate, parseLength } from "./css.mjs";
import {
  TextRun, breakTextIntoLines, measureRuns, listMarker, FontMetrics,
} from "./text.mjs";
export const BLOCK_DISPLAYS = new Set(["block", "list-item", "table",
  "flex", "grid", "flow-root", "table-caption"]);
export const INLINE_DISPLAYS = new Set(["inline", "inline-block",
  "inline-flex", "inline-grid", "inline-table"]);
export const REPLACED_TAGS = new Set(["img", "canvas", "video", "iframe",
  "embed", "object", "input", "select", "textarea", "button", "progress",
  "meter", "audio"]);
export function collapseMargins(a, b) {
  if (a >= 0 && b >= 0) return Math.max(a, b);
  if (a <= 0 && b <= 0) return Math.min(a, b);
  return a + b;
}
export class Box {
  constructor(element, style) {
    this.element = element;
    this.style = style;
    this.x = 0;
    this.y = 0;
    this.width = 0;
    this.height = 0;
    this.contentX = 0;
    this.contentY = 0;
    this.contentWidth = 0;
    this.contentHeight = 0;
    this.margin = { top: 0, right: 0, bottom: 0, left: 0 };
    this.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    this.border = { top: 0, right: 0, bottom: 0, left: 0 };
    this.children = [];
    this.lines = [];
    this.parent = null;
    this.kind = "block";
    this.marker = null;
    this.scrollWidth = 0;
    this.scrollHeight = 0;
    this.baseline = null;
  }
  get marginBoxWidth() {
    return this.margin.left + this.width + this.margin.right;
  }
  get marginBoxHeight() {
    return this.margin.top + this.height + this.margin.bottom;
  }
  get paddingBox() {
    return { x: this.x + this.border.left, y: this.y + this.border.top,
      width: this.width - this.border.left - this.border.right,
      height: this.height - this.border.top - this.border.bottom };
  }
  translate(dx, dy) {
    this.x += dx;
    this.y += dy;
    this.contentX += dx;
    this.contentY += dy;
    for (const line of this.lines) {
      line.x += dx;
      line.y += dy;
      for (const frag of line.fragments) {
        if (frag.x !== undefined) frag.x += dx;
        if (frag.y !== undefined) frag.y += dy;
        if (frag.box) frag.box.translate(dx, dy);
      }
    }
    for (const child of this.children) {
      if (!this.lines.some((l) => l.fragments.some((f) => f.box === child))) {
        child.translate(dx, dy);
      }
    }
    if (this.element) this.element._layoutBox = this;
  }
  walk(visitor) {
    visitor(this);
    for (const child of this.children) child.walk(visitor);
  }
  findBox(element) {
    if (this.element === element) return this;
    for (const child of this.children) {
      const found = child.findBox(element);
      if (found) return found;
    }
    return null;
  }
}
export class LayoutEngine {
  constructor(options = {}) {
    this.viewportWidth = options.width ?? 1024;
    this.viewportHeight = options.height ?? 768;
    this.styles = options.styles || new Map();
    this.deferredAbsolute = [];
    this.floats = [];
  }
  styleOf(element) {
    return this.styles.get(element) || element._computedStyle;
  }
  length(style, property, percentBase) {
    if (!style) return null;
    return style.length(property, {
      percentBase,
      viewportWidth: this.viewportWidth,
      viewportHeight: this.viewportHeight,
    });
  }
  edges(style, cbWidth) {
    const side = (kind, name) => {
      const raw = style.getPropertyValue(`${kind}-${name}`);
      if (raw.trim().toLowerCase() === "auto") return "auto";
      const value = this.length(style, `${kind}-${name}`, cbWidth);
      return value === null ? 0 : value;
    };
    const borderSide = (name) => {
      const value = this.length(style, `border-${name}-width`, cbWidth);
      return value === null ? 0 : Math.max(0, value);
    };
    return {
      margin: { top: side("margin", "top"), right: side("margin", "right"),
        bottom: side("margin", "bottom"), left: side("margin", "left") },
      padding: { top: Math.max(0, side("padding", "top") || 0),
        right: Math.max(0, side("padding", "right") || 0),
        bottom: Math.max(0, side("padding", "bottom") || 0),
        left: Math.max(0, side("padding", "left") || 0) },
      border: { top: borderSide("top"), right: borderSide("right"),
        bottom: borderSide("bottom"), left: borderSide("left") },
    };
  }
  intrinsicSize(element, style) {
    const tag = element.localName;
    const attrW = parseFloat(element.getAttribute("width"));
    const attrH = parseFloat(element.getAttribute("height"));
    if (tag === "img") {
      return { width: Number.isNaN(attrW) ? 300 : attrW,
        height: Number.isNaN(attrH) ? 150 : attrH };
    }
    if (tag === "canvas") {
      return { width: Number.isNaN(attrW) ? 300 : attrW,
        height: Number.isNaN(attrH) ? 150 : attrH };
    }
    if (tag === "video") {
      return { width: Number.isNaN(attrW) ? 300 : attrW,
        height: Number.isNaN(attrH) ? 150 : attrH };
    }
    if (tag === "iframe" || tag === "embed" || tag === "object") {
      return { width: Number.isNaN(attrW) ? 300 : attrW,
        height: Number.isNaN(attrH) ? 150 : attrH };
    }
    if (tag === "input") {
      const type = element.type;
      if (type === "checkbox" || type === "radio") return { width: 13, height: 13 };
      if (type === "range") return { width: 129, height: 21 };
      if (type === "color") return { width: 50, height: 27 };
      if (type === "file") return { width: 220, height: 21 };
      if (type === "hidden") return { width: 0, height: 0 };
      const size = parseInt(element.getAttribute("size"), 10) || 20;
      const metrics = FontMetrics.fromStyle(style);
      return { width: size * metrics.charAdvance("0") + 8,
        height: metrics.size * 1.2 + 4 };
    }
    if (tag === "textarea") {
      const cols = parseInt(element.getAttribute("cols"), 10) || 20;
      const rows = parseInt(element.getAttribute("rows"), 10) || 2;
      const metrics = FontMetrics.fromStyle(style);
      return { width: cols * metrics.charAdvance("0") + 8,
        height: rows * metrics.size * 1.2 + 4 };
    }
    if (tag === "select") {
      const options = element.querySelectorAll("option");
      const metrics = FontMetrics.fromStyle(style);
      let widest = 40;
      for (const opt of options) {
        widest = Math.max(widest, metrics.measure(opt.textContent.trim()) + 30);
      }
      const size = parseInt(element.getAttribute("size"), 10) || 1;
      return { width: widest, height: size * (metrics.size * 1.2 + 2) };
    }
    if (tag === "progress" || tag === "meter") return { width: 160, height: 16 };
    if (tag === "button") {
      const metrics = FontMetrics.fromStyle(style);
      return { width: metrics.measure(element.textContent.trim()) + 16,
        height: metrics.size * 1.2 + 6 };
    }
    if (tag === "svg") {
      return { width: Number.isNaN(attrW) ? 300 : attrW,
        height: Number.isNaN(attrH) ? 150 : attrH };
    }
    return null;
  }
  aspectRatio(element, style) {
    const raw = style?.getPropertyValue("aspect-ratio").trim().toLowerCase();
    if (raw && raw !== "auto") {
      const m = /^(?:auto\s+)?([0-9.]+)\s*\/\s*([0-9.]+)$/.exec(raw);
      if (m) return parseFloat(m[1]) / parseFloat(m[2]);
      const single = parseFloat(raw);
      if (single > 0) return single;
    }
    const intrinsic = this.intrinsicSize(element, style);
    if (intrinsic && intrinsic.width > 0 && intrinsic.height > 0 &&
        REPLACED_TAGS.has(element.localName)) {
      return intrinsic.width / intrinsic.height;
    }
    return null;
  }
  clampWidth(style, width, cbWidth) {
    const min = this.length(style, "min-width", cbWidth);
    const maxRaw = style.getPropertyValue("max-width").trim().toLowerCase();
    const max = maxRaw === "none" ? null :
      this.length(style, "max-width", cbWidth);
    let result = width;
    if (min !== null) result = Math.max(result, min);
    if (max !== null) result = Math.min(result, max);
    return Math.max(0, result);
  }
  clampHeight(style, height, cbHeight) {
    const min = this.length(style, "min-height", cbHeight);
    const maxRaw = style.getPropertyValue("max-height").trim().toLowerCase();
    const max = maxRaw === "none" ? null :
      this.length(style, "max-height", cbHeight);
    let result = height;
    if (min !== null) result = Math.max(result, min);
    if (max !== null) result = Math.min(result, max);
    return Math.max(0, result);
  }
  layoutDocument(document) {
    this.deferredAbsolute = [];
    this.floats = [];
    const root = document.documentElement;
    if (!root) return null;
    const box = this.layoutElement(root, {
      cbX: 0, cbY: 0, cbWidth: this.viewportWidth,
      cbHeight: this.viewportHeight, containingBlock: null,
    });
    this.processAbsolute();
    box.walk((b) => {
      if (b.element) b.element._layoutBox = b;
    });
    for (const el of document.querySelectorAll("*")) {
      if (!el._layoutBox) {
        el._layoutBox = new Box(el, this.styleOf(el));
      }
    }
    this.documentBox = box;
    return box;
  }
  processAbsolute() {
    while (this.deferredAbsolute.length) {
      const item = this.deferredAbsolute.shift();
      const { element, containingBox, staticX, staticY } = item;
      const style = this.styleOf(element);
      const cb = containingBox ? containingBox.paddingBox :
        { x: 0, y: 0, width: this.viewportWidth, height: this.viewportHeight };
      const fixed = style.keyword("position") === "fixed";
      const area = fixed ? { x: 0, y: 0, width: this.viewportWidth,
        height: this.viewportHeight } : cb;
      const left = this.length(style, "left", area.width);
      const right = this.length(style, "right", area.width);
      const top = this.length(style, "top", area.height);
      const bottom = this.length(style, "bottom", area.height);
      let forcedWidth = null;
      const widthSpec = this.length(style, "width", area.width);
      if (widthSpec === null && left !== null && right !== null) {
        const edges = this.edges(style, area.width);
        const extra = (edges.margin.left === "auto" ? 0 : edges.margin.left) +
          (edges.margin.right === "auto" ? 0 : edges.margin.right) +
          edges.padding.left + edges.padding.right +
          edges.border.left + edges.border.right;
        forcedWidth = Math.max(0, area.width - left - right - extra);
      }
      const box = this.layoutElement(element, {
        cbX: 0, cbY: 0, cbWidth: area.width, cbHeight: area.height,
        shrinkToFit: widthSpec === null && forcedWidth === null,
        forcedContentWidth: forcedWidth,
        containingBlock: containingBox,
        isAbsolute: true,
      });
      let targetX;
      if (left !== null) targetX = area.x + left;
      else if (right !== null) targetX = area.x + area.width - right - box.width -
        box.margin.left - box.margin.right;
      else targetX = staticX;
      let targetY;
      if (top !== null) targetY = area.y + top;
      else if (bottom !== null) targetY = area.y + area.height - bottom -
        box.height - box.margin.top - box.margin.bottom;
      else targetY = staticY;
      box.translate(targetX - box.margin.left, targetY - box.margin.top);
      const parentBox = item.parentBox;
      if (parentBox && !parentBox.children.includes(box)) {
        box.parent = parentBox;
        parentBox.children.push(box);
      }
    }
  }
  layoutElement(element, ctx) {
    const style = this.styleOf(element);
    const box = new Box(element, style);
    if (!style) return box;
    const display = style.keyword("display");
    box.kind = display;
    const { margin, padding, border } = this.edges(style, ctx.cbWidth);
    box.padding = padding;
    box.border = border;
    const horizontalExtra = padding.left + padding.right +
      border.left + border.right;
    const verticalExtra = padding.top + padding.bottom +
      border.top + border.bottom;
    const borderBoxSizing = style.keyword("box-sizing") === "border-box";
    let marginLeft = margin.left;
    let marginRight = margin.right;
    let marginTop = margin.top === "auto" ? 0 : margin.top;
    let marginBottom = margin.bottom === "auto" ? 0 : margin.bottom;
    const widthSpecRaw = style.getPropertyValue("width").trim().toLowerCase();
    let widthSpec = widthSpecRaw === "auto" ? null :
      this.length(style, "width", ctx.cbWidth);
    if (widthSpecRaw === "max-content") {
      widthSpec = this.measureContentWidth(element, "max") + horizontalExtra;
    } else if (widthSpecRaw === "min-content") {
      widthSpec = this.measureContentWidth(element, "min") + horizontalExtra;
    } else if (widthSpecRaw === "fit-content") {
      const maxC = this.measureContentWidth(element, "max");
      widthSpec = Math.min(maxC, Math.max(0, ctx.cbWidth - horizontalExtra)) +
        horizontalExtra;
    }
    const intrinsic = this.intrinsicSize(element, style);
    let contentWidth;
    if (ctx.forcedContentWidth !== null && ctx.forcedContentWidth !== undefined) {
      contentWidth = ctx.forcedContentWidth;
    } else if (widthSpec !== null) {
      contentWidth = borderBoxSizing ?
        Math.max(0, widthSpec - horizontalExtra) : widthSpec;
    } else if (REPLACED_TAGS.has(element.localName) && intrinsic &&
        display !== "block") {
      contentWidth = intrinsic.width;
    } else if (ctx.shrinkToFit || display === "inline-block" ||
        display === "inline-flex" || display === "inline-grid" ||
        style.keyword("float") !== "none") {
      const available = Math.max(0, ctx.cbWidth - horizontalExtra -
        (marginLeft === "auto" ? 0 : marginLeft) -
        (marginRight === "auto" ? 0 : marginRight));
      const maxC = this.measureContentWidth(element, "max");
      const minC = this.measureContentWidth(element, "min");
      contentWidth = Math.min(maxC, Math.max(minC, available));
      if (REPLACED_TAGS.has(element.localName) && intrinsic &&
          element.localName !== "button") {
        contentWidth = Math.min(intrinsic.width, Math.max(minC, available));
        if (widthSpec === null && ctx.cbWidth >= intrinsic.width) {
          contentWidth = intrinsic.width;
        }
      }
    } else {
      const ml = marginLeft === "auto" ? 0 : marginLeft;
      const mr = marginRight === "auto" ? 0 : marginRight;
      contentWidth = Math.max(0, ctx.cbWidth - ml - mr - horizontalExtra);
    }
    const clampedBorderWidth = this.clampWidth(style,
      contentWidth + horizontalExtra, ctx.cbWidth);
    contentWidth = Math.max(0, clampedBorderWidth - horizontalExtra);
    const borderBoxWidth = contentWidth + horizontalExtra;
    if (marginLeft === "auto" && marginRight === "auto") {
      const leftover = Math.max(0, ctx.cbWidth - borderBoxWidth);
      marginLeft = leftover / 2;
      marginRight = leftover / 2;
    } else if (marginLeft === "auto") {
      marginLeft = Math.max(0, ctx.cbWidth - borderBoxWidth - marginRight);
    } else if (marginRight === "auto") {
      marginRight = Math.max(0, ctx.cbWidth - borderBoxWidth - marginLeft);
    }
    box.margin = { top: marginTop, right: marginRight,
      bottom: marginBottom, left: marginLeft };
    box.x = ctx.cbX + marginLeft;
    box.y = ctx.cbY + marginTop;
    box.width = borderBoxWidth;
    box.contentX = box.x + border.left + padding.left;
    box.contentY = box.y + border.top + padding.top;
    box.contentWidth = contentWidth;
    const heightSpecRaw = style.getPropertyValue("height").trim().toLowerCase();
    let heightSpec = heightSpecRaw === "auto" ? null :
      this.length(style, "height", ctx.cbHeight);
    if (ctx.forcedContentHeight !== null &&
        ctx.forcedContentHeight !== undefined) {
      heightSpec = ctx.forcedContentHeight + verticalExtra;
    }
    const ratio = this.aspectRatio(element, style);
    let specifiedContentHeight = null;
    if (heightSpec !== null) {
      specifiedContentHeight = ctx.forcedContentHeight !== undefined &&
          ctx.forcedContentHeight !== null ? ctx.forcedContentHeight :
        borderBoxSizing ? Math.max(0, heightSpec - verticalExtra) : heightSpec;
    } else if (ratio && (REPLACED_TAGS.has(element.localName) ||
        style.getPropertyValue("aspect-ratio").trim() !== "auto")) {
      specifiedContentHeight = contentWidth / ratio;
    }
    const childCbHeight = specifiedContentHeight;
    let contentHeight;
    if (display === "none") {
      contentHeight = 0;
      box.width = 0;
    } else if (REPLACED_TAGS.has(element.localName) &&
        element.localName !== "button") {
      contentHeight = specifiedContentHeight ??
        (intrinsic ? intrinsic.height : 0);
      if (element.localName === "textarea" || element.localName === "select" ||
          element.localName === "input") {
        contentHeight = specifiedContentHeight ??
          Math.max(0, (intrinsic?.height || 0) - verticalExtra);
      }
      this.layoutReplacedContent(box, element, style);
    } else if (display === "flex" || display === "inline-flex") {
      contentHeight = this.layoutFlex(box, element, style,
        specifiedContentHeight);
    } else if (display === "grid" || display === "inline-grid") {
      contentHeight = this.layoutGrid(box, element, style,
        specifiedContentHeight);
    } else if (display === "table" || display === "inline-table" ||
        element.localName === "table") {
      contentHeight = this.layoutTable(box, element, style,
        specifiedContentHeight);
    } else {
      contentHeight = this.layoutBlockChildren(box, element, style,
        childCbHeight, ctx);
    }
    if (specifiedContentHeight !== null) contentHeight = specifiedContentHeight;
    const clampedBorderHeight = this.clampHeight(style,
      contentHeight + verticalExtra, ctx.cbHeight);
    contentHeight = Math.max(0, clampedBorderHeight - verticalExtra);
    box.contentHeight = contentHeight;
    box.height = contentHeight + verticalExtra;
    if (display === "list-item") this.attachMarker(box, element, style);
    if (style.keyword("position") === "relative" && !ctx.ignoreRelative) {
      const left = this.length(style, "left", ctx.cbWidth);
      const right = this.length(style, "right", ctx.cbWidth);
      const top = this.length(style, "top", ctx.cbHeight);
      const bottom = this.length(style, "bottom", ctx.cbHeight);
      const dx = left !== null ? left : right !== null ? -right : 0;
      const dy = top !== null ? top : bottom !== null ? -bottom : 0;
      if (dx || dy) box.translate(dx, dy);
    }
    box.scrollWidth = Math.max(box.contentWidth,
      ...box.children.map((c) => c.x + c.width - box.contentX), 0);
    box.scrollHeight = Math.max(box.contentHeight,
      ...box.children.map((c) => c.y + c.height - box.contentY), 0);
    element._layoutBox = box;
    return box;
  }
  layoutReplacedContent(box, element, style) {
    if (element.localName === "button") return;
    box.replaced = true;
    if (element.localName === "textarea") {
      const runs = [{ kind: "text",
        run: new TextRun(element.value || "", style, element) }];
      box.lines = breakTextIntoLines(runs, box.contentWidth,
        { whiteSpace: "pre-wrap" });
      box.lines.forEach((line, idx) => {
        line.x = box.contentX;
        line.y = box.contentY + idx * (line.height || 16);
        let fx = line.x;
        for (const frag of line.fragments) {
          frag.x = fx;
          frag.y = line.y;
          fx += frag.width;
        }
      });
    }
  }
  attachMarker(box, element, style) {
    const parent = element.parentElement;
    let index = 1;
    if (parent) {
      const items = parent.children.filter((el) =>
        this.styleOf(el)?.keyword("display") === "list-item");
      index = items.indexOf(element) + 1;
      const start = parseInt(parent.getAttribute("start"), 10);
      if (!Number.isNaN(start)) index += start - 1;
      if (parent.hasAttribute("reversed")) {
        index = items.length - items.indexOf(element) +
          (Number.isNaN(start) ? 0 : start - items.length);
      }
    }
    const value = parseInt(element.getAttribute("value"), 10);
    if (!Number.isNaN(value)) index = value;
    const type = style.getPropertyValue("list-style-type").trim() || "disc";
    box.marker = { text: listMarker(type, index), index, type };
  }
  childCategory(child) {
    if (child.nodeType === 3) {
      return child.data.trim() === "" ? "space" : "inline";
    }
    if (child.nodeType !== 1) return "none";
    const style = this.styleOf(child);
    if (!style) return "none";
    const display = style.keyword("display");
    if (display === "none") return "none";
    const position = style.keyword("position");
    if (position === "absolute" || position === "fixed") return "absolute";
    if (style.keyword("float") !== "none") return "float";
    if (child.localName === "br") return "inline";
    if (BLOCK_DISPLAYS.has(display) || display === "table-row" ||
        display === "table-cell") return "block";
    return "inline";
  }
  layoutBlockChildren(box, element, style, cbHeight, ctx = {}) {
    let cursorY = box.contentY;
    let prevMarginBottom = null;
    let inlineGroup = [];
    const positionedAncestor = style.keyword("position") !== "static" ?
      box : ctx.containingBlock || null;
    const collapseTop = box.border.top === 0 && box.padding.top === 0 &&
      style.keyword("overflow-y") === "visible" &&
      !ctx.isAbsolute && element.localName !== "html";
    const flushInline = () => {
      if (!inlineGroup.length) return 0;
      const height = this.layoutInlineGroup(box, inlineGroup, cursorY,
        style, positionedAncestor);
      inlineGroup = [];
      return height;
    };
    let firstInFlow = true;
    for (const child of element.childNodes) {
      const category = this.childCategory(child);
      if (category === "none") continue;
      if (category === "space") {
        if (inlineGroup.length) inlineGroup.push(child);
        continue;
      }
      if (category === "inline") {
        inlineGroup.push(child);
        continue;
      }
      const inlineHeight = flushInline();
      if (inlineHeight > 0) {
        cursorY += inlineHeight;
        prevMarginBottom = 0;
        firstInFlow = false;
      }
      if (category === "absolute") {
        this.deferredAbsolute.push({ element: child,
          containingBox: positionedAncestor, parentBox: box,
          staticX: box.contentX, staticY: cursorY });
        continue;
      }
      if (category === "float") {
        const floatBox = this.layoutFloat(box, child, cursorY,
          positionedAncestor);
        floatBox.parent = box;
        box.children.push(floatBox);
        continue;
      }
      const childStyle = this.styleOf(child);
      const childEdges = this.edges(childStyle, box.contentWidth);
      let childMarginTop = childEdges.margin.top === "auto" ?
        0 : childEdges.margin.top;
      if (childStyle.keyword("clear") !== "none") {
        const clearY = this.clearanceY(childStyle.keyword("clear"));
        if (clearY > cursorY) cursorY = clearY;
      }
      let gap;
      if (firstInFlow && collapseTop) {
        gap = 0;
        box._collapsedMarginTop = collapseMargins(box.margin.top, childMarginTop);
      } else if (prevMarginBottom !== null) {
        gap = collapseMargins(prevMarginBottom, childMarginTop);
      } else {
        gap = childMarginTop;
      }
      const childBox = this.layoutElement(child, {
        cbX: box.contentX, cbY: cursorY + gap - childMarginTop,
        cbWidth: box.contentWidth, cbHeight,
        containingBlock: positionedAncestor,
      });
      childBox.parent = box;
      box.children.push(childBox);
      const isEmpty = childBox.height === 0 && childBox.children.length === 0 &&
        childBox.lines.length === 0 && childBox.border.top === 0 &&
        childBox.border.bottom === 0 && childBox.padding.top === 0 &&
        childBox.padding.bottom === 0;
      if (isEmpty) {
        prevMarginBottom = collapseMargins(gap, childBox.margin.bottom);
        cursorY = childBox.y;
      } else {
        cursorY = childBox.y + childBox.height;
        prevMarginBottom = childBox.margin.bottom;
      }
      firstInFlow = false;
    }
    const tailHeight = flushInline();
    if (tailHeight > 0) {
      cursorY += tailHeight;
      prevMarginBottom = 0;
    }
    const collapseBottom = box.border.bottom === 0 && box.padding.bottom === 0 &&
      style.keyword("overflow-y") === "visible" && !ctx.isAbsolute &&
      element.localName !== "html";
    let contentHeight = cursorY - box.contentY;
    if (prevMarginBottom !== null && !collapseBottom) {
      contentHeight += prevMarginBottom;
    } else if (prevMarginBottom !== null) {
      box._collapsedMarginBottom = collapseMargins(box.margin.bottom,
        prevMarginBottom);
    }
    if (element.localName === "button") {
      const runs = this.collectInlineItems(element, style, box,
        positionedAncestor);
      box.lines = breakTextIntoLines(runs, box.contentWidth,
        { whiteSpace: style.keyword("white-space") });
      let y = box.contentY;
      for (const line of box.lines) {
        this.positionLine(line, box, y, style);
        y += line.height;
      }
      contentHeight = Math.max(contentHeight, y - box.contentY);
    }
    return Math.max(0, contentHeight);
  }
  layoutFloat(parentBox, element, cursorY, containingBlock) {
    const style = this.styleOf(element);
    const side = style.keyword("float");
    const floatBox = this.layoutElement(element, {
      cbX: 0, cbY: 0, cbWidth: parentBox.contentWidth,
      cbHeight: null, shrinkToFit: true, containingBlock,
    });
    let y = cursorY;
    let x;
    while (true) {
      const intrusion = this.floatIntrusion(y, floatBox.marginBoxHeight,
        parentBox);
      const available = parentBox.contentWidth - intrusion.left -
        intrusion.right;
      if (floatBox.marginBoxWidth <= available || intrusion.left +
          intrusion.right === 0) {
        x = side === "left" ?
          parentBox.contentX + intrusion.left :
          parentBox.contentX + parentBox.contentWidth - intrusion.right -
            floatBox.marginBoxWidth;
        break;
      }
      const nextY = Math.min(...this.floats
        .filter((f) => f.y + f.height > y)
        .map((f) => f.y + f.height));
      if (!Number.isFinite(nextY) || nextY <= y) {
        x = side === "left" ? parentBox.contentX :
          parentBox.contentX + parentBox.contentWidth - floatBox.marginBoxWidth;
        break;
      }
      y = nextY;
    }
    floatBox.translate(x, y);
    this.floats.push({ side, x: floatBox.x - floatBox.margin.left,
      y: floatBox.y - floatBox.margin.top,
      width: floatBox.marginBoxWidth, height: floatBox.marginBoxHeight,
      box: floatBox });
    return floatBox;
  }
  floatIntrusion(y, height, parentBox) {
    let left = 0;
    let right = 0;
    for (const f of this.floats) {
      if (f.y < y + height && f.y + f.height > y) {
        if (f.side === "left") {
          left = Math.max(left, f.x + f.width - parentBox.contentX);
        } else {
          right = Math.max(right,
            parentBox.contentX + parentBox.contentWidth - f.x);
        }
      }
    }
    return { left: Math.max(0, left), right: Math.max(0, right) };
  }
  clearanceY(clear) {
    let y = 0;
    for (const f of this.floats) {
      if (clear === "both" || f.side === clear) {
        y = Math.max(y, f.y + f.height);
      }
    }
    return y;
  }
  collectInlineItems(element, style, parentBox, containingBlock) {
    const items = [];
    const walk = (node, currentStyle, ownerElement) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          if (child.data) {
            items.push({ kind: "text",
              run: new TextRun(child.data, currentStyle, child),
              element: ownerElement });
          }
          continue;
        }
        if (child.nodeType !== 1) continue;
        const childStyle = this.styleOf(child);
        if (!childStyle || childStyle.keyword("display") === "none") continue;
        const position = childStyle.keyword("position");
        if (position === "absolute" || position === "fixed") {
          this.deferredAbsolute.push({ element: child,
            containingBox: containingBlock, parentBox,
            staticX: parentBox.contentX, staticY: parentBox.contentY });
          continue;
        }
        if (child.localName === "br") {
          items.push({ kind: "break", width: 0,
            lineHeight: currentStyle.fontSizePx * 1.2 });
          continue;
        }
        const display = childStyle.keyword("display");
        const isAtomic = display !== "inline" ||
          REPLACED_TAGS.has(child.localName);
        if (isAtomic) {
          const atomicBox = this.layoutElement(child, {
            cbX: 0, cbY: 0, cbWidth: parentBox.contentWidth,
            cbHeight: null, shrinkToFit: display !== "block",
            containingBlock,
          });
          atomicBox.parent = parentBox;
          parentBox.children.push(atomicBox);
          items.push({ kind: "atomic", box: atomicBox,
            width: atomicBox.marginBoxWidth,
            height: atomicBox.marginBoxHeight, element: child });
        } else {
          const padLeft = this.length(childStyle, "padding-left",
            parentBox.contentWidth) || 0;
          const padRight = this.length(childStyle, "padding-right",
            parentBox.contentWidth) || 0;
          const marginLeft = this.length(childStyle, "margin-left",
            parentBox.contentWidth) || 0;
          const marginRight = this.length(childStyle, "margin-right",
            parentBox.contentWidth) || 0;
          if (marginLeft + padLeft > 0) {
            items.push({ kind: "atomic", box: null,
              width: marginLeft + padLeft, height: 0, element: child,
              spacer: true });
          }
          walk(child, childStyle, child);
          if (marginRight + padRight > 0) {
            items.push({ kind: "atomic", box: null,
              width: marginRight + padRight, height: 0, element: child,
              spacer: true });
          }
        }
      }
    };
    walk(element, style, element);
    return items;
  }
  layoutInlineGroup(box, nodes, startY, style, containingBlock) {
    const holder = { childNodes: nodes };
    const items = [];
    for (const node of nodes) {
      if (node.nodeType === 3) {
        items.push({ kind: "text", run: new TextRun(node.data, style, node),
          element: box.element });
      } else {
        const wrapper = { childNodes: [node] };
        const sub = this.collectInlineItems(wrapper, style, box,
          containingBlock);
        items.push(...sub);
      }
    }
    void holder;
    const whiteSpace = style.keyword("white-space");
    const textIndent = this.length(style, "text-indent", box.contentWidth) || 0;
    let y = startY;
    let remaining = items;
    let firstLine = true;
    let totalHeight = 0;
    const initialIntrusion = this.floatIntrusion(y,
      style.fontSizePx * 1.2, box);
    if (initialIntrusion.left === 0 && initialIntrusion.right === 0 &&
        this.floats.length === 0) {
      const available = Math.max(0, box.contentWidth - textIndent);
      const lines = breakTextIntoLines(items, available, {
        whiteSpace,
        overflowWrap: style.keyword("overflow-wrap"),
        wordBreak: style.keyword("word-break"),
      });
      lines.forEach((line, idx) => {
        line.x = box.contentX + (idx === 0 ? textIndent : 0);
        this.positionLine(line, box, y, style,
          idx === 0 ? available : box.contentWidth);
        box.lines.push(line);
        y += line.height;
        totalHeight += line.height;
      });
      return totalHeight;
    }
    while (remaining.length) {
      const intrusion = this.floatIntrusion(y, style.fontSizePx * 1.2, box);
      const indent = firstLine ? textIndent : 0;
      const available = Math.max(0, box.contentWidth - intrusion.left -
        intrusion.right - indent);
      const lines = breakTextIntoLines(remaining, available, {
        whiteSpace,
        overflowWrap: style.keyword("overflow-wrap"),
        wordBreak: style.keyword("word-break"),
      });
      if (!lines.length) break;
      const line = lines[0];
      line.x = box.contentX + intrusion.left + indent;
      this.positionLine(line, box, y, style, available);
      box.lines.push(line);
      y += line.height;
      totalHeight += line.height;
      firstLine = false;
      const consumed = countConsumedFragments(line);
      if (lines.length === 1) break;
      const beforeCount = remaining.length;
      const beforeText = remaining.map((it) => it.run?.text || "").join("");
      remaining = sliceItemsAfter(remaining, line);
      const afterText = remaining.map((it) => it.run?.text || "").join("");
      if (remaining.length === beforeCount && afterText === beforeText) break;
      if (!remaining.length || consumed === 0 && lines.length > 1 &&
          totalHeight > 100000) break;
      if (totalHeight > 1000000) break;
    }
    return totalHeight;
  }
  positionLine(line, box, y, style, availableWidth = box.contentWidth) {
    const align = style.keyword("text-align");
    const direction = style.keyword("direction");
    let startX = line.x || box.contentX;
    const extra = Math.max(0, availableWidth - line.width);
    if (align === "center") startX += extra / 2;
    else if (align === "right" || align === "end" && direction === "ltr" ||
        align === "start" && direction === "rtl") startX += extra;
    line.y = y;
    line.x = startX;
    let x = startX;
    const justifyExtra = align === "justify" && extra > 0 ?
      extra / Math.max(1, line.fragments.filter((f) =>
        f.kind === "text" && /\s/.test(f.text)).length) : 0;
    for (const frag of line.fragments) {
      frag.x = x;
      if (frag.kind === "text") {
        frag.y = y + line.baseline - frag.run.ascent;
      } else if (frag.kind === "atomic" && frag.box) {
        const va = frag.box.style?.keyword("vertical-align") || "baseline";
        let fragY;
        if (va === "top") fragY = y;
        else if (va === "bottom") fragY = y + line.height - frag.height;
        else if (va === "middle") fragY = y + (line.height - frag.height) / 2;
        else fragY = y + line.baseline - frag.height * 0.8;
        frag.y = fragY;
        frag.box.translate(x + frag.box.margin.left - frag.box.x,
          fragY + frag.box.margin.top - frag.box.y);
      } else {
        frag.y = y;
      }
      x += frag.width;
      if (justifyExtra && frag.kind === "text" && /\s/.test(frag.text)) {
        x += justifyExtra;
      }
    }
  }
  measureContentWidth(element, mode) {
    const style = this.styleOf(element);
    if (!style || style.keyword("display") === "none") return 0;
    const widthSpec = this.length(style, "width", null);
    const edges = this.edges(style, 0);
    const extra = edges.padding.left + edges.padding.right +
      edges.border.left + edges.border.right;
    if (widthSpec !== null && element.parentElement) {
      return style.keyword("box-sizing") === "border-box" ?
        Math.max(0, widthSpec - extra) : widthSpec;
    }
    const intrinsic = this.intrinsicSize(element, style);
    if (REPLACED_TAGS.has(element.localName) && intrinsic &&
        element.localName !== "button") {
      return intrinsic.width;
    }
    const display = style.keyword("display");
    if (display === "flex" || display === "inline-flex") {
      const items = this.flexItems(element);
      const gap = this.length(style, "column-gap", null) || 0;
      const widths = items.map((item) =>
        this.measureOuterWidth(item, mode));
      if (style.keyword("flex-direction").startsWith("row")) {
        if (mode === "min" && style.keyword("flex-wrap") !== "nowrap") {
          return Math.max(0, ...widths);
        }
        return widths.reduce((a, b) => a + b, 0) +
          gap * Math.max(0, widths.length - 1);
      }
      return Math.max(0, ...widths);
    }
    if (display === "grid" || display === "inline-grid") {
      const tracks = parseGridTemplate(
        style.getPropertyValue("grid-template-columns"));
      const items = this.inFlowChildren(element);
      let total = 0;
      tracks.forEach((track, idx) => {
        if (track.type === "length") {
          total += parseLength(track.value, { fontSize: style.fontSizePx }) || 0;
        } else {
          const inColumn = items.filter((_, i) =>
            i % Math.max(1, tracks.length) === idx);
          total += Math.max(0, ...inColumn.map((el) =>
            this.measureOuterWidth(el, mode)));
        }
      });
      return total;
    }
    let maxBlock = 0;
    let inlineItems = [];
    const flush = () => {
      if (!inlineItems.length) return;
      const measured = measureRuns(inlineItems);
      const value = mode === "min" ? measured.minContent : measured.maxContent;
      maxBlock = Math.max(maxBlock, value);
      inlineItems = [];
    };
    for (const child of element.childNodes) {
      const category = this.childCategory(child);
      if (category === "inline" || category === "space") {
        if (child.nodeType === 3) {
          inlineItems.push({ kind: "text",
            run: new TextRun(child.data, style, child) });
        } else {
          inlineItems.push(...this.measureInlineItems(child, style));
        }
      } else if (category === "block" || category === "float") {
        flush();
        maxBlock = Math.max(maxBlock, this.measureOuterWidth(child, mode));
      }
    }
    flush();
    if (element.localName === "button") {
      const metrics = FontMetrics.fromStyle(style);
      maxBlock = Math.max(maxBlock, metrics.measure(element.textContent.trim()));
    }
    return maxBlock;
  }
  measureInlineItems(element, parentStyle) {
    const style = this.styleOf(element);
    if (!style) return [];
    if (element.localName === "br") return [{ kind: "break", width: 0 }];
    const display = style.keyword("display");
    if (display !== "inline" || REPLACED_TAGS.has(element.localName)) {
      return [{ kind: "atomic",
        width: this.measureOuterWidth(element, "max"),
        height: 0, element }];
    }
    const items = [];
    for (const child of element.childNodes) {
      if (child.nodeType === 3) {
        items.push({ kind: "text", run: new TextRun(child.data, style, child) });
      } else if (child.nodeType === 1) {
        items.push(...this.measureInlineItems(child, style));
      }
    }
    void parentStyle;
    return items;
  }
  measureOuterWidth(element, mode) {
    const style = this.styleOf(element);
    if (!style) return 0;
    const edges = this.edges(style, 0);
    const margin = (edges.margin.left === "auto" ? 0 : edges.margin.left) +
      (edges.margin.right === "auto" ? 0 : edges.margin.right);
    return this.measureContentWidth(element, mode) + edges.padding.left +
      edges.padding.right + edges.border.left + edges.border.right + margin;
  }
  inFlowChildren(element) {
    return element.children.filter((child) => {
      const style = this.styleOf(child);
      if (!style || style.keyword("display") === "none") return false;
      const position = style.keyword("position");
      return position !== "absolute" && position !== "fixed";
    });
  }
  flexItems(element) {
    const items = this.inFlowChildren(element);
    return items.sort((a, b) => {
      const oa = parseInt(this.styleOf(a).getPropertyValue("order")) || 0;
      const ob = parseInt(this.styleOf(b).getPropertyValue("order")) || 0;
      return oa - ob;
    });
  }
  layoutFlex(box, element, style, specifiedHeight) {
    const direction = style.keyword("flex-direction");
    const isRow = direction.startsWith("row");
    const reverse = direction.endsWith("reverse");
    const wrap = style.keyword("flex-wrap");
    const rowGap = this.length(style, "row-gap", box.contentWidth) || 0;
    const colGap = this.length(style, "column-gap", box.contentWidth) || 0;
    const mainGap = isRow ? colGap : rowGap;
    const crossGap = isRow ? rowGap : colGap;
    const justify = style.keyword("justify-content");
    const alignItems = style.keyword("align-items");
    const alignContent = style.keyword("align-content");
    const positionedAncestor = style.keyword("position") !== "static" ?
      box : null;
    for (const child of element.children) {
      const cs = this.styleOf(child);
      if (cs && (cs.keyword("position") === "absolute" ||
          cs.keyword("position") === "fixed")) {
        this.deferredAbsolute.push({ element: child,
          containingBox: positionedAncestor, parentBox: box,
          staticX: box.contentX, staticY: box.contentY });
      }
    }
    const items = this.flexItems(element);
    const anonymousText = [...element.childNodes]
      .filter((n) => n.nodeType === 3 && n.data.trim());
    const entries = [];
    for (const textNode of anonymousText) {
      const run = new TextRun(textNode.data.trim(), style, textNode);
      entries.push({ element: null, textNode, run,
        baseMain: run.width, baseCross: run.metrics.size * 1.2,
        grow: 0, shrink: 1, marginMain: 0, marginCross: 0 });
    }
    for (const item of items) {
      const itemStyle = this.styleOf(item);
      const basisRaw = itemStyle.getPropertyValue("flex-basis").trim()
        .toLowerCase();
      let basis = null;
      if (basisRaw !== "auto" && basisRaw !== "content") {
        basis = this.length(itemStyle, "flex-basis",
          isRow ? box.contentWidth : specifiedHeight);
      }
      const edges = this.edges(itemStyle, box.contentWidth);
      const extraMain = isRow ?
        edges.padding.left + edges.padding.right + edges.border.left +
          edges.border.right :
        edges.padding.top + edges.padding.bottom + edges.border.top +
          edges.border.bottom;
      let baseMain;
      if (basis !== null) {
        baseMain = itemStyle.keyword("box-sizing") === "border-box" ?
          Math.max(0, basis - extraMain) : basis;
      } else if (isRow) {
        const widthSpec = this.length(itemStyle, "width", box.contentWidth);
        baseMain = widthSpec !== null ?
          (itemStyle.keyword("box-sizing") === "border-box" ?
            Math.max(0, widthSpec - extraMain) : widthSpec) :
          this.measureContentWidth(item, "max");
      } else {
        baseMain = null;
      }
      entries.push({ element: item, style: itemStyle, baseMain,
        grow: parseFloat(itemStyle.getPropertyValue("flex-grow")) || 0,
        shrink: parseFloat(itemStyle.getPropertyValue("flex-shrink")) ?? 1,
        edges });
    }
    const containerMain = isRow ? box.contentWidth : specifiedHeight;
    const lines = [];
    let currentLine = [];
    let currentMain = 0;
    const entryOuterMain = (entry) => {
      if (!entry.element) return entry.baseMain;
      const m = entry.edges.margin;
      const margins = isRow ?
        (m.left === "auto" ? 0 : m.left) + (m.right === "auto" ? 0 : m.right) :
        (m.top === "auto" ? 0 : m.top) + (m.bottom === "auto" ? 0 : m.bottom);
      const extra = isRow ?
        entry.edges.padding.left + entry.edges.padding.right +
          entry.edges.border.left + entry.edges.border.right :
        entry.edges.padding.top + entry.edges.padding.bottom +
          entry.edges.border.top + entry.edges.border.bottom;
      return (entry.baseMain ?? 0) + extra + margins;
    };
    for (const entry of entries) {
      const outer = entryOuterMain(entry);
      const gap = currentLine.length ? mainGap : 0;
      if (wrap !== "nowrap" && isRow && containerMain !== null &&
          currentLine.length && currentMain + gap + outer > containerMain) {
        lines.push(currentLine);
        currentLine = [entry];
        currentMain = outer;
      } else {
        currentLine.push(entry);
        currentMain += gap + outer;
      }
    }
    if (currentLine.length) lines.push(currentLine);
    if (!lines.length) lines.push([]);
    let crossCursor = 0;
    const lineCrossSizes = [];
    const laidLines = [];
    for (const line of lines) {
      let totalBase = line.reduce((sum, e) => sum + entryOuterMain(e), 0) +
        mainGap * Math.max(0, line.length - 1);
      let free = containerMain === null ? 0 : containerMain - totalBase;
      if (free > 0) {
        const totalGrow = line.reduce((sum, e) => sum + e.grow, 0);
        if (totalGrow > 0) {
          for (const entry of line) {
            if (entry.grow > 0 && entry.baseMain !== null) {
              entry.finalMain = entry.baseMain + free * entry.grow / totalGrow;
            }
          }
          free = 0;
        }
      } else if (free < 0) {
        const scaled = line.reduce((sum, e) =>
          sum + e.shrink * (e.baseMain ?? 0), 0);
        if (scaled > 0) {
          for (const entry of line) {
            if (entry.baseMain !== null) {
              const reduction = -free * (entry.shrink * entry.baseMain) / scaled;
              entry.finalMain = Math.max(0, entry.baseMain - reduction);
            }
          }
          free = 0;
        }
      }
      for (const entry of line) {
        if (entry.finalMain === undefined) entry.finalMain = entry.baseMain;
      }
      const laid = [];
      for (const entry of line) {
        if (!entry.element) {
          laid.push({ entry, box: null, main: entry.baseMain,
            cross: entry.baseCross });
          continue;
        }
        const childBox = this.layoutElement(entry.element, {
          cbX: 0, cbY: 0,
          cbWidth: isRow ? box.contentWidth : box.contentWidth,
          cbHeight: isRow ? specifiedHeight : containerMain,
          shrinkToFit: isRow,
          forcedContentWidth: isRow ? entry.finalMain : null,
          forcedContentHeight: !isRow && entry.finalMain !== null ?
            entry.finalMain : null,
          containingBlock: positionedAncestor,
        });
        childBox.parent = box;
        box.children.push(childBox);
        laid.push({ entry, box: childBox,
          main: isRow ? childBox.marginBoxWidth : childBox.marginBoxHeight,
          cross: isRow ? childBox.marginBoxHeight : childBox.marginBoxWidth });
      }
      let lineCross = Math.max(0, ...laid.map((l) => l.cross));
      if (!isRow) lineCross = box.contentWidth;
      if (isRow && lines.length === 1 && specifiedHeight !== null) {
        lineCross = specifiedHeight;
      }
      lineCrossSizes.push(lineCross);
      laidLines.push({ laid, free, lineCross });
    }
    let totalCross = lineCrossSizes.reduce((a, b) => a + b, 0) +
      crossGap * Math.max(0, lines.length - 1);
    const containerCross = isRow ? specifiedHeight : box.contentWidth;
    let crossFree = containerCross === null ? 0 : containerCross - totalCross;
    let crossStart = 0;
    let crossExtraGap = 0;
    if (crossFree > 0 && lines.length) {
      if (alignContent === "center") crossStart = crossFree / 2;
      else if (alignContent === "flex-end" || alignContent === "end") {
        crossStart = crossFree;
      } else if (alignContent === "space-between" && lines.length > 1) {
        crossExtraGap = crossFree / (lines.length - 1);
      } else if (alignContent === "space-around") {
        crossExtraGap = crossFree / lines.length;
        crossStart = crossExtraGap / 2;
      } else if (alignContent === "stretch" && isRow) {
        const add = crossFree / lines.length;
        for (let i = 0; i < lineCrossSizes.length; i++) {
          lineCrossSizes[i] += add;
          laidLines[i].lineCross += add;
        }
        totalCross = containerCross;
      }
    }
    crossCursor = crossStart;
    laidLines.forEach(({ laid, free, lineCross }, lineIdx) => {
      const totalMain = laid.reduce((sum, l) => sum + l.main, 0) +
        mainGap * Math.max(0, laid.length - 1);
      let mainFree = containerMain === null ? 0 : containerMain - totalMain;
      if (mainFree < 0) mainFree = 0;
      let mainStart = 0;
      let mainExtraGap = 0;
      const effectiveJustify = reverse ?
        flipJustify(justify) : justify;
      if (effectiveJustify === "center") mainStart = mainFree / 2;
      else if (effectiveJustify === "flex-end" || effectiveJustify === "end") {
        mainStart = mainFree;
      } else if (effectiveJustify === "space-between" && laid.length > 1) {
        mainExtraGap = mainFree / (laid.length - 1);
      } else if (effectiveJustify === "space-around" && laid.length) {
        mainExtraGap = mainFree / laid.length;
        mainStart = mainExtraGap / 2;
      } else if (effectiveJustify === "space-evenly" && laid.length) {
        mainExtraGap = mainFree / (laid.length + 1);
        mainStart = mainExtraGap;
      }
      let mainCursor = mainStart;
      const ordered = reverse ? [...laid].reverse() : laid;
      for (const item of ordered) {
        const alignSelf = item.entry.style ?
          item.entry.style.keyword("align-self") : "auto";
        const align = alignSelf !== "auto" ? alignSelf : alignItems;
        let crossOffset = 0;
        if (align === "center") crossOffset = (lineCross - item.cross) / 2;
        else if (align === "flex-end" || align === "end" ||
            align === "self-end") crossOffset = lineCross - item.cross;
        else if (align === "baseline" && isRow) {
          crossOffset = Math.max(0, lineCross * 0.8 - item.cross * 0.8);
        }
        if (item.box) {
          if ((align === "stretch" || align === "normal") && isRow &&
              item.entry.style.getPropertyValue("height").trim() === "auto") {
            const target = Math.max(0, lineCross - item.box.margin.top -
              item.box.margin.bottom - item.box.padding.top -
              item.box.padding.bottom - item.box.border.top -
              item.box.border.bottom);
            item.box.contentHeight = target;
            item.box.height = target + item.box.padding.top +
              item.box.padding.bottom + item.box.border.top +
              item.box.border.bottom;
          }
          if ((align === "stretch" || align === "normal") && !isRow &&
              item.entry.style.getPropertyValue("width").trim() === "auto") {
            const target = Math.max(0, lineCross - item.box.margin.left -
              item.box.margin.right - item.box.padding.left -
              item.box.padding.right - item.box.border.left -
              item.box.border.right);
            item.box.contentWidth = target;
            item.box.width = target + item.box.padding.left +
              item.box.padding.right + item.box.border.left +
              item.box.border.right;
          }
          const targetX = isRow ?
            box.contentX + mainCursor + item.box.margin.left :
            box.contentX + crossCursor + crossOffset + item.box.margin.left;
          const targetY = isRow ?
            box.contentY + crossCursor + crossOffset + item.box.margin.top :
            box.contentY + mainCursor + item.box.margin.top;
          item.box.translate(targetX - item.box.x, targetY - item.box.y);
        } else if (item.entry.run) {
          const line = { fragments: [{ kind: "text",
            text: item.entry.run.text, run: item.entry.run,
            width: item.entry.run.width,
            x: box.contentX + (isRow ? mainCursor : crossCursor),
            y: box.contentY + (isRow ? crossCursor : mainCursor),
            lineHeight: item.entry.baseCross }],
            width: item.entry.run.width, height: item.entry.baseCross,
            x: box.contentX + (isRow ? mainCursor : crossCursor),
            y: box.contentY + (isRow ? crossCursor : mainCursor),
            baseline: item.entry.baseCross * 0.8, ascent: 0, descent: 0 };
          box.lines.push(line);
        }
        mainCursor += item.main + mainGap + mainExtraGap;
      }
      crossCursor += lineCross + crossGap + crossExtraGap;
      void lineIdx;
      void free;
    });
    if (isRow) return specifiedHeight ?? totalCross;
    const mainTotal = Math.max(0, ...laidLines.map(({ laid }) =>
      laid.reduce((sum, l) => sum + l.main, 0) +
        mainGap * Math.max(0, laid.length - 1)));
    return specifiedHeight ?? mainTotal;
  }
  layoutGrid(box, element, style, specifiedHeight) {
    const colGap = this.length(style, "column-gap", box.contentWidth) || 0;
    const rowGap = this.length(style, "row-gap", box.contentWidth) || 0;
    let colTracks = parseGridTemplate(
      style.getPropertyValue("grid-template-columns"));
    let rowTracks = parseGridTemplate(
      style.getPropertyValue("grid-template-rows"));
    const items = this.inFlowChildren(element)
      .sort((a, b) => (parseInt(this.styleOf(a).getPropertyValue("order")) || 0) -
        (parseInt(this.styleOf(b).getPropertyValue("order")) || 0));
    for (const child of element.children) {
      const cs = this.styleOf(child);
      if (cs && (cs.keyword("position") === "absolute" ||
          cs.keyword("position") === "fixed")) {
        this.deferredAbsolute.push({ element: child, containingBox: null,
          parentBox: box, staticX: box.contentX, staticY: box.contentY });
      }
    }
    const placements = items.map((item) => {
      const itemStyle = this.styleOf(item);
      return { element: item, style: itemStyle,
        col: parseGridLine(itemStyle.getPropertyValue("grid-column")),
        row: parseGridLine(itemStyle.getPropertyValue("grid-row")) };
    });
    const explicitCols = colTracks.length;
    const neededCols = Math.max(explicitCols, 1,
      ...placements.map((p) => (p.col.start ?? 1) + p.col.span - 1));
    while (colTracks.length < neededCols) colTracks.push({ type: "auto" });
    const occupied = new Set();
    const key = (r, c) => `${r},${c}`;
    let autoRow = 1;
    let autoCol = 1;
    for (const p of placements) {
      if (p.col.start !== null && p.row.start !== null) {
        p.colStart = p.col.start;
        p.rowStart = p.row.start;
      } else if (p.row.start !== null) {
        p.rowStart = p.row.start;
        let c = 1;
        while (!areaFree(occupied, p.rowStart, c, p.row.span, p.col.span)) c++;
        p.colStart = c;
      } else if (p.col.start !== null) {
        p.colStart = p.col.start;
        let r = 1;
        while (!areaFree(occupied, r, p.colStart, p.row.span, p.col.span)) r++;
        p.rowStart = r;
      } else {
        while (true) {
          if (autoCol + p.col.span - 1 > colTracks.length) {
            autoCol = 1;
            autoRow++;
            continue;
          }
          if (areaFree(occupied, autoRow, autoCol, p.row.span, p.col.span)) {
            break;
          }
          autoCol++;
        }
        p.rowStart = autoRow;
        p.colStart = autoCol;
        autoCol += p.col.span;
      }
      for (let r = p.rowStart; r < p.rowStart + p.row.span; r++) {
        for (let c = p.colStart; c < p.colStart + p.col.span; c++) {
          occupied.add(key(r, c));
        }
      }
    }
    const rowCount = Math.max(rowTracks.length, 1,
      ...placements.map((p) => p.rowStart + p.row.span - 1));
    while (rowTracks.length < rowCount) rowTracks.push({ type: "auto" });
    const colWidths = this.resolveTracks(colTracks, box.contentWidth, colGap,
      placements, "col", style);
    const justifyContent = style.keyword("justify-content");
    const totalColWidth = colWidths.reduce((a, b) => a + b, 0) +
      colGap * Math.max(0, colWidths.length - 1);
    let colOffset = 0;
    let extraColGap = 0;
    const freeX = box.contentWidth - totalColWidth;
    if (freeX > 0) {
      if (justifyContent === "center") colOffset = freeX / 2;
      else if (justifyContent === "end" || justifyContent === "flex-end") {
        colOffset = freeX;
      } else if (justifyContent === "space-between" && colWidths.length > 1) {
        extraColGap = freeX / (colWidths.length - 1);
      } else if (justifyContent === "space-around") {
        extraColGap = freeX / colWidths.length;
        colOffset = extraColGap / 2;
      } else if (justifyContent === "space-evenly") {
        extraColGap = freeX / (colWidths.length + 1);
        colOffset = extraColGap;
      }
    }
    const colX = [];
    {
      let x = box.contentX + colOffset;
      for (const w of colWidths) {
        colX.push(x);
        x += w + colGap + extraColGap;
      }
    }
    const laid = [];
    for (const p of placements) {
      const areaWidth = colWidths.slice(p.colStart - 1,
        p.colStart - 1 + p.col.span).reduce((a, b) => a + b, 0) +
        colGap * (p.col.span - 1);
      const justifySelf = p.style.keyword("justify-self") !== "auto" &&
          p.style.getPropertyValue("justify-self") ?
        p.style.keyword("justify-self") : style.keyword("justify-items");
      const widthAuto = p.style.getPropertyValue("width").trim() === "auto";
      const stretchX = (justifySelf === "stretch" || justifySelf === "normal" ||
        justifySelf === "auto") && widthAuto;
      const childBox = this.layoutElement(p.element, {
        cbX: 0, cbY: 0, cbWidth: areaWidth, cbHeight: specifiedHeight,
        shrinkToFit: !stretchX,
        forcedContentWidth: stretchX ? Math.max(0, areaWidth -
          (this.edges(p.style, areaWidth).margin.left === "auto" ? 0 :
            this.edges(p.style, areaWidth).margin.left) -
          (this.edges(p.style, areaWidth).margin.right === "auto" ? 0 :
            this.edges(p.style, areaWidth).margin.right) -
          this.edges(p.style, areaWidth).padding.left -
          this.edges(p.style, areaWidth).padding.right -
          this.edges(p.style, areaWidth).border.left -
          this.edges(p.style, areaWidth).border.right) : null,
        containingBlock: null,
      });
      childBox.parent = box;
      box.children.push(childBox);
      laid.push({ placement: p, box: childBox, areaWidth });
    }
    const rowHeights = this.resolveRowTracks(rowTracks, specifiedHeight,
      rowGap, laid, style);
    const alignContent = style.keyword("align-content");
    const totalRowHeight = rowHeights.reduce((a, b) => a + b, 0) +
      rowGap * Math.max(0, rowHeights.length - 1);
    let rowOffset = 0;
    let extraRowGap = 0;
    if (specifiedHeight !== null) {
      const freeY = specifiedHeight - totalRowHeight;
      if (freeY > 0) {
        if (alignContent === "center") rowOffset = freeY / 2;
        else if (alignContent === "end" || alignContent === "flex-end") {
          rowOffset = freeY;
        } else if (alignContent === "space-between" && rowHeights.length > 1) {
          extraRowGap = freeY / (rowHeights.length - 1);
        } else if (alignContent === "space-around") {
          extraRowGap = freeY / rowHeights.length;
          rowOffset = extraRowGap / 2;
        }
      }
    }
    const rowY = [];
    {
      let y = box.contentY + rowOffset;
      for (const h of rowHeights) {
        rowY.push(y);
        y += h + rowGap + extraRowGap;
      }
    }
    for (const { placement: p, box: childBox, areaWidth } of laid) {
      const areaHeight = rowHeights.slice(p.rowStart - 1,
        p.rowStart - 1 + p.row.span).reduce((a, b) => a + b, 0) +
        rowGap * (p.row.span - 1);
      const justifySelf = p.style.getPropertyValue("justify-self") &&
          p.style.keyword("justify-self") !== "auto" ?
        p.style.keyword("justify-self") : style.keyword("justify-items");
      const alignSelf = p.style.keyword("align-self") !== "auto" ?
        p.style.keyword("align-self") : style.keyword("align-items");
      let offsetX = 0;
      if (justifySelf === "center") {
        offsetX = (areaWidth - childBox.marginBoxWidth) / 2;
      } else if (justifySelf === "end" || justifySelf === "flex-end" ||
          justifySelf === "right") {
        offsetX = areaWidth - childBox.marginBoxWidth;
      }
      let offsetY = 0;
      if (alignSelf === "center") {
        offsetY = (areaHeight - childBox.marginBoxHeight) / 2;
      } else if (alignSelf === "end" || alignSelf === "flex-end" ||
          alignSelf === "self-end") {
        offsetY = areaHeight - childBox.marginBoxHeight;
      } else if ((alignSelf === "stretch" || alignSelf === "normal" ||
          alignSelf === "auto") &&
          p.style.getPropertyValue("height").trim() === "auto") {
        const target = Math.max(0, areaHeight - childBox.margin.top -
          childBox.margin.bottom - childBox.padding.top -
          childBox.padding.bottom - childBox.border.top -
          childBox.border.bottom);
        childBox.contentHeight = target;
        childBox.height = target + childBox.padding.top +
          childBox.padding.bottom + childBox.border.top + childBox.border.bottom;
      }
      const targetX = colX[p.colStart - 1] + offsetX + childBox.margin.left;
      const targetY = rowY[p.rowStart - 1] + offsetY + childBox.margin.top;
      childBox.translate(targetX - childBox.x, targetY - childBox.y);
    }
    return specifiedHeight ?? totalRowHeight;
  }
  resolveTracks(tracks, available, gap, placements, axis, style) {
    const sizes = new Array(tracks.length).fill(null);
    let frTotal = 0;
    tracks.forEach((track, idx) => {
      if (track.type === "length") {
        sizes[idx] = parseLength(track.value, {
          fontSize: style.fontSizePx, rootFontSize: style.rootFontSizePx,
          viewportWidth: this.viewportWidth,
          viewportHeight: this.viewportHeight, percentBase: available,
        }) ?? 0;
      } else if (track.type === "fr") {
        frTotal += track.value;
      } else if (track.type === "minmax") {
        const maxFr = /([0-9.]+)fr/.exec(track.max);
        if (maxFr) {
          track._fr = parseFloat(maxFr[1]);
          frTotal += track._fr;
        } else {
          sizes[idx] = parseLength(track.max, {
            fontSize: style.fontSizePx, percentBase: available,
          }) ?? 0;
        }
        track._min = parseLength(track.min, {
          fontSize: style.fontSizePx, percentBase: available,
        }) ?? 0;
      } else if (track.type === "repeat-auto") {
        const inner = track.tracks[0] || { type: "auto" };
        sizes[idx] = inner.type === "length" ?
          parseLength(inner.value, { fontSize: style.fontSizePx,
            percentBase: available }) ?? 0 : 0;
      }
    });
    tracks.forEach((track, idx) => {
      if (sizes[idx] !== null) return;
      if (track.type === "fr" || track._fr) return;
      const inTrack = placements.filter((p) =>
        (axis === "col" ? p.colStart : p.rowStart) === idx + 1 &&
        (axis === "col" ? p.col.span : p.row.span) === 1);
      sizes[idx] = Math.max(0, ...inTrack.map((p) =>
        this.measureOuterWidth(p.element, "max")));
    });
    const gaps = gap * Math.max(0, tracks.length - 1);
    const fixed = sizes.reduce((sum, s) => sum + (s ?? 0), 0);
    const free = Math.max(0, available - fixed - gaps);
    tracks.forEach((track, idx) => {
      if (track.type === "fr") {
        sizes[idx] = frTotal ? free * track.value / frTotal : 0;
      } else if (track._fr) {
        sizes[idx] = Math.max(track._min || 0,
          frTotal ? free * track._fr / frTotal : 0);
      }
      if (sizes[idx] === null) sizes[idx] = 0;
    });
    return sizes;
  }
  resolveRowTracks(tracks, specifiedHeight, gap, laid, style) {
    const sizes = new Array(tracks.length).fill(null);
    let frTotal = 0;
    tracks.forEach((track, idx) => {
      if (track.type === "length") {
        sizes[idx] = parseLength(track.value, {
          fontSize: style.fontSizePx, rootFontSize: style.rootFontSizePx,
          viewportWidth: this.viewportWidth,
          viewportHeight: this.viewportHeight,
          percentBase: specifiedHeight,
        }) ?? 0;
      } else if (track.type === "fr") {
        if (specifiedHeight !== null) frTotal += track.value;
      } else if (track.type === "minmax") {
        const maxFr = /([0-9.]+)fr/.exec(track.max);
        if (maxFr && specifiedHeight !== null) {
          track._fr = parseFloat(maxFr[1]);
          frTotal += track._fr;
        }
        track._min = parseLength(track.min, {
          fontSize: style.fontSizePx, percentBase: specifiedHeight,
        }) ?? 0;
      }
    });
    tracks.forEach((track, idx) => {
      if (sizes[idx] !== null) return;
      if ((track.type === "fr" || track._fr) && specifiedHeight !== null) return;
      const inRow = laid.filter(({ placement }) =>
        placement.rowStart === idx + 1 && placement.row.span === 1);
      sizes[idx] = Math.max(track._min || 0,
        ...inRow.map(({ box }) => box.marginBoxHeight));
    });
    if (specifiedHeight !== null && frTotal > 0) {
      const gaps = gap * Math.max(0, tracks.length - 1);
      const fixed = sizes.reduce((sum, s) => sum + (s ?? 0), 0);
      const free = Math.max(0, specifiedHeight - fixed - gaps);
      tracks.forEach((track, idx) => {
        if (track.type === "fr") sizes[idx] = free * track.value / frTotal;
        else if (track._fr) {
          sizes[idx] = Math.max(track._min || 0, free * track._fr / frTotal);
        }
      });
    }
    return sizes.map((s) => s ?? 0);
  }
  layoutTable(box, element, style, specifiedHeight) {
    const spacingRaw = style.getPropertyValue("border-spacing");
    const spacingParts = spacingRaw.split(/\s+/).filter(Boolean);
    const spacingX = parseLength(spacingParts[0], {
      fontSize: style.fontSizePx }) ?? 2;
    const spacingY = parseLength(spacingParts[1] || spacingParts[0], {
      fontSize: style.fontSizePx }) ?? 2;
    const collapse = style.keyword("border-collapse") === "collapse";
    const gapX = collapse ? 0 : spacingX;
    const gapY = collapse ? 0 : spacingY;
    const rows = [];
    const collectRows = (node) => {
      for (const child of node.children) {
        const cs = this.styleOf(child);
        if (!cs || cs.keyword("display") === "none") continue;
        if (child.localName === "tr") rows.push(child);
        else if (["thead", "tbody", "tfoot"].includes(child.localName)) {
          collectRows(child);
        } else if (child.localName === "caption") {
          rows.unshift(child);
        }
      }
    };
    collectRows(element);
    const grid = [];
    let colCount = 0;
    rows.forEach((row, rowIdx) => {
      if (row.localName === "caption") {
        grid[rowIdx] = [{ element: row, colspan: 1, caption: true }];
        colCount = Math.max(colCount, 1);
        return;
      }
      grid[rowIdx] = grid[rowIdx] || [];
      let col = 0;
      for (const cell of row.children) {
        if (!["td", "th"].includes(cell.localName)) continue;
        while (grid[rowIdx][col]) col++;
        const colspan = Math.max(1,
          parseInt(cell.getAttribute("colspan"), 10) || 1);
        const rowspan = Math.max(1,
          parseInt(cell.getAttribute("rowspan"), 10) || 1);
        grid[rowIdx][col] = { element: cell, colspan, rowspan };
        for (let r = 1; r < rowspan; r++) {
          grid[rowIdx + r] = grid[rowIdx + r] || [];
          for (let c = 0; c < colspan; c++) {
            grid[rowIdx + r][col + c] = { spanned: true };
          }
        }
        col += colspan;
        colCount = Math.max(colCount, col);
      }
    });
    if (colCount === 0) return 0;
    const colWidths = new Array(colCount).fill(0);
    const specified = new Array(colCount).fill(null);
    for (const rowCells of grid) {
      if (!rowCells) continue;
      rowCells.forEach((cell, colIdx) => {
        if (!cell || cell.spanned || cell.caption) return;
        const cellStyle = this.styleOf(cell.element);
        const widthSpec = this.length(cellStyle, "width", box.contentWidth);
        if (widthSpec !== null && cell.colspan === 1) {
          specified[colIdx] = Math.max(specified[colIdx] || 0, widthSpec);
        }
        const measured = this.measureOuterWidth(cell.element, "max");
        if (cell.colspan === 1) {
          colWidths[colIdx] = Math.max(colWidths[colIdx], measured);
        }
      });
    }
    for (let i = 0; i < colCount; i++) {
      if (specified[i] !== null) colWidths[i] = specified[i];
    }
    const totalGaps = gapX * (colCount + 1);
    const totalCols = colWidths.reduce((a, b) => a + b, 0);
    const available = box.contentWidth - totalGaps;
    if (totalCols > available && totalCols > 0) {
      const scale = available / totalCols;
      for (let i = 0; i < colCount; i++) colWidths[i] *= scale;
    } else if (totalCols < available &&
        style.keyword("table-layout") !== "fixed") {
      const extra = (available - totalCols) / colCount;
      for (let i = 0; i < colCount; i++) colWidths[i] += extra;
    }
    let y = box.contentY + gapY;
    grid.forEach((rowCells, rowIdx) => {
      if (!rowCells) return;
      let rowHeight = 0;
      const laidCells = [];
      let x = box.contentX + gapX;
      rowCells.forEach((cell, colIdx) => {
        const cellWidth = colWidths.slice(colIdx, colIdx + (cell?.colspan || 1))
          .reduce((a, b) => a + b, 0) + gapX * ((cell?.colspan || 1) - 1);
        if (cell && !cell.spanned) {
          const cellBox = this.layoutElement(cell.element, {
            cbX: 0, cbY: 0, cbWidth: cellWidth, cbHeight: null,
            forcedContentWidth: cell.caption ? box.contentWidth - gapX * 2 :
              null,
            containingBlock: null,
          });
          if (!cell.caption) {
            const edges = this.edges(this.styleOf(cell.element), cellWidth);
            const targetContent = Math.max(0, cellWidth - edges.padding.left -
              edges.padding.right - edges.border.left - edges.border.right);
            if (Math.abs(cellBox.contentWidth - targetContent) > 0.5) {
              const relaid = this.layoutElement(cell.element, {
                cbX: 0, cbY: 0, cbWidth: cellWidth, cbHeight: null,
                forcedContentWidth: targetContent, containingBlock: null,
              });
              laidCells.push({ cell, box: relaid, x, width: cellWidth });
              rowHeight = Math.max(rowHeight, relaid.marginBoxHeight);
            } else {
              laidCells.push({ cell, box: cellBox, x, width: cellWidth });
              rowHeight = Math.max(rowHeight, cellBox.marginBoxHeight);
            }
          } else {
            laidCells.push({ cell, box: cellBox, x: box.contentX + gapX,
              width: box.contentWidth });
            rowHeight = Math.max(rowHeight, cellBox.marginBoxHeight);
          }
        }
        x += colWidths[colIdx] + gapX;
      });
      for (const { cell, box: cellBox, x: cellX } of laidCells) {
        const va = this.styleOf(cell.element)?.keyword("vertical-align") ||
          "middle";
        let offsetY = 0;
        if (va === "middle") {
          offsetY = Math.max(0, (rowHeight - cellBox.marginBoxHeight) / 2);
        } else if (va === "bottom") {
          offsetY = Math.max(0, rowHeight - cellBox.marginBoxHeight);
        }
        cellBox.translate(cellX + cellBox.margin.left - cellBox.x,
          y + offsetY + cellBox.margin.top - cellBox.y);
        cellBox.parent = box;
        box.children.push(cellBox);
      }
      y += rowHeight + gapY;
      void rowIdx;
    });
    return specifiedHeight ?? Math.max(0, y - box.contentY);
  }
}
function flipJustify(justify) {
  const map = { "flex-start": "flex-end", "flex-end": "flex-start",
    start: "end", end: "start", left: "right", right: "left" };
  return map[justify] || justify;
}
function areaFree(occupied, row, col, rowSpan, colSpan) {
  for (let r = row; r < row + rowSpan; r++) {
    for (let c = col; c < col + colSpan; c++) {
      if (occupied.has(`${r},${c}`)) return false;
    }
  }
  return true;
}
export function parseGridLine(value) {
  const s = String(value || "auto").trim().toLowerCase();
  if (s === "auto" || !s) return { start: null, span: 1 };
  const parts = s.split("/").map((p) => p.trim());
  let start = null;
  let span = 1;
  const parsePart = (part) => {
    if (part.startsWith("span")) {
      return { span: parseInt(part.slice(4), 10) || 1 };
    }
    const n = parseInt(part, 10);
    return Number.isNaN(n) ? {} : { line: n };
  };
  const first = parsePart(parts[0]);
  if (first.line !== undefined) start = Math.max(1, first.line);
  if (first.span) span = first.span;
  if (parts[1]) {
    const second = parsePart(parts[1]);
    if (second.span) span = second.span;
    else if (second.line !== undefined && start !== null) {
      span = Math.max(1, second.line - start);
    } else if (second.line !== undefined) {
      start = Math.max(1, second.line - span);
    }
  }
  return { start, span: Math.max(1, span) };
}
function countConsumedFragments(line) {
  return line.fragments.length;
}
function sliceItemsAfter(items, line) {
  const consumedText = new Map();
  const consumedAtomic = new Set();
  for (const frag of line.fragments) {
    if (frag.kind === "text") {
      const key = frag.run.node;
      consumedText.set(key, (consumedText.get(key) || "") + frag.text);
    } else if (frag.kind === "atomic") {
      consumedAtomic.add(frag.box || frag.element);
    } else if (frag.kind === "break") {
      consumedAtomic.add("break");
    }
  }
  const out = [];
  let skipping = true;
  for (const item of items) {
    if (!skipping) {
      out.push(item);
      continue;
    }
    if (item.kind === "atomic") {
      if (consumedAtomic.has(item.box || item.element)) {
        consumedAtomic.delete(item.box || item.element);
        if (consumedAtomic.size === 0 && consumedText.size === 0) {
          skipping = false;
        }
        continue;
      }
      out.push(item);
      skipping = false;
      continue;
    }
    if (item.kind === "break") {
      if (consumedAtomic.has("break")) {
        consumedAtomic.delete("break");
        skipping = false;
      }
      continue;
    }
    if (item.kind === "text") {
      const node = item.run.node;
      const consumed = consumedText.get(node);
      if (consumed === undefined) {
        out.push(item);
        skipping = false;
        continue;
      }
      const collapsed = item.run.text.replace(/[ \t\n\r\f]+/g, " ");
      const idx = collapsed.indexOf(consumed.trimEnd());
      let rest = "";
      if (idx >= 0) rest = collapsed.slice(idx + consumed.trimEnd().length);
      else rest = collapsed;
      rest = rest.replace(/^ /, "");
      consumedText.delete(node);
      if (rest) {
        const run = item.run.slice(0, item.run.text.length);
        run.text = rest;
        out.push({ kind: "text", run, element: item.element });
        skipping = false;
      } else if (consumedText.size === 0 && consumedAtomic.size === 0) {
        skipping = false;
      }
    }
  }
  return out;
}
export function hitTest(box, x, y) {
  if (!box) return null;
  const children = [...box.children].reverse();
  for (const child of children) {
    if (x >= child.x && x < child.x + child.width &&
        y >= child.y && y < child.y + child.height) {
      return hitTest(child, x, y) || child;
    }
  }
  if (x >= box.x && x < box.x + box.width &&
      y >= box.y && y < box.y + box.height) return box;
  return null;
}
