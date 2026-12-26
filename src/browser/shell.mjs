// Desktop shell: wallpaper, icons, window manager (drag, resize,
// focus, z-order, minimise/maximise, snap), taskbar with clock and
// start menu, toasts. Pure logic + framebuffer rendering; the input
// system feeds it normalised events and it routes them to apps.

import { COLOR } from './palette.mjs';
import { spriteFromRows } from './framebuffer.mjs';
import { textWidth } from './font8x8.mjs';
import {
  applyResize, clamp, rectContainsPoint, resizeHandleAt,
} from './geometry.mjs';
import { EVENT } from './input.mjs';
import { createApp } from './apps.mjs';

export const TASKBAR_HEIGHT = 32;
export const TITLEBAR_HEIGHT = 20;

export const DESKTOP_ICONS = Object.freeze([
  Object.freeze({ id: 'terminal', label: 'Terminal', color: COLOR.BLACK, glyph: '>_' }),
  Object.freeze({ id: 'files', label: 'Files', color: COLOR.YELLOW, glyph: '[]' }),
  Object.freeze({ id: 'notepad', label: 'Notepad', color: COLOR.WHITE, glyph: 'Tx' }),
  Object.freeze({ id: 'paint', label: 'Paint', color: COLOR.LIGHT_MAGENTA, glyph: 'Px' }),
  Object.freeze({ id: 'clock', label: 'Clock', color: COLOR.LIGHT_CYAN, glyph: '()' }),
  Object.freeze({ id: 'about', label: 'About', color: COLOR.LIGHT_BLUE, glyph: '?!' }),
]);

export const CURSOR_SPRITE = spriteFromRows([
  'F...........',
  'FF..........',
  'F0F.........',
  'F00F........',
  'F000F.......',
  'F0000F......',
  'F00000F.....',
  'F000000F....',
  'F0000000F...',
  'F00000FFFF..',
  'F00F00F.....',
  'F0F.F00F....',
  'FF..F00F....',
  'F....F00F...',
  '......F00F..',
  '.......FF...',
], {});

export const CURSOR_HAND_SPRITE = spriteFromRows([
  '....FF......',
  '...F00F.....',
  '...F00F.F...',
  '...F00FF0F..',
  '...F00F00FF.',
  '.FF.F000000F',
  'F00FF000000F',
  'F0000000000F',
  '.F000000000F',
  '..F00000000F',
  '..F0000000F.',
  '...F000000F.',
  '...FFFFFFFF.',
], {});

let nextWindowId = 1;

export class ShellWindow {
  constructor(app, rect) {
    this.id = nextWindowId;
    nextWindowId += 1;
    this.app = app;
    this.title = app.title;
    this.x = rect.x;
    this.y = rect.y;
    this.width = rect.width;
    this.height = rect.height;
    this.minWidth = 180;
    this.minHeight = 110;
    this.minimized = false;
    this.maximized = false;
    this.restoreRect = null;
    this.focused = false;
    this.createdAt = Date.now();
  }

  get rect() {
    return { x: this.x, y: this.y, width: this.width, height: this.height };
  }

  get titleBarRect() {
    return { x: this.x, y: this.y, width: this.width, height: TITLEBAR_HEIGHT };
  }

  get clientRect() {
    return {
      x: this.x + 3,
      y: this.y + TITLEBAR_HEIGHT + 2,
      width: Math.max(10, this.width - 6),
      height: Math.max(10, this.height - TITLEBAR_HEIGHT - 5),
    };
  }

  buttonRects() {
    const size = 16;
    const y = this.y + 2;
    return {
      close: { x: this.x + this.width - size - 3, y, width: size, height: size },
      maximize: { x: this.x + this.width - size * 2 - 6, y, width: size, height: size },
      minimize: { x: this.x + this.width - size * 3 - 9, y, width: size, height: size },
    };
  }

  contains(x, y) {
    return !this.minimized && rectContainsPoint(this.rect, x, y);
  }

  clampToScreen(screenWidth, screenHeight) {
    this.width = clamp(this.width, this.minWidth, screenWidth);
    this.height = clamp(this.height, this.minHeight, screenHeight - TASKBAR_HEIGHT);
    this.x = clamp(this.x, -this.width + 64, screenWidth - 64);
    this.y = clamp(this.y, 0, screenHeight - TASKBAR_HEIGHT - TITLEBAR_HEIGHT);
  }
}

