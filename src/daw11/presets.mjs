import { SeededRandom, clamp, clamp01, deepFreeze, lerp } from "./util.mjs";
import { defaultPedals, glissandoPedals, normalizePedals, pedalDiagram } from "./tuning.mjs";
export const PRESET_PARAMETER_RANGES = {
  brightness: [0, 1],
  t60Scale: [0.1, 3],
  pluckPosition: [0.02, 0.5],
  sympathetic: [0, 1],
  bodyGain: [0, 1],
  masterGain: [0.05, 1.6],
  reverbWet: [0, 1],
  reverbDry: [0, 1],
  rt60: [0.2, 8],
  preDelayMs: [0, 120],
  diffusion: [0, 1],
  delayMix: [0, 0.8],
  delaySec: [0.03, 1.5],
  delayFeedback: [0, 0.85],
  eqLowDb: [-12, 12],
  eqMidDb: [-12, 12],
  eqHighDb: [-12, 12],
  compressorThresholdDb: [-40, 0],
  compressorRatio: [1, 12],
};
function preset(name, category, description, params, pedals) {
  return deepFreeze({
    name,
    category,
    description,
    params: { ...params },
    pedals: normalizePedals(pedals || defaultPedals(0)),
  });
}
export const HARP_PRESETS = [
  preset("Concert Hall", "hall", "Balanced orchestral harp in a warm hall", {
    brightness: 0.56, t60Scale: 1, pluckPosition: 0.22, sympathetic: 0.24,
    bodyGain: 0.36, masterGain: 0.86, reverbWet: 0.34, reverbDry: 0.9,
    rt60: 2.8, preDelayMs: 30, diffusion: 0.86, delayMix: 0,
    delaySec: 0.28, delayFeedback: 0.2, eqLowDb: 1, eqMidDb: 0,
    eqHighDb: 1.5, compressorThresholdDb: -18, compressorRatio: 2.4,
  }),
  preset("Cathedral Cloud", "hall", "Long sacred tail for slow glissandi", {
    brightness: 0.48, t60Scale: 1.35, pluckPosition: 0.27, sympathetic: 0.42,
    bodyGain: 0.44, masterGain: 0.8, reverbWet: 0.52, reverbDry: 0.82,
    rt60: 5.2, preDelayMs: 52, diffusion: 0.93, delayMix: 0.05,
    delaySec: 0.42, delayFeedback: 0.3, eqLowDb: 2, eqMidDb: -1,
    eqHighDb: 0.5, compressorThresholdDb: -20, compressorRatio: 2,
  }, glissandoPedals("eFlatMajor")),
  preset("Celtic Mist", "folk", "Soft nylon-like pluck with gentle room", {
    brightness: 0.42, t60Scale: 0.82, pluckPosition: 0.3, sympathetic: 0.18,
    bodyGain: 0.3, masterGain: 0.88, reverbWet: 0.24, reverbDry: 0.92,
    rt60: 1.5, preDelayMs: 16, diffusion: 0.7, delayMix: 0.08,
    delaySec: 0.24, delayFeedback: 0.24, eqLowDb: 0.5, eqMidDb: 1,
    eqHighDb: -1, compressorThresholdDb: -16, compressorRatio: 2.8,
  }, glissandoPedals("gMajor")),
  preset("Glass Harmonics", "ethereal", "Bright nail attack tuned for harmonics", {
    brightness: 0.84, t60Scale: 0.72, pluckPosition: 0.12, sympathetic: 0.3,
    bodyGain: 0.2, masterGain: 0.78, reverbWet: 0.42, reverbDry: 0.84,
    rt60: 3.4, preDelayMs: 24, diffusion: 0.9, delayMix: 0.14,
    delaySec: 0.33, delayFeedback: 0.38, eqLowDb: -3, eqMidDb: 1.5,
    eqHighDb: 4, compressorThresholdDb: -15, compressorRatio: 3.2,
  }),
  preset("Sata Andagi Warmth", "cute", "Round, sweet and a little sleepy", {
    brightness: 0.38, t60Scale: 1.12, pluckPosition: 0.34, sympathetic: 0.36,
    bodyGain: 0.48, masterGain: 0.9, reverbWet: 0.3, reverbDry: 0.9,
    rt60: 2.2, preDelayMs: 20, diffusion: 0.8, delayMix: 0.04,
    delaySec: 0.3, delayFeedback: 0.18, eqLowDb: 2.5, eqMidDb: 0.5,
    eqHighDb: -2, compressorThresholdDb: -17, compressorRatio: 2.6,
  }, glissandoPedals("dFlatMajor")),
  preset("Whole Tone Dream", "glissando", "Debussy-like whole-tone pedal setting", {
    brightness: 0.6, t60Scale: 1.2, pluckPosition: 0.2, sympathetic: 0.48,
    bodyGain: 0.38, masterGain: 0.84, reverbWet: 0.46, reverbDry: 0.85,
    rt60: 3.8, preDelayMs: 36, diffusion: 0.92, delayMix: 0.1,
    delaySec: 0.38, delayFeedback: 0.34, eqLowDb: 1, eqMidDb: -0.5,
    eqHighDb: 2, compressorThresholdDb: -19, compressorRatio: 2.2,
  }, glissandoPedals("wholeTone")),
  preset("Diminished Sparkle", "glissando", "Diminished glissando with crisp attack", {
    brightness: 0.72, t60Scale: 0.9, pluckPosition: 0.16, sympathetic: 0.28,
    bodyGain: 0.26, masterGain: 0.82, reverbWet: 0.36, reverbDry: 0.88,
    rt60: 2.6, preDelayMs: 18, diffusion: 0.84, delayMix: 0.06,
    delaySec: 0.21, delayFeedback: 0.26, eqLowDb: -1, eqMidDb: 1,
    eqHighDb: 3, compressorThresholdDb: -16, compressorRatio: 3,
  }, glissandoPedals("diminished")),
  preset("Intimate Studio", "studio", "Close microphone, short room, detailed fingers", {
    brightness: 0.66, t60Scale: 0.78, pluckPosition: 0.18, sympathetic: 0.12,
    bodyGain: 0.24, masterGain: 0.94, reverbWet: 0.14, reverbDry: 0.96,
    rt60: 0.9, preDelayMs: 8, diffusion: 0.6, delayMix: 0,
    delaySec: 0.18, delayFeedback: 0.12, eqLowDb: -0.5, eqMidDb: 0.8,
    eqHighDb: 2.2, compressorThresholdDb: -14, compressorRatio: 3.5,
  }),
  preset("Bass Cathedral", "hall", "Deep low strings and heavy soundboard", {
    brightness: 0.44, t60Scale: 1.5, pluckPosition: 0.3, sympathetic: 0.5,
    bodyGain: 0.62, masterGain: 0.92, reverbWet: 0.44, reverbDry: 0.86,
    rt60: 4.4, preDelayMs: 44, diffusion: 0.9, delayMix: 0.03,
    delaySec: 0.5, delayFeedback: 0.28, eqLowDb: 4, eqMidDb: -1.5,
    eqHighDb: -1, compressorThresholdDb: -21, compressorRatio: 2.1,
  }, glissandoPedals("cFlatMajor")),
  preset("Music Box Harp", "cute", "Short bright notes like a tiny music box", {
    brightness: 0.9, t60Scale: 0.38, pluckPosition: 0.1, sympathetic: 0.08,
    bodyGain: 0.12, masterGain: 0.76, reverbWet: 0.28, reverbDry: 0.88,
    rt60: 1.8, preDelayMs: 12, diffusion: 0.82, delayMix: 0.18,
    delaySec: 0.26, delayFeedback: 0.42, eqLowDb: -5, eqMidDb: 2,
    eqHighDb: 5, compressorThresholdDb: -13, compressorRatio: 4,
  }),
  preset("Rain Window", "ambient", "Muted arpeggios behind soft rain", {
    brightness: 0.34, t60Scale: 1.05, pluckPosition: 0.36, sympathetic: 0.4,
    bodyGain: 0.4, masterGain: 0.82, reverbWet: 0.5, reverbDry: 0.8,
    rt60: 3.1, preDelayMs: 40, diffusion: 0.94, delayMix: 0.22,
    delaySec: 0.46, delayFeedback: 0.48, eqLowDb: 1.5, eqMidDb: -1,
    eqHighDb: -3.5, compressorThresholdDb: -20, compressorRatio: 2,
  }, glissandoPedals("dorian")),
  preset("Stage Soloist", "studio", "Forward solo presence with plate sheen", {
    brightness: 0.7, t60Scale: 0.95, pluckPosition: 0.17, sympathetic: 0.2,
    bodyGain: 0.3, masterGain: 0.98, reverbWet: 0.26, reverbDry: 0.94,
    rt60: 1.8, preDelayMs: 10, diffusion: 0.95, delayMix: 0.05,
    delaySec: 0.23, delayFeedback: 0.2, eqLowDb: 0, eqMidDb: 1.8,
    eqHighDb: 2.8, compressorThresholdDb: -15, compressorRatio: 3.4,
  }),
  preset("Ancient Lyre", "folk", "Dry gut strings, little resonance", {
    brightness: 0.5, t60Scale: 0.55, pluckPosition: 0.24, sympathetic: 0.05,
    bodyGain: 0.18, masterGain: 0.88, reverbWet: 0.1, reverbDry: 0.97,
    rt60: 0.7, preDelayMs: 6, diffusion: 0.48, delayMix: 0,
    delaySec: 0.16, delayFeedback: 0.1, eqLowDb: -1.5, eqMidDb: 2.2,
    eqHighDb: -0.5, compressorThresholdDb: -16, compressorRatio: 2.7,
  }, glissandoPedals("phrygian")),
  preset("Starlight Arpeggio", "ethereal", "Sparkling arpeggios with dotted delay", {
    brightness: 0.78, t60Scale: 1.08, pluckPosition: 0.14, sympathetic: 0.34,
    bodyGain: 0.28, masterGain: 0.84, reverbWet: 0.4, reverbDry: 0.86,
    rt60: 3, preDelayMs: 28, diffusion: 0.9, delayMix: 0.26,
    delaySec: 0.375, delayFeedback: 0.44, eqLowDb: -2, eqMidDb: 0.5,
    eqHighDb: 3.6, compressorThresholdDb: -17, compressorRatio: 2.9,
  }, glissandoPedals("lydian")),
];
export function listPresets(category = null) {
  return HARP_PRESETS.filter((item) => !category || item.category === category).map((item) => ({
    name: item.name,
    category: item.category,
    description: item.description,
    pedalDiagram: pedalDiagram(item.pedals),
  }));
}
export function getPreset(name) {
  const found = HARP_PRESETS.find((item) => item.name.toLowerCase() === String(name).toLowerCase());
  if (!found) {
    throw new RangeError("unknown harp preset: " + name);
  }
  return found;
}
export function presetCategories() {
  return [...new Set(HARP_PRESETS.map((item) => item.category))];
}
export function validatePreset(presetObject) {
  const problems = [];
  if (!presetObject || typeof presetObject !== "object") {
    return { valid: false, problems: ["preset must be an object"] };
  }
  if (!presetObject.name) {
    problems.push("preset needs a name");
  }
  const params = presetObject.params || presetObject;
  for (const [key, range] of Object.entries(PRESET_PARAMETER_RANGES)) {
    if (params[key] !== undefined) {
      if (!Number.isFinite(params[key])) {
        problems.push(key + " must be finite");
      } else if (params[key] < range[0] || params[key] > range[1]) {
        problems.push(key + " out of range " + range[0] + ".." + range[1]);
      }
    }
  }
  try {
    normalizePedals(presetObject.pedals || {});
  } catch (error) {
    problems.push(error.message);
  }
  return { valid: problems.length === 0, problems };
}
export function normalizePreset(presetObject) {
  const params = { ...(presetObject.params || presetObject) };
  for (const [key, range] of Object.entries(PRESET_PARAMETER_RANGES)) {
    if (params[key] !== undefined) {
      params[key] = clamp(params[key], range[0], range[1]);
    }
  }
  return {
    name: presetObject.name || "Custom Harp",
    category: presetObject.category || "custom",
    description: presetObject.description || "",
    params,
    pedals: normalizePedals(presetObject.pedals || {}),
  };
}
export function applyPresetToHarp(harp, presetOrName) {
  const item = typeof presetOrName === "string" ? getPreset(presetOrName) : normalizePreset(presetOrName);
  harp.applyPreset({ ...item.params, pedals: item.pedals });
  return item;
}
export function morphPresets(a, b, amount) {
  const presetA = typeof a === "string" ? getPreset(a) : normalizePreset(a);
  const presetB = typeof b === "string" ? getPreset(b) : normalizePreset(b);
  const t = clamp01(amount);
  const params = {};
  const keys = new Set([...Object.keys(presetA.params), ...Object.keys(presetB.params)]);
  for (const key of keys) {
    const valueA = presetA.params[key];
    const valueB = presetB.params[key];
    if (Number.isFinite(valueA) && Number.isFinite(valueB)) {
      params[key] = lerp(valueA, valueB, t);
    } else if (valueB !== undefined && t >= 0.5) {
      params[key] = valueB;
    } else if (valueA !== undefined) {
      params[key] = valueA;
    }
  }
  const pedals = {};
  for (const letter of ["C", "D", "E", "F", "G", "A", "B"]) {
    pedals[letter] = t < 0.5 ? presetA.pedals[letter] : presetB.pedals[letter];
  }
  return {
    name: presetA.name + " -> " + presetB.name + " " + Math.round(t * 100) + "%",
    category: "morph",
    description: "Morph between " + presetA.name + " and " + presetB.name,
    params,
    pedals,
  };
}
export function randomPreset(seed = 1, options = {}) {
  const rng = new SeededRandom(seed);
  const base = options.base ? getPreset(options.base) : rng.pick(HARP_PRESETS);
  const spread = options.spread ?? 0.35;
  const params = {};
  for (const [key, range] of Object.entries(PRESET_PARAMETER_RANGES)) {
    const baseValue = base.params[key] ?? (range[0] + range[1]) / 2;
    const width = (range[1] - range[0]) * spread;
    params[key] = clamp(baseValue + rng.gaussian(0, width / 3), range[0], range[1]);
  }
  const pedals = { ...base.pedals };
  if (options.randomPedals) {
    for (const letter of Object.keys(pedals)) {
      if (rng.nextFloat() < 0.3) {
        pedals[letter] = rng.int(-1, 1);
      }
    }
  }
  return {
    name: "Random Harp " + seed,
    category: "random",
    description: "Seeded variation of " + base.name,
    params,
    pedals,
  };
}
export function presetToJSON(presetOrName) {
  const item = typeof presetOrName === "string" ? getPreset(presetOrName) : normalizePreset(presetOrName);
  return JSON.stringify(item, null, 2);
}
export function presetFromJSON(text) {
  const parsed = JSON.parse(text);
  const normalized = normalizePreset(parsed);
  const validation = validatePreset(normalized);
  if (!validation.valid) {
    throw new RangeError("invalid preset: " + validation.problems.join("; "));
  }
  return normalized;
}
export function presetDistance(a, b) {
  const presetA = typeof a === "string" ? getPreset(a) : normalizePreset(a);
  const presetB = typeof b === "string" ? getPreset(b) : normalizePreset(b);
  let sum = 0;
  let count = 0;
  for (const [key, range] of Object.entries(PRESET_PARAMETER_RANGES)) {
    if (presetA.params[key] !== undefined && presetB.params[key] !== undefined) {
      const normalized = (presetA.params[key] - presetB.params[key]) / (range[1] - range[0]);
      sum += normalized * normalized;
      count++;
    }
  }
  return count ? Math.sqrt(sum / count) : 0;
}
export function nearestPreset(presetObject) {
  let best = null;
  let bestDistance = Infinity;
  for (const candidate of HARP_PRESETS) {
    const distance = presetDistance(presetObject, candidate);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  return { preset: best, distance: bestDistance };
}
export function presetMixerSettings(presetOrName) {
  const item = typeof presetOrName === "string" ? getPreset(presetOrName) : normalizePreset(presetOrName);
  const p = item.params;
  return {
    channel: {
      gainDb: 0,
      pan: 0,
      reverbSend: p.reverbWet,
      delaySend: p.delayMix,
      eq: { lowDb: p.eqLowDb, midDb: p.eqMidDb, highDb: p.eqHighDb },
      compressor: { thresholdDb: p.compressorThresholdDb, ratio: p.compressorRatio },
    },
    reverb: {
      wet: p.reverbWet,
      dry: p.reverbDry,
      rt60: p.rt60,
      preDelayMs: p.preDelayMs,
      diffusion: p.diffusion,
      brightness: p.brightness,
    },
    delay: {
      mix: p.delayMix,
      delaySec: p.delaySec,
      feedback: p.delayFeedback,
    },
  };
}
