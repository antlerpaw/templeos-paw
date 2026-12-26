import { EventBus } from "./ecs.mjs";
export class StateMachine {
  constructor(options = {}) {
    this.states = new Map();
    this.current = null;
    this.previous = null;
    this.timeInState = 0;
    this.context = options.context ?? {};
    this.events = new EventBus();
    this.history = [];
    this.maxHistory = options.maxHistory ?? 32;
    this.transitions = [];
  }
  addState(name, handlers = {}) {
    if (this.states.has(name)) throw new Error(`duplicate state: ${name}`);
    this.states.set(name, {
      name,
      enter: handlers.enter ?? null,
      exit: handlers.exit ?? null,
      update: handlers.update ?? null,
      fixedUpdate: handlers.fixedUpdate ?? null,
      canEnter: handlers.canEnter ?? null,
      canExit: handlers.canExit ?? null,
    });
    return this;
  }
  addTransition(from, to, condition, options = {}) {
    if (!this.states.has(from)) throw new Error(`unknown from state: ${from}`);
    if (!this.states.has(to)) throw new Error(`unknown to state: ${to}`);
    this.transitions.push({ from, to, condition, priority: options.priority ?? 0 });
    this.transitions.sort((a, b) => b.priority - a.priority);
    return this;
  }
  canTransitionTo(name, payload) {
    const target = this.states.get(name);
    if (!target) return false;
    if (this.current) {
      const current = this.states.get(this.current);
      if (current.canExit && !current.canExit(this.context, name, payload)) return false;
    }
    if (target.canEnter && !target.canEnter(this.context, this.current, payload)) return false;
    return true;
  }
  transitionTo(name, payload = null, options = {}) {
    if (!this.states.has(name)) throw new Error(`unknown state: ${name}`);
    if (this.current === name && !options.force) return false;
    if (!options.force && !this.canTransitionTo(name, payload)) return false;
    const from = this.current;
    if (from) {
      const fromState = this.states.get(from);
      if (fromState.exit) fromState.exit(this.context, name, payload);
    }
    this.previous = from;
    this.current = name;
    this.timeInState = 0;
    this.history.push({ from, to: name, payload });
    if (this.history.length > this.maxHistory) this.history.shift();
    const toState = this.states.get(name);
    if (toState.enter) toState.enter(this.context, from, payload);
    this.events.emit("transition", { from, to: name, payload });
    return true;
  }
  start(name, payload = null) {
    return this.transitionTo(name, payload, { force: true });
  }
  update(dt) {
    if (!this.current) return null;
    this.timeInState += dt;
    for (const transition of this.transitions) {
      if (transition.from !== this.current) continue;
      if (transition.condition(this.context, this)) {
        this.transitionTo(transition.to);
        break;
      }
    }
    const state = this.states.get(this.current);
    if (state?.update) return state.update(this.context, dt, this);
    return null;
  }
  fixedUpdate(dt) {
    if (!this.current) return null;
    const state = this.states.get(this.current);
    if (state?.fixedUpdate) return state.fixedUpdate(this.context, dt, this);
    return null;
  }
  is(name) { return this.current === name; }
  isAny(names) { return names.includes(this.current); }
  revert(payload = null) {
    if (!this.previous) return false;
    return this.transitionTo(this.previous, payload);
  }
  serialize() {
    return {
      current: this.current,
      previous: this.previous,
      timeInState: this.timeInState,
      history: this.history.map((h) => ({ from: h.from, to: h.to })),
    };
  }
  restore(data) {
    if (data.current && this.states.has(data.current)) {
      this.current = data.current;
      this.previous = data.previous ?? null;
      this.timeInState = data.timeInState ?? 0;
    }
  }
}
export class Scene {
  constructor(name, options = {}) {
    this.name = name;
    this.world = options.world ?? null;
    this.data = options.data ?? {};
    this.loaded = false;
    this.active = false;
    this.paused = false;
    this.time = 0;
    this.onLoad = options.onLoad ?? null;
    this.onUnload = options.onUnload ?? null;
    this.onEnter = options.onEnter ?? null;
    this.onExit = options.onExit ?? null;
    this.onUpdate = options.onUpdate ?? null;
    this.onFixedUpdate = options.onFixedUpdate ?? null;
    this.onRender = options.onRender ?? null;
    this.systems = [];
  }
  async load(context) {
    if (this.loaded) return;
    if (this.onLoad) await this.onLoad(this, context);
    this.loaded = true;
  }
  async unload(context) {
    if (!this.loaded) return;
    if (this.active) await this.exit(context);
    if (this.onUnload) await this.onUnload(this, context);
    this.loaded = false;
  }
  async enter(context, payload) {
    await this.load(context);
    this.active = true;
    this.paused = false;
    if (this.onEnter) await this.onEnter(this, context, payload);
  }
  async exit(context) {
    if (this.onExit) await this.onExit(this, context);
    this.active = false;
  }
  update(dt, context) {
    if (!this.active || this.paused) return;
    this.time += dt;
    if (this.onUpdate) this.onUpdate(this, dt, context);
  }
  fixedUpdate(dt, context) {
    if (!this.active || this.paused) return;
    if (this.onFixedUpdate) this.onFixedUpdate(this, dt, context);
    else if (this.world) this.world.step(dt, context);
  }
  render(context) {
    if (!this.active) return null;
    if (this.onRender) return this.onRender(this, context);
    return null;
  }
  serialize() {
    return {
      name: this.name,
      time: this.time,
      data: this.data,
      world: this.world ? this.world.serialize() : null,
    };
  }
}
export class SceneManager {
  constructor(context = {}) {
    this.scenes = new Map();
    this.stack = [];
    this.context = context;
    this.events = new EventBus();
    this.transitioning = false;
    this.overlayNames = new Set();
  }
  register(scene) {
    if (this.scenes.has(scene.name)) throw new Error(`duplicate scene: ${scene.name}`);
    this.scenes.set(scene.name, scene);
    return scene;
  }
  create(name, options) {
    return this.register(new Scene(name, options));
  }
  get(name) {
    const scene = this.scenes.get(name);
    if (!scene) throw new Error(`unknown scene: ${name}`);
    return scene;
  }
  get current() {
    return this.stack.length > 0 ? this.stack[this.stack.length - 1] : null;
  }
  get currentName() {
    return this.current?.name ?? null;
  }
  stackNames() {
    return this.stack.map((s) => s.name);
  }
  async switchTo(name, payload = null, options = {}) {
    if (this.transitioning) throw new Error("scene transition already in progress");
    this.transitioning = true;
    try {
      const next = this.get(name);
      const previousNames = this.stackNames();
      while (this.stack.length > 0) {
        const scene = this.stack.pop();
        await scene.exit(this.context);
        if (options.unloadPrevious) await scene.unload(this.context);
      }
      this.stack.push(next);
      await next.enter(this.context, payload);
      this.events.emit("scene:switched", { from: previousNames, to: name, payload });
      return next;
    } finally {
      this.transitioning = false;
    }
  }
  async push(name, payload = null, options = {}) {
    const scene = this.get(name);
    if (this.current && options.pauseBelow !== false) this.current.paused = true;
    this.stack.push(scene);
    await scene.enter(this.context, payload);
    this.events.emit("scene:pushed", { name, stack: this.stackNames() });
    return scene;
  }
  async pop(payload = null) {
    if (this.stack.length === 0) return null;
    const scene = this.stack.pop();
    await scene.exit(this.context);
    if (this.current) this.current.paused = false;
    this.events.emit("scene:popped", { name: scene.name, stack: this.stackNames(), payload });
    return scene;
  }
  async replaceTop(name, payload = null) {
    if (this.stack.length > 0) {
      const scene = this.stack.pop();
      await scene.exit(this.context);
    }
    const next = this.get(name);
    this.stack.push(next);
    await next.enter(this.context, payload);
    return next;
  }
  update(dt) {
    for (const scene of this.stack) scene.update(dt, this.context);
  }
  fixedUpdate(dt) {
    for (const scene of this.stack) scene.fixedUpdate(dt, this.context);
  }
  render() {
    const results = [];
    for (const scene of this.stack) results.push(scene.render(this.context));
    return results;
  }
  pauseAll() {
    for (const scene of this.stack) scene.paused = true;
  }
  resumeAll() {
    for (const scene of this.stack) scene.paused = false;
  }
  async preload(names) {
    for (const name of names) await this.get(name).load(this.context);
    return names.length;
  }
  serialize() {
    return {
      stack: this.stackNames(),
      scenes: this.stack.map((s) => s.serialize()),
    };
  }
}
export class BehaviorTreeNode {
  constructor(name, tickFn) {
    this.name = name;
    this.tickFn = tickFn;
  }
  tick(context, dt) {
    return this.tickFn(context, dt, this);
  }
}
export const BTStatus = { SUCCESS: "success", FAILURE: "failure", RUNNING: "running" };
export function btSequence(name, children) {
  let index = 0;
  const node = new BehaviorTreeNode(name, (context, dt) => {
    while (index < children.length) {
      const status = children[index].tick(context, dt);
      if (status === BTStatus.RUNNING) return BTStatus.RUNNING;
      if (status === BTStatus.FAILURE) {
        index = 0;
        return BTStatus.FAILURE;
      }
      index += 1;
    }
    index = 0;
    return BTStatus.SUCCESS;
  });
  node.reset = () => { index = 0; };
  node.children = children;
  return node;
}
export function btSelector(name, children) {
  let index = 0;
  const node = new BehaviorTreeNode(name, (context, dt) => {
    while (index < children.length) {
      const status = children[index].tick(context, dt);
      if (status === BTStatus.RUNNING) return BTStatus.RUNNING;
      if (status === BTStatus.SUCCESS) {
        index = 0;
        return BTStatus.SUCCESS;
      }
      index += 1;
    }
    index = 0;
    return BTStatus.FAILURE;
  });
  node.reset = () => { index = 0; };
  node.children = children;
  return node;
}
export function btCondition(name, predicate) {
  return new BehaviorTreeNode(name, (context) => (predicate(context) ? BTStatus.SUCCESS : BTStatus.FAILURE));
}
export function btAction(name, fn) {
  return new BehaviorTreeNode(name, (context, dt) => fn(context, dt) ?? BTStatus.SUCCESS);
}
export function btInvert(name, child) {
  return new BehaviorTreeNode(name, (context, dt) => {
    const status = child.tick(context, dt);
    if (status === BTStatus.SUCCESS) return BTStatus.FAILURE;
    if (status === BTStatus.FAILURE) return BTStatus.SUCCESS;
    return status;
  });
}
export function btCooldown(name, child, cooldownSeconds) {
  let remaining = 0;
  return new BehaviorTreeNode(name, (context, dt) => {
    if (remaining > 0) {
      remaining -= dt;
      return BTStatus.FAILURE;
    }
    const status = child.tick(context, dt);
    if (status === BTStatus.SUCCESS) remaining = cooldownSeconds;
    return status;
  });
}
export function btWait(name, seconds) {
  let elapsed = 0;
  const node = new BehaviorTreeNode(name, (context, dt) => {
    elapsed += dt;
    if (elapsed >= seconds) {
      elapsed = 0;
      return BTStatus.SUCCESS;
    }
    return BTStatus.RUNNING;
  });
  node.reset = () => { elapsed = 0; };
  return node;
}
