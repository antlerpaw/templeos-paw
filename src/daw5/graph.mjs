import { Module, clamp, cloneParams, makeBuffers, portsCompatible, validateSampleRate } from "./core.mjs";
export class Cable {
  constructor(fromId, fromPort, toId, toPort, kind, gain = 1) {
    this.fromId = fromId;
    this.fromPort = fromPort;
    this.toId = toId;
    this.toPort = toPort;
    this.kind = kind;
    this.gain = gain;
  }
  key() {
    return `${this.fromId}.${this.fromPort}->${this.toId}.${this.toPort}`;
  }
  serialize() {
    return {
      fromId: this.fromId,
      fromPort: this.fromPort,
      toId: this.toId,
      toPort: this.toPort,
      kind: this.kind,
      gain: this.gain,
    };
  }
  static deserialize(data) {
    return new Cable(data.fromId, data.fromPort, data.toId, data.toPort, data.kind, data.gain ?? 1);
  }
}
export class PatchGraph {
  constructor(name = "patch", sampleRate = 44100) {
    this.name = name;
    this.sampleRate = validateSampleRate(sampleRate);
    this.modules = new Map();
    this.cables = [];
    this.outputId = null;
    this.outputPort = "out";
    this.outputRightId = null;
    this.outputRightPort = "outR";
    this.sampleIndex = 0;
    this.prevOutputs = new Map();
    this.cachedOrder = null;
    this.cachedFeedback = new Set();
  }
  addModule(module) {
    if (!(module instanceof Module)) throw new TypeError("addModule expects a Module");
    if (this.modules.has(module.id)) throw new Error(`duplicate module id: ${module.id}`);
    this.modules.set(module.id, module);
    this.invalidateOrder();
    return module;
  }
  addModules(modules) {
    for (const module of modules) this.addModule(module);
    return this;
  }
  getModule(id) {
    const module = this.modules.get(id);
    if (!module) throw new Error(`unknown module: ${id}`);
    return module;
  }
  hasModule(id) {
    return this.modules.has(id);
  }
  moduleIds() {
    return [...this.modules.keys()];
  }
  removeModule(id) {
    this.getModule(id);
    this.modules.delete(id);
    this.cables = this.cables.filter((c) => c.fromId !== id && c.toId !== id);
    this.prevOutputs.delete(id);
    if (this.outputId === id) this.outputId = null;
    this.invalidateOrder();
    return this;
  }
  connect(fromId, fromPort, toId, toPort, gain = 1) {
    const from = this.getModule(fromId);
    const to = this.getModule(toId);
    const outPort = from.outputPort(fromPort);
    const inPort = to.inputPort(toPort);
    if (!outPort) throw new Error(`${fromId} has no output port ${fromPort}`);
    if (!inPort) throw new Error(`${toId} has no input port ${toPort}`);
    if (!portsCompatible(outPort.kind, inPort.kind)) {
      throw new Error(`incompatible ports ${outPort.kind} -> ${inPort.kind}`);
    }
    const existing = this.cables.find(
      (c) => c.fromId === fromId && c.fromPort === fromPort && c.toId === toId && c.toPort === toPort,
    );
    if (existing) {
      existing.gain = gain;
      return existing;
    }
    const cable = new Cable(fromId, fromPort, toId, toPort, outPort.kind, gain);
    this.cables.push(cable);
    this.invalidateOrder();
    return cable;
  }
  disconnect(fromId, fromPort, toId, toPort) {
    const before = this.cables.length;
    this.cables = this.cables.filter(
      (c) => !(c.fromId === fromId && c.fromPort === fromPort && c.toId === toId && c.toPort === toPort),
    );
    this.invalidateOrder();
    return before - this.cables.length;
  }
  disconnectInput(toId, toPort) {
    const before = this.cables.length;
    this.cables = this.cables.filter((c) => !(c.toId === toId && c.toPort === toPort));
    this.invalidateOrder();
    return before - this.cables.length;
  }
  cablesInto(id, port = null) {
    return this.cables.filter((c) => c.toId === id && (port === null || c.toPort === port));
  }
  cablesOutOf(id, port = null) {
    return this.cables.filter((c) => c.fromId === id && (port === null || c.fromPort === port));
  }
  setOutput(id, port = "out") {
    const module = this.getModule(id);
    if (!module.hasOutput(port)) throw new Error(`${id} has no output ${port}`);
    this.outputId = id;
    this.outputPort = port;
    return this;
  }
  setStereoOutput(id, leftPort = "out", rightPort = "outR") {
    this.setOutput(id, leftPort);
    const module = this.getModule(id);
    if (!module.hasOutput(rightPort)) throw new Error(`${id} has no output ${rightPort}`);
    this.outputRightId = id;
    this.outputRightPort = rightPort;
    return this;
  }
  invalidateOrder() {
    this.cachedOrder = null;
    this.cachedFeedback = new Set();
  }
  adjacency() {
    const map = new Map();
    for (const id of this.modules.keys()) map.set(id, []);
    for (const cable of this.cables) map.get(cable.fromId).push(cable);
    return map;
  }
  findFeedbackCables() {
    const adjacency = this.adjacency();
    const state = new Map();
    const feedback = new Set();
    const visit = (id) => {
      state.set(id, 1);
      for (const cable of adjacency.get(id) ?? []) {
        const targetState = state.get(cable.toId) ?? 0;
        if (targetState === 1) feedback.add(cable.key());
        else if (targetState === 0) visit(cable.toId);
      }
      state.set(id, 2);
    };
    for (const id of this.modules.keys()) {
      if ((state.get(id) ?? 0) === 0) visit(id);
    }
    return feedback;
  }
  findCycles() {
    const adjacency = this.adjacency();
    const cycles = [];
    const stack = [];
    const onStack = new Set();
    const done = new Set();
    const visit = (id) => {
      stack.push(id);
      onStack.add(id);
      for (const cable of adjacency.get(id) ?? []) {
        if (onStack.has(cable.toId)) {
          const start = stack.indexOf(cable.toId);
          cycles.push(stack.slice(start).concat(cable.toId));
        } else if (!done.has(cable.toId)) {
          visit(cable.toId);
        }
      }
      stack.pop();
      onStack.delete(id);
      done.add(id);
    };
    for (const id of this.modules.keys()) if (!done.has(id)) visit(id);
    return cycles;
  }
  hasCycle() {
    return this.findFeedbackCables().size > 0;
  }
  topologicalOrder() {
    if (this.cachedOrder) return this.cachedOrder.slice();
    const feedback = this.findFeedbackCables();
    this.cachedFeedback = feedback;
    const indegree = new Map();
    const adjacency = new Map();
    for (const id of this.modules.keys()) {
      indegree.set(id, 0);
      adjacency.set(id, []);
    }
    for (const cable of this.cables) {
      if (feedback.has(cable.key())) continue;
      if (cable.fromId === cable.toId) continue;
      adjacency.get(cable.fromId).push(cable.toId);
      indegree.set(cable.toId, indegree.get(cable.toId) + 1);
    }
    const queue = [...this.modules.keys()].filter((id) => indegree.get(id) === 0);
    const order = [];
    while (queue.length) {
      const id = queue.shift();
      order.push(id);
      for (const next of adjacency.get(id)) {
        indegree.set(next, indegree.get(next) - 1);
        if (indegree.get(next) === 0) queue.push(next);
      }
    }
    for (const id of this.modules.keys()) {
      if (!order.includes(id)) order.push(id);
    }
    this.cachedOrder = order.slice();
    return order;
  }
  feedbackCableKeys() {
    this.topologicalOrder();
    return [...this.cachedFeedback];
  }
  validate() {
    const problems = [];
    if (!this.outputId) problems.push("no output module set");
    for (const cable of this.cables) {
      if (!this.modules.has(cable.fromId)) problems.push(`cable from missing ${cable.fromId}`);
      if (!this.modules.has(cable.toId)) problems.push(`cable to missing ${cable.toId}`);
    }
    for (const module of this.modules.values()) {
      for (const [name, value] of Object.entries(module.params)) {
        if (typeof value === "number" && !Number.isFinite(value)) {
          problems.push(`${module.id}.${name} is not finite`);
        }
      }
    }
    return { ok: problems.length === 0, problems, cycles: this.findCycles() };
  }
  reset() {
    for (const module of this.modules.values()) module.reset();
    this.prevOutputs.clear();
    this.sampleIndex = 0;
    return this;
  }
  processBlock(blockSize = 128) {
    const order = this.topologicalOrder();
    const feedback = this.cachedFeedback;
    const currentOutputs = new Map();
    const ctx = {
      sampleRate: this.sampleRate,
      blockSize,
      sampleIndex: this.sampleIndex,
      time: this.sampleIndex / this.sampleRate,
    };
    for (const id of order) {
      const module = this.modules.get(id);
      const inputs = {};
      for (const port of module.inputPorts) {
        const buffer = new Float32Array(blockSize);
        buffer.fill(port.defaultValue);
        inputs[port.name] = buffer;
      }
      for (const cable of this.cablesInto(id)) {
        const isFeedback = feedback.has(cable.key());
        const sourceMap = isFeedback ? this.prevOutputs : currentOutputs;
        const sourceBuffers = sourceMap.get(cable.fromId);
        const target = inputs[cable.toPort];
        if (!sourceBuffers || !sourceBuffers[cable.fromPort]) continue;
        const source = sourceBuffers[cable.fromPort];
        const hasDefault = this.cablesInto(id, cable.toPort).length > 0;
        if (hasDefault && target._seeded !== true) {
          target.fill(0);
          target._seeded = true;
        }
        for (let i = 0; i < blockSize; i++) {
          const delayedIndex = isFeedback && blockSize === 1 ? 0 : i;
          target[i] += source[delayedIndex] * cable.gain;
        }
      }
      for (const port of module.inputPorts) delete inputs[port.name]._seeded;
      const outputs = makeBuffers(module.outputPorts, blockSize);
      if (module.enabled) module.process(inputs, outputs, ctx);
      currentOutputs.set(id, outputs);
    }
    this.prevOutputs = currentOutputs;
    this.sampleIndex += blockSize;
    return currentOutputs;
  }
  render(options = {}) {
    const seconds = options.seconds ?? 1;
    const blockSize = options.blockSize ?? 128;
    const sampleRate = options.sampleRate ?? this.sampleRate;
    if (sampleRate !== this.sampleRate) this.sampleRate = validateSampleRate(sampleRate);
    if (!this.outputId) throw new Error("render requires an output module");
    if (options.reset !== false) this.reset();
    const total = Math.max(0, Math.round(seconds * this.sampleRate));
    const out = new Float32Array(total);
    let written = 0;
    while (written < total) {
      const size = Math.min(blockSize, total - written);
      if (options.onBlock) options.onBlock(this, written / this.sampleRate, written);
      const outputs = this.processBlock(size);
      const buffer = outputs.get(this.outputId)[this.outputPort];
      out.set(buffer, written);
      written += size;
    }
    return out;
  }
  renderStereo(options = {}) {
    const seconds = options.seconds ?? 1;
    const blockSize = options.blockSize ?? 128;
    if (!this.outputId) throw new Error("renderStereo requires an output module");
    if (options.reset !== false) this.reset();
    const total = Math.max(0, Math.round(seconds * this.sampleRate));
    const left = new Float32Array(total);
    const right = new Float32Array(total);
    let written = 0;
    while (written < total) {
      const size = Math.min(blockSize, total - written);
      if (options.onBlock) options.onBlock(this, written / this.sampleRate, written);
      const outputs = this.processBlock(size);
      left.set(outputs.get(this.outputId)[this.outputPort], written);
      const rightId = this.outputRightId ?? this.outputId;
      const rightPort = this.outputRightId ? this.outputRightPort : this.outputPort;
      const rightBuffer = outputs.get(rightId)[rightPort] ?? outputs.get(this.outputId)[this.outputPort];
      right.set(rightBuffer, written);
      written += size;
    }
    return { left, right, sampleRate: this.sampleRate };
  }
  renderSamples(sampleCount, blockSize = 128) {
    return this.render({ seconds: sampleCount / this.sampleRate, blockSize });
  }
  clone(factory) {
    return PatchGraph.deserialize(this.serialize(), factory);
  }
  serialize() {
    return {
      format: "daw5-patch",
      version: 1,
      name: this.name,
      sampleRate: this.sampleRate,
      outputId: this.outputId,
      outputPort: this.outputPort,
      outputRightId: this.outputRightId,
      outputRightPort: this.outputRightPort,
      modules: [...this.modules.values()].map((m) => m.serialize()),
      cables: this.cables.map((c) => c.serialize()),
    };
  }
  toJSON() {
    return JSON.stringify(this.serialize());
  }
  static deserialize(data, factory) {
    const parsed = typeof data === "string" ? JSON.parse(data) : data;
    if (parsed.format !== "daw5-patch") throw new Error("not a daw5 patch");
    if (parsed.version !== 1) throw new Error(`unsupported patch version ${parsed.version}`);
    if (typeof factory !== "function") throw new TypeError("deserialize needs a module factory");
    const graph = new PatchGraph(parsed.name ?? "patch", parsed.sampleRate ?? 44100);
    for (const moduleData of parsed.modules) {
      graph.addModule(factory(moduleData.type, moduleData.id, cloneParams(moduleData.params)));
    }
    for (const cableData of parsed.cables) {
      graph.connect(cableData.fromId, cableData.fromPort, cableData.toId, cableData.toPort, cableData.gain ?? 1);
    }
    if (parsed.outputId) graph.setOutput(parsed.outputId, parsed.outputPort ?? "out");
    if (parsed.outputRightId) {
      graph.outputRightId = parsed.outputRightId;
      graph.outputRightPort = parsed.outputRightPort ?? "outR";
    }
    return graph;
  }
  summary() {
    const byKind = { audio: 0, cv: 0, gate: 0 };
    for (const cable of this.cables) byKind[cable.kind] = (byKind[cable.kind] ?? 0) + 1;
    return {
      name: this.name,
      modules: this.modules.size,
      cables: this.cables.length,
      cablesByKind: byKind,
      cycles: this.findCycles().length,
      feedbackCables: this.feedbackCableKeys(),
      order: this.topologicalOrder(),
      output: this.outputId ? `${this.outputId}.${this.outputPort}` : null,
    };
  }
}
export function feedbackGainIsStable(gain) {
  return Math.abs(gain) < 1;
}
export function safeFeedbackGain(gain, limit = 0.95) {
  return clamp(gain, -limit, limit);
}
