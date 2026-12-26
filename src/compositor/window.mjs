import { Rect, clamp } from "./geometry.mjs";
import { Color } from "./color.mjs";
import { Surface, SurfaceRole, Buffer } from "./surface.mjs";
import { drawText, measureText, truncateText } from "./framebuffer.mjs";
let nextWindowId = 1;
export const WindowState = Object.freeze({
  NORMAL: "normal",
  MINIMIZED: "minimized",
  MAXIMIZED: "maximized",
  FULLSCREEN: "fullscreen",
  SNAPPED: "snapped",
  TILED: "tiled",
  SHADED: "shaded",
});
export const SnapZone = Object.freeze({
  NONE: "none",
  LEFT: "left",
  RIGHT: "right",
  TOP: "top",
  BOTTOM: "bottom",
  TOP_LEFT: "top-left",
  TOP_RIGHT: "top-right",
  BOTTOM_LEFT: "bottom-left",
  BOTTOM_RIGHT: "bottom-right",
  CENTER: "center",
});
export const HitZone = Object.freeze({
  NONE: "none",
  CLIENT: "client",
  TITLEBAR: "titlebar",
  CLOSE: "close",
  MINIMIZE: "minimize",
  MAXIMIZE: "maximize",
  RESIZE_N: "resize-n",
  RESIZE_S: "resize-s",
  RESIZE_E: "resize-e",
  RESIZE_W: "resize-w",
  RESIZE_NE: "resize-ne",
  RESIZE_NW: "resize-nw",
  RESIZE_SE: "resize-se",
  RESIZE_SW: "resize-sw",
  BORDER: "border",
});
export const DEFAULT_THEME = Object.freeze({
  titlebarHeight: 30,
  borderWidth: 2,
  cornerRadius: 10,
  buttonSize: 18,
  buttonGap: 8,
  buttonMargin: 10,
  resizeGrip: 8,
  activeTitlebar: new Color(48, 48, 96, 255),
  inactiveTitlebar: new Color(70, 70, 80, 255),
  activeBorder: new Color(120, 180, 255, 255),
  inactiveBorder: new Color(90, 90, 100, 255),
  titleText: new Color(255, 255, 255, 255),
  inactiveTitleText: new Color(190, 190, 200, 255),
  closeButton: new Color(230, 80, 80, 255),
  minimizeButton: new Color(240, 200, 80, 255),
  maximizeButton: new Color(90, 210, 120, 255),
  clientBackground: new Color(245, 245, 250, 255),
  shadowRadius: 16,
  shadowColor: new Color(0, 0, 0, 130),
});
export class Window {
  constructor(options = {}) {
    this.id = options.id ?? nextWindowId++;
    this.title = options.title ?? "Untitled";
    this.appId = options.appId ?? "unknown";
    this.icon = options.icon ?? null;
    this.surface = options.surface ?? new Surface({
      role: SurfaceRole.TOPLEVEL,
      title: this.title,
      appId: this.appId,
    });
    this.x = options.x ?? 80;
    this.y = options.y ?? 60;
    this.width = options.width ?? 420;
    this.height = options.height ?? 300;
    this.minWidth = options.minWidth ?? 160;
    this.minHeight = options.minHeight ?? 110;
    this.maxWidth = options.maxWidth ?? Infinity;
    this.maxHeight = options.maxHeight ?? Infinity;
    this.aspectRatio = options.aspectRatio ?? null;
    this.state = WindowState.NORMAL;
    this.previousState = WindowState.NORMAL;
    this.restoreRect = null;
    this.snapZone = SnapZone.NONE;
    this.workspaceId = options.workspaceId ?? 0;
    this.focused = false;
    this.visible = true;
    this.alwaysOnTop = options.alwaysOnTop ?? false;
    this.sticky = options.sticky ?? false;
    this.skipTaskbar = options.skipTaskbar ?? false;
    this.modal = options.modal ?? false;
    this.parentId = options.parentId ?? null;
    this.opacity = clamp(options.opacity ?? 1, 0, 1);
    this.decorated = options.decorated ?? true;
    this.resizable = options.resizable ?? true;
    this.movable = options.movable ?? true;
    this.closable = options.closable ?? true;
    this.minimizable = options.minimizable ?? true;
    this.maximizable = options.maximizable ?? true;
    this.urgent = false;
    this.attention = false;
    this.zOrder = 0;
    this.createdAt = options.now ?? 0;
    this.lastFocusedAt = 0;
    this.animation = null;
    this.renderOffsetX = 0;
    this.renderOffsetY = 0;
    this.renderScale = 1;
    this.renderOpacity = 1;
    this.theme = options.theme ?? DEFAULT_THEME;
    this.userData = options.userData ?? {};
    this.listeners = new Map();
    this.ensureSurfaceBuffer();
  }
  ensureSurfaceBuffer() {
    const client = this.clientSize();
    const needsBuffer = !this.surface.buffer
      || this.surface.buffer.width !== client.width
      || this.surface.buffer.height !== client.height;
    if (!needsBuffer) return false;
    const old = this.surface.buffer;
    const buffer = new Buffer(Math.max(1, client.width), Math.max(1, client.height));
    if (old) {
      buffer.framebuffer.clear(this.theme.clientBackground);
      buffer.framebuffer.blit(old.framebuffer, 0, 0, null, { blend: false });
    } else {
      buffer.framebuffer.clear(this.theme.clientBackground);
    }
    this.surface.attach(buffer);
    this.surface.damageAll();
    this.surface.commit();
    return true;
  }
  on(event, listener) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(listener);
    return () => this.off(event, listener);
  }
  off(event, listener) {
    const list = this.listeners.get(event);
    if (!list) return false;
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
    return index >= 0;
  }
  emit(event, payload = {}) {
    const list = this.listeners.get(event) ?? [];
    for (const listener of [...list]) listener({ window: this, ...payload });
    return list.length;
  }
  frameRect() {
    return new Rect(
      this.x + this.renderOffsetX,
      this.y + this.renderOffsetY,
      Math.round(this.width * this.renderScale),
      Math.round(this.height * this.renderScale),
    );
  }
  logicalRect() {
    return new Rect(this.x, this.y, this.width, this.height);
  }
  titlebarHeight() {
    if (!this.decorated) return 0;
    if (this.state === WindowState.FULLSCREEN) return 0;
    return this.theme.titlebarHeight;
  }
  borderWidth() {
    if (!this.decorated) return 0;
    if (this.state === WindowState.FULLSCREEN) return 0;
    if (this.state === WindowState.MAXIMIZED) return 0;
    return this.theme.borderWidth;
  }
  clientRect() {
    const frame = this.frameRect();
    const border = this.borderWidth();
    const title = this.titlebarHeight();
    return new Rect(
      frame.x + border,
      frame.y + border + title,
      Math.max(0, frame.width - border * 2),
      Math.max(0, frame.height - border * 2 - title),
    );
  }
  clientSize() {
    const border = this.borderWidth();
    const title = this.titlebarHeight();
    return {
      width: Math.max(1, this.width - border * 2),
      height: Math.max(1, this.height - border * 2 - title),
    };
  }
  titlebarRect() {
    const frame = this.frameRect();
    const border = this.borderWidth();
    return new Rect(
      frame.x + border,
      frame.y + border,
      Math.max(0, frame.width - border * 2),
      this.titlebarHeight(),
    );
  }
  buttonRects() {
    const titlebar = this.titlebarRect();
    const size = this.theme.buttonSize;
    const gap = this.theme.buttonGap;
    const margin = this.theme.buttonMargin;
    const y = titlebar.y + Math.round((titlebar.height - size) / 2);
    const closeX = titlebar.right - margin - size;
    const maximizeX = closeX - gap - size;
    const minimizeX = maximizeX - gap - size;
    return {
      close: new Rect(closeX, y, size, size),
      maximize: new Rect(maximizeX, y, size, size),
      minimize: new Rect(minimizeX, y, size, size),
    };
  }
  setTitle(title) {
    this.title = String(title);
    this.surface.title = this.title;
    this.emit("title", { title: this.title });
    return this;
  }
  setAppId(appId) {
    this.appId = String(appId);
    this.surface.appId = this.appId;
    return this;
  }
  moveTo(x, y) {
    if (!this.movable) return false;
    this.x = Math.round(x);
    this.y = Math.round(y);
    this.emit("move", { x: this.x, y: this.y });
    return true;
  }
  moveBy(dx, dy) {
    return this.moveTo(this.x + dx, this.y + dy);
  }
  constrainSize(width, height) {
    let w = clamp(Math.round(width), this.minWidth, this.maxWidth);
    let h = clamp(Math.round(height), this.minHeight, this.maxHeight);
    if (this.aspectRatio) {
      const byWidth = Math.round(w / this.aspectRatio);
      if (byWidth >= this.minHeight && byWidth <= this.maxHeight) h = byWidth;
      else w = Math.round(h * this.aspectRatio);
    }
    return { width: w, height: h };
  }
  resizeTo(width, height, anchor = "nw") {
    if (!this.resizable) return false;
    const size = this.constrainSize(width, height);
    const old = this.logicalRect();
    if (anchor.includes("w") && !anchor.includes("nw") && anchor !== "sw") {
      this.x = old.right - size.width;
    }
    if (anchor === "nw" || anchor === "sw" || anchor === "w") {
      if (anchor !== "nw") this.x = old.right - size.width;
    }
    if (anchor === "n" || anchor === "ne" || anchor === "nw") {
      if (anchor !== "nw" || width !== old.width) {
        if (anchor.includes("n")) this.y = old.bottom - size.height;
      }
    }
    this.width = size.width;
    this.height = size.height;
    this.ensureSurfaceBuffer();
    this.emit("resize", { width: this.width, height: this.height, old });
    return true;
  }
  setGeometry(rect) {
    const r = Rect.from(rect);
    this.x = Math.round(r.x);
    this.y = Math.round(r.y);
    const size = this.constrainSize(r.width, r.height);
    this.width = size.width;
    this.height = size.height;
    this.ensureSurfaceBuffer();
    this.emit("geometry", { rect: this.logicalRect() });
    return this;
  }
  saveRestore() {
    if (this.state === WindowState.NORMAL || this.state === WindowState.SNAPPED) {
      this.restoreRect = this.logicalRect();
    }
  }
  minimize() {
    if (!this.minimizable) return false;
    if (this.state === WindowState.MINIMIZED) return false;
    this.previousState = this.state;
    this.saveRestore();
    this.state = WindowState.MINIMIZED;
    this.visible = false;
    this.emit("minimize");
    return true;
  }
  restore() {
    const was = this.state;
    this.state = WindowState.NORMAL;
    this.visible = true;
    this.snapZone = SnapZone.NONE;
    if (this.restoreRect) this.setGeometry(this.restoreRect);
    this.emit("restore", { from: was });
    return true;
  }
  unminimize() {
    if (this.state !== WindowState.MINIMIZED) return false;
    this.visible = true;
    if (this.previousState === WindowState.MAXIMIZED && this.restoreRect) {
      this.state = WindowState.MAXIMIZED;
    } else {
      this.state = WindowState.NORMAL;
      if (this.restoreRect) this.setGeometry(this.restoreRect);
    }
    this.emit("unminimize");
    return true;
  }
  maximize(workArea) {
    if (!this.maximizable) return false;
    this.saveRestore();
    this.previousState = this.state;
    this.state = WindowState.MAXIMIZED;
    this.visible = true;
    this.snapZone = SnapZone.NONE;
    const area = Rect.from(workArea);
    this.x = area.x;
    this.y = area.y;
    this.width = area.width;
    this.height = area.height;
    this.ensureSurfaceBuffer();
    this.emit("maximize", { workArea: area });
    return true;
  }
  fullscreen(outputRect) {
    this.saveRestore();
    this.previousState = this.state;
    this.state = WindowState.FULLSCREEN;
    this.visible = true;
    const area = Rect.from(outputRect);
    this.x = area.x;
    this.y = area.y;
    this.width = area.width;
    this.height = area.height;
    this.ensureSurfaceBuffer();
    this.emit("fullscreen", { output: area });
    return true;
  }
  toggleMaximize(workArea) {
    if (this.state === WindowState.MAXIMIZED) return this.restore();
    return this.maximize(workArea);
  }
  shade() {
    this.saveRestore();
    this.previousState = this.state;
    this.state = WindowState.SHADED;
    this.height = this.titlebarHeight() + this.borderWidth() * 2;
    this.emit("shade");
    return true;
  }
  isMinimized() { return this.state === WindowState.MINIMIZED; }
  isMaximized() { return this.state === WindowState.MAXIMIZED; }
  isFullscreen() { return this.state === WindowState.FULLSCREEN; }
  isVisibleOn(workspaceId) {
    if (!this.visible || this.isMinimized()) return false;
    if (this.sticky) return true;
    return this.workspaceId === workspaceId;
  }
  hitTest(px, py) {
    if (!this.visible) return HitZone.NONE;
    const frame = this.frameRect();
    const grip = this.theme.resizeGrip;
    const outer = frame.expand(this.resizable && this.state === WindowState.NORMAL ? grip : 0);
    if (!outer.containsPoint(px, py)) return HitZone.NONE;
    if (this.resizable && this.state === WindowState.NORMAL) {
      const nearLeft = px < frame.x + grip;
      const nearRight = px >= frame.right - grip;
      const nearTop = py < frame.y + grip;
      const nearBottom = py >= frame.bottom - grip;
      if (nearTop && nearLeft) return HitZone.RESIZE_NW;
      if (nearTop && nearRight) return HitZone.RESIZE_NE;
      if (nearBottom && nearLeft) return HitZone.RESIZE_SW;
      if (nearBottom && nearRight) return HitZone.RESIZE_SE;
      if (nearTop) return HitZone.RESIZE_N;
      if (nearBottom) return HitZone.RESIZE_S;
      if (nearLeft) return HitZone.RESIZE_W;
      if (nearRight) return HitZone.RESIZE_E;
    }
    if (!frame.containsPoint(px, py)) return HitZone.BORDER;
    const buttons = this.buttonRects();
    if (this.decorated && this.titlebarHeight() > 0) {
      if (this.closable && buttons.close.containsPoint(px, py)) return HitZone.CLOSE;
      if (this.maximizable && buttons.maximize.containsPoint(px, py)) return HitZone.MAXIMIZE;
      if (this.minimizable && buttons.minimize.containsPoint(px, py)) return HitZone.MINIMIZE;
      if (this.titlebarRect().containsPoint(px, py)) return HitZone.TITLEBAR;
    }
    if (this.clientRect().containsPoint(px, py)) return HitZone.CLIENT;
    return HitZone.BORDER;
  }
  cursorForZone(zone) {
    switch (zone) {
      case HitZone.RESIZE_N:
      case HitZone.RESIZE_S: return "ns-resize";
      case HitZone.RESIZE_E:
      case HitZone.RESIZE_W: return "ew-resize";
      case HitZone.RESIZE_NE:
      case HitZone.RESIZE_SW: return "nesw-resize";
      case HitZone.RESIZE_NW:
      case HitZone.RESIZE_SE: return "nwse-resize";
      case HitZone.TITLEBAR: return "move";
      case HitZone.CLOSE:
      case HitZone.MINIMIZE:
      case HitZone.MAXIMIZE: return "pointer";
      default: return "default";
    }
  }
  applyDrag(startRect, startPointer, pointer, workArea = null) {
    if (!this.movable) return false;
    let x = startRect.x + (pointer.x - startPointer.x);
    let y = startRect.y + (pointer.y - startPointer.y);
    if (workArea) {
      const area = Rect.from(workArea);
      x = clamp(x, area.x - this.width + 80, area.right - 80);
      y = clamp(y, area.y, area.bottom - this.titlebarHeight());
    }
    this.x = Math.round(x);
    this.y = Math.round(y);
    this.emit("drag", { x: this.x, y: this.y });
    return true;
  }
  applyResize(zone, startRect, startPointer, pointer) {
    if (!this.resizable) return false;
    const dx = pointer.x - startPointer.x;
    const dy = pointer.y - startPointer.y;
    let { x, y, width, height } = startRect;
    if (zone.includes("e") && zone !== HitZone.RESIZE_NE && zone !== HitZone.RESIZE_SE) width += dx;
    if (zone === HitZone.RESIZE_E || zone === HitZone.RESIZE_NE || zone === HitZone.RESIZE_SE) {
      width = startRect.width + dx;
    }
    if (zone === HitZone.RESIZE_W || zone === HitZone.RESIZE_NW || zone === HitZone.RESIZE_SW) {
      width = startRect.width - dx;
      x = startRect.x + dx;
    }
    if (zone === HitZone.RESIZE_S || zone === HitZone.RESIZE_SE || zone === HitZone.RESIZE_SW) {
      height = startRect.height + dy;
    }
    if (zone === HitZone.RESIZE_N || zone === HitZone.RESIZE_NE || zone === HitZone.RESIZE_NW) {
      height = startRect.height - dy;
      y = startRect.y + dy;
    }
    const size = this.constrainSize(width, height);
    if (zone === HitZone.RESIZE_W || zone === HitZone.RESIZE_NW || zone === HitZone.RESIZE_SW) {
      x = startRect.right - size.width;
    }
    if (zone === HitZone.RESIZE_N || zone === HitZone.RESIZE_NE || zone === HitZone.RESIZE_NW) {
      y = startRect.bottom - size.height;
    }
    this.x = Math.round(x);
    this.y = Math.round(y);
    this.width = size.width;
    this.height = size.height;
    this.ensureSurfaceBuffer();
    this.emit("resize-drag", { rect: this.logicalRect(), zone });
    return true;
  }
  snapTo(zone, workArea) {
    const area = Rect.from(workArea);
    const rect = snapRectForZone(zone, area);
    if (!rect) return false;
    this.saveRestore();
    this.state = zone === SnapZone.TOP ? WindowState.MAXIMIZED : WindowState.SNAPPED;
    this.snapZone = zone;
    this.visible = true;
    this.x = rect.x;
    this.y = rect.y;
    this.width = rect.width;
    this.height = rect.height;
    this.ensureSurfaceBuffer();
    this.emit("snap", { zone, rect });
    return true;
  }
  drawDecorations(fb, options = {}) {
    if (!this.decorated || this.titlebarHeight() === 0) return 0;
    const theme = this.theme;
    const frame = this.frameRect();
    const focused = options.focused ?? this.focused;
    const hoverZone = options.hoverZone ?? HitZone.NONE;
    let count = 0;
    const radius = this.state === WindowState.MAXIMIZED ? 0 : theme.cornerRadius;
    count += fb.fillRoundedRect(
      frame,
      radius,
      focused ? theme.activeTitlebar : theme.inactiveTitlebar,
      this.opacity * this.renderOpacity,
    );
    const client = this.clientRect();
    count += fb.fillRect(client, theme.clientBackground.withOpacity(this.opacity * this.renderOpacity));
    const borderColor = focused ? theme.activeBorder : theme.inactiveBorder;
    count += fb.strokeRoundedRect(frame, radius, borderColor, theme.borderWidth);
    const buttons = this.buttonRects();
    const drawButton = (rect, color, zone, glyph) => {
      const hovered = hoverZone === zone;
      const fill = hovered ? color.lighten(0.18) : color;
      let drawn = fb.fillRoundedRect(rect, Math.floor(rect.width / 2), fill);
      const cx = rect.centerX;
      const cy = rect.centerY;
      const ink = new Color(40, 40, 40, 230);
      if (glyph === "close") {
        drawn += fb.drawLine(cx - 4, cy - 4, cx + 4, cy + 4, ink, 2);
        drawn += fb.drawLine(cx + 4, cy - 4, cx - 4, cy + 4, ink, 2);
      } else if (glyph === "minimize") {
        drawn += fb.drawLine(cx - 5, cy + 3, cx + 5, cy + 3, ink, 2);
      } else if (glyph === "maximize") {
        drawn += fb.strokeRect(new Rect(cx - 4, cy - 4, 9, 9), ink, 2);
      }
      return drawn;
    };
    if (this.minimizable) count += drawButton(buttons.minimize, theme.minimizeButton, HitZone.MINIMIZE, "minimize");
    if (this.maximizable) count += drawButton(buttons.maximize, theme.maximizeButton, HitZone.MAXIMIZE, "maximize");
    if (this.closable) count += drawButton(buttons.close, theme.closeButton, HitZone.CLOSE, "close");
    const titlebar = this.titlebarRect();
    const maxTitleWidth = Math.max(0, buttons.minimize.x - titlebar.x - 24);
    const label = truncateText(this.title, maxTitleWidth, 1);
    const textSize = measureText(label, 1);
    const textY = titlebar.y + Math.round((titlebar.height - textSize.height) / 2);
    count += drawText(
      fb,
      titlebar.x + 12,
      textY,
      label,
      focused ? theme.titleText : theme.inactiveTitleText,
      1,
    );
    if (this.urgent) {
      count += fb.strokeRoundedRect(frame.expand(2), radius + 2, new Color(255, 170, 0, 255), 2);
    }
    return count;
  }
  toJSON() {
    return {
      id: this.id,
      title: this.title,
      appId: this.appId,
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height,
      state: this.state,
      workspaceId: this.workspaceId,
      focused: this.focused,
      visible: this.visible,
      snapZone: this.snapZone,
    };
  }
}
export function snapRectForZone(zone, workArea) {
  const a = Rect.from(workArea);
  const halfW = Math.floor(a.width / 2);
  const halfH = Math.floor(a.height / 2);
  switch (zone) {
    case SnapZone.LEFT: return new Rect(a.x, a.y, halfW, a.height);
    case SnapZone.RIGHT: return new Rect(a.x + halfW, a.y, a.width - halfW, a.height);
    case SnapZone.TOP: return a.clone();
    case SnapZone.BOTTOM: return new Rect(a.x, a.y + halfH, a.width, a.height - halfH);
    case SnapZone.TOP_LEFT: return new Rect(a.x, a.y, halfW, halfH);
    case SnapZone.TOP_RIGHT: return new Rect(a.x + halfW, a.y, a.width - halfW, halfH);
    case SnapZone.BOTTOM_LEFT: return new Rect(a.x, a.y + halfH, halfW, a.height - halfH);
    case SnapZone.BOTTOM_RIGHT:
      return new Rect(a.x + halfW, a.y + halfH, a.width - halfW, a.height - halfH);
    case SnapZone.CENTER: {
      const w = Math.round(a.width * 0.7);
      const h = Math.round(a.height * 0.7);
      return Rect.fromCenter(a.centerX, a.centerY, w, h).rounded();
    }
    default: return null;
  }
}
export function detectSnapZone(pointer, workArea, threshold = 24) {
  const a = Rect.from(workArea);
  const nearLeft = pointer.x <= a.x + threshold;
  const nearRight = pointer.x >= a.right - threshold;
  const nearTop = pointer.y <= a.y + threshold;
  const nearBottom = pointer.y >= a.bottom - threshold;
  if (nearTop && nearLeft) return SnapZone.TOP_LEFT;
  if (nearTop && nearRight) return SnapZone.TOP_RIGHT;
  if (nearBottom && nearLeft) return SnapZone.BOTTOM_LEFT;
  if (nearBottom && nearRight) return SnapZone.BOTTOM_RIGHT;
  if (nearTop) return SnapZone.TOP;
  if (nearLeft) return SnapZone.LEFT;
  if (nearRight) return SnapZone.RIGHT;
  if (nearBottom) return SnapZone.BOTTOM;
  return SnapZone.NONE;
}
export function tileMasterStack(windows, workArea, options = {}) {
  const area = Rect.from(workArea).inset(options.gap ?? 8);
  const gap = options.gap ?? 8;
  const ratio = clamp(options.masterRatio ?? 0.55, 0.15, 0.85);
  const list = windows.filter((w) => w.visible && !w.isMinimized());
  if (list.length === 0) return [];
  if (list.length === 1) {
    list[0].setGeometry(area);
    list[0].state = WindowState.TILED;
    return [area];
  }
  const masterWidth = Math.floor((area.width - gap) * ratio);
  const stackWidth = area.width - gap - masterWidth;
  const rects = [];
  const masterRect = new Rect(area.x, area.y, masterWidth, area.height);
  list[0].setGeometry(masterRect);
  list[0].state = WindowState.TILED;
  rects.push(masterRect);
  const stackCount = list.length - 1;
  const stackHeight = Math.floor((area.height - gap * (stackCount - 1)) / stackCount);
  for (let i = 1; i < list.length; i++) {
    const y = area.y + (i - 1) * (stackHeight + gap);
    const h = i === list.length - 1 ? area.bottom - y : stackHeight;
    const rect = new Rect(area.x + masterWidth + gap, y, stackWidth, h);
    list[i].setGeometry(rect);
    list[i].state = WindowState.TILED;
    rects.push(rect);
  }
  return rects;
}
export function tileGrid(windows, workArea, options = {}) {
  const gap = options.gap ?? 8;
  const area = Rect.from(workArea).inset(gap);
  const list = windows.filter((w) => w.visible && !w.isMinimized());
  if (list.length === 0) return [];
  const cols = options.columns ?? Math.ceil(Math.sqrt(list.length));
  const rows = Math.ceil(list.length / cols);
  const cells = area.splitGrid(cols, rows, gap);
  const rects = [];
  list.forEach((win, index) => {
    const rect = cells[index].rounded();
    win.setGeometry(rect);
    win.state = WindowState.TILED;
    rects.push(rect);
  });
  return rects;
}
export function tileColumns(windows, workArea, options = {}) {
  const gap = options.gap ?? 8;
  const area = Rect.from(workArea).inset(gap);
  const list = windows.filter((w) => w.visible && !w.isMinimized());
  if (list.length === 0) return [];
  const columnCount = Math.min(options.columns ?? 3, list.length);
  const columns = Array.from({ length: columnCount }, () => []);
  list.forEach((win, index) => columns[index % columnCount].push(win));
  const columnWidth = Math.floor((area.width - gap * (columnCount - 1)) / columnCount);
  const rects = [];
  columns.forEach((column, colIndex) => {
    const x = area.x + colIndex * (columnWidth + gap);
    const rowHeight = Math.floor((area.height - gap * (column.length - 1)) / column.length);
    column.forEach((win, rowIndex) => {
      const y = area.y + rowIndex * (rowHeight + gap);
      const h = rowIndex === column.length - 1 ? area.bottom - y : rowHeight;
      const rect = new Rect(x, y, columnWidth, h);
      win.setGeometry(rect);
      win.state = WindowState.TILED;
      rects.push(rect);
    });
  });
  return rects;
}
export function tileSpiral(windows, workArea, options = {}) {
  const gap = options.gap ?? 8;
  let area = Rect.from(workArea).inset(gap);
  const list = windows.filter((w) => w.visible && !w.isMinimized());
  const rects = [];
  list.forEach((win, index) => {
    if (index === list.length - 1) {
      const rect = area.rounded();
      win.setGeometry(rect);
      win.state = WindowState.TILED;
      rects.push(rect);
      return;
    }
    const vertical = index % 2 === 0;
    if (vertical) {
      const w = Math.floor((area.width - gap) / 2);
      const rect = new Rect(area.x, area.y, w, area.height);
      win.setGeometry(rect);
      win.state = WindowState.TILED;
      rects.push(rect);
      area = new Rect(area.x + w + gap, area.y, area.width - w - gap, area.height);
    } else {
      const h = Math.floor((area.height - gap) / 2);
      const rect = new Rect(area.x, area.y, area.width, h);
      win.setGeometry(rect);
      win.state = WindowState.TILED;
      rects.push(rect);
      area = new Rect(area.x, area.y + h + gap, area.width, area.height - h - gap);
    }
  });
  return rects;
}
export function cascadeWindows(windows, workArea, options = {}) {
  const area = Rect.from(workArea);
  const offset = options.offset ?? 32;
  const list = windows.filter((w) => w.visible && !w.isMinimized());
  const rects = [];
  list.forEach((win, index) => {
    const width = Math.min(win.width, Math.round(area.width * 0.72));
    const height = Math.min(win.height, Math.round(area.height * 0.78));
    const maxSteps = Math.max(1, Math.floor(Math.min(area.width - width, area.height - height) / offset));
    const step = index % (maxSteps + 1);
    const rect = new Rect(area.x + 24 + step * offset, area.y + 24 + step * offset, width, height);
    win.setGeometry(rect);
    win.state = WindowState.NORMAL;
    rects.push(rect);
  });
  return rects;
}
export function applyTilingLayout(name, windows, workArea, options = {}) {
  switch (name) {
    case "master-stack": return tileMasterStack(windows, workArea, options);
    case "grid": return tileGrid(windows, workArea, options);
    case "columns": return tileColumns(windows, workArea, options);
    case "spiral": return tileSpiral(windows, workArea, options);
    case "cascade": return cascadeWindows(windows, workArea, options);
    case "monocle": {
      const area = Rect.from(workArea).inset(options.gap ?? 8);
      return windows.map((win) => {
        win.setGeometry(area);
        win.state = WindowState.TILED;
        return area.clone();
      });
    }
    default: throw new RangeError(`unknown tiling layout ${name}`);
  }
}
