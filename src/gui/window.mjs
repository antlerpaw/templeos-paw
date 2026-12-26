import { clamp, Rect } from './geometry.mjs';
import { FONT_HEIGHT, measureText, truncateText } from './framebuffer.mjs';
import { EventType, Key, MouseButton } from './events.mjs';
import { getTheme } from './theme.mjs';
import { collectWidgets, isFocusableWidget } from './widgets.mjs';

let nextWindowId = 1;
export const TITLE_BAR_HEIGHT = 18;
export const RESIZE_BORDER = 5;
export const WindowState = Object.freeze({
  Normal: 'normal',
  Minimized: 'minimized',
  Maximized: 'maximized',
  Closed: 'closed',
});
export class Window {
  constructor(options = {}) {
    this.id = options.id ?? `window-${nextWindowId++}`;
    this.title = String(options.title ?? 'Window');
    this.x = options.x ?? 40;
    this.y = options.y ?? 40;
    this.width = options.width ?? options.w ?? 320;
    this.height = options.height ?? options.h ?? 220;
    this.minWidth = options.minWidth ?? 140;
    this.minHeight = options.minHeight ?? 90;
    this.maxWidth = options.maxWidth ?? Infinity;
    this.maxHeight = options.maxHeight ?? Infinity;
    this.state = WindowState.Normal;
    this.widgets = [];
    this.focusedWidget = null;
    this.resizable = options.resizable ?? true;
    this.movable = options.movable ?? true;
    this.closable = options.closable ?? true;
    this.minimizable = options.minimizable ?? true;
    this.maximizable = options.maximizable ?? true;
    this.alwaysOnTop = !!options.alwaysOnTop;
    this.modal = !!options.modal;
    this.restoreBounds = null;
    this.ariaLabel = options.ariaLabel ?? this.title;
    this.onClose = options.onClose ?? null;
    this.onFocus = options.onFocus ?? null;
    this.backgroundRole = options.backgroundRole ?? 'windowBg';
    this.enforceMinimumSize();
  }
  get bounds() { return new Rect(this.x, this.y, this.width, this.height); }
  get isMinimized() { return this.state === WindowState.Minimized; }
  get isMaximized() { return this.state === WindowState.Maximized; }
  get isClosed() { return this.state === WindowState.Closed; }
  get visible() { return !this.isMinimized && !this.isClosed; }
  enforceMinimumSize() {
    this.width = clamp(this.width, this.minWidth, this.maxWidth);
    this.height = clamp(this.height, this.minHeight, this.maxHeight);
  }
  setBounds(x, y, width, height) {
    this.x = Math.round(x);
    this.y = Math.round(y);
    this.width = Math.round(clamp(width, this.minWidth, this.maxWidth));
    this.height = Math.round(clamp(height, this.minHeight, this.maxHeight));
    return this.bounds;
  }
  move(x, y) {
    if (!this.movable || this.isMaximized) return false;
    this.x = Math.round(x);
    this.y = Math.round(y);
    return true;
  }
  moveBy(dx, dy) { return this.move(this.x + dx, this.y + dy); }
  resize(width, height) {
    if (!this.resizable || this.isMaximized) return false;
    this.width = Math.round(clamp(width, this.minWidth, this.maxWidth));
    this.height = Math.round(clamp(height, this.minHeight, this.maxHeight));
    return true;
  }
  titleBarRect() {
    return new Rect(this.x, this.y, this.width, TITLE_BAR_HEIGHT);
  }
  contentRect() {
    return new Rect(this.x + 2, this.y + TITLE_BAR_HEIGHT + 1,
      Math.max(0, this.width - 4), Math.max(0, this.height - TITLE_BAR_HEIGHT - 3));
  }
  buttonRects() {
    const size = 13;
    const y = this.y + 2;
    let right = this.x + this.width - 3;
    const rects = {};
    if (this.closable) { right -= size; rects.close = new Rect(right, y, size, size); right -= 2; }
    if (this.maximizable) { right -= size; rects.maximize = new Rect(right, y, size, size); right -= 2; }
    if (this.minimizable) { right -= size; rects.minimize = new Rect(right, y, size, size); }
    return rects;
  }
  resizeZoneAt(x, y) {
    if (!this.resizable || this.isMaximized) return null;
    const b = RESIZE_BORDER;
    const left = x >= this.x && x < this.x + b;
    const right = x < this.x + this.width && x >= this.x + this.width - b;
    const top = y >= this.y && y < this.y + b;
    const bottom = y < this.y + this.height && y >= this.y + this.height - b;
    if (top && left) return 'nw';
    if (top && right) return 'ne';
    if (bottom && left) return 'sw';
    if (bottom && right) return 'se';
    if (left) return 'w';
    if (right) return 'e';
    if (top) return 'n';
    if (bottom) return 's';
    return null;
  }
  hitTest(x, y) {
    if (!this.visible || !this.bounds.contains(x, y)) return null;
    const buttons = this.buttonRects();
    for (const [name, rect] of Object.entries(buttons)) {
      if (rect.contains(x, y)) return { zone: name, window: this, widget: null };
    }
    const resize = this.resizeZoneAt(x, y);
    if (resize) return { zone: `resize-${resize}`, window: this, widget: null, direction: resize };
    if (this.titleBarRect().contains(x, y)) {
      return { zone: 'title', window: this, widget: null };
    }
    const content = this.contentRect();
    const local = { x: x - content.x, y: y - content.y };
    const widget = this.widgetAt(local.x, local.y);
    if (widget) return { zone: 'widget', window: this, widget, local };
    return { zone: 'content', window: this, widget: null, local };
  }
  widgetAt(localX, localY) {
    for (let i = this.widgets.length - 1; i >= 0; i--) {
      const widget = this.widgets[i];
      if (!widget.visible) continue;
      if (widget.type === 'panel') {
        const child = widget.hitChild?.(localX, localY);
        if (child && widget.contains(localX, localY)) return child;
      }
      if (widget.type === 'menubar' && widget.openMenuWidget?.contains(localX, localY)) {
        return widget.openMenuWidget;
      }
      if (widget.contains(localX, localY)) return widget;
    }
    return null;
  }
  addWidget(widget) {
    widget.parent = this;
    this.widgets.push(widget);
    if (!this.focusedWidget && isFocusableWidget(widget)) this.focusWidget(widget);
    return widget;
  }
  addWidgets(widgets) {
    for (const widget of widgets) this.addWidget(widget);
    return widgets;
  }
  removeWidget(widget) {
    const index = this.widgets.indexOf(widget);
    if (index < 0) return false;
    this.widgets.splice(index, 1);
    if (this.focusedWidget === widget) {
      widget.focused = false;
      this.focusedWidget = this.focusableWidgets()[0] ?? null;
      if (this.focusedWidget) this.focusedWidget.focused = true;
    }
    return true;
  }
  allWidgets() {
    return collectWidgets(this.widgets);
  }
  focusableWidgets() {
    return this.allWidgets()
      .filter(isFocusableWidget)
      .sort((a, b) => (a.tabIndex - b.tabIndex) ||
        this.allWidgets().indexOf(a) - this.allWidgets().indexOf(b));
  }
  focusWidget(widget) {
    if (widget && !isFocusableWidget(widget)) return false;
    if (this.focusedWidget) this.focusedWidget.focused = false;
    this.focusedWidget = widget ?? null;
    if (this.focusedWidget) this.focusedWidget.focused = true;
    return true;
  }
  focusNext(direction = 1) {
    const list = this.focusableWidgets();
    if (!list.length) return null;
    const current = list.indexOf(this.focusedWidget);
    const next = current < 0
      ? (direction > 0 ? 0 : list.length - 1)
      : (current + direction + list.length) % list.length;
    this.focusWidget(list[next]);
    return this.focusedWidget;
  }
  minimize() {
    if (!this.minimizable || this.isClosed) return false;
    if (!this.isMinimized) this.restoreBounds = this.bounds;
    this.state = WindowState.Minimized;
    return true;
  }
  maximize(workArea = new Rect(0, 0, 640, 456)) {
    if (!this.maximizable || this.isClosed) return false;
    if (!this.isMaximized) this.restoreBounds = this.bounds;
    this.state = WindowState.Maximized;
    const area = Rect.from(workArea);
    this.x = area.x; this.y = area.y;
    this.width = area.width; this.height = area.height;
    return true;
  }
  restore() {
    if (this.isClosed) return false;
    const was = this.state;
    this.state = WindowState.Normal;
    if (this.restoreBounds && was !== WindowState.Minimized) {
      this.setBounds(this.restoreBounds.x, this.restoreBounds.y,
        this.restoreBounds.width, this.restoreBounds.height);
    } else if (this.restoreBounds && was === WindowState.Minimized) {
      this.setBounds(this.restoreBounds.x, this.restoreBounds.y,
        this.restoreBounds.width, this.restoreBounds.height);
    }
    return was !== WindowState.Normal;
  }
  toggleMaximize(workArea) {
    return this.isMaximized ? this.restore() : this.maximize(workArea);
  }
  close() {
    if (!this.closable) return false;
    this.state = WindowState.Closed;
    if (typeof this.onClose === 'function') this.onClose(this);
    return true;
  }
  describe() {
    const focus = this.focusedWidget ? `, focused ${this.focusedWidget.describe()}` : '';
    return `${this.title}, window, ${this.state}, ` +
      `${this.widgets.length} widgets${focus}`;
  }
  accessibleState() {
    return {
      id: this.id, role: 'window', label: this.ariaLabel,
      description: this.describe(), state: this.state,
      bounds: this.bounds.toJSON(),
      focusedWidgetId: this.focusedWidget?.id ?? null,
    };
  }
  dispatchMouse(event) {
    const hit = this.hitTest(event.x, event.y);
    if (!hit) {
      // Dragging widgets still need move/up outside the window.
      if (event.type === EventType.MouseMove || event.type === EventType.MouseUp) {
        return this.dispatchToWidgets(event, null);
      }
      return false;
    }
    if (hit.zone !== 'widget' && hit.zone !== 'content') return false;
    return this.dispatchToWidgets(event, hit);
  }
  dispatchToWidgets(event, hit) {
    const content = this.contentRect();
    const local = { x: event.x - content.x, y: event.y - content.y };
    if (event.type === EventType.MouseDown && hit?.widget) {
      const top = this.widgets.find((widget) =>
        widget === hit.widget || collectWidgets([widget]).includes(hit.widget));
      if (isFocusableWidget(hit.widget)) this.focusWidget(hit.widget);
      else if (top && isFocusableWidget(top)) this.focusWidget(top);
    }
    for (let i = this.widgets.length - 1; i >= 0; i--) {
      const widget = this.widgets[i];
      if (!widget.visible) continue;
      if (widget.handleMouse(event, local)) return true;
    }
    return !!hit;
  }
  dispatchKey(event) {
    if (event.type !== EventType.KeyDown) {
      return this.focusedWidget?.handleKey(event) ?? false;
    }
    if (event.key === Key.Tab) {
      this.focusNext(event.shiftKey ? -1 : 1);
      return true;
    }
    // Open menus capture keys before the focused widget.
    for (const widget of this.widgets) {
      if (widget.type === 'menubar' && widget.openMenuWidget) {
        if (widget.handleKey(event)) return true;
      }
      if (widget.type === 'menu' && widget.open && widget.handleKey(event)) return true;
    }
    if (this.focusedWidget?.handleKey(event)) return true;
    if (event.key === Key.Escape) {
      for (const widget of this.widgets) {
        if (widget.type === 'menubar' && widget.openMenuWidget) {
          widget.closeMenus();
          return true;
        }
      }
    }
    return false;
  }
  draw(fb, theme, active = false) {
    if (!this.visible) return;
    const c = getTheme(theme).colors;
    const { x, y, width, height } = this;
    fb.fillRect(x + 4, y + 4, width, height, c.borderDark);
    fb.fillRect(x, y, width, height, c[this.backgroundRole] ?? c.windowBg);
    fb.rect(x, y, width, height, c.border);
    const titleBg = active ? c.titleActive : c.titleInactive;
    const titleFg = active ? c.titleActiveText : c.titleInactiveText;
    fb.fillRect(x + 1, y + 1, width - 2, TITLE_BAR_HEIGHT - 1, titleBg);
    const buttons = this.buttonRects();
    const buttonWidth = Object.keys(buttons).length * 15 + 8;
    const maxChars = Math.max(0, Math.floor((width - buttonWidth) / 6));
    fb.drawText(x + 6, y + Math.floor((TITLE_BAR_HEIGHT - FONT_HEIGHT) / 2),
      truncateText(this.title, maxChars), titleFg);
    for (const [name, rect] of Object.entries(buttons)) {
      fb.fillRect(rect.x, rect.y, rect.width, rect.height, c.button);
      fb.bevel(rect.x, rect.y, rect.width, rect.height, c.borderLight, c.borderDark, true);
      const cx = rect.x + Math.floor(rect.width / 2);
      const cy = rect.y + Math.floor(rect.height / 2);
      if (name === 'close') {
        fb.line(rect.x + 3, rect.y + 3, rect.right - 4, rect.bottom - 4, c.buttonText);
        fb.line(rect.right - 4, rect.y + 3, rect.x + 3, rect.bottom - 4, c.buttonText);
      } else if (name === 'minimize') {
        fb.hline(rect.x + 3, rect.bottom - 4, rect.width - 6, c.buttonText);
      } else if (name === 'maximize') {
        fb.rect(rect.x + 3, rect.y + 3, rect.width - 6, rect.height - 6, c.buttonText);
        fb.hline(rect.x + 3, rect.y + 4, rect.width - 6, c.buttonText);
      }
      void cx; void cy;
    }
    const content = this.contentRect();
    fb.withClip(content, () => {
      for (const widget of this.widgets) {
        widget.draw(fb, { x: content.x, y: content.y }, theme);
      }
    });
    if (this.resizable && !this.isMaximized) {
      for (let i = 0; i < 3; i++) {
        fb.line(x + width - 4 - i * 3, y + height - 2,
          x + width - 2, y + height - 4 - i * 3, c.borderDark);
      }
    }
  }
}
export class WindowManager {
  constructor(options = {}) {
    this.workArea = Rect.from(options.workArea ?? new Rect(0, 0, 640, 456));
    this.windows = [];
    this.activeWindow = null;
    this.drag = null;
    this.cascadeOffset = 0;
    this.onWindowClosed = options.onWindowClosed ?? null;
  }
  get count() { return this.windows.length; }
  addWindow(window, options = {}) {
    if (options.cascade) {
      const offset = (this.cascadeOffset++ % 8) * 24;
      window.x = this.workArea.x + 32 + offset;
      window.y = this.workArea.y + 24 + offset;
    }
    this.windows.push(window);
    this.focusWindow(window);
    return window;
  }
  createWindow(options = {}) {
    return this.addWindow(new Window(options), options);
  }
  removeWindow(window) {
    const index = this.windows.indexOf(window);
    if (index < 0) return false;
    this.windows.splice(index, 1);
    if (this.activeWindow === window) {
      this.activeWindow = this.topVisibleWindow();
    }
    return true;
  }
  closeWindow(window) {
    if (!window.close()) return false;
    this.removeWindow(window);
    if (typeof this.onWindowClosed === 'function') this.onWindowClosed(window);
    return true;
  }
  zOrder() { return [...this.windows]; }
  topVisibleWindow() {
    for (let i = this.windows.length - 1; i >= 0; i--) {
      if (this.windows[i].visible) return this.windows[i];
    }
    return null;
  }
  bringToFront(window) {
    const index = this.windows.indexOf(window);
    if (index < 0) return false;
    this.windows.splice(index, 1);
    if (window.alwaysOnTop) this.windows.push(window);
    else {
      const firstOnTop = this.windows.findIndex((entry) => entry.alwaysOnTop);
      if (firstOnTop < 0) this.windows.push(window);
      else this.windows.splice(firstOnTop, 0, window);
    }
    return true;
  }
  sendToBack(window) {
    const index = this.windows.indexOf(window);
    if (index < 0) return false;
    this.windows.splice(index, 1);
    this.windows.unshift(window);
    return true;
  }
  focusWindow(window) {
    if (!window || window.isClosed) return false;
    if (window.isMinimized) window.restore();
    this.bringToFront(window);
    const previous = this.activeWindow;
    this.activeWindow = window;
    if (previous !== window && typeof window.onFocus === 'function') {
      window.onFocus(window, previous);
    }
    return true;
  }
  cycleWindows(direction = 1) {
    const visible = this.windows.filter((window) => window.visible);
    if (!visible.length) return null;
    const current = visible.indexOf(this.activeWindow);
    const next = visible[(current + direction + visible.length) % visible.length];
    this.focusWindow(next);
    return next;
  }
  windowAt(x, y) {
    for (let i = this.windows.length - 1; i >= 0; i--) {
      const window = this.windows[i];
      if (window.visible && window.bounds.contains(x, y)) return window;
    }
    return null;
  }
  hitTest(x, y) {
    const window = this.windowAt(x, y);
    return window ? window.hitTest(x, y) : null;
  }
  minimizeWindow(window) {
    if (!window.minimize()) return false;
    if (this.activeWindow === window) this.activeWindow = this.topVisibleWindow();
    return true;
  }
  restoreWindow(window) {
    if (!window.restore() && !window.visible) return false;
    return this.focusWindow(window);
  }
  maximizeWindow(window) {
    if (!window.maximize(this.workArea)) return false;
    return this.focusWindow(window);
  }
  tileWindows() {
    const visible = this.windows.filter((window) => window.visible);
    if (!visible.length) return [];
    const cols = Math.ceil(Math.sqrt(visible.length));
    const rows = Math.ceil(visible.length / cols);
    const cellW = Math.floor(this.workArea.width / cols);
    const cellH = Math.floor(this.workArea.height / rows);
    visible.forEach((window, index) => {
      if (window.isMaximized) window.restore();
      const col = index % cols;
      const row = Math.floor(index / cols);
      window.setBounds(this.workArea.x + col * cellW + 2,
        this.workArea.y + row * cellH + 2, cellW - 4, cellH - 4);
    });
    return visible;
  }
  cascadeWindows() {
    const visible = this.windows.filter((window) => window.visible);
    visible.forEach((window, index) => {
      if (window.isMaximized) window.restore();
      window.move(this.workArea.x + 24 + index * 28,
        this.workArea.y + 18 + index * 24);
    });
    return visible;
  }
  clampWindow(window) {
    window.x = clamp(window.x, this.workArea.x - window.width + 48,
      this.workArea.right - 48);
    window.y = clamp(window.y, this.workArea.y, this.workArea.bottom - TITLE_BAR_HEIGHT);
    return window.bounds;
  }
  handleMouseDown(event) {
    if (event.button !== MouseButton.Left) {
      const window = this.windowAt(event.x, event.y);
      if (window) this.focusWindow(window);
      return !!window;
    }
    const hit = this.hitTest(event.x, event.y);
    if (!hit) return false;
    const { window, zone } = hit;
    this.focusWindow(window);
    if (zone === 'close') { this.closeWindow(window); return true; }
    if (zone === 'minimize') { this.minimizeWindow(window); return true; }
    if (zone === 'maximize') { window.toggleMaximize(this.workArea); return true; }
    if (zone === 'title' && window.movable && !window.isMaximized) {
      this.drag = {
        kind: 'move', window,
        offsetX: event.x - window.x, offsetY: event.y - window.y,
        startX: event.x, startY: event.y, moved: false,
      };
      return true;
    }
    if (zone.startsWith('resize-')) {
      this.drag = {
        kind: 'resize', window, direction: hit.direction,
        startX: event.x, startY: event.y,
        startBounds: window.bounds, moved: false,
      };
      return true;
    }
    return window.dispatchMouse(event);
  }
  handleMouseMove(event) {
    if (this.drag) {
      const { window } = this.drag;
      this.drag.moved = true;
      if (this.drag.kind === 'move') {
        window.move(event.x - this.drag.offsetX, event.y - this.drag.offsetY);
        this.clampWindow(window);
      } else {
        this.applyResize(event);
      }
      return true;
    }
    const window = this.windowAt(event.x, event.y) ?? this.activeWindow;
    return window ? window.dispatchMouse(event) : false;
  }
  applyResize(event) {
    const { window, direction, startBounds, startX, startY } = this.drag;
    const dx = event.x - startX;
    const dy = event.y - startY;
    let { x, y, width, height } = startBounds;
    if (direction.includes('e')) width += dx;
    if (direction.includes('s')) height += dy;
    if (direction.includes('w')) { x += dx; width -= dx; }
    if (direction.includes('n')) { y += dy; height -= dy; }
    if (width < window.minWidth) {
      if (direction.includes('w')) x -= window.minWidth - width;
      width = window.minWidth;
    }
    if (height < window.minHeight) {
      if (direction.includes('n')) y -= window.minHeight - height;
      height = window.minHeight;
    }
    window.setBounds(x, y, width, height);
    return window.bounds;
  }
  handleMouseUp(event) {
    if (this.drag) {
      const wasDragging = this.drag;
      this.drag = null;
      void wasDragging;
      return true;
    }
    const window = this.windowAt(event.x, event.y) ?? this.activeWindow;
    return window ? window.dispatchMouse(event) : false;
  }
  handleMouse(event) {
    switch (event.type) {
      case EventType.MouseDown: return this.handleMouseDown(event);
      case EventType.MouseMove: return this.handleMouseMove(event);
      case EventType.MouseUp: return this.handleMouseUp(event);
      case EventType.MouseWheel: {
        const window = this.windowAt(event.x, event.y);
        return window ? window.dispatchMouse(event) : false;
      }
      default: return false;
    }
  }
  handleKey(event) {
    if (event.type === EventType.KeyDown && event.altKey && event.key === Key.Tab) {
      this.cycleWindows(event.shiftKey ? -1 : 1);
      return true;
    }
    if (event.type === EventType.KeyDown && event.altKey && event.key === 'F4') {
      if (this.activeWindow) this.closeWindow(this.activeWindow);
      return true;
    }
    if (!this.activeWindow) return false;
    return this.activeWindow.dispatchKey(event);
  }
  doubleClickTitle(x, y) {
    const hit = this.hitTest(x, y);
    if (hit?.zone === 'title') {
      hit.window.toggleMaximize(this.workArea);
      return true;
    }
    return false;
  }
  draw(fb, theme) {
    for (const window of this.windows) {
      window.draw(fb, theme, window === this.activeWindow);
    }
  }
  describe() {
    return this.windows.map((window) => window.describe());
  }
}
