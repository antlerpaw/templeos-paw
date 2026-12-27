import {
  clamp,
  clamp01,
  interpPoints,
  lerp,
  mulberry32,
} from './util.mjs';
import { keyInfo } from './temperament.mjs';

export const VELOCITY_LAYERS = [
  { index: 0, name: 'ppp', min: 1, max: 10, brightness: 0.08, feltCompression: 0.05 },
  { index: 1, name: 'pp', min: 11, max: 20, brightness: 0.14, feltCompression: 0.09 },
  { index: 2, name: 'pp+', min: 21, max: 30, brightness: 0.2, feltCompression: 0.14 },
  { index: 3, name: 'p', min: 31, max: 40, brightness: 0.27, feltCompression: 0.2 },
  { index: 4, name: 'p+', min: 41, max: 48, brightness: 0.34, feltCompression: 0.27 },
  { index: 5, name: 'mp', min: 49, max: 56, brightness: 0.42, feltCompression: 0.34 },
  { index: 6, name: 'mp+', min: 57, max: 64, brightness: 0.5, feltCompression: 0.42 },
  { index: 7, name: 'mf', min: 65, max: 72, brightness: 0.58, feltCompression: 0.5 },
  { index: 8, name: 'mf+', min: 73, max: 80, brightness: 0.66, feltCompression: 0.58 },
  { index: 9, name: 'f', min: 81, max: 88, brightness: 0.73, feltCompression: 0.66 },
  { index: 10, name: 'f+', min: 89, max: 96, brightness: 0.8, feltCompression: 0.73 },
  { index: 11, name: 'ff', min: 97, max: 104, brightness: 0.86, feltCompression: 0.8 },
  { index: 12, name: 'ff+', min: 105, max: 112, brightness: 0.91, feltCompression: 0.86 },
  { index: 13, name: 'fff', min: 113, max: 119, brightness: 0.95, feltCompression: 0.91 },
  { index: 14, name: 'ffff', min: 120, max: 124, brightness: 0.98, feltCompression: 0.95 },
  { index: 15, name: 'sfz', min: 125, max: 127, brightness: 1, feltCompression: 1 },
];

export function layerForVelocity(velocity) {
  const v = clamp(Math.round(velocity), 1, 127);
  for (const layer of VELOCITY_LAYERS) {
    if (v >= layer.min && v <= layer.max) {
      return layer;
    }
  }
  return VELOCITY_LAYERS[VELOCITY_LAYERS.length - 1];
}

export function layerBlend(velocity) {
  const v = clamp(velocity, 1, 127);
  const layer = layerForVelocity(v);
  const next = VELOCITY_LAYERS[Math.min(layer.index + 1, VELOCITY_LAYERS.length - 1)];
  const span = Math.max(1, layer.max - layer.min);
  const frac = clamp01((v - layer.min) / span);
  return {
    lower: layer,
    upper: next,
    frac,
    brightness: lerp(layer.brightness, next.brightness, frac),
    feltCompression: lerp(layer.feltCompression, next.feltCompression, frac),
  };
}

export const VELOCITY_CURVES = {
  linear: (x) => x,
  soft: (x) => Math.pow(x, 0.62),
  hard: (x) => Math.pow(x, 1.65),
  veryHard: (x) => Math.pow(x, 2.3),
  sCurve: (x) => x * x * (3 - 2 * x),
  log: (x) => Math.log1p(x * 9) / Math.log(10),
  exp: (x) => (Math.exp(x * 2.2) - 1) / (Math.exp(2.2) - 1),
  compressed: (x) => 0.25 + 0.65 * x,
};

export function applyVelocityCurve(velocity, curve = 'linear', customPoints = null) {
  const x = clamp01(clamp(velocity, 0, 127) / 127);
  let y;
  if (customPoints) {
    y = interpPoints(customPoints, x);
  } else {
    const fn = VELOCITY_CURVES[curve];
    if (!fn) {
      throw new RangeError(`unknown velocity curve ${curve}`);
    }
    y = fn(x);
  }
  return clamp(Math.round(clamp01(y) * 127), velocity === 0 ? 0 : 1, 127);
}

export function velocityToAmplitude(velocity, curve = 'linear') {
  const v = applyVelocityCurve(velocity, curve);
  const x = v / 127;
  return Math.pow(x, 1.55) * 0.92 + x * 0.08;
}

