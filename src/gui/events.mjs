export const EventType = Object.freeze({
  MouseMove: 'mouseMove',
  MouseDown: 'mouseDown',
  MouseUp: 'mouseUp',
  MouseWheel: 'mouseWheel',
  Click: 'click',
  DoubleClick: 'doubleClick',
  KeyDown: 'keyDown',
  KeyUp: 'keyUp',
  TextInput: 'textInput',
  Focus: 'focus',
  Blur: 'blur',
  Resize: 'resize',
  Close: 'close',
  Minimize: 'minimize',
  Restore: 'restore',
  Maximize: 'maximize',
  Tick: 'tick',
  Custom: 'custom',
});
export const MouseButton = Object.freeze({ Left: 0, Middle: 1, Right: 2 });
export const Key = Object.freeze({
  Enter: 'Enter', Escape: 'Escape', Tab: 'Tab', Backspace: 'Backspace',
  Delete: 'Delete', Home: 'Home', End: 'End', PageUp: 'PageUp',
  PageDown: 'PageDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight',
  ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', Space: ' ',
  Shift: 'Shift', Control: 'Control', Alt: 'Alt',
});
let nextEventId = 1;
function baseEvent(type, fields) {
  return {
    id: nextEventId++,
    type,
    time: fields.time ?? Date.now(),
    handled: false,
    preventDefault() { this.handled = true; },
    ...fields,
  };
}
export function mouseEvent(type, x, y, options = {}) {
  return baseEvent(type, {
    x: Math.floor(x), y: Math.floor(y),
    button: options.button ?? MouseButton.Left,
    buttons: options.buttons ?? 0,
    deltaX: options.deltaX ?? 0,
    deltaY: options.deltaY ?? 0,
    shiftKey: !!options.shiftKey,
    ctrlKey: !!options.ctrlKey,
    altKey: !!options.altKey,
    time: options.time,
  });
}
export function mouseMove(x, y, options = {}) {
  return mouseEvent(EventType.MouseMove, x, y, options);
}
export function mouseDown(x, y, options = {}) {
  return mouseEvent(EventType.MouseDown, x, y, options);
}
export function mouseUp(x, y, options = {}) {
  return mouseEvent(EventType.MouseUp, x, y, options);
}
export function mouseWheel(x, y, deltaY, options = {}) {
  return mouseEvent(EventType.MouseWheel, x, y, { ...options, deltaY });
}
export function keyEvent(key, options = {}) {
  return baseEvent(options.up ? EventType.KeyUp : EventType.KeyDown, {
    key: String(key),
    code: options.code ?? String(key),
    shiftKey: !!options.shiftKey,
    ctrlKey: !!options.ctrlKey,
    altKey: !!options.altKey,
    metaKey: !!options.metaKey,
    repeat: !!options.repeat,
    time: options.time,
  });
}
export function keyDown(key, options = {}) {
  return keyEvent(key, options);
}
export function keyUp(key, options = {}) {
  return keyEvent(key, { ...options, up: true });
}
export function textInput(text, options = {}) {
  return baseEvent(EventType.TextInput, { text: String(text), time: options.time });
}
export function tickEvent(dtMs, options = {}) {
  return baseEvent(EventType.Tick, { dtMs, time: options.time });
}
export function customEvent(name, detail = {}, options = {}) {
  return baseEvent(EventType.Custom, { name, detail, time: options.time });
}
export function isMouseEvent(event) {
  return !!event && event.type.startsWith('mouse');
}
export function isKeyEvent(event) {
  return !!event && (event.type === EventType.KeyDown || event.type === EventType.KeyUp);
}
export function isPrintableKey(event) {
  return !!event && event.type === EventType.KeyDown &&
    event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey;
}
export function shortcutOf(event) {
  if (!isKeyEvent(event)) return '';
  const parts = [];
  if (event.ctrlKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey && event.key.length > 1) parts.push('Shift');
  parts.push(event.key.length === 1 ? event.key.toUpperCase() : event.key);
  return parts.join('+');
}
export class EventQueue {
  constructor(capacity = 1024) {
    this.capacity = Math.max(1, Math.floor(capacity));
    this.items = [];
    this.dropped = 0;
    this.enqueued = 0;
    this.dequeued = 0;
    this.listeners = new Map();
  }
  get size() { return this.items.length; }
  get isEmpty() { return this.items.length === 0; }
  push(event) {
    if (!event || typeof event.type !== 'string') {
      throw new TypeError('event must have a string type');
    }
    if (this.items.length >= this.capacity) {
      const moveIndex = this.items.findIndex((item) => item.type === EventType.MouseMove);
      if (moveIndex >= 0) this.items.splice(moveIndex, 1);
      else { this.dropped++; return false; }
    }
    this.items.push(event);
    this.enqueued++;
    return true;
  }
  pushMany(events) {
    let accepted = 0;
    for (const event of events) if (this.push(event)) accepted++;
    return accepted;
  }
  coalesceMouseMoves() {
    let removed = 0;
    for (let i = this.items.length - 2; i >= 0; i--) {
      if (this.items[i].type === EventType.MouseMove &&
          this.items[i + 1].type === EventType.MouseMove) {
        this.items.splice(i, 1);
        removed++;
      }
    }
    return removed;
  }
  poll() {
    const event = this.items.shift() ?? null;
    if (event) this.dequeued++;
    return event;
  }
  peek() { return this.items[0] ?? null; }
  drain(limit = Infinity) {
    const out = [];
    while (this.items.length && out.length < limit) out.push(this.poll());
    return out;
  }
  clear() {
    const count = this.items.length;
    this.items.length = 0;
    return count;
  }
  removeWhere(predicate) {
    const before = this.items.length;
    this.items = this.items.filter((event) => !predicate(event));
    return before - this.items.length;
  }
  on(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
    return () => this.off(type, listener);
  }
  off(type, listener) {
    return this.listeners.get(type)?.delete(listener) ?? false;
  }
  emit(event) {
    let called = 0;
    for (const type of [event.type, '*']) {
      for (const listener of [...(this.listeners.get(type) ?? [])]) {
        listener(event);
        called++;
        if (event.handled) return called;
      }
    }
    return called;
  }
  pump(handler, limit = Infinity) {
    let processed = 0;
    while (this.items.length && processed < limit) {
      const event = this.poll();
      handler(event);
      this.emit(event);
      processed++;
    }
    return processed;
  }
  stats() {
    return {
      size: this.size,
      capacity: this.capacity,
      enqueued: this.enqueued,
      dequeued: this.dequeued,
      dropped: this.dropped,
    };
  }
}
export class DoubleClickTracker {
  constructor(thresholdMs = 400, radius = 4) {
    this.thresholdMs = thresholdMs;
    this.radius = radius;
    this.last = null;
  }
  register(x, y, time = Date.now(), button = MouseButton.Left) {
    const previous = this.last;
    this.last = { x, y, time, button };
    if (!previous || previous.button !== button) return false;
    const dt = time - previous.time;
    const distance = Math.hypot(x - previous.x, y - previous.y);
    const isDouble = dt >= 0 && dt <= this.thresholdMs && distance <= this.radius;
    if (isDouble) this.last = null;
    return isDouble;
  }
  reset() { this.last = null; }
}
export class KeyState {
  constructor() {
    this.down = new Set();
  }
  press(key) { this.down.add(String(key)); }
  release(key) { this.down.delete(String(key)); }
  isDown(key) { return this.down.has(String(key)); }
  get shift() { return this.isDown(Key.Shift); }
  get control() { return this.isDown(Key.Control); }
  get alt() { return this.isDown(Key.Alt); }
  clear() { this.down.clear(); }
  apply(event) {
    if (event.type === EventType.KeyDown) this.press(event.key);
    if (event.type === EventType.KeyUp) this.release(event.key);
  }
}
