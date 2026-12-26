import { Point, clamp } from "./geometry.mjs";
import { VelocityTracker } from "./animation.mjs";
export const PointerButton = Object.freeze({
  NONE: 0,
  LEFT: 1,
  MIDDLE: 2,
  RIGHT: 3,
  BACK: 4,
  FORWARD: 5,
});
export const Modifiers = Object.freeze({
  SHIFT: 1,
  CONTROL: 2,
  ALT: 4,
  SUPER: 8,
  CAPS_LOCK: 16,
  NUM_LOCK: 32,
});
export function modifierNames(mask) {
  const names = [];
  if (mask & Modifiers.SHIFT) names.push("shift");
  if (mask & Modifiers.CONTROL) names.push("control");
  if (mask & Modifiers.ALT) names.push("alt");
  if (mask & Modifiers.SUPER) names.push("super");
  if (mask & Modifiers.CAPS_LOCK) names.push("caps");
  if (mask & Modifiers.NUM_LOCK) names.push("num");
  return names;
}
export function parseModifiers(names) {
  let mask = 0;
  for (const raw of names) {
    const name = String(raw).toLowerCase();
    if (name === "shift") mask |= Modifiers.SHIFT;
    else if (name === "control" || name === "ctrl") mask |= Modifiers.CONTROL;
    else if (name === "alt") mask |= Modifiers.ALT;
    else if (name === "super" || name === "meta" || name === "win") mask |= Modifiers.SUPER;
    else if (name === "caps") mask |= Modifiers.CAPS_LOCK;
    else if (name === "num") mask |= Modifiers.NUM_LOCK;
    else throw new RangeError(`unknown modifier ${raw}`);
  }
  return mask;
}
export const KEYSYMS = Object.freeze({
  Escape: 0xff1b,
  Return: 0xff0d,
  KP_Enter: 0xff8d,
  Tab: 0xff09,
  BackSpace: 0xff08,
  Delete: 0xffff,
  Insert: 0xff63,
  Home: 0xff50,
  End: 0xff57,
  Page_Up: 0xff55,
  Page_Down: 0xff56,
  Left: 0xff51,
  Up: 0xff52,
  Right: 0xff53,
  Down: 0xff54,
  Shift_L: 0xffe1,
  Shift_R: 0xffe2,
  Control_L: 0xffe3,
  Control_R: 0xffe4,
  Alt_L: 0xffe9,
  Alt_R: 0xffea,
  Super_L: 0xffeb,
  Super_R: 0xffec,
  Caps_Lock: 0xffe5,
  Num_Lock: 0xff7f,
  space: 0x20,
  F1: 0xffbe,
  F2: 0xffbf,
  F3: 0xffc0,
  F4: 0xffc1,
  F5: 0xffc2,
  F6: 0xffc3,
  F7: 0xffc4,
  F8: 0xffc5,
  F9: 0xffc6,
  F10: 0xffc7,
  F11: 0xffc8,
  F12: 0xffc9,
});
export function keysymForKey(key) {
  if (KEYSYMS[key] !== undefined) return KEYSYMS[key];
  if (key.length === 1) return key.codePointAt(0);
  return 0;
}
export function isModifierKey(key) {
  return [
    "Shift_L", "Shift_R", "Control_L", "Control_R", "Alt_L", "Alt_R",
    "Super_L", "Super_R", "Caps_Lock", "Num_Lock",
    "Shift", "Control", "Alt", "Meta",
  ].includes(key);
}
export function modifierBitForKey(key) {
  if (key.startsWith("Shift")) return Modifiers.SHIFT;
  if (key.startsWith("Control")) return Modifiers.CONTROL;
  if (key.startsWith("Alt")) return Modifiers.ALT;
  if (key.startsWith("Super") || key === "Meta") return Modifiers.SUPER;
  if (key === "Caps_Lock") return Modifiers.CAPS_LOCK;
  if (key === "Num_Lock") return Modifiers.NUM_LOCK;
  return 0;
}
export class KeyBinding {
  constructor(combo, action) {
    const parts = String(combo).split("+").map((part) => part.trim()).filter(Boolean);
    if (parts.length === 0) throw new RangeError("empty key binding");
    this.key = parts[parts.length - 1];
    this.modifiers = parseModifiers(parts.slice(0, -1));
    this.action = action;
    this.combo = combo;
  }
  matches(event) {
    const keyMatches = event.key === this.key
      || event.key?.toLowerCase() === this.key.toLowerCase();
    if (!keyMatches) return false;
    const relevant = Modifiers.SHIFT | Modifiers.CONTROL | Modifiers.ALT | Modifiers.SUPER;
    return (event.modifiers & relevant) === (this.modifiers & relevant);
  }
  toString() {
    const mods = modifierNames(this.modifiers);
    return [...mods, this.key].join("+");
  }
}
export class Seat {
  constructor(name = "seat0") {
    this.name = name;
    this.pointer = new Point(0, 0);
    this.pointerFocus = null;
    this.keyboardFocus = null;
    this.buttonsDown = new Set();
    this.keysDown = new Map();
    this.modifiers = 0;
    this.pointerGrab = null;
    this.keyboardGrab = null;
    this.cursor = "default";
    this.cursorSurface = null;
    this.velocity = new VelocityTracker();
    this.lastClick = null;
    this.clickCount = 0;
    this.serial = 0;
    this.listeners = new Map();
  }
  nextSerial() {
    return ++this.serial;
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
  emit(event, payload) {
    const list = this.listeners.get(event) ?? [];
    for (const listener of [...list]) listener(payload);
    return list.length;
  }
  setPointerFocus(target, localX = 0, localY = 0) {
    if (this.pointerFocus === target) return false;
    const previous = this.pointerFocus;
    this.pointerFocus = target;
    if (previous) this.emit("pointer-leave", { target: previous, serial: this.nextSerial() });
    if (target) {
      this.emit("pointer-enter", {
        target, localX, localY, serial: this.nextSerial(),
      });
    }
    return true;
  }
  setKeyboardFocus(target) {
    if (this.keyboardFocus === target) return false;
    const previous = this.keyboardFocus;
    this.keyboardFocus = target;
    this.keysDown.clear();
    if (previous) this.emit("keyboard-leave", { target: previous, serial: this.nextSerial() });
    if (target) this.emit("keyboard-enter", { target, serial: this.nextSerial() });
    return true;
  }
  startPointerGrab(grab) {
    this.pointerGrab = grab;
    if (grab.onStart) grab.onStart(this);
    this.emit("pointer-grab-start", { grab });
    return grab;
  }
  endPointerGrab(reason = "released") {
    if (!this.pointerGrab) return false;
    const grab = this.pointerGrab;
    this.pointerGrab = null;
    if (grab.onEnd) grab.onEnd(this, reason);
    this.emit("pointer-grab-end", { grab, reason });
    return true;
  }
  startKeyboardGrab(grab) {
    this.keyboardGrab = grab;
    if (grab.onStart) grab.onStart(this);
    return grab;
  }
  endKeyboardGrab(reason = "released") {
    if (!this.keyboardGrab) return false;
    const grab = this.keyboardGrab;
    this.keyboardGrab = null;
    if (grab.onEnd) grab.onEnd(this, reason);
    return true;
  }
  pointerMotion(x, y, timeMs = 0, hit = null) {
    const previous = this.pointer.clone();
    this.pointer = new Point(x, y);
    this.velocity.add(x, y, timeMs);
    const event = {
      type: "pointer-motion",
      x,
      y,
      dx: x - previous.x,
      dy: y - previous.y,
      timeMs,
      serial: this.nextSerial(),
      target: hit?.target ?? this.pointerFocus,
      localX: hit?.localX ?? null,
      localY: hit?.localY ?? null,
      zone: hit?.zone ?? null,
      window: hit?.window ?? null,
      buttons: [...this.buttonsDown],
      modifiers: this.modifiers,
    };
    if (this.pointerGrab) {
      if (this.pointerGrab.onMotion) this.pointerGrab.onMotion(event, this);
      this.emit("pointer-motion", event);
      return event;
    }
    if (hit) this.setPointerFocus(hit.target ?? null, hit.localX, hit.localY);
    if (hit?.cursor) this.cursor = hit.cursor;
    this.emit("pointer-motion", event);
    return event;
  }
  pointerButton(button, pressed, timeMs = 0, hit = null) {
    if (pressed) this.buttonsDown.add(button);
    else this.buttonsDown.delete(button);
    let clickCount = 0;
    if (pressed) {
      const last = this.lastClick;
      const near = last
        && Math.hypot(this.pointer.x - last.x, this.pointer.y - last.y) <= 6
        && timeMs - last.timeMs <= 400
        && last.button === button;
      this.clickCount = near ? this.clickCount + 1 : 1;
      clickCount = this.clickCount;
      this.lastClick = { x: this.pointer.x, y: this.pointer.y, timeMs, button };
    }
    const event = {
      type: pressed ? "pointer-button-press" : "pointer-button-release",
      button,
      pressed,
      x: this.pointer.x,
      y: this.pointer.y,
      timeMs,
      serial: this.nextSerial(),
      target: hit?.target ?? this.pointerFocus,
      localX: hit?.localX ?? null,
      localY: hit?.localY ?? null,
      zone: hit?.zone ?? null,
      window: hit?.window ?? null,
      clickCount,
      modifiers: this.modifiers,
    };
    if (this.pointerGrab) {
      if (this.pointerGrab.onButton) this.pointerGrab.onButton(event, this);
      this.emit(event.type, event);
      return event;
    }
    this.emit(event.type, event);
    return event;
  }
  pointerAxis(deltaX, deltaY, timeMs = 0, source = "wheel") {
    const event = {
      type: "pointer-axis",
      deltaX,
      deltaY,
      x: this.pointer.x,
      y: this.pointer.y,
      timeMs,
      source,
      serial: this.nextSerial(),
      target: this.pointerFocus,
      modifiers: this.modifiers,
    };
    if (this.pointerGrab?.onAxis) this.pointerGrab.onAxis(event, this);
    this.emit("pointer-axis", event);
    return event;
  }
  keyEvent(key, pressed, timeMs = 0, options = {}) {
    const bit = modifierBitForKey(key);
    if (bit && key !== "Caps_Lock" && key !== "Num_Lock") {
      if (pressed) this.modifiers |= bit;
      else this.modifiers &= ~bit;
    }
    if ((key === "Caps_Lock" || key === "Num_Lock") && pressed) {
      this.modifiers ^= bit;
    }
    if (pressed) this.keysDown.set(key, timeMs);
    else this.keysDown.delete(key);
    const event = {
      type: pressed ? "key-press" : "key-release",
      key,
      keysym: options.keysym ?? keysymForKey(key),
      code: options.code ?? null,
      text: options.text ?? (key.length === 1 ? key : ""),
      pressed,
      repeat: options.repeat ?? false,
      timeMs,
      serial: this.nextSerial(),
      target: this.keyboardFocus,
      modifiers: this.modifiers,
    };
    if (this.keyboardGrab) {
      if (this.keyboardGrab.onKey) {
        const consumed = this.keyboardGrab.onKey(event, this);
        event.consumedByGrab = consumed === true;
      }
    }
    this.emit(event.type, event);
    return event;
  }
  typeText(text, timeMs = 0) {
    const events = [];
    let time = timeMs;
    for (const char of String(text)) {
      events.push(this.keyEvent(char, true, time, { text: char }));
      events.push(this.keyEvent(char, false, time + 1, { text: char }));
      time += 2;
    }
    return events;
  }
  releaseAll(timeMs = 0) {
    for (const button of [...this.buttonsDown]) this.pointerButton(button, false, timeMs);
    for (const key of [...this.keysDown.keys()]) this.keyEvent(key, false, timeMs);
    this.endPointerGrab("release-all");
    this.endKeyboardGrab("release-all");
  }
  state() {
    return {
      name: this.name,
      pointer: this.pointer.toJSON(),
      buttons: [...this.buttonsDown],
      keys: [...this.keysDown.keys()],
      modifiers: modifierNames(this.modifiers),
      cursor: this.cursor,
      grabbed: Boolean(this.pointerGrab || this.keyboardGrab),
    };
  }
}
export class DragGrab {
  constructor(window, startPointer, startRect, workArea) {
    this.kind = "move";
    this.window = window;
    this.startPointer = { ...startPointer };
    this.startRect = startRect.clone ? startRect.clone() : { ...startRect };
    this.workArea = workArea;
    this.moved = false;
  }
  onMotion(event) {
    const dx = event.x - this.startPointer.x;
    const dy = event.y - this.startPointer.y;
    if (Math.abs(dx) + Math.abs(dy) > 2) this.moved = true;
    this.window.applyDrag(
      this.startRect,
      this.startPointer,
      { x: event.x, y: event.y },
      this.workArea,
    );
  }
  onButton(event, seat) {
    if (!event.pressed && event.button === PointerButton.LEFT) seat.endPointerGrab("drag-done");
  }
}
export class ResizeGrab {
  constructor(window, zone, startPointer, startRect) {
    this.kind = "resize";
    this.window = window;
    this.zone = zone;
    this.startPointer = { ...startPointer };
    this.startRect = startRect.clone ? startRect.clone() : { ...startRect };
    this.moved = false;
  }
  onMotion(event) {
    this.moved = true;
    this.window.applyResize(
      this.zone,
      this.startRect,
      this.startPointer,
      { x: event.x, y: event.y },
    );
  }
  onButton(event, seat) {
    if (!event.pressed && event.button === PointerButton.LEFT) seat.endPointerGrab("resize-done");
  }
}
export class GestureRecognizer {
  constructor(options = {}) {
    this.swipeThreshold = options.swipeThreshold ?? 60;
    this.pinchThreshold = options.pinchThreshold ?? 0.15;
    this.touches = new Map();
    this.startDistance = 0;
    this.startCenter = null;
    this.listeners = [];
  }
  onGesture(listener) {
    this.listeners.push(listener);
    return listener;
  }
  emit(gesture) {
    for (const listener of this.listeners) listener(gesture);
    return gesture;
  }
  touchDown(id, x, y, timeMs = 0) {
    this.touches.set(id, { x, y, startX: x, startY: y, timeMs });
    if (this.touches.size === 2) {
      const [a, b] = [...this.touches.values()];
      this.startDistance = Math.hypot(a.x - b.x, a.y - b.y);
      this.startCenter = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
    return this.touches.size;
  }
  touchMove(id, x, y) {
    const touch = this.touches.get(id);
    if (!touch) return null;
    touch.x = x;
    touch.y = y;
    if (this.touches.size === 2 && this.startDistance > 0) {
      const [a, b] = [...this.touches.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const scale = distance / this.startDistance;
      if (Math.abs(scale - 1) >= this.pinchThreshold) {
        return this.emit({ type: "pinch", scale, center: this.startCenter });
      }
    }
    return null;
  }
  touchUp(id, x, y, timeMs = 0) {
    const touch = this.touches.get(id);
    if (!touch) return null;
    this.touches.delete(id);
    const dx = x - touch.startX;
    const dy = y - touch.startY;
    const duration = Math.max(1, timeMs - touch.timeMs);
    if (Math.abs(dx) >= this.swipeThreshold && Math.abs(dx) > Math.abs(dy)) {
      return this.emit({
        type: "swipe",
        direction: dx > 0 ? "right" : "left",
        fingers: 1,
        dx,
        dy,
        velocity: dx / (duration / 1000),
      });
    }
    if (Math.abs(dy) >= this.swipeThreshold && Math.abs(dy) > Math.abs(dx)) {
      return this.emit({
        type: "swipe",
        direction: dy > 0 ? "down" : "up",
        fingers: 1,
        dx,
        dy,
        velocity: dy / (duration / 1000),
      });
    }
    if (duration < 300 && Math.hypot(dx, dy) < 12) {
      return this.emit({ type: "tap", x, y, fingers: 1 });
    }
    if (duration >= 500 && Math.hypot(dx, dy) < 12) {
      return this.emit({ type: "long-press", x, y, fingers: 1 });
    }
    return null;
  }
  reset() {
    this.touches.clear();
    this.startDistance = 0;
    this.startCenter = null;
  }
}
export function normalizeScroll(delta, mode = "pixel", lineHeight = 16, pageHeight = 600) {
  if (mode === "line") return delta * lineHeight;
  if (mode === "page") return delta * pageHeight;
  return delta;
}
export function applyPointerAcceleration(dx, dy, profile = "adaptive") {
  const speed = Math.hypot(dx, dy);
  let factor = 1;
  if (profile === "flat") factor = 1;
  else if (profile === "adaptive") factor = 1 + clamp(speed / 40, 0, 1.5);
  else if (profile === "custom") factor = 1 + clamp(speed / 20, 0, 2.5);
  else throw new RangeError(`bad accel profile ${profile}`);
  return { dx: dx * factor, dy: dy * factor, factor };
}
