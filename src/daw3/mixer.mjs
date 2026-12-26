import { Biquad, Compressor } from "./dsp.mjs";
import { clamp, clamp01, dbToGain, gainToDb, panGains, rms, peak } from "./util.mjs";
export class AutomationLane {
  constructor(parameter = "gainDb", defaultValue = 0) {
    this.parameter = parameter;
    this.defaultValue = defaultValue;
    this.points = [];
    this.enabled = true;
  }
  addPoint(timeSeconds, value, curve = "linear") {
    const existing = this.points.findIndex((p) => Math.abs(p.time - timeSeconds) < 1e-6);
    if (existing >= 0) this.points[existing] = { time: timeSeconds, value, curve };
    else {
      this.points.push({ time: timeSeconds, value, curve });
      this.points.sort((a, b) => a.time - b.time);
    }
    return this;
  }
  removePoint(timeSeconds, tolerance = 0.01) {
    const idx = this.points.findIndex((p) => Math.abs(p.time - timeSeconds) <= tolerance);
    if (idx >= 0) this.points.splice(idx, 1);
    return idx >= 0;
  }
  clear() {
    this.points.length = 0;
  }
  valueAt(timeSeconds) {
    if (!this.enabled || !this.points.length) return this.defaultValue;
    if (timeSeconds <= this.points[0].time) return this.points[0].value;
    const last = this.points[this.points.length - 1];
    if (timeSeconds >= last.time) return last.value;
    for (let i = 1; i < this.points.length; i++) {
      const prev = this.points[i - 1];
      const cur = this.points[i];
      if (timeSeconds <= cur.time) {
        if (cur.curve === "hold" || prev.curve === "hold") return prev.value;
        const t = (timeSeconds - prev.time) / Math.max(1e-9, cur.time - prev.time);
        let shaped = t;
        if (cur.curve === "exponential") shaped = 1 - Math.pow(1 - t, 3);
        else if (cur.curve === "sCurve") shaped = t * t * (3 - 2 * t);
        else if (cur.curve === "logarithmic") shaped = Math.pow(t, 2.2);
        return prev.value + (cur.value - prev.value) * shaped;
      }
    }
    return last.value;
  }
  renderTrajectory(startSeconds, frames, sampleRate) {
    const out = new Float32Array(frames);
    for (let i = 0; i < frames; i++) out[i] = this.valueAt(startSeconds + i / sampleRate);
    return out;
  }
  toJSON() {
    return { parameter: this.parameter, defaultValue: this.defaultValue, enabled: this.enabled, points: this.points.map((p) => ({ ...p })) };
  }
  static fromJSON(data) {
    const lane = new AutomationLane(data.parameter, data.defaultValue);
    lane.enabled = data.enabled ?? true;
    lane.points = (data.points ?? []).map((p) => ({ ...p }));
    return lane;
  }
}
export class MixerChannel {
  constructor(opts = {}) {
    this.id = opts.id ?? `ch-${Math.floor(Math.random() * 1e9)}`;
    this.name = opts.name ?? "channel";
    this.gainDb = opts.gainDb ?? 0;
    this.pan = clamp(opts.pan ?? 0, -1, 1);
    this.muted = opts.muted ?? false;
    this.soloed = opts.soloed ?? false;
    this.sends = { delay: opts.sends?.delay ?? 0, reverb: opts.sends?.reverb ?? 0, ...(opts.sends ?? {}) };
    this.sampleRate = opts.sampleRate ?? 48000;
    this.eqLow = new Biquad(this.sampleRate).set("lowshelf", 120, 0.8, opts.eqLowDb ?? 0);
    this.eqMid = new Biquad(this.sampleRate).set("peaking", 1000, 1.0, opts.eqMidDb ?? 0);
    this.eqHigh = new Biquad(this.sampleRate).set("highshelf", 8000, 0.8, opts.eqHighDb ?? 0);
    this.eqLowR = new Biquad(this.sampleRate).set("lowshelf", 120, 0.8, opts.eqLowDb ?? 0);
    this.eqMidR = new Biquad(this.sampleRate).set("peaking", 1000, 1.0, opts.eqMidDb ?? 0);
    this.eqHighR = new Biquad(this.sampleRate).set("highshelf", 8000, 0.8, opts.eqHighDb ?? 0);
    this.compressor = new Compressor(this.sampleRate);
    this.compressorEnabled = opts.compressorEnabled ?? false;
    if (opts.compressor) this.compressor.set(opts.compressor);
    this.automation = new Map();
    this.meterPeak = 0;
    this.meterRms = 0;
  }
  setEq(band, gainDb, frequency = null, q = null) {
    const filters = { low: [this.eqLow, this.eqLowR], mid: [this.eqMid, this.eqMidR], high: [this.eqHigh, this.eqHighR] };
    const pair = filters[band];
    if (!pair) throw new Error(`unknown eq band: ${band}`);
    for (const f of pair) f.set(f.type, frequency ?? f.frequency, q ?? f.q, gainDb);
    return this;
  }
  automationLane(parameter, defaultValue = 0) {
    if (!this.automation.has(parameter)) this.automation.set(parameter, new AutomationLane(parameter, defaultValue));
    return this.automation.get(parameter);
  }
  parameterAt(parameter, timeSeconds, fallback) {
    const lane = this.automation.get(parameter);
    if (!lane || !lane.points.length) return fallback;
    return lane.valueAt(timeSeconds);
  }
  processBlock(left, right, startSeconds = 0, anySolo = false) {
    const frames = left.length;
    const outL = new Float32Array(frames);
    const outR = new Float32Array(frames);
    const audible = !this.muted && (!anySolo || this.soloed);
    if (!audible) {
      this.meterPeak = 0;
      this.meterRms = 0;
      return { left: outL, right: outR };
    }
    for (let i = 0; i < frames; i++) {
      const time = startSeconds + i / this.sampleRate;
      const gainDb = this.parameterAt("gainDb", time, this.gainDb);
      const pan = clamp(this.parameterAt("pan", time, this.pan), -1, 1);
      const gain = dbToGain(gainDb);
      const pg = panGains(pan);
      let l = this.eqHigh.process(this.eqMid.process(this.eqLow.process(left[i])));
      let r = this.eqHighR.process(this.eqMidR.process(this.eqLowR.process(right[i])));
      if (this.compressorEnabled) {
        l = this.compressor.process(l);
        r = l === r ? l : r * (Math.abs(l) > 0 ? 1 : 1);
      }
      outL[i] = l * gain * pg.left * 1.4142;
      outR[i] = r * gain * pg.right * 1.4142;
    }
    this.meterPeak = Math.max(peak(outL), peak(outR));
    this.meterRms = Math.sqrt((rms(outL) ** 2 + rms(outR) ** 2) / 2);
    return { left: outL, right: outR };
  }
  sendAmountsAt(timeSeconds = 0) {
    return {
      delay: clamp01(this.parameterAt("sendDelay", timeSeconds, this.sends.delay)),
      reverb: clamp01(this.parameterAt("sendReverb", timeSeconds, this.sends.reverb)),
    };
  }
  toJSON() {
    return {
      id: this.id,
      name: this.name,
      gainDb: this.gainDb,
      pan: this.pan,
      muted: this.muted,
      soloed: this.soloed,
      sends: { ...this.sends },
      automation: Array.from(this.automation.values()).map((lane) => lane.toJSON()),
    };
  }
  static fromJSON(data, sampleRate = 48000) {
    const ch = new MixerChannel({ ...data, sampleRate });
    for (const laneData of data.automation ?? []) {
      ch.automation.set(laneData.parameter, AutomationLane.fromJSON(laneData));
    }
    return ch;
  }
}
export class Mixer {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.channels = [];
    this.masterGainDb = 0;
    this.masterLimiterCeiling = 0.98;
    this.masterAutomation = new AutomationLane("masterGainDb", 0);
  }
  addChannel(opts = {}) {
    const channel = opts instanceof MixerChannel ? opts : new MixerChannel({ ...opts, sampleRate: this.sampleRate });
    this.channels.push(channel);
    return channel;
  }
  removeChannel(id) {
    const idx = this.channels.findIndex((c) => c.id === id);
    if (idx < 0) return false;
    this.channels.splice(idx, 1);
    return true;
  }
  getChannel(idOrName) {
    return this.channels.find((c) => c.id === idOrName || c.name === idOrName) ?? null;
  }
  anySolo() {
    return this.channels.some((c) => c.soloed);
  }
  mixBlocks(channelBlocks, startSeconds = 0) {
    const frames = channelBlocks[0]?.left.length ?? 0;
    const mixL = new Float32Array(frames);
    const mixR = new Float32Array(frames);
    const sendDelayL = new Float32Array(frames);
    const sendDelayR = new Float32Array(frames);
    const sendReverbL = new Float32Array(frames);
    const sendReverbR = new Float32Array(frames);
    const anySolo = this.anySolo();
    channelBlocks.forEach((block, idx) => {
      const channel = this.channels[idx];
      if (!channel || !block) return;
      const processed = channel.processBlock(block.left, block.right, startSeconds, anySolo);
      const sends = channel.sendAmountsAt(startSeconds);
      for (let i = 0; i < frames; i++) {
        mixL[i] += processed.left[i];
        mixR[i] += processed.right[i];
        sendDelayL[i] += processed.left[i] * sends.delay;
        sendDelayR[i] += processed.right[i] * sends.delay;
        sendReverbL[i] += processed.left[i] * sends.reverb;
        sendReverbR[i] += processed.right[i] * sends.reverb;
      }
    });
    const masterDb = this.masterAutomation.points.length ? this.masterAutomation.valueAt(startSeconds) : this.masterGainDb;
    const masterGain = dbToGain(masterDb);
    for (let i = 0; i < frames; i++) {
      mixL[i] = this.limit(mixL[i] * masterGain);
      mixR[i] = this.limit(mixR[i] * masterGain);
    }
    return {
      left: mixL,
      right: mixR,
      sends: {
        delay: { left: sendDelayL, right: sendDelayR },
        reverb: { left: sendReverbL, right: sendReverbR },
      },
    };
  }
  limit(x) {
    const ceiling = this.masterLimiterCeiling;
    if (Math.abs(x) <= ceiling) return x;
    return Math.sign(x) * (ceiling + (1 - ceiling) * Math.tanh((Math.abs(x) - ceiling) / Math.max(0.01, 1 - ceiling)));
  }
  analyze(left, right) {
    const peakValue = Math.max(peak(left), peak(right));
    const rmsValue = Math.sqrt((rms(left) ** 2 + rms(right) ** 2) / 2);
    let correlation = 0;
    let energyL = 0;
    let energyR = 0;
    for (let i = 0; i < left.length; i++) {
      correlation += left[i] * right[i];
      energyL += left[i] * left[i];
      energyR += right[i] * right[i];
    }
    correlation /= Math.sqrt(Math.max(1e-12, energyL * energyR));
    return {
      peak: peakValue,
      peakDb: gainToDb(peakValue),
      rms: rmsValue,
      rmsDb: gainToDb(rmsValue),
      crestDb: gainToDb(peakValue) - gainToDb(rmsValue),
      correlation,
      truePeakEstimate: peakValue * 1.02,
    };
  }
  normalizeMix(left, right, targetPeakDb = -1) {
    const currentPeak = Math.max(peak(left), peak(right));
    if (currentPeak === 0) return { left, right, gainDb: 0 };
    const gainDb = targetPeakDb - gainToDb(currentPeak);
    const gain = dbToGain(gainDb);
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) outL[i] = left[i] * gain;
    for (let i = 0; i < right.length; i++) outR[i] = right[i] * gain;
    return { left: outL, right: outR, gainDb };
  }
  toJSON() {
    return {
      masterGainDb: this.masterGainDb,
      channels: this.channels.map((c) => c.toJSON()),
      masterAutomation: this.masterAutomation.toJSON(),
    };
  }
}
