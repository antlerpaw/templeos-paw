// Built-in desktop applications: Terminal, Notepad, Paint, Files,
// Clock and About. Each app is a small state machine with
// handleKey/handlePointer/render methods operating on a framebuffer
// rectangle, so the shell can host them in windows and tests can
// drive them without a DOM.

import { COLOR, colorName } from './palette.mjs';
import { textWidth, wrapText } from './font8x8.mjs';
import { clamp } from './geometry.mjs';

export const APP_IDS = Object.freeze([
  'terminal', 'notepad', 'paint', 'files', 'clock', 'about',
]);

export class TerminalApp {
  constructor(context) {
    this.id = 'terminal';
    this.title = 'Terminal';
    this.context = context;
    this.lines = [
      'TempleOS-paw shell. Type HELP.',
      '',
    ];
    this.input = '';
    this.history = [];
    this.historyIndex = -1;
    this.scrollOffset = 0;
    this.maxLines = 400;
  }

  prompt() {
    return `${this.context.vfs.cwd}> `;
  }

  print(text) {
    for (const line of String(text).split('\n')) this.lines.push(line);
    if (this.lines.length > this.maxLines) {
      this.lines.splice(0, this.lines.length - this.maxLines);
    }
    this.scrollOffset = 0;
  }

  handleText(text) {
    if (text.length === 1 && text >= ' ') this.input += text;
  }

  handleKey(event) {
    if (event.type !== 'keydown') return false;
    const key = event.key;
    if (key === 'enter') {
      const command = this.input;
      this.print(this.prompt() + command);
      this.input = '';
      if (command.trim() !== '') {
        this.history.push(command);
        this.historyIndex = this.history.length;
      }
      this.execute(command);
      return true;
    }
    if (key === 'backspace') {
      this.input = this.input.slice(0, -1);
      return true;
    }
    if (key === 'up') {
      if (this.historyIndex > 0) {
        this.historyIndex -= 1;
        this.input = this.history[this.historyIndex] || '';
      }
      return true;
    }
    if (key === 'down') {
      if (this.historyIndex < this.history.length) {
        this.historyIndex += 1;
        this.input = this.history[this.historyIndex] || '';
      }
      return true;
    }
    if (key === 'tab') {
      this.complete();
      return true;
    }
    if (key === 'pageup') {
      this.scrollOffset += 8;
      return true;
    }
    if (key === 'pagedown') {
      this.scrollOffset = Math.max(0, this.scrollOffset - 8);
      return true;
    }
    if (event.modifiers && event.modifiers.ctrl && key === 'l') {
      this.lines = [];
      return true;
    }
    if (event.modifiers && event.modifiers.ctrl && key === 'c') {
      this.print(`${this.prompt()}${this.input}^C`);
      this.input = '';
      return true;
    }
    return false;
  }

  complete() {
    const words = this.input.split(/\s+/);
    const last = words[words.length - 1] || '';
    if (words.length <= 1) {
      const commands = Object.keys(TERMINAL_COMMANDS)
        .filter((name) => name.startsWith(last.toLowerCase()));
      if (commands.length === 1) this.input = `${commands[0]} `;
      else if (commands.length > 1) this.print(commands.join('  '));
      return;
    }
    try {
      const entries = this.context.vfs.list(this.context.vfs.cwd, { showHidden: true });
      const matches = entries.filter((e) => e.name.toLowerCase().startsWith(last.toLowerCase()));
      if (matches.length === 1) {
        words[words.length - 1] = matches[0].name;
        this.input = words.join(' ');
      } else if (matches.length > 1) {
        this.print(matches.map((e) => e.name).join('  '));
      }
    } catch {
      // Completion is best-effort; a bad cwd just yields nothing.
    }
  }

  execute(rawCommand) {
    const trimmed = rawCommand.trim();
    if (trimmed === '') return '';
    const tokens = tokenizeCommand(trimmed);
    const name = (tokens[0] || '').toLowerCase();
    const args = tokens.slice(1);
    const handler = TERMINAL_COMMANDS[name];
    let output;
    if (!handler) {
      output = `unknown command: ${name} (try HELP)`;
    } else {
      try {
        output = handler(this, args) || '';
      } catch (error) {
        output = `error: ${error.message}`;
      }
    }
    if (output) this.print(output);
    return output;
  }