export class DesktopShell {
  constructor(context, options = {}) {
    this.context = context;
    this.width = options.width ?? 640;
    this.height = options.height ?? 480;
    this.windows = [];
    this.focusedId = null;
    this.selectedIcon = null;
    this.lastIconClick = { id: null, at: 0 };
    this.drag = null;
    this.startMenuOpen = false;
    this.toasts = [];
    this.wallpaper = options.wallpaper || 'temple';
    this.now = options.now || (() => new Date());
    this.cascade = 0;
    this.altTabIndex = null;
  }

  get workArea() {
    return { x: 0, y: 0, width: this.width, height: this.height - TASKBAR_HEIGHT };
  }

  get focusedWindow() {
    return this.windows.find((w) => w.id === this.focusedId) || null;
  }

  iconRects() {
    const cellWidth = 84;
    const cellHeight = 76;
    return DESKTOP_ICONS.map((icon, index) => {
      const col = Math.floor(index / 5);
      const row = index % 5;
      return {
        icon,
        rect: {
          x: 14 + col * cellWidth,
          y: 14 + row * cellHeight,
          width: 72,
          height: 68,
        },
      };
    });
  }

  openApp(appId, options = {}) {
    const existing = this.windows.find((w) => w.app.id === appId && !options.newInstance);
    if (existing) {
      existing.minimized = false;
      this.focusWindow(existing.id);
      return existing;
    }
    const app = createApp(appId, this.context);
    if (options.path && typeof app.load === 'function') app.load(options.path);
    const sizes = {
      terminal: [440, 300],
      notepad: [420, 320],
      paint: [420, 340],
      files: [380, 300],
      clock: [300, 320],
      about: [380, 260],
    };
    const [width, height] = sizes[appId] || [400, 300];
    this.cascade = (this.cascade + 1) % 6;
    const rect = {
      x: 110 + this.cascade * 24,
      y: 36 + this.cascade * 20,
      width,
      height,
    };
    const win = new ShellWindow(app, rect);
    win.clampToScreen(this.width, this.height);
    this.windows.push(win);
    this.focusWindow(win.id);
    this.context.beeper.uiSound('open');
    return win;
  }

  closeWindow(id) {
    const index = this.windows.findIndex((w) => w.id === id);
    if (index < 0) return false;
    this.windows.splice(index, 1);
    if (this.focusedId === id) {
      const visible = this.windows.filter((w) => !w.minimized);
      const next = visible[visible.length - 1];
      this.focusedId = next ? next.id : null;
      this.syncFocusFlags();
    }
    this.context.beeper.uiSound('close');
    return true;
  }

  focusWindow(id) {
    const index = this.windows.findIndex((w) => w.id === id);
    if (index < 0) return null;
    const [win] = this.windows.splice(index, 1);
    this.windows.push(win);
    win.minimized = false;
    this.focusedId = id;
    this.syncFocusFlags();
    return win;
  }

  syncFocusFlags() {
    for (const win of this.windows) win.focused = win.id === this.focusedId;
  }

  minimizeWindow(id) {
    const win = this.windows.find((w) => w.id === id);
    if (!win) return false;
    win.minimized = true;
    if (this.focusedId === id) {
      const visible = this.windows.filter((w) => !w.minimized);
      const next = visible[visible.length - 1];
      this.focusedId = next ? next.id : null;
      this.syncFocusFlags();
    }
    return true;
  }

  toggleMaximize(id) {
    const win = this.windows.find((w) => w.id === id);
    if (!win) return false;
    if (win.maximized) {
      if (win.restoreRect) {
        win.x = win.restoreRect.x;
        win.y = win.restoreRect.y;
        win.width = win.restoreRect.width;
        win.height = win.restoreRect.height;
      }
      win.maximized = false;
    } else {
      win.restoreRect = win.rect;
      win.x = 0;
      win.y = 0;
      win.width = this.width;
      win.height = this.height - TASKBAR_HEIGHT;
      win.maximized = true;
    }
    this.focusWindow(id);
    return true;
  }

