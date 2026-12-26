export class State {
  constructor(name, hooks = {}) {
    if (!name) throw new TypeError("state name required");
    this.name = name;
    this.onEnter = hooks.onEnter ?? hooks.enter ?? null;
    this.onExit = hooks.onExit ?? hooks.exit ?? null;
    this.onUpdate = hooks.onUpdate ?? hooks.update ?? null;
    this.transitions = [];
    this.metadata = hooks.metadata ?? {};
    this.elapsed = 0;
    this.enterCount = 0;
  }
  addTransition(transition) {
    this.transitions.push(transition);
    return this;
  }
}
export class Transition {
  constructor(to, condition = null, options = {}) {
    this.to = to;
    this.condition = condition;
    this.event = options.event ?? null;
    this.guard = options.guard ?? null;
    this.action = options.action ?? null;
    this.priority = options.priority ?? 0;
  }
  matches(context, event) {
    if (this.event !== null && this.event !== event) return false;
    if (this.guard && !this.guard(context)) return false;
    if (typeof this.condition === "function") return Boolean(this.condition(context, event));
    if (this.condition !== null && this.condition !== undefined) return this.condition === event;
    return this.event !== null;
  }
}
export class FiniteStateMachine {
  constructor(options = {}) {
    this.states = new Map();
    this.current = null;
    this.previous = null;
    this.context = options.context ?? {};
    this.history = [];
    this.historyLimit = options.historyLimit ?? 200;
    this.globalTransitions = [];
    this.listeners = new Set();
    this.timeInState = 0;
    this.tickCount = 0;
    if (options.states) for (const s of options.states) this.addState(s);
    if (options.initial) this.start(options.initial);
  }
  addState(stateOrName, hooks) {
    const state = stateOrName instanceof State ? stateOrName : new State(stateOrName, hooks);
    if (this.states.has(state.name)) throw new Error(`duplicate state ${state.name}`);
    this.states.set(state.name, state);
    return state;
  }
  ensureState(name, hooks) {
    return this.states.get(name) ?? this.addState(name, hooks);
  }
  addTransition(from, to, condition, options = {}) {
    const transition = condition instanceof Transition ? condition : new Transition(to, condition, options);
    if (from === "*") this.globalTransitions.push(transition);
    else this.ensureState(from).addTransition(transition);
    this.ensureState(transition.to);
    return transition;
  }
  onTransition(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  start(name) {
    const state = this.states.get(name);
    if (!state) throw new Error(`unknown state ${name}`);
    this.current = state;
    this.timeInState = 0;
    state.elapsed = 0;
    state.enterCount += 1;
    if (state.onEnter) state.onEnter(this.context, this);
    this.record(null, name, "start");
    return this;
  }
  get stateName() {
    return this.current?.name ?? null;
  }
  is(name) {
    return this.stateName === name;
  }
  canTransitionTo(name) {
    if (!this.current) return false;
    const all = [...this.globalTransitions, ...this.current.transitions];
    return all.some((t) => t.to === name && t.matches(this.context, undefined));
  }
  transitionTo(name, event = null) {
    const next = this.states.get(name);
    if (!next) throw new Error(`unknown state ${name}`);
    const prev = this.current;
    if (prev && prev.onExit) prev.onExit(this.context, this);
    this.previous = prev;
    this.current = next;
    this.timeInState = 0;
    next.elapsed = 0;
    next.enterCount += 1;
    if (next.onEnter) next.onEnter(this.context, this);
    this.record(prev?.name ?? null, name, event);
    for (const fn of this.listeners) fn({ from: prev?.name ?? null, to: name, event, context: this.context });
    return true;
  }
  record(from, to, event) {
    this.history.push({ from, to, event, tick: this.tickCount });
    while (this.history.length > this.historyLimit) this.history.shift();
  }
  send(event, payload) {
    if (payload !== undefined) this.context.eventPayload = payload;
    if (!this.current) return false;
    const candidates = [...this.globalTransitions, ...this.current.transitions]
      .filter((t) => t.event === event || t.condition === event)
      .sort((a, b) => b.priority - a.priority);
    for (const t of candidates) {
      if (t.matches(this.context, event)) {
        if (t.action) t.action(this.context, this);
        return this.transitionTo(t.to, event);
      }
    }
    return false;
  }
  update(dt = 1) {
    if (!this.current) return null;
    this.tickCount += 1;
    this.timeInState += dt;
    this.current.elapsed += dt;
    if (this.current.onUpdate) {
      const result = this.current.onUpdate(this.context, dt, this);
      if (typeof result === "string" && result !== this.stateName && this.states.has(result)) {
        this.transitionTo(result, "update");
        return this.stateName;
      }
    }
    const candidates = [...this.globalTransitions, ...this.current.transitions]
      .filter((t) => t.event === null)
      .sort((a, b) => b.priority - a.priority);
    for (const t of candidates) {
      if (t.matches(this.context, undefined)) {
        if (t.action) t.action(this.context, this);
        this.transitionTo(t.to, null);
        break;
      }
    }
    return this.stateName;
  }
  revert() {
    if (!this.previous) return false;
    return this.transitionTo(this.previous.name, "revert");
  }
  reset(initial) {
    this.history.length = 0;
    this.tickCount = 0;
    this.previous = null;
    if (initial) this.start(initial);
    else this.current = null;
    return this;
  }
  stateNames() {
    return [...this.states.keys()];
  }
  graph() {
    const edges = [];
    for (const t of this.globalTransitions) edges.push({ from: "*", to: t.to, event: t.event });
    for (const s of this.states.values()) for (const t of s.transitions) edges.push({ from: s.name, to: t.to, event: t.event });
    return { nodes: this.stateNames(), edges };
  }
  reachableFrom(start) {
    const edges = this.graph().edges;
    const seen = new Set([start]);
    const queue = [start];
    while (queue.length) {
      const cur = queue.shift();
      for (const e of edges) {
        if ((e.from === cur || e.from === "*") && !seen.has(e.to)) { seen.add(e.to); queue.push(e.to); }
      }
    }
    return [...seen];
  }
}
export class HierarchicalFSM {
  constructor(name) {
    this.name = name;
    this.machine = new FiniteStateMachine();
    this.children = new Map();
  }
  addChild(stateName, childMachine) {
    this.machine.ensureState(stateName);
    this.children.set(stateName, childMachine);
    return this;
  }
  start(stateName) {
    this.machine.start(stateName);
    const child = this.children.get(stateName);
    if (child && !child.stateName && child.stateNames().length) child.start(child.stateNames()[0]);
    return this;
  }
  get stateName() { return this.machine.stateName; }
  get path() {
    const child = this.children.get(this.stateName);
    return child?.stateName ? [this.stateName, child.stateName] : [this.stateName].filter(Boolean);
  }
  send(event, payload) {
    const child = this.children.get(this.stateName);
    if (child && child.send(event, payload)) return true;
    const before = this.stateName;
    const moved = this.machine.send(event, payload);
    if (moved && this.stateName !== before) {
      const nextChild = this.children.get(this.stateName);
      if (nextChild && nextChild.stateNames().length) nextChild.start(nextChild.stateNames()[0]);
    }
    return moved;
  }
  update(dt = 1) {
    const child = this.children.get(this.stateName);
    if (child) child.update(dt);
    return this.machine.update(dt);
  }
}
export function createPatrolFSM(context = {}) {
  const fsm = new FiniteStateMachine({ context });
  for (const name of ["idle", "patrol", "chase", "attack", "flee", "dead"]) fsm.addState(name);
  fsm.addTransition("idle", "patrol", null, { event: "start" });
  fsm.addTransition("patrol", "chase", (c) => Boolean(c.enemyVisible));
  fsm.addTransition("chase", "attack", (c) => Boolean(c.enemyVisible) && (c.enemyDistance ?? Infinity) <= 2);
  fsm.addTransition("chase", "patrol", (c) => !c.enemyVisible);
  fsm.addTransition("attack", "chase", (c) => (c.enemyDistance ?? 0) > 2);
  fsm.addTransition("*", "flee", (c) => (c.health ?? 100) <= 20 && c.health !== undefined);
  fsm.addTransition("flee", "idle", (c) => (c.health ?? 0) > 50);
  fsm.addTransition("*", "dead", null, { event: "die" });
  fsm.start("idle");
  return fsm;
}