  render(fb, rect) {
    fb.fillRect(rect.x, rect.y, rect.width, rect.height, COLOR.BLACK);
    const lineHeight = 11;
    const visibleRows = Math.max(1, Math.floor(rect.height / lineHeight) - 1);
    const wrapped = [];
    for (const line of this.lines) {
      wrapped.push(...wrapText(line === '' ? ' ' : line, rect.width - 8));
    }
    const end = Math.max(0, wrapped.length - this.scrollOffset);
    const start = Math.max(0, end - visibleRows);
    wrapped.slice(start, end).forEach((line, index) => {
      fb.drawText(line, rect.x + 4, rect.y + 4 + index * lineHeight, COLOR.LIGHT_GREEN);
    });
    const promptY = rect.y + rect.height - lineHeight - 4;
    fb.drawText(this.prompt() + this.input, rect.x + 4, promptY, COLOR.WHITE);
    const cursorX = rect.x + 4 + textWidth(this.prompt() + this.input);
    if (Math.floor(Date.now() / 500) % 2 === 0) {
      fb.fillRect(cursorX, promptY, 8, 9, COLOR.LIGHT_GREEN);
    }
    if (this.scrollOffset > 0) {
      fb.drawText(`[+${this.scrollOffset}]`, rect.x + rect.width - 40, rect.y + 4, COLOR.YELLOW);
    }
  }
}

export function tokenizeCommand(command) {
  const tokens = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current !== '') {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current !== '') tokens.push(current);
  return tokens;
}

const TERMINAL_COMMANDS = {
  help(app) {
    return [
      'Commands:',
      '  LS [dir]      list files        CD <dir>   change dir',
      '  CAT <file>    show file         PWD        where am I',
      '  ECHO <text>   print text        MKDIR <d>  make dir',
      '  TOUCH <file>  create file       RM <path>  remove',
      '  TREE          directory tree    DF         storage usage',
      '  DATE          clock             BEEP       PC speaker',
      '  PLAY <mml>    play a tune       CLEAR      clear screen',
      '  ABOUT         about this OS     WHOAMI     identity',
    ].join('\n');
  },
  ls(app, args) {
    const entries = app.context.vfs.list(args[0] || app.context.vfs.cwd);
    if (entries.length === 0) return '(empty)';
    return entries.map((entry) => (entry.type === 'dir'
      ? `${entry.name}/`
      : `${entry.name}  ${entry.size}b`)).join('\n');
  },
  dir(app, args) {
    return TERMINAL_COMMANDS.ls(app, args);
  },
  cd(app, args) {
    if (!args[0]) {
      app.context.vfs.chdir('/Home');
      return app.context.vfs.cwd;
    }
    return app.context.vfs.chdir(args[0]);
  },
  pwd(app) {
    return app.context.vfs.cwd;
  },
  cat(app, args) {
    if (!args[0]) return 'usage: CAT <file>';
    return app.context.vfs.readFile(args[0]);
  },
  type(app, args) {
    return TERMINAL_COMMANDS.cat(app, args);
  },
  echo(app, args) {
    const redirect = args.indexOf('>');
    if (redirect >= 0) {
      const text = args.slice(0, redirect).join(' ');
      const target = args[redirect + 1];
      if (!target) return 'usage: ECHO text > file';
      app.context.vfs.writeFile(target, `${text}\n`);
      return `wrote ${target}`;
    }
    return args.join(' ');
  },
  mkdir(app, args) {
    if (!args[0]) return 'usage: MKDIR <dir>';
    return `created ${app.context.vfs.mkdir(args[0], { recursive: true })}`;
  },
  touch(app, args) {
    if (!args[0]) return 'usage: TOUCH <file>';
    return app.context.vfs.touch(args[0]);
  },
  rm(app, args) {
    const recursive = args.includes('-r') || args.includes('-rf');
    const target = args.find((arg) => !arg.startsWith('-'));
    if (!target) return 'usage: RM [-r] <path>';
    app.context.vfs.remove(target, { recursive });
    return `removed ${target}`;
  },
  tree(app) {
    return app.context.vfs.tree('/');
  },
  df(app) {
    const usage = app.context.vfs.usage();
    return [
      `files ${usage.files}  dirs ${usage.dirs}`,
      `used ${usage.documentBytes} of ${usage.quotaBytes} bytes (${usage.percentUsed}%)`,
      `free ${usage.freeBytes} bytes`,
    ].join('\n');
  },
  date() {
    return new Date().toLocaleString();
  },
  beep(app) {
    app.context.beeper.uiSound('ding');
    return 'beep.';
  },
  play(app, args) {
    const tune = args.join(' ') || 'T140 O5 L8 C E G > C';
    const result = app.context.beeper.playMml(tune);
    return `playing ${result.notes} notes (${result.seconds.toFixed(1)}s)`;
  },
  clear(app) {
    app.lines = [];
    return '';
  },
  cls(app) {
    return TERMINAL_COMMANDS.clear(app);
  },
  about() {
    return 'TempleOS-paw browser runtime\n640x480, 16 colours, one PC speaker, localStorage soul.';
  },
  whoami() {
    return 'osaka (guest of the temple)';
  },
  ver() {
    return 'TempleOS-paw 3.0 (browser run)';
  },
  god() {
    const words = ['cloud', 'paw', 'temple', 'sata', 'andagi', 'sky', 'song', 'light'];
    const picks = [];
    for (let i = 0; i < 5; i += 1) {
      picks.push(words[Math.floor(Math.random() * words.length)]);
    }
    return picks.join(' ');
  },
};

