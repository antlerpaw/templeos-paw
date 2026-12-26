import { RNG, clamp } from "./rng.mjs";
import { melSpectrogram, normalizeFrames, peakAmplitude, rmsEnergy } from "./dsp.mjs";
export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export function midiToFreq(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}
export function freqToMidi(freq) {
  return 69 + 12 * Math.log2(Math.max(1e-9, freq) / 440);
}
export function noteNameToMidi(name) {
  const match = /^([A-G])(#|b)?(-?\d+)$/.exec(String(name).trim());
  if (!match) throw new RangeError(`bad note name ${name}`);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1]];
  const accidental = match[2] === "#" ? 1 : match[2] === "b" ? -1 : 0;
  const octave = Number(match[3]);
  return (octave + 1) * 12 + base + accidental;
}
export function midiToNoteName(midi) {
  const rounded = Math.round(midi);
  return `${NOTE_NAMES[((rounded % 12) + 12) % 12]}${Math.floor(rounded / 12) - 1}`;
}
export function centsBetween(freqA, freqB) {
  return 1200 * Math.log2(Math.max(1e-9, freqA) / Math.max(1e-9, freqB));
}
export function adsrEnvelope(length, sampleRate, options = {}) {
  const attack = Math.floor((options.attack ?? 0.01) * sampleRate);
  const decay = Math.floor((options.decay ?? 0.05) * sampleRate);
  const sustain = options.sustain ?? 0.7;
  const release = Math.floor((options.release ?? 0.08) * sampleRate);
  const out = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    if (i < attack) out[i] = attack ? i / attack : 1;
    else if (i < attack + decay) out[i] = 1 - (1 - sustain) * ((i - attack) / Math.max(1, decay));
    else if (i < length - release) out[i] = sustain;
    else out[i] = sustain * Math.max(0, (length - i) / Math.max(1, release));
  }
  return out;
}
export function applyEnvelope(signal, envelope) {
  const out = new Float64Array(signal.length);
  for (let i = 0; i < signal.length; i++) out[i] = signal[i] * (envelope[i] ?? 0);
  return out;
}
export function waveformSample(kind, phase) {
  const cycle = phase - Math.floor(phase);
  if (kind === "square") return cycle < 0.5 ? 1 : -1;
  if (kind === "sawtooth") return 2 * cycle - 1;
  if (kind === "triangle") return cycle < 0.5 ? 4 * cycle - 1 : 3 - 4 * cycle;
  if (kind === "pulse") return cycle < 0.25 ? 1 : -0.3333333333;
  return Math.sin(2 * Math.PI * phase);
}
export function synthTone(options = {}) {
  const sampleRate = options.sampleRate ?? 16000;
  const duration = options.duration ?? 0.5;
  const freq = options.frequency ?? midiToFreq(options.midi ?? 69);
  const kind = options.waveform ?? "sine";
  const amplitude = options.amplitude ?? 0.5;
  const harmonics = options.harmonics ?? 1;
  const length = Math.floor(sampleRate * duration);
  const out = new Float64Array(length);
  let phase = options.phase ?? 0;
  const vibratoRate = options.vibratoRate ?? 0;
  const vibratoDepth = options.vibratoDepth ?? 0;
  for (let i = 0; i < length; i++) {
    const time = i / sampleRate;
    const vibrato = 1 + vibratoDepth * Math.sin(2 * Math.PI * vibratoRate * time);
    phase += (freq * vibrato) / sampleRate;
    let value = 0;
    let weightTotal = 0;
    for (let harmonic = 1; harmonic <= harmonics; harmonic++) {
      const weight = 1 / harmonic;
      value += weight * waveformSample(kind, phase * harmonic);
      weightTotal += weight;
    }
    out[i] = amplitude * (value / Math.max(1e-9, weightTotal));
  }
  if (options.envelope !== false) {
    const envelope = adsrEnvelope(length, sampleRate, options);
    for (let i = 0; i < length; i++) out[i] *= envelope[i];
  }
  return out;
}
export function synthChord(midis, options = {}) {
  const sampleRate = options.sampleRate ?? 16000;
  const duration = options.duration ?? 0.6;
  const length = Math.floor(sampleRate * duration);
  const out = new Float64Array(length);
  midis.forEach((midi, index) => {
    const tone = synthTone({ ...options, midi, duration, amplitude: (options.amplitude ?? 0.5) / midis.length, phase: index * 0.13 });
    for (let i = 0; i < length; i++) out[i] += tone[i];
  });
  return out;
}
export function synthMelody(notes, options = {}) {
  const sampleRate = options.sampleRate ?? 16000;
  const noteDuration = options.noteDuration ?? 0.18;
  const gap = options.gap ?? 0.02;
  const segments = [];
  let total = 0;
  for (const note of notes) {
    const midi = typeof note === "number" ? note : note.midi;
    const beats = typeof note === "number" ? 1 : note.beats ?? 1;
    const duration = noteDuration * beats;
    const segment = midi === null || midi === undefined
      ? new Float64Array(Math.floor(sampleRate * duration))
      : synthTone({ ...options, midi, duration });
    segments.push(segment);
    total += segment.length + Math.floor(sampleRate * gap);
  }
  const out = new Float64Array(total);
  let offset = 0;
  for (const segment of segments) {
    out.set(segment, offset);
    offset += segment.length + Math.floor(sampleRate * gap);
  }
  return out;
}
export function synthArpeggio(midis, options = {}) {
  const repeats = options.repeats ?? 2;
  const pattern = [];
  for (let repeat = 0; repeat < repeats; repeat++) {
    const order = repeat % 2 === 0 ? midis : [...midis].reverse();
    for (const midi of order) pattern.push(midi);
  }
  return synthMelody(pattern, { ...options, noteDuration: options.noteDuration ?? 0.12 });
}
export function templeBeepSequence(options = {}) {
  const rng = options.rng ?? new RNG(options.seed ?? 42);
  const scale = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 79];
  const notes = [];
  const count = options.count ?? 16;
  let index = rng.int(2, 6);
  for (let i = 0; i < count; i++) {
    notes.push(scale[index]);
    index = clamp(index + rng.int(-2, 3), 0, scale.length - 1);
  }
  return synthMelody(notes, { ...options, waveform: "square", noteDuration: options.noteDuration ?? 0.09, gap: 0.01, amplitude: 0.28, sustain: 0.9, release: 0.02 });
}
export const SATA_ANDAGI_JINGLE = [
  { midi: 72, beats: 1 }, { midi: 76, beats: 1 }, { midi: 79, beats: 1 }, { midi: 76, beats: 1 },
  { midi: 81, beats: 2 }, { midi: 79, beats: 1 }, { midi: 76, beats: 1 },
  { midi: 74, beats: 1 }, { midi: 72, beats: 1 }, { midi: 74, beats: 1 }, { midi: 76, beats: 2 },
  { midi: 69, beats: 1 }, { midi: 72, beats: 1 }, { midi: 76, beats: 3 },
];
export function sataAndagiJingle(options = {}) {
  return synthMelody(SATA_ANDAGI_JINGLE, { ...options, waveform: options.waveform ?? "triangle", noteDuration: options.noteDuration ?? 0.16, harmonics: 3, amplitude: 0.45 });
}
export function synthDrumHit(kind = "kick", options = {}) {
  const sampleRate = options.sampleRate ?? 16000;
  const duration = options.duration ?? 0.25;
  const length = Math.floor(sampleRate * duration);
  const out = new Float64Array(length);
  const rng = options.rng ?? new RNG(99);
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const time = i / sampleRate;
    const decay = Math.exp(-time * (kind === "kick" ? 18 : 45));
    if (kind === "kick") {
      const freq = 55 + 110 * Math.exp(-time * 30);
      phase += freq / sampleRate;
      out[i] = Math.sin(2 * Math.PI * phase) * decay;
    } else if (kind === "snare") {
      out[i] = (rng.gaussian(0, 0.6) + 0.4 * Math.sin(2 * Math.PI * 190 * time)) * decay;
    } else {
      out[i] = rng.gaussian(0, 0.35) * decay;
    }
  }
  return out;
}
export function synthNoise(duration, options = {}) {
  const sampleRate = options.sampleRate ?? 16000;
  const rng = options.rng ?? new RNG(options.seed ?? 5);
  const length = Math.floor(sampleRate * duration);
  const out = new Float64Array(length);
  let pinkState = 0;
  for (let i = 0; i < length; i++) {
    const white = rng.gaussian(0, 0.4);
    pinkState = 0.94 * pinkState + 0.06 * white;
    out[i] = options.kind === "pink" ? pinkState * 4 : white;
  }
  return out;
}
export function mixSignals(signals, gains = null) {
  const length = Math.max(...signals.map((signal) => signal.length), 0);
  const out = new Float64Array(length);
  signals.forEach((signal, index) => {
    const gain = gains ? gains[index] : 1;
    for (let i = 0; i < signal.length; i++) out[i] += gain * signal[i];
  });
  return out;
}
export function normalizePeak(signal, target = 0.95) {
  const peak = peakAmplitude(signal);
  const out = Float64Array.from(signal);
  if (peak <= 1e-12) return out;
  const gain = target / peak;
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  return out;
}
export function normalizeRms(signal, target = 0.2) {
  const rms = rmsEnergy(signal);
  const out = Float64Array.from(signal);
  if (rms <= 1e-12) return out;
  const gain = target / rms;
  for (let i = 0; i < out.length; i++) out[i] = clamp(out[i] * gain, -1, 1);
  return out;
}
export function fadeInOut(signal, sampleRate, fadeSeconds = 0.01) {
  const out = Float64Array.from(signal);
  const fade = Math.min(Math.floor(sampleRate * fadeSeconds), Math.floor(out.length / 2));
  for (let i = 0; i < fade; i++) {
    const gain = i / Math.max(1, fade);
    out[i] *= gain;
    out[out.length - 1 - i] *= gain;
  }
  return out;
}
export function trimSilence(signal, threshold = 0.01) {
  let start = 0;
  let end = signal.length;
  while (start < end && Math.abs(signal[start]) < threshold) start++;
  while (end > start && Math.abs(signal[end - 1]) < threshold) end--;
  return signal.slice(start, end);
}
export function padSignal(signal, targetLength, value = 0) {
  if (signal.length >= targetLength) return signal.slice(0, targetLength);
  const out = new Float64Array(targetLength);
  out.fill(value);
  out.set(signal);
  return out;
}
export function randomCrop(signal, targetLength, rng) {
  if (signal.length <= targetLength) return padSignal(signal, targetLength);
  const start = rng.int(0, signal.length - targetLength + 1);
  return signal.slice(start, start + targetLength);
}
export function addNoise(signal, snrDb, rng) {
  const signalPower = rmsEnergy(signal) ** 2;
  const noisePower = signalPower / 10 ** (snrDb / 10);
  const noiseStd = Math.sqrt(noisePower);
  const out = new Float64Array(signal.length);
  for (let i = 0; i < signal.length; i++) out[i] = signal[i] + rng.gaussian(0, noiseStd);
  return out;
}
export function resampleLinear(signal, fromRate, toRate) {
  if (fromRate === toRate) return Float64Array.from(signal);
  const outLength = Math.max(1, Math.round((signal.length * toRate) / fromRate));
  const out = new Float64Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const position = (i * fromRate) / toRate;
    const index = Math.floor(position);
    const fraction = position - index;
    const a = signal[Math.min(signal.length - 1, index)] ?? 0;
    const b = signal[Math.min(signal.length - 1, index + 1)] ?? a;
    out[i] = a + (b - a) * fraction;
  }
  return out;
}
export function timeStretch(signal, factor) {
  const sampleRate = 16000;
  return resampleLinear(signal, sampleRate, Math.round(sampleRate / factor));
}
export function pitchShiftResample(signal, semitones) {
  const factor = 2 ** (semitones / 12);
  const shifted = resampleLinear(signal, 16000, Math.round(16000 / factor));
  return padSignal(shifted, signal.length);
}
export function muLawEncodeSample(sample, mu = 255) {
  const clamped = clamp(sample, -1, 1);
  const sign = clamped < 0 ? 0 : 1;
  const magnitude = Math.log(1 + mu * Math.abs(clamped)) / Math.log(1 + mu);
  const quantized = Math.min(127, Math.floor(magnitude * 128));
  return sign * 128 + quantized;
}
export function muLawDecodeSample(token, mu = 255) {
  const sign = token >= 128 ? 1 : -1;
  const quantized = token % 128;
  const magnitude = ((1 + mu) ** ((quantized + 0.5) / 128) - 1) / mu;
  return sign * magnitude;
}
export function muLawEncode(signal, mu = 255) {
  const tokens = new Uint8Array(signal.length);
  for (let i = 0; i < signal.length; i++) tokens[i] = muLawEncodeSample(signal[i], mu);
  return tokens;
}
export function muLawDecode(tokens, mu = 255) {
  const out = new Float64Array(tokens.length);
  for (let i = 0; i < tokens.length; i++) out[i] = muLawDecodeSample(tokens[i], mu);
  return out;
}
export function linearQuantize(signal, levels = 256) {
  const tokens = new Uint16Array(signal.length);
  for (let i = 0; i < signal.length; i++) {
    tokens[i] = clamp(Math.round(((clamp(signal[i], -1, 1) + 1) / 2) * (levels - 1)), 0, levels - 1);
  }
  return tokens;
}
export function linearDequantize(tokens, levels = 256) {
  const out = new Float64Array(tokens.length);
  for (let i = 0; i < tokens.length; i++) out[i] = (tokens[i] / (levels - 1)) * 2 - 1;
  return out;
}
export function wavEncode(signal, sampleRate = 16000, options = {}) {
  const channels = options.channels ?? 1;
  const bitsPerSample = options.bitsPerSample ?? 16;
  const bytesPerSample = bitsPerSample / 8;
  const dataLength = signal.length * channels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);
  const writeText = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, bitsPerSample, true);
  writeText(36, "data");
  view.setUint32(40, dataLength, true);
  let offset = 44;
  for (let i = 0; i < signal.length; i++) {
    for (let channel = 0; channel < channels; channel++) {
      const sample = clamp(signal[i], -1, 1);
      if (bitsPerSample === 16) view.setInt16(offset, Math.round(sample * 32767), true);
      else if (bitsPerSample === 8) view.setUint8(offset, Math.round((sample + 1) * 127.5));
      else if (bitsPerSample === 32) view.setInt32(offset, Math.round(sample * 2147483647), true);
      offset += bytesPerSample;
    }
  }
  return new Uint8Array(buffer);
}
export function wavDecode(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readText = (offset, length) => {
    let text = "";
    for (let i = 0; i < length; i++) text += String.fromCharCode(view.getUint8(offset + i));
    return text;
  };
  if (readText(0, 4) !== "RIFF" || readText(8, 4) !== "WAVE") throw new Error("not a WAV file");
  let offset = 12;
  let channels = 1;
  let sampleRate = 16000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataLength = 0;
  while (offset + 8 <= bytes.length) {
    const chunkId = readText(offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === "fmt ") {
      channels = view.getUint16(offset + 10, true);
      sampleRate = view.getUint32(offset + 12, true);
      bitsPerSample = view.getUint16(offset + 22, true);
    } else if (chunkId === "data") {
      dataOffset = offset + 8;
      dataLength = chunkSize;
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  if (dataOffset < 0) throw new Error("WAV data chunk missing");
  const bytesPerSample = bitsPerSample / 8;
  const frameCount = Math.floor(dataLength / (bytesPerSample * channels));
  const signal = new Float64Array(frameCount);
  for (let frame = 0; frame < frameCount; frame++) {
    let sum = 0;
    for (let channel = 0; channel < channels; channel++) {
      const position = dataOffset + (frame * channels + channel) * bytesPerSample;
      if (bitsPerSample === 16) sum += view.getInt16(position, true) / 32768;
      else if (bitsPerSample === 8) sum += view.getUint8(position) / 127.5 - 1;
      else if (bitsPerSample === 32) sum += view.getInt32(position, true) / 2147483648;
    }
    signal[frame] = sum / channels;
  }
  return { signal, sampleRate, channels, bitsPerSample, duration: frameCount / sampleRate };
}
export function biquadCoefficients(kind, frequency, sampleRate, q = 0.7071) {
  const omega = (2 * Math.PI * frequency) / sampleRate;
  const alpha = Math.sin(omega) / (2 * q);
  const cos = Math.cos(omega);
  let b0;
  let b1;
  let b2;
  const a0 = 1 + alpha;
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  if (kind === "highpass") {
    b0 = (1 + cos) / 2;
    b1 = -(1 + cos);
    b2 = (1 + cos) / 2;
  } else if (kind === "bandpass") {
    b0 = alpha;
    b1 = 0;
    b2 = -alpha;
  } else {
    b0 = (1 - cos) / 2;
    b1 = 1 - cos;
    b2 = (1 - cos) / 2;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}
export function applyBiquad(signal, coefficients) {
  const out = new Float64Array(signal.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < signal.length; i++) {
    const x0 = signal[i];
    const y0 = coefficients.b0 * x0 + coefficients.b1 * x1 + coefficients.b2 * x2
      - coefficients.a1 * y1 - coefficients.a2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}
export function lowpass(signal, frequency, sampleRate) {
  return applyBiquad(signal, biquadCoefficients("lowpass", frequency, sampleRate));
}
export function highpass(signal, frequency, sampleRate) {
  return applyBiquad(signal, biquadCoefficients("highpass", frequency, sampleRate));
}
export function delayEffect(signal, sampleRate, options = {}) {
  const delaySamples = Math.floor(sampleRate * (options.delaySeconds ?? 0.25));
  const feedback = options.feedback ?? 0.35;
  const mix = options.mix ?? 0.3;
  const out = Float64Array.from(signal);
  for (let i = delaySamples; i < out.length; i++) {
    out[i] += mix * out[i - delaySamples] * feedback + mix * signal[i - delaySamples] * (1 - feedback);
  }
  return out;
}
export function reverbLite(signal, sampleRate, options = {}) {
  const combDelays = [0.0297, 0.0371, 0.0411, 0.0437];
  const feedback = options.feedback ?? 0.72;
  const mix = options.mix ?? 0.25;
  let wet = new Float64Array(signal.length);
  for (const delaySeconds of combDelays) {
    const delay = Math.max(1, Math.floor(sampleRate * delaySeconds));
    const comb = new Float64Array(signal.length);
    for (let i = 0; i < signal.length; i++) {
      const delayed = i >= delay ? comb[i - delay] : 0;
      comb[i] = signal[i] + feedback * delayed;
    }
    for (let i = 0; i < signal.length; i++) wet[i] += comb[i] / combDelays.length;
  }
  const allpassDelay = Math.floor(sampleRate * 0.005);
  const allpass = new Float64Array(signal.length);
  for (let i = 0; i < signal.length; i++) {
    const delayedIn = i >= allpassDelay ? wet[i - allpassDelay] : 0;
    const delayedOut = i >= allpassDelay ? allpass[i - allpassDelay] : 0;
    allpass[i] = -0.5 * wet[i] + delayedIn + 0.5 * delayedOut;
  }
  wet = allpass;
  const out = new Float64Array(signal.length);
  for (let i = 0; i < signal.length; i++) out[i] = (1 - mix) * signal[i] + mix * wet[i];
  return normalizePeak(out, 0.98);
}
export function chorusLite(signal, sampleRate, options = {}) {
  const rate = options.rate ?? 0.8;
  const depthSamples = (options.depthMs ?? 4) * sampleRate / 1000;
  const baseDelay = (options.baseMs ?? 15) * sampleRate / 1000;
  const mix = options.mix ?? 0.35;
  const out = new Float64Array(signal.length);
  for (let i = 0; i < signal.length; i++) {
    const delay = baseDelay + depthSamples * Math.sin(2 * Math.PI * rate * i / sampleRate);
    const position = i - delay;
    const index = Math.floor(position);
    const fraction = position - index;
    const a = index >= 0 ? signal[index] : 0;
    const b = index + 1 >= 0 && index + 1 < signal.length ? signal[index + 1] : a;
    out[i] = (1 - mix) * signal[i] + mix * (a + (b - a) * fraction);
  }
  return out;
}
export function softClip(signal, drive = 2) {
  const out = new Float64Array(signal.length);
  for (let i = 0; i < signal.length; i++) out[i] = Math.tanh(drive * signal[i]) / Math.tanh(drive);
  return out;
}
export function bitCrush(signal, bits = 6, downsample = 2) {
  const levels = 2 ** bits;
  const out = new Float64Array(signal.length);
  let held = 0;
  for (let i = 0; i < signal.length; i++) {
    if (i % downsample === 0) held = Math.round(clamp(signal[i], -1, 1) * levels) / levels;
    out[i] = held;
  }
  return out;
}
export const SYNTHETIC_PROMPTS = [
  "soft sine tone cloud",
  "warm chord sata andagi",
  "templeos square beep melody",
  "bright arpeggio paw",
  "dreamy triangle jingle",
  "low hum and sparkle",
];
export function makeSyntheticClip(kind, rng, options = {}) {
  const sampleRate = options.sampleRate ?? 8000;
  const duration = options.duration ?? 0.64;
  let waveform;
  let prompt;
  let notes = [];
  if (kind === "tone") {
    const midi = rng.choice([57, 60, 62, 64, 67, 69, 72]);
    notes = [midi];
    waveform = synthTone({ sampleRate, duration, midi, waveform: rng.choice(["sine", "triangle"]), harmonics: rng.int(1, 4) });
    prompt = `soft tone ${midiToNoteName(midi)}`;
  } else if (kind === "chord") {
    const root = rng.choice([48, 50, 53, 55, 57, 60]);
    const quality = rng.choice([[0, 4, 7], [0, 3, 7], [0, 4, 7, 11], [0, 3, 7, 10]]);
    notes = quality.map((interval) => root + interval);
    waveform = synthChord(notes, { sampleRate, duration, waveform: "triangle", harmonics: 2 });
    prompt = `warm chord ${midiToNoteName(root)}`;
  } else if (kind === "beeps") {
    waveform = templeBeepSequence({ sampleRate, rng, count: 8, noteDuration: duration / 9 });
    prompt = "templeos square beep melody";
    notes = [72, 76, 79];
  } else if (kind === "jingle") {
    waveform = sataAndagiJingle({ sampleRate, noteDuration: duration / 16 });
    prompt = "sata andagi jingle cute";
    notes = SATA_ANDAGI_JINGLE.map((note) => note.midi);
  } else if (kind === "arpeggio") {
    const root = rng.choice([57, 60, 62, 65]);
    notes = [root, root + 4, root + 7, root + 12];
    waveform = synthArpeggio(notes, { sampleRate, repeats: 2, noteDuration: duration / 9, waveform: "sine", harmonics: 2 });
    prompt = "bright arpeggio paw";
  } else {
    const kick = synthDrumHit("kick", { sampleRate, duration: duration / 2, rng });
    const hat = synthDrumHit("hat", { sampleRate, duration: duration / 2, rng });
    waveform = mixSignals([padSignal(kick, Math.floor(sampleRate * duration)), padSignal(hat, Math.floor(sampleRate * duration))]);
    prompt = "soft drum paw beat";
  }
  const targetLength = Math.floor(sampleRate * duration);
  waveform = fadeInOut(padSignal(waveform, targetLength), sampleRate, 0.005);
  waveform = normalizePeak(waveform, 0.9);
  return { waveform, prompt, kind, notes, sampleRate, duration };
}
export function makeSyntheticDataset(options = {}) {
  const rng = options.rng ?? new RNG(options.seed ?? 1234);
  const count = options.count ?? 24;
  const kinds = options.kinds ?? ["tone", "chord", "beeps", "jingle", "arpeggio", "drum"];
  const clips = [];
  for (let i = 0; i < count; i++) {
    clips.push(makeSyntheticClip(kinds[i % kinds.length], rng, options));
  }
  return clips;
}
export function clipToMel(clip, options = {}) {
  const result = melSpectrogram(clip.waveform, {
    sampleRate: clip.sampleRate,
    fftSize: options.fftSize ?? 256,
    hop: options.hop ?? 64,
    nMels: options.nMels ?? 24,
    fMin: options.fMin ?? 40,
    fMax: options.fMax ?? clip.sampleRate / 2,
  });
  return { ...result, prompt: clip.prompt, kind: clip.kind, notes: clip.notes };
}
export function datasetToMel(clips, options = {}) {
  return clips.map((clip) => clipToMel(clip, options));
}
export function buildFrameDataset(melItems, options = {}) {
  const allFrames = [];
  for (const item of melItems) for (const frame of item.logMel) allFrames.push(frame);
  const stats = normalizeFrames(allFrames);
  let offset = 0;
  const sequences = melItems.map((item) => {
    const frames = stats.normalized.slice(offset, offset + item.logMel.length);
    offset += item.logMel.length;
    return { frames, prompt: item.prompt, kind: item.kind, rawLogMel: item.logMel };
  });
  return { sequences, mean: stats.mean, std: stats.std, frameDim: allFrames[0]?.length ?? 0 };
}
export function splitDataset(items, trainFraction = 0.8, rng = new RNG(3)) {
  const shuffled = rng.shuffle(items);
  const split = Math.max(1, Math.floor(shuffled.length * trainFraction));
  return { train: shuffled.slice(0, split), validation: shuffled.slice(split) };
}
export function batchSequences(sequences, batchSize, rng) {
  const shuffled = rng.shuffle(sequences);
  const batches = [];
  for (let i = 0; i < shuffled.length; i += batchSize) batches.push(shuffled.slice(i, i + batchSize));
  return batches;
}
export function augmentClip(clip, rng, options = {}) {
  let waveform = Float64Array.from(clip.waveform);
  if (rng.bool(0.5)) waveform = addNoise(waveform, rng.range(18, 35), rng);
  if (rng.bool(0.4)) waveform = pitchShiftResample(waveform, rng.int(-2, 3));
  if (rng.bool(0.3)) waveform = lowpass(waveform, rng.range(1500, 3500), clip.sampleRate);
  if (rng.bool(0.25)) waveform = delayEffect(waveform, clip.sampleRate, { delaySeconds: 0.12, mix: 0.15 });
  const gain = rng.range(0.7, 1);
  for (let i = 0; i < waveform.length; i++) waveform[i] *= gain;
  return { ...clip, waveform: normalizePeak(waveform, 0.95), augmented: true };
}
export function tokenizeWaveformMuLaw(clip, hop = 64) {
  const tokens = [];
  for (let i = 0; i < clip.waveform.length; i += hop) tokens.push(muLawEncodeSample(clip.waveform[i]));
  return tokens;
}
export function detokenizeMuLaw(tokens, hop = 64, sampleRate = 8000) {
  const coarse = muLawDecode(Uint8Array.from(tokens));
  return resampleLinear(coarse, sampleRate / hop, sampleRate);
}
