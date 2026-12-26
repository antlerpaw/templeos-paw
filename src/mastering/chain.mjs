import { analyzeAudio } from "./analyzer.mjs";
import { Biquad, ParametricEQ, butterworthCascade, dcBlocker, rumbleFilter } from "./biquad.mjs";
import { MultibandCompressor } from "./crossover.mjs";
import { Ditherer } from "./dither.mjs";
import { Compressor, Limiter, NoiseGate } from "./dynamics.mjs";
import { analyzeLoudness, normalizeToLufs } from "./loudness.mjs";
import { DeEsser, Saturator } from "./saturation.mjs";
import { StereoWidener } from "./stereo.mjs";
import { assertSampleRate, clamp, dbToLin, linToDb, peakOf, rmsOf, validateChannels } from "./util.mjs";

export const MASTERING_PRESETS = {
  streaming: {
    name: "Streaming",
    targetLufs: -14,
    ceilingDbTp: -1,
    eq: [
      { type: "highpass", freq: 25, q: 0.7071, gainDb: 0 },
      { type: "lowshelf", freq: 90, q: 0.6, gainDb: 1 },
      { type: "peaking", freq: 300, q: 1, gainDb: -1 },
      { type: "highshelf", freq: 10000, q: 0.5, gainDb: 1.5 },
    ],
    compressor: { thresholdDb: -16, ratio: 2.5, attackMs: 15, releaseMs: 140, kneeDb: 8 },
    multiband: { enabled: true, crossoverFreqs: [120, 900, 4500] },
    saturation: { type: "tape", driveDb: 3, mix: 0.35 },
    widener: { width: 1.08, bassMonoFreq: 120 },
    deEsser: { enabled: true, freq: 6800, thresholdDb: -24, reductionDb: 5 },
    limiter: { ceilingDb: -1, releaseMs: 80, lookaheadMs: 2 },
  },
  loudClub: {
    name: "Loud Club",
    targetLufs: -8,
    ceilingDbTp: -0.5,
    eq: [
      { type: "highpass", freq: 28, q: 0.7071, gainDb: 0 },
      { type: "lowshelf", freq: 70, q: 0.7, gainDb: 2.5 },
      { type: "peaking", freq: 250, q: 1, gainDb: -2 },
      { type: "peaking", freq: 3500, q: 1, gainDb: 1.5 },
      { type: "highshelf", freq: 12000, q: 0.5, gainDb: 2 },
    ],
    compressor: { thresholdDb: -14, ratio: 4, attackMs: 8, releaseMs: 100, kneeDb: 6 },
    multiband: { enabled: true, crossoverFreqs: [100, 700, 3500] },
    saturation: { type: "tape", driveDb: 6, mix: 0.5 },
    widener: { width: 1.15, bassMonoFreq: 140 },
    deEsser: { enabled: true, freq: 7000, thresholdDb: -22, reductionDb: 7 },
    limiter: { ceilingDb: -0.5, releaseMs: 60, lookaheadMs: 2 },
  },
  acoustic: {
    name: "Acoustic Transparent",
    targetLufs: -16,
    ceilingDbTp: -1.5,
    eq: [
      { type: "highpass", freq: 20, q: 0.7071, gainDb: 0 },
      { type: "peaking", freq: 400, q: 1.2, gainDb: -0.7 },
      { type: "highshelf", freq: 14000, q: 0.4, gainDb: 0.8 },
    ],
    compressor: { thresholdDb: -20, ratio: 1.8, attackMs: 30, releaseMs: 220, kneeDb: 10 },
    multiband: { enabled: false, crossoverFreqs: [150, 1000, 5000] },
    saturation: { type: "tube", driveDb: 2, mix: 0.2 },
    widener: { width: 1.02, bassMonoFreq: 90 },
    deEsser: { enabled: true, freq: 6500, thresholdDb: -26, reductionDb: 4 },
    limiter: { ceilingDb: -1.5, releaseMs: 120, lookaheadMs: 3 },
  },
  podcast: {
    name: "Podcast Voice",
    targetLufs: -16,
    ceilingDbTp: -1,
    eq: [
      { type: "highpass", freq: 75, q: 0.7071, gainDb: 0 },
      { type: "peaking", freq: 250, q: 1, gainDb: -2 },
      { type: "peaking", freq: 3000, q: 0.9, gainDb: 2 },
      { type: "highshelf", freq: 9000, q: 0.5, gainDb: 1 },
    ],
    compressor: { thresholdDb: -20, ratio: 3.5, attackMs: 6, releaseMs: 120, kneeDb: 6 },
    multiband: { enabled: false, crossoverFreqs: [200, 1500] },
    saturation: { type: "tube", driveDb: 2.5, mix: 0.25 },
    widener: { width: 0.9, bassMonoFreq: 200 },
    deEsser: { enabled: true, freq: 6200, thresholdDb: -20, reductionDb: 9 },
    limiter: { ceilingDb: -1, releaseMs: 80, lookaheadMs: 2 },
    gate: { thresholdDb: -48, rangeDb: 35 },
  },
  vinyl: {
    name: "Vinyl Warm",
    targetLufs: -14,
    ceilingDbTp: -1.5,
    eq: [
      { type: "highpass", freq: 30, q: 0.7071, gainDb: 0 },
      { type: "lowpass", freq: 17000, q: 0.7071, gainDb: 0 },
      { type: "lowshelf", freq: 100, q: 0.6, gainDb: 1.2 },
      { type: "highshelf", freq: 9000, q: 0.5, gainDb: -1 },
    ],
    compressor: { thresholdDb: -17, ratio: 2.2, attackMs: 20, releaseMs: 180, kneeDb: 8 },
    multiband: { enabled: true, crossoverFreqs: [140, 1000, 5000] },
    saturation: { type: "tape", driveDb: 5, mix: 0.45 },
    widener: { width: 0.95, bassMonoFreq: 180 },
    deEsser: { enabled: true, freq: 7000, thresholdDb: -24, reductionDb: 6 },
    limiter: { ceilingDb: -1.5, releaseMs: 100, lookaheadMs: 2 },
  },
  broadcast: {
    name: "Broadcast EBU R128",
    targetLufs: -23,
    ceilingDbTp: -1,
    eq: [
      { type: "highpass", freq: 35, q: 0.7071, gainDb: 0 },
      { type: "peaking", freq: 300, q: 1, gainDb: -1 },
      { type: "highshelf", freq: 10000, q: 0.5, gainDb: 1 },
    ],
    compressor: { thresholdDb: -18, ratio: 3, attackMs: 10, releaseMs: 150, kneeDb: 8 },
    multiband: { enabled: true, crossoverFreqs: [120, 900, 4500] },
    saturation: { type: "tanh", driveDb: 2, mix: 0.2 },
    widener: { width: 1.0, bassMonoFreq: 120 },
    deEsser: { enabled: true, freq: 6600, thresholdDb: -24, reductionDb: 6 },
    limiter: { ceilingDb: -1, releaseMs: 90, lookaheadMs: 3 },
  },
};

