import { Desktop as GuiDesktop, TASKBAR_HEIGHT } from '../gui/desktop.mjs';
import { Color, measureText, truncateText } from '../gui/framebuffer.mjs';
import { EventType, Key, MouseButton } from '../gui/events.mjs';
import { Rect, clamp } from '../gui/geometry.mjs';
import { getTheme, themeNames as listThemeNames } from '../gui/theme.mjs';
import { Window, WindowState } from '../gui/window.mjs';
import { Kernel, KERNEL_VERSION } from '../kernel/kernel.mjs';
import { basename, joinPath } from '../kernel/vfs.mjs';
import {
  createSnapshot, parseSnapshot, snapshotFromString, snapshotToString,
} from '../kernel/snapshot.mjs';
import { SeededRandom, formatClock, seedFromDate } from './app.mjs';
import { EditorApp, DEFAULT_DOLDOC } from './editor.mjs';
import { FilesApp, fileKind } from './files.mjs';
import { GodWordOracle, OracleApp } from './oracle.mjs';
import { PaintApp } from './paint.mjs';
import { SnakeApp } from './snake.mjs';
import { TerminalApp } from './terminal.mjs';
import { TrackerApp } from './tracker.mjs';

export const SESSION_PATH = '/home/osaka/.config/desktop-session.json';
export const WALLPAPERS = Object.freeze(['clouds', 'stars', 'checker', 'temple', 'paw']);
export const DOCK_APPS = Object.freeze(['terminal', 'files', 'snake', 'oracle']);

export const APP_DEFINITIONS = Object.freeze([
  Object.freeze({ id: 'terminal', title: 'Terminal', iconLabel: 'Term', color: Color.black, factory: (opts) => new TerminalApp(opts) }),
  Object.freeze({ id: 'editor', title: 'DolDoc Editor', iconLabel: 'DolDoc', color: Color.blue, factory: (opts) => new EditorApp(opts) }),
  Object.freeze({ id: 'files', title: 'Files', iconLabel: 'Files', color: Color.yellow, factory: (opts) => new FilesApp(opts) }),
  Object.freeze({ id: 'snake', title: 'Snake', iconLabel: 'Snake', color: Color.green, factory: (opts) => new SnakeApp(opts) }),
  Object.freeze({ id: 'oracle', title: 'Oracle', iconLabel: 'Oracle', color: Color.magenta, factory: (opts) => new OracleApp(opts) }),
  Object.freeze({ id: 'paint', title: 'Paint', iconLabel: 'Paint', color: Color.brightMagenta, factory: (opts) => new PaintApp(opts) }),
  Object.freeze({ id: 'tracker', title: 'Tracker', iconLabel: 'Tracker', color: Color.brown, factory: (opts) => new TrackerApp(opts) }),
]);

export class AppWindow extends Window {
  constructor(app, options = {}) {
    super({
      title: app.title,
      x: options.x ?? 90,
      y: options.y ?? 50,
      width: options.width ?? app.defaultWidth,
      height: options.height ?? app.defaultHeight,
      minWidth: app.minWidth,
      minHeight: app.minHeight,
      backgroundRole: options.backgroundRole,
    });
    this.app = app;
    this.appId = app.id;
  }
  dispatchMouse(event) {
    const content = this.contentRect();
    const local = { x: event.x - content.x, y: event.y - content.y };
    return this.app.handleMouse(event, local, content);
  }
  dispatchKey(event) {
    return this.app.handleKey(event);
  }
  draw(fb, theme, active = false) {
    if (!this.visible) return;
    this.title = this.app.title;
    super.draw(fb, theme, active);
    const content = this.contentRect();
    const colors = getTheme(theme).colors;
    fb.withClip(content, () => {
      this.app.draw(fb, content, colors, active);
    });
  }
  describe() {
    return `${this.app.title} (${this.appId}), window, ${this.state}`;
  }
}