  snapWindow(id, side) {
    const win = this.windows.find((w) => w.id === id);
    if (!win) return false;
    const half = Math.floor(this.width / 2);
    const workHeight = this.height - TASKBAR_HEIGHT;
    if (side === 'left') {
      win.x = 0; win.y = 0; win.width = half; win.height = workHeight;
    } else if (side === 'right') {
      win.x = half; win.y = 0; win.width = this.width - half; win.height = workHeight;
    } else if (side === 'top') {
      return this.toggleMaximize(id);
    } else {
      return false;
    }
    win.maximized = false;
    this.focusWindow(id);
    return true;
  }

  windowAt(x, y) {
    for (let i = this.windows.length - 1; i >= 0; i -= 1) {
      if (this.windows[i].contains(x, y)) return this.windows[i];
    }
    return null;
  }

  toast(message, options = {}) {
    const entry = {
      message: String(message),
      createdAt: Date.now(),
      ttlMs: options.ttlMs ?? 3600,
      color: options.color ?? COLOR.YELLOW,
    };
    this.toasts.push(entry);
    if (this.toasts.length > 4) this.toasts.shift();
    return entry;
  }

  pruneToasts(nowMs = Date.now()) {
    this.toasts = this.toasts.filter((t) => nowMs - t.createdAt < t.ttlMs);
    return this.toasts.length;
  }

  // ---- event handling ---------------------------------------------

  handleEvent(event) {
    switch (event.type) {
      case EVENT.MOUSE_DOWN: return this.onMouseDown(event);
      case EVENT.MOUSE_MOVE: return this.onMouseMove(event);
      case EVENT.MOUSE_UP: return this.onMouseUp(event);
      case EVENT.MOUSE_WHEEL: return this.onWheel(event);
      case EVENT.KEY_DOWN: return this.onKeyDown(event);
      case EVENT.TEXT: return this.onText(event);
      case EVENT.TAP: return this.onMouseDown({ ...event, button: 0, doubleClick: false });
      case EVENT.DOUBLE_TAP: return this.onMouseDown({ ...event, button: 0, doubleClick: true });
      case EVENT.LONG_PRESS: return this.onMouseDown({ ...event, button: 2 });
      case EVENT.SWIPE: return this.onSwipe(event);
      default: return false;
    }
  }

  onMouseDown(event) {
    const { x, y } = event;
    if (this.startMenuOpen && !this.pointInStartMenu(x, y)
      && !this.pointInStartButton(x, y)) {
      this.startMenuOpen = false;
    }
    if (this.pointInStartMenu(x, y)) return this.handleStartMenuClick(x, y);
    if (y >= this.height - TASKBAR_HEIGHT) return this.onTaskbarClick(x, y);
    const win = this.windowAt(x, y);
    if (win) {
      this.focusWindow(win.id);
      const buttons = win.buttonRects();
      if (rectContainsPoint(buttons.close, x, y)) {
        this.closeWindow(win.id);
        return true;
      }
      if (rectContainsPoint(buttons.minimize, x, y)) {
        this.minimizeWindow(win.id);
        return true;
      }
      if (rectContainsPoint(buttons.maximize, x, y)) {
        this.toggleMaximize(win.id);
        return true;
      }
      if (rectContainsPoint(win.titleBarRect, x, y)) {
        if (event.doubleClick) {
          this.toggleMaximize(win.id);
          return true;
        }
        this.drag = {
          kind: 'move', windowId: win.id,
          offsetX: x - win.x, offsetY: y - win.y,
          startX: x, startY: y,
        };
        return true;
      }
      const handle = resizeHandleAt(win.rect, x, y, 5);
      if (handle && !win.maximized) {
        this.drag = {
          kind: 'resize', windowId: win.id, handle,
          startX: x, startY: y, startRect: win.rect,
        };
        return true;
      }
      const client = win.clientRect;
      if (rectContainsPoint(client, x, y) && win.app.handlePointer) {
        const result = win.app.handlePointer(event, client);
        this.handleAppResult(result);
        return true;
      }
      return true;
    }
    return this.onDesktopClick(event);
  }