export class NotepadApp {
  constructor(context, options = {}) {
    this.id = 'notepad';
    this.title = 'Notepad';
    this.context = context;
    this.path = options.path || '/Home/Notes.TXT';
    this.text = context.vfs.readFileOr(this.path, '');
    this.cursor = this.text.length;
    this.dirty = false;
    this.status = this.path;
  }

  get lines() {
    return this.text.split('\n');
  }

  cursorLineColumn() {
    const before = this.text.slice(0, this.cursor);
    const line = before.split('\n').length - 1;
    const column = this.cursor - (before.lastIndexOf('\n') + 1);
    return { line, column };
  }

  insert(text) {
    this.text = this.text.slice(0, this.cursor) + text + this.text.slice(this.cursor);
    this.cursor += text.length;
    this.dirty = true;
  }

  handleText(text) {
    if (text.length === 1 && text >= ' ') this.insert(text);
  }

  handleKey(event) {
    if (event.type !== 'keydown') return false;
    const { key, modifiers } = event;
    if (modifiers && modifiers.ctrl && key === 's') {
      this.save();
      return true;
    }
    if (key === 'enter') {
      this.insert('\n');
      return true;
    }
    if (key === 'backspace') {
      if (this.cursor > 0) {
        this.text = this.text.slice(0, this.cursor - 1) + this.text.slice(this.cursor);
        this.cursor -= 1;
        this.dirty = true;
      }
      return true;
    }
    if (key === 'delete') {
      if (this.cursor < this.text.length) {
        this.text = this.text.slice(0, this.cursor) + this.text.slice(this.cursor + 1);
        this.dirty = true;
      }
      return true;
    }
    if (key === 'left') {
      this.cursor = Math.max(0, this.cursor - 1);
      return true;
    }
    if (key === 'right') {
      this.cursor = Math.min(this.text.length, this.cursor + 1);
      return true;
    }
    if (key === 'home') {
      const { column } = this.cursorLineColumn();
      this.cursor -= column;
      return true;
    }
    if (key === 'end') {
      const nextBreak = this.text.indexOf('\n', this.cursor);
      this.cursor = nextBreak === -1 ? this.text.length : nextBreak;
      return true;
    }
    if (key === 'up' || key === 'down') {
      this.moveVertical(key === 'up' ? -1 : 1);
      return true;
    }
    if (key === 'tab') {
      this.insert('  ');
      return true;
    }
    return false;
  }

  moveVertical(delta) {
    const lines = this.lines;
    const { line, column } = this.cursorLineColumn();
    const targetLine = clamp(line + delta, 0, lines.length - 1);
    let offset = 0;
    for (let i = 0; i < targetLine; i += 1) offset += lines[i].length + 1;
    this.cursor = offset + Math.min(column, lines[targetLine].length);
  }

  save() {
    this.context.vfs.writeFile(this.path, this.text, { createParents: true });
    this.dirty = false;
    this.status = `saved ${this.path} (${this.text.length} chars)`;
    this.context.beeper.uiSound('click');
    return this.status;
  }

