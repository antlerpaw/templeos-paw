import { Compressor, Limiter, ParametricEq } from "./effects.mjs";
import { ParameterSmoother, bufferPeak, bufferRms, clamp, dbToGain, gainToDb, panGains } from "./dsp.mjs";
export class AutomationLane {
  constructor(parameter, defaultValue = 0) {
    this.parameter = parameter;
    this.defaultValue = defaultValue;
    this.points = [];
    this.curve = "linear";
  }
  addPoint(tick, value, curve = null) {
    if (!Number.isInteger(tick) || tick < 0) throw new RangeError("tick must be non-negative integer");
    const existing = this.points.findIndex((p) => p.tick === tick);
    const point = { tick, value, curve: curve ?? this.curve };
    if (existing >= 0) this.points[existing] = point;
    else {
      this.points.push(point);
      this.points.sort((a, b) => a.tick - b.tick);
    }
    return point;
  }
  removePoint(tick) {
    const before = this.points.length;
    this.points = this.points.filter((p) => p.tick !== tick);
    return this.points.length !== before;
  }
  valueAt(tick) {
    if (this.points.length === 0) return this.defaultValue;
    if (tick <= this.points[0].tick) return this.points[0].value;
    const last = this.points[this.points.length - 1];
    if (tick >= last.tick) return last.value;
    for (let i = 0; i < this.points.length - 1; i++) {
      const a = this.points[i];
      const b = this.points[i + 1];
      if (tick >= a.tick && tick <= b.tick) {
        const t = (tick - a.tick) / Math.max(1, b.tick - a.tick);
        const curve = a.curve ?? "linear";
        let shaped = t;
        if (curve === "hold") shaped = 0;
        else if (curve === "smooth") shaped = t * t * (3 - 2 * t);
        else if (curve === "exponential") shaped = Math.pow(t, 2.2);
        else if (curve === "logarithmic") shaped = 1 - Math.pow(1 - t, 2.2);
        else if (curve === "sine") shaped = 0.5 - 0.5 * Math.cos(Math.PI * t);
        return a.value + (b.value - a.value) * shaped;
      }
    }
    return last.value;
  }
  valuesInRange(startTick, endTick, stepTicks) {
    const values = [];
    for (let tick = startTick; tick <= endTick; tick += stepTicks) {
      values.push({ tick, value: this.valueAt(tick) });
    }
    return values;
  }
  scaleValues(factor, offset = 0) {
    for (const point of this.points) point.value = point.value * factor + offset;
  }
  shiftTicks(delta) {
    for (const point of this.points) point.tick = Math.max(0, point.tick + delta);
    this.points.sort((a, b) => a.tick - b.tick);
  }
  clear() { this.points = []; }
  toJSON() {
    return { parameter: this.parameter, defaultValue: this.defaultValue, points: this.points.map((p) => ({ ...p })) };
  }
  static fromJSON(data) {
    const lane = new AutomationLane(data.parameter, data.defaultValue);
    for (const point of data.points ?? []) lane.addPoint(point.tick, point.value, point.curve);
    return lane;
  }
}
export class LevelMeter {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.peak = 0;
    this.rms = 0;
    this.peakHold = 0;
    this.peakHoldSamples = Math.round(((options.peakHoldMs ?? 1200) / 1000) * sampleRate);
    this.holdCounter = 0;
    this.decayCoeff = Math.exp(-1 / (0.25 * sampleRate));
    this.clipped = false;
    this.clipCount = 0;
  }
  processSample(value) {
    const abs = Math.abs(value);
    if (abs >= 1) { this.clipped = true; this.clipCount++; }
    if (abs > this.peak) this.peak = abs;
    else this.peak *= this.decayCoeff;
    this.rms = Math.sqrt(0.999 * this.rms * this.rms + 0.001 * value * value);
    if (abs >= this.peakHold) {
      this.peakHold = abs;
      this.holdCounter = this.peakHoldSamples;
    } else if (this.holdCounter > 0) this.holdCounter--;
    else this.peakHold *= this.decayCoeff;
  }
  processBuffer(buffer) {
    for (let i = 0; i < buffer.length; i++) this.processSample(buffer[i]);
    return this.reading();
  }
  reading() {
    return {
      peak: this.peak, peakDb: gainToDb(Math.max(this.peak, 1e-9)),
      rms: this.rms, rmsDb: gainToDb(Math.max(this.rms, 1e-9)),
      peakHold: this.peakHold, clipped: this.clipped, clipCount: this.clipCount,
    };
  }
  reset() {
    this.peak = 0; this.rms = 0; this.peakHold = 0;
    this.clipped = false; this.clipCount = 0; this.holdCounter = 0;
  }
}
export class MixerChannel {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.id = options.id ?? "ch-" + Math.random().toString(36).slice(2, 8);
    this.name = options.name ?? "Channel";
    this.volumeDb = options.volumeDb ?? 0;
    this.pan = clamp(options.pan ?? 0, -1, 1);
    this.muted = options.muted ?? false;
    this.soloed = options.soloed ?? false;
    this.eq = new ParametricEq(sampleRate);
    this.eqRight = new ParametricEq(sampleRate);
    this.sends = new Map();
    this.automation = new Map();
    this.meter = new LevelMeter(sampleRate);
    this.meterRight = new LevelMeter(sampleRate);
    this.volumeSmoother = new ParameterSmoother(sampleRate, 8, dbToGain(this.volumeDb));
    this.panSmoother = new ParameterSmoother(sampleRate, 8, this.pan);
    this.inserts = [];
    this.outputBus = options.outputBus ?? "master";
  }
  setVolumeDb(db) {
    this.volumeDb = clamp(db, -60, 12);
    this.volumeSmoother.setTarget(dbToGain(this.volumeDb));
  }
  setPan(pan) {
    this.pan = clamp(pan, -1, 1);
    this.panSmoother.setTarget(this.pan);
  }
  setSend(busId, levelDb, preFader = false) {
    this.sends.set(busId, { busId, levelDb, gain: dbToGain(levelDb), preFader });
  }
  removeSend(busId) { return this.sends.delete(busId); }
  automationLane(parameter, defaultValue) {
    if (!this.automation.has(parameter)) {
      this.automation.set(parameter, new AutomationLane(parameter, defaultValue));
    }
    return this.automation.get(parameter);
  }
  applyAutomation(tick) {
    if (this.automation.has("volumeDb")) this.setVolumeDb(this.automation.get("volumeDb").valueAt(tick));
    if (this.automation.has("pan")) this.setPan(this.automation.get("pan").valueAt(tick));
    for (const [busId, send] of this.sends) {
      const laneName = "send:" + busId;
      if (this.automation.has(laneName)) {
        send.levelDb = this.automation.get(laneName).valueAt(tick);
        send.gain = dbToGain(send.levelDb);
      }
    }
  }
  addInsert(effect) {
    this.inserts.push(effect);
    return effect;
  }
  processBuffer(buffer, options = {}) {
    const anySolo = options.anySolo ?? false;
    const audible = !this.muted && (!anySolo || this.soloed);
    const length = buffer.length;
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    const sendBuffers = new Map();
    for (const [busId, send] of this.sends) {
      sendBuffers.set(busId, { left: new Float32Array(length), right: new Float32Array(length), preFader: send.preFader });
    }
    let processed = buffer;
    for (const insert of this.inserts) {
      if (typeof insert.processBuffer === "function") processed = insert.processBuffer(processed);
    }
    for (let i = 0; i < length; i++) {
      const gain = this.volumeSmoother.next();
      const pan = this.panSmoother.next();
      const gains = panGains(pan);
      const eqSample = this.eq.process(processed[i]);
      const eqSampleR = this.eqRight.process(processed[i]);
      const dryLeft = eqSample * gains.left;
      const dryRight = eqSampleR * gains.right;
      if (audible) {
        left[i] = dryLeft * gain;
        right[i] = dryRight * gain;
      }
      for (const [busId, send] of this.sends) {
        const target = sendBuffers.get(busId);
        const sendGain = send.gain * (send.preFader ? 1 : gain);
        if (audible || send.preFader) {
          target.left[i] = dryLeft * sendGain;
          target.right[i] = dryRight * sendGain;
        }
      }
      this.meter.processSample(left[i]);
      this.meterRight.processSample(right[i]);
    }
    return { left, right, sends: sendBuffers };
  }
  toJSON() {
    return {
      id: this.id, name: this.name, volumeDb: this.volumeDb, pan: this.pan,
      muted: this.muted, soloed: this.soloed, outputBus: this.outputBus,
      sends: [...this.sends.values()],
      automation: [...this.automation.values()].map((lane) => lane.toJSON()),
    };
  }
}
export class MixerBus {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.id = options.id ?? "bus";
    this.name = options.name ?? "Bus";
    this.volumeDb = options.volumeDb ?? 0;
    this.pan = clamp(options.pan ?? 0, -1, 1);
    this.muted = false;
    this.effects = [];
    this.meter = new LevelMeter(sampleRate);
    this.isReturn = options.isReturn ?? false;
  }
  addEffect(effect) { this.effects.push(effect); return effect; }
  processBuffers(leftBuf, rightBuf) {
    let left = leftBuf;
    let right = rightBuf;
    for (const effect of this.effects) {
      if (typeof effect.processStereoBuffers === "function") {
        const out = effect.processStereoBuffers(left, right);
        left = out.left.slice(0, leftBuf.length);
        right = out.right.slice(0, rightBuf.length);
      } else if (typeof effect.processBuffer === "function") {
        left = effect.processBuffer(left);
        right = effect.processBuffer(right);
      } else if (typeof effect.processStereo === "function") {
        const newLeft = new Float32Array(left.length);
        const newRight = new Float32Array(right.length);
        for (let i = 0; i < left.length; i++) {
          const out = effect.processStereo(left[i], right[i]);
          newLeft[i] = out.left;
          newRight[i] = out.right;
        }
        left = newLeft;
        right = newRight;
      }
    }
    const gain = this.muted ? 0 : dbToGain(this.volumeDb);
    const gains = panGains(this.pan);
    const outLeft = new Float32Array(left.length);
    const outRight = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) {
      outLeft[i] = left[i] * gain * (this.pan === 0 ? 1 : gains.left * Math.SQRT2);
      outRight[i] = right[i] * gain * (this.pan === 0 ? 1 : gains.right * Math.SQRT2);
      this.meter.processSample(Math.max(Math.abs(outLeft[i]), Math.abs(outRight[i])));
    }
    return { left: outLeft, right: outRight };
  }
}
export class Mixer {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.channels = [];
    this.buses = new Map();
    this.masterVolumeDb = options.masterVolumeDb ?? 0;
    this.masterCompressor = new Compressor(sampleRate, { thresholdDb: -14, ratio: 2.5, attackMs: 12, releaseMs: 180, makeupDb: 1 });
    this.masterLimiter = new Limiter(sampleRate, { ceilingDb: -0.3, lookaheadMs: 0 });
    this.useMasterChain = options.useMasterChain ?? true;
    this.masterMeter = new LevelMeter(sampleRate);
    this.addBus({ id: "master", name: "Master" });
  }
  addChannel(options = {}) {
    const channel = new MixerChannel(this.sampleRate, options);
    this.channels.push(channel);
    return channel;
  }
  removeChannel(id) {
    const before = this.channels.length;
    this.channels = this.channels.filter((c) => c.id !== id);
    return this.channels.length !== before;
  }
  getChannel(id) { return this.channels.find((c) => c.id === id) ?? null; }
  addBus(options = {}) {
    const bus = new MixerBus(this.sampleRate, options);
    this.buses.set(bus.id, bus);
    return bus;
  }
  getBus(id) { return this.buses.get(id) ?? null; }
  anySolo() { return this.channels.some((c) => c.soloed); }
  mix(channelBuffers, options = {}) {
    let length = 0;
    for (const buffer of channelBuffers.values()) length = Math.max(length, buffer.length);
    if (length === 0) return { left: new Float32Array(0), right: new Float32Array(0) };
    const busInputs = new Map();
    const ensureBus = (busId) => {
      if (!busInputs.has(busId)) busInputs.set(busId, { left: new Float32Array(length), right: new Float32Array(length) });
      return busInputs.get(busId);
    };
    const solo = this.anySolo();
    for (const channel of this.channels) {
      const buffer = channelBuffers.get(channel.id);
      if (!buffer) continue;
      if (options.tick !== undefined) channel.applyAutomation(options.tick);
      const padded = buffer.length === length ? buffer : padBuffer(buffer, length);
      const result = channel.processBuffer(padded, { anySolo: solo });
      const destination = ensureBus(channel.outputBus);
      addInto(destination.left, result.left);
      addInto(destination.right, result.right);
      for (const [busId, sendBuffer] of result.sends) {
        const sendDest = ensureBus(busId);
        addInto(sendDest.left, sendBuffer.left);
        addInto(sendDest.right, sendBuffer.right);
      }
    }
    const masterInput = ensureBus("master");
    for (const [busId, input] of busInputs) {
      if (busId === "master") continue;
      const bus = this.buses.get(busId);
      if (!bus) continue;
      const processed = bus.processBuffers(input.left, input.right);
      addInto(masterInput.left, processed.left);
      addInto(masterInput.right, processed.right);
    }
    let { left, right } = masterInput;
    const masterGain = dbToGain(this.masterVolumeDb);
    const outLeft = new Float32Array(length);
    const outRight = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      let l = left[i] * masterGain;
      let r = right[i] * masterGain;
      if (this.useMasterChain) {
        const compressed = this.masterCompressor.processStereo(l, r);
        l = compressed.left;
        r = compressed.right;
        l = this.masterLimiter.process(l);
        r = this.masterLimiter.process(r);
      }
      outLeft[i] = l;
      outRight[i] = r;
      this.masterMeter.processSample(Math.max(Math.abs(l), Math.abs(r)));
    }
    return { left: outLeft, right: outRight };
  }
  resetMeters() {
    this.masterMeter.reset();
    for (const channel of this.channels) { channel.meter.reset(); channel.meterRight.reset(); }
    for (const bus of this.buses.values()) bus.meter.reset();
  }
  toJSON() {
    return {
      masterVolumeDb: this.masterVolumeDb,
      channels: this.channels.map((c) => c.toJSON()),
      buses: [...this.buses.values()].map((b) => ({ id: b.id, name: b.name, volumeDb: b.volumeDb, isReturn: b.isReturn })),
    };
  }
}
function padBuffer(buffer, length) {
  const out = new Float32Array(length);
  out.set(buffer.subarray(0, Math.min(buffer.length, length)));
  return out;
}
function addInto(target, source) {
  const count = Math.min(target.length, source.length);
  for (let i = 0; i < count; i++) target[i] += source[i];
}
export class SidechainDucker {
  constructor(sampleRate, params = {}) {
    this.compressor = new Compressor(sampleRate, {
      thresholdDb: params.thresholdDb ?? -24, ratio: params.ratio ?? 8,
      attackMs: params.attackMs ?? 3, releaseMs: params.releaseMs ?? 160,
      kneeDb: 4, makeupDb: 0,
    });
    this.amount = clamp(params.amount ?? 1, 0, 1);
  }
  processBuffer(target, sidechain) {
    const out = new Float32Array(target.length);
    for (let i = 0; i < target.length; i++) {
      const ducked = this.compressor.process(target[i], sidechain[i] ?? 0);
      out[i] = target[i] * (1 - this.amount) + ducked * this.amount;
    }
    return out;
  }
  gainReductionDb() { return this.compressor.gainReductionDb; }
}
export function analyzeMix(left, right) {
  const peakL = bufferPeak(left);
  const peakR = bufferPeak(right);
  const rmsL = bufferRms(left);
  const rmsR = bufferRms(right);
  let correlationNumerator = 0;
  let energyL = 0;
  let energyR = 0;
  const count = Math.min(left.length, right.length);
  for (let i = 0; i < count; i++) {
    correlationNumerator += left[i] * right[i];
    energyL += left[i] * left[i];
    energyR += right[i] * right[i];
  }
  const correlation = energyL > 0 && energyR > 0
    ? correlationNumerator / Math.sqrt(energyL * energyR) : 0;
  const balance = rmsL + rmsR > 0 ? (rmsR - rmsL) / (rmsL + rmsR) : 0;
  return {
    peakDb: gainToDb(Math.max(peakL, peakR, 1e-9)),
    rmsDb: gainToDb(Math.max((rmsL + rmsR) / 2, 1e-9)),
    crestFactorDb: gainToDb(Math.max(peakL, peakR, 1e-9)) - gainToDb(Math.max((rmsL + rmsR) / 2, 1e-9)),
    correlation, balance,
    monoCompatible: correlation > 0.2,
    clipped: peakL >= 1 || peakR >= 1,
  };
}
export function loudnessEstimate(left, right) {
  const rms = Math.sqrt((bufferRms(left) ** 2 + bufferRms(right) ** 2) / 2);
  return gainToDb(Math.max(rms, 1e-9)) - 3;
}