  onDesktopClick(event) {
    const now = event.time ?? Date.now();
    for (const { icon, rect } of this.iconRects()) {
      if (!rectContainsPoint(rect, event.x, event.y)) continue;
      const isDouble = event.doubleClick
        || (this.lastIconClick.id === icon.id && now - this.lastIconClick.at < 450);
      this.selectedIcon = icon.id;
      this.lastIconClick = { id: icon.id, at: now };
      this.focusedId = null;
      this.syncFocusFlags();
      if (isDouble) {
        this.openApp(icon.id);
        this.lastIconClick = { id: null, at: 0 };
      } else {
        this.context.beeper.uiSound('click');
      }
      return true;
    }
    this.selectedIcon = null;
    this.focusedId = null;
    this.syncFocusFlags();
    return true;
  }

  onMouseMove(event) {
    if (this.drag) {
      const win = this.windows.find((w) => w.id === this.drag.windowId);
      if (!win) {
        this.drag = null;
        return false;
      }
      if (this.drag.kind === 'move') {
        win.x = event.x - this.drag.offsetX;
        win.y = event.y - this.drag.offsetY;
        win.maximized = false;
        win.clampToScreen(this.width, this.height);
      } else if (this.drag.kind === 'resize') {
        const resized = applyResize(
          this.drag.startRect,
          this.drag.handle,
          event.x - this.drag.startX,
          event.y - this.drag.startY,
          win.minWidth,
          win.minHeight,
        );
        win.x = resized.x;
        win.y = resized.y;
        win.width = resized.width;
        win.height = resized.height;
        win.clampToScreen(this.width, this.height);
      }
      return true;
    }
    const win = this.focusedWindow;
    if (win && win.app.handlePointer && rectContainsPoint(win.clientRect, event.x, event.y)) {
      win.app.handlePointer(event, win.clientRect);
      return true;
    }
    return false;
  }

  onMouseUp(event) {
    if (this.drag) {
      const win = this.windows.find((w) => w.id === this.drag.windowId);
      if (win && this.drag.kind === 'move') {
        if (event.x <= 2) this.snapWindow(win.id, 'left');
        else if (event.x >= this.width - 3) this.snapWindow(win.id, 'right');
        else if (event.y <= 2) this.toggleMaximize(win.id);
      }
      this.drag = null;
      return true;
    }
    const win = this.focusedWindow;
    if (win && win.app.handlePointer) {
      win.app.handlePointer(event, win.clientRect);
      return true;
    }
    return false;
  }

  onWheel(event) {
    const win = this.windowAt(event.x, event.y);
    if (win && win.app.id === 'terminal') {
      win.app.scrollOffset = Math.max(
        0, win.app.scrollOffset + (event.deltaY < 0 ? 3 : -3),
      );
      return true;
    }
    return false;
  }

  onSwipe(event) {
    if (event.direction === 'up') {
      this.startMenuOpen = true;
      return true;
    }
    if (event.direction === 'down') {
      this.startMenuOpen = false;
      return true;
    }
    if (event.direction === 'left' || event.direction === 'right') {
      this.cycleWindows(event.direction === 'right' ? 1 : -1);
      return true;
    }
    return false;
  }

  cycleWindows(direction = 1) {
    const visible = this.windows.filter((w) => !w.minimized);
    if (visible.length === 0) return null;
    const index = visible.findIndex((w) => w.id === this.focusedId);
    const next = visible[((index + direction) % visible.length + visible.length) % visible.length];
    this.focusWindow(next.id);
    return next;
  }

  onKeyDown(event) {
    const mods = event.modifiers || {};
    if (mods.alt && event.key === 'tab') {
      this.cycleWindows(mods.shift ? -1 : 1);
      return true;
    }
    if (event.key === 'escape') {
      if (this.startMenuOpen) {
        this.startMenuOpen = false;
        return true;
      }
      if (this.focusedWindow) {
        this.minimizeWindow(this.focusedWindow.id);
        return true;
      }
      return false;
    }
    if (mods.ctrl && event.key === 'q' && this.focusedWindow) {
      this.closeWindow(this.focusedWindow.id);
      return true;
    }
    if (event.key === 'f1') {
      this.openApp('about');
      return true;
    }
    const win = this.focusedWindow;
    if (win && win.app.handleKey) {
      const result = win.app.handleKey(event);
      this.handleAppResult(result);
      return result !== false;
    }
    if (event.key === 'enter' && this.selectedIcon) {
      this.openApp(this.selectedIcon);
      return true;
    }
    return false;
  }

  onText(event) {
    const win = this.focusedWindow;
    if (win && win.app.handleText) {
      win.app.handleText(event.text);
      return true;
    }
    return false;
  }