  load(path) {
    this.path = path;
    this.text = this.context.vfs.readFileOr(path, '');
    this.cursor = 0;
    this.dirty = false;
    this.status = path;
  }

  wordCount() {
    return this.text.split(/\s+/).filter(Boolean).length;
  }

  render(fb, rect) {
    fb.fillRect(rect.x, rect.y, rect.width, rect.height, COLOR.WHITE);
    const lineHeight = 11;
    const statusHeight = 14;
    const visibleRows = Math.max(1, Math.floor((rect.height - statusHeight) / lineHeight));
    const { line: cursorLine, column: cursorColumn } = this.cursorLineColumn();
    const firstLine = Math.max(0, Math.min(cursorLine, this.lines.length - visibleRows));
    const scroll = cursorLine >= firstLine + visibleRows
      ? cursorLine - visibleRows + 1
      : firstLine;
    this.lines.slice(scroll, scroll + visibleRows).forEach((line, index) => {
      fb.drawTextEllipsized(
        line, rect.x + 4, rect.y + 4 + index * lineHeight,
        rect.width - 8, COLOR.BLACK,
      );
    });
    const cursorX = rect.x + 4 + cursorColumn * 8;
    const cursorY = rect.y + 4 + (cursorLine - scroll) * lineHeight;
    if (Math.floor(Date.now() / 500) % 2 === 0 && cursorX < rect.x + rect.width - 8) {
      fb.fillRect(cursorX, cursorY, 2, 9, COLOR.RED);
    }
    const statusY = rect.y + rect.height - statusHeight;
    fb.fillRect(rect.x, statusY, rect.width, statusHeight, COLOR.LIGHT_GRAY);
    fb.hLine(rect.x, statusY, rect.width, COLOR.DARK_GRAY);
    const label = `${this.dirty ? '* ' : ''}${this.status}  Ln ${cursorLine + 1} Col ${cursorColumn + 1}  ${this.wordCount()} words  Ctrl+S save`;
    fb.drawTextEllipsized(label, rect.x + 4, statusY + 3, rect.width - 8, COLOR.BLACK);
  }
}

export class PaintApp {
  constructor(context) {
    this.id = 'paint';
    this.title = 'Paint';
    this.context = context;
    this.canvasWidth = 96;
    this.canvasHeight = 64;
    this.pixels = new Uint8Array(this.canvasWidth * this.canvasHeight).fill(COLOR.WHITE);
    this.color = COLOR.BLACK;
    this.brushSize = 1;
    this.tool = 'pencil';
    this.drawing = false;
    this.lastCell = null;
    this.undoStack = [];
  }

  cellAt(rect, x, y) {
    const paletteHeight = 22;
    const area = {
      x: rect.x, y: rect.y + paletteHeight,
      width: rect.width, height: rect.height - paletteHeight,
    };
    if (x < area.x || y < area.y
      || x >= area.x + area.width || y >= area.y + area.height) return null;
    return {
      cx: Math.floor(((x - area.x) / area.width) * this.canvasWidth),
      cy: Math.floor(((y - area.y) / area.height) * this.canvasHeight),
    };
  }

  paletteIndexAt(rect, x, y) {
    if (y < rect.y || y >= rect.y + 22) return -1;
    const swatch = Math.floor(rect.width / 16);
    const index = Math.floor((x - rect.x) / Math.max(1, swatch));
    return index >= 0 && index < 16 ? index : -1;
  }

  pushUndo() {
    this.undoStack.push(new Uint8Array(this.pixels));
    if (this.undoStack.length > 24) this.undoStack.shift();
  }

  undo() {
    const previous = this.undoStack.pop();
    if (!previous) return false;
    this.pixels = previous;
    return true;
  }

