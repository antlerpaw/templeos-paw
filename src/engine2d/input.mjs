import { Vec2, clamp } from "./math.mjs";
export class InputAction {
  constructor(name, bindings = []) {
    this.name = name;
    this.bindings = [...bindings];
    this.pressed = false;
    this.justPressed = false;
    this.justReleased = false;
    this.value = 0;
    this.heldTime = 0;
    this.bufferedAt = -Infinity;
  }
}
export class InputManager {
  constructor(options = {}) {
    this.actions = new Map();
    this.keyState = new Map();
    this.keyJustPressed = new Set();
    this.keyJustReleased = new Set();
    this.mouse = new Vec2(0, 0);
    this.mouseDelta = new Vec2(0, 0);
    this.mouseButtons = new Map();
    this.mouseJustPressed = new Set();
    this.mouseJustReleased = new Set();
    this.wheel = 0;
    this.touches = new Map();
    this.gamepadAxes = [];
    this.gamepadButtons = [];
    this.time = 0;
    this.bufferWindow = options.bufferWindow ?? 0.15;
    this.axisBindings = new Map();
    this.contexts = new Map();
    this.activeContext = options.context ?? "game";
    this.rebinding = null;
    this.recordedEvents = [];
    this.recording = false;
  }
  defineAction(name, bindings = []) {
    if (this.actions.has(name)) throw new Error(`duplicate input action: ${name}`);
    const action = new InputAction(name, bindings);
    this.actions.set(name, action);
    return action;
  }
  ensureAction(name) {
    if (!this.actions.has(name)) this.defineAction(name, []);
    return this.actions.get(name);
  }
  bind(actionName, binding) {
    const action = this.ensureAction(actionName);
    if (!action.bindings.includes(binding)) action.bindings.push(binding);
    return action;
  }
  unbind(actionName, binding) {
    const action = this.actions.get(actionName);
    if (!action) return false;
    const before = action.bindings.length;
    action.bindings = action.bindings.filter((b) => b !== binding);
    return action.bindings.length !== before;
  }
  clearBindings(actionName) {
    const action = this.actions.get(actionName);
    if (action) action.bindings = [];
  }
  bindingsFor(actionName) {
    return [...(this.actions.get(actionName)?.bindings ?? [])];
  }
  actionsForBinding(binding) {
    const out = [];
    for (const action of this.actions.values()) {
      if (action.bindings.includes(binding)) out.push(action.name);
    }
    return out;
  }
  defineAxis(name, negativeAction, positiveAction) {
    this.axisBindings.set(name, { negative: negativeAction, positive: positiveAction });
  }
  defineContext(name, actionNames) {
    this.contexts.set(name, new Set(actionNames));
  }
  setContext(name) {
    this.activeContext = name;
  }
  isActionEnabled(name) {
    const set = this.contexts.get(this.activeContext);
    if (!set) return true;
    return set.has(name);
  }
  keyDown(code) {
    if (this.rebinding) {
      const actionName = this.rebinding;
      this.rebinding = null;
      this.clearBindings(actionName);
      this.bind(actionName, `key:${code}`);
      return;
    }
    if (!this.keyState.get(code)) this.keyJustPressed.add(code);
    this.keyState.set(code, true);
    if (this.recording) this.recordedEvents.push({ time: this.time, kind: "keyDown", code });
  }
  keyUp(code) {
    if (this.keyState.get(code)) this.keyJustReleased.add(code);
    this.keyState.set(code, false);
    if (this.recording) this.recordedEvents.push({ time: this.time, kind: "keyUp", code });
  }
  isKeyDown(code) { return this.keyState.get(code) === true; }
  wasKeyPressed(code) { return this.keyJustPressed.has(code); }
  wasKeyReleased(code) { return this.keyJustReleased.has(code); }
  mouseMove(x, y) {
    this.mouseDelta = new Vec2(x - this.mouse.x, y - this.mouse.y);
    this.mouse = new Vec2(x, y);
    if (this.recording) this.recordedEvents.push({ time: this.time, kind: "mouseMove", x, y });
  }
  mouseDown(button) {
    if (!this.mouseButtons.get(button)) this.mouseJustPressed.add(button);
    this.mouseButtons.set(button, true);
    if (this.recording) this.recordedEvents.push({ time: this.time, kind: "mouseDown", button });
  }
  mouseUp(button) {
    if (this.mouseButtons.get(button)) this.mouseJustReleased.add(button);
    this.mouseButtons.set(button, false);
    if (this.recording) this.recordedEvents.push({ time: this.time, kind: "mouseUp", button });
  }
  isMouseDown(button) { return this.mouseButtons.get(button) === true; }
  wasMousePressed(button) { return this.mouseJustPressed.has(button); }
  addWheel(delta) { this.wheel += delta; }
  touchStart(id, x, y) {
    this.touches.set(id, { id, x, y, startX: x, startY: y, startTime: this.time });
  }
  touchMove(id, x, y) {
    const touch = this.touches.get(id);
    if (touch) { touch.x = x; touch.y = y; }
  }
  touchEnd(id) {
    const touch = this.touches.get(id);
    this.touches.delete(id);
    if (!touch) return null;
    const dx = touch.x - touch.startX;
    const dy = touch.y - touch.startY;
    const dist = Math.hypot(dx, dy);
    const duration = this.time - touch.startTime;
    let gesture = "tap";
    if (dist > 48) {
      if (Math.abs(dx) > Math.abs(dy)) gesture = dx > 0 ? "swipeRight" : "swipeLeft";
      else gesture = dy > 0 ? "swipeDown" : "swipeUp";
    } else if (duration > 0.5) {
      gesture = "longPress";
    }
    return { ...touch, dx, dy, dist, duration, gesture };
  }
  setGamepad(axes, buttons) {
    this.gamepadAxes = [...axes];
    this.gamepadButtons = [...buttons];
  }
  gamepadAxis(index, deadzone = 0.15) {
    const value = this.gamepadAxes[index] ?? 0;
    if (Math.abs(value) < deadzone) return 0;
    return clamp((Math.abs(value) - deadzone) / (1 - deadzone), 0, 1) * Math.sign(value);
  }
  isGamepadButtonDown(index) {
    return (this.gamepadButtons[index] ?? 0) > 0.5;
  }
  bindingValue(binding) {
    if (binding.startsWith("key:")) return this.isKeyDown(binding.slice(4)) ? 1 : 0;
    if (binding.startsWith("mouse:")) return this.isMouseDown(Number(binding.slice(6))) ? 1 : 0;
    if (binding.startsWith("padButton:")) return this.isGamepadButtonDown(Number(binding.slice(10))) ? 1 : 0;
    if (binding.startsWith("padAxis+:")) return Math.max(0, this.gamepadAxis(Number(binding.slice(9))));
    if (binding.startsWith("padAxis-:")) return Math.max(0, -this.gamepadAxis(Number(binding.slice(9))));
    if (binding.startsWith("touch:")) return this.touches.size > 0 ? 1 : 0;
    return 0;
  }
  bindingJustPressed(binding) {
    if (binding.startsWith("key:")) return this.wasKeyPressed(binding.slice(4));
    if (binding.startsWith("mouse:")) return this.wasMousePressed(Number(binding.slice(6)));
    return false;
  }
  bindingJustReleased(binding) {
    if (binding.startsWith("key:")) return this.wasKeyReleased(binding.slice(4));
    if (binding.startsWith("mouse:")) return this.mouseJustReleased.has(Number(binding.slice(6)));
    return false;
  }
  update(dt) {
    this.time += dt;
    for (const action of this.actions.values()) {
      const enabled = this.isActionEnabled(action.name);
      let value = 0;
      let justPressed = false;
      let justReleased = false;
      if (enabled) {
        for (const binding of action.bindings) {
          value = Math.max(value, this.bindingValue(binding));
          if (this.bindingJustPressed(binding)) justPressed = true;
          if (this.bindingJustReleased(binding)) justReleased = true;
        }
      }
      action.justPressed = justPressed && value > 0;
      action.justReleased = justReleased;
      action.pressed = value > 0;
      action.value = value;
      if (action.pressed) action.heldTime += dt;
      else action.heldTime = 0;
      if (action.justPressed) action.bufferedAt = this.time;
    }
    this.keyJustPressed.clear();
    this.keyJustReleased.clear();
    this.mouseJustPressed.clear();
    this.mouseJustReleased.clear();
    this.mouseDelta = new Vec2(0, 0);
    this.wheel = 0;
  }
  isPressed(name) { return this.actions.get(name)?.pressed ?? false; }
  justPressed(name) { return this.actions.get(name)?.justPressed ?? false; }
  justReleased(name) { return this.actions.get(name)?.justReleased ?? false; }
  actionValue(name) { return this.actions.get(name)?.value ?? 0; }
  heldTime(name) { return this.actions.get(name)?.heldTime ?? 0; }
  consumeBuffered(name) {
    const action = this.actions.get(name);
    if (!action) return false;
    if (this.time - action.bufferedAt <= this.bufferWindow) {
      action.bufferedAt = -Infinity;
      return true;
    }
    return false;
  }
  axis(name) {
    const binding = this.axisBindings.get(name);
    if (!binding) throw new Error(`unknown input axis: ${name}`);
    return clamp(this.actionValue(binding.positive) - this.actionValue(binding.negative), -1, 1);
  }
  vector(negativeX, positiveX, negativeY, positiveY) {
    const v = new Vec2(
      this.actionValue(positiveX) - this.actionValue(negativeX),
      this.actionValue(positiveY) - this.actionValue(negativeY),
    );
    if (v.length() > 1) return v.normalized();
    return v;
  }
  startRebind(actionName) {
    this.ensureAction(actionName);
    this.rebinding = actionName;
  }
  cancelRebind() { this.rebinding = null; }
  startRecording() {
    this.recording = true;
    this.recordedEvents = [];
  }
  stopRecording() {
    this.recording = false;
    return [...this.recordedEvents];
  }
  replay(events, upToTime = Infinity) {
    let applied = 0;
    for (const event of events) {
      if (event.time > upToTime) continue;
      if (event.kind === "keyDown") this.keyDown(event.code);
      else if (event.kind === "keyUp") this.keyUp(event.code);
      else if (event.kind === "mouseMove") this.mouseMove(event.x, event.y);
      else if (event.kind === "mouseDown") this.mouseDown(event.button);
      else if (event.kind === "mouseUp") this.mouseUp(event.button);
      applied += 1;
    }
    return applied;
  }
  serializeBindings() {
    const out = {};
    for (const action of this.actions.values()) out[action.name] = [...action.bindings];
    return out;
  }
  loadBindings(data) {
    for (const [name, bindings] of Object.entries(data)) {
      const action = this.ensureAction(name);
      action.bindings = [...bindings];
    }
  }
  reset() {
    this.keyState.clear();
    this.keyJustPressed.clear();
    this.keyJustReleased.clear();
    this.mouseButtons.clear();
    this.mouseJustPressed.clear();
    this.mouseJustReleased.clear();
    this.touches.clear();
    for (const action of this.actions.values()) {
      action.pressed = false;
      action.justPressed = false;
      action.justReleased = false;
      action.value = 0;
      action.heldTime = 0;
    }
  }
}
export function defaultPlatformerBindings(input) {
  input.defineAction("left", ["key:ArrowLeft", "key:KeyA", "padAxis-:0"]);
  input.defineAction("right", ["key:ArrowRight", "key:KeyD", "padAxis+:0"]);
  input.defineAction("up", ["key:ArrowUp", "key:KeyW", "padAxis-:1"]);
  input.defineAction("down", ["key:ArrowDown", "key:KeyS", "padAxis+:1"]);
  input.defineAction("jump", ["key:Space", "key:KeyZ", "padButton:0"]);
  input.defineAction("attack", ["key:KeyX", "mouse:0", "padButton:2"]);
  input.defineAction("dash", ["key:ShiftLeft", "key:KeyC", "padButton:1"]);
  input.defineAction("pause", ["key:Escape", "key:KeyP", "padButton:9"]);
  input.defineAction("confirm", ["key:Enter", "key:Space", "padButton:0"]);
  input.defineAction("cancel", ["key:Escape", "key:Backspace", "padButton:1"]);
  input.defineAxis("horizontal", "left", "right");
  input.defineAxis("vertical", "up", "down");
  return input;
}
export class VirtualJoystick {
  constructor(center, radius) {
    this.center = center.clone();
    this.radius = radius;
    this.knob = center.clone();
    this.active = false;
    this.touchId = null;
  }
  start(id, point) {
    this.touchId = id;
    this.active = true;
    this.move(point);
  }
  move(point) {
    if (!this.active) return;
    const delta = point.sub(this.center);
    const clamped = delta.clampLength(this.radius);
    this.knob = this.center.add(clamped);
  }
  end() {
    this.active = false;
    this.touchId = null;
    this.knob = this.center.clone();
  }
  value(deadzone = 0.12) {
    if (!this.active) return Vec2.zero();
    const v = this.knob.sub(this.center).scale(1 / this.radius);
    if (v.length() < deadzone) return Vec2.zero();
    return v;
  }
}
