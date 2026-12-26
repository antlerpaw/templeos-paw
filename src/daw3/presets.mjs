import { SeededRng, TAU, midiToFreq, clamp01 } from "./util.mjs";
import { OnePole } from "./dsp.mjs";
export function synthTone(opts = {}) {
  const sampleRate = opts.sampleRate ?? 48000;
  const seconds = opts.seconds ?? 2;
  const freq = opts.freq ?? midiToFreq(opts.note ?? 60);
  const frames = Math.round(seconds * sampleRate);
  const out = new Float32Array(frames);
  const harmonics = opts.harmonics ?? [1, 0.5, 0.25, 0.12];
  const decay = opts.decay ?? 1.2;
  const attack = opts.attack ?? 0.003;
  const brightnessDecay = opts.brightnessDecay ?? 0.6;
  const rng = new SeededRng(opts.seed ?? 1234);
  const phases = harmonics.map(() => rng.next() * TAU);
  const noiseAmount = opts.noiseAmount ?? 0;
  const lp = new OnePole(sampleRate, opts.lowpassHz ?? 16000);
  for (let i = 0; i < frames; i++) {
    const t = i / sampleRate;
    const env = Math.min(1, t / Math.max(0.0001, attack)) * Math.exp(-t / Math.max(0.01, decay));
    let sample = 0;
    let norm = 0;
    harmonics.forEach((amp, h) => {
      const harmonicEnv = Math.exp(-t / Math.max(0.01, decay * Math.pow(brightnessDecay, h)));
      sample += amp * harmonicEnv * Math.sin(TAU * freq * (h + 1) * t + phases[h]);
      norm += amp;
    });
    sample /= Math.max(0.001, norm);
    if (noiseAmount > 0) sample += (rng.next() * 2 - 1) * noiseAmount * Math.exp(-t / 0.03);
    out[i] = lp.process(sample * env * (opts.gain ?? 0.85));
  }
  return out;
}
export function synthPluck(opts = {}) {
  const sampleRate = opts.sampleRate ?? 48000;
  const freq = opts.freq ?? midiToFreq(opts.note ?? 60);
  const seconds = opts.seconds ?? 1.8;
  const frames = Math.round(seconds * sampleRate);
  const period = Math.max(2, Math.round(sampleRate / freq));
  const delayLine = new Float32Array(period);
  const rng = new SeededRng(opts.seed ?? 777);
  for (let i = 0; i < period; i++) delayLine[i] = rng.next() * 2 - 1;
  const out = new Float32Array(frames);
  const damping = opts.damping ?? 0.996;
  const brightness = opts.brightness ?? 0.5;
  let index = 0;
  let prev = 0;
  for (let i = 0; i < frames; i++) {
    const current = delayLine[index];
    const next = delayLine[(index + 1) % period];
    const averaged = brightness * current + (1 - brightness) * 0.5 * (current + next);
    delayLine[index] = averaged * damping;
    out[i] = current * 0.8;
    prev = current;
    index = (index + 1) % period;
  }
  const fadeSamples = Math.min(frames, Math.round(sampleRate * 0.02));
  for (let i = 0; i < fadeSamples; i++) out[frames - fadeSamples + i] *= 1 - i / fadeSamples;
  return out;
}
export function synthDrum(kind, opts = {}) {
  const sampleRate = opts.sampleRate ?? 48000;
  const rng = new SeededRng(opts.seed ?? 99);
  if (kind === "kick") {
    const frames = Math.round((opts.seconds ?? 0.45) * sampleRate);
    const out = new Float32Array(frames);
    let phase = 0;
    for (let i = 0; i < frames; i++) {
      const t = i / sampleRate;
      const freq = 48 + 110 * Math.exp(-t / 0.035);
      phase += (TAU * freq) / sampleRate;
      const env = Math.exp(-t / 0.14);
      const click = (rng.next() * 2 - 1) * Math.exp(-t / 0.002) * 0.35;
      out[i] = Math.tanh(Math.sin(phase) * env * 1.4 + click) * 0.9;
    }
    return out;
  }
  if (kind === "snare") {
    const frames = Math.round((opts.seconds ?? 0.28) * sampleRate);
    const out = new Float32Array(frames);
    const hp = new OnePole(sampleRate, 1800, "highpass");
    for (let i = 0; i < frames; i++) {
      const t = i / sampleRate;
      const noise = hp.process(rng.next() * 2 - 1) * Math.exp(-t / 0.07);
      const body = Math.sin(TAU * 186 * t) * Math.exp(-t / 0.045) * 0.55;
      out[i] = (noise * 0.8 + body) * 0.85;
    }
    return out;
  }
  if (kind === "hat" || kind === "hihat") {
    const frames = Math.round((opts.seconds ?? 0.12) * sampleRate);
    const out = new Float32Array(frames);
    const hp = new OnePole(sampleRate, 7500, "highpass");
    const decay = opts.open ? 0.22 : 0.035;
    for (let i = 0; i < frames; i++) {
      const t = i / sampleRate;
      const metallic = Math.sin(TAU * 8123 * t) + Math.sin(TAU * 10777 * t) + Math.sin(TAU * 14491 * t);
      out[i] = hp.process((rng.next() * 2 - 1) * 0.6 + metallic * 0.12) * Math.exp(-t / decay) * 0.7;
    }
    return out;
  }
  if (kind === "clap") {
    const frames = Math.round((opts.seconds ?? 0.35) * sampleRate);
    const out = new Float32Array(frames);
    const bp = new OnePole(sampleRate, 1200);
    for (let i = 0; i < frames; i++) {
      const t = i / sampleRate;
      let env = Math.exp(-t / 0.09);
      for (const burst of [0, 0.012, 0.024]) env += Math.exp(-Math.abs(t - burst) / 0.004) * 0.7;
      out[i] = bp.process(rng.next() * 2 - 1) * env * 0.55;
    }
    return out;
  }
  throw new Error(`unknown drum kind: ${kind}`);
}
export function synthPadChord(notes, opts = {}) {
  const sampleRate = opts.sampleRate ?? 48000;
  const seconds = opts.seconds ?? 4;
  const frames = Math.round(seconds * sampleRate);
  const out = new Float32Array(frames);
  for (const note of notes) {
    for (const detuneCents of [-7, 0, 6]) {
      const freq = midiToFreq(note) * Math.pow(2, detuneCents / 1200);
      for (let i = 0; i < frames; i++) {
        const t = i / sampleRate;
        const env = Math.min(1, t / 0.6) * Math.min(1, (seconds - t) / 0.8);
        out[i] += (Math.sin(TAU * freq * t) + 0.35 * Math.sin(TAU * freq * 2 * t)) * env;
      }
    }
  }
  const norm = 0.55 / Math.max(1, notes.length);
  for (let i = 0; i < frames; i++) out[i] *= norm;
  return out;
}
const PRESET_DEFINITIONS = [
  {
    id: "cloud-piano", name: "Cloud Piano", category: "keys",
    description: "Soft multisampled piano-ish tone, velocity layers brighten the harmonics.",
    rootNotes: [36, 48, 60, 72, 84], velocityLayers: 3, synth: "tone",
    harmonics: [1, 0.62, 0.31, 0.14, 0.06], decay: 2.4, loopMode: "off",
    ampEnv: { attack: 0.003, decay: 1.8, sustain: 0.18, release: 0.4 },
    filter: { kind: "lowpass", cutoff: 9500, resonance: 0.12, envAmount: 0.45 },
    sends: { delay: 0.1, reverb: 0.32 }, polyphony: 32, chorusMix: 0.05,
  },
  {
    id: "sata-andagi-pad", name: "Sata Andagi Pad", category: "pad",
    description: "Warm looping pad with slow attack, named after a certain favourite snack.",
    rootNotes: [41, 53, 65, 77], velocityLayers: 2, synth: "tone",
    harmonics: [1, 0.45, 0.2, 0.32], decay: 6, loopMode: "forward", loopCrossfadeMs: 180,
    ampEnv: { attack: 0.55, decay: 0.7, sustain: 0.8, release: 1.6 },
    filter: { kind: "ladder24", cutoff: 3200, resonance: 0.28, envAmount: 0.3 },
    lfo1: { rateHz: 0.18, waveform: "sine", depth: 0.6 },
    modRoutes: [{ source: "lfo1", destination: "cutoff", amount: 0.35 }],
    sends: { delay: 0.18, reverb: 0.5 }, polyphony: 16, chorusMix: 0.4,
  },
  {
    id: "nylon-pluck", name: "Nylon Pluck", category: "pluck",
    description: "Karplus-Strong plucked string with round-robin variations.",
    rootNotes: [40, 52, 64, 76], velocityLayers: 2, synth: "pluck", roundRobin: 3,
    loopMode: "off",
    ampEnv: { attack: 0.001, decay: 0.9, sustain: 0.05, release: 0.18 },
    filter: { kind: "lowpass", cutoff: 6800, resonance: 0.08, envAmount: 0.5 },
    sends: { delay: 0.14, reverb: 0.22 }, polyphony: 24, chorusMix: 0.08,
  },
  {
    id: "sub-bass", name: "Sub Bass", category: "bass",
    description: "Sine-heavy bass with a short pitch envelope click.",
    rootNotes: [28, 36, 43], velocityLayers: 2, synth: "tone",
    harmonics: [1, 0.28, 0.05], decay: 1.6, loopMode: "forward", loopCrossfadeMs: 40,
    ampEnv: { attack: 0.004, decay: 0.32, sustain: 0.72, release: 0.16 },
    filter: { kind: "ladder24", cutoff: 900, resonance: 0.35, envAmount: 0.8 },
    sends: { delay: 0, reverb: 0.04 }, polyphony: 8, mono: true, chorusMix: 0,
  },
  {
    id: "glass-bell", name: "Glass Bell", category: "bell",
    description: "Inharmonic bell partials with long shimmering release.",
    rootNotes: [60, 72, 84, 96], velocityLayers: 2, synth: "tone",
    harmonics: [1, 0.7, 0.42, 0.55, 0.2], decay: 3.2, brightnessDecay: 0.82, loopMode: "off",
    ampEnv: { attack: 0.001, decay: 2.6, sustain: 0.04, release: 1.2 },
    filter: { kind: "highpass", cutoff: 240, resonance: 0.1, envAmount: 0 },
    sends: { delay: 0.28, reverb: 0.55 }, polyphony: 24, chorusMix: 0.18,
  },
  {
    id: "lofi-keys", name: "Lo-Fi Keys", category: "keys",
    description: "Dusty electric piano, rolled-off top and wobbly pitch LFO.",
    rootNotes: [43, 55, 67, 79], velocityLayers: 2, synth: "tone",
    harmonics: [1, 0.38, 0.16, 0.05], decay: 1.9, noiseAmount: 0.05, lowpassHz: 4200,
    loopMode: "off",
    ampEnv: { attack: 0.006, decay: 1.1, sustain: 0.25, release: 0.35 },
    filter: { kind: "lowpass", cutoff: 3800, resonance: 0.15, envAmount: 0.25 },
    lfo1: { rateHz: 4.6, waveform: "sine", depth: 0.35, delay: 0.25, fadeIn: 0.5 },
    modRoutes: [{ source: "lfo1", destination: "pitch", amount: 0.012 }],
    sends: { delay: 0.16, reverb: 0.3 }, polyphony: 20, chorusMix: 0.28,
  },
  {
    id: "string-ensemble", name: "String Ensemble", category: "strings",
    description: "Detuned saw-ish ensemble with ensemble chorus.",
    rootNotes: [48, 60, 72, 84], velocityLayers: 2, synth: "tone",
    harmonics: [1, 0.55, 0.36, 0.24, 0.16, 0.1], decay: 5, loopMode: "pingpong", loopCrossfadeMs: 220,
    ampEnv: { attack: 0.22, decay: 0.5, sustain: 0.85, release: 0.7 },
    filter: { kind: "lowpass", cutoff: 5600, resonance: 0.18, envAmount: 0.2 },
    sends: { delay: 0.06, reverb: 0.42 }, polyphony: 20, chorusMix: 0.55,
  },
  {
    id: "granular-cloud", name: "Granular Cloud", category: "granular",
    description: "Granular texture from a single sustained tone, scan and spray wide open.",
    rootNotes: [60], velocityLayers: 1, synth: "tone",
    harmonics: [1, 0.5, 0.33, 0.18], decay: 5, loopMode: "forward",
    granular: { grainSizeMs: 170, density: 34, positionSpray: 0.14, pitchSprayCents: 22, panSpray: 0.9, windowName: "hann", scanRate: 0.01 },
    ampEnv: { attack: 0.4, decay: 0.6, sustain: 0.85, release: 1.8 },
    filter: { kind: "lowpass", cutoff: 7200, resonance: 0.2, envAmount: 0.15 },
    sends: { delay: 0.24, reverb: 0.6 }, polyphony: 12, chorusMix: 0.2,
  },
  {
    id: "drum-kit-808", name: "Drum Kit 808", category: "drums",
    description: "Synthesised kick, snare, hats and clap mapped chromatically from C1.",
    rootNotes: [36], velocityLayers: 1, synth: "drums", loopMode: "off",
    ampEnv: { attack: 0.0005, decay: 0.4, sustain: 0.3, release: 0.08 },
    filter: { kind: "lowpass", cutoff: 15000, resonance: 0.05, envAmount: 0 },
    sends: { delay: 0.05, reverb: 0.14 }, polyphony: 32, chorusMix: 0,
  },
  {
    id: "choir-oo", name: "Choir Oo", category: "choir",
    description: "Formant-ish vocal pad, slow swell and gentle vibrato.",
    rootNotes: [53, 65, 77], velocityLayers: 2, synth: "tone",
    harmonics: [1, 0.62, 0.48, 0.12, 0.2], decay: 5, loopMode: "forward", loopCrossfadeMs: 260,
    ampEnv: { attack: 0.7, decay: 0.8, sustain: 0.82, release: 1.4 },
    filter: { kind: "bandpass", cutoff: 900, resonance: 0.3, envAmount: 0.1 },
    lfo1: { rateHz: 5.2, waveform: "sine", depth: 0.4, delay: 0.4, fadeIn: 0.8 },
    modRoutes: [{ source: "lfo1", destination: "pitch", amount: 0.02 }],
    sends: { delay: 0.12, reverb: 0.58 }, polyphony: 14, chorusMix: 0.35,
  },
];
export function listPresets() {
  return PRESET_DEFINITIONS.map((p) => ({ id: p.id, name: p.name, category: p.category, description: p.description }));
}
export function getPreset(id) {
  const preset = PRESET_DEFINITIONS.find((p) => p.id === id);
  if (!preset) throw new Error(`unknown preset: ${id}`);
  return JSON.parse(JSON.stringify(preset));
}
export function presetsByCategory(category) {
  return PRESET_DEFINITIONS.filter((p) => p.category === category).map((p) => p.id);
}
export function buildPresetZones(preset, sampleRate = 48000) {
  const zones = [];
  if (preset.synth === "drums") {
    const kit = [
      { note: 36, kind: "kick", name: "kick" },
      { note: 38, kind: "snare", name: "snare" },
      { note: 39, kind: "clap", name: "clap" },
      { note: 42, kind: "hat", name: "closed-hat", open: false },
      { note: 46, kind: "hat", name: "open-hat", open: true },
    ];
    for (const drum of kit) {
      zones.push({
        name: drum.name,
        sampleName: `${drum.name}.wav`,
        channels: [synthDrum(drum.kind, { sampleRate, open: drum.open, seconds: drum.open ? 0.5 : undefined })],
        sampleRate,
        rootNote: drum.note,
        keyLow: drum.note,
        keyHigh: drum.note,
        velLow: 1,
        velHigh: 127,
        oneShot: true,
        loopMode: "off",
      });
    }
    return zones;
  }
  const roots = preset.rootNotes.slice().sort((a, b) => a - b);
  const layers = preset.velocityLayers ?? 1;
  roots.forEach((root, rootIndex) => {
    const prev = roots[rootIndex - 1];
    const next = roots[rootIndex + 1];
    const keyLow = prev !== undefined ? Math.floor((prev + root) / 2) + 1 : 0;
    const keyHigh = next !== undefined ? Math.floor((root + next) / 2) : 127;
    for (let layer = 0; layer < layers; layer++) {
      const velLow = Math.floor((layer * 127) / layers) + 1;
      const velHigh = Math.floor(((layer + 1) * 127) / layers);
      const brightness = layers === 1 ? 1 : 0.55 + (layer / Math.max(1, layers - 1)) * 0.7;
      const variations = preset.roundRobin ?? 1;
      for (let rr = 0; rr < variations; rr++) {
        let data;
        if (preset.synth === "pluck") {
          data = synthPluck({ note: root, sampleRate, seed: 1000 + root * 17 + layer * 131 + rr * 977, damping: 0.995 + layer * 0.0015, brightness: 0.35 + brightness * 0.3 });
        } else {
          data = synthTone({
            note: root,
            sampleRate,
            seconds: preset.decay > 4 ? 4 : Math.max(1.2, preset.decay * 1.6),
            harmonics: (preset.harmonics ?? [1]).map((h, hi) => h * Math.pow(brightness, hi)),
            decay: preset.decay,
            brightnessDecay: preset.brightnessDecay,
            noiseAmount: preset.noiseAmount,
            lowpassHz: preset.lowpassHz,
            seed: 500 + root * 31 + layer * 101 + rr * 613,
          });
        }
        const loopCrossfade = Math.round(((preset.loopCrossfadeMs ?? 0) / 1000) * sampleRate);
        zones.push({
          name: `${preset.id}-${root}-v${layer + 1}${variations > 1 ? `-rr${rr + 1}` : ""}`,
          sampleName: `${preset.id}-${root}-v${layer + 1}.wav`,
          channels: [data],
          sampleRate,
          rootNote: root,
          keyLow,
          keyHigh,
          velLow,
          velHigh,
          velCrossfade: layers > 1 ? 10 : 0,
          loopMode: preset.loopMode ?? "off",
          loopStart: Math.floor(data.length * 0.35),
          loopEnd: Math.floor(data.length * 0.92),
          loopCrossfade,
          roundRobinGroup: variations > 1 ? `${preset.id}-${root}-v${layer}` : null,
          roundRobinIndex: rr,
          gainDb: layers > 1 ? (layer - (layers - 1) / 2) * 2.5 : 0,
        });
      }
    }
  });
  return zones;
}
export class PresetLibrary {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.custom = new Map();
  }
  list() {
    const builtIn = listPresets();
    const custom = Array.from(this.custom.values()).map((p) => ({ id: p.id, name: p.name, category: p.category ?? "user", description: p.description ?? "" }));
    return builtIn.concat(custom);
  }
  get(id) {
    if (this.custom.has(id)) return JSON.parse(JSON.stringify(this.custom.get(id)));
    return getPreset(id);
  }
  save(preset) {
    if (!preset.id || !preset.name) throw new Error("preset needs id and name");
    this.custom.set(preset.id, JSON.parse(JSON.stringify(preset)));
    return preset.id;
  }
  remove(id) {
    return this.custom.delete(id);
  }
  search(query) {
    const q = String(query).toLowerCase();
    return this.list().filter((p) => p.name.toLowerCase().includes(q) || p.category.includes(q) || p.description.toLowerCase().includes(q));
  }
}
export function velocityLayerGain(layerIndex, layerCount) {
  if (layerCount <= 1) return 1;
  return clamp01(0.45 + (layerIndex / (layerCount - 1)) * 0.55);
}
