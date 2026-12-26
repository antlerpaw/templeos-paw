import { Color, truncateText, wrapText } from '../gui/framebuffer.mjs';
import { EventType, Key } from '../gui/events.mjs';
import { Rect, clamp } from '../gui/geometry.mjs';
import { basename, dirname, joinPath, normalizePath } from '../kernel/vfs.mjs';
import { createInterpreter } from '../pawlang/index.mjs';
import {
  DesktopApp, ScrollState, commonPrefix, drawScrollbar, drawStatusBar,
  formatBytes, formatClock, formatDate, isPrintableEvent, splitCommandLine,
} from './app.mjs';

export const TERMINAL_COMMANDS = Object.freeze([
  'help', 'ls', 'cd', 'pwd', 'cat', 'echo', 'mkdir', 'touch', 'rm', 'cp', 'mv',
  'clear', 'date', 'whoami', 'hostname', 'uname', 'oracle', 'godword', 'open',
  'apps', 'theme', 'neofetch', 'history', 'paw', 'exit', 'ps', 'df', 'tree',
  'head', 'wc', 'grep', 'beep', 'session', 'wallpaper', 'about',
]);

export class TerminalApp extends DesktopApp {
  constructor(options = {}) {
    super('terminal', 'Terminal', {
      width: 500, height: 340, minWidth: 380, minHeight: 240,
      iconLabel: 'Term', iconColor: Color.black, singleton: false,
    });
    this.cwd = normalizePath(options.cwd ?? '/home/osaka');
    this.lines = [];
    this.input = '';
    this.inputCursor = 0;
    this.history = [];
    this.historyIndex = -1;
    this.historyDraft = '';
    this.scroll = new ScrollState();
    this.scrollFromBottom = 0;
    this.pawMode = false;
    this.blinkMs = 0;
    this.beeps = [];
    this.drawCalls = [];
    this.interpreter = null;
    this.setStatus('type help, the temple listens');
  }
  onAttach(ctx) {
    this.print('TempleOS-paw terminal', Color.brightCyan);
    this.print('16 colors, one sleepy shell. type "help".', Color.lightGray);
    if (ctx?.kernel?.booted) {
      this.print(`kernel ${ctx.kernel.hostname ?? 'templeos-paw'} ready`, Color.darkGray);
    }
  }
  get vfs() {
    return this.ctx?.vfs ?? null;
  }
  requireVfs() {
    if (!this.vfs) throw new Error('terminal has no filesystem');
    return this.vfs;
  }
  prompt() {
    const home = '/home/osaka';
    const shown = this.cwd === home ? '~' : this.cwd.startsWith(`${home}/`)
      ? `~${this.cwd.slice(home.length)}` : this.cwd;
    return this.pawMode ? 'paw> ' : `osaka@paw:${shown}$ `;
  }
  print(text = '', color = Color.lightGray) {
    for (const line of String(text).split('\n')) {
      this.lines.push({ text: line, color });
    }
    if (this.lines.length > 600) this.lines.splice(0, this.lines.length - 600);
    this.scrollFromBottom = 0;
    return this.lines.length;
  }
  printError(message) {
    return this.print(`error: ${message}`, Color.brightRed);
  }
  clear() {
    this.lines = [];
    this.scrollFromBottom = 0;
    return true;
  }
  resolve(path) {
    if (!path || path === '~') return '/home/osaka';
    if (path.startsWith('~/')) return normalizePath(`/home/osaka/${path.slice(2)}`);
    return normalizePath(path, this.cwd);
  }
  ensureInterpreter() {
    if (this.interpreter) return this.interpreter;
    this.interpreter = createInterpreter({
      print: (line) => this.print(String(line), Color.brightGreen),
      beep: (freq, ms) => {
        this.beeps.push({ freq, ms });
        this.ctx?.beep?.(freq, ms);
      },
      oracle: (seed) => {
        if (this.ctx?.oracle) {
          return seed === undefined || seed === null
            ? this.ctx.oracle.next()
            : this.ctx.oracle.ask(`seed:${seed}`);
        }
        return 'the oracle is still waking up';
      },
      draw: (...args) => {
        this.drawCalls.push(args);
        if (this.drawCalls.length > 128) this.drawCalls.shift();
      },
    });
    return this.interpreter;
  }
  evalPaw(source) {
    const interpreter = this.ensureInterpreter();
    const result = interpreter.eval(source);
    for (const line of result.output ?? []) this.print(String(line), Color.brightGreen);
    if (result.value !== null && result.value !== undefined) {
      this.print(String(result.value), Color.yellow);
    }
    return result;
  }
  execute(line) {
    const raw = String(line ?? '');
    const trimmed = raw.trim();
    this.print(`${this.prompt()}${raw}`, Color.white);
    if (!trimmed) return { ok: true, output: [] };
    if (this.history[this.history.length - 1] !== trimmed) this.history.push(trimmed);
    if (this.history.length > 128) this.history.shift();
    this.historyIndex = -1;
    const startLine = this.lines.length;
    try {
      if (this.pawMode) {
        if (trimmed === 'exit' || trimmed === 'quit') {
          this.pawMode = false;
          this.print('back to shell', Color.cyan);
        } else {
          this.evalPaw(trimmed);
        }
      } else {
        this.runCommand(trimmed);
      }
      return { ok: true, output: this.lines.slice(startLine).map((entry) => entry.text) };
    } catch (error) {
      this.printError(error.message ?? String(error));
      return { ok: false, error: error.message ?? String(error), output: [] };
    }
  }
  runCommand(trimmed) {
    const redirect = this.extractRedirect(trimmed);
    if (redirect) {
      const output = this.captureCommand(redirect.command);
      const vfs = this.requireVfs();
      const target = this.resolve(redirect.path);
      if (redirect.append && vfs.exists(target)) vfs.appendFile(target, `${output}\n`);
      else vfs.writeFile(target, output ? `${output}\n` : '');
      this.print(`${redirect.append ? 'appended' : 'wrote'} ${target}`, Color.darkGray);
      return;
    }
    this.dispatch(splitCommandLine(trimmed), trimmed);
  }
  extractRedirect(trimmed) {
    const match = trimmed.match(/^(.*?)\s*(>>|>)\s*(\S+)\s*$/);
    if (!match || !match[1].trim()) return null;
    return { command: match[1].trim(), append: match[2] === '>>', path: match[3] };
  }
  captureCommand(command) {
    const before = this.lines.length;
    this.dispatch(splitCommandLine(command), command);
    const captured = this.lines.splice(before).map((entry) => entry.text);
    return captured.join('\n');
  }
  dispatch(args, raw) {
    const [command, ...rest] = args;
    const vfs = this.vfs;
    switch (command) {
      case 'help': return this.cmdHelp(rest[0]);
      case 'clear': return this.clear();
      case 'pwd': return this.print(this.cwd, Color.white);
      case 'whoami': return this.print('osaka', Color.white);
      case 'hostname': return this.print(this.ctx?.kernel?.hostname ?? 'templeos-paw', Color.white);
      case 'uname': return this.print('TempleOS-paw 0.3.0-paw x86_64-ish cloud', Color.white);
      case 'date': {
        const now = this.ctx?.now?.() ?? new Date();
        return this.print(`${formatDate(now)} ${formatClock(now)}`, Color.white);
      }
      case 'echo': return this.print(rest.join(' '), Color.white);
      case 'history':
        return this.history.forEach((entry, i) => this.print(`${i + 1}  ${entry}`, Color.lightGray));
      case 'about':
        this.print('TempleOS-paw desktop: windows, DolDoc, snake, oracle.', Color.cyan);
        return this.print('sata andagi are load-bearing.', Color.yellow);
      case 'ls': return this.cmdLs(rest);
      case 'cd': return this.cmdCd(rest[0]);
      case 'cat': return this.cmdCat(rest);
      case 'mkdir': {
        if (!rest.length) throw new Error('mkdir needs a name');
        for (const name of rest) vfs.mkdirp(this.resolve(name));
        return this.print(`made ${rest.join(', ')}`, Color.green);
      }
      case 'touch': {
        if (!rest.length) throw new Error('touch needs a name');
        for (const name of rest) {
          const path = this.resolve(name);
          if (!vfs.exists(path)) vfs.writeFile(path, '');
          else vfs.touch(path);
        }
        return true;
      }
      case 'rm': return this.cmdRm(rest);
      case 'cp': {
        if (rest.length < 2) throw new Error('cp needs source and target');
        vfs.copyFile(this.resolve(rest[0]), this.resolve(rest[1]));
        return this.print(`copied to ${rest[1]}`, Color.green);
      }
      case 'mv': {
        if (rest.length < 2) throw new Error('mv needs source and target');
        vfs.rename(this.resolve(rest[0]), this.resolve(rest[1]));
        return this.print(`moved to ${rest[1]}`, Color.green);
      }
      case 'head': return this.cmdHead(rest);
      case 'wc': return this.cmdWc(rest[0]);
      case 'grep': return this.cmdGrep(rest);
      case 'tree': return this.cmdTree(rest[0]);
      case 'df': return this.cmdDf();
      case 'ps': return this.cmdPs();
      case 'oracle':
      case 'godword': {
        const question = rest.join(' ');
        const sentence = this.ctx?.oracle
          ? this.ctx.oracle.ask(question)
          : 'the oracle is still waking up';
        return this.print(`oracle: ${sentence}`, Color.brightMagenta);
      }
      case 'open': return this.cmdOpen(rest);
      case 'apps': return this.cmdApps();
      case 'theme': return this.cmdTheme(rest[0]);
      case 'wallpaper': return this.cmdWallpaper(rest[0]);
      case 'neofetch': return this.cmdNeofetch();
      case 'beep': {
        const freq = Number(rest[0] ?? 880);
        const ms = Number(rest[1] ?? 120);
        this.beeps.push({ freq, ms });
        this.ctx?.beep?.(freq, ms);
        return this.print(`beep ${freq}Hz ${ms}ms`, Color.yellow);
      }
      case 'paw': {
        if (!rest.length) {
          this.pawMode = true;
          return this.print('PawLang REPL - exit returns to shell', Color.brightGreen);
        }
        return this.evalPaw(raw.slice(raw.indexOf('paw') + 3).trim());
      }
      case 'session': return this.cmdSession(rest[0]);
      case 'exit':
      case 'quit': {
        this.print('bye bye, window closing...', Color.cyan);
        this.ctx?.closeAppWindow?.(this);
        return true;
      }
      default:
        if (this.ctx?.appIds?.().includes(command)) return this.cmdOpen([command, ...rest]);
        throw new Error(`unknown command: ${command} (try help)`);
    }
  }
  cmdHelp(topic) {
    if (topic) {
      const hints = {
        ls: 'ls [-a] [path] - list a folder',
        open: 'open <app|path> - launch an app or file',
        paw: 'paw [code] - PawLang REPL or one-liner',
        oracle: 'oracle [question] - ask the god word',
        session: 'session save|load - desktop session in the VFS',
        theme: 'theme [name] - show or set the desktop theme',
      };
      return this.print(hints[topic] ?? `no extra help for ${topic}`, Color.cyan);
    }
    this.print('commands:', Color.brightCyan);
    this.print('  ls cd pwd cat echo mkdir touch rm cp mv head wc grep tree', Color.white);
    this.print('  open apps theme wallpaper neofetch ps df date whoami', Color.white);
    this.print('  oracle paw beep session clear history exit', Color.white);
    this.print('  echo text > file   appends with >>', Color.darkGray);
    return true;
  }
  cmdLs(args) {
    const vfs = this.requireVfs();
    const showHidden = args.includes('-a') || args.includes('-la');
    const targetArg = args.find((arg) => !arg.startsWith('-'));
    const target = this.resolve(targetArg ?? '.');
    const stat = vfs.stat(target);
    if (stat.type !== 'dir') {
      this.print(`${basename(target)}  ${formatBytes(stat.size)}`, Color.white);
      return true;
    }
    const names = vfs.readdir(target).filter((name) => showHidden || !name.startsWith('.'));
    if (!names.length) {
      this.print('(empty)', Color.darkGray);
      return true;
    }
    for (const name of names) {
      const path = joinPath(target, name);
      const entry = vfs.lstat(path);
      const suffix = entry.type === 'dir' ? '/' : entry.type === 'symlink' ? '@' : '';
      const color = entry.type === 'dir' ? Color.yellow
        : entry.type === 'symlink' ? Color.brightCyan : Color.white;
      this.print(`${name}${suffix}  ${entry.type === 'dir' ? '' : formatBytes(entry.size)}`, color);
    }
    return true;
  }
  cmdCd(arg) {
    const vfs = this.requireVfs();
    const target = this.resolve(arg ?? '~');
    if (!vfs.exists(target)) throw new Error(`no such folder: ${target}`);
    if (!vfs.isDirectory(target)) throw new Error(`not a folder: ${target}`);
    this.cwd = target;
    return true;
  }
  cmdCat(args) {
    const vfs = this.requireVfs();
    if (!args.length) throw new Error('cat needs a file');
    for (const name of args) {
      const text = vfs.readText(this.resolve(name));
      this.print(text.replace(/\n$/, ''), Color.white);
    }
    return true;
  }
  cmdRm(args) {
    const vfs = this.requireVfs();
    const recursive = args.some((arg) => arg === '-r' || arg === '-rf' || arg === '-fr');
    const targets = args.filter((arg) => !arg.startsWith('-'));
    if (!targets.length) throw new Error('rm needs a target');
    for (const name of targets) {
      const path = this.resolve(name);
      if (path === '/' || path === '/home/osaka') throw new Error(`refusing to remove ${path}`);
      const stat = vfs.lstat(path);
      if (stat.type === 'dir') {
        if (!recursive) throw new Error(`${path} is a folder, use rm -r`);
        vfs.rmRecursive(path);
      } else vfs.unlink(path);
      this.print(`removed ${path}`, Color.darkGray);
    }
    return true;
  }
  cmdHead(args) {
    const vfs = this.requireVfs();
    let count = 10;
    const rest = [...args];
    if (rest[0] === '-n') {
      count = clamp(Number(rest[1] ?? 10), 1, 500);
      rest.splice(0, 2);
    }
    if (!rest.length) throw new Error('head needs a file');
    const lines = vfs.readText(this.resolve(rest[0])).split('\n').slice(0, count);
    lines.forEach((line) => this.print(line, Color.white));
    return true;
  }
  cmdWc(arg) {
    if (!arg) throw new Error('wc needs a file');
    const text = this.requireVfs().readText(this.resolve(arg));
    const lines = text.length ? text.split('\n').length : 0;
    const words = text.match(/\S+/g)?.length ?? 0;
    this.print(`${lines} lines ${words} words ${text.length} chars ${arg}`, Color.white);
    return true;
  }
  cmdGrep(args) {
    if (args.length < 2) throw new Error('grep needs a pattern and a file');
    const [pattern, file] = args;
    const text = this.requireVfs().readText(this.resolve(file));
    let matches = 0;
    text.split('\n').forEach((line, index) => {
      if (line.includes(pattern)) {
        matches++;
        this.print(`${index + 1}: ${line}`, Color.yellow);
      }
    });
    if (!matches) this.print('(no matches)', Color.darkGray);
    return true;
  }
  cmdTree(arg) {
    const vfs = this.requireVfs();
    const root = this.resolve(arg ?? '.');
    const walk = (path, prefix, depth) => {
      if (depth > 4) return;
      const names = vfs.readdir(path).filter((name) => !name.startsWith('.'));
      names.forEach((name, index) => {
        const last = index === names.length - 1;
        const child = joinPath(path, name);
        const isDir = vfs.lstat(child).type === 'dir';
        this.print(`${prefix}${last ? '`-- ' : '|-- '}${name}${isDir ? '/' : ''}`,
          isDir ? Color.yellow : Color.white);
        if (isDir) walk(child, `${prefix}${last ? '    ' : '|   '}`, depth + 1);
      });
    };
    this.print(root, Color.cyan);
    walk(root, '', 0);
    return true;
  }
  cmdDf() {
    const vfs = this.requireVfs();
    const df = typeof vfs.df === 'function' ? vfs.df() : null;
    if (df) {
      const used = df.usedBytes ?? df.used ?? 0;
      const total = df.quotaBytes ?? df.total ?? 0;
      this.print(`pawfs ${formatBytes(used)} used of ${formatBytes(total)}`, Color.white);
    } else {
      this.print('pawfs mounted at /', Color.white);
    }
    if (typeof vfs.du === 'function') {
      const du = vfs.du(this.cwd);
      const bytes = typeof du === 'number' ? du : du.bytes ?? du.size ?? 0;
      this.print(`${this.cwd}: ${formatBytes(bytes)}`, Color.lightGray);
    }
    return true;
  }
  cmdPs() {
    const windows = this.ctx?.listWindows?.() ?? [];
    this.print('  PID  APP        TITLE', Color.cyan);
    this.print('    1  init       templeos-paw', Color.white);
    windows.forEach((win, index) => {
      this.print(`${String(index + 2).padStart(5)}  ${String(win.appId).padEnd(10)} ${win.title}`, Color.white);
    });
    return true;
  }
  cmdOpen(args) {
    if (!args.length) throw new Error('open needs an app or path');
    const target = args[0];
    if (this.ctx?.appIds?.().includes(target)) {
      const win = this.ctx.openApp(target, { path: args[1] ? this.resolve(args[1]) : undefined });
      this.print(`opened ${target}`, Color.green);
      return win;
    }
    const path = this.resolve(target);
    if (this.vfs?.exists(path)) {
      const opened = this.ctx?.openFile?.(path);
      this.print(`opened ${path}`, Color.green);
      return opened;
    }
    throw new Error(`cannot open ${target}`);
  }
  cmdApps() {
    const apps = this.ctx?.listApps?.() ?? [];
    for (const app of apps) this.print(`${app.id.padEnd(10)} ${app.title}`, Color.white);
    if (!apps.length) this.print('(no apps registered)', Color.darkGray);
    return true;
  }
  cmdTheme(name) {
    if (!name) {
      this.print(`theme: ${this.ctx?.themeName?.() ?? 'temple'}`, Color.cyan);
      const names = this.ctx?.themeNames?.() ?? [];
      if (names.length) this.print(`available: ${names.join(', ')}`, Color.lightGray);
      return true;
    }
    if (!this.ctx?.setTheme?.(name)) throw new Error(`unknown theme: ${name}`);
    this.print(`theme set to ${name}`, Color.green);
    return true;
  }
  cmdWallpaper(name) {
    if (!name) {
      this.print(`wallpaper: ${this.ctx?.wallpaperName?.() ?? 'clouds'}`, Color.cyan);
      return true;
    }
    if (!this.ctx?.setWallpaper?.(name)) throw new Error(`unknown wallpaper: ${name}`);
    this.print(`wallpaper set to ${name}`, Color.green);
    return true;
  }
  cmdNeofetch() {
    const info = this.ctx?.describe?.() ?? {};
    this.print('        /\\_/\\        osaka@templeos-paw', Color.brightMagenta);
    this.print('       ( o.o )       ------------------', Color.white);
    this.print(`        > ^ <        OS: TempleOS-paw desktop`, Color.white);
    this.print(`                     windows: ${info.windows ?? 0}  theme: ${info.theme ?? 'temple'}`, Color.lightGray);
    this.print(`                     screen: 640x480  colors: 16`, Color.lightGray);
    this.print('                     snack: sata andagi', Color.yellow);
    return true;
  }
  cmdSession(action) {
    if (action === 'save') {
      const result = this.ctx?.saveSession?.();
      this.print(`session saved ${result?.path ?? ''}`, Color.green);
      return true;
    }
    if (action === 'load') {
      const result = this.ctx?.restoreSession?.();
      this.print(`session loaded, ${result?.windows ?? 0} window(s)`, Color.green);
      return true;
    }
    throw new Error('session save|load');
  }
  completions() {
    const input = this.input;
    const parts = input.split(/\s+/);
    const last = parts[parts.length - 1] ?? '';
    if (parts.length <= 1) {
      return TERMINAL_COMMANDS.filter((name) => name.startsWith(last));
    }
    if (!this.vfs) return [];
    const slash = last.lastIndexOf('/');
    const dirPart = slash >= 0 ? last.slice(0, slash + 1) : '';
    const prefix = slash >= 0 ? last.slice(slash + 1) : last;
    const dir = this.resolve(dirPart || '.');
    try {
      return this.vfs.readdir(dir)
        .filter((name) => name.startsWith(prefix))
        .map((name) => `${dirPart}${name}`);
    } catch {
      return [];
    }
  }
  complete() {
    const options = this.completions();
    if (!options.length) return false;
    const parts = this.input.split(/\s+/);
    const last = parts[parts.length - 1] ?? '';
    const replacement = options.length === 1 ? options[0] : commonPrefix(options);
    if (replacement.length <= last.length && options.length > 1) {
      this.print(options.join('  '), Color.cyan);
      return true;
    }
    parts[parts.length - 1] = replacement + (options.length === 1 && parts.length <= 1 ? ' ' : '');
    this.input = parts.join(' ');
    this.inputCursor = this.input.length;
    return true;
  }
  setInput(text) {
    this.input = String(text);
    this.inputCursor = this.input.length;
  }
  submit() {
    const line = this.input;
    this.input = '';
    this.inputCursor = 0;
    return this.execute(line);
  }
  historyMove(delta) {
    if (!this.history.length) return false;
    if (this.historyIndex === -1 && delta < 0) {
      this.historyDraft = this.input;
      this.historyIndex = this.history.length - 1;
    } else {
      this.historyIndex += delta;
    }
    if (this.historyIndex < 0) this.historyIndex = 0;
    if (this.historyIndex >= this.history.length) {
      this.historyIndex = -1;
      this.setInput(this.historyDraft);
      return true;
    }
    this.setInput(this.history[this.historyIndex]);
    return true;
  }
  handleKey(event) {
    if (event.type !== EventType.KeyDown) return false;
    const lower = event.key.toLowerCase();
    if (event.key === Key.Enter) {
      this.submit();
      return true;
    }
    if (event.key === Key.Backspace) {
      if (this.inputCursor > 0) {
        this.input = this.input.slice(0, this.inputCursor - 1) + this.input.slice(this.inputCursor);
        this.inputCursor--;
      }
      return true;
    }
    if (event.key === Key.Delete) {
      this.input = this.input.slice(0, this.inputCursor) + this.input.slice(this.inputCursor + 1);
      return true;
    }
    if (event.key === Key.ArrowLeft) {
      this.inputCursor = Math.max(0, this.inputCursor - 1);
      return true;
    }
    if (event.key === Key.ArrowRight) {
      this.inputCursor = Math.min(this.input.length, this.inputCursor + 1);
      return true;
    }
    if (event.key === Key.ArrowUp) return this.historyMove(-1);
    if (event.key === Key.ArrowDown) return this.historyMove(1);
    if (event.key === Key.Home || (event.ctrlKey && lower === 'a')) {
      this.inputCursor = 0;
      return true;
    }
    if (event.key === Key.End || (event.ctrlKey && lower === 'e')) {
      this.inputCursor = this.input.length;
      return true;
    }
    if (event.key === Key.Tab) return this.complete();
    if (event.key === Key.PageUp) {
      this.scrollFromBottom += 8;
      return true;
    }
    if (event.key === Key.PageDown) {
      this.scrollFromBottom = Math.max(0, this.scrollFromBottom - 8);
      return true;
    }
    if (event.ctrlKey && lower === 'c') {
      this.print(`${this.prompt()}${this.input}^C`, Color.brightRed);
      this.setInput('');
      return true;
    }
    if (event.ctrlKey && lower === 'l') return this.clear();
    if (event.ctrlKey && lower === 'u') {
      this.input = this.input.slice(this.inputCursor);
      this.inputCursor = 0;
      return true;
    }
    if (event.ctrlKey && lower === 'k') {
      this.input = this.input.slice(0, this.inputCursor);
      return true;
    }
    if (event.ctrlKey && lower === 'w') {
      const before = this.input.slice(0, this.inputCursor).replace(/\S+\s*$/, '');
      this.input = before + this.input.slice(this.inputCursor);
      this.inputCursor = before.length;
      return true;
    }
    if (isPrintableEvent(event)) {
      this.input = this.input.slice(0, this.inputCursor) + event.key + this.input.slice(this.inputCursor);
      this.inputCursor++;
      return true;
    }
    return false;
  }
  handleMouse(event, local, rect) {
    if (event.type === EventType.MouseWheel) {
      this.scrollFromBottom = Math.max(0, this.scrollFromBottom + (event.deltaY < 0 ? 3 : -3));
      return true;
    }
    return false;
  }
  tick(dtMs) {
    this.blinkMs += dtMs;
    return true;
  }
  visualLines(maxChars) {
    const visual = [];
    for (const entry of this.lines) {
      const wrapped = entry.text.length ? wrapText(entry.text, maxChars) : [''];
      for (const text of wrapped) visual.push({ text, color: entry.color });
    }
    return visual;
  }
  draw(fb, rect, colors, active) {
    this.beginDraw();
    fb.fillRect(rect.x, rect.y, rect.width, rect.height, Color.black);
    const maxChars = Math.max(16, Math.floor((rect.width - 24) / 6));
    const visibleRows = Math.max(2, Math.floor((rect.height - 34) / 10));
    const visual = this.visualLines(maxChars);
    const maxScroll = Math.max(0, visual.length - visibleRows);
    this.scrollFromBottom = clamp(this.scrollFromBottom, 0, maxScroll);
    const end = visual.length - this.scrollFromBottom;
    const start = Math.max(0, end - visibleRows);
    visual.slice(start, end).forEach((entry, row) => {
      fb.drawText(rect.x + 8, rect.y + 7 + row * 10,
        truncateText(entry.text, maxChars), entry.color);
    });
    const promptY = rect.bottom - 26;
    fb.hline(rect.x + 4, promptY - 5, rect.width - 8, Color.darkGray);
    const prompt = this.prompt();
    const available = Math.max(4, maxChars - prompt.length);
    const shownInput = this.input.length > available
      ? this.input.slice(this.input.length - available) : this.input;
    fb.drawText(rect.x + 8, promptY, prompt, Color.brightGreen);
    fb.drawText(rect.x + 8 + prompt.length * 6, promptY, shownInput, Color.white);
    if (active && Math.floor(this.blinkMs / 500) % 2 === 0) {
      const cursorOffset = Math.min(this.inputCursor, shownInput.length);
      const cursorX = rect.x + 8 + (prompt.length + cursorOffset) * 6;
      fb.fillRect(cursorX, promptY + 8, 6, 2, Color.brightGreen);
    }
    drawScrollbar(fb, rect.right - 9, rect.y + 2, rect.height - 34,
      visual.length, visibleRows, start, colors);
    drawStatusBar(fb, rect, `${this.cwd} - ${this.statusText()}`, colors,
      this.pawMode ? 'PawLang' : 'pawsh');
  }
  serialize() {
    return {
      cwd: this.cwd,
      history: this.history.slice(-32),
      lines: this.lines.slice(-80),
      pawMode: this.pawMode,
    };
  }
  restore(data) {
    if (!data) return this;
    this.cwd = normalizePath(data.cwd ?? this.cwd);
    this.history = Array.isArray(data.history) ? data.history.slice(-128) : [];
    if (Array.isArray(data.lines) && data.lines.length) {
      this.lines = data.lines.map((entry) => ({
        text: String(entry.text ?? ''),
        color: entry.color ?? Color.lightGray,
      }));
    }
    this.pawMode = !!data.pawMode;
    return this;
  }
}

export { dirname };