  handleAppResult(result) {
    if (result && result.kind === 'file') {
      const ext = result.path.split('.').pop().toLowerCase();
      if (ext === 'txt' || ext === 'md') {
        this.openApp('notepad', { path: result.path, newInstance: false });
        const win = this.windows.find((w) => w.app.id === 'notepad');
        if (win && win.app.load) win.app.load(result.path);
      } else {
        this.toast(result.path);
      }
    }
  }

  pointInStartButton(x, y) {
    return rectContainsPoint(
      { x: 4, y: this.height - TASKBAR_HEIGHT + 4, width: 92, height: 24 }, x, y,
    );
  }

  startMenuRect() {
    const itemHeight = 30;
    const height = DESKTOP_ICONS.length * itemHeight + 44;
    return {
      x: 4,
      y: this.height - TASKBAR_HEIGHT - height,
      width: 220,
      height,
    };
  }

  pointInStartMenu(x, y) {
    return this.startMenuOpen && rectContainsPoint(this.startMenuRect(), x, y);
  }

  onTaskbarClick(x, y) {
    if (this.pointInStartButton(x, y)) {
      this.startMenuOpen = !this.startMenuOpen;
      this.context.beeper.uiSound('click');
      return true;
    }
    if (this.startMenuOpen) {
      const menu = this.startMenuRect();
      // Menu clicks land above the taskbar, handled in onMouseDown
      // via windowAt fallthrough; here we only close it.
      void menu;
      this.startMenuOpen = false;
      return true;
    }
    const buttons = this.taskbarButtons();
    for (const button of buttons) {
      if (!rectContainsPoint(button.rect, x, y)) continue;
      const win = this.windows.find((w) => w.id === button.windowId);
      if (!win) continue;
      if (win.minimized || this.focusedId !== win.id) this.focusWindow(win.id);
      else this.minimizeWindow(win.id);
      return true;
    }
    if (x > this.width - 120) {
      this.openApp('clock');
      return true;
    }
    return true;
  }

  handleStartMenuClick(x, y) {
    if (!this.startMenuOpen) return false;
    const menu = this.startMenuRect();
    if (!rectContainsPoint(menu, x, y)) return false;
    const index = Math.floor((y - menu.y - 36) / 30);
    if (index >= 0 && index < DESKTOP_ICONS.length) {
      this.openApp(DESKTOP_ICONS[index].id);
    }
    this.startMenuOpen = false;
    return true;
  }

  taskbarButtons() {
    const startX = 104;
    const available = this.width - startX - 128;
    const count = Math.max(1, this.windows.length);
    const buttonWidth = Math.min(150, Math.floor(available / count));
    return this.windows.map((win, index) => ({
      windowId: win.id,
      title: win.title,
      active: win.id === this.focusedId && !win.minimized,
      minimized: win.minimized,
      rect: {
        x: startX + index * (buttonWidth + 4),
        y: this.height - TASKBAR_HEIGHT + 4,
        width: buttonWidth,
        height: 24,
      },
    }));
  }

