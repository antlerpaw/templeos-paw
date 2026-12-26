import { Rng } from './rng.mjs';
import { graphemeToPhoneme, defaultLexicon } from './lexicon.mjs';
export const FORMANTS = Object.freeze({
  a: [730, 1090, 2440],
  e: [530, 1840, 2480],
  i: [270, 2290, 3010],
  o: [570, 840, 2410],
  u: [300, 870, 2240],
  y: [440, 1800, 2570],
});
export const PHONE_DURATIONS_MS = Object.freeze({
  sil: 120, a: 110, e: 100, i: 90, o: 105, u: 95, y: 90,
  p: 70, b: 60, t: 65, d: 55, k: 75, g: 60,
  f: 110, v: 90, s: 120, z: 100, sh: 130, zh: 110, h: 80,
  m: 85, n: 75, ng: 85, l: 75, r: 70, w: 70, j: 60,
  ts: 110, dz: 95, ch: 120, dzh: 105,
});
const FRICATIVE_CENTERS = {
  f: 6000, v: 4500, s: 6500, z: 5500, sh: 3500, zh: 3000, h: 1500,
  ts: 6000, dz: 5000, ch: 3500, dzh: 3000,
};
const VOICED = new Set([
  'a', 'e', 'i', 'o', 'u', 'y', 'b', 'd', 'g', 'v', 'z', 'zh',
  'm', 'n', 'ng', 'l', 'r', 'w', 'j', 'dz', 'dzh',
]);
class Resonator {
  constructor(frequency, bandwidth, sampleRate) {
    const radius = Math.exp((-Math.PI * bandwidth) / sampleRate);
    this.a1 = 2 * radius * Math.cos((2 * Math.PI * frequency) / sampleRate);
    this.a2 = -radius * radius;
    this.gain = 1 - radius;
    this.y1 = 0;
    this.y2 = 0;
  }
  process(input) {
    const output = this.gain * input + this.a1 * this.y1 + this.a2 * this.y2;
    this.y2 = this.y1;
    this.y1 = output;
    return output;
  }
  reset() {
    this.y1 = 0;
    this.y2 = 0;
  }
}
export class FormantSynthesizer {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 16000;
    this.basePitch = options.basePitch ?? 120;
    this.pitchRange = options.pitchRange ?? 25;
    this.speakingRate = options.speakingRate ?? 1;
    this.rng = options.rng ?? new Rng(options.seed ?? 777);
    this.formantScale = options.formantScale ?? 1;
  }
  pitchAt(progress, phoneIndex, totalPhones) {
    const declination = 1 - 0.12 * progress;
    const accent = phoneIndex === Math.floor(totalPhones / 3) ? 1.12 : 1;
    return this.basePitch * declination * accent;
  }
  synthesizePhone(phone, options = {}) {
    const durationMs = (options.durationMs ?? PHONE_DURATIONS_MS[phone] ?? 80) / this.speakingRate;
    const numSamples = Math.max(1, Math.round((durationMs * this.sampleRate) / 1000));
    const pitch = options.pitch ?? this.basePitch;
    const out = new Float64Array(numSamples);
    if (phone === 'sil') {
      return out;
    }
    const isVowel = Object.prototype.hasOwnProperty.call(FORMANTS, phone);
    const formants = isVowel
      ? FORMANTS[phone].map((value) => value * this.formantScale)
      : this.consonantFormants(phone);
    const bandwidths = [80, 100, 140];
    const resonators = formants.map((frequency, i) => new Resonator(frequency, bandwidths[i] ?? 150, this.sampleRate));
    let phase = options.phase ?? 0;
    const fricativeCenter = FRICATIVE_CENTERS[phone] ?? null;
    let previousNoise = 0;
    for (let i = 0; i < numSamples; i++) {
      const progress = i / numSamples;
      const envelope = Math.sin(Math.PI * Math.min(1, progress * 1.15)) ** 0.7;
      let excitation = 0;
      if (VOICED.has(phone)) {
        phase += pitch / this.sampleRate;
        if (phase >= 1) {
          phase -= 1;
          excitation = 1;
        }
        excitation += 0.25 * Math.sin(2 * Math.PI * phase);
      }
      if (fricativeCenter !== null) {
        const white = this.rng.gaussian(0, 1);
        const shaped = white - 0.55 * previousNoise;
        previousNoise = white;
        const centerGain = fricativeCenter > 4000 ? 0.7 : 0.45;
        excitation += shaped * centerGain;
      }
      if (phone === 'p' || phone === 't' || phone === 'k' || phone === 'b' || phone === 'd' || phone === 'g') {
        if (progress < 0.55) {
          excitation *= 0.05;
        } else if (progress < 0.68) {
          excitation += this.rng.gaussian(0, 0.9);
        }
      }
      let sample = excitation;
      for (const resonator of resonators) {
        sample = resonator.process(sample);
      }
      if (phone === 'm' || phone === 'n' || phone === 'ng') {
        sample *= 0.65;
        sample += 0.18 * Math.sin(2 * Math.PI * 250 * (i / this.sampleRate));
      }
      if (phone === 'r') {
        sample *= 0.75 + 0.25 * Math.sin(2 * Math.PI * 25 * (i / this.sampleRate));
      }
      out[i] = sample * envelope;
    }
    let peak = 0;
    for (const value of out) {
      peak = Math.max(peak, Math.abs(value));
    }
    const targetPeak = isVowel ? 0.75 : 0.5;
    if (peak > 0) {
      const gain = targetPeak / peak;
      for (let i = 0; i < numSamples; i++) {
        out[i] *= gain;
      }
    }
    return out;
  }
  consonantFormants(phone) {
    const table = {
      p: [500, 1100, 2400], b: [450, 1000, 2300],
      t: [450, 1700, 2600], d: [420, 1600, 2500],
      k: [450, 2100, 2600], g: [420, 2000, 2500],
      f: [600, 1400, 2600], v: [550, 1300, 2500],
      s: [650, 1800, 2800], z: [600, 1700, 2700],
      sh: [550, 1600, 2500], zh: [500, 1500, 2400],
      h: [600, 1300, 2500],
      m: [280, 950, 2200], n: [280, 1500, 2500], ng: [280, 1900, 2600],
      l: [350, 1200, 2600], r: [420, 1300, 1700],
      w: [320, 650, 2200], j: [280, 2100, 2900],
      ts: [600, 1800, 2800], dz: [550, 1700, 2700],
      ch: [550, 1600, 2500], dzh: [500, 1500, 2400],
    };
    const formants = table[phone] ?? [500, 1500, 2500];
    return formants.map((value) => value * this.formantScale);
  }
  synthesizePhones(phones, options = {}) {
    const segments = [];
    const phoneSegments = [];
    let cursor = 0;
    let phase = 0;
    for (let index = 0; index < phones.length; index++) {
      const phone = phones[index];
      const progress = phones.length <= 1 ? 0 : index / (phones.length - 1);
      const pitch = this.pitchAt(progress, index, phones.length)
        + this.rng.range(-this.pitchRange * 0.15, this.pitchRange * 0.15);
      const jitter = this.rng.range(0.85, 1.18);
      const baseDuration = PHONE_DURATIONS_MS[phone] ?? 80;
      const segment = this.synthesizePhone(phone, {
        pitch,
        phase,
        durationMs: baseDuration * jitter,
      });
      phase = (phase + segment.length * pitch / this.sampleRate) % 1;
      segments.push(segment);
      phoneSegments.push({
        phone,
        startSample: cursor,
        endSample: cursor + segment.length,
        startSec: cursor / this.sampleRate,
        endSec: (cursor + segment.length) / this.sampleRate,
      });
      cursor += segment.length;
    }
    const overlap = Math.round(this.sampleRate * 0.008);
    const totalLength = Math.max(0, cursor - overlap * Math.max(0, segments.length - 1));
    const out = new Float64Array(totalLength);
    let writePosition = 0;
    for (let s = 0; s < segments.length; s++) {
      const segment = segments[s];
      for (let i = 0; i < segment.length; i++) {
        const index = writePosition + i;
        if (index >= out.length) {
          break;
        }
        let weight = 1;
        if (s > 0 && i < overlap) {
          weight = 0.5 + 0.5 * (i / overlap);
          out[index] = out[index] * (1 - weight) + segment[i] * weight;
          continue;
        }
        out[index] += segment[i];
      }
      writePosition += segment.length - overlap;
    }
    let peak = 0;
    for (const value of out) {
      peak = Math.max(peak, Math.abs(value));
    }
    if (peak > 0.95) {
      for (let i = 0; i < out.length; i++) {
        out[i] *= 0.95 / peak;
      }
    }
    if (options.returnSegments) {
      return { signal: out, segments: phoneSegments, sampleRate: this.sampleRate };
    }
    return out;
  }
  synthesizeWord(word, options = {}) {
    const phones = graphemeToPhoneme(word);
    const result = this.synthesizePhones(['sil', ...phones, 'sil'], options);
    if (options.returnSegments) {
      return { ...result, phones, word };
    }
    return result;
  }
  synthesizeText(text, options = {}) {
    const words = text.toLowerCase().split(/\s+/).filter((word) => word.length > 0);
    const phones = ['sil'];
    for (const word of words) {
      phones.push(...graphemeToPhoneme(word));
      phones.push('sil');
    }
    const result = this.synthesizePhones(phones, options);
    if (options.returnSegments) {
      return { ...result, phones, words };
    }
    return result;
  }
}
export function generateSyntheticDataset(options = {}) {
  const rng = options.rng ?? new Rng(options.seed ?? 1234);
  const lexicon = options.lexicon ?? defaultLexicon();
  const words = options.words ?? Array.from(lexicon.entries.keys());
  const count = options.count ?? 40;
  const wordsPerUtterance = options.wordsPerUtterance ?? 2;
  const dataset = [];
  for (let i = 0; i < count; i++) {
    const chosenWords = [];
    for (let w = 0; w < wordsPerUtterance; w++) {
      chosenWords.push(rng.choice(words));
    }
    const speaker = {
      basePitch: rng.range(95, 210),
      formantScale: rng.range(0.88, 1.14),
      speakingRate: rng.range(0.85, 1.2),
    };
    const synthesizer = new FormantSynthesizer({
      ...speaker,
      rng: new Rng(rng.int(0, 1000000000)),
      sampleRate: options.sampleRate ?? 16000,
    });
    const phones = lexicon.wordsToPhones(chosenWords, true);
    const result = synthesizer.synthesizePhones(phones, { returnSegments: true });
    dataset.push({
      id: `synth-${i}`,
      words: chosenWords,
      text: chosenWords.join(' '),
      phones,
      phoneIds: phones.map((phone) => lexicon.phoneToId.get(phone)),
      signal: result.signal,
      segments: result.segments,
      sampleRate: result.sampleRate,
      speaker,
    });
  }
  return dataset;
}
export function generatePhoneClassificationData(options = {}) {
  const rng = options.rng ?? new Rng(options.seed ?? 99);
  const phones = options.phones ?? ['a', 'e', 'i', 'o', 'u', 's', 'm', 't'];
  const perPhone = options.perPhone ?? 12;
  const dataset = [];
  for (const phone of phones) {
    for (let i = 0; i < perPhone; i++) {
      const synthesizer = new FormantSynthesizer({
        basePitch: rng.range(100, 200),
        formantScale: rng.range(0.9, 1.1),
        rng: new Rng(rng.int(0, 1000000000)),
      });
      const signal = synthesizer.synthesizePhones(['sil', phone, 'sil']);
      dataset.push({ phone, label: phones.indexOf(phone), signal, sampleRate: 16000 });
    }
  }
  return dataset;
}
