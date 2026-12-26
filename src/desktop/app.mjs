import { Color, measureText, truncateText, wrapText } from '../gui/framebuffer.mjs';
import { Rect, clamp } from '../gui/geometry.mjs';
import { EventType, Key } from '../gui/events.mjs';

export const LINE_HEIGHT = 10;
export const CHAR_WIDTH = 6;

export function formatBytes(bytes) {
  const value = Math.max(0, Math.floor(Number(bytes) || 0));
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(2)} MiB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
}

export function formatClock(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function formatDate(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function seedFromDate(date = new Date()) {
  return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
}

export function hashString(text) {
  let hash = 0x811c9dc5;
  const value = String(text ?? '');
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function xorshift32(state) {
  let x = (state >>> 0) || 0x9e3779b9;
  x ^= (x << 13) >>> 0;
  x ^= x >>> 17;
  x ^= (x << 5) >>> 0;
  return x >>> 0;
}

export class SeededRandom {
  constructor(seed = 1) {
    this.state = (seed >>> 0) || 0x9e3779b9;
    this.seed = this.state;
    this.draws = 0;
  }
  nextUint() {
    this.state = xorshift32(this.state);
    this.draws++;
    return this.state;
  }
  next() {
    return this.nextUint() / 4294967296;
  }
  int(min, max) {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (hi < lo) throw new RangeError(`empty range ${min}..${max}`);
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }
  pick(items) {
    if (!items.length) return undefined;
    return items[Math.floor(this.next() * items.length)];
  }
  shuffle(items) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
  reseed(seed) {
    this.state = (seed >>> 0) || 0x9e3779b9;
    this.seed = this.state;
    this.draws = 0;
    return this;
  }
  serialize() {
    return { seed: this.seed, state: this.state, draws: this.draws };
  }
  restore(data) {
    if (!data) return this;
    this.seed = (data.seed >>> 0) || this.seed;
    this.state = (data.state >>> 0) || this.state;
    this.draws = Math.max(0, Math.floor(data.draws ?? 0));
    return this;
  }
}

export function editorKeyName(event) {
  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push('ctrl');
  if (event.altKey) parts.push('alt');
  if (event.shiftKey && event.key.length > 1) parts.push('shift');
  parts.push(event.key);
  return parts.join('+');
}

export function isPrintableEvent(event) {
  return event.type === EventType.KeyDown && event.key.length === 1 &&
    !event.ctrlKey && !event.altKey && !event.metaKey;
}

export function drawPanel(fb, x, y, width, height, colors, options = {}) {
  const fill = options.fill ?? colors.windowBg;
  fb.fillRect(x, y, width, height, fill);
  fb.bevel(x, y, width, height, colors.borderLight, colors.borderDark, options.raised ?? false);
  if (options.title) {
    fb.drawText(x + 5, y + 4, truncateText(options.title, Math.max(1, Math.floor((width - 10) / CHAR_WIDTH))), colors.windowText);
  }
  return new Rect(x, y, width, height);
}

export function drawButton(fb, x, y, width, height, label, colors, options = {}) {
  const pressed = !!options.pressed;
  const disabled = !!options.disabled;
  const fill = pressed ? colors.buttonPressed : (options.hover ? colors.buttonHover : colors.button);
  fb.fillRect(x, y, width, height, fill);
  fb.bevel(x, y, width, height, colors.borderLight, colors.borderDark, !pressed);
  const text = truncateText(String(label), Math.max(1, Math.floor((width - 6) / CHAR_WIDTH)));
  const tx = x + Math.max(2, Math.floor((width - measureText(text)) / 2));
  const ty = y + Math.max(1, Math.floor((height - 7) / 2)) + (pressed ? 1 : 0);
  fb.drawText(tx, ty, text, disabled ? colors.disabled : colors.buttonText);
  return new Rect(x, y, width, height);
}

export function drawTextLines(fb, x, y, lines, colors, options = {}) {
  const maxChars = options.maxChars ?? 80;
  const lineHeight = options.lineHeight ?? LINE_HEIGHT;
  const color = options.color ?? colors.windowText;
  let drawn = 0;
  for (const line of lines) {
    const entry = typeof line === 'string' ? { text: line } : line;
    fb.drawText(x, y + drawn * lineHeight, truncateText(entry.text ?? '', maxChars), entry.color ?? color, {
      background: entry.background ?? options.background ?? null,
    });
    drawn++;
    if (options.maxLines && drawn >= options.maxLines) break;
  }
  return drawn;
}

export function drawWrapped(fb, x, y, text, maxChars, colors, options = {}) {
  const lines = wrapText(String(text ?? ''), Math.max(4, maxChars));
  return drawTextLines(fb, x, y, lines, colors, options);
}

export function drawScrollbar(fb, x, y, height, total, visible, offset, colors) {
  if (height <= 0) return null;
  fb.fillRect(x, y, 8, height, colors.scrollTrack);
  const ratio = total <= 0 ? 1 : clamp(visible / total, 0.08, 1);
  const thumbHeight = Math.max(10, Math.floor(height * ratio));
  const maxOffset = Math.max(0, total - visible);
  const travel = Math.max(0, height - thumbHeight);
  const thumbY = y + (maxOffset === 0 ? 0 : Math.floor(travel * clamp(offset / maxOffset, 0, 1)));
  fb.fillRect(x + 1, thumbY, 6, thumbHeight, colors.scrollThumb);
  fb.bevel(x + 1, thumbY, 6, thumbHeight, colors.borderLight, colors.borderDark, true);
  return new Rect(x, thumbY, 8, thumbHeight);
}

export function drawStatusBar(fb, rect, text, colors, rightText = '') {
  const y = rect.bottom - 14;
  fb.fillRect(rect.x, y, rect.width, 14, colors.taskbar);
  fb.hline(rect.x, y, rect.width, colors.borderLight);
  const rightWidth = rightText ? measureText(rightText) + 8 : 0;
  const maxChars = Math.max(1, Math.floor((rect.width - 10 - rightWidth) / CHAR_WIDTH));
  fb.drawText(rect.x + 5, y + 4, truncateText(String(text ?? ''), maxChars), colors.taskbarText);
  if (rightText) {
    fb.drawText(rect.right - measureText(rightText) - 5, y + 4, rightText, colors.taskbarText);
  }
  return new Rect(rect.x, y, rect.width, 14);
}

export class DesktopApp {
  constructor(id, title, options = {}) {
    this.id = id;
    this.title = title;
    this.iconLabel = options.iconLabel ?? title;
    this.iconColor = options.iconColor ?? Color.cyan;
    this.defaultWidth = options.width ?? 380;
    this.defaultHeight = options.height ?? 280;
    this.minWidth = options.minWidth ?? 220;
    this.minHeight = options.minHeight ?? 150;
    this.singleton = options.singleton ?? true;
    this.ctx = null;
    this.window = null;
    this.regions = [];
    this.hoverRegion = null;
    this.status = '';
    this.openedAtTick = 0;
    this.tickCount = 0;
    this.focused = false;
  }
  attach(ctx, window) {
    this.ctx = ctx;
    this.window = window;
    this.openedAtTick = ctx?.tickCount ?? 0;
    this.onAttach(ctx, window);
    return this;
  }
  detach() {
    this.onDetach();
    this.ctx = null;
    this.window = null;
    this.focused = false;
  }
  onAttach() {}
  onDetach() {}
  onFocus() {
    this.focused = true;
  }
  onBlur() {
    this.focused = false;
  }
  setStatus(text) {
    this.status = String(text ?? '');
    return this.status;
  }
  statusText() {
    return this.status;
  }
  beginDraw() {
    this.regions = [];
  }
  addRegion(id, rect, data = {}) {
    const region = { id, rect: Rect.from(rect), ...data };
    this.regions.push(region);
    return region;
  }
  regionAt(x, y) {
    for (let i = this.regions.length - 1; i >= 0; i--) {
      if (this.regions[i].rect.contains(x, y)) return this.regions[i];
    }
    return null;
  }
  handleKey() {
    return false;
  }
  handleMouse() {
    return false;
  }
  tick(dtMs) {
    this.tickCount += dtMs;
    return false;
  }
  draw(fb, rect, colors) {
    this.beginDraw();
    fb.fillRect(rect.x, rect.y, rect.width, rect.height, colors.windowBg);
    fb.drawText(rect.x + 8, rect.y + 8, this.title, colors.windowText);
    drawStatusBar(fb, rect, this.statusText(), colors);
  }
  serialize() {
    return { status: this.status };
  }
  restore(data) {
    if (data?.status) this.status = String(data.status);
    return this;
  }
  describe() {
    return {
      id: this.id,
      title: this.title,
      status: this.statusText(),
      focused: this.focused,
      windowId: this.window?.id ?? null,
    };
  }
}

export class ScrollState {
  constructor() {
    this.offset = 0;
    this.total = 0;
    this.visible = 1;
  }
  setMetrics(total, visible) {
    this.total = Math.max(0, Math.floor(total));
    this.visible = Math.max(1, Math.floor(visible));
    this.clamp();
    return this;
  }
  get maxOffset() {
    return Math.max(0, this.total - this.visible);
  }
  clamp() {
    this.offset = clamp(Math.floor(this.offset), 0, this.maxOffset);
    return this.offset;
  }
  scrollBy(delta) {
    this.offset += Math.trunc(delta);
    return this.clamp();
  }
  scrollTo(offset) {
    this.offset = Math.trunc(offset);
    return this.clamp();
  }
  ensureVisible(index) {
    if (index < this.offset) this.offset = index;
    if (index >= this.offset + this.visible) this.offset = index - this.visible + 1;
    return this.clamp();
  }
  page(direction) {
    return this.scrollBy(direction * Math.max(1, this.visible - 1));
  }
  handleWheel(deltaY) {
    return this.scrollBy(deltaY > 0 ? 3 : -3);
  }
  slice(items) {
    return items.slice(this.offset, this.offset + this.visible);
  }
}

export function splitCommandLine(line) {
  const args = [];
  let current = '';
  let quote = null;
  let escaped = false;
  let started = false;
  for (const ch of String(line ?? '')) {
    if (escaped) {
      current += ch;
      escaped = false;
      started = true;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true;
      started = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      started = true;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (started || current.length) {
        args.push(current);
        current = '';
        started = false;
      }
      continue;
    }
    current += ch;
    started = true;
  }
  if (escaped) current += '\\';
  if (started || current.length) args.push(current);
  return args;
}

export function commonPrefix(words) {
  if (!words.length) return '';
  let prefix = words[0];
  for (const word of words.slice(1)) {
    while (!word.startsWith(prefix) && prefix.length) prefix = prefix.slice(0, -1);
    if (!prefix) break;
  }
  return prefix;
}

export { Color, Key, EventType, Rect, clamp };