  clockText(date = this.now()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  dateText(date = this.now()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  // ---- rendering ----------------------------------------------------

  render(fb) {
    this.renderWallpaper(fb);
    this.renderIcons(fb);
    for (const win of this.windows) {
      if (!win.minimized) this.renderWindow(fb, win);
    }
    if (this.startMenuOpen) this.renderStartMenu(fb);
    this.renderTaskbar(fb);
    this.renderToasts(fb);
  }

  renderWallpaper(fb) {
    const work = this.workArea;
    if (this.wallpaper === 'checker') {
      fb.checkerRect(0, 0, work.width, work.height, COLOR.BLUE, COLOR.CYAN, 32);
      return;
    }
    if (this.wallpaper === 'plain') {
      fb.fillRect(0, 0, work.width, work.height, COLOR.CYAN);
      return;
    }
    fb.gradientRect(0, 0, work.width, work.height, COLOR.BLUE, COLOR.CYAN);
    // Clouds: overlapping ellipses drifting slowly with the clock.
    const drift = Math.floor(Date.now() / 120) % (work.width + 240);
    const clouds = [
      { x: (drift + 60) % (work.width + 240) - 120, y: 58, r: 34 },
      { x: (drift + 330) % (work.width + 240) - 120, y: 110, r: 26 },
      { x: (drift + 560) % (work.width + 240) - 120, y: 42, r: 22 },
    ];
    for (const cloud of clouds) {
      fb.ellipse(cloud.x, cloud.y, cloud.r + 22, cloud.r - 10, COLOR.WHITE, true);
      fb.ellipse(cloud.x + 26, cloud.y + 8, cloud.r, cloud.r - 14, COLOR.WHITE, true);
      fb.ellipse(cloud.x - 28, cloud.y + 9, cloud.r - 4, cloud.r - 15, COLOR.LIGHT_GRAY, true);
    }
    // Distant temple silhouette on the horizon.
    const baseY = work.height - 54;
    fb.fillRect(0, baseY + 40, work.width, 14, COLOR.GREEN);
    const templeX = work.width - 210;
    fb.triangle(templeX, baseY - 66, templeX + 70, baseY - 108, templeX + 140, baseY - 66, COLOR.LIGHT_GRAY, true);
    fb.fillRect(templeX - 6, baseY - 66, 152, 8, COLOR.WHITE);
    for (let i = 0; i < 6; i += 1) {
      fb.fillRect(templeX + 8 + i * 24, baseY - 58, 10, 58, COLOR.WHITE);
    }
    fb.fillRect(templeX - 10, baseY, 160, 8, COLOR.LIGHT_GRAY);
    fb.fillRect(templeX - 18, baseY + 8, 176, 8, COLOR.DARK_GRAY);
    fb.fillCircle(70, 54, 24, COLOR.YELLOW);
    fb.circle(70, 54, 30, COLOR.LIGHT_RED);
  }

  renderIcons(fb) {
    for (const { icon, rect } of this.iconRects()) {
      const selected = this.selectedIcon === icon.id;
      if (selected) {
        fb.ditherRect(rect.x, rect.y, rect.width, rect.height, COLOR.BLUE, COLOR.LIGHT_BLUE, 0.5, 2);
        fb.strokeRect(rect.x, rect.y, rect.width, rect.height, COLOR.WHITE);
      }
      const boxX = rect.x + Math.floor((rect.width - 36) / 2);
      fb.bevelRect(boxX, rect.y + 4, 36, 32, { face: icon.color });
      const glyphWidth = textWidth(icon.glyph, { scale: 2 });
      fb.drawText(
        icon.glyph,
        rect.x + Math.floor((rect.width - glyphWidth) / 2),
        rect.y + 12,
        icon.color === COLOR.WHITE || icon.color === COLOR.YELLOW
          ? COLOR.BLACK
          : COLOR.WHITE,
        { scale: 2 },
      );
      const labelWidth = textWidth(icon.label);
      fb.drawTextShadow(
        icon.label,
        rect.x + Math.floor((rect.width - labelWidth) / 2),
        rect.y + 42,
        COLOR.WHITE,
        COLOR.BLACK,
      );
    }
  }

  renderWindow(fb, win) {
    fb.fillRect(win.x + 5, win.y + 5, win.width, win.height, COLOR.BLACK);
    fb.bevelRect(win.x, win.y, win.width, win.height, { face: COLOR.LIGHT_GRAY, double: true });
    const titleColor = win.focused ? COLOR.BLUE : COLOR.DARK_GRAY;
    fb.fillRect(win.x + 3, win.y + 3, win.width - 6, TITLEBAR_HEIGHT - 4, titleColor);
    fb.drawTextEllipsized(
      win.title, win.x + 8, win.y + 6,
      win.width - 76, COLOR.WHITE, { bold: win.focused },
    );
    const buttons = win.buttonRects();
    const drawButton = (rect, label) => {
      fb.bevelRect(rect.x, rect.y, rect.width, rect.height, { face: COLOR.LIGHT_GRAY });
      fb.drawText(label, rect.x + 4, rect.y + 4, COLOR.BLACK);
    };
    drawButton(buttons.minimize, '_');
    drawButton(buttons.maximize, win.maximized ? '=' : '#');
    drawButton(buttons.close, 'x');
    const client = win.clientRect;
    fb.withClip(client, () => {
      win.app.render(fb, client);
    });
    fb.strokeRect(client.x - 1, client.y - 1, client.width + 2, client.height + 2, COLOR.DARK_GRAY);
  }

  renderTaskbar(fb) {
    const y = this.height - TASKBAR_HEIGHT;
    fb.fillRect(0, y, this.width, TASKBAR_HEIGHT, COLOR.LIGHT_GRAY);
    fb.hLine(0, y, this.width, COLOR.WHITE);
    fb.hLine(0, y + 1, this.width, COLOR.LIGHT_GRAY);
    const startRect = { x: 4, y: y + 4, width: 92, height: 24 };
    fb.bevelRect(startRect.x, startRect.y, startRect.width, startRect.height, {
      face: COLOR.LIGHT_GRAY,
      sunken: this.startMenuOpen,
    });
    fb.fillCircle(startRect.x + 14, startRect.y + 12, 7, COLOR.LIGHT_MAGENTA);
    fb.drawText('Temple', startRect.x + 26, startRect.y + 8, COLOR.BLACK, { bold: true });
    for (const button of this.taskbarButtons()) {
      fb.bevelRect(button.rect.x, button.rect.y, button.rect.width, button.rect.height, {
        face: COLOR.LIGHT_GRAY,
        sunken: button.active,
      });
      fb.drawTextEllipsized(
        button.minimized ? `(${button.title})` : button.title,
        button.rect.x + 6,
        button.rect.y + 8,
        button.rect.width - 12,
        button.active ? COLOR.BLUE : COLOR.BLACK,
      );
    }
    const clock = this.clockText();
    const clockWidth = textWidth(clock);
    const trayX = this.width - clockWidth - 18;
    fb.bevelRect(trayX - 8, y + 4, clockWidth + 16, 24, {
      face: COLOR.LIGHT_GRAY, sunken: true,
    });
    fb.drawText(clock, trayX, y + 8, COLOR.BLACK);
  }

  renderStartMenu(fb) {
    const menu = this.startMenuRect();
    fb.fillRect(menu.x + 4, menu.y + 4, menu.width, menu.height, COLOR.BLACK);
    fb.bevelRect(menu.x, menu.y, menu.width, menu.height, { face: COLOR.LIGHT_GRAY, double: true });
    fb.fillRect(menu.x + 3, menu.y + 3, menu.width - 6, 30, COLOR.BLUE);
    fb.drawText('TempleOS-paw', menu.x + 10, menu.y + 8, COLOR.WHITE, { bold: true });
    fb.drawText(this.dateText(), menu.x + 10, menu.y + 19, COLOR.LIGHT_CYAN);
    DESKTOP_ICONS.forEach((icon, index) => {
      const itemY = menu.y + 36 + index * 30;
      fb.fillRect(menu.x + 10, itemY + 3, 22, 20, icon.color);
      fb.drawText(icon.glyph, menu.x + 13, itemY + 8, COLOR.WHITE);
      fb.drawText(icon.label, menu.x + 42, itemY + 9, COLOR.BLACK);
      if (index < DESKTOP_ICONS.length - 1) {
        fb.hLine(menu.x + 8, itemY + 29, menu.width - 16, COLOR.DARK_GRAY);
      }
    });
  }

  renderToasts(fb) {
    this.pruneToasts();
    this.toasts.forEach((toast, index) => {
      const width = Math.min(360, textWidth(toast.message) + 24);
      const x = this.width - width - 12;
      const y = 12 + index * 36;
      fb.fillRect(x + 3, y + 3, width, 30, COLOR.BLACK);
      fb.bevelRect(x, y, width, 30, { face: COLOR.YELLOW });
      fb.drawTextEllipsized(toast.message, x + 10, y + 11, width - 20, COLOR.BLACK);
    });
  }

  renderCursor(fb, pointer, options = {}) {
    if (!pointer.inside && !options.always) return;
    const sprite = options.hand ? CURSOR_HAND_SPRITE : CURSOR_SPRITE;
    fb.blitSprite(sprite, pointer.x, pointer.y);
  }

  cursorKindAt(x, y) {
    const win = this.windowAt(x, y);
    if (!win) {
      const overIcon = this.iconRects().some(({ rect }) => rectContainsPoint(rect, x, y));
      return overIcon ? 'hand' : 'arrow';
    }
    if (resizeHandleAt(win.rect, x, y, 5) && !win.maximized) return 'resize';
    if (rectContainsPoint(win.titleBarRect, x, y)) return 'move';
    return 'arrow';
  }
}