export function listPresets() {
  return Object.entries(MASTERING_PRESETS).map(([id, preset]) => ({
    id,
    name: preset.name,
    targetLufs: preset.targetLufs,
    ceilingDbTp: preset.ceilingDbTp,
  }));
}

export function getPreset(id) {
  const preset = MASTERING_PRESETS[id];
  if (!preset) throw new RangeError(`unknown preset ${id}`);
  return JSON.parse(JSON.stringify(preset));
}

export class GainStage {
  constructor(name, gainDb = 0) {
    this.name = name;
    this.gainDb = gainDb;
    this.inputPeakDb = -Infinity;
    this.outputPeakDb = -Infinity;
    this.inputRmsDb = -Infinity;
    this.outputRmsDb = -Infinity;
  }
  process(channelData) {
    const chans = validateChannels(channelData);
    this.inputPeakDb = Math.max(...chans.map((ch) => linToDb(peakOf(ch))));
    this.inputRmsDb = Math.max(...chans.map((ch) => linToDb(rmsOf(ch))));
    const gain = dbToLin(this.gainDb);
    const out = chans.map((ch) => {
      const result = new Float32Array(ch.length);
      for (let i = 0; i < ch.length; i++) result[i] = ch[i] * gain;
      return result;
    });
    this.outputPeakDb = Math.max(...out.map((ch) => linToDb(peakOf(ch))));
    this.outputRmsDb = Math.max(...out.map((ch) => linToDb(rmsOf(ch))));
    return out;
  }
  report() {
    return {
      name: this.name,
      gainDb: this.gainDb,
      inputPeakDb: this.inputPeakDb,
      outputPeakDb: this.outputPeakDb,
      inputRmsDb: this.inputRmsDb,
      outputRmsDb: this.outputRmsDb,
      headroomDb: -this.outputPeakDb,
    };
  }
}

export function gainStagingReport(channelData, stagesDb) {
  let current = validateChannels(channelData);
  const reports = [];
  for (const [name, gainDb] of Object.entries(stagesDb)) {
    const stage = new GainStage(name, gainDb);
    current = stage.process(current);
    reports.push(stage.report());
  }
  return { channels: current, stages: reports };
}

export function removeDcOffset(channelData) {
  return validateChannels(channelData).map((ch) => {
    let mean = 0;
    for (let i = 0; i < ch.length; i++) mean += ch[i];
    mean /= Math.max(ch.length, 1);
    const out = new Float32Array(ch.length);
    for (let i = 0; i < ch.length; i++) out[i] = ch[i] - mean;
    return out;
  });
}

