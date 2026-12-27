import { clamp, clamp01, lerp } from './dsp.mjs';
function preset(name, tags, values) {
  return {
    name,
    tags,
    instrument: values.instrument || 'violin',
    players: values.players ?? 12,
    articulation: values.articulation || 'legato',
    dynamic: values.dynamic || 'mf',
    brightness: values.brightness ?? 0.55,
    damping: values.damping ?? 0.999,
    stiffness: values.stiffness ?? 0.12,
    vibratoRate: values.vibratoRate ?? 5.4,
    vibratoDepthCents: values.vibratoDepthCents ?? 18,
    bowPressure: values.bowPressure ?? 0.5,
    bowSpeed: values.bowSpeed ?? 0.55,
    bowPosition: values.bowPosition ?? 0.13,
    bodyMix: values.bodyMix ?? 0.8,
    pan: values.pan ?? -0.3,
    gainDb: values.gainDb ?? -3,
    hallPreset: values.hallPreset || 'concertHall',
    hallWet: values.hallWet ?? 0.28,
    model: values.model || 'karplus',
    divisi: values.divisi ?? 1,
  };
}
export const PRESETS = [
  preset('Warm Violin Section', ['warm', 'section', 'legato'], { players: 14, brightness: 0.52, vibratoDepthCents: 22, pan: -0.38 }),
  preset('Bright Violins', ['bright', 'section', 'forte'], { players: 16, brightness: 0.78, dynamic: 'f', bowPressure: 0.68, pan: -0.4 }),
  preset('Sul Tasto Dream', ['soft', 'dreamy', 'sulTasto'], { articulation: 'sulTasto', dynamic: 'pp', brightness: 0.3, hallWet: 0.42, hallPreset: 'cathedral' }),
  preset('Sul Pont Glass', ['glass', 'sulPonticello', 'tense'], { articulation: 'sulPonticello', brightness: 0.94, bowPosition: 0.04, vibratoDepthCents: 6 }),
  preset('Pizzicato Clock', ['pizzicato', 'rhythmic'], { articulation: 'pizzicato', brightness: 0.45, damping: 0.9975, hallPreset: 'chamber', hallWet: 0.18 }),
  preset('Bartok Snap', ['pizzicato', 'aggressive'], { articulation: 'bartokPizz', brightness: 0.82, dynamic: 'ff', damping: 0.997 }),
  preset('Spiccato Rain', ['spiccato', 'light'], { articulation: 'spiccato', players: 10, brightness: 0.7, hallPreset: 'chamber' }),
  preset('Tremolo Tension', ['tremolo', 'tense'], { articulation: 'tremolo', dynamic: 'mp', brightness: 0.66, hallWet: 0.34 }),
  preset('Solo Violin', ['solo', 'expressive'], { players: 1, pan: 0, gainDb: -1, vibratoDepthCents: 26, bodyMix: 0.9 }),
  preset('Solo Cello', ['solo', 'cello', 'warm'], { instrument: 'cello', players: 1, pan: 0.05, brightness: 0.5, vibratoRate: 4.8 }),
  preset('Cello Choir', ['cello', 'section', 'warm'], { instrument: 'cello', players: 10, pan: 0.2, brightness: 0.47, hallWet: 0.34 }),
  preset('Viola Middle Voice', ['viola', 'section'], { instrument: 'viola', players: 10, pan: -0.05, brightness: 0.5 }),
  preset('Bass Foundation', ['bass', 'section', 'deep'], { instrument: 'bass', players: 6, pan: 0.35, brightness: 0.38, damping: 0.9993 }),
  preset('Bass Pizz Groove', ['bass', 'pizzicato'], { instrument: 'bass', players: 4, articulation: 'pizzicato', brightness: 0.42, hallPreset: 'studio', hallWet: 0.12 }),
  preset('Con Sordino Veil', ['muted', 'soft'], { articulation: 'conSordino', dynamic: 'p', brightness: 0.32, hallPreset: 'cathedral', hallWet: 0.4 }),
  preset('Harmonics Halo', ['harmonics', 'ethereal'], { articulation: 'harmonics', dynamic: 'pp', brightness: 0.8, vibratoDepthCents: 4, hallWet: 0.46 }),
  preset('Col Legno Percussion', ['colLegno', 'percussive'], { articulation: 'colLegno', brightness: 0.9, damping: 0.996, hallPreset: 'studio' }),
  preset('Marcato Heroic', ['marcato', 'heroic'], { articulation: 'marcato', dynamic: 'ff', players: 16, bowPressure: 0.82 }),
  preset('Portamento Romance', ['portamento', 'romantic'], { articulation: 'portamento', vibratoDepthCents: 28, brightness: 0.5 }),
  preset('Detache Engine', ['detache', 'rhythmic'], { articulation: 'detache', dynamic: 'mf', brightness: 0.62, hallPreset: 'chamber', hallWet: 0.2 }),
  preset('Waveguide Chamber', ['waveguide', 'chamber'], { model: 'waveguide', players: 6, hallPreset: 'chamber', hallWet: 0.22 }),
  preset('Waveguide Solo', ['waveguide', 'solo'], { model: 'waveguide', players: 1, pan: 0, brightness: 0.6 }),
  preset('Divisi Clouds', ['divisi', 'soft'], { players: 16, divisi: 4, dynamic: 'pp', hallWet: 0.44, hallPreset: 'cathedral' }),
  preset('Staccato Sparks', ['staccato', 'bright'], { articulation: 'staccato', brightness: 0.74, hallPreset: 'studio', hallWet: 0.14 }),
];
export function getPreset(name) {
  const found = PRESETS.find((p) => p.name === name);
  if (!found) throw new Error(`unknown preset ${name}`);
  return structuredClone(found);
}
export function listPresets() {
  return PRESETS.map((p) => ({ name: p.name, tags: p.tags.slice(), instrument: p.instrument, articulation: p.articulation }));
}
export function searchPresets(query) {
  const q = String(query).toLowerCase();
  return PRESETS.filter((p) => {
    return p.name.toLowerCase().includes(q) || p.tags.some((t) => t.toLowerCase().includes(q)) || p.instrument.includes(q);
  }).map((p) => structuredClone(p));
}
export function presetsForInstrument(instrument) {
  return PRESETS.filter((p) => p.instrument === instrument).map((p) => structuredClone(p));
}
export function validatePreset(candidate) {
  const errors = [];
  if (!candidate || typeof candidate !== 'object') return { valid: false, errors: ['preset is not an object'] };
  if (!candidate.name) errors.push('missing name');
  if (!['violin', 'viola', 'cello', 'bass'].includes(candidate.instrument)) errors.push('invalid instrument');
  if (!(candidate.players >= 1 && candidate.players <= 64)) errors.push('players out of range');
  if (!(candidate.brightness >= 0 && candidate.brightness <= 1)) errors.push('brightness out of range');
  if (!(candidate.damping > 0.8 && candidate.damping < 1)) errors.push('damping out of range');
  if (!(candidate.hallWet >= 0 && candidate.hallWet <= 1)) errors.push('hallWet out of range');
  if (!(candidate.pan >= -1 && candidate.pan <= 1)) errors.push('pan out of range');
  return { valid: errors.length === 0, errors };
}
export function morphPresets(a, b, t) {
  const k = clamp01(t);
  const numeric = [
    'players',
    'brightness',
    'damping',
    'stiffness',
    'vibratoRate',
    'vibratoDepthCents',
    'bowPressure',
    'bowSpeed',
    'bowPosition',
    'bodyMix',
    'pan',
    'gainDb',
    'hallWet',
    'divisi',
  ];
  const out = { ...structuredClone(k < 0.5 ? a : b), name: `${a.name} -> ${b.name}`, tags: [...new Set([...a.tags, ...b.tags])] };
  for (const key of numeric) out[key] = lerp(a[key], b[key], k);
  out.players = Math.max(1, Math.round(out.players));
  out.divisi = Math.max(1, Math.round(out.divisi));
  out.brightness = clamp01(out.brightness);
  out.hallWet = clamp01(out.hallWet);
  out.pan = clamp(out.pan, -1, 1);
  return out;
}
export function randomPreset(rng) {
  return structuredClone(PRESETS[Math.floor(rng.float() * PRESETS.length)]);
}
export class PresetBank {
  constructor() {
    this.presets = new Map(PRESETS.map((p) => [p.name, structuredClone(p)]));
  }
  add(candidate) {
    const validation = validatePreset(candidate);
    if (!validation.valid) throw new Error(`invalid preset: ${validation.errors.join(', ')}`);
    this.presets.set(candidate.name, structuredClone(candidate));
    return this;
  }
  get(name) {
    const found = this.presets.get(name);
    if (!found) throw new Error(`unknown preset ${name}`);
    return structuredClone(found);
  }
  remove(name) {
    return this.presets.delete(name);
  }
  names() {
    return [...this.presets.keys()];
  }
  exportJson() {
    return JSON.stringify([...this.presets.values()], null, 2);
  }
  importJson(json) {
    const list = JSON.parse(json);
    if (!Array.isArray(list)) throw new Error('preset bank JSON must be an array');
    for (const item of list) this.add(item);
    return this;
  }
}
export function presetToSectionOptions(candidate) {
  return {
    players: candidate.players,
    pan: candidate.pan,
    gainDb: candidate.gainDb,
    divisi: candidate.divisi,
  };
}
export function presetToRenderOptions(candidate, sampleRate = 48000) {
  return {
    sampleRate,
    model: candidate.model,
    brightness: candidate.brightness,
    damping: candidate.damping,
    stiffness: candidate.stiffness,
    vibratoRate: candidate.vibratoRate,
    vibratoDepthCents: candidate.vibratoDepthCents,
    bodyMix: candidate.bodyMix,
    hallPreset: candidate.hallPreset,
    hallWet: candidate.hallWet,
  };
}