export function dynamicToVelocity(dynamic) {
  const table = {
    pppp: 8,
    ppp: 16,
    pp: 28,
    p: 42,
    mp: 56,
    mf: 72,
    f: 88,
    ff: 104,
    fff: 116,
    ffff: 124,
    sfz: 122,
    fp: 96,
  };
  const key = String(dynamic).toLowerCase();
  if (!(key in table)) {
    throw new RangeError(`unknown dynamic ${dynamic}`);
  }
  return table[key];
}

export function velocityToDynamic(velocity) {
  const v = clamp(velocity, 1, 127);
  if (v < 20) return 'ppp';
  if (v < 34) return 'pp';
  if (v < 48) return 'p';
  if (v < 62) return 'mp';
  if (v < 78) return 'mf';
  if (v < 94) return 'f';
  if (v < 108) return 'ff';
  if (v < 120) return 'fff';
  return 'ffff';
}

// Hammer felt is a nonlinear spring: stiffness rises steeply with
// compression, so loud strikes are brighter and contact time shortens.
export function hammerParams(midi, velocity, options = {}) {
  const info = keyInfo(midi);
  const hardness = options.hardness ?? 1;
  const v = clamp01(velocity / 127);
  const layer = layerBlend(velocity);
  const massGrams = lerp(11.5, 5.2, info.position);
  const feltThicknessMm = lerp(13.5, 8.5, info.position);
  const contactMs = lerp(4.6, 1.1, Math.pow(v, 0.7))
    * lerp(1.25, 0.72, info.position)
    / Math.sqrt(hardness);
  const stiffness = hardness * (0.35 + 2.6 * Math.pow(layer.feltCompression, 2.4));
  const brightness = clamp01(layer.brightness * (0.72 + 0.38 * hardness));
  const spectralRollOffHz = 900 + 11500 * Math.pow(brightness, 1.7)
    + info.position * 2600;
  const hammerVelocityMs = 0.25 + 4.9 * Math.pow(v, 1.35);
  const keyDipMm = 10.2;
  const blowDistanceMm = 46;
  return {
    midi: info.midi,
    massGrams,
    feltThicknessMm,
    contactMs,
    stiffness,
    brightness,
    spectralRollOffHz,
    hammerVelocityMs,
    keyDipMm,
    blowDistanceMm,
    layer: layer.lower.name,
    layerIndex: layer.lower.index,
    feltCompression: layer.feltCompression,
  };
}

export function hammerExcitationGain(partial, partialFreq, params) {
  const rollOff = params.spectralRollOffHz;
  const feltLowpass = 1 / Math.sqrt(1 + Math.pow(partialFreq / rollOff, 2.6));
  const contactNotch = Math.abs(
    Math.sin(Math.PI * partialFreq * params.contactMs / 1000),
  );
  const contactFactor = 0.35 + 0.65 * contactNotch;
  const massFactor = 1 / (1 + partial * 0.012 * params.massGrams / 8);
  return feltLowpass * contactFactor * massFactor;
}

export class KeyAction {
  constructor(midi) {
    this.midi = midi;
    this.isBlack = keyInfo(midi).isBlack;
    this.keyPosition = 0;
    this.hammerPosition = 0;
    this.pressed = false;
    this.escaped = false;
    this.lastStrikeTime = -Infinity;
    this.lastReleaseTime = -Infinity;
    this.pressCount = 0;
    this.repetitionCount = 0;
    this.aftertouch = 0;
    this.heldVelocity = 0;
  }

  press(velocity, timeSeconds) {
    const sinceRelease = timeSeconds - this.lastReleaseTime;
    const isRepetition = this.pressCount > 0 && sinceRelease < 0.14;
    if (isRepetition) {
      this.repetitionCount++;
    }
    this.pressed = true;
    this.escaped = true;
    this.keyPosition = 1;
    this.hammerPosition = 1;
    this.heldVelocity = velocity;
    this.lastStrikeTime = timeSeconds;
    this.pressCount++;
    const repetitionGain = isRepetition
      ? clamp(0.72 + sinceRelease * 2.2, 0.72, 1)
      : 1;
    return {
      midi: this.midi,
      velocity: Math.round(velocity * repetitionGain),
      isRepetition,
      escapementMm: 1.6,
      aftertouchPossible: true,
    };
  }