export function applyDcAndRumble(channelData, sampleRate, options = {}) {
  const chans = validateChannels(channelData);
  const dcFreq = options.dcFreq ?? 5;
  const rumbleFreq = options.rumbleFreq ?? 25;
  return chans.map((ch) => {
    let current = dcBlocker(sampleRate, dcFreq).process(ch);
    if (rumbleFreq > 0) {
      current = rumbleFilter(sampleRate, rumbleFreq, options.rumbleOrder ?? 4).process(current);
    }
    return current;
  });
}

export class MasteringChain {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 48000);
    const preset = options.preset ? getPreset(options.preset) : null;
    this.config = mergeConfig(preset ?? {}, options.config ?? options);
    this.config.sampleRate = this.sampleRate;
    this.history = [];
  }
  static fromPreset(presetId, sampleRate = 48000, overrides = {}) {
    return new MasteringChain({ preset: presetId, sampleRate, config: overrides });
  }
  process(channelData, options = {}) {
    const input = validateChannels(channelData);
    const cfg = this.config;
    const stages = [];
    const record = (name, before, after, extra = {}) => {
      stages.push({
        name,
        inputPeakDb: Math.max(...before.map((ch) => linToDb(peakOf(ch)))),
        outputPeakDb: Math.max(...after.map((ch) => linToDb(peakOf(ch)))),
        inputRmsDb: Math.max(...before.map((ch) => linToDb(rmsOf(ch)))),
        outputRmsDb: Math.max(...after.map((ch) => linToDb(rmsOf(ch)))),
        ...extra,
      });
    };
    let current = input.map((ch) => Float32Array.from(ch));
    let before = current;
    if (cfg.inputGainDb) {
      current = new GainStage("inputGain", cfg.inputGainDb).process(current);
      record("inputGain", before, current, { gainDb: cfg.inputGainDb });
      before = current;
    }
    if (cfg.dcFilter !== false) {
      current = applyDcAndRumble(current, this.sampleRate, {
        dcFreq: cfg.dcFreq ?? 5,
        rumbleFreq: cfg.rumbleFreq ?? 22,
      });
      record("dcRumbleFilter", before, current);
      before = current;
    }
    if (cfg.gate) {
      current = current.map((ch) =>
        new NoiseGate({ sampleRate: this.sampleRate, ...cfg.gate }).process(ch),
      );
      record("gate", before, current);
      before = current;
    }
    if (cfg.eq && cfg.eq.length > 0) {
      const eq = new ParametricEQ(this.sampleRate, cfg.eq);
      current = eq.processChannels(current);
      record("parametricEq", before, current, { bands: cfg.eq.length });
      before = current;
    }
    if (cfg.deEsser && cfg.deEsser.enabled !== false) {
      const deEsser = new DeEsser({ sampleRate: this.sampleRate, ...cfg.deEsser });
      current = deEsser.processChannels(current);
      record("deEsser", before, current, { maxReductionDb: deEsser.maxReductionDb });
      before = current;
    }
    if (cfg.saturation) {
      const saturator = new Saturator({ sampleRate: this.sampleRate, ...cfg.saturation });
      current = saturator.processChannels(current);
      record("saturation", before, current, { type: cfg.saturation.type });
      before = current;
    }
    if (cfg.multiband && cfg.multiband.enabled) {
      const multiband = new MultibandCompressor({
        sampleRate: this.sampleRate,
        ...cfg.multiband,
      });
      current = multiband.processChannels(current);
      record("multibandCompressor", before, current, {
        bandGainReductionDb: [...multiband.lastGainReductionDb],
      });
      before = current;
    }
    if (cfg.compressor) {
      const compressor = new Compressor({ sampleRate: this.sampleRate, ...cfg.compressor });
      current = compressor.processChannels(current);
      record("compressor", before, current, {
        maxGainReductionDb: compressor.maxGainReductionDb,
      });
      before = current;
    }
    if (cfg.widener && current.length >= 2) {
      const widener = new StereoWidener({ sampleRate: this.sampleRate, ...cfg.widener });
      current = widener.processChannels(current);
      record("stereoWidener", before, current, { width: cfg.widener.width });
      before = current;
    }
    if (cfg.targetLufs !== undefined && cfg.targetLufs !== null && options.normalize !== false) {
      const normalized = normalizeToLufs(
        current,
        this.sampleRate,
        cfg.targetLufs,
        cfg.ceilingDbTp ?? cfg.limiter?.ceilingDb ?? -1,
      );
      current = normalized.channels;
      record("loudnessNormalize", before, current, {
        gainDb: normalized.gainDb,
        limitedByCeiling: normalized.limitedByCeiling,
        targetLufs: cfg.targetLufs,
      });
      before = current;
    }
    if (cfg.limiter) {
      const limiter = new Limiter({ sampleRate: this.sampleRate, ...cfg.limiter });
      current = limiter.processChannels(current);
      record("limiter", before, current, {
        ceilingDb: cfg.limiter.ceilingDb,
        gainReductionDb: limiter.gainReductionDb,
        latencySamples: limiter.latencySamples(),
      });
      before = current;
    }
    if (cfg.outputGainDb) {
      current = new GainStage("outputGain", cfg.outputGainDb).process(current);
      record("outputGain", before, current, { gainDb: cfg.outputGainDb });
      before = current;
    }
    let ditherInfo = null;
    if (cfg.dither) {
      const ditherer = new Ditherer({
        bits: cfg.dither.bits ?? 16,
        type: cfg.dither.type ?? "tpdf",
        shaping: cfg.dither.shaping ?? "fWeighted",
      });
      current = ditherer.processChannels(current);
      ditherInfo = { bits: ditherer.bits, type: ditherer.type, shaping: ditherer.shaping };
      record("dither", before, current, ditherInfo);
    }
    const analysisBefore = analyzeLoudness(input, this.sampleRate);
    const analysisAfter = analyzeLoudness(current, this.sampleRate);
    const result = {
      channels: current,
      sampleRate: this.sampleRate,
      stages,
      dither: ditherInfo,
      before: analysisBefore,
      after: analysisAfter,
      config: JSON.parse(JSON.stringify(cfg)),
    };
    this.history.push(result);
    return result;
  }
  analyze(channelData) {
    return analyzeAudio(channelData, this.sampleRate);
  }
}