export class TempleDesktop extends GuiDesktop {
  constructor(options = {}) {
    super({
      width: options.width ?? 640,
      height: options.height ?? 480,
      theme: options.theme ?? 'temple',
      icons: [],
      cursorVisible: options.cursorVisible ?? true,
    });
    this.kernel = options.kernel ?? new Kernel({ hostname: options.hostname ?? 'templeos-paw' });
    this.nowFn = options.now ?? null;
    this.oracle = options.oracle ?? new GodWordOracle(options.oracleSeed ?? seedFromDate(this.now()));
    this.booted = false;
    this.bootStage = 'off';
    this.bootLog = [];
    this.tickCount = 0;
    this.wallpaper = WALLPAPERS.includes(options.wallpaper) ? options.wallpaper : 'clouds';
    this.menu = null;
    this.selectedIconId = null;
    this.notifications = [];
    this.beeps = [];
    this.lastFocusedApp = null;
    this.cascadeIndex = 0;
    this.defaultApps = options.defaultApps ?? ['terminal', 'oracle'];
    this.restoreSessionOnBoot = !!options.restoreSession;
    this.sessionPath = options.sessionPath ?? SESSION_PATH;
    this.icons = this.buildIcons();
    this.windowManager.onWindowClosed = (window) => this.handleWindowClosed(window);
    if (options.boot) this.boot();
  }
  get vfs() {
    return this.kernel.vfs;
  }
  get windows() {
    return this.windowManager.windows;
  }
  get activeApp() {
    return this.activeWindow?.app ?? null;
  }
  now() {
    return this.nowFn ? this.nowFn() : new Date();
  }
  buildIcons() {
    return APP_DEFINITIONS.map((definition, index) => ({
      id: definition.id,
      appId: definition.id,
      label: definition.iconLabel,
      color: definition.color,
      x: 10,
      y: 10 + index * 62,
      width: 56,
      height: 58,
      onOpen: () => this.openApp(definition.id),
    }));
  }
  iconRect(icon) {
    return new Rect(icon.x, icon.y, icon.width, icon.height);
  }
  logBoot(stage, message) {
    this.bootStage = stage;
    const entry = { stage, message, tick: this.tickCount };
    this.bootLog.push(entry);
    this.kernel.log?.('info', `desktop: ${message}`);
    this.drawBootSplash();
    return entry;
  }
  boot() {
    if (this.booted) return this.describe();
    this.bootLog = [];
    this.logBoot('kernel', `booting TempleOS-paw ${KERNEL_VERSION}`);
    if (!this.kernel.booted) this.kernel.boot();
    this.logBoot('vfs', 'pawfs mounted, fsck clean');
    this.seedFilesystem();
    this.logBoot('home', 'home folder ready, andagi located');
    this.logBoot('gui', `framebuffer ${this.width}x${this.height}, 16 colors`);
    this.logBoot('apps', `${APP_DEFINITIONS.length} apps registered`);
    this.booted = true;
    this.bootStage = 'desktop';
    let restored = null;
    if (this.restoreSessionOnBoot && this.vfs.exists(this.sessionPath)) {
      try {
        restored = this.restoreSession(this.sessionPath);
      } catch (error) {
        this.notify('session', `could not restore: ${error.message}`);
      }
    }
    if (!restored) {
      for (const appId of this.defaultApps) this.openApp(appId);
    }
    this.logBoot('ready', 'desktop ready, clouds agree');
    this.notify('welcome', 'TempleOS-paw desktop ready');
    this.render();
    return this.describe();
  }
  seedFilesystem() {
    const vfs = this.vfs;
    for (const dir of [
      '/home/osaka/Documents', '/home/osaka/Pictures', '/home/osaka/Music',
      '/home/osaka/.config',
    ]) {
      vfs.mkdirp(dir);
    }
    const files = {
      '/home/osaka/welcome.DD': DEFAULT_DOLDOC,
      '/home/osaka/notes.txt': 'sata andagi cloud clock...\nthe clouds taste sweet today\n',
      '/home/osaka/readme.txt': [
        'TempleOS-paw desktop',
        'double-click an icon, or press PAW for the start menu',
        'ctrl+alt+t opens a terminal, alt+tab cycles windows',
        '',
      ].join('\n'),
      '/home/osaka/hello.paw': 'print("hello from PawLang")\nprint(oracle())\n',
      '/home/osaka/Documents/ideas.DD': [
        '$FG,CYAN$Ideas$FG$',
        '- a clock made of clouds',
        '- snake, but the food is andagi',
        '- ask the oracle about lunch',
        '',
      ].join('\n'),
    };
    for (const [path, content] of Object.entries(files)) {
      if (!vfs.exists(path)) vfs.writeFile(path, content);
    }
    return true;
  }
  shutdown(options = {}) {
    if (!this.booted) return { shutdown: false, reason: 'not booted' };
    let saved = null;
    if (options.saveSession !== false) {
      try {
        saved = this.saveSession(this.sessionPath);
      } catch {
        saved = null;
      }
    }
    for (const window of [...this.windows]) this.windowManager.closeWindow(window);
    this.menu = null;
    this.booted = false;
    this.bootStage = 'off';
    if (options.kernel !== false && this.kernel.booted) {
      this.kernel.shutdown(options.reason ?? 'poweroff');
    }
    this.render();
    return { shutdown: true, savedSession: saved };
  }
  reboot(options = {}) {
    this.shutdown({ saveSession: options.saveSession, reason: 'reboot' });
    return this.boot();
  }
  appIds() {
    return APP_DEFINITIONS.map((definition) => definition.id);
  }
  listApps() {
    return APP_DEFINITIONS.map(({ id, title, iconLabel }) => ({ id, title, iconLabel }));
  }
  definitionFor(appId) {
    const definition = APP_DEFINITIONS.find((entry) => entry.id === appId);
    if (!definition) throw new Error(`unknown app: ${appId}`);
    return definition;
  }
  findWindow(appId) {
    return this.windows.find((window) => window.appId === appId) ?? null;
  }
  findWindows(appId) {
    return this.windows.filter((window) => window.appId === appId);
  }
  listWindows() {
    return this.windows.map((window) => ({
      id: window.id,
      appId: window.appId,
      title: window.app.title,
      x: window.x,
      y: window.y,
      width: window.width,
      height: window.height,
      state: window.state,
      active: window === this.activeWindow,
    }));
  }
  zOrder() {
    return this.windowManager.zOrder().map((window) => window.appId);
  }
  openApp(appId, options = {}) {
    const definition = this.definitionFor(appId);
    const appOptions = { ...options };
    if (appId === 'oracle' && !appOptions.oracle) appOptions.oracle = this.oracle;
    const probe = definition.factory(appOptions);
    if (probe.singleton && !options.forceNew) {
      const existing = this.findWindow(appId);
      if (existing) {
        this.focusWindow(existing);
        if (options.path && typeof existing.app.load === 'function') {
          try { existing.app.load(options.path); } catch { /* keep window */ }
        }
        return existing;
      }
    }
    const app = probe;
    const cascade = (this.cascadeIndex++ % 6) * 26;
    const width = options.width ?? app.defaultWidth;
    const height = options.height ?? app.defaultHeight;
    const maxX = Math.max(70, this.width - width - 8);
    const maxY = Math.max(8, this.height - this.taskbarHeight - height - 8);
    const window = new AppWindow(app, {
      x: options.x ?? clamp(84 + cascade, 70, maxX),
      y: options.y ?? clamp(36 + cascade, 8, maxY),
      width,
      height,
    });
    window.onFocus = () => this.noteAppFocus(app);
    app.attach(this, window);
    if (options.restore) app.restore(options.restore);
    if (options.path && appId === 'editor' && !options.restore) {
      try { app.load(options.path); } catch (error) { app.setStatus(error.message); }
    }
    if (options.path && appId === 'paint' && !options.restore && this.vfs.exists(options.path)) {
      try { app.load(options.path); } catch (error) { app.setStatus(error.message); }
    }
    if (options.path && appId === 'tracker' && !options.restore && this.vfs.exists(options.path)) {
      try { app.load(options.path); } catch (error) { app.setStatus(error.message); }
    }
    if (options.path && appId === 'files' && !options.restore) {
      try { app.navigate(options.path); } catch (error) { app.setStatus(error.message); }
    }
    this.windowManager.addWindow(window);
    this.announcer.announce(`${app.title} opened`);
    if (options.state === WindowState.Minimized) this.windowManager.minimizeWindow(window);
    if (options.state === WindowState.Maximized) this.windowManager.maximizeWindow(window);
    return window;
  }
  noteAppFocus(app) {
    if (this.lastFocusedApp && this.lastFocusedApp !== app) this.lastFocusedApp.onBlur();
    this.lastFocusedApp = app;
    app.onFocus();
  }
  handleWindowClosed(window) {
    if (window.app) {
      if (this.lastFocusedApp === window.app) this.lastFocusedApp = null;
      window.app.detach();
    }
    this.announcer.announce(`${window.title} closed`);
  }
  resolveWindow(target) {
    if (!target) return this.activeWindow;
    if (typeof target === 'string') return this.findWindow(target);
    if (target instanceof Window) return target;
    if (target.window) return target.window;
    return null;
  }
  closeWindow(target) {
    const window = this.resolveWindow(target);
    if (!window) return false;
    return this.windowManager.closeWindow(window);
  }
  closeAppWindow(app) {
    return this.closeWindow(app?.window ?? app);
  }
  focusWindow(target) {
    const window = this.resolveWindow(target);
    if (!window) return false;
    return this.windowManager.focusWindow(window);
  }
  minimizeWindow(target) {
    const window = this.resolveWindow(target);
    if (!window) return false;
    const ok = this.windowManager.minimizeWindow(window);
    if (ok && this.activeApp) this.noteAppFocus(this.activeApp);
    return ok;
  }
  maximizeWindow(target) {
    const window = this.resolveWindow(target);
    return window ? this.windowManager.maximizeWindow(window) : false;
  }
  restoreWindow(target) {
    const window = this.resolveWindow(target);
    return window ? this.windowManager.restoreWindow(window) : false;
  }
  toggleMaximize(target) {
    const window = this.resolveWindow(target);
    if (!window) return false;
    window.toggleMaximize(this.workArea);
    this.windowManager.focusWindow(window);
    return true;
  }
  moveWindow(target, x, y) {
    const window = this.resolveWindow(target);
    if (!window) return false;
    const ok = window.move(x, y);
    if (ok) this.windowManager.clampWindow(window);
    return ok;
  }
  resizeWindow(target, width, height) {
    const window = this.resolveWindow(target);
    return window ? window.resize(width, height) : false;
  }
  cycleWindows(direction = 1) {
    return this.windowManager.cycleWindows(direction);
  }
  tileWindows() {
    return this.windowManager.tileWindows();
  }
  cascadeWindows() {
    return this.windowManager.cascadeWindows();
  }
  openFile(path, kind = null) {
    const resolvedKind = kind ?? fileKind({ name: basename(path), type: 'file' });
    if (resolvedKind === 'image') return this.openApp('paint', { path, forceNew: true });
    if (resolvedKind === 'music') return this.openApp('tracker', { path });
    if (path.endsWith('.paw')) return this.openApp('editor', { path, forceNew: true });
    return this.openApp('editor', { path, forceNew: true });
  }
  notify(title, message, ttlMs = 4200) {
    const entry = { title: String(title), message: String(message), ttlMs };
    this.notifications.push(entry);
    if (this.notifications.length > 4) this.notifications.shift();
    this.announcer.announce(`${title}: ${message}`);
    return entry;
  }
  beep(freq = 880, ms = 120) {
    const entry = { freq, ms, tick: this.tickCount };
    this.beeps.push(entry);
    if (this.beeps.length > 64) this.beeps.shift();
    return entry;
  }
  themeName() {
    return this.theme.name;
  }
  themeNames() {
    return listThemeNames();
  }
  setTheme(name) {
    try {
      const changed = super.setTheme(name);
      if (changed) this.notify('theme', this.theme.label);
      return true;
    } catch {
      return false;
    }
  }
  cycleTheme() {
    const names = listThemeNames();
    const next = names[(names.indexOf(this.theme.name) + 1) % names.length];
    return this.setTheme(next) ? next : this.theme.name;
  }
  wallpaperName() {
    return this.wallpaper;
  }
  setWallpaper(name) {
    if (!WALLPAPERS.includes(name)) return false;
    this.wallpaper = name;
    this.notify('wallpaper', name);
    return true;
  }
  cycleWallpaper() {
    const next = WALLPAPERS[(WALLPAPERS.indexOf(this.wallpaper) + 1) % WALLPAPERS.length];
    this.setWallpaper(next);
    return next;
  }
  startMenuItems() {
    const items = APP_DEFINITIONS.map((definition) => ({
      id: `open:${definition.id}`,
      label: definition.title,
      appId: definition.id,
      color: definition.color,
    }));
    items.push({ id: 'separator', label: '', separator: true });
    items.push({ id: 'session-save', label: 'Save session' });
    items.push({ id: 'session-load', label: 'Restore session' });
    items.push({ id: 'theme', label: `Theme: ${this.theme.label}` });
    items.push({ id: 'wallpaper', label: `Wallpaper: ${this.wallpaper}` });
    items.push({ id: 'tile', label: 'Tile windows' });
    items.push({ id: 'shutdown', label: 'Shut down' });
    return items;
  }
  contextMenuItems() {
    return [
      { id: 'open:terminal', label: 'New terminal', appId: 'terminal' },
      { id: 'open:editor', label: 'New DolDoc', appId: 'editor' },
      { id: 'wallpaper', label: `Wallpaper: ${this.wallpaper}` },
      { id: 'theme', label: `Theme: ${this.theme.label}` },
      { id: 'cascade', label: 'Cascade windows' },
      { id: 'session-save', label: 'Save session' },
    ];
  }
  openMenu(kind, x = 4, y = null) {
    const items = kind === 'context' ? this.contextMenuItems() : this.startMenuItems();
    const width = 196;
    const itemHeight = 21;
    const height = items.length * itemHeight + 8;
    const menuY = y ?? (this.height - this.taskbarHeight - height - 2);
    this.menu = {
      kind,
      items,
      selected: 0,
      rect: new Rect(
        clamp(x, 2, Math.max(2, this.width - width - 2)),
        clamp(menuY, 2, Math.max(2, this.height - this.taskbarHeight - height - 2)),
        width,
        height,
      ),
      itemHeight,
    };
    return this.menu;
  }
  closeMenu() {
    const wasOpen = !!this.menu;
    this.menu = null;
    return wasOpen;
  }
  toggleStartMenu() {
    if (this.menu?.kind === 'start') return this.closeMenu(), false;
    this.openMenu('start');
    return true;
  }
  get startMenuOpen() {
    return this.menu?.kind === 'start';
  }
  menuItemRect(index) {
    const menu = this.menu;
    return new Rect(menu.rect.x + 3, menu.rect.y + 4 + index * menu.itemHeight,
      menu.rect.width - 6, menu.itemHeight);
  }
  menuItemAt(x, y) {
    if (!this.menu || !this.menu.rect.contains(x, y)) return -1;
    const index = Math.floor((y - this.menu.rect.y - 4) / this.menu.itemHeight);
    if (index < 0 || index >= this.menu.items.length) return -1;
    if (this.menu.items[index].separator) return -1;
    return index;
  }
  activateMenuItem(index) {
    if (!this.menu) return false;
    const item = this.menu.items[index];
    if (!item || item.separator) return false;
    this.closeMenu();
    if (item.appId) {
      this.openApp(item.appId, item.appId === 'editor' || item.appId === 'terminal'
        ? { forceNew: true } : {});
      return true;
    }
    switch (item.id) {
      case 'session-save': {
        const saved = this.saveSession(this.sessionPath);
        this.notify('session', `saved ${saved.windows} window(s)`);
        return true;
      }
      case 'session-load': {
        try {
          const loaded = this.restoreSession(this.sessionPath);
          this.notify('session', `restored ${loaded.windows} window(s)`);
        } catch (error) {
          this.notify('session', error.message);
        }
        return true;
      }
      case 'theme': this.cycleTheme(); return true;
      case 'wallpaper': this.cycleWallpaper(); return true;
      case 'tile': this.tileWindows(); return true;
      case 'cascade': this.cascadeWindows(); return true;
      case 'shutdown': this.shutdown(); return true;
      default: return false;
    }
  }
  moveMenuSelection(delta) {
    if (!this.menu) return -1;
    const count = this.menu.items.length;
    let next = this.menu.selected;
    for (let i = 0; i < count; i++) {
      next = (next + delta + count) % count;
      if (!this.menu.items[next].separator) break;
    }
    this.menu.selected = next;
    return next;
  }
  dockRects() {
    const y = this.height - this.taskbarHeight + 2;
    return DOCK_APPS.map((appId, index) => ({
      appId,
      rect: new Rect(64 + index * 26, y, 24, this.taskbarHeight - 4),
    }));
  }
  startButtonRect() {
    return new Rect(4, this.height - this.taskbarHeight + 3, 54, this.taskbarHeight - 6);
  }
  clockRect() {
    return new Rect(this.width - 72, this.height - this.taskbarHeight, 72, this.taskbarHeight);
  }
  taskbarButtons() {
    const startX = 64 + DOCK_APPS.length * 26 + 8;
    const available = this.width - startX - 78;
    const windows = this.windows;
    if (!windows.length || available <= 0) return [];
    const width = clamp(Math.floor(available / windows.length) - 4, 44, 132);
    return windows.map((window, index) => ({
      window,
      rect: new Rect(startX + index * (width + 4),
        this.height - this.taskbarHeight + 3, width, this.taskbarHeight - 6),
    }));
  }
  hitTest(x, y) {
    if (this.menu) {
      const index = this.menuItemAt(x, y);
      if (index >= 0) return { zone: 'menu-item', index, item: this.menu.items[index] };
      if (this.menu.rect.contains(x, y)) return { zone: 'menu' };
    }
    if (this.taskbarRect().contains(x, y)) {
      if (this.startButtonRect().contains(x, y)) return { zone: 'start' };
      const dock = this.dockRects().find((entry) => entry.rect.contains(x, y));
      if (dock) return { zone: 'dock', appId: dock.appId };
      const button = this.taskbarButtons().find((entry) => entry.rect.contains(x, y));
      if (button) return { zone: 'taskbar-window', window: button.window };
      if (this.clockRect().contains(x, y)) return { zone: 'clock' };
      return { zone: 'taskbar' };
    }
    const windowHit = this.windowManager.hitTest(x, y);
    if (windowHit) return windowHit;
    const icon = this.icons.find((entry) => this.iconRect(entry).contains(x, y));
    if (icon) return { zone: 'icon', icon };
    return { zone: 'desktop' };
  }
  dispatchMouse(event) {
    this.mouse.x = clamp(event.x, 0, this.width - 1);
    this.mouse.y = clamp(event.y, 0, this.height - 1);
    if (event.type === EventType.MouseDown) {
      this.mouse.buttons |= 1 << event.button;
      return this.handleMouseDown(event);
    }
    if (event.type === EventType.MouseUp) {
      this.mouse.buttons &= ~(1 << event.button);
      return this.windowManager.handleMouse(event);
    }
    if (event.type === EventType.MouseMove) {
      if (this.menu) {
        const index = this.menuItemAt(event.x, event.y);
        if (index >= 0) this.menu.selected = index;
      }
      return this.windowManager.handleMouse(event);
    }
    if (event.type === EventType.MouseWheel) {
      return this.windowManager.handleMouse(event);
    }
    return false;
  }
  handleMouseDown(event) {
    const hit = this.hitTest(event.x, event.y);
    if (this.menu && hit.zone !== 'menu-item' && hit.zone !== 'menu' && hit.zone !== 'start') {
      this.closeMenu();
      if (hit.zone === 'desktop') return true;
    }
    if (hit.zone === 'menu-item') return this.activateMenuItem(hit.index);
    if (hit.zone === 'menu') return true;
    if (hit.zone === 'start') return this.toggleStartMenu(), true;
    if (hit.zone === 'dock') {
      const existing = this.findWindow(hit.appId);
      if (existing && existing === this.activeWindow && !existing.isMinimized) {
        this.minimizeWindow(existing);
      } else {
        this.openApp(hit.appId);
      }
      return true;
    }
    if (hit.zone === 'taskbar-window') {
      const window = hit.window;
      if (window.isMinimized || window !== this.activeWindow) this.focusWindow(window);
      else this.minimizeWindow(window);
      return true;
    }
    if (hit.zone === 'clock') {
      this.openApp('oracle');
      return true;
    }
    if (hit.zone === 'taskbar') return true;
    if (event.button === MouseButton.Right && hit.zone === 'desktop') {
      this.openMenu('context', event.x, event.y);
      return true;
    }
    if (hit.zone === 'icon') {
      this.selectedIconId = hit.icon.appId;
      const isDouble = this.doubleClick.register(event.x, event.y, event.time, event.button);
      if (isDouble) {
        this.openApp(hit.icon.appId);
        this.selectedIconId = null;
      }
      return true;
    }
    if (hit.zone === 'desktop') {
      this.selectedIconId = null;
      return true;
    }
    const isDouble = this.doubleClick.register(event.x, event.y, event.time, event.button);
    if (isDouble && hit.zone === 'title') {
      this.focusWindow(hit.window);
      hit.window.toggleMaximize(this.workArea);
      return true;
    }
    return this.windowManager.handleMouse(event);
  }
  dispatchKey(event) {
    this.keys.apply(event);
    if (event.type !== EventType.KeyDown) {
      return this.activeWindow ? this.activeWindow.dispatchKey(event) : false;
    }
    if (this.menu) {
      if (event.key === Key.Escape) return this.closeMenu();
      if (event.key === Key.ArrowDown) return this.moveMenuSelection(1) >= 0;
      if (event.key === Key.ArrowUp) return this.moveMenuSelection(-1) >= 0;
      if (event.key === Key.Enter) return this.activateMenuItem(this.menu.selected);
      const letter = event.key.toLowerCase();
      const index = this.menu.items.findIndex((item) =>
        !item.separator && item.label.toLowerCase().startsWith(letter));
      if (index >= 0) {
        this.menu.selected = index;
        return true;
      }
      return true;
    }
    if (event.key === 'Meta' || event.key === 'Super') {
      this.toggleStartMenu();
      return true;
    }
    if (event.ctrlKey && event.altKey) {
      const shortcuts = { t: 'terminal', e: 'editor', f: 'files', s: 'snake', o: 'oracle', p: 'paint' };
      const appId = shortcuts[event.key.toLowerCase()];
      if (appId) {
        this.openApp(appId, appId === 'terminal' || appId === 'editor' ? { forceNew: true } : {});
        return true;
      }
    }
    if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 't') {
      this.cycleTheme();
      return true;
    }
    if (event.key === 'F11' && this.activeWindow) {
      this.toggleMaximize(this.activeWindow);
      return true;
    }
    if (event.altKey && event.key === Key.Tab) {
      this.cycleWindows(event.shiftKey ? -1 : 1);
      return true;
    }
    if (event.altKey && event.key === 'F4') {
      if (this.activeWindow) this.closeWindow(this.activeWindow);
      return true;
    }
    if (!this.activeWindow) {
      if (event.key === Key.Enter && this.selectedIconId) {
        this.openApp(this.selectedIconId);
        return true;
      }
      return false;
    }
    return this.activeWindow.dispatchKey(event);
  }
  dispatch(event) {
    if (typeof this.onEvent === 'function') this.onEvent(event, this);
    if (event.type.startsWith('mouse')) return this.dispatchMouse(event);
    if (event.type === EventType.KeyDown || event.type === EventType.KeyUp) {
      return this.dispatchKey(event);
    }
    if (event.type === EventType.Tick) return this.tick(event.dtMs);
    if (event.type === EventType.TextInput) {
      let handled = false;
      for (const char of event.text) {
        handled = this.dispatchKey({
          type: EventType.KeyDown, key: char, ctrlKey: false, altKey: false, shiftKey: false,
        }) || handled;
      }
      return handled;
    }
    return false;
  }
  typeText(text) {
    let handled = 0;
    for (const char of String(text)) {
      const key = char === '\n' ? Key.Enter : char;
      if (this.dispatchKey({
        type: EventType.KeyDown, key, ctrlKey: false, altKey: false, shiftKey: false,
      })) handled++;
    }
    return handled;
  }
  click(x, y, options = {}) {
    const time = options.time ?? this.tickCount;
    this.dispatchMouse({
      type: EventType.MouseDown, x, y, button: options.button ?? 0, time,
      shiftKey: !!options.shiftKey, ctrlKey: !!options.ctrlKey,
    });
    return this.dispatchMouse({
      type: EventType.MouseUp, x, y, button: options.button ?? 0, time: time + 1,
      shiftKey: !!options.shiftKey, ctrlKey: !!options.ctrlKey,
    });
  }
  doubleClickAt(x, y) {
    const base = this.tickCount + 1000;
    this.click(x, y, { time: base });
    this.tickCount += 10;
    return this.click(x, y, { time: base + 120 });
  }
  tick(dtMs = 16) {
    this.timeMs += dtMs;
    this.tickCount += dtMs;
    for (const notification of this.notifications) notification.ttlMs -= dtMs;
    this.notifications = this.notifications.filter((entry) => entry.ttlMs > 0);
    let changed = false;
    for (const window of [...this.windows]) {
      if (window.isMinimized && window.appId === 'snake') continue;
      if (window.app.tick(dtMs)) changed = true;
    }
    return changed || true;
  }
  drawWallpaper(fb, colors) {
    const height = this.height - this.taskbarHeight;
    if (this.wallpaper === 'stars') {
      fb.fillRect(0, 0, this.width, height, Color.black);
      const rng = new SeededRandom(0x57a2);
      for (let i = 0; i < 180; i++) {
        const x = rng.int(0, this.width - 1);
        const y = rng.int(0, height - 1);
        fb.setPixel(x, y, i % 7 === 0 ? Color.yellow : Color.white);
      }
      fb.fillCircle(this.width - 80, 64, 26, Color.yellow);
      fb.fillCircle(this.width - 66, 56, 22, Color.black);
      return;
    }
    if (this.wallpaper === 'checker') {
      fb.checker(0, 0, this.width, height, colors.desktop, colors.desktopAccent, 32);
      return;
    }
    if (this.wallpaper === 'temple') {
      fb.fillRect(0, 0, this.width, height, Color.blue);
      for (let band = 0; band < 8; band++) {
        fb.fillRect(0, band * 56, this.width, 26, band % 2 ? Color.cyan : Color.brightBlue);
      }
      for (let column = 0; column < 6; column++) {
        const x = 90 + column * 82;
        fb.fillRect(x, 120, 34, 280, Color.white);
        fb.fillRect(x - 6, 104, 46, 16, Color.yellow);
        fb.fillRect(x - 6, 400, 46, 16, Color.yellow);
        fb.vline(x + 10, 124, 272, Color.lightGray);
        fb.vline(x + 22, 124, 272, Color.lightGray);
      }
      fb.fillRect(60, 84, this.width - 120, 20, Color.yellow);
      return;
    }
    if (this.wallpaper === 'paw') {
      fb.fillRect(0, 0, this.width, height, Color.magenta);
      const rng = new SeededRandom(0x9a77);
      for (let i = 0; i < 26; i++) {
        const x = rng.int(30, this.width - 30);
        const y = rng.int(30, height - 30);
        fb.fillCircle(x, y, 9, Color.brightMagenta);
        fb.fillCircle(x - 13, y - 10, 5, Color.brightMagenta);
        fb.fillCircle(x, y - 15, 5, Color.brightMagenta);
        fb.fillCircle(x + 13, y - 10, 5, Color.brightMagenta);
      }
      return;
    }
    fb.fillRect(0, 0, this.width, height, colors.desktop);
    const rng = new SeededRandom(0xc10d);
    for (let i = 0; i < 15; i++) {
      const cx = rng.int(40, this.width - 40);
      const cy = rng.int(24, height - 40);
      const scale = rng.int(12, 30);
      fb.fillCircle(cx, cy, scale, Color.white);
      fb.fillCircle(cx - scale, cy + 4, Math.floor(scale * 0.7), Color.white);
      fb.fillCircle(cx + scale, cy + 4, Math.floor(scale * 0.75), Color.white);
      fb.fillRect(cx - scale, cy, scale * 2, Math.floor(scale * 0.7), Color.white);
    }
    for (let y = 0; y < height; y += 16) {
      for (let x = (y / 16) % 2 ? 8 : 0; x < this.width; x += 16) {
        fb.setPixel(x, y, colors.desktopAccent);
      }
    }
  }
  drawIcon(fb, icon, colors) {
    const rect = this.iconRect(icon);
    const selected = this.selectedIconId === icon.appId;
    if (selected) {
      fb.fillRect(rect.x, rect.y, rect.width, rect.height, colors.selection);
    }
    const x = rect.x + 13;
    const y = rect.y + 4;
    fb.fillRect(x + 3, y + 4, 24, 24, Color.black);
    fb.fillRect(x, y, 24, 24, colors.windowBg);
    fb.rect(x, y, 24, 24, colors.border);
    fb.fillRect(x, y, 24, 7, icon.color);
    const glyph = icon.label.slice(0, 1).toUpperCase();
    fb.drawText(x + 9, y + 12, glyph, colors.windowText);
    const label = truncateText(icon.label, 8);
    const labelX = rect.x + Math.max(0, Math.floor((rect.width - measureText(label)) / 2));
    fb.drawText(labelX, rect.y + 34, label,
      selected ? colors.selectionText : colors.titleActiveText,
      { background: selected ? colors.selection : colors.desktop });
    const running = this.findWindow(icon.appId);
    if (running) {
      fb.fillRect(rect.x + Math.floor(rect.width / 2) - 3, rect.y + 48, 6, 3, Color.yellow);
    }
  }
  drawDesktopBackground(fb, colors) {
    this.drawWallpaper(fb, colors);
    for (const icon of this.icons) this.drawIcon(fb, icon, colors);
  }
  drawTaskbar(fb, colors) {
    const y = this.height - this.taskbarHeight;
    fb.fillRect(0, y, this.width, this.taskbarHeight, colors.taskbar);
    fb.hline(0, y, this.width, colors.borderLight);
    const start = this.startButtonRect();
    fb.fillRect(start.x, start.y, start.width, start.height,
      this.startMenuOpen ? colors.buttonPressed : colors.button);
    fb.bevel(start.x, start.y, start.width, start.height,
      colors.borderLight, colors.borderDark, !this.startMenuOpen);
    fb.drawText(start.x + 9, start.y + 6, 'PAW', colors.buttonText);
    for (const dock of this.dockRects()) {
      const definition = this.definitionFor(dock.appId);
      const running = this.findWindow(dock.appId);
      const active = running && running === this.activeWindow && !running.isMinimized;
      fb.fillRect(dock.rect.x, dock.rect.y, dock.rect.width, dock.rect.height,
        active ? colors.buttonPressed : colors.button);
      fb.bevel(dock.rect.x, dock.rect.y, dock.rect.width, dock.rect.height,
        colors.borderLight, colors.borderDark, !active);
      fb.fillRect(dock.rect.x + 4, dock.rect.y + 3, 16, 5, definition.color);
      fb.drawText(dock.rect.x + 9, dock.rect.y + 10,
        definition.iconLabel.slice(0, 1).toUpperCase(), colors.buttonText);
      if (running) fb.fillRect(dock.rect.x + 9, dock.rect.bottom - 3, 6, 2, Color.yellow);
    }
    for (const { window, rect } of this.taskbarButtons()) {
      const active = window === this.activeWindow && !window.isMinimized;
      fb.fillRect(rect.x, rect.y, rect.width, rect.height,
        active ? colors.buttonPressed : colors.button);
      fb.bevel(rect.x, rect.y, rect.width, rect.height,
        colors.borderLight, colors.borderDark, !active);
      const label = truncateText(window.app.title,
        Math.max(1, Math.floor((rect.width - 8) / 6)));
      fb.drawText(rect.x + 4, rect.y + 6, label,
        window.isMinimized ? colors.disabled : colors.taskbarText);
    }
    this.clockText = formatClock(this.now());
    const clockWidth = measureText(this.clockText);
    fb.bevel(this.width - 70, y + 3, 66, this.taskbarHeight - 6,
      colors.borderLight, colors.borderDark, false);
    fb.drawText(this.width - clockWidth - 12, y + 9, this.clockText, colors.taskbarText);
  }
  drawMenu(fb, colors) {
    if (!this.menu) return;
    const { rect, items, selected } = this.menu;
    fb.fillRect(rect.x + 4, rect.y + 4, rect.width, rect.height, colors.borderDark);
    fb.fillRect(rect.x, rect.y, rect.width, rect.height, colors.menuBg);
    fb.bevel(rect.x, rect.y, rect.width, rect.height,
      colors.borderLight, colors.borderDark, true);
    items.forEach((item, index) => {
      const itemRect = this.menuItemRect(index);
      if (item.separator) {
        fb.hline(itemRect.x + 4, itemRect.y + 10, itemRect.width - 8, colors.borderDark);
        return;
      }
      if (index === selected) {
        fb.fillRect(itemRect.x, itemRect.y, itemRect.width, itemRect.height, colors.menuHover);
      }
      if (item.color !== undefined) {
        fb.fillRect(itemRect.x + 5, itemRect.y + 5, 11, 11, item.color);
        fb.rect(itemRect.x + 5, itemRect.y + 5, 11, 11, colors.border);
      }
      fb.drawText(itemRect.x + 22, itemRect.y + 7, truncateText(item.label, 27),
        index === selected ? colors.menuHoverText : colors.menuText);
    });
  }
  drawNotifications(fb, colors) {
    let y = 10;
    for (const entry of this.notifications) {
      const width = 230;
      const x = this.width - width - 10;
      const height = 42;
      fb.fillRect(x + 3, y + 3, width, height, colors.borderDark);
      fb.fillRect(x, y, width, height, colors.menuBg);
      fb.bevel(x, y, width, height, colors.borderLight, colors.borderDark, true);
      fb.fillRect(x, y, width, 13, colors.titleActive);
      fb.drawText(x + 6, y + 3, truncateText(entry.title, 34), colors.titleActiveText);
      fb.drawText(x + 6, y + 20, truncateText(entry.message, 36), colors.menuText);
      y += height + 8;
    }
  }
  drawBootSplash() {
    const fb = this.framebuffer;
    fb.clear(Color.black);
    const cx = Math.floor(this.width / 2);
    fb.fillRect(cx - 150, 70, 300, 18, Color.yellow);
    for (let column = 0; column < 5; column++) {
      const x = cx - 132 + column * 62;
      fb.fillRect(x, 96, 28, 170, Color.white);
      fb.fillRect(x - 4, 88, 36, 10, Color.yellow);
      fb.fillRect(x - 4, 266, 36, 10, Color.yellow);
    }
    fb.fillRect(cx - 150, 284, 300, 16, Color.yellow);
    fb.drawText(cx - 66, 322, 'TEMPLEOS-PAW', Color.brightCyan);
    fb.drawText(cx - 90, 340, 'the temple is opening its eyes', Color.lightGray);
    const stages = ['kernel', 'vfs', 'home', 'gui', 'apps', 'ready'];
    const index = Math.max(0, stages.indexOf(this.bootStage));
    const fraction = this.bootStage === 'off' ? 0 : (index + 1) / stages.length;
    fb.rect(cx - 140, 368, 280, 16, Color.white);
    fb.fillRect(cx - 138, 370, Math.floor(276 * fraction), 12, Color.cyan);
    const last = this.bootLog[this.bootLog.length - 1];
    if (last) {
      const text = truncateText(last.message, 56);
      fb.drawText(cx - Math.floor(measureText(text) / 2), 396, text, Color.darkGray);
    }
    return fb;
  }
  render() {
    const fb = this.framebuffer;
    if (!this.booted) {
      if (this.bootStage === 'off' && !this.bootLog.length) {
        fb.clear(Color.black);
        fb.drawText(16, 16, 'templeos-paw is off', Color.darkGray);
      } else {
        this.drawBootSplash();
      }
      this.frameCount++;
      return fb;
    }
    const colors = getTheme(this.theme).colors;
    fb.clear(colors.desktop);
    this.drawDesktopBackground(fb, colors);
    this.windowManager.draw(fb, this.theme);
    this.drawTaskbar(fb, colors);
    this.drawMenu(fb, colors);
    this.drawNotifications(fb, colors);
    this.drawCursor(fb, colors);
    this.frameCount++;
    return fb;
  }
  serializeSession() {
    return {
      version: 1,
      savedAt: this.now().toISOString(),
      theme: this.theme.name,
      wallpaper: this.wallpaper,
      oracle: this.oracle.serialize(),
      activeIndex: this.windows.indexOf(this.activeWindow),
      windows: this.windows.map((window) => ({
        appId: window.appId,
        title: window.app.title,
        x: window.x,
        y: window.y,
        width: window.width,
        height: window.height,
        state: window.state,
        restoreBounds: window.restoreBounds
          ? {
            x: window.restoreBounds.x, y: window.restoreBounds.y,
            width: window.restoreBounds.width, height: window.restoreBounds.height,
          } : null,
        app: window.app.serialize(),
      })),
    };
  }
  saveSession(path = this.sessionPath) {
    const session = this.serializeSession();
    const envelope = createSnapshot(
      { desktop: session },
      { hostname: this.kernel.hostname, createdTick: this.tickCount },
    );
    const text = snapshotToString(envelope);
    const parent = path.slice(0, path.lastIndexOf('/')) || '/';
    this.vfs.mkdirp(parent);
    this.vfs.writeFile(path, text);
    return { path, bytes: text.length, windows: session.windows.length };
  }
  restoreSession(path = this.sessionPath) {
    if (!this.vfs.exists(path)) throw new Error(`no saved session at ${path}`);
    const envelope = snapshotFromString(this.vfs.readText(path));
    return this.importSession(parseSnapshot(envelope).sections.desktop);
  }
  importSession(session) {
    if (!session || !Array.isArray(session.windows)) {
      throw new Error('session has no windows section');
    }
    for (const window of [...this.windows]) this.windowManager.closeWindow(window);
    this.closeMenu();
    if (session.theme) this.setTheme(session.theme);
    if (session.wallpaper) this.wallpaper = WALLPAPERS.includes(session.wallpaper)
      ? session.wallpaper : this.wallpaper;
    if (session.oracle) this.oracle.restore(session.oracle);
    const opened = [];
    for (const saved of session.windows) {
      if (!this.appIds().includes(saved.appId)) continue;
      const window = this.openApp(saved.appId, {
        x: saved.x,
        y: saved.y,
        width: saved.width,
        height: saved.height,
        state: saved.state === WindowState.Maximized ? WindowState.Normal : saved.state,
        restore: saved.app,
        forceNew: true,
      });
      if (saved.state === WindowState.Maximized) {
        if (saved.restoreBounds) window.restoreBounds = Rect.from(saved.restoreBounds);
        this.windowManager.maximizeWindow(window);
      }
      opened.push(window);
    }
    const active = opened[clamp(session.activeIndex ?? opened.length - 1, 0,
      Math.max(0, opened.length - 1))];
    if (active && !active.isMinimized) this.focusWindow(active);
    else if (this.activeApp) this.noteAppFocus(this.activeApp);
    this.render();
    return { windows: opened.length, activeAppId: this.activeApp?.id ?? null };
  }
  describe() {
    const base = super.describe();
    return {
      ...base,
      booted: this.booted,
      bootStage: this.bootStage,
      bootLog: this.bootLog.map((entry) => entry.message),
      wallpaper: this.wallpaper,
      menuOpen: this.menu?.kind ?? null,
      activeAppId: this.activeApp?.id ?? null,
      apps: this.windows.map((window) => window.appId),
      notifications: this.notifications.map((entry) => entry.title),
      clock: formatClock(this.now()),
      oracleCounter: this.oracle.counter,
    };
  }
}

export function createDesktopOS(options = {}) {
  const desktop = new TempleDesktop(options);
  if (options.boot !== false) desktop.boot();
  return desktop;
}

export function bootDesktop(options = {}) {
  return createDesktopOS(options);
}

export { TASKBAR_HEIGHT, WindowState, joinPath };
