import { Rect, Region, Point, clamp } from "./geometry.mjs";
import { Color, Gradient, TEMPLE_PALETTE } from "./color.mjs";
import { Framebuffer, drawText, measureText, truncateText } from "./framebuffer.mjs";
import { ShadowCache, drawShadow, frostedGlass, scanlines } from "./effects.mjs";
import { Animator, Tween, SpringRect } from "./animation.mjs";
import { Surface, SurfaceRole } from "./surface.mjs";
import {
  Window, WindowState, SnapZone, HitZone, DEFAULT_THEME,
  detectSnapZone, applyTilingLayout,
} from "./window.mjs";
import { Seat, PointerButton, KeyBinding, DragGrab, ResizeGrab } from "./input.mjs";
import { FrameScheduler, PresentationClock } from "./scheduler.mjs";
export class Output {
  constructor(options = {}) {
    this.name = options.name ?? "Virtual-1";
    this.width = options.width ?? 1280;
    this.height = options.height ?? 800;
    this.scale = options.scale ?? 1;
    this.refreshHz = options.refreshHz ?? 60;
    this.x = options.x ?? 0;
    this.y = options.y ?? 0;
    this.rotation = options.rotation ?? 0;
    this.enabled = options.enabled ?? true;
    this.make = options.make ?? "TempleOS-paw";
    this.model = options.model ?? "Virtual Display";
  }
  logicalWidth() {
    const swapped = this.rotation === 90 || this.rotation === 270;
    return Math.round((swapped ? this.height : this.width) / this.scale);
  }
  logicalHeight() {
    const swapped = this.rotation === 90 || this.rotation === 270;
    return Math.round((swapped ? this.width : this.height) / this.scale);
  }
  rect() {
    return new Rect(this.x, this.y, this.logicalWidth(), this.logicalHeight());
  }
  modeString() {
    return `${this.width}x${this.height}@${this.refreshHz}Hz`;
  }
  toJSON() {
    return {
      name: this.name,
      width: this.width,
      height: this.height,
      scale: this.scale,
      refreshHz: this.refreshHz,
      x: this.x,
      y: this.y,
      rotation: this.rotation,
      enabled: this.enabled,
    };
  }
}
export class Workspace {
  constructor(id, name = null) {
    this.id = id;
    this.name = name ?? String(id + 1);
    this.focusedWindowId = null;
    this.layout = "floating";
    this.masterRatio = 0.55;
    this.gap = 8;
    this.createdAt = 0;
  }
  toJSON() {
    return {
      id: this.id,
      name: this.name,
      focusedWindowId: this.focusedWindowId,
      layout: this.layout,
    };
  }
}
export class Clipboard {
  constructor(name = "clipboard") {
    this.name = name;
    this.offers = new Map();
    this.owner = null;
    this.updatedAt = 0;
    this.history = [];
    this.maxHistory = 20;
    this.listeners = [];
  }
  onChange(listener) {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((fn) => fn !== listener);
    };
  }
  set(data, options = {}) {
    const mime = options.mime ?? "text/plain;charset=utf-8";
    this.offers.clear();
    if (data !== null && data !== undefined) this.offers.set(mime, data);
    if (options.extraOffers) {
      for (const [extraMime, extraData] of Object.entries(options.extraOffers)) {
        this.offers.set(extraMime, extraData);
      }
    }
    this.owner = options.owner ?? null;
    this.updatedAt = options.now ?? this.updatedAt + 1;
    if (typeof data === "string" && data.length > 0) {
      this.history = this.history.filter((entry) => entry !== data);
      this.history.unshift(data);
      while (this.history.length > this.maxHistory) this.history.pop();
    }
    for (const listener of [...this.listeners]) listener(this);
    return this;
  }
  setText(text, options = {}) {
    return this.set(String(text), { ...options, mime: "text/plain;charset=utf-8" });
  }
  setImage(bytes, mime = "image/png", options = {}) {
    return this.set(bytes, { ...options, mime });
  }
  get(mime = "text/plain;charset=utf-8") {
    if (this.offers.has(mime)) return this.offers.get(mime);
    if (mime.startsWith("text/plain")) {
      for (const [offerMime, data] of this.offers) {
        if (offerMime.startsWith("text/plain")) return data;
      }
    }
    return null;
  }
  getText() {
    const data = this.get("text/plain;charset=utf-8");
    if (data === null) return "";
    if (typeof data === "string") return data;
    if (data instanceof Uint8Array) return new TextDecoder().decode(data);
    return String(data);
  }
  has(mime) {
    return this.get(mime) !== null;
  }
  mimeTypes() {
    return [...this.offers.keys()];
  }
  clear(options = {}) {
    return this.set(null, options);
  }
  isEmpty() {
    return this.offers.size === 0;
  }
  pasteFromHistory(index) {
    const entry = this.history[index];
    if (entry === undefined) return false;
    this.setText(entry);
    return true;
  }
}
export class TaskbarModel {
  constructor(options = {}) {
    this.height = options.height ?? 44;
    this.position = options.position ?? "bottom";
    this.pinnedApps = [...(options.pinnedApps ?? [])];
    this.showClock = options.showClock ?? true;
    this.showWorkspaces = options.showWorkspaces ?? true;
    this.clockText = options.clockText ?? "12:00";
    this.itemWidth = options.itemWidth ?? 168;
    this.itemGap = options.itemGap ?? 6;
  }
  rect(outputRect) {
    const area = Rect.from(outputRect);
    if (this.position === "top") return new Rect(area.x, area.y, area.width, this.height);
    if (this.position === "left") return new Rect(area.x, area.y, this.height, area.height);
    if (this.position === "right") {
      return new Rect(area.right - this.height, area.y, this.height, area.height);
    }
    return new Rect(area.x, area.bottom - this.height, area.width, this.height);
  }
  items(windows, focusedId = null) {
    const items = [];
    const seenApps = new Set();
    for (const appId of this.pinnedApps) {
      const win = windows.find((candidate) => candidate.appId === appId && !candidate.skipTaskbar);
      items.push({
        kind: "pinned",
        appId,
        windowId: win?.id ?? null,
        title: win?.title ?? appId,
        running: Boolean(win),
        focused: win?.id === focusedId,
        minimized: win?.isMinimized() ?? false,
        urgent: win?.urgent ?? false,
      });
      seenApps.add(appId);
    }
    for (const win of windows) {
      if (win.skipTaskbar) continue;
      if (seenApps.has(win.appId) && this.pinnedApps.includes(win.appId)) continue;
      items.push({
        kind: "window",
        appId: win.appId,
        windowId: win.id,
        title: win.title,
        running: true,
        focused: win.id === focusedId,
        minimized: win.isMinimized(),
        urgent: win.urgent,
      });
    }
    return items;
  }
  layout(outputRect, windows, focusedId = null, workspaceCount = 1, activeWorkspace = 0) {
    const bar = this.rect(outputRect);
    const entries = [];
    let cursor = bar.x + 10;
    if (this.showWorkspaces) {
      for (let i = 0; i < workspaceCount; i++) {
        const rect = new Rect(cursor, bar.y + 8, 30, bar.height - 16);
        entries.push({ kind: "workspace", index: i, active: i === activeWorkspace, rect });
        cursor += 36;
      }
      cursor += 6;
    }
    const clockWidth = this.showClock ? measureText(this.clockText, 2).width + 24 : 0;
    const available = bar.right - clockWidth - cursor - 10;
    const modelItems = this.items(windows, focusedId);
    const itemWidth = modelItems.length === 0
      ? this.itemWidth
      : Math.max(72, Math.min(this.itemWidth, Math.floor(available / modelItems.length) - this.itemGap));
    for (const item of modelItems) {
      const rect = new Rect(cursor, bar.y + 6, itemWidth, bar.height - 12);
      entries.push({ ...item, rect });
      cursor += itemWidth + this.itemGap;
    }
    if (this.showClock) {
      entries.push({
        kind: "clock",
        text: this.clockText,
        rect: new Rect(bar.right - clockWidth, bar.y, clockWidth, bar.height),
      });
    }
    return { bar, entries };
  }
  hitTest(x, y, outputRect, windows, focusedId, workspaceCount, activeWorkspace) {
    const { bar, entries } = this.layout(
      outputRect, windows, focusedId, workspaceCount, activeWorkspace,
    );
    if (!bar.containsPoint(x, y)) return null;
    for (const entry of entries) {
      if (entry.rect.containsPoint(x, y)) return entry;
    }
    return { kind: "taskbar", rect: bar };
  }
  pin(appId) {
    if (!this.pinnedApps.includes(appId)) this.pinnedApps.push(appId);
    return this.pinnedApps;
  }
  unpin(appId) {
    this.pinnedApps = this.pinnedApps.filter((candidate) => candidate !== appId);
    return this.pinnedApps;
  }
}
export class DockModel {
  constructor(options = {}) {
    this.iconSize = options.iconSize ?? 48;
    this.padding = options.padding ?? 10;
    this.gap = options.gap ?? 10;
    this.magnification = options.magnification ?? 1.55;
    this.magnifyRange = options.magnifyRange ?? 90;
    this.position = options.position ?? "bottom";
    this.autoHide = options.autoHide ?? false;
    this.apps = [...(options.apps ?? [])];
  }
  addApp(appId, title = appId) {
    if (!this.apps.some((app) => app.appId === appId)) this.apps.push({ appId, title });
    return this.apps;
  }
  removeApp(appId) {
    this.apps = this.apps.filter((app) => app.appId !== appId);
    return this.apps;
  }
  baseRect(outputRect, itemCount = this.apps.length) {
    const area = Rect.from(outputRect);
    const width = itemCount * this.iconSize + Math.max(0, itemCount - 1) * this.gap + this.padding * 2;
    const height = this.iconSize + this.padding * 2;
    if (this.position === "top") {
      return new Rect(area.centerX - width / 2, area.y + 8, width, height);
    }
    if (this.position === "left") {
      return new Rect(area.x + 8, area.centerY - width / 2, height, width);
    }
    if (this.position === "right") {
      return new Rect(area.right - height - 8, area.centerY - width / 2, height, width);
    }
    return new Rect(area.centerX - width / 2, area.bottom - height - 10, width, height);
  }
  layout(outputRect, pointer = null, windows = []) {
    const dock = this.baseRect(outputRect);
    const vertical = this.position === "left" || this.position === "right";
    const entries = [];
    let cursor = (vertical ? dock.y : dock.x) + this.padding;
    for (const app of this.apps) {
      const center = cursor + this.iconSize / 2;
      let scale = 1;
      if (pointer) {
        const pointerCoord = vertical ? pointer.y : pointer.x;
        const distance = Math.abs(pointerCoord - center);
        if (distance < this.magnifyRange) {
          const t = 1 - distance / this.magnifyRange;
          scale = 1 + (this.magnification - 1) * t * t;
        }
      }
      const size = Math.round(this.iconSize * scale);
      const rect = vertical
        ? new Rect(dock.centerX - size / 2, center - size / 2, size, size)
        : new Rect(center - size / 2, dock.bottom - this.padding - size, size, size);
      const running = windows.some((win) => win.appId === app.appId);
      entries.push({ ...app, rect, scale, running });
      cursor += this.iconSize + this.gap;
    }
    return { dock, entries };
  }
  hitTest(x, y, outputRect, pointer = null, windows = []) {
    const { dock, entries } = this.layout(outputRect, pointer, windows);
    for (const entry of entries) {
      if (entry.rect.containsPoint(x, y)) return entry;
    }
    if (dock.containsPoint(x, y)) return { kind: "dock", rect: dock };
    return null;
  }
}
export class Compositor {
  constructor(options = {}) {
    this.output = options.output instanceof Output
      ? options.output
      : new Output({
        width: options.width ?? 1280,
        height: options.height ?? 800,
        refreshHz: options.refreshHz ?? 60,
        scale: options.scale ?? 1,
      });
    this.width = this.output.logicalWidth();
    this.height = this.output.logicalHeight();
    this.framebuffer = new Framebuffer(this.width, this.height);
    this.outputFramebuffer = this.framebuffer;
    this.windows = [];
    this.layerSurfaces = [];
    this.popups = [];
    this.workspaces = [];
    const workspaceCount = options.workspaceCount ?? 4;
    for (let i = 0; i < workspaceCount; i++) this.workspaces.push(new Workspace(i));
    this.activeWorkspaceId = 0;
    this.focusedWindowId = null;
    this.focusHistory = [];
    this.seat = new Seat(options.seatName ?? "seat0");
    this.seat.pointer = new Point(Math.floor(this.width / 2), Math.floor(this.height / 2));
    this.scheduler = new FrameScheduler({
      refreshHz: this.output.refreshHz,
      vsync: options.vsync ?? true,
    });
    this.presentation = new PresentationClock(this.output.refreshHz);
    this.animator = new Animator();
    this.shadowCache = new ShadowCache(options.shadowCacheSize ?? 32);
    this.theme = options.theme ?? DEFAULT_THEME;
    this.taskbar = options.taskbar ?? new TaskbarModel();
    this.dock = options.dock ?? null;
    this.clipboard = new Clipboard("clipboard");
    this.primarySelection = new Clipboard("primary");
    this.damage = new Region([new Rect(0, 0, this.width, this.height)]);
    this.wallpaperTop = Color.from(options.wallpaperTop ?? new Color(24, 32, 84));
    this.wallpaperBottom = Color.from(options.wallpaperBottom ?? new Color(92, 48, 128));
    this.wallpaperSurface = options.wallpaperSurface ?? null;
    this.shadowsEnabled = options.shadows ?? true;
    this.blurEnabled = options.blur ?? true;
    this.animationsEnabled = options.animations ?? true;
    this.ditherMode = options.ditherMode ?? false;
    this.templeMode = options.templeMode ?? false;
    this.scanlinesEnabled = options.scanlines ?? false;
    this.hoverWindowId = null;
    this.hoverZone = HitZone.NONE;
    this.keyBindings = [];
    this.listeners = new Map();
    this.nowMs = 0;
    this.frameCount = 0;
    this.lastRenderStats = null;
    this.overviewActive = false;
    this.altTab = null;
    this.snapPreview = null;
    this.installDefaultKeyBindings();
  }
  on(event, listener) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(listener);
    return () => {
      const list = this.listeners.get(event);
      const index = list.indexOf(listener);
      if (index >= 0) list.splice(index, 1);
    };
  }
  emit(event, payload = {}) {
    const list = this.listeners.get(event) ?? [];
    for (const listener of [...list]) listener({ compositor: this, ...payload });
    return list.length;
  }
  outputRect() {
    return new Rect(0, 0, this.width, this.height);
  }
  workArea() {
    let area = this.outputRect();
    if (this.taskbar) {
      const bar = this.taskbar.rect(area);
      if (this.taskbar.position === "bottom") area = new Rect(0, 0, this.width, bar.y);
      else if (this.taskbar.position === "top") {
        area = new Rect(0, bar.bottom, this.width, this.height - bar.bottom);
      } else if (this.taskbar.position === "left") {
        area = new Rect(bar.right, 0, this.width - bar.right, this.height);
      } else if (this.taskbar.position === "right") area = new Rect(0, 0, bar.x, this.height);
    }
    return area;
  }
  invalidate(rect = null) {
    if (rect === null) this.damage.add(this.outputRect());
    else this.damage.add(Rect.from(rect).expand(42).intersection(this.outputRect()));
    this.scheduler.requestDamage();
    return this;
  }
  invalidateWindow(win) {
    if (win) this.invalidate(win.frameRect());
    return this;
  }
  addWindow(win, options = {}) {
    if (this.windows.includes(win)) return win;
    if (options.workspaceId !== undefined) win.workspaceId = options.workspaceId;
    win.zOrder = this.windows.length;
    this.windows.push(win);
    this.restack();
    this.invalidateWindow(win);
    if (options.focus ?? true) this.focusWindow(win);
    if (this.animationsEnabled && (options.animate ?? true)) this.animateOpen(win);
    this.emit("window-added", { window: win });
    return win;
  }
  createWindow(options = {}) {
    const win = new Window({ theme: this.theme, now: this.nowMs, ...options });
    return this.addWindow(win, options);
  }
  getWindow(id) {
    return this.windows.find((win) => win.id === id) ?? null;
  }
  removeWindow(winOrId) {
    const win = typeof winOrId === "object" ? winOrId : this.getWindow(winOrId);
    if (!win) return false;
    this.invalidateWindow(win);
    this.windows = this.windows.filter((candidate) => candidate !== win);
    this.focusHistory = this.focusHistory.filter((id) => id !== win.id);
    if (this.focusedWindowId === win.id) {
      this.focusedWindowId = null;
      const next = this.topmostFocusable();
      if (next) this.focusWindow(next);
    }
    this.restack();
    this.emit("window-removed", { window: win });
    return true;
  }
  closeWindow(winOrId) {
    const win = typeof winOrId === "object" ? winOrId : this.getWindow(winOrId);
    if (!win || !win.closable) return false;
    const finish = () => this.removeWindow(win);
    if (this.animationsEnabled) this.animateClose(win, finish);
    else finish();
    this.emit("window-close-requested", { window: win });
    return true;
  }
  restack() {
    const rank = (win) => {
      if (win.isFullscreen()) return 300;
      if (win.modal) return 200;
      if (win.alwaysOnTop) return 100;
      return 0;
    };
    this.windows.sort((a, b) => (rank(a) - rank(b)) || (a.zOrder - b.zOrder));
    this.windows.forEach((win, index) => {
      win.zOrder = index;
    });
    return this.windows;
  }
  raiseWindow(winOrId) {
    const win = typeof winOrId === "object" ? winOrId : this.getWindow(winOrId);
    if (!win) return false;
    win.zOrder = Math.max(0, ...this.windows.map((candidate) => candidate.zOrder)) + 1;
    this.restack();
    this.invalidateWindow(win);
    this.emit("window-raised", { window: win });
    return true;
  }
  lowerWindow(winOrId) {
    const win = typeof winOrId === "object" ? winOrId : this.getWindow(winOrId);
    if (!win) return false;
    win.zOrder = Math.min(0, ...this.windows.map((candidate) => candidate.zOrder)) - 1;
    this.restack();
    this.invalidateWindow(win);
    return true;
  }
  stackingOrder() {
    return [...this.windows];
  }
  visibleWindows(workspaceId = this.activeWorkspaceId) {
    return this.windows.filter((win) => win.isVisibleOn(workspaceId));
  }
  topmostFocusable() {
    const candidates = this.visibleWindows();
    return candidates.length ? candidates[candidates.length - 1] : null;
  }
  focusedWindow() {
    return this.focusedWindowId === null ? null : this.getWindow(this.focusedWindowId);
  }
  focusWindow(winOrId, options = {}) {
    const win = typeof winOrId === "object" ? winOrId : this.getWindow(winOrId);
    if (!win) return false;
    if (win.isMinimized() && (options.restore ?? false)) win.unminimize();
    for (const candidate of this.windows) {
      if (candidate.focused && candidate !== win) {
        candidate.focused = false;
        this.invalidateWindow(candidate);
      }
    }
    const previousId = this.focusedWindowId;
    win.focused = true;
    win.urgent = false;
    win.lastFocusedAt = this.nowMs;
    this.focusedWindowId = win.id;
    this.focusHistory = this.focusHistory.filter((id) => id !== win.id);
    this.focusHistory.unshift(win.id);
    const workspace = this.workspaces[win.workspaceId];
    if (workspace) workspace.focusedWindowId = win.id;
    this.seat.setKeyboardFocus(win.surface);
    if (options.raise ?? true) this.raiseWindow(win);
    this.invalidateWindow(win);
    if (previousId !== win.id) this.emit("focus-changed", { window: win, previousId });
    return true;
  }
  focusNext(direction = 1) {
    const candidates = this.visibleWindows();
    if (candidates.length === 0) return null;
    const currentIndex = candidates.findIndex((win) => win.id === this.focusedWindowId);
    const nextIndex = currentIndex < 0
      ? 0
      : (currentIndex + direction + candidates.length) % candidates.length;
    const win = candidates[nextIndex];
    this.focusWindow(win);
    return win;
  }
  focusByDirection(direction) {
    const current = this.focusedWindow();
    const candidates = this.visibleWindows().filter((win) => win !== current);
    if (!current) return candidates[0] ? (this.focusWindow(candidates[0]), candidates[0]) : null;
    const origin = current.frameRect().center();
    let best = null;
    let bestScore = Infinity;
    for (const candidate of candidates) {
      const center = candidate.frameRect().center();
      const dx = center.x - origin.x;
      const dy = center.y - origin.y;
      let primary = 0;
      let secondary = 0;
      if (direction === "left") { primary = -dx; secondary = Math.abs(dy); }
      else if (direction === "right") { primary = dx; secondary = Math.abs(dy); }
      else if (direction === "up") { primary = -dy; secondary = Math.abs(dx); }
      else if (direction === "down") { primary = dy; secondary = Math.abs(dx); }
      else throw new RangeError(`bad direction ${direction}`);
      if (primary <= 0) continue;
      const score = primary + secondary * 2;
      if (score < bestScore) {
        bestScore = score;
        best = candidate;
      }
    }
    if (best) this.focusWindow(best);
    return best;
  }
  minimizeWindow(winOrId) {
    const win = typeof winOrId === "object" ? winOrId : this.getWindow(winOrId);
    if (!win) return false;
    this.invalidateWindow(win);
    const done = win.minimize();
    if (done && this.focusedWindowId === win.id) {
      win.focused = false;
      this.focusedWindowId = null;
      const next = this.topmostFocusable();
      if (next) this.focusWindow(next);
      else this.seat.setKeyboardFocus(null);
    }
    this.invalidate();
    return done;
  }
  restoreWindow(winOrId) {
    const win = typeof winOrId === "object" ? winOrId : this.getWindow(winOrId);
    if (!win) return false;
    if (win.isMinimized()) win.unminimize();
    else win.restore();
    this.focusWindow(win);
    this.invalidateWindow(win);
    return true;
  }
  maximizeWindow(winOrId) {
    const win = typeof winOrId === "object" ? winOrId : this.getWindow(winOrId);
    if (!win) return false;
    this.invalidateWindow(win);
    const done = win.maximize(this.workArea());
    this.focusWindow(win);
    this.invalidate();
    return done;
  }
  fullscreenWindow(winOrId) {
    const win = typeof winOrId === "object" ? winOrId : this.getWindow(winOrId);
    if (!win) return false;
    const done = win.fullscreen(this.outputRect());
    this.focusWindow(win);
    this.invalidate();
    return done;
  }
  snapWindow(winOrId, zone) {
    const win = typeof winOrId === "object" ? winOrId : this.getWindow(winOrId);
    if (!win) return false;
    this.invalidateWindow(win);
    const done = win.snapTo(zone, this.workArea());
    this.focusWindow(win);
    this.invalidate();
    return done;
  }
  tileWindows(layout = "master-stack", options = {}) {
    const workspace = this.workspaces[this.activeWorkspaceId];
    workspace.layout = layout;
    const windows = this.visibleWindows();
    const rects = applyTilingLayout(layout, windows, this.workArea(), {
      gap: options.gap ?? workspace.gap,
      masterRatio: options.masterRatio ?? workspace.masterRatio,
      columns: options.columns,
    });
    this.invalidate();
    this.emit("tiled", { layout, rects });
    return rects;
  }
  switchWorkspace(id) {
    if (!this.workspaces[id]) throw new RangeError(`no workspace ${id}`);
    if (id === this.activeWorkspaceId) return false;
    const previous = this.activeWorkspaceId;
    this.activeWorkspaceId = id;
    const remembered = this.workspaces[id].focusedWindowId;
    const target = remembered ? this.getWindow(remembered) : null;
    if (target && target.isVisibleOn(id)) this.focusWindow(target, { raise: false });
    else {
      const top = this.topmostFocusable();
      if (top) this.focusWindow(top, { raise: false });
      else {
        this.focusedWindowId = null;
        this.seat.setKeyboardFocus(null);
      }
    }
    this.invalidate();
    this.emit("workspace-switched", { from: previous, to: id });
    return true;
  }
  nextWorkspace() {
    return this.switchWorkspace((this.activeWorkspaceId + 1) % this.workspaces.length);
  }
  previousWorkspace() {
    const count = this.workspaces.length;
    return this.switchWorkspace((this.activeWorkspaceId - 1 + count) % count);
  }
  addWorkspace(name = null) {
    const workspace = new Workspace(this.workspaces.length, name);
    this.workspaces.push(workspace);
    return workspace;
  }
  moveWindowToWorkspace(winOrId, workspaceId, follow = false) {
    const win = typeof winOrId === "object" ? winOrId : this.getWindow(winOrId);
    if (!win || !this.workspaces[workspaceId]) return false;
    win.workspaceId = workspaceId;
    this.invalidate();
    if (follow) this.switchWorkspace(workspaceId);
    else if (this.focusedWindowId === win.id && workspaceId !== this.activeWorkspaceId) {
      const next = this.topmostFocusable();
      if (next) this.focusWindow(next);
    }
    this.emit("window-moved-workspace", { window: win, workspaceId });
    return true;
  }
  addLayerSurface(surface, x, y, layer = "top") {
    const entry = { surface, x, y, layer };
    this.layerSurfaces.push(entry);
    this.invalidate(surface.boundsAt(x, y));
    return entry;
  }
  removeLayerSurface(surface) {
    const before = this.layerSurfaces.length;
    this.layerSurfaces = this.layerSurfaces.filter((entry) => entry.surface !== surface);
    this.invalidate();
    return this.layerSurfaces.length !== before;
  }
  addPopup(surface, x, y, parentWindow = null) {
    const popup = { surface, x, y, parentWindow };
    this.popups.push(popup);
    this.invalidate(surface.boundsAt(x, y));
    return popup;
  }
  dismissPopups() {
    const count = this.popups.length;
    this.popups.length = 0;
    if (count) this.invalidate();
    return count;
  }
  hitTest(x, y) {
    if (this.dock) {
      const dockHit = this.dock.hitTest(x, y, this.outputRect(), this.seat.pointer, this.windows);
      if (dockHit?.appId) return { kind: "dock", entry: dockHit, target: null, zone: HitZone.CLIENT };
    }
    if (this.taskbar) {
      const barHit = this.taskbar.hitTest(
        x, y, this.outputRect(), this.windows, this.focusedWindowId,
        this.workspaces.length, this.activeWorkspaceId,
      );
      if (barHit) return { kind: "taskbar", entry: barHit, target: null, zone: HitZone.CLIENT };
    }
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const popup = this.popups[i];
      const hit = popup.surface.hitTest(x, y, popup.x, popup.y);
      if (hit) {
        return {
          kind: "popup", popup, target: hit.surface,
          localX: hit.localX, localY: hit.localY, zone: HitZone.CLIENT,
        };
      }
    }
    const ordered = this.visibleWindows().slice().reverse();
    for (const win of ordered) {
      const zone = win.hitTest(x, y);
      if (zone === HitZone.NONE) continue;
      const client = win.clientRect();
      return {
        kind: "window",
        window: win,
        target: win.surface,
        zone,
        localX: x - client.x,
        localY: y - client.y,
        cursor: win.cursorForZone(zone),
      };
    }
    for (let i = this.layerSurfaces.length - 1; i >= 0; i--) {
      const entry = this.layerSurfaces[i];
      const hit = entry.surface.hitTest(x, y, entry.x, entry.y);
      if (hit) {
        return {
          kind: "layer", entry, target: hit.surface,
          localX: hit.localX, localY: hit.localY, zone: HitZone.CLIENT,
        };
      }
    }
    return { kind: "background", target: null, zone: HitZone.NONE, localX: x, localY: y };
  }
  pointerMotion(x, y, timeMs = this.nowMs) {
    const clampedX = clamp(x, 0, this.width - 1);
    const clampedY = clamp(y, 0, this.height - 1);
    const hit = this.seat.pointerGrab ? null : this.hitTest(clampedX, clampedY);
    const previousHover = this.hoverWindowId;
    if (hit?.window) {
      this.hoverWindowId = hit.window.id;
      this.hoverZone = hit.zone;
    } else if (!this.seat.pointerGrab) {
      this.hoverWindowId = null;
      this.hoverZone = HitZone.NONE;
    }
    const event = this.seat.pointerMotion(clampedX, clampedY, timeMs, hit);
    if (this.seat.pointerGrab?.kind === "move") {
      const zone = detectSnapZone({ x: clampedX, y: clampedY }, this.workArea(), 18);
      this.snapPreview = zone === SnapZone.NONE ? null : zone;
    }
    if (previousHover !== this.hoverWindowId || this.seat.pointerGrab) this.invalidate();
    this.scheduler.requestFrame();
    return event;
  }
  pointerButton(button, pressed, timeMs = this.nowMs) {
    const { x, y } = this.seat.pointer;
    const hit = this.seat.pointerGrab ? null : this.hitTest(x, y);
    const event = this.seat.pointerButton(button, pressed, timeMs, hit);
    if (!pressed && this.snapPreview && !this.seat.pointerGrab) {
      const win = this.focusedWindow();
      if (win) this.snapWindow(win, this.snapPreview);
      this.snapPreview = null;
      return event;
    }
    if (!pressed) {
      this.snapPreview = null;
      this.invalidate();
      return event;
    }
    if (!hit) return event;
    if (hit.kind === "taskbar") {
      this.handleTaskbarClick(hit.entry);
      return event;
    }
    if (hit.kind === "dock") {
      this.handleDockClick(hit.entry);
      return event;
    }
    if (hit.kind === "background") {
      this.dismissPopups();
      return event;
    }
    if (hit.kind !== "window") return event;
    const win = hit.window;
    this.focusWindow(win);
    if (button !== PointerButton.LEFT) return event;
    if (hit.zone === HitZone.CLOSE) {
      this.closeWindow(win);
    } else if (hit.zone === HitZone.MINIMIZE) {
      this.minimizeWindow(win);
    } else if (hit.zone === HitZone.MAXIMIZE) {
      if (win.isMaximized()) this.restoreWindow(win);
      else this.maximizeWindow(win);
    } else if (hit.zone === HitZone.TITLEBAR) {
      if (event.clickCount >= 2) {
        if (win.isMaximized()) this.restoreWindow(win);
        else this.maximizeWindow(win);
      } else if (win.state === WindowState.MAXIMIZED || win.state === WindowState.SNAPPED) {
        const restore = win.restoreRect;
        win.restore();
        if (restore) {
          win.x = Math.round(x - restore.width / 2);
          win.y = Math.round(y - 15);
        }
        this.seat.startPointerGrab(new DragGrab(win, { x, y }, win.logicalRect(), this.workArea()));
      } else {
        this.seat.startPointerGrab(new DragGrab(win, { x, y }, win.logicalRect(), this.workArea()));
      }
    } else if (String(hit.zone).startsWith("resize-")) {
      this.seat.startPointerGrab(new ResizeGrab(win, hit.zone, { x, y }, win.logicalRect()));
    }
    this.invalidate();
    return event;
  }
  handleTaskbarClick(entry) {
    if (!entry) return false;
    if (entry.kind === "workspace") return this.switchWorkspace(entry.index);
    if (entry.windowId !== null && entry.windowId !== undefined) {
      const win = this.getWindow(entry.windowId);
      if (!win) return false;
      if (win.workspaceId !== this.activeWorkspaceId) this.switchWorkspace(win.workspaceId);
      if (win.isMinimized()) return this.restoreWindow(win);
      if (win.id === this.focusedWindowId) return this.minimizeWindow(win);
      return this.focusWindow(win);
    }
    this.emit("taskbar-launch", { appId: entry.appId });
    return true;
  }
  handleDockClick(entry) {
    if (!entry?.appId) return false;
    const win = this.windows.find((candidate) => candidate.appId === entry.appId);
    if (win) {
      if (win.workspaceId !== this.activeWorkspaceId) this.switchWorkspace(win.workspaceId);
      if (win.isMinimized()) return this.restoreWindow(win);
      return this.focusWindow(win);
    }
    this.emit("dock-launch", { appId: entry.appId });
    return true;
  }
  pointerAxis(deltaX, deltaY, timeMs = this.nowMs) {
    return this.seat.pointerAxis(deltaX, deltaY, timeMs);
  }
  bindKey(combo, action) {
    const binding = new KeyBinding(combo, action);
    this.keyBindings.push(binding);
    return binding;
  }
  unbindKey(combo) {
    const before = this.keyBindings.length;
    this.keyBindings = this.keyBindings.filter((binding) => binding.combo !== combo);
    return before - this.keyBindings.length;
  }
  installDefaultKeyBindings() {
    this.bindKey("super+Tab", () => this.focusNext(1));
    this.bindKey("alt+Tab", () => this.focusNext(1));
    this.bindKey("super+q", () => {
      const win = this.focusedWindow();
      if (win) this.closeWindow(win);
    });
    this.bindKey("super+m", () => {
      const win = this.focusedWindow();
      if (win) this.minimizeWindow(win);
    });
    this.bindKey("super+f", () => {
      const win = this.focusedWindow();
      if (!win) return;
      if (win.isFullscreen()) this.restoreWindow(win);
      else this.fullscreenWindow(win);
    });
    this.bindKey("super+Up", () => {
      const win = this.focusedWindow();
      if (win) this.maximizeWindow(win);
    });
    this.bindKey("super+Down", () => {
      const win = this.focusedWindow();
      if (win) this.minimizeWindow(win);
    });
    this.bindKey("super+Left", () => {
      const win = this.focusedWindow();
      if (win) this.snapWindow(win, SnapZone.LEFT);
    });
    this.bindKey("super+Right", () => {
      const win = this.focusedWindow();
      if (win) this.snapWindow(win, SnapZone.RIGHT);
    });
    for (let i = 1; i <= 9; i++) {
      this.bindKey(`super+${i}`, () => {
        if (this.workspaces[i - 1]) this.switchWorkspace(i - 1);
      });
      this.bindKey(`super+shift+${i}`, () => {
        const win = this.focusedWindow();
        if (win && this.workspaces[i - 1]) this.moveWindowToWorkspace(win, i - 1);
      });
    }
    this.bindKey("super+t", () => this.tileWindows("master-stack"));
    this.bindKey("super+g", () => this.tileWindows("grid"));
    this.bindKey("super+o", () => this.toggleOverview());
  }
  keyEvent(key, pressed, timeMs = this.nowMs, options = {}) {
    const event = this.seat.keyEvent(key, pressed, timeMs, options);
    if (pressed && !event.consumedByGrab) {
      for (const binding of this.keyBindings) {
        if (binding.matches(event)) {
          binding.action(event, this);
          event.handledByBinding = binding.combo;
          this.invalidate();
          break;
        }
      }
    }
    return event;
  }
  setClipboardText(text, owner = null) {
    this.clipboard.setText(text, { owner, now: this.nowMs });
    this.emit("clipboard-changed", { clipboard: this.clipboard });
    return this.clipboard;
  }
  getClipboardText() {
    return this.clipboard.getText();
  }
  setPrimarySelection(text, owner = null) {
    this.primarySelection.setText(text, { owner, now: this.nowMs });
    return this.primarySelection;
  }
  animateOpen(win) {
    win.renderScale = 0.92;
    win.renderOpacity = 0;
    win.renderOffsetY = 18;
    this.animator.tween({
      from: 0,
      to: 1,
      durationMs: 220,
      easing: "easeOutCubic",
      tag: `open-${win.id}`,
      onUpdate: (value) => {
        win.renderScale = 0.92 + 0.08 * value;
        win.renderOpacity = value;
        win.renderOffsetY = Math.round(18 * (1 - value));
        this.invalidateWindow(win);
      },
      onComplete: () => {
        win.renderScale = 1;
        win.renderOpacity = 1;
        win.renderOffsetY = 0;
        this.invalidateWindow(win);
      },
    });
    this.scheduler.requestAnimation();
  }
  animateClose(win, finish) {
    this.animator.cancelByTag(`open-${win.id}`);
    this.animator.tween({
      from: 1,
      to: 0,
      durationMs: 160,
      easing: "easeInCubic",
      tag: `close-${win.id}`,
      onUpdate: (value) => {
        win.renderScale = 0.94 + 0.06 * value;
        win.renderOpacity = value;
        this.invalidateWindow(win);
      },
      onComplete: () => finish(),
    });
    this.scheduler.requestAnimation();
  }
  animateGeometry(win, targetRect, durationMs = 280) {
    const spring = new SpringRect(win.logicalRect(), { stiffness: 180, damping: 28 });
    spring.setTarget(Rect.from(targetRect));
    win.animation = spring;
    this.animator.addSpring(spring);
    const apply = () => {
      const value = spring.value();
      win.x = Math.round(value.x);
      win.y = Math.round(value.y);
      win.width = Math.max(win.minWidth, Math.round(value.width));
      win.height = Math.max(win.minHeight, Math.round(value.height));
      win.ensureSurfaceBuffer();
      this.invalidateWindow(win);
    };
    win.animationApply = apply;
    this.scheduler.requestAnimation();
    return spring;
  }
  stepAnimations(dtMs) {
    const wasActive = this.animator.hasActive();
    this.animator.step(dtMs);
    for (const win of this.windows) {
      if (win.animation && win.animationApply) {
        win.animationApply();
        if (win.animation.isAtRest()) {
          this.animator.removeSpring(win.animation);
          win.animation = null;
          win.animationApply = null;
        }
      }
    }
    if (wasActive || this.animator.hasActive()) {
      this.invalidate();
      this.scheduler.requestAnimation();
    }
    return this.animator.hasActive();
  }
  finishAnimations() {
    let guard = 0;
    while (this.animator.hasActive() && guard++ < 600) this.stepAnimations(16.666);
    return guard;
  }
  toggleOverview() {
    this.overviewActive = !this.overviewActive;
    this.invalidate();
    this.emit("overview", { active: this.overviewActive });
    return this.overviewActive;
  }
  overviewRects() {
    const windows = this.visibleWindows();
    if (windows.length === 0) return [];
    const area = this.workArea().inset(36);
    const cols = Math.ceil(Math.sqrt(windows.length));
    const rows = Math.ceil(windows.length / cols);
    const cells = area.splitGrid(cols, rows, 24);
    return windows.map((win, index) => ({ window: win, rect: cells[index].rounded() }));
  }
  drawWallpaper(fb, clip) {
    let count = 0;
    if (this.wallpaperSurface?.mapped) {
      count += this.wallpaperSurface.renderInto(fb, 0, 0);
      return count;
    }
    const gradient = new Gradient([
      { at: 0, color: this.wallpaperTop },
      { at: 0.55, color: this.wallpaperTop.mix(this.wallpaperBottom, 0.55) },
      { at: 1, color: this.wallpaperBottom },
    ]);
    count += fb.fillGradient(this.outputRect(), gradient, "vertical", this.outputRect());
    const dotColor = new Color(255, 255, 255, 34);
    const startX = Math.floor(clip.x / 48) * 48;
    const startY = Math.floor(clip.y / 48) * 48;
    for (let y = startY; y < clip.bottom; y += 48) {
      for (let x = startX; x < clip.right; x += 48) {
        if (clip.expand(3).containsPoint(x + 24, y + 24)) count += fb.drawCircle(x + 24, y + 24, 2, dotColor);
      }
    }
    return count;
  }
  drawWindow(fb, win) {
    const frame = win.frameRect();
    let count = 0;
    const plain = win.isFullscreen() || win.state === WindowState.MAXIMIZED;
    if (this.shadowsEnabled && !plain) {
      count += drawShadow(fb, frame, {
        radius: this.theme.shadowRadius,
        cornerRadius: this.theme.cornerRadius,
        color: this.theme.shadowColor,
        offsetY: win.focused ? 10 : 6,
        opacity: win.opacity * win.renderOpacity,
      }, this.shadowCache);
    }
    count += win.drawDecorations(fb, {
      focused: win.focused,
      hoverZone: this.hoverWindowId === win.id ? this.hoverZone : HitZone.NONE,
    });
    const client = win.clientRect();
    if (win.surface.mapped && client.width > 0 && client.height > 0) {
      const size = win.surface.size();
      const scaleX = client.width / Math.max(1, win.surface.buffer.width);
      const scaleY = client.height / Math.max(1, win.surface.buffer.height);
      void size;
      count += fb.blit(win.surface.buffer.framebuffer, client.x, client.y, null, {
        opacity: win.opacity * win.renderOpacity,
        scaleX,
        scaleY,
      });
      for (const child of win.surface.children) {
        count += child.renderInto(
          fb,
          client.x + (child.subX ?? 0),
          client.y + (child.subY ?? 0),
          { opacity: win.opacity * win.renderOpacity },
        );
      }
    }
    return count;
  }
  drawTaskbar(fb, clip = null) {
    if (!this.taskbar) return 0;
    if (clip && !this.taskbar.rect(this.outputRect()).intersects(clip)) return 0;
    const layout = this.taskbar.layout(
      this.outputRect(), this.windows, this.focusedWindowId,
      this.workspaces.length, this.activeWorkspaceId,
    );
    const bar = layout.bar;
    let count = 0;
    if (this.blurEnabled) {
      count += frostedGlass(fb, bar, {
        radius: 6,
        tint: new Color(18, 20, 34, 150),
        cornerRadius: 0,
      });
    } else {
      count += fb.blendRect(bar, new Color(18, 20, 34, 225));
    }
    count += fb.blendRect(new Rect(bar.x, bar.y, bar.width, 1), new Color(255, 255, 255, 60));
    for (const entry of layout.entries) {
      if (entry.kind === "workspace") {
        const fill = entry.active ? new Color(120, 180, 255, 255) : new Color(70, 76, 96, 255);
        count += fb.fillRoundedRect(entry.rect, 7, fill);
        const label = String(entry.index + 1);
        const size = measureText(label, 1);
        count += drawText(
          fb,
          entry.rect.centerX - size.width / 2,
          entry.rect.centerY - size.height / 2,
          label,
          new Color(255, 255, 255),
          1,
        );
      } else if (entry.kind === "window" || entry.kind === "pinned") {
        const fill = entry.focused
          ? new Color(88, 120, 200, 235)
          : entry.minimized
            ? new Color(52, 56, 72, 200)
            : new Color(64, 70, 92, 220);
        count += fb.fillRoundedRect(entry.rect, 8, fill);
        if (entry.urgent) {
          count += fb.strokeRoundedRect(entry.rect, 8, new Color(255, 170, 0), 2);
        }
        const label = truncateText(entry.title, entry.rect.width - 22, 1);
        count += drawText(
          fb,
          entry.rect.x + 10,
          entry.rect.centerY - 4,
          label,
          entry.running ? new Color(255, 255, 255) : new Color(170, 175, 190),
          1,
        );
        if (entry.running) {
          count += fb.fillRoundedRect(
            new Rect(entry.rect.centerX - 12, entry.rect.bottom - 4, 24, 3),
            2,
            entry.focused ? new Color(255, 255, 255) : new Color(150, 170, 220),
          );
        }
      } else if (entry.kind === "clock") {
        const size = measureText(entry.text, 2);
        count += drawText(
          fb,
          entry.rect.centerX - size.width / 2,
          entry.rect.centerY - size.height / 2,
          entry.text,
          new Color(255, 255, 255),
          2,
        );
      }
    }
    return count;
  }
  drawDock(fb, clip = null) {
    if (!this.dock) return 0;
    if (clip && !this.dock.baseRect(this.outputRect()).expand(24).intersects(clip)) return 0;
    const layout = this.dock.layout(this.outputRect(), this.seat.pointer, this.windows);
    let count = 0;
    if (this.blurEnabled) {
      count += frostedGlass(fb, layout.dock, {
        radius: 8,
        tint: new Color(30, 32, 48, 130),
        cornerRadius: 18,
      });
    } else {
      count += fb.fillRoundedRect(layout.dock, 18, new Color(30, 32, 48, 220));
    }
    const palette = [
      new Color(230, 90, 90), new Color(90, 180, 250), new Color(90, 220, 140),
      new Color(250, 200, 80), new Color(190, 120, 250), new Color(250, 140, 190),
    ];
    layout.entries.forEach((entry, index) => {
      const color = palette[index % palette.length];
      count += fb.fillRoundedRect(entry.rect, 12, color);
      const initial = (entry.title ?? entry.appId).slice(0, 1).toUpperCase();
      const size = measureText(initial, 2);
      count += drawText(
        fb,
        entry.rect.centerX - size.width / 2,
        entry.rect.centerY - size.height / 2,
        initial,
        new Color(255, 255, 255),
        2,
      );
      if (entry.running) {
        count += fb.drawCircle(entry.rect.centerX, layout.dock.bottom - 5, 2, new Color(255, 255, 255));
      }
    });
    return count;
  }
  drawCursor(fb, clip = null) {
    const { x, y } = this.seat.pointer;
    if (clip && !new Rect(x, y, 20, 20).intersects(clip)) return 0;
    let count = 0;
    const ink = new Color(255, 255, 255, 255);
    const outline = new Color(20, 20, 20, 255);
    for (let row = 0; row < 18; row++) {
      const width = row < 12 ? Math.max(1, Math.round(row * 0.72)) : Math.max(1, 18 - row);
      count += fb.blendRect(new Rect(x, y + row, width + 2, 1), outline);
      if (width > 1) count += fb.blendRect(new Rect(x + 1, y + row, width - 1, 1), ink);
    }
    return count;
  }
  drawSnapPreview(fb) {
    if (!this.snapPreview) return 0;
    const area = this.workArea();
    const halfW = Math.floor(area.width / 2);
    const halfH = Math.floor(area.height / 2);
    let rect = null;
    if (this.snapPreview === SnapZone.LEFT) rect = new Rect(area.x, area.y, halfW, area.height);
    else if (this.snapPreview === SnapZone.RIGHT) {
      rect = new Rect(area.x + halfW, area.y, area.width - halfW, area.height);
    } else if (this.snapPreview === SnapZone.TOP) rect = area.clone();
    else if (this.snapPreview === SnapZone.TOP_LEFT) rect = new Rect(area.x, area.y, halfW, halfH);
    else if (this.snapPreview === SnapZone.TOP_RIGHT) {
      rect = new Rect(area.x + halfW, area.y, area.width - halfW, halfH);
    } else if (this.snapPreview === SnapZone.BOTTOM_LEFT) {
      rect = new Rect(area.x, area.y + halfH, halfW, area.height - halfH);
    } else if (this.snapPreview === SnapZone.BOTTOM_RIGHT) {
      rect = new Rect(area.x + halfW, area.y + halfH, area.width - halfW, area.height - halfH);
    } else if (this.snapPreview === SnapZone.BOTTOM) {
      rect = new Rect(area.x, area.y + halfH, area.width, area.height - halfH);
    }
    if (!rect) return 0;
    let count = fb.fillRoundedRect(rect.inset(8), 14, new Color(120, 190, 255, 72));
    count += fb.strokeRoundedRect(rect.inset(8), 14, new Color(160, 215, 255, 220), 2);
    return count;
  }
  drawOverview(fb) {
    if (!this.overviewActive) return 0;
    let count = fb.blendRect(this.outputRect(), new Color(8, 10, 20, 170));
    for (const { window: win, rect } of this.overviewRects()) {
      count += fb.fillRoundedRect(rect, 14, new Color(245, 245, 250, 255));
      const client = win.clientRect();
      if (win.surface.buffer) {
        count += fb.blit(win.surface.buffer.framebuffer, rect.x + 8, rect.y + 34, null, {
          scaleX: (rect.width - 16) / win.surface.buffer.width,
          scaleY: (rect.height - 44) / win.surface.buffer.height,
        });
      }
      void client;
      const label = truncateText(win.title, rect.width - 20, 1);
      count += drawText(fb, rect.x + 10, rect.y + 12, label, new Color(30, 30, 40), 1);
      if (win.focused) count += fb.strokeRoundedRect(rect, 14, new Color(120, 190, 255), 3);
    }
    return count;
  }
  renderSceneRect(fb, clip) {
    let count = 0;
    fb.pushClip(clip);
    try {
      count += this.drawWallpaper(fb, clip);
      for (const entry of this.layerSurfaces) {
        if (entry.layer === "background" || entry.layer === "bottom") {
          count += entry.surface.renderInto(fb, entry.x, entry.y);
        }
      }
      for (const win of this.visibleWindows()) {
        if (win.frameRect().expand(40).intersects(clip)) count += this.drawWindow(fb, win);
      }
      for (const entry of this.layerSurfaces) {
        if (entry.layer === "top" || entry.layer === "overlay") {
          count += entry.surface.renderInto(fb, entry.x, entry.y);
        }
      }
      for (const popup of this.popups) {
        count += popup.surface.renderInto(fb, popup.x, popup.y);
      }
      count += this.drawSnapPreview(fb);
      count += this.drawOverview(fb);
      const fullscreen = this.visibleWindows().some((win) => win.isFullscreen());
      if (!fullscreen) {
        count += this.drawTaskbar(fb, clip);
        count += this.drawDock(fb, clip);
      }
      count += this.drawCursor(fb, clip);
    } finally {
      fb.popClip();
    }
    return count;
  }
  collectSurfaceDamage() {
    let added = 0;
    for (const win of this.visibleWindows()) {
      const damage = win.surface.takeDamage();
      if (!damage.isEmpty()) {
        const client = win.clientRect();
        damage.translate(client.x, client.y);
        this.damage.addRegion(damage);
        added += damage.area();
      }
      const fbDamage = win.surface.buffer?.framebuffer.takeDamage();
      if (fbDamage && !fbDamage.isEmpty() && win.surface.damage.isEmpty()) {
        const client = win.clientRect();
        const shifted = fbDamage.clone();
        shifted.translate(client.x, client.y);
        this.damage.addRegion(shifted);
        added += shifted.area();
      }
    }
    return added;
  }
  render(nowMs = this.nowMs, options = {}) {
    this.nowMs = nowMs;
    this.collectSurfaceDamage();
    const force = options.force ?? false;
    if (force) this.damage.add(this.outputRect());
    const damage = this.damage.clone();
    damage.intersect(this.outputRect());
    damage.simplify(options.maxDamageRects ?? 32);
    const damageArea = damage.area();
    const before = this.framebuffer.counters();
    let drawn = 0;
    if (damageArea > 0) {
      for (const rect of damage.rects) drawn += this.renderSceneRect(this.framebuffer, rect);
      if (this.scanlinesEnabled) scanlines(this.framebuffer, 2, 28);
    }
    this.damage.clear();
    this.framebuffer.takeDamage();
    const after = this.framebuffer.counters();
    const pixelsTouched = (after.written - before.written) + (after.blended - before.blended);
    this.frameCount++;
    let output = this.framebuffer;
    if (this.templeMode || this.ditherMode) output = this.makeTempleOutput();
    this.outputFramebuffer = output;
    const fullArea = this.width * this.height;
    this.lastRenderStats = {
      frame: this.frameCount,
      timeMs: nowMs,
      damageRects: damage.rects.length,
      damageArea,
      fullArea,
      damagePercent: fullArea ? (damageArea / fullArea) * 100 : 0,
      savedPercent: fullArea ? Math.max(0, 100 - (damageArea / fullArea) * 100) : 0,
      pixelsDrawn: drawn,
      pixelsTouched,
      pixelsWritten: after.written - before.written,
      pixelsBlended: after.blended - before.blended,
      windowsVisible: this.visibleWindows().length,
      ditherMode: this.ditherMode,
      templeMode: this.templeMode,
      outputWidth: output.width,
      outputHeight: output.height,
    };
    for (const win of this.visibleWindows()) win.surface.fireFrameCallbacks(nowMs);
    this.emit("rendered", { stats: this.lastRenderStats });
    return this.lastRenderStats;
  }
  makeTempleOutput() {
    const scaled = (this.width === 640 && this.height === 480)
      ? this.framebuffer
      : this.framebuffer.resizeBilinear(640, 480);
    const quantized = scaled.quantizeToPalette(TEMPLE_PALETTE, true, 56);
    quantized.palette = TEMPLE_PALETTE;
    return quantized;
  }
  setTempleMode(enabled) {
    this.templeMode = Boolean(enabled);
    this.ditherMode = this.templeMode ? true : this.ditherMode;
    this.invalidate();
    return this.templeMode;
  }
  setDitherMode(enabled) {
    this.ditherMode = Boolean(enabled);
    this.invalidate();
    return this.ditherMode;
  }
  frame(nowMs, options = {}) {
    const dtMs = Math.max(0, nowMs - this.nowMs);
    this.nowMs = nowMs;
    if (this.animator.hasActive()) this.stepAnimations(Math.min(dtMs || 16.666, 64));
    const outcome = this.scheduler.tick(nowMs, () => {
      const stats = this.render(nowMs, options);
      return { renderMs: 0, stats };
    });
    if (!outcome.rendered && (options.force ?? false)) {
      const stats = this.render(nowMs, options);
      return { rendered: true, stats, forced: true };
    }
    return { ...outcome, stats: outcome.result?.stats ?? this.lastRenderStats };
  }
  runFrames(count, startMs = this.nowMs) {
    let time = startMs;
    let rendered = 0;
    for (let i = 0; i < count; i++) {
      time += this.scheduler.frameIntervalMs;
      this.scheduler.requestFrame();
      const outcome = this.frame(time);
      if (outcome.rendered) rendered++;
    }
    return rendered;
  }
  screenshotPPM() {
    if (this.damage.area() > 0 || !this.lastRenderStats) this.render(this.nowMs, { force: true });
    return this.outputFramebuffer.toPPM();
  }
  screenshotRegionPPM(rect) {
    if (this.damage.area() > 0 || !this.lastRenderStats) this.render(this.nowMs, { force: true });
    const source = this.templeMode || this.ditherMode ? this.outputFramebuffer : this.framebuffer;
    return source.crop(rect).toPPM();
  }
  screenshotFramebuffer() {
    if (this.damage.area() > 0 || !this.lastRenderStats) this.render(this.nowMs, { force: true });
    return this.outputFramebuffer.clone();
  }
  setClockText(text) {
    if (this.taskbar) this.taskbar.clockText = String(text);
    this.invalidate();
    return text;
  }
  setWallpaper(top, bottom) {
    this.wallpaperTop = Color.from(top);
    this.wallpaperBottom = Color.from(bottom ?? top);
    this.invalidate();
    return this;
  }
  resizeOutput(width, height) {
    this.output.width = width;
    this.output.height = height;
    this.width = this.output.logicalWidth();
    this.height = this.output.logicalHeight();
    this.framebuffer = new Framebuffer(this.width, this.height);
    this.outputFramebuffer = this.framebuffer;
    this.shadowCache.clear();
    for (const win of this.windows) {
      if (win.isMaximized()) win.maximize(this.workArea());
      else if (win.isFullscreen()) win.fullscreen(this.outputRect());
      else win.setGeometry(win.logicalRect().clampInside(this.workArea()));
    }
    this.invalidate();
    this.emit("output-resized", { width: this.width, height: this.height });
    return this.outputRect();
  }
  stats() {
    return {
      output: this.output.toJSON(),
      windows: this.windows.length,
      visibleWindows: this.visibleWindows().length,
      activeWorkspace: this.activeWorkspaceId,
      focusedWindowId: this.focusedWindowId,
      frameCount: this.frameCount,
      scheduler: this.scheduler.stats(),
      shadowCache: this.shadowCache.stats(),
      lastRender: this.lastRenderStats,
      clipboardMime: this.clipboard.mimeTypes(),
      animationsActive: this.animator.activeCount(),
    };
  }
  toJSON() {
    return {
      output: this.output.toJSON(),
      activeWorkspace: this.activeWorkspaceId,
      workspaces: this.workspaces.map((workspace) => workspace.toJSON()),
      windows: this.windows.map((win) => win.toJSON()),
      focusedWindowId: this.focusedWindowId,
    };
  }
}
export function createCompositor(options = {}) {
  return new Compositor(options);
}
export function createDemoScene(options = {}) {
  const compositor = new Compositor({
    width: options.width ?? 1280,
    height: options.height ?? 800,
    animations: false,
    dock: new DockModel({
      apps: [
        { appId: "terminal", title: "Terminal" },
        { appId: "editor", title: "Editor" },
        { appId: "browser", title: "Browser" },
        { appId: "music", title: "Music" },
      ],
    }),
  });
  compositor.taskbar.pin("terminal");
  compositor.taskbar.pin("editor");
  const terminal = compositor.createWindow({
    title: "Temple Terminal",
    appId: "terminal",
    x: 70,
    y: 60,
    width: 560,
    height: 380,
    animate: false,
  });
  terminal.surface.buffer.framebuffer.clear(new Color(16, 24, 20));
  drawText(
    terminal.surface.buffer.framebuffer,
    18, 18,
    "TEMPLEOS-PAW COMPOSITOR",
    new Color(120, 255, 160),
    2,
  );
  drawText(
    terminal.surface.buffer.framebuffer,
    18, 52,
    "RGBA FRAMEBUFFER OK",
    new Color(200, 255, 220),
    1,
  );
  const editor = compositor.createWindow({
    title: "Paw Editor - notes.txt",
    appId: "editor",
    x: 520,
    y: 150,
    width: 520,
    height: 360,
    animate: false,
  });
  editor.surface.buffer.framebuffer.clear(new Color(252, 250, 240));
  drawText(editor.surface.buffer.framebuffer, 18, 18, "HELLO FROM OS2", new Color(40, 40, 60), 2);
  compositor.focusWindow(editor);
  compositor.render(0, { force: true });
  return compositor;
}
export { Surface, SurfaceRole };
