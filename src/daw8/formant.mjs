import { BreathNoise, GlottalSource, Vibrato, estimateOpenQuotient } from './source.mjs';
import { adsrValue, clamp, clamp01, lerp, midiToFreq, peakOf, rmsOf } from './util.mjs';
import { CONSONANTS, consonantNoiseGain, consonantVoicingGain, formantScaleForVoice, formantsForVoice, isConsonant } from './vowels.mjs';
import { phonemesForSyllableText, segmentDurations } from './phonemes.mjs';
export class Biquad {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.b0 = 1;
    this.b1 = 0;
    this.b2 = 0;
    this.a1 = 0;
    this.a2 = 0;
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
  setCoefficients(b0, b1, b2, a0, a1, a2) {
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
    return this;
  }
  setResonator(freq, bandwidth, gain = 1) {
    const clampedFreq = clamp(freq, 40, this.sampleRate * 0.48);
    const radius = Math.exp((-Math.PI * bandwidth) / this.sampleRate);
    const theta = (2 * Math.PI * clampedFreq) / this.sampleRate;
    const scale = gain * (1 - radius) * 0.92;
    this.b0 = scale;
    this.b1 = 0;
    this.b2 = -scale;
    this.a1 = -2 * radius * Math.cos(theta);
    this.a2 = radius * radius;
    return this;
  }
  setBandpass(freq, q) {
    const w0 = (2 * Math.PI * clamp(freq, 30, this.sampleRate * 0.48)) / this.sampleRate;
    const alpha = Math.sin(w0) / (2 * Math.max(0.1, q));
    return this.setCoefficients(alpha, 0, -alpha, 1 + alpha, -2 * Math.cos(w0), 1 - alpha);
  }
  setLowpass(freq, q = 0.707) {
    const w0 = (2 * Math.PI * clamp(freq, 30, this.sampleRate * 0.48)) / this.sampleRate;
    const alpha = Math.sin(w0) / (2 * q);
    const cos = Math.cos(w0);
    return this.setCoefficients((1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
  }
  setHighpass(freq, q = 0.707) {
    const w0 = (2 * Math.PI * clamp(freq, 20, this.sampleRate * 0.48)) / this.sampleRate;
    const alpha = Math.sin(w0) / (2 * q);
    const cos = Math.cos(w0);
    return this.setCoefficients((1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
  }
  setPeaking(freq, q, gainDb) {
    const w0 = (2 * Math.PI * clamp(freq, 30, this.sampleRate * 0.48)) / this.sampleRate;
    const alpha = Math.sin(w0) / (2 * q);
    const amp = Math.pow(10, gainDb / 40);
    const cos = Math.cos(w0);
    return this.setCoefficients(1 + alpha * amp, -2 * cos, 1 - alpha * amp, 1 + alpha / amp, -2 * cos, 1 - alpha / amp);
  }
  setLowShelf(freq, q, gainDb) {
    const w0 = (2 * Math.PI * clamp(freq, 30, this.sampleRate * 0.48)) / this.sampleRate;
    const alpha = Math.sin(w0) / (2 * q);
    const amp = Math.pow(10, gainDb / 40);
    const cos = Math.cos(w0);
    const root = 2 * Math.sqrt(amp) * alpha;
    return this.setCoefficients(
      amp * (amp + 1 - (amp - 1) * cos + root),
      2 * amp * (amp - 1 - (amp + 1) * cos),
      amp * (amp + 1 - (amp - 1) * cos - root),
      amp + 1 + (amp - 1) * cos + root,
      -2 * (amp - 1 + (amp + 1) * cos),
      amp + 1 + (amp - 1) * cos - root,
    );
  }
  setHighShelf(freq, q, gainDb) {
    const w0 = (2 * Math.PI * clamp(freq, 30, this.sampleRate * 0.48)) / this.sampleRate;
    const alpha = Math.sin(w0) / (2 * q);
    const amp = Math.pow(10, gainDb / 40);
    const cos = Math.cos(w0);
    const root = 2 * Math.sqrt(amp) * alpha;
    return this.setCoefficients(
      amp * (amp + 1 + (amp - 1) * cos + root),
      -2 * amp * (amp - 1 + (amp + 1) * cos),
      amp * (amp + 1 + (amp - 1) * cos - root),
      amp + 1 - (amp - 1) * cos + root,
      2 * (amp - 1 - (amp + 1) * cos),
      amp + 1 - (amp - 1) * cos - root,
    );
  }
  process(input) {
    const output = this.b0 * input + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = input;
    this.y2 = this.y1;
    this.y1 = output;
    return output;
  }
  reset() {
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
  magnitudeAt(freq) {
    const w = (2 * Math.PI * freq) / this.sampleRate;
    const cos1 = Math.cos(w);
    const sin1 = Math.sin(w);
    const cos2 = Math.cos(2 * w);
    const sin2 = Math.sin(2 * w);
    const numRe = this.b0 + this.b1 * cos1 + this.b2 * cos2;
    const numIm = -this.b1 * sin1 - this.b2 * sin2;
    const denRe = 1 + this.a1 * cos1 + this.a2 * cos2;
    const denIm = -this.a1 * sin1 - this.a2 * sin2;
    return Math.sqrt((numRe * numRe + numIm * numIm) / Math.max(1e-12, denRe * denRe + denIm * denIm));
  }
}
export class FormantBank {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.resonators = [0, 1, 2, 3].map(() => new Biquad(sampleRate));
    this.nasalResonator = new Biquad(sampleRate);
    this.nasalAntiResonator = new Biquad(sampleRate);
    this.radiation = new Biquad(sampleRate).setHighpass(90, 0.6);
    this.currentSet = null;
    this.nasalAmount = 0;
  }
  setFormants(set, nasalAmount = 0) {
    this.currentSet = set;
    this.nasalAmount = clamp01(nasalAmount);
    for (let i = 0; i < 4; i++) {
      const gain = 0.55 + set.amplitudes[i] * 1.5;
      this.resonators[i].setResonator(set.formants[i], set.bandwidths[i], gain);
    }
    this.nasalResonator.setResonator(270, 90, 1.1);
    this.nasalAntiResonator.setResonator(520, 160, 0.4);
  }
  process(input) {
    const weights = [1, 0.72, 0.52, 0.36];
    let parallel = 0;
    for (let i = 0; i < this.resonators.length; i++) {
      parallel += this.resonators[i].process(input) * weights[i];
    }
    let nasal = 0;
    if (this.nasalAmount > 0) {
      nasal = this.nasalResonator.process(input) * this.nasalAmount * 0.7;
      nasal -= this.nasalAntiResonator.process(input) * this.nasalAmount * 0.18;
    }
    const mixed = parallel * 0.62 + input * 0.035 + nasal;
    return this.radiation.process(mixed);
  }
  reset() {
    for (const resonator of this.resonators) resonator.reset();
    this.nasalResonator.reset();
    this.nasalAntiResonator.reset();
    this.radiation.reset();
  }
}
export const ARTICULATION_ENVELOPES = {
  legato: { attack: 0.11, decay: 0.1, sustain: 0.92, release: 0.16, gapRatio: 0.02, accent: 1 },
  normal: { attack: 0.07, decay: 0.12, sustain: 0.86, release: 0.15, gapRatio: 0.08, accent: 1 },
  staccato: { attack: 0.025, decay: 0.08, sustain: 0.55, release: 0.07, gapRatio: 0.45, accent: 1.08 },
  marcato: { attack: 0.018, decay: 0.16, sustain: 0.72, release: 0.11, gapRatio: 0.16, accent: 1.28 },
  tenuto: { attack: 0.05, decay: 0.06, sustain: 0.97, release: 0.1, gapRatio: 0.04, accent: 1.05 },
  sforzando: { attack: 0.012, decay: 0.3, sustain: 0.62, release: 0.18, gapRatio: 0.1, accent: 1.45 },
  breath: { attack: 0.22, decay: 0.14, sustain: 0.8, release: 0.28, gapRatio: 0.05, accent: 0.9 },
};
export function articulationEnvelope(name) {
  const found = ARTICULATION_ENVELOPES[name];
  if (!found) throw new Error('unknown articulation: ' + name);
  return { ...found };
}
export function effectiveDuration(duration, articulation) {
  const env = articulationEnvelope(articulation || 'normal');
  return duration * (1 - env.gapRatio);
}
export class ChoirVoice {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 44100;
    this.voiceType = options.voiceType ?? 'alto';
    this.formantScale = options.formantScale ?? formantScaleForVoice(this.voiceType);
    this.seed = options.seed ?? 1;
    this.breathiness = options.breathiness ?? 0.14;
    this.brightness = options.brightness ?? 0;
    this.vibratoOptions = options.vibrato || {};
    this.singerFormantGain = options.singerFormantGain ?? 0.35;
  }
  renderNote(note) {
    const sampleRate = this.sampleRate;
    const duration = Math.max(0.03, note.duration ?? 1);
    const articulation = note.articulation || 'legato';
    const env = articulationEnvelope(articulation);
    const sounding = Math.max(0.03, effectiveDuration(duration, articulation));
    const length = Math.round(duration * sampleRate);
    const soundingLength = Math.min(length, Math.round(sounding * sampleRate));
    const midi = note.midi ?? 60;
    const velocity = clamp01(note.velocity ?? 0.72);
    const effort = clamp01(0.18 + velocity * 0.82);
    const baseFreq = midiToFreq(midi) * Math.pow(2, (note.detuneCents ?? 0) / 1200);
    const phonemes = note.phonemes && note.phonemes.length
      ? note.phonemes
      : phonemesForSyllableText(note.syllable || note.vowel || 'a', note.lang || 'pl');
    const segments = segmentDurations(phonemes, sounding, { legato: articulation === 'legato' });
    const source = new GlottalSource(sampleRate, {
      seed: this.seed + Math.round(midi * 13 + duration * 100),
      breathiness: this.breathiness * (1.25 - effort * 0.6),
      jitter: note.jitter ?? 0.0035,
      shimmer: note.shimmer ?? 0.025,
    });
    source.setEffort(effort);
    source.openQuotient = estimateOpenQuotient(effort, note.register || 'modal');
    const vibrato = new Vibrato({
      rateHz: this.vibratoOptions.rateHz ?? 5.3,
      depthCents: (this.vibratoOptions.depthCents ?? 30) * (0.55 + effort * 0.6),
      delaySec: this.vibratoOptions.delaySec ?? 0.16,
      onsetSec: this.vibratoOptions.onsetSec ?? 0.32,
      phase: this.vibratoOptions.phase ?? 0,
    });
    const bank = new FormantBank(sampleRate);
    const noise = new BreathNoise(sampleRate, { seed: this.seed + 777, brightness: 0.85 });
    const noiseFilter = new Biquad(sampleRate);
    const singerFilter = new Biquad(sampleRate).setPeaking(2850 * this.formantScale, 1.15, 3.2 * this.singerFormantGain * effort);
    const out = new Float32Array(length);
    let segmentIndex = 0;
    let smoothedFreq = note.glideFromMidi ? midiToFreq(note.glideFromMidi) : baseFreq;
    let smoothedGain = 0;
    for (let i = 0; i < soundingLength; i++) {
      const t = i / sampleRate;
      while (segmentIndex < segments.length - 1 && t >= segments[segmentIndex].end) segmentIndex += 1;
      const segment = segments[segmentIndex];
      const localT = segment.duration > 0 ? (t - segment.start) / segment.duration : 0;
      const phoneme = segment.phoneme;
      let targetFreq = baseFreq * vibrato.ratioAt(t);
      if (note.glideFromMidi && t < (note.glideSec ?? 0.1)) {
        const amount = t / (note.glideSec ?? 0.1);
        targetFreq = Math.exp(lerp(Math.log(midiToFreq(note.glideFromMidi)), Math.log(baseFreq), amount * amount)) * vibrato.ratioAt(t);
      }
      if (note.pitchDriftCentsPerSec) targetFreq *= Math.pow(2, (note.pitchDriftCentsPerSec * t) / 1200);
      smoothedFreq = lerp(smoothedFreq, targetFreq, 0.035);
      let vowelId = 'a';
      let nasalAmount = note.nasalAmount ?? 0;
      let voicingGain = 1;
      let noiseGain = 0;
      let noiseHz = 5000;
      if (phoneme.kind === 'vowel' || phoneme.kind === 'diphthong') {
        vowelId = phoneme.id;
      } else if (phoneme.kind === 'consonant' && isConsonant(phoneme.id)) {
        const info = CONSONANTS[phoneme.id];
        const nextVowel = segments.slice(segmentIndex + 1).find((s) => s.phoneme.kind !== 'consonant');
        const prevVowel = segments.slice(0, segmentIndex).reverse().find((s) => s.phoneme.kind !== 'consonant');
        vowelId = (nextVowel || prevVowel || { phoneme: { id: 'a' } }).phoneme.id;
        voicingGain = consonantVoicingGain(phoneme.id);
        noiseGain = consonantNoiseGain(phoneme.id);
        noiseHz = info.noiseHz;
        if (info.type === 'nasal') nasalAmount = Math.max(nasalAmount, 0.85);
        if (info.type === 'plosive' && localT < 0.45) {
          voicingGain *= 0.08;
          noiseGain *= localT < 0.2 ? 0.1 : 1.25;
        }
        if (info.type === 'affricate' && localT < 0.3) voicingGain *= 0.25;
      }
      if (i % 32 === 0) {
        const set = formantsForVoice(vowelId, {
          t: localT,
          formantScale: this.formantScale * (note.formantScale ?? 1),
          f0: smoothedFreq,
          brightness: this.brightness,
          nasalAmount,
        });
        bank.setFormants(set, nasalAmount);
        noiseFilter.setBandpass(clamp(noiseHz, 300, 9500), noiseHz > 3500 ? 0.8 : 1.6);
      }
      const excitation = source.nextSample(smoothedFreq) * voicingGain;
      let sample = bank.process(excitation);
      if (noiseGain > 0.01) sample += noiseFilter.process(noise.next()) * noiseGain * 0.55;
      sample = singerFilter.process(sample);
      const envelope = adsrValue(t, sounding, env) * env.accent;
      const targetGain = envelope * (0.24 + velocity * 0.76);
      smoothedGain = lerp(smoothedGain, targetGain, i < 200 ? 0.08 : 0.012);
      out[i] = sample * smoothedGain * 2.8;
    }
    const soundingRms = rmsOf(out, 0, soundingLength);
    if (soundingRms > 0.001) {
      const targetRms = 0.17 * (0.22 + velocity) * Math.min(1.25, env.accent);
      const loudnessScale = clamp(targetRms / soundingRms, 0.22, 2.4);
      for (let i = 0; i < out.length; i++) out[i] *= loudnessScale;
    }
    const peak = peakOf(out);
    if (peak > 0.98) {
      const scale = 0.98 / peak;
      for (let i = 0; i < out.length; i++) out[i] *= scale;
    }
    return out;
  }
}
export function renderVowelTone(vowelId, midi, duration, options = {}) {
  const voice = new ChoirVoice(options);
  return voice.renderNote({ midi, duration, syllable: vowelId, velocity: options.velocity, articulation: options.articulation });
}
export function formantResponseCurve(vowelId, options = {}) {
  const sampleRate = options.sampleRate ?? 44100;
  const bank = new FormantBank(sampleRate);
  const set = formantsForVoice(vowelId, { formantScale: options.formantScale ?? 1, f0: options.f0 ?? 220 });
  bank.setFormants(set, options.nasalAmount ?? 0);
  const points = [];
  const count = options.points ?? 64;
  for (let i = 0; i < count; i++) {
    const freq = 80 * Math.pow(12000 / 80, i / (count - 1));
    const weights = [1, 0.72, 0.52, 0.36];
    let magnitude = 0.035;
    bank.resonators.forEach((resonator, index) => {
      magnitude += resonator.magnitudeAt(freq) * weights[index] * 0.62;
    });
    points.push({ freq, magnitude, db: 20 * Math.log10(Math.max(1e-9, magnitude)) });
  }
  return points;
}
