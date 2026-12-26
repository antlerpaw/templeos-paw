import { WorldState, checkConditions, cloneValue } from "./world-state.mjs";
import { SharedBlackboard } from "./blackboard.mjs";
export class MessageBus {
  constructor() {
    this.subscribers = new Map();
    this.log = [];
    this.seq = 0;
  }
  subscribe(topic, handler) {
    if (!this.subscribers.has(topic)) this.subscribers.set(topic, new Set());
    this.subscribers.get(topic).add(handler);
    return () => this.subscribers.get(topic)?.delete(handler);
  }
  publish(topic, message, sender = null) {
    const envelope = { topic, message: cloneValue(message), sender, seq: this.seq++ };
    this.log.push(envelope);
    const handlers = [...(this.subscribers.get(topic) ?? []), ...(this.subscribers.get("*") ?? [])];
    for (const handler of handlers) handler(envelope);
    return envelope;
  }
  request(topic, message, sender = null) {
    const handlers = [...(this.subscribers.get(topic) ?? [])];
    return handlers.map((h) => h({ topic, message, sender, seq: this.seq++ })).filter((r) => r !== undefined);
  }
  history(topic) {
    return topic ? this.log.filter((e) => e.topic === topic) : [...this.log];
  }
  clear() {
    this.log.length = 0;
  }
}
export class TaskBoard {
  constructor() {
    this.tasks = new Map();
    this.nextId = 1;
  }
  post(task) {
    const id = task.id ?? `task-${this.nextId++}`;
    const entry = {
      id,
      name: task.name ?? id,
      goal: task.goal ?? null,
      priority: task.priority ?? 1,
      requiredCapabilities: task.requiredCapabilities ?? [],
      status: "open",
      assignee: null,
      bids: [],
      result: null,
      metadata: task.metadata ?? {},
    };
    this.tasks.set(id, entry);
    return entry;
  }
  get(id) { return this.tasks.get(id) ?? null; }
  openTasks() { return [...this.tasks.values()].filter((t) => t.status === "open"); }
  bid(taskId, agentName, cost) {
    const task = this.tasks.get(taskId);
    if (!task || task.status !== "open") return false;
    task.bids = task.bids.filter((b) => b.agent !== agentName);
    task.bids.push({ agent: agentName, cost });
    task.bids.sort((a, b) => a.cost - b.cost);
    return true;
  }
  award(taskId) {
    const task = this.tasks.get(taskId);
    if (!task || !task.bids.length) return null;
    const winner = task.bids[0];
    task.status = "assigned";
    task.assignee = winner.agent;
    return winner;
  }
  assign(taskId, agentName) {
    const task = this.tasks.get(taskId);
    if (!task) return false;
    task.status = "assigned";
    task.assignee = agentName;
    return true;
  }
  complete(taskId, result = null) {
    const task = this.tasks.get(taskId);
    if (!task) return false;
    task.status = "done";
    task.result = result;
    return true;
  }
  fail(taskId, reason = null) {
    const task = this.tasks.get(taskId);
    if (!task) return false;
    task.status = "open";
    task.assignee = null;
    task.bids = [];
    task.metadata.lastFailure = reason;
    return true;
  }
  tasksFor(agentName) {
    return [...this.tasks.values()].filter((t) => t.assignee === agentName && t.status === "assigned");
  }
}
export class Coordinator {
  constructor(options = {}) {
    this.agents = new Map();
    this.blackboard = options.blackboard ?? new SharedBlackboard();
    this.bus = options.bus ?? new MessageBus();
    this.board = options.board ?? new TaskBoard();
    this.worldState = WorldState.from(options.worldState ?? {});
    this.tickCount = 0;
  }
  register(agent, capabilities = []) {
    this.agents.set(agent.name, { agent, capabilities: new Set(capabilities), busy: false });
    this.bus.publish("agent.registered", { name: agent.name, capabilities }, "coordinator");
    return agent;
  }
  unregister(name) {
    return this.agents.delete(name);
  }
  agentNames() {
    return [...this.agents.keys()];
  }
  capableAgents(required = []) {
    return [...this.agents.values()].filter((entry) => required.every((c) => entry.capabilities.has(c)));
  }
  allocate(taskInput) {
    const task = this.board.post(taskInput);
    const candidates = this.capableAgents(task.requiredCapabilities).filter((e) => !e.busy);
    if (!candidates.length) return { task, assignee: null, plan: null };
    let best = null;
    for (const entry of candidates) {
      let cost = Infinity;
      let plan = null;
      if (task.goal && entry.agent.planner) {
        plan = entry.agent.planner.plan(entry.agent.state, task.goal);
        cost = plan ? plan.totalCost : Infinity;
      } else {
        cost = entry.agent.history?.length ?? 0;
      }
      this.board.bid(task.id, entry.agent.name, cost);
      if (cost < (best?.cost ?? Infinity)) best = { entry, cost, plan };
    }
    if (!best || best.cost === Infinity) return { task, assignee: null, plan: null };
    this.board.award(task.id);
    best.entry.busy = true;
    best.entry.agent.currentPlan = best.plan;
    this.bus.publish("task.assigned", { taskId: task.id, agent: best.entry.agent.name, cost: best.cost }, "coordinator");
    return { task, assignee: best.entry.agent.name, plan: best.plan, cost: best.cost };
  }
  async runTask(taskId, context = {}) {
    const task = this.board.get(taskId);
    if (!task || !task.assignee) return { ok: false, reason: "unassigned" };
    const entry = this.agents.get(task.assignee);
    if (!entry) return { ok: false, reason: "unknown-agent" };
    try {
      const result = task.goal ? await entry.agent.act(task.goal, context) : { ok: true, completed: [] };
      if (result.ok) {
        this.board.complete(taskId, result.completed);
        this.worldState.merge(entry.agent.state);
        this.bus.publish("task.done", { taskId, agent: task.assignee }, "coordinator");
      } else {
        this.board.fail(taskId, result.reason);
        this.bus.publish("task.failed", { taskId, agent: task.assignee, reason: result.reason }, "coordinator");
      }
      return result;
    } finally {
      entry.busy = false;
    }
  }
  async runAll(context = {}) {
    const results = [];
    for (const task of [...this.board.tasks.values()]) {
      if (task.status === "assigned") results.push({ taskId: task.id, result: await this.runTask(task.id, context) });
    }
    return results;
  }
  detectConflicts(plansByAgent) {
    const conflicts = [];
    const entries = Object.entries(plansByAgent);
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const [nameA, planA] = entries[i];
        const [nameB, planB] = entries[j];
        const stepsA = planA?.steps ?? [];
        const stepsB = planB?.steps ?? [];
        const len = Math.max(stepsA.length, stepsB.length);
        for (let t = 0; t < len; t++) {
          const a = stepsA[t]?.action ?? stepsA[t];
          const b = stepsB[t]?.action ?? stepsB[t];
          if (!a || !b) continue;
          if (a.conflictsWith && a.conflictsWith(b)) {
            conflicts.push({ agents: [nameA, nameB], timestep: t, actions: [a.name, b.name], type: "effect-conflict" });
          }
          const sharedResource = sharedResourceOf(a, b);
          if (sharedResource) {
            conflicts.push({ agents: [nameA, nameB], timestep: t, actions: [a.name, b.name], type: "resource", resource: sharedResource });
          }
        }
      }
    }
    return conflicts;
  }
  resolveByPriority(plansByAgent, priorities = {}) {
    const conflicts = this.detectConflicts(plansByAgent);
    const delayed = {};
    for (const conflict of conflicts) {
      const [a, b] = conflict.agents;
      const loser = (priorities[a] ?? 0) >= (priorities[b] ?? 0) ? b : a;
      delayed[loser] = Math.max(delayed[loser] ?? 0, conflict.timestep + 1);
    }
    return { conflicts, delayed };
  }
  claimResource(resource, agentName, ttl = Infinity) {
    const ok = this.blackboard.claim(resource, agentName, ttl, this.tickCount);
    if (ok) this.bus.publish("resource.claimed", { resource, agent: agentName }, "coordinator");
    return ok;
  }
  releaseResource(resource, agentName) {
    const ok = this.blackboard.release(resource, agentName);
    if (ok) this.bus.publish("resource.released", { resource, agent: agentName }, "coordinator");
    return ok;
  }
  tick() {
    this.tickCount += 1;
    const expired = this.blackboard.expireClaims(this.tickCount);
    for (const resource of expired) this.bus.publish("resource.expired", { resource }, "coordinator");
    return this.tickCount;
  }
  jointGoalSatisfied(goal) {
    return checkConditions(this.worldState, goal?.conditions ?? goal).ok;
  }
  mergeAgentStates() {
    for (const { agent } of this.agents.values()) this.worldState.merge(agent.state);
    return this.worldState.clone();
  }
}
function sharedResourceOf(a, b) {
  const ra = a.metadata?.resource;
  const rb = b.metadata?.resource;
  if (ra && ra === rb) return ra;
  const listA = a.metadata?.resources ?? [];
  const listB = new Set(b.metadata?.resources ?? []);
  return listA.find((r) => listB.has(r)) ?? null;
}
export class Formation {
  constructor(leader, offsets = {}) {
    this.leader = leader;
    this.offsets = new Map(Object.entries(offsets));
    this.members = new Set(Object.keys(offsets));
  }
  addMember(name, offset) {
    this.members.add(name);
    this.offsets.set(name, offset);
    return this;
  }
  targetFor(name, leaderPosition) {
    const offset = this.offsets.get(name) ?? { x: 0, y: 0 };
    return { x: leaderPosition.x + offset.x, y: leaderPosition.y + offset.y };
  }
  targets(leaderPosition) {
    const out = {};
    for (const name of this.members) out[name] = this.targetFor(name, leaderPosition);
    return out;
  }
  cohesion(positions, leaderPosition) {
    let totalError = 0;
    let count = 0;
    for (const name of this.members) {
      const pos = positions[name];
      if (!pos) continue;
      const target = this.targetFor(name, leaderPosition);
      totalError += Math.hypot(pos.x - target.x, pos.y - target.y);
      count += 1;
    }
    return count ? totalError / count : 0;
  }
}
export function assignByHungarianGreedy(costMatrix) {
  const rows = costMatrix.length;
  const cols = rows ? costMatrix[0].length : 0;
  const usedCols = new Set();
  const assignment = new Array(rows).fill(-1);
  const cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push({ r, c, cost: costMatrix[r][c] });
  cells.sort((a, b) => a.cost - b.cost);
  for (const cell of cells) {
    if (assignment[cell.r] !== -1 || usedCols.has(cell.c)) continue;
    assignment[cell.r] = cell.c;
    usedCols.add(cell.c);
  }
  const totalCost = assignment.reduce((sum, c, r) => sum + (c >= 0 ? costMatrix[r][c] : 0), 0);
  return { assignment, totalCost };
}
