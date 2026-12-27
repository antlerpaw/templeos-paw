import { clamp, clamp01, lerp, mapRange } from "./util.mjs";
import { PIANO_HIGH, PIANO_LOW } from "./temperament.mjs";
export function stringCountFor(midi) {
  if (midi < 32) return 1;
  if (midi < 44) return 2;
  return 3;
}
export function isWound(midi) {
  return midi < 44;
}
const LENGTH_KNOTS = [
  [21, 1.3], [36, 1.02], [48, 0.84], [60, 0.6],
  [72, 0.3], [84, 0.15], [96, 0.075], [108, 0.048],
];
export function speakingLengthMeters(midi, scale = 1) {
  const m = clamp(midi, 21, 108);
  for (let i = 0; i < LENGTH_KNOTS.length - 1; i++) {
    const [m0, l0] = LENGTH_KNOTS[i];
    const [m1, l1] = LENGTH_KNOTS[i + 1];
    if (m >= m0 && m <= m1) {
      const t = (m - m0) / (m1 - m0);
      return Math.exp(lerp(Math.log(l0), Math.log(l1), t)) * scale;
    }
  }
  return LENGTH_KNOTS[LENGTH_KNOTS.length - 1][1] * scale;
}
export function stringDiameterMm(midi) {
  if (midi < 32) return mapRange(midi, 21, 31, 1.15, 1.05);
  if (midi < 44) return mapRange(midi, 32, 43, 1.02, 0.95);
  return mapRange(midi, 44, 108, 0.95, 0.72);
}
export function windingDiameterMm(midi) {
  if (!isWound(midi)) return 0;
  return mapRange(midi, 21, 43, 3.4, 1.15);
}
export function tensionNewtons(midi, freq) {
  const length = speakingLengthMeters(midi);
  const d = stringDiameterMm(midi) / 1000;
  const steelDensity = 7850;
  const coreMu = Math.PI * (d / 2) ** 2 * steelDensity;
  const copperMu = isWound(midi)
    ? Math.PI * ((windingDiameterMm(midi) / 2000) ** 2 - (d / 2) ** 2) * 8960 * 0.72
    : 0;
  const mu = coreMu + copperMu;
  return (2 * length * freq) ** 2 * mu;
}
export function inharmonicityB(midi, freq) {
  const length = speakingLengthMeters(midi);
  const d = stringDiameterMm(midi) / 1000;
  const youngs = 2.0e11;
  const tension = Math.max(40, tensionNewtons(midi, freq));
  const raw = Math.PI ** 3 * youngs * d ** 4 / (64 * tension * length ** 2);
  const woundFactor = isWound(midi) ? 1.9 : 1;
  return clamp(raw * woundFactor, 2e-6, 0.012);
}
export function partialFreq(freq, n, B) {
  return n * freq * Math.sqrt((1 + B * n * n) / (1 + B));
}
export function partialStretchCents(n, B) {
  return 600 * Math.log2((1 + B * n * n) / (1 + B));
}
export function hammerMassGrams(midi) {
  return mapRange(midi, PIANO_LOW, PIANO_HIGH, 11.5, 4.2);
}
export function hammerStrikePoint(midi) {
  return mapRange(midi, PIANO_LOW, PIANO_HIGH, 0.118, 0.072);
}
export function hammerHardness(midi, voicing = 0.5) {
  const base = mapRange(midi, PIANO_LOW, PIANO_HIGH, 0.35, 0.72);
  return clamp01(base + (voicing - 0.5) * 0.5);
}
export function hammerContactMs(midi, velocity01) {
  const massFactor = hammerMassGrams(midi) / 8;
  return clamp(3.4 * massFactor * Math.pow(1 - velocity01 * 0.55, 1.3), 0.7, 4.5);
}
export function hammerVelocityMs(velocity01) {
  return 0.12 + Math.pow(clamp01(velocity01), 1.7) * 4.6;
}
export function feltCompression(velocity01, hardness) {
  const p = 2.2 + hardness * 2.4;
  return Math.pow(clamp01(velocity01), p);
}
export function partialAmplitude(n, midi, velocity01, options = {}) {
  const strike = hammerStrikePoint(midi);
  const comb = Math.abs(Math.sin(Math.PI * n * strike));
  const contact = hammerContactMs(midi, velocity01) / 1000;
  const freq = options.freq ?? 440;
  const contactRoll = 1 / (1 + Math.pow(n * freq * contact * 0.9, 1.6));
  const hardness = hammerHardness(midi, options.voicing ?? 0.5);
  const brightness = 0.55 + velocity01 * (0.9 + hardness * 0.8);
  const spectralSlope = Math.pow(n, -(1.15 + (1 - brightness) * 0.9));
  const woundDull = isWound(midi) ? 1 / (1 + n * 0.05) : 1;
  const soft = options.softPedal ? 1 / (1 + n * 0.16) : 1;
  return comb * contactRoll * spectralSlope * woundDull * soft;
}
export function decayT60(midi, partial = 1, options = {}) {
  const base = mapRange(midi, PIANO_LOW, PIANO_HIGH, 14, 1.1);
  const partialFactor = Math.pow(partial, -0.62);
  const damperFree = options.damperLifted ? 1 : 0.92;
  const soundboard = options.soundboardCoupling ?? 1;
  const t60 = base * partialFactor * damperFree / Math.sqrt(soundboard);
  return clamp(t60, 0.12, 18);
}
export function twoStageDecay(midi) {
  const promptFraction = mapRange(midi, PIANO_LOW, PIANO_HIGH, 0.55, 0.82);
  return {
    promptFraction,
    promptT60: decayT60(midi, 1) * 0.16,
    aftersoundT60: decayT60(midi, 1),
  };
}
export function unisonDetuneCents(midi, stringIndex, count) {
  if (count <= 1) return 0;
  const spread = mapRange(midi, PIANO_LOW, PIANO_HIGH, 1.6, 0.55);
  const positions = count === 2 ? [-0.5, 0.5] : [-1, 0.12, 1];
  return positions[stringIndex] * spread;
}
export function duplexScale(midi) {
  if (midi < 62) return null;
  const ratio = midi < 84 ? 2 : 3;
  return { ratio, gain: mapRange(midi, 62, 108, 0.02, 0.09), detuneCents: 3.5 };
}
export function describeString(midi, freq, options = {}) {
  const B = inharmonicityB(midi, freq) * (options.inharmonicityScale ?? 1);
  const count = stringCountFor(midi);
  const partials = [];
  const maxPartial = options.maxPartial ?? 24;
  const velocity01 = options.velocity01 ?? 0.7;
  for (let n = 1; n <= maxPartial; n++) {
    const f = partialFreq(freq, n, B);
    if (f > 19000) break;
    partials.push({
      n,
      freq: f,
      stretchCents: partialStretchCents(n, B),
      amplitude: partialAmplitude(n, midi, velocity01, { ...options, freq }),
      t60: decayT60(midi, n, options),
    });
  }
  const peak = Math.max(...partials.map((p) => p.amplitude), 1e-9);
  for (const p of partials) p.amplitude /= peak;
  return {
    midi,
    freq,
    speakingLengthM: speakingLengthMeters(midi, options.scale ?? 1),
    diameterMm: stringDiameterMm(midi),
    windingMm: windingDiameterMm(midi),
    wound: isWound(midi),
    stringCount: count,
    tensionN: tensionNewtons(midi, freq),
    inharmonicityB: B,
    hammerMassG: hammerMassGrams(midi),
    strikePoint: hammerStrikePoint(midi),
    contactMs: hammerContactMs(midi, velocity01),
    decay: twoStageDecay(midi),
    duplex: duplexScale(midi),
    partials,
    unisonDetunes: Array.from({ length: count }, (_, i) => unisonDetuneCents(midi, i, count)),
  };
}
export function sympatheticCoupling(midiA, midiB, freqA, freqB, options = {}) {
  if (midiA === midiB) return 0;
  const ba = inharmonicityB(midiA, freqA);
  const bb = inharmonicityB(midiB, freqB);
  let coupling = 0;
  for (let na = 1; na <= 8; na++) {
    const fa = partialFreq(freqA, na, ba);
    if (fa > 6000) break;
    for (let nb = 1; nb <= 8; nb++) {
      const fb = partialFreq(freqB, nb, bb);
      if (fb > 6000) break;
      const centsOff = Math.abs(1200 * Math.log2(fa / fb));
      if (centsOff < 28) {
        const closeness = 1 - centsOff / 28;
        coupling += closeness * closeness / (na * nb);
      }
    }
  }
  const distancePenalty = Math.pow(0.94, Math.abs(midiA - midiB) / 12);
  return clamp(coupling * distancePenalty * (options.scale ?? 1), 0, 1);
}
export function sympatheticTargets(midi, freqOf, options = {}) {
  const out = [];
  const freq = freqOf(midi);
  for (let m = PIANO_LOW; m <= PIANO_HIGH; m++) {
    if (m === midi) continue;
    const c = sympatheticCoupling(midi, m, freq, freqOf(m), options);
    if (c > (options.threshold ?? 0.012)) out.push({ midi: m, coupling: c });
  }
  return out.sort((a, b) => b.coupling - a.coupling);
}
export function damperCutoffHz(midi, damperAmount) {
  const open = 14000;
  const closed = mapRange(midi, PIANO_LOW, PIANO_HIGH, 180, 900);
  return lerp(closed, open, clamp01(damperAmount));
}
export function damperReleaseSec(midi, halfPedal = 0) {
  const base = mapRange(midi, PIANO_LOW, PIANO_HIGH, 0.32, 0.07);
  return base * (1 + clamp01(halfPedal) * 2.4);
}
export function hasDamper(midi) {
  return midi < 88;
}
export function keyDipMm(midi) {
  return isBlackKeyMidi(midi) ? 10.2 : 10.5;
}
function isBlackKeyMidi(midi) {
  return [1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12);
}
export function repetitionRateHz(midi) {
  return mapRange(midi, PIANO_LOW, PIANO_HIGH, 9, 14);
}
export function escapementNoiseGain(velocity01) {
  return 0.012 + clamp01(velocity01) * 0.05;
}
export function damperNoiseGain(midi, velocity01) {
  return (hasDamper(midi) ? 0.02 : 0.004) * (0.4 + clamp01(velocity01));
}
export function totalStringTension(freqOf) {
  let total = 0;
  let strings = 0;
  for (let m = PIANO_LOW; m <= PIANO_HIGH; m++) {
    const count = stringCountFor(m);
    total += tensionNewtons(m, freqOf(m)) * count;
    strings += count;
  }
  return { totalNewtons: total, totalKgForce: total / 9.80665, stringCount: strings };
}
export function stringingScaleReport(freqOf) {
  const rows = [];
  for (let m = PIANO_LOW; m <= PIANO_HIGH; m++) {
    const f = freqOf(m);
    rows.push({
      midi: m,
      freq: f,
      lengthM: speakingLengthMeters(m),
      tensionN: tensionNewtons(m, f),
      B: inharmonicityB(m, f),
      strings: stringCountFor(m),
      wound: isWound(m),
    });
  }
  return rows;
}
