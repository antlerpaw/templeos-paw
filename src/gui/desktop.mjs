import { Rect, clamp } from './geometry.mjs';
import {
  Framebuffer, SCREEN_HEIGHT, SCREEN_WIDTH, measureText, truncateText,
} from './framebuffer.mjs';
import {
  DoubleClickTracker, EventQueue, EventType, Key, KeyState,
  isKeyEvent, isMouseEvent, keyDown, mouseDown, mouseMove, mouseUp, mouseWheel,
} from './events.mjs';
import { ThemeManager, getTheme } from './theme.mjs';
import { Window, WindowManager } from './window.mjs';
import { Announcer, describeWindow } from './accessibility.mjs';

export const TASKBAR_HEIGHT = 24;
export class Desktop {
  constructor(options = {}) {
    this.width = options.width ?? SCREEN_WIDTH;
    this.height = options.height ?? SCREEN_HEIGHT;
    this.framebuffer = new Framebuffer(this.width, this.height);
    this.themes = new ThemeManager(options.theme ?? 'temple');
    this.taskbarHeight = options.taskbarHeight ?? TASKBAR_HEIGHT;
    this.workArea = new Rect(0, 0, this.width, this.height - this.taskbarHeight);
    this.windowManager = new WindowManager({ workArea: this.workArea });
    this.queue = new EventQueue(options.queueCapacity ?? 1024);
    this.mouse = { x: Math.floor(this.width / 2), y: Math.floor(this.height / 2), buttons: 0 };
    this.cursorVisible = options.cursorVisible ?? true;
    this.keys = new KeyState();
    this.doubleClick = new DoubleClickTracker();
    this.announcer = new Announcer();
    this.frameCount = 0;
    this.timeMs = 0;
    this.running = false;
    this.icons = options.icons ?? [];
    this.clockText = options.clockText ?? '';
    this.onEvent = options.onEvent ?? null;
  }
  get theme() { return this.themes.current; }
  setTheme(name) {
    const changed = this.themes.set(name);
    if (changed) this.announcer.announce(`Theme ${this.theme.label}`);
    return changed;
  }
  addWindow(window, options = {}) {
    const added = this.windowManager.addWindow(window, options);
    this.announcer.announce(`${window.title} window opened`);
    return added;
  }
  createWindow(options = {}) {
    return this.addWindow(new Window(options), options);
  }
  closeWindow(window) {
    const ok = this.windowManager.closeWindow(window);
    if (ok) this.announcer.announce(`${window.title} window closed`);
    return ok;
  }
  get activeWindow() { return this.windowManager.activeWindow; }
  enqueue(event) { return this.queue.push(event); }
  enqueueMouseMove(x, y, options = {}) {
    return this.enqueue(mouseMove(x, y, options));
  }
  enqueueMouseDown(x, y, options = {}) {
    return this.enqueue(mouseDown(x, y, options));
  }
  enqueueMouseUp(x, y, options = {}) {
    return this.enqueue(mouseUp(x, y, options));
  }
  enqueueClick(x, y, options = {}) {
    this.enqueueMouseDown(x, y, options);
    return this.enqueueMouseUp(x, y, options);
  }
  enqueueWheel(x, y, deltaY, options = {}) {
    return this.enqueue(mouseWheel(x, y, deltaY, options));
  }
  enqueueKey(key, options = {}) {
    return this.enqueue(keyDown(key, options));
  }
  enqueueText(text) {
    let count = 0;
    for (const char of String(text)) {
      if (this.enqueueKey(char)) count++;
    }
    return count;
  }
  taskbarRect() {
    return new Rect(0, this.height - this.taskbarHeight, this.width, this.taskbarHeight);
  }
  taskbarButtons() {
    const startX = 64;
    const available = this.width - startX - 70;
    const windows = this.windowManager.windows;
    if (!windows.length) return [];
    const width = clamp(Math.floor(available / windows.length) - 4, 48, 150);
    return windows.map((window, index) => ({
      window,
      rect: new Rect(startX + index * (width + 4),
        this.height - this.taskbarHeight + 3, width, this.taskbarHeight - 6),
    }));
  }
  hitTest(x, y) {
    if (this.taskbarRect().contains(x, y)) {
      const button = this.taskbarButtons().find((entry) => entry.rect.contains(x, y));
      if (button) return { zone: 'taskbar-window', window: button.window, widget: null };
      if (x < 60) return { zone: 'start', window: null, widget: null };
      return { zone: 'taskbar', window: null, widget: null };
    }
    const hit = this.windowManager.hitTest(x, y);
    if (hit) return hit;
    const icon = this.icons.find((entry) =>
      new Rect(entry.x, entry.y, 48, 48).contains(x, y));
    if (icon) return { zone: 'icon', window: null, widget: null, icon };
    return { zone: 'desktop', window: null, widget: null };
  }
  dispatch(event) {
    if (typeof this.onEvent === 'function') this.onEvent(event, this);
    if (isMouseEvent(event)) return this.dispatchMouse(event);
    if (isKeyEvent(event)) return this.dispatchKey(event);
    if (event.type === EventType.Tick) return this.tick(event.dtMs);
    if (event.type === EventType.TextInput) {
      let handled = false;
      for (const char of event.text) {
        handled = this.dispatchKey(keyDown(char)) || handled;
      }
      return handled;
    }
    return false;
  }
  dispatchMouse(event) {
    this.mouse.x = clamp(event.x, 0, this.width - 1);
    this.mouse.y = clamp(event.y, 0, this.height - 1);
    if (event.type === EventType.MouseDown) {
      this.mouse.buttons |= 1 << event.button;
      if (this.doubleClick.register(event.x, event.y, event.time, event.button)) {
        if (this.windowManager.doubleClickTitle(event.x, event.y)) return true;
        const hit = this.hitTest(event.x, event.y);
        if (hit.zone === 'icon' && typeof hit.icon.onOpen === 'function') {
          hit.icon.onOpen(hit.icon, this);
          return true;
        }
      }
      const hit = this.hitTest(event.x, event.y);
      if (hit.zone === 'taskbar-window') {
        const window = hit.window;
        if (window.isMinimized || window !== this.activeWindow) {
          this.windowManager.focusWindow(window);
        } else {
          this.windowManager.minimizeWindow(window);
        }
        return true;
      }
      if (hit.zone === 'start') {
        this.announcer.announce('Start menu');
        return true;
      }
    }
    if (event.type === EventType.MouseUp) {
      this.mouse.buttons &= ~(1 << event.button);
    }
    return this.windowManager.handleMouse(event);
  }
  dispatchKey(event) {
    this.keys.apply(event);
    if (event.type === EventType.KeyDown && event.ctrlKey &&
        event.key.toLowerCase() === 't') {
      this.themes.cycle();
      this.announcer.announce(`Theme ${this.theme.label}`);
      return true;
    }
    const handled = this.windowManager.handleKey(event);
    if (handled && event.key === Key.Tab) {
      const window = this.activeWindow;
      if (window?.focusedWidget) {
        this.announcer.announce(window.focusedWidget.describe());
      }
    }
    return handled;
  }
  pump(limit = Infinity) {
    this.queue.coalesceMouseMoves();
    return this.queue.pump((event) => this.dispatch(event), limit);
  }
  tick(dtMs = 16) {
    this.timeMs += dtMs;
    for (const window of this.windowManager.windows) {
      for (const widget of window.allWidgets()) {
        if (typeof widget.tick === 'function') widget.tick(dtMs);
      }
    }
    return true;
  }
  frame(dtMs = 16) {
    const processed = this.pump();
    this.tick(dtMs);
    this.render();
    return { processed, frame: this.frameCount, checksum: this.framebuffer.checksum() };
  }
  runFrames(count, dtMs = 16) {
    const results = [];
    for (let i = 0; i < count; i++) results.push(this.frame(dtMs));
    return results;
  }
  drawDesktopBackground(fb, colors) {
    fb.fillRect(0, 0, this.width, this.height - this.taskbarHeight, colors.desktop);
    for (let y = 0; y < this.height - this.taskbarHeight; y += 16) {
      for (let x = (y / 16) % 2 ? 8 : 0; x < this.width; x += 16) {
        fb.setPixel(x, y, colors.desktopAccent);
      }
    }
    for (const icon of this.icons) this.drawIcon(fb, icon, colors);
  }
  drawIcon(fb, icon, colors) {
    const x = icon.x ?? 12;
    const y = icon.y ?? 12;
    fb.fillRect(x + 10, y + 2, 28, 24, colors.windowBg);
    fb.rect(x + 10, y + 2, 28, 24, colors.border);
    fb.fillRect(x + 10, y + 2, 28, 6, colors.titleActive);
    const label = truncateText(icon.label ?? 'App', 8);
    fb.drawText(x + Math.max(0, Math.floor((48 - measureText(label)) / 2)),
      y + 30, label, colors.titleActiveText, { background: colors.desktop });
  }
  drawTaskbar(fb, colors) {
    const y = this.height - this.taskbarHeight;
    fb.fillRect(0, y, this.width, this.taskbarHeight, colors.taskbar);
    fb.hline(0, y, this.width, colors.borderLight);
    fb.fillRect(4, y + 3, 54, this.taskbarHeight - 6, colors.button);
    fb.bevel(4, y + 3, 54, this.taskbarHeight - 6,
      colors.borderLight, colors.borderDark, true);
    fb.drawText(12, y + 8, 'PAW', colors.buttonText);
    for (const { window, rect } of this.taskbarButtons()) {
      const active = window === this.activeWindow && !window.isMinimized;
      fb.fillRect(rect.x, rect.y, rect.width, rect.height,
        active ? colors.buttonPressed : colors.button);
      fb.bevel(rect.x, rect.y, rect.width, rect.height,
        colors.borderLight, colors.borderDark, !active);
      const label = truncateText(window.title,
        Math.max(1, Math.floor((rect.width - 8) / 6)));
      fb.drawText(rect.x + 4, rect.y + 5, label,
        window.isMinimized ? colors.disabled : colors.taskbarText);
    }
    if (this.clockText) {
      const width = measureText(this.clockText);
      fb.drawText(this.width - width - 8, y + 8, this.clockText, colors.taskbarText);
    }
  }
  drawCursor(fb, colors) {
    if (!this.cursorVisible) return;
    const { x, y } = this.mouse;
    const shape = [
      'X........',
      'XX.......',
      'XWX......',
      'XWWX.....',
      'XWWWX....',
      'XWWWWX...',
      'XWWWWWX..',
      'XWWWWWWX.',
      'XWWWWX...',
      'XWXWWX...',
      'XX.XWWX..',
      'X...XWWX.',
      '.....XWWX',
      '......XX.',
    ];
    shape.forEach((row, dy) => {
      [...row].forEach((cell, dx) => {
        if (cell === 'X') fb.setPixel(x + dx, y + dy, colors.cursorOutline);
        if (cell === 'W') fb.setPixel(x + dx, y + dy, colors.cursor);
      });
    });
  }
  render() {
    const fb = this.framebuffer;
    const colors = getTheme(this.theme).colors;
    fb.clear(colors.desktop);
    this.drawDesktopBackground(fb, colors);
    this.windowManager.draw(fb, this.theme);
    this.drawTaskbar(fb, colors);
    this.drawCursor(fb, colors);
    this.frameCount++;
    return fb;
  }
  snapshot() {
    this.render();
    return this.framebuffer.clone();
  }
  describe() {
    const active = this.activeWindow;
    return {
      theme: this.theme.name,
      windows: this.windowManager.windows.length,
      activeWindow: active?.title ?? null,
      activeDescription: active ? describeWindow(active) : 'desktop',
      mouse: { ...this.mouse },
      queuedEvents: this.queue.size,
      announcement: this.announcer.latest()?.message ?? null,
    };
  }
}
export function createDesktop(options = {}) {
  return new Desktop(options);
}