export function mergeConfig(base, overrides) {
  const out = { ...base };
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (key === "preset" || key === "config" || key === "sampleRate") continue;
    if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      typeof out[key] === "object" &&
      out[key] !== null &&
      !Array.isArray(out[key])
    ) {
      out[key] = { ...out[key], ...value };
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function masterAudio(channelData, sampleRate, presetId = "streaming", overrides = {}) {
  const chain = MasteringChain.fromPreset(presetId, sampleRate, overrides);
  return chain.process(channelData);
}

export function suggestMasteringSettings(analysis) {
  const suggestions = [];
  const loudness = analysis.loudness ?? analysis;
  if (loudness.integratedLufs < -20) {
    suggestions.push({ parameter: "targetGainDb", value: -14 - loudness.integratedLufs, reason: "quiet integrated loudness" });
  }
  if (loudness.truePeakDb > -0.5) {
    suggestions.push({ parameter: "ceilingDbTp", value: -1, reason: "true peak close to clipping" });
  }
  if (analysis.stereo && analysis.stereo.correlation < 0.2) {
    suggestions.push({ parameter: "width", value: 0.85, reason: "low stereo correlation" });
  }
  if (analysis.spectralBalance) {
    const bass = analysis.spectralBalance.find((b) => b.name === "bass");
    const air = analysis.spectralBalance.find((b) => b.name === "air");
    if (bass && bass.relativeDb === 0) {
      suggestions.push({ parameter: "bassShelfDb", value: -1.5, reason: "bass dominates spectrum" });
    }
    if (air && air.relativeDb < -35) {
      suggestions.push({ parameter: "airShelfDb", value: 2, reason: "little air energy" });
    }
  }
  return suggestions;
}

export function fadeMaster(channelData, sampleRate, fadeInMs = 10, fadeOutMs = 50) {
  const chans = validateChannels(channelData);
  const fadeInSamples = Math.round((fadeInMs / 1000) * sampleRate);
  const fadeOutSamples = Math.round((fadeOutMs / 1000) * sampleRate);
  return chans.map((ch) => {
    const out = Float32Array.from(ch);
    const inCount = Math.min(fadeInSamples, out.length);
    for (let i = 0; i < inCount; i++) {
      const t = inCount <= 1 ? 1 : i / (inCount - 1);
      out[i] *= 0.5 - 0.5 * Math.cos(Math.PI * t);
    }
    const outCount = Math.min(fadeOutSamples, out.length);
    const start = out.length - outCount;
    for (let i = 0; i < outCount; i++) {
      const t = outCount <= 1 ? 0 : 1 - i / (outCount - 1);
      out[start + i] *= 0.5 - 0.5 * Math.cos(Math.PI * t);
    }
    return out;
  });
}

export function headroomDb(channelData) {
  const chans = validateChannels(channelData);
  const peak = Math.max(...chans.map((ch) => peakOf(ch)));
  return -linToDb(peak);
}

export function clampCeiling(channelData, ceilingDb = -0.3) {
  const ceiling = dbToLin(ceilingDb);
  return validateChannels(channelData).map((ch) => {
    const out = new Float32Array(ch.length);
    for (let i = 0; i < ch.length; i++) out[i] = clamp(ch[i], -ceiling, ceiling);
    return out;
  });
}

export { Biquad, butterworthCascade };
