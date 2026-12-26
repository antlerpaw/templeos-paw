// Input abstraction: mouse, keyboard and touch normalised into one
// event queue in framebuffer coordinates. The browser adapter feeds
// DOM events in; tests feed synthetic ones. Gesture recognition
// (tap, long-press, swipe, pinch), key repeat, modifier tracking and
// focus routing to a window stack all live here, DOM-free.

import { clamp, distance } from './geometry.mjs';

export const EVENT = Object.freeze({
  KEY_DOWN: 'keydown',
  KEY_UP: 'keyup',
  TEXT: 'text',
  MOUSE_MOVE: 'mousemove',
  MOUSE_DOWN: 'mousedown',
  MOUSE_UP: 'mouseup',
  MOUSE_WHEEL: 'wheel',
  TOUCH_START: 'touchstart',
  TOUCH_MOVE: 'touchmove',
  TOUCH_END: 'touchend',
  TAP: 'tap',
  DOUBLE_TAP: 'doubletap',
  LONG_PRESS: 'longpress',
  SWIPE: 'swipe',
  PINCH: 'pinch',
  FOCUS: 'focus',
  BLUR: 'blur',
});

// DOM KeyboardEvent.code -> logical key name. Using `code` (physical
// position) keeps WASD/arrows stable across keyboard layouts, while
// printable characters arrive separately through the text path.
export const KEYMAP = Object.freeze({
  Escape: 'escape',
  Enter: 'enter',
  NumpadEnter: 'enter',
  Backspace: 'backspace',
  Tab: 'tab',
  Space: 'space',
  Delete: 'delete',
  Insert: 'insert',
  Home: 'home',
  End: 'end',
  PageUp: 'pageup',
  PageDown: 'pagedown',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ShiftLeft: 'shift',
  ShiftRight: 'shift',
  ControlLeft: 'ctrl',
  ControlRight: 'ctrl',
  AltLeft: 'alt',
  AltRight: 'alt',
  MetaLeft: 'meta',
  MetaRight: 'meta',
  CapsLock: 'capslock',
  F1: 'f1', F2: 'f2', F3: 'f3', F4: 'f4', F5: 'f5', F6: 'f6',
  F7: 'f7', F8: 'f8', F9: 'f9', F10: 'f10', F11: 'f11', F12: 'f12',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Semicolon: ';', Quote: "'", Backquote: '`', Backslash: '\\',
  Comma: ',', Period: '.', Slash: '/',
  NumpadAdd: '+', NumpadSubtract: '-', NumpadMultiply: '*',
  NumpadDivide: '/', NumpadDecimal: '.',
});

const SHIFTED = Object.freeze({
  '1': '!', '2': '@', '3': '#', '4': '$', '5': '%',
  '6': '^', '7': '&', '8': '*', '9': '(', '0': ')',
  '-': '_', '=': '+', '[': '{', ']': '}', ';': ':',
  "'": '"', '`': '~', '\\': '|', ',': '<', '.': '>', '/': '?',
});