  stamp(cx, cy) {
    const half = Math.floor(this.brushSize / 2);
    for (let dy = -half; dy <= half; dy += 1) {
      for (let dx = -half; dx <= half; dx += 1) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= this.canvasWidth || y >= this.canvasHeight) continue;
        this.pixels[y * this.canvasWidth + x] = this.tool === 'eraser'
          ? COLOR.WHITE
          : this.color;
      }
    }
  }

  lineCells(a, b) {
    const steps = Math.max(Math.abs(b.cx - a.cx), Math.abs(b.cy - a.cy), 1);
    for (let i = 0; i <= steps; i += 1) {
      const cx = Math.round(a.cx + ((b.cx - a.cx) * i) / steps);
      const cy = Math.round(a.cy + ((b.cy - a.cy) * i) / steps);
      this.stamp(cx, cy);
    }
  }

  fillAt(cx, cy) {
    const target = this.pixels[cy * this.canvasWidth + cx];
    if (target === this.color) return 0;
    const stack = [[cx, cy]];
    let filled = 0;
    while (stack.length > 0) {
      const [x, y] = stack.pop();
      if (x < 0 || y < 0 || x >= this.canvasWidth || y >= this.canvasHeight) continue;
      if (this.pixels[y * this.canvasWidth + x] !== target) continue;
      this.pixels[y * this.canvasWidth + x] = this.color;
      filled += 1;
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    return filled;
  }

  handlePointer(event, rect) {
    if (event.type === 'mousedown') {
      const paletteIndex = this.paletteIndexAt(rect, event.x, event.y);
      if (paletteIndex >= 0) {
        this.color = paletteIndex;
        this.tool = 'pencil';
        return true;
      }
      const cell = this.cellAt(rect, event.x, event.y);
      if (!cell) return false;
      this.pushUndo();
      if (this.tool === 'fill') {
        this.fillAt(cell.cx, cell.cy);
        return true;
      }
      this.drawing = true;
      this.lastCell = cell;
      this.stamp(cell.cx, cell.cy);
      return true;
    }
    if (event.type === 'mousemove' && this.drawing) {
      const cell = this.cellAt(rect, event.x, event.y);
      if (cell && this.lastCell) {
        this.lineCells(this.lastCell, cell);
        this.lastCell = cell;
      }
      return true;
    }
    if (event.type === 'mouseup') {
      this.drawing = false;
      this.lastCell = null;
      return true;
    }
    return false;
  }

  handleKey(event) {
    if (event.type !== 'keydown') return false;
    if (event.modifiers && event.modifiers.ctrl && event.key === 'z') return this.undo();
    if (event.key === 'e') this.tool = 'eraser';
    else if (event.key === 'p') this.tool = 'pencil';
    else if (event.key === 'f') this.tool = 'fill';
    else if (event.key === '[') this.brushSize = Math.max(1, this.brushSize - 1);
    else if (event.key === ']') this.brushSize = Math.min(7, this.brushSize + 1);
    else if (event.key === 'c') {
      this.pushUndo();
      this.pixels.fill(COLOR.WHITE);
    } else return false;
    return true;
  }

  saveToVfs(path = '/Home/Picture.PAW') {
    const rows = [];
    for (let y = 0; y < this.canvasHeight; y += 1) {
      let row = '';
      for (let x = 0; x < this.canvasWidth; x += 1) {
        row += this.pixels[y * this.canvasWidth + x].toString(16);
      }
      rows.push(row);
    }
    this.context.vfs.writeFile(path, rows.join('\n'), { createParents: true });
    return path;
  }

  render(fb, rect) {
    const swatch = Math.floor(rect.width / 16);
    for (let i = 0; i < 16; i += 1) {
      fb.fillRect(rect.x + i * swatch, rect.y, swatch, 18, i);
      if (i === this.color) {
        fb.strokeRect(rect.x + i * swatch, rect.y, swatch, 18, COLOR.WHITE);
        fb.strokeRect(rect.x + i * swatch + 1, rect.y + 1, swatch - 2, 16, COLOR.BLACK);
      }
    }
    fb.drawText(
      `${colorName(this.color)} ${this.tool} brush ${this.brushSize} [p]encil [e]raser [f]ill`,
      rect.x + 4, rect.y + 19, COLOR.BLACK,
    );
    const areaY = rect.y + 30;
    const areaHeight = rect.height - 30;
    const cellW = rect.width / this.canvasWidth;
    const cellH = areaHeight / this.canvasHeight;
    for (let cy = 0; cy < this.canvasHeight; cy += 1) {
      for (let cx = 0; cx < this.canvasWidth; cx += 1) {
        const color = this.pixels[cy * this.canvasWidth + cx];
        fb.fillRect(
          Math.floor(rect.x + cx * cellW),
          Math.floor(areaY + cy * cellH),
          Math.ceil(cellW),
          Math.ceil(cellH),
          color,
        );
      }
    }
  }
}

export class FilesApp {
  constructor(context) {
    this.id = 'files';
    this.title = 'Files';
    this.context = context;
    this.path = '/Home';
    this.selected = 0;
    this.message = '';
  }

