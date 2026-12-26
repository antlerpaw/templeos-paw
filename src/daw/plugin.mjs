import { Biquad, DelayLine, clamp, dbToGain } from "./dsp.mjs";
import { Chorus, Compressor, FeedbackDelay, ParametricEq } from "./effects.mjs";
export class ParameterDescriptor {
  constructor(params) {
    this.id = params.id;
    this.name = params.name ?? params.id;
    this.min = params.min ?? 0;
    this.max = params.max ?? 1;
    this.defaultValue = params.defaultValue ?? this.min;
    this.unit = params.unit ?? "";
    this.step = params.step ?? null;
    this.automatable = params.automatable ?? true;
    this.scale = params.scale ?? "linear";
    if (this.min >= this.max) throw new RangeError("parameter min must be below max");
  }
  clampValue(value) {
    let clamped = clamp(value, this.min, this.max);
    if (this.step) clamped = Math.round((clamped - this.min) / this.step) * this.step + this.min;
    return clamp(clamped, this.min, this.max);
  }
  normalize(value) {
    const clamped = this.clampValue(value);
    if (this.scale === "logarithmic" && this.min > 0) {
      return (Math.log(clamped) - Math.log(this.min)) / (Math.log(this.max) - Math.log(this.min));
    }
    if (this.scale === "exponential") {
      return Math.pow((clamped - this.min) / (this.max - this.min), 0.5);
    }
    return (clamped - this.min) / (this.max - this.min);
  }
  denormalize(normalized) {
    const t = clamp(normalized, 0, 1);
    let value;
    if (this.scale === "logarithmic" && this.min > 0) {
      value = Math.exp(Math.log(this.min) + t * (Math.log(this.max) - Math.log(this.min)));
    } else if (this.scale === "exponential") {
      value = this.min + t * t * (this.max - this.min);
    } else value = this.min + t * (this.max - this.min);
    return this.clampValue(value);
  }
  format(value) {
    const rounded = Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 100) / 100;
    return rounded + (this.unit ? " " + this.unit : "");
  }
  toJSON() {
    return { id: this.id, name: this.name, min: this.min, max: this.max, defaultValue: this.defaultValue, unit: this.unit, step: this.step, scale: this.scale };
  }
}
export class DawPlugin {
  constructor(descriptor) {
    this.id = descriptor.id;
    this.name = descriptor.name ?? descriptor.id;
    this.vendor = descriptor.vendor ?? "TempleOS-paw";
    this.version = descriptor.version ?? "1.0.0";
    this.category = descriptor.category ?? "effect";
    this.parameters = new Map();
    this.values = new Map();
    for (const param of descriptor.parameters ?? []) {
      const desc = param instanceof ParameterDescriptor ? param : new ParameterDescriptor(param);
      this.parameters.set(desc.id, desc);
      this.values.set(desc.id, desc.clampValue(desc.defaultValue));
    }
    this.bypassed = false;
    this.latencySamples = descriptor.latencySamples ?? 0;
    this.sampleRate = 44100;
    this.maxBlockSize = 512;
    this.prepared = false;
    this.presets = new Map();
    this.currentPresetName = "Init";
  }
  prepare(sampleRate, maxBlockSize = 512) {
    this.sampleRate = sampleRate;
    this.maxBlockSize = maxBlockSize;
    this.prepared = true;
    if (typeof this.onPrepare === "function") this.onPrepare(sampleRate, maxBlockSize);
  }
  release() {
    this.prepared = false;
    if (typeof this.onRelease === "function") this.onRelease();
  }
  setParameter(id, value) {
    const desc = this.parameters.get(id);
    if (!desc) throw new Error("unknown parameter " + id);
    const clamped = desc.clampValue(value);
    this.values.set(id, clamped);
    if (typeof this.onParameterChange === "function") this.onParameterChange(id, clamped);
    return clamped;
  }
  getParameter(id) {
    if (!this.values.has(id)) throw new Error("unknown parameter " + id);
    return this.values.get(id);
  }
  setParameterNormalized(id, normalized) {
    const desc = this.parameters.get(id);
    if (!desc) throw new Error("unknown parameter " + id);
    return this.setParameter(id, desc.denormalize(normalized));
  }
  getParameterNormalized(id) {
    const desc = this.parameters.get(id);
    if (!desc) throw new Error("unknown parameter " + id);
    return desc.normalize(this.values.get(id));
  }
  processBlock(left, right, context = {}) {
    if (!this.prepared) throw new Error("plugin " + this.id + " not prepared");
    if (this.bypassed) return { left: new Float32Array(left), right: new Float32Array(right) };
    return this.process(left, right, context);
  }
  process(left, right) {
    return { left: new Float32Array(left), right: new Float32Array(right) };
  }
  savePreset(name) {
    const preset = {
      name, pluginId: this.id, version: this.version,
      parameters: Object.fromEntries(this.values),
      savedAt: new Date(0).toISOString(),
    };
    this.presets.set(name, preset);
    this.currentPresetName = name;
    return JSON.parse(JSON.stringify(preset));
  }
  loadPreset(preset) {
    const data = typeof preset === "string" ? this.presets.get(preset) : preset;
    if (!data) throw new Error("preset not found");
    if (data.pluginId !== this.id) throw new Error("preset belongs to plugin " + data.pluginId);
    for (const [id, value] of Object.entries(data.parameters ?? {})) {
      if (this.parameters.has(id)) this.setParameter(id, value);
    }
    this.currentPresetName = data.name ?? "Loaded";
    return data;
  }
  listPresets() { return [...this.presets.keys()]; }
  deletePreset(name) { return this.presets.delete(name); }
  serializeState() {
    return JSON.stringify({ pluginId: this.id, bypassed: this.bypassed, parameters: Object.fromEntries(this.values), preset: this.currentPresetName });
  }
  deserializeState(json) {
    const data = typeof json === "string" ? JSON.parse(json) : json;
    if (data.pluginId !== this.id) throw new Error("state belongs to another plugin");
    this.bypassed = Boolean(data.bypassed);
    for (const [id, value] of Object.entries(data.parameters ?? {})) {
      if (this.parameters.has(id)) this.setParameter(id, value);
    }
    this.currentPresetName = data.preset ?? "Init";
  }
  describe() {
    return {
      id: this.id, name: this.name, vendor: this.vendor, version: this.version,
      category: this.category, latencySamples: this.latencySamples,
      parameters: [...this.parameters.values()].map((p) => p.toJSON()),
    };
  }
}
export class GainPlugin extends DawPlugin {
  constructor() {
    super({
      id: "paw.gain", name: "Paw Gain", category: "utility",
      parameters: [
        { id: "gainDb", name: "Gain", min: -60, max: 24, defaultValue: 0, unit: "dB" },
        { id: "pan", name: "Pan", min: -1, max: 1, defaultValue: 0 },
        { id: "invertPhase", name: "Invert Phase", min: 0, max: 1, defaultValue: 0, step: 1 },
      ],
    });
  }
  process(left, right) {
    const gain = dbToGain(this.getParameter("gainDb")) * (this.getParameter("invertPhase") ? -1 : 1);
    const pan = this.getParameter("pan");
    const leftGain = gain * (pan > 0 ? 1 - pan : 1);
    const rightGain = gain * (pan < 0 ? 1 + pan : 1);
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) {
      outL[i] = left[i] * leftGain;
      outR[i] = right[i] * rightGain;
    }
    return { left: outL, right: outR };
  }
}
export class EqPlugin extends DawPlugin {
  constructor() {
    super({
      id: "paw.eq", name: "Paw EQ", category: "eq",
      parameters: [
        { id: "lowGainDb", name: "Low", min: -15, max: 15, defaultValue: 0, unit: "dB" },
        { id: "midGainDb", name: "Mid", min: -15, max: 15, defaultValue: 0, unit: "dB" },
        { id: "midFreq", name: "Mid Freq", min: 100, max: 8000, defaultValue: 1000, unit: "Hz", scale: "logarithmic" },
        { id: "highGainDb", name: "High", min: -15, max: 15, defaultValue: 0, unit: "dB" },
      ],
    });
    this.eqL = null;
    this.eqR = null;
  }
  onPrepare(sampleRate) {
    this.eqL = new ParametricEq(sampleRate);
    this.eqR = new ParametricEq(sampleRate);
    this.syncEq();
  }
  syncEq() {
    if (!this.eqL) return;
    for (const eq of [this.eqL, this.eqR]) {
      eq.setBand(1, { gainDb: this.getParameter("lowGainDb") });
      eq.setBand(2, { gainDb: this.getParameter("midGainDb"), frequency: this.getParameter("midFreq") });
      eq.setBand(4, { gainDb: this.getParameter("highGainDb") });
    }
  }
  onParameterChange() { this.syncEq(); }
  process(left, right) {
    return { left: this.eqL.processBuffer(left), right: this.eqR.processBuffer(right) };
  }
}
export class CompressorPlugin extends DawPlugin {
  constructor() {
    super({
      id: "paw.compressor", name: "Paw Compressor", category: "dynamics",
      parameters: [
        { id: "thresholdDb", name: "Threshold", min: -60, max: 0, defaultValue: -18, unit: "dB" },
        { id: "ratio", name: "Ratio", min: 1, max: 20, defaultValue: 4 },
        { id: "attackMs", name: "Attack", min: 0.1, max: 200, defaultValue: 10, unit: "ms", scale: "logarithmic" },
        { id: "releaseMs", name: "Release", min: 10, max: 1000, defaultValue: 150, unit: "ms", scale: "logarithmic" },
        { id: "makeupDb", name: "Makeup", min: 0, max: 24, defaultValue: 0, unit: "dB" },
      ],
    });
    this.comp = null;
  }
  onPrepare(sampleRate) {
    this.comp = new Compressor(sampleRate, {});
    this.sync();
  }
  sync() {
    if (!this.comp) return;
    this.comp.setParams({
      thresholdDb: this.getParameter("thresholdDb"), ratio: this.getParameter("ratio"),
      attackMs: this.getParameter("attackMs"), releaseMs: this.getParameter("releaseMs"),
      makeupDb: this.getParameter("makeupDb"),
    });
  }
  onParameterChange() { this.sync(); }
  process(left, right) {
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) {
      const out = this.comp.processStereo(left[i], right[i]);
      outL[i] = out.left;
      outR[i] = out.right;
    }
    return { left: outL, right: outR };
  }
  gainReductionDb() { return this.comp ? this.comp.gainReductionDb : 0; }
}
export class DelayPlugin extends DawPlugin {
  constructor() {
    super({
      id: "paw.delay", name: "Paw Delay", category: "delay",
      parameters: [
        { id: "delayMs", name: "Delay", min: 1, max: 2000, defaultValue: 375, unit: "ms", scale: "logarithmic" },
        { id: "feedback", name: "Feedback", min: 0, max: 0.92, defaultValue: 0.4 },
        { id: "mix", name: "Mix", min: 0, max: 1, defaultValue: 0.3 },
        { id: "pingPong", name: "Ping Pong", min: 0, max: 1, defaultValue: 0, step: 1 },
      ],
    });
    this.delay = null;
  }
  onPrepare(sampleRate) {
    this.delay = new FeedbackDelay(sampleRate, {});
    this.sync();
  }
  sync() {
    if (!this.delay) return;
    this.delay.setDelaySeconds(this.getParameter("delayMs") / 1000);
    this.delay.feedback = this.getParameter("feedback");
    this.delay.mix = this.getParameter("mix");
    this.delay.pingPong = this.getParameter("pingPong") > 0.5;
  }
  onParameterChange() { this.sync(); }
  process(left, right) {
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) {
      const out = this.delay.processStereo(left[i], right[i]);
      outL[i] = out.left;
      outR[i] = out.right;
    }
    return { left: outL, right: outR };
  }
}
export class ChorusPlugin extends DawPlugin {
  constructor() {
    super({
      id: "paw.chorus", name: "Paw Chorus", category: "modulation",
      parameters: [
        { id: "rateHz", name: "Rate", min: 0.05, max: 8, defaultValue: 0.8, unit: "Hz", scale: "logarithmic" },
        { id: "depthMs", name: "Depth", min: 0, max: 12, defaultValue: 4, unit: "ms" },
        { id: "mix", name: "Mix", min: 0, max: 1, defaultValue: 0.4 },
      ],
    });
    this.chorus = null;
  }
  onPrepare(sampleRate) {
    this.chorus = new Chorus(sampleRate, {});
    this.sync();
  }
  sync() {
    if (!this.chorus) return;
    this.chorus.lfo.setRate(this.getParameter("rateHz"));
    this.chorus.depthMs = this.getParameter("depthMs");
    this.chorus.mix = this.getParameter("mix");
  }
  onParameterChange() { this.sync(); }
  process(left, right) {
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) {
      const out = this.chorus.processStereo(left[i], right[i]);
      outL[i] = out.left;
      outR[i] = out.right;
    }
    return { left: outL, right: outR };
  }
}
export class LookaheadLimiterPlugin extends DawPlugin {
  constructor() {
    super({
      id: "paw.limiter", name: "Paw Limiter", category: "dynamics", latencySamples: 128,
      parameters: [
        { id: "ceilingDb", name: "Ceiling", min: -12, max: 0, defaultValue: -0.3, unit: "dB" },
        { id: "releaseMs", name: "Release", min: 10, max: 500, defaultValue: 80, unit: "ms" },
      ],
    });
    this.delayL = null;
    this.delayR = null;
    this.envelope = 0;
  }
  onPrepare() {
    this.delayL = new DelayLine(this.latencySamples + 2);
    this.delayR = new DelayLine(this.latencySamples + 2);
    this.envelope = 0;
  }
  process(left, right) {
    const ceiling = dbToGain(this.getParameter("ceilingDb"));
    const releaseCoeff = Math.exp(-1 / ((this.getParameter("releaseMs") / 1000) * this.sampleRate));
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) {
      const detector = Math.max(Math.abs(left[i]), Math.abs(right[i]));
      if (detector > this.envelope) this.envelope = detector;
      else this.envelope = releaseCoeff * this.envelope + (1 - releaseCoeff) * detector;
      const gain = this.envelope > ceiling ? ceiling / this.envelope : 1;
      const delayedL = this.delayL.read(this.latencySamples);
      const delayedR = this.delayR.read(this.latencySamples);
      this.delayL.write(left[i]);
      this.delayR.write(right[i]);
      outL[i] = clamp(delayedL * gain, -ceiling, ceiling);
      outR[i] = clamp(delayedR * gain, -ceiling, ceiling);
    }
    return { left: outL, right: outR };
  }
}
export class PluginHost {
  constructor(sampleRate = 44100, maxBlockSize = 512) {
    this.sampleRate = sampleRate;
    this.maxBlockSize = maxBlockSize;
    this.registry = new Map();
    this.chain = [];
    this.registerBuiltins();
  }
  registerBuiltins() {
    this.register(GainPlugin);
    this.register(EqPlugin);
    this.register(CompressorPlugin);
    this.register(DelayPlugin);
    this.register(ChorusPlugin);
    this.register(LookaheadLimiterPlugin);
  }
  register(pluginClass) {
    const probe = new pluginClass();
    this.registry.set(probe.id, pluginClass);
    return probe.id;
  }
  registerFactory(id, factory) {
    this.registry.set(id, factory);
  }
  availablePlugins() {
    const list = [];
    for (const factory of this.registry.values()) {
      const instance = new factory();
      list.push(instance.describe());
    }
    return list;
  }
  loadPlugin(id) {
    const factory = this.registry.get(id);
    if (!factory) throw new Error("plugin not registered: " + id);
    const plugin = new factory();
    plugin.prepare(this.sampleRate, this.maxBlockSize);
    this.chain.push(plugin);
    return plugin;
  }
  unloadPlugin(plugin) {
    const index = this.chain.indexOf(plugin);
    if (index < 0) return false;
    plugin.release();
    this.chain.splice(index, 1);
    return true;
  }
  movePlugin(fromIndex, toIndex) {
    if (fromIndex < 0 || fromIndex >= this.chain.length) throw new RangeError("fromIndex out of range");
    const [plugin] = this.chain.splice(fromIndex, 1);
    this.chain.splice(clamp(toIndex, 0, this.chain.length), 0, plugin);
    return plugin;
  }
  totalLatencySamples() {
    return this.chain.reduce((sum, plugin) => sum + (plugin.bypassed ? 0 : plugin.latencySamples), 0);
  }
  latencyMs() {
    return (this.totalLatencySamples() / this.sampleRate) * 1000;
  }
  processBlock(left, right, context = {}) {
    let currentL = left;
    let currentR = right;
    for (const plugin of this.chain) {
      const out = plugin.processBlock(currentL, currentR, context);
      currentL = out.left;
      currentR = out.right;
    }
    return { left: currentL, right: currentR };
  }
  processBuffer(left, right, context = {}) {
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    for (let offset = 0; offset < left.length; offset += this.maxBlockSize) {
      const end = Math.min(left.length, offset + this.maxBlockSize);
      const block = this.processBlock(left.slice(offset, end), right.slice(offset, end), { ...context, samplePosition: offset });
      outL.set(block.left, offset);
      outR.set(block.right, offset);
    }
    return { left: outL, right: outR };
  }
  saveChainState() {
    return JSON.stringify({
      sampleRate: this.sampleRate,
      plugins: this.chain.map((plugin) => JSON.parse(plugin.serializeState())),
    });
  }
  loadChainState(json) {
    const data = typeof json === "string" ? JSON.parse(json) : json;
    for (const plugin of [...this.chain]) this.unloadPlugin(plugin);
    for (const state of data.plugins ?? []) {
      const plugin = this.loadPlugin(state.pluginId);
      plugin.deserializeState(state);
    }
    return this.chain.length;
  }
  setSampleRate(sampleRate) {
    this.sampleRate = sampleRate;
    for (const plugin of this.chain) plugin.prepare(sampleRate, this.maxBlockSize);
  }
}
export function createCustomPlugin(descriptor, processFn) {
  class CustomPlugin extends DawPlugin {
    constructor() { super(descriptor); }
    process(left, right, context) {
      return processFn(this, left, right, context);
    }
  }
  return CustomPlugin;
}
export class LatencyCompensator {
  constructor(maxLatencySamples = 8192) {
    this.delayL = new DelayLine(maxLatencySamples + 2);
    this.delayR = new DelayLine(maxLatencySamples + 2);
    this.latencySamples = 0;
  }
  setLatency(samples) {
    this.latencySamples = clamp(Math.round(samples), 0, 8192);
  }
  process(left, right) {
    if (this.latencySamples === 0) return { left: new Float32Array(left), right: new Float32Array(right) };
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) {
      outL[i] = this.delayL.read(this.latencySamples);
      outR[i] = this.delayR.read(this.latencySamples);
      this.delayL.write(left[i]);
      this.delayR.write(right[i]);
    }
    return { left: outL, right: outR };
  }
}
export { Biquad };