export function logicalKey(domEventLike) {
  const code = domEventLike.code || '';
  if (KEYMAP[code]) return KEYMAP[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return code.slice(6);
  const key = domEventLike.key || '';
  if (key.length === 1) return key.toLowerCase();
  return key.toLowerCase() || 'unknown';
}

export function printableChar(domEventLike, modifiers = {}) {
  const key = domEventLike.key;
  if (typeof key === 'string' && key.length === 1 && !modifiers.ctrl && !modifiers.meta) {
    // Real DOM events already carry the shifted character in `key`,
    // but synthetic/repeat events may carry the unshifted one; apply
    // modifiers ourselves when they clearly have not been applied.
    if (/[a-z]/.test(key) && modifiers.shift !== modifiers.capsLock) {
      return key.toUpperCase();
    }
    if (modifiers.shift && SHIFTED[key]) return SHIFTED[key];
    return key;
  }
  const logical = logicalKey(domEventLike);
  if (logical.length !== 1) return null;
  if (modifiers.ctrl || modifiers.meta || modifiers.alt) return null;
  if (/[a-z]/.test(logical)) {
    const upper = modifiers.shift !== modifiers.capsLock;
    return upper ? logical.toUpperCase() : logical;
  }
  if (modifiers.shift && SHIFTED[logical]) return SHIFTED[logical];
  return logical;
}

export class EventQueue {
  constructor(capacity = 512) {
    this.capacity = Math.max(16, Math.trunc(capacity) || 512);
    this.items = [];
    this.dropped = 0;
    this.sequence = 0;
  }

  push(event) {
    const stamped = { ...event, seq: this.sequence };
    this.sequence += 1;
    if (this.items.length >= this.capacity) {
      // Drop the oldest mouse-move first; losing a key-up would wedge
      // modifier state, losing a move only costs one frame of cursor.
      const moveIndex = this.items.findIndex((e) => e.type === EVENT.MOUSE_MOVE);
      if (moveIndex >= 0) this.items.splice(moveIndex, 1);
      else this.items.shift();
      this.dropped += 1;
    }
    this.items.push(stamped);
    return stamped;
  }

  shift() {
    return this.items.shift() || null;
  }

  peek() {
    return this.items[0] || null;
  }

  drain(handler) {
    let count = 0;
    let event = this.shift();
    while (event) {
      handler(event);
      count += 1;
      event = this.shift();
    }
    return count;
  }

  drainType(type, handler) {
    const kept = [];
    let count = 0;
    for (const event of this.items) {
      if (event.type === type) {
        handler(event);
        count += 1;
      } else {
        kept.push(event);
      }
    }
    this.items = kept;
    return count;
  }

  get size() {
    return this.items.length;
  }

  clear() {
    this.items = [];
  }

  coalesceMoves() {
    let lastMove = null;
    const kept = [];
    for (const event of this.items) {
      if (event.type === EVENT.MOUSE_MOVE) {
        lastMove = event;
      } else {
        if (lastMove) {
          kept.push(lastMove);
          lastMove = null;
        }
        kept.push(event);
      }
    }
    if (lastMove) kept.push(lastMove);
    const removed = this.items.length - kept.length;
    this.items = kept;
    return removed;
  }
}

export class KeyboardState {
  constructor(options = {}) {
    this.pressed = new Set();
    this.modifiers = {
      shift: false, ctrl: false, alt: false, meta: false, capsLock: false,
    };
    this.repeatDelayMs = options.repeatDelayMs ?? 400;
    this.repeatIntervalMs = options.repeatIntervalMs ?? 40;
    this.heldSince = new Map();
    this.lastRepeatAt = new Map();
  }

  keyDown(logical, now = 0) {
    const already = this.pressed.has(logical);
    this.pressed.add(logical);
    if (!already) {
      this.heldSince.set(logical, now);
      this.lastRepeatAt.set(logical, now);
    }
    this.syncModifier(logical, true);
    return { logical, repeat: already };
  }

  keyUp(logical) {
    const was = this.pressed.delete(logical);
    this.heldSince.delete(logical);
    this.lastRepeatAt.delete(logical);
    this.syncModifier(logical, false);
    return was;
  }

  syncModifier(logical, down) {
    if (logical === 'shift') this.modifiers.shift = down;
    else if (logical === 'ctrl') this.modifiers.ctrl = down;
    else if (logical === 'alt') this.modifiers.alt = down;
    else if (logical === 'meta') this.modifiers.meta = down;
    else if (logical === 'capslock' && down) {
      this.modifiers.capsLock = !this.modifiers.capsLock;
    }
  }

  isDown(logical) {
    return this.pressed.has(logical);
  }

  anyDown(logicals) {
    return logicals.some((key) => this.pressed.has(key));
  }

  chordMatches(chord) {
    const parts = String(chord).toLowerCase().split('+').map((p) => p.trim());
    const key = parts[parts.length - 1];
    const mods = parts.slice(0, -1);
    if (!this.pressed.has(key)) return false;
    const want = {
      shift: mods.includes('shift'),
      ctrl: mods.includes('ctrl') || mods.includes('control'),
      alt: mods.includes('alt'),
      meta: mods.includes('meta') || mods.includes('cmd'),
    };
    return want.shift === this.modifiers.shift
      && want.ctrl === this.modifiers.ctrl
      && want.alt === this.modifiers.alt
      && want.meta === this.modifiers.meta;
  }

  // Keys that should emit a synthetic repeat event at time `now`.
  dueRepeats(now) {
    const due = [];
    for (const logical of this.pressed) {
      if (['shift', 'ctrl', 'alt', 'meta', 'capslock'].includes(logical)) continue;
      const since = this.heldSince.get(logical) ?? now;
      const last = this.lastRepeatAt.get(logical) ?? since;
      if (now - since < this.repeatDelayMs) continue;
      if (now - last < this.repeatIntervalMs) continue;
      this.lastRepeatAt.set(logical, now);
      due.push(logical);
    }
    return due;
  }

  releaseAll() {
    const released = [...this.pressed];
    this.pressed.clear();
    this.heldSince.clear();
    this.lastRepeatAt.clear();
    this.modifiers = {
      shift: false, ctrl: false, alt: false, meta: false, capsLock: this.modifiers.capsLock,
    };
    return released;
  }

  snapshot() {
    return {
      pressed: [...this.pressed],
      modifiers: { ...this.modifiers },
    };
  }
}

export class PointerState {
  constructor(width = 640, height = 480) {
    this.width = width;
    this.height = height;
    this.x = Math.floor(width / 2);
    this.y = Math.floor(height / 2);
    this.buttons = new Set();
    this.inside = false;
    this.lastMoveAt = 0;
    this.velocityX = 0;
    this.velocityY = 0;
    this.downAt = null;
    this.downX = 0;
    this.downY = 0;
  }

  move(x, y, now = 0) {
    const nx = clamp(Math.round(x), 0, this.width - 1);
    const ny = clamp(Math.round(y), 0, this.height - 1);
    const dt = Math.max(1, now - this.lastMoveAt);
    if (this.lastMoveAt > 0) {
      this.velocityX = ((nx - this.x) / dt) * 1000;
      this.velocityY = ((ny - this.y) / dt) * 1000;
    }
    const dx = nx - this.x;
    const dy = ny - this.y;
    this.x = nx;
    this.y = ny;
    this.inside = true;
    this.lastMoveAt = now;
    return { x: nx, y: ny, dx, dy };
  }

  buttonDown(button, now = 0) {
    this.buttons.add(button);
    if (this.buttons.size === 1) {
      this.downAt = now;
      this.downX = this.x;
      this.downY = this.y;
    }
  }

  buttonUp(button, now = 0) {
    const was = this.buttons.delete(button);
    const heldMs = this.downAt === null ? 0 : now - this.downAt;
    const dragDistance = distance(this.downX, this.downY, this.x, this.y);
    if (this.buttons.size === 0) this.downAt = null;
    return { was, heldMs, dragDistance, wasClick: dragDistance <= 4 && heldMs < 500 };
  }

  get isDown() {
    return this.buttons.size > 0;
  }

  get primaryDown() {
    return this.buttons.has(0);
  }

  leave() {
    this.inside = false;
    this.buttons.clear();
    this.downAt = null;
  }
}

// Touch tracking with gesture recognition. Points are keyed by the
// browser's touch identifier; gestures are derived from the primary
// (first) touch plus the two-finger pinch distance.
export class TouchTracker {
  constructor(options = {}) {
    this.points = new Map();
    this.tapMaxMs = options.tapMaxMs ?? 300;
    this.tapMaxDistance = options.tapMaxDistance ?? 12;
    this.longPressMs = options.longPressMs ?? 550;
    this.swipeMinDistance = options.swipeMinDistance ?? 48;
    this.swipeMaxMs = options.swipeMaxMs ?? 600;
    this.doubleTapMs = options.doubleTapMs ?? 350;
    this.lastTap = null;
    this.pinchStartDistance = null;
    this.pinchStartCenter = null;
    this.longPressFired = new Set();
  }

  get activeCount() {
    return this.points.size;
  }

  start(id, x, y, now = 0) {
    this.points.set(id, {
      id, x, y, startX: x, startY: y, startAt: now, lastX: x, lastY: y,
    });
    if (this.points.size === 2) {
      const [a, b] = [...this.points.values()];
      this.pinchStartDistance = distance(a.x, a.y, b.x, b.y);
      this.pinchStartCenter = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
    return { type: EVENT.TOUCH_START, id, x, y, touches: this.points.size };
  }

  move(id, x, y, now = 0) {
    const point = this.points.get(id);
    if (!point) return [];
    const events = [];
    const dx = x - point.lastX;
    const dy = y - point.lastY;
    point.x = x;
    point.y = y;
    point.lastX = x;
    point.lastY = y;
    events.push({ type: EVENT.TOUCH_MOVE, id, x, y, dx, dy, time: now });
    if (this.points.size === 2 && this.pinchStartDistance) {
      const [a, b] = [...this.points.values()];
      const current = distance(a.x, a.y, b.x, b.y);
      events.push({
        type: EVENT.PINCH,
        scale: current / this.pinchStartDistance,
        centerX: (a.x + b.x) / 2,
        centerY: (a.y + b.y) / 2,
        distance: current,
        time: now,
      });
    }
    return events;
  }

  // Called by the frame loop so long-press can fire while the finger
  // is still down, not only after it lifts.
  poll(now = 0) {
    const events = [];
    for (const point of this.points.values()) {
      if (this.longPressFired.has(point.id)) continue;
      const held = now - point.startAt;
      const moved = distance(point.startX, point.startY, point.x, point.y);
      if (held >= this.longPressMs && moved <= this.tapMaxDistance) {
        this.longPressFired.add(point.id);
        events.push({
          type: EVENT.LONG_PRESS, id: point.id,
          x: point.x, y: point.y, heldMs: held, time: now,
        });
      }
    }
    return events;
  }

  end(id, x, y, now = 0) {
    const point = this.points.get(id);
    if (!point) return [];
    this.points.delete(id);
    this.longPressFired.delete(id);
    if (this.points.size < 2) {
      this.pinchStartDistance = null;
      this.pinchStartCenter = null;
    }
    const events = [{ type: EVENT.TOUCH_END, id, x, y, time: now }];
    const heldMs = now - point.startAt;
    const travelled = distance(point.startX, point.startY, x, y);
    if (travelled >= this.swipeMinDistance && heldMs <= this.swipeMaxMs) {
      const dx = x - point.startX;
      const dy = y - point.startY;
      const direction = Math.abs(dx) > Math.abs(dy)
        ? (dx > 0 ? 'right' : 'left')
        : (dy > 0 ? 'down' : 'up');
      events.push({
        type: EVENT.SWIPE, direction, dx, dy,
        distance: travelled, velocity: travelled / Math.max(1, heldMs),
        startX: point.startX, startY: point.startY, x, y, time: now,
      });
    } else if (travelled <= this.tapMaxDistance && heldMs <= this.tapMaxMs) {
      const isDouble = this.lastTap !== null
        && now - this.lastTap.at <= this.doubleTapMs
        && distance(this.lastTap.x, this.lastTap.y, x, y) <= 32;
      events.push({
        type: isDouble ? EVENT.DOUBLE_TAP : EVENT.TAP,
        x, y, heldMs, time: now,
      });
      this.lastTap = isDouble ? null : { x, y, at: now };
    }
    return events;
  }

  cancel(id) {
    this.longPressFired.delete(id);
    return this.points.delete(id);
  }

  reset() {
    this.points.clear();
    this.longPressFired.clear();
    this.pinchStartDistance = null;
    this.lastTap = null;
  }
}

// Focus routing over a stack of windows. Windows register a hit-test
// rectangle and a handler; pointer events go to the topmost window
// under the point (raising it), keyboard events go to the focused
// window, and pointer capture lets a drag keep receiving moves even
// outside its rectangle.
export class FocusRouter {
  constructor() {
    this.windows = [];
    this.focusedId = null;
    this.captureId = null;
  }

  register(id, getRect, handler) {
    this.unregister(id);
    const entry = { id, getRect, handler };
    this.windows.push(entry);
    return entry;
  }

  unregister(id) {
    const before = this.windows.length;
    this.windows = this.windows.filter((w) => w.id !== id);
    if (this.focusedId === id) {
      const top = this.windows[this.windows.length - 1];
      this.focusedId = top ? top.id : null;
    }
    if (this.captureId === id) this.captureId = null;
    return this.windows.length !== before;
  }

  raise(id) {
    const index = this.windows.findIndex((w) => w.id === id);
    if (index < 0) return false;
    const [entry] = this.windows.splice(index, 1);
    this.windows.push(entry);
    return true;
  }

  focus(id) {
    const previous = this.focusedId;
    if (previous === id) return previous;
    this.focusedId = id;
    if (previous !== null) {
      const old = this.windows.find((w) => w.id === previous);
      if (old) old.handler({ type: EVENT.BLUR, id: previous });
    }
    if (id !== null) {
      this.raise(id);
      const next = this.windows.find((w) => w.id === id);
      if (next) next.handler({ type: EVENT.FOCUS, id });
    }
    return previous;
  }

  get focused() {
    return this.windows.find((w) => w.id === this.focusedId) || null;
  }

  windowAt(x, y) {
    for (let i = this.windows.length - 1; i >= 0; i -= 1) {
      const rect = this.windows[i].getRect();
      if (!rect) continue;
      if (x >= rect.x && y >= rect.y
        && x < rect.x + rect.width && y < rect.y + rect.height) {
        return this.windows[i];
      }
    }
    return null;
  }

  setCapture(id) {
    this.captureId = id;
  }

  releaseCapture() {
    const had = this.captureId;
    this.captureId = null;
    return had;
  }

  routePointer(event) {
    if (this.captureId !== null) {
      const target = this.windows.find((w) => w.id === this.captureId);
      if (target) {
        target.handler(event);
        if (event.type === EVENT.MOUSE_UP || event.type === EVENT.TOUCH_END) {
          this.releaseCapture();
        }
        return target.id;
      }
      this.captureId = null;
    }
    const target = this.windowAt(event.x, event.y);
    if (!target) return null;
    if (event.type === EVENT.MOUSE_DOWN || event.type === EVENT.TOUCH_START) {
      this.focus(target.id);
    }
    target.handler(event);
    return target.id;
  }

  routeKeyboard(event) {
    const target = this.focused;
    if (!target) return null;
    target.handler(event);
    return target.id;
  }

  cycleFocus(direction = 1) {
    if (this.windows.length === 0) return null;
    const index = this.windows.findIndex((w) => w.id === this.focusedId);
    const next = ((index + direction) % this.windows.length
      + this.windows.length) % this.windows.length;
    this.focus(this.windows[next].id);
    return this.focusedId;
  }

  order() {
    return this.windows.map((w) => w.id);
  }
}

// The combined input system the OS loop polls each frame.
export class InputSystem {
  constructor(options = {}) {
    this.width = options.width ?? 640;
    this.height = options.height ?? 480;
    this.queue = new EventQueue(options.queueCapacity ?? 512);
    this.keyboard = new KeyboardState(options);
    this.pointer = new PointerState(this.width, this.height);
    this.touch = new TouchTracker(options);
    this.router = new FocusRouter();
    this.now = options.now || (() => Date.now());
  }

  feedKeyDown(domEvent) {
    const now = domEvent.time ?? this.now();
    const logical = logicalKey(domEvent);
    const { repeat } = this.keyboard.keyDown(logical, now);
    const event = this.queue.push({
      type: EVENT.KEY_DOWN,
      key: logical,
      code: domEvent.code || '',
      repeat: repeat || domEvent.repeat === true,
      modifiers: { ...this.keyboard.modifiers },
      time: now,
    });
    const ch = printableChar(domEvent, this.keyboard.modifiers);
    if (ch !== null) {
      this.queue.push({ type: EVENT.TEXT, text: ch, time: now });
    }
    return event;
  }

  feedKeyUp(domEvent) {
    const now = domEvent.time ?? this.now();
    const logical = logicalKey(domEvent);
    this.keyboard.keyUp(logical);
    return this.queue.push({
      type: EVENT.KEY_UP,
      key: logical,
      code: domEvent.code || '',
      modifiers: { ...this.keyboard.modifiers },
      time: now,
    });
  }

  feedMouseMove(x, y, time) {
    const now = time ?? this.now();
    const moved = this.pointer.move(x, y, now);
    return this.queue.push({
      type: EVENT.MOUSE_MOVE,
      x: moved.x, y: moved.y, dx: moved.dx, dy: moved.dy,
      buttons: [...this.pointer.buttons],
      time: now,
    });
  }

  feedMouseDown(x, y, button = 0, time) {
    const now = time ?? this.now();
    this.pointer.move(x, y, now);
    this.pointer.buttonDown(button, now);
    return this.queue.push({
      type: EVENT.MOUSE_DOWN,
      x: this.pointer.x, y: this.pointer.y, button, time: now,
    });
  }

  feedMouseUp(x, y, button = 0, time) {
    const now = time ?? this.now();
    this.pointer.move(x, y, now);
    const result = this.pointer.buttonUp(button, now);
    return this.queue.push({
      type: EVENT.MOUSE_UP,
      x: this.pointer.x, y: this.pointer.y, button,
      heldMs: result.heldMs,
      wasClick: result.wasClick,
      dragDistance: result.dragDistance,
      time: now,
    });
  }

  feedWheel(x, y, deltaY, time) {
    const now = time ?? this.now();
    this.pointer.move(x, y, now);
    return this.queue.push({
      type: EVENT.MOUSE_WHEEL,
      x: this.pointer.x, y: this.pointer.y,
      deltaY: Math.trunc(deltaY) || 0,
      direction: deltaY > 0 ? 'down' : deltaY < 0 ? 'up' : 'none',
      time: now,
    });
  }

  feedTouchStart(id, x, y, time) {
    const now = time ?? this.now();
    const cx = clamp(Math.round(x), 0, this.width - 1);
    const cy = clamp(Math.round(y), 0, this.height - 1);
    const event = this.touch.start(id, cx, cy, now);
    this.pointer.move(cx, cy, now);
    return this.queue.push({ ...event, time: now });
  }

  feedTouchMove(id, x, y, time) {
    const now = time ?? this.now();
    const cx = clamp(Math.round(x), 0, this.width - 1);
    const cy = clamp(Math.round(y), 0, this.height - 1);
    const events = this.touch.move(id, cx, cy, now);
    this.pointer.move(cx, cy, now);
    return events.map((event) => this.queue.push(event));
  }

  feedTouchEnd(id, x, y, time) {
    const now = time ?? this.now();
    const cx = clamp(Math.round(x), 0, this.width - 1);
    const cy = clamp(Math.round(y), 0, this.height - 1);
    const events = this.touch.end(id, cx, cy, now);
    return events.map((event) => this.queue.push(event));
  }

  // Per-frame housekeeping: key repeats and long-press detection.
  poll(time) {
    const now = time ?? this.now();
    const generated = [];
    for (const logical of this.keyboard.dueRepeats(now)) {
      generated.push(this.queue.push({
        type: EVENT.KEY_DOWN,
        key: logical,
        repeat: true,
        synthetic: true,
        modifiers: { ...this.keyboard.modifiers },
        time: now,
      }));
      const ch = printableChar({ key: logical }, this.keyboard.modifiers);
      if (ch !== null && logical.length === 1) {
        generated.push(this.queue.push({
          type: EVENT.TEXT, text: ch, repeat: true, time: now,
        }));
      }
    }
    for (const event of this.touch.poll(now)) {
      generated.push(this.queue.push(event));
    }
    return generated;
  }

  blur() {
    const released = this.keyboard.releaseAll();
    this.pointer.leave();
    this.touch.reset();
    return released;
  }

  dispatchAll(handlers = {}) {
    return this.queue.drain((event) => {
      if (handlers[event.type]) handlers[event.type](event);
      else if (handlers.any) handlers.any(event);
    });
  }
}