  entries() {
    try {
      return this.context.vfs.list(this.path);
    } catch {
      this.path = '/';
      return this.context.vfs.list('/');
    }
  }

  openSelected() {
    const entries = this.entries();
    const entry = entries[this.selected];
    if (!entry) return null;
    if (entry.type === 'dir') {
      this.path = entry.path;
      this.selected = 0;
      this.message = entry.path;
      return { kind: 'dir', path: entry.path };
    }
    this.message = `open ${entry.path}`;
    return { kind: 'file', path: entry.path };
  }

  goUp() {
    if (this.path !== '/') {
      this.path = this.path.slice(0, this.path.lastIndexOf('/')) || '/';
      this.selected = 0;
    }
    return this.path;
  }

  handleKey(event) {
    if (event.type !== 'keydown') return false;
    const count = this.entries().length;
    if (event.key === 'down') this.selected = Math.min(count - 1, this.selected + 1);
    else if (event.key === 'up') this.selected = Math.max(0, this.selected - 1);
    else if (event.key === 'enter') return this.openSelected();
    else if (event.key === 'backspace') this.goUp();
    else return false;
    return true;
  }

  handlePointer(event, rect) {
    if (event.type !== 'mousedown') return false;
    const rowHeight = 14;
    const index = Math.floor((event.y - (rect.y + 30)) / rowHeight);
    const entries = this.entries();
    if (index < 0 || index >= entries.length) return false;
    if (this.selected === index && event.button === 0 && event.doubleClick) {
      return this.openSelected();
    }
    this.selected = index;
    return true;
  }

  render(fb, rect) {
    fb.fillRect(rect.x, rect.y, rect.width, rect.height, COLOR.WHITE);
    fb.fillRect(rect.x, rect.y, rect.width, 24, COLOR.LIGHT_GRAY);
    fb.drawTextEllipsized(this.path, rect.x + 6, rect.y + 4, rect.width - 60, COLOR.BLACK);
    fb.drawText('[up: Bksp]', rect.x + rect.width - 86, rect.y + 4, COLOR.DARK_GRAY);
    fb.hLine(rect.x, rect.y + 24, rect.width, COLOR.DARK_GRAY);
    const entries = this.entries();
    entries.forEach((entry, index) => {
      const y = rect.y + 30 + index * 14;
      if (y + 14 > rect.y + rect.height) return;
      if (index === this.selected) {
        fb.fillRect(rect.x + 2, y - 2, rect.width - 4, 14, COLOR.BLUE);
      }
      const fg = index === this.selected ? COLOR.WHITE : COLOR.BLACK;
      const icon = entry.type === 'dir' ? '[DIR] ' : '      ';
      fb.drawText(`${icon}${entry.name}`, rect.x + 8, y, fg);
      if (entry.type === 'file') {
        const size = `${entry.size}b`;
        fb.drawText(size, rect.x + rect.width - textWidth(size) - 8, y, fg);
      }
    });
    if (entries.length === 0) {
      fb.drawText('(empty folder)', rect.x + 8, rect.y + 34, COLOR.DARK_GRAY);
    }
    if (this.message) {
      fb.drawTextEllipsized(
        this.message, rect.x + 6, rect.y + rect.height - 14,
        rect.width - 12, COLOR.DARK_GRAY,
      );
    }
  }
}

export class ClockApp {
  constructor(context) {
    this.id = 'clock';
    this.title = 'Clock';
    this.context = context;
    this.mode = 'analog';
  }

  handleKey(event) {
    if (event.type === 'keydown' && event.key === 'space') {
      this.mode = this.mode === 'analog' ? 'digital' : 'analog';
      return true;
    }
    if (event.type === 'keydown' && event.key === 'b') {
      this.context.beeper.uiSound('ding');
      return true;
    }
    return false;
  }