  release(timeSeconds, releaseVelocity = 64) {
    this.pressed = false;
    this.escaped = false;
    this.keyPosition = 0;
    this.hammerPosition = 0;
    this.aftertouch = 0;
    this.lastReleaseTime = timeSeconds;
    const damperFallMs = 26 + (127 - clamp(releaseVelocity, 0, 127)) * 0.22;
    return {
      midi: this.midi,
      releaseVelocity,
      damperFallMs,
      heldSeconds: timeSeconds - this.lastStrikeTime,
    };
  }

  setAftertouch(value) {
    if (!this.pressed) {
      this.aftertouch = 0;
      return 0;
    }
    this.aftertouch = clamp(value, 0, 127);
    return this.aftertouch;
  }

  keyDipFraction() {
    return this.pressed ? 1 : 0;
  }
}

export class KeyboardAction {
  constructor() {
    this.keys = new Map();
    for (let midi = 21; midi <= 108; midi++) {
      this.keys.set(midi, new KeyAction(midi));
    }
    this.held = new Set();
  }

  press(midi, velocity, timeSeconds) {
    const key = this.keys.get(clamp(Math.round(midi), 21, 108));
    this.held.add(key.midi);
    return key.press(velocity, timeSeconds);
  }

  release(midi, timeSeconds, releaseVelocity = 64) {
    const key = this.keys.get(clamp(Math.round(midi), 21, 108));
    this.held.delete(key.midi);
    return key.release(timeSeconds, releaseVelocity);
  }

  heldNotes() {
    return Array.from(this.held).sort((a, b) => a - b);
  }

  isHeld(midi) {
    return this.held.has(midi);
  }

  releaseAll(timeSeconds) {
    const released = [];
    for (const midi of this.heldNotes()) {
      released.push(this.release(midi, timeSeconds));
    }
    return released;
  }

  totalPresses() {
    let sum = 0;
    for (const key of this.keys.values()) {
      sum += key.pressCount;
    }
    return sum;
  }
}

export function humanizeVelocity(velocity, amount = 6, seed = 1) {
  const rng = mulberry32(seed);
  const jitter = (rng() * 2 - 1) * amount;
  return clamp(Math.round(velocity + jitter), 1, 127);
}

export function accentPattern(count, pattern = 'downbeat') {
  const out = [];
  for (let i = 0; i < count; i++) {
    let accent = 0;
    if (pattern === 'downbeat') {
      accent = i % 4 === 0 ? 14 : i % 2 === 0 ? 5 : -4;
    } else if (pattern === 'waltz') {
      accent = i % 3 === 0 ? 15 : -6;
    } else if (pattern === 'syncopated') {
      accent = i % 4 === 3 ? 13 : i % 4 === 0 ? 4 : -3;
    } else if (pattern === 'crescendo') {
      accent = Math.round((i / Math.max(1, count - 1)) * 36 - 18);
    } else if (pattern === 'diminuendo') {
      accent = Math.round(18 - (i / Math.max(1, count - 1)) * 36);
    } else {
      throw new RangeError(`unknown accent pattern ${pattern}`);
    }
    out.push(accent);
  }
  return out;
}

export function chordVelocitySpread(notes, baseVelocity, voicing = 'melodyTop') {
  const sorted = notes.slice().sort((a, b) => a - b);
  return sorted.map((midi, index) => {
    const t = sorted.length <= 1 ? 1 : index / (sorted.length - 1);
    let offset = 0;
    if (voicing === 'melodyTop') {
      offset = Math.round(lerp(-9, 11, t));
    } else if (voicing === 'bassHeavy') {
      offset = Math.round(lerp(12, -8, t));
    } else if (voicing === 'innerSoft') {
      offset = index === 0 || index === sorted.length - 1 ? 6 : -10;
    } else if (voicing === 'even') {
      offset = 0;
    } else {
      throw new RangeError(`unknown voicing ${voicing}`);
    }
    return {
      midi,
      velocity: clamp(baseVelocity + offset, 1, 127),
    };
  });
}

export function unaCordaVelocityShift(velocity, softPedalAmount) {
  const shift = clamp01(softPedalAmount);
  const scaled = velocity * (1 - 0.34 * shift);
  return clamp(Math.round(scaled), 1, 127);
}

export function unaCordaTimbreShift(softPedalAmount) {
  const shift = clamp01(softPedalAmount);
  return {
    stringsStruckFactor: 1 - 0.38 * shift,
    brightnessFactor: 1 - 0.3 * shift,
    lateralShiftMm: 3.2 * shift,
  };
}