  render(fb, rect, now = new Date()) {
    fb.fillRect(rect.x, rect.y, rect.width, rect.height, COLOR.BLACK);
    const cx = rect.x + Math.floor(rect.width / 2);
    const cy = rect.y + Math.floor(rect.height / 2) - 8;
    const radius = Math.min(rect.width, rect.height) / 2 - 24;
    if (this.mode === 'analog') {
      fb.circle(cx, cy, radius, COLOR.WHITE);
      fb.circle(cx, cy, radius - 3, COLOR.DARK_GRAY);
      for (let hour = 0; hour < 12; hour += 1) {
        const angle = (hour / 12) * Math.PI * 2 - Math.PI / 2;
        const inner = radius - (hour % 3 === 0 ? 14 : 8);
        fb.line(
          cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner,
          cx + Math.cos(angle) * (radius - 4), cy + Math.sin(angle) * (radius - 4),
          COLOR.LIGHT_CYAN,
        );
      }
      const seconds = now.getSeconds() + now.getMilliseconds() / 1000;
      const minutes = now.getMinutes() + seconds / 60;
      const hours = (now.getHours() % 12) + minutes / 60;
      const hand = (value, period, length, color, thick) => {
        const angle = (value / period) * Math.PI * 2 - Math.PI / 2;
        const endX = cx + Math.cos(angle) * length;
        const endY = cy + Math.sin(angle) * length;
        if (thick) fb.thickLine(cx, cy, endX, endY, color, 3);
        else fb.line(cx, cy, endX, endY, color);
      };
      hand(hours, 12, radius * 0.5, COLOR.WHITE, true);
      hand(minutes, 60, radius * 0.75, COLOR.LIGHT_GREEN, true);
      hand(seconds, 60, radius * 0.85, COLOR.LIGHT_RED, false);
      fb.fillCircle(cx, cy, 4, COLOR.YELLOW);
    }
    const timeText = now.toLocaleTimeString('en-GB');
    const dateText = now.toLocaleDateString('en-GB', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    });
    fb.drawText(
      timeText,
      cx - Math.floor(textWidth(timeText, { scale: 2 }) / 2),
      rect.y + rect.height - 34,
      COLOR.YELLOW,
      { scale: 2 },
    );
    fb.drawText(
      dateText,
      cx - Math.floor(textWidth(dateText) / 2),
      rect.y + rect.height - 14,
      COLOR.LIGHT_GRAY,
    );
  }
}

export class AboutApp {
  constructor(context) {
    this.id = 'about';
    this.title = 'About';
    this.context = context;
    this.page = 0;
  }

  handleKey(event) {
    if (event.type !== 'keydown') return false;
    if (event.key === 'right' || event.key === 'space') {
      this.page = (this.page + 1) % 3;
      return true;
    }
    if (event.key === 'left') {
      this.page = (this.page + 2) % 3;
      return true;
    }
    return false;
  }

  render(fb, rect) {
    fb.gradientRect(rect.x, rect.y, rect.width, rect.height, COLOR.BLUE, COLOR.BLACK);
    const pages = [
      [
        'TempleOS-paw',
        '',
        'A tiny temple in your browser.',
        '640x480. 16 colours. One speaker.',
        'Files live in localStorage.',
      ],
      [
        'How to play',
        '',
        'Double-click icons to open apps.',
        'Drag title bars, resize corners.',
        'Alt+Tab switches windows.',
        'Terminal understands HELP.',
      ],
      [
        'Credits',
        '',
        'Antler & Paw Labs swarm, run 3.',
        'Osaka drew the paw. The cloud',
        'clock is still loading...',
      ],
    ];
    const lines = pages[this.page];
    lines.forEach((line, index) => {
      const scale = index === 0 ? 2 : 1;
      const width = textWidth(line, { scale });
      fb.drawText(
        line,
        rect.x + Math.floor((rect.width - width) / 2),
        rect.y + 28 + index * (index === 0 ? 26 : 16),
        index === 0 ? COLOR.YELLOW : COLOR.WHITE,
        { scale },
      );
    });
    const dots = [0, 1, 2].map((i) => (i === this.page ? '*' : '.')).join(' ');
    fb.drawText(
      dots,
      rect.x + Math.floor((rect.width - textWidth(dots)) / 2),
      rect.y + rect.height - 20,
      COLOR.LIGHT_CYAN,
    );
  }
}

export function createApp(id, context) {
  switch (id) {
    case 'terminal': return new TerminalApp(context);
    case 'notepad': return new NotepadApp(context);
    case 'paint': return new PaintApp(context);
    case 'files': return new FilesApp(context);
    case 'clock': return new ClockApp(context);
    case 'about': return new AboutApp(context);
    default: throw new RangeError(`unknown app: ${id}`);
  }
}
