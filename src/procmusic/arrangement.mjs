import { clamp } from "./theory.mjs";
export const SECTION_TYPES = {
  intro: { energy: 0.3, density: 0.35, layers: ["pad", "arp"], tension: 0.25 },
  verse: { energy: 0.55, density: 0.6, layers: ["bass", "drums", "chords", "melody"], tension: 0.45 },
  prechorus: { energy: 0.72, density: 0.75, layers: ["bass", "drums", "chords", "melody", "arp"], tension: 0.7 },
  chorus: { energy: 0.95, density: 0.9, layers: ["bass", "drums", "chords", "melody", "arp", "pad"], tension: 0.55 },
  bridge: { energy: 0.6, density: 0.55, layers: ["pad", "chords", "melody"], tension: 0.75 },
  breakdown: { energy: 0.35, density: 0.3, layers: ["pad", "arp"], tension: 0.4 },
  build: { energy: 0.8, density: 0.8, layers: ["drums", "arp", "bass"], tension: 0.9 },
  drop: { energy: 1, density: 0.95, layers: ["bass", "drums", "chords", "arp"], tension: 0.5 },
  outro: { energy: 0.25, density: 0.3, layers: ["pad", "melody"], tension: 0.15 },
  solo: { energy: 0.85, density: 0.85, layers: ["bass", "drums", "chords", "melody"], tension: 0.8 },
  interlude: { energy: 0.45, density: 0.45, layers: ["pad", "arp", "chords"], tension: 0.35 },
};
export const FORM_TEMPLATES = {
  pop: ["intro", "verse", "prechorus", "chorus", "verse", "prechorus", "chorus", "bridge", "chorus", "outro"],
  simple: ["intro", "verse", "chorus", "verse", "chorus", "outro"],
  aaba: ["verse", "verse", "bridge", "verse"],
  edm: ["intro", "build", "drop", "breakdown", "build", "drop", "outro"],
  techno: ["intro", "verse", "build", "drop", "breakdown", "drop", "outro"],
  jazz: ["intro", "verse", "solo", "solo", "verse", "outro"],
  chiptune: ["intro", "verse", "chorus", "verse", "chorus", "bridge", "chorus"],
  lofi: ["intro", "verse", "verse", "bridge", "verse", "outro"],
  loop: ["verse", "chorus"],
  classical: ["intro", "verse", "bridge", "verse", "chorus", "outro"],
};
export const DEFAULT_BARS = {
  intro: 4, verse: 8, prechorus: 4, chorus: 8, bridge: 8,
  breakdown: 4, build: 4, drop: 8, outro: 4, solo: 8, interlude: 4,
};
export function sectionSpec(type) {
  const spec = SECTION_TYPES[type];
  if (!spec) throw new RangeError(`unknown section ${type}`);
  return { type, ...spec, layers: [...spec.layers] };
}
export function buildArrangement(form = "pop", options = {}) {
  const { barsPerSection = {}, beatsPerBar = 4, scaleBars = 1 } = options;
  const template = Array.isArray(form) ? form : FORM_TEMPLATES[form];
  if (!template) throw new RangeError(`unknown form ${form}`);
  let bar = 0;
  return template.map((type, index) => {
    const spec = sectionSpec(type);
    const bars = Math.max(1, Math.round((barsPerSection[type] ?? DEFAULT_BARS[type] ?? 4) * scaleBars));
    const section = {
      ...spec, index, bars, startBar: bar, endBar: bar + bars,
      startBeat: bar * beatsPerBar, durationBeats: bars * beatsPerBar,
      endBeat: (bar + bars) * beatsPerBar,
    };
    bar += bars;
    return section;
  });
}
export function totalBars(sections) {
  return sections.reduce((sum, section) => sum + section.bars, 0);
}
export function totalBeats(sections) {
  return sections.reduce((sum, section) => sum + section.durationBeats, 0);
}
export function sectionAtBeat(sections, beat) {
  return sections.find((section) => beat >= section.startBeat && beat < section.endBeat) ?? null;
}
export function sectionAtBar(sections, bar) {
  return sections.find((section) => bar >= section.startBar && bar < section.endBar) ?? null;
}
export function tensionAt(position, curve = "arch") {
  const x = clamp(position, 0, 1);
  if (curve === "arch") return Math.sin(x * Math.PI);
  if (curve === "rising") return x;
  if (curve === "falling") return 1 - x;
  if (curve === "wave") return 0.5 + 0.5 * Math.sin(x * Math.PI * 4 - Math.PI / 2);
  if (curve === "plateau") return x < 0.2 ? x * 4 : x > 0.85 ? (1 - x) * 5 : 0.85;
  if (curve === "sawtooth") return (x * 4) % 1;
  if (curve === "doubleArch") return Math.abs(Math.sin(x * Math.PI * 2));
  if (curve === "latePeak") return Math.pow(Math.sin(Math.pow(x, 1.4) * Math.PI), 1.2);
  return Math.sin(x * Math.PI);
}
export function tensionCurve(points = 32, curve = "arch") {
  return Array.from({ length: points }, (_, i) =>
    tensionAt(points > 1 ? i / (points - 1) : 0, curve));
}
export function sectionTensionCurve(sections, pointsPerSection = 8) {
  const curve = [];
  sections.forEach((section, sectionIndex) => {
    for (let i = 0; i < pointsPerSection; i++) {
      const local = i / pointsPerSection;
      const next = sections[sectionIndex + 1];
      const target = next ? next.tension : section.tension * 0.5;
      curve.push({
        beat: section.startBeat + local * section.durationBeats,
        section: section.type,
        tension: section.tension + (target - section.tension) * local * 0.6 +
          Math.sin(local * Math.PI) * 0.08,
        energy: section.energy,
      });
    }
  });
  return curve;
}
export function energyCurve(sections) {
  return sections.map((section) => ({
    section: section.type, startBar: section.startBar, energy: section.energy,
    density: section.density, tension: section.tension,
  }));
}
export function layerPlan(section, availableLayers = null) {
  const layers = availableLayers
    ? section.layers.filter((layer) => availableLayers.includes(layer))
    : section.layers;
  return layers.map((layer) => ({
    layer,
    velocityScale: 0.55 + section.energy * 0.5,
    density: clamp(section.density * (layer === "drums" ? 1 : 0.9), 0, 1),
    octaveShift: layer === "bass" ? -1 : layer === "arp" ? 1 : 0,
  }));
}
export function arrangementDynamics(sections) {
  return sections.map((section) => ({
    section: section.type,
    dynamic: section.energy < 0.35 ? "p" : section.energy < 0.55 ? "mp" :
      section.energy < 0.75 ? "mf" : section.energy < 0.9 ? "f" : "ff",
    velocity: Math.round(45 + section.energy * 70),
  }));
}
export function transitionType(from, to) {
  if (!from) return "fadeIn";
  if (!to) return "fadeOut";
  if (to.type === "chorus" || to.type === "drop") return "impact";
  if (to.type === "build") return "riser";
  if (to.type === "breakdown" || to.type === "bridge") return "dropOut";
  if (from.energy > to.energy + 0.3) return "stripBack";
  if (to.energy > from.energy + 0.3) return "lift";
  return "seamless";
}
export function transitions(sections) {
  return sections.map((section, i) => ({
    atBar: section.startBar, atBeat: section.startBeat,
    from: sections[i - 1]?.type ?? null, to: section.type,
    type: transitionType(sections[i - 1], section),
  }));
}
export function fillBars(sections) {
  return sections.slice(0, -1).map((section) => section.endBar - 1);
}
export function automationCurve(sections, parameter = "filter") {
  const points = [];
  for (const section of sections) {
    let value = section.energy;
    if (parameter === "filter") value = 0.25 + section.energy * 0.7;
    if (parameter === "reverb") value = 0.7 - section.energy * 0.4;
    if (parameter === "volume") value = 0.5 + section.energy * 0.5;
    points.push({ beat: section.startBeat, value: clamp(value, 0, 1), section: section.type });
    points.push({ beat: section.endBeat - 0.001, value: clamp(value, 0, 1), section: section.type });
  }
  return points;
}
export function interpolateAutomation(points, beat) {
  if (!points.length) return 0;
  if (beat <= points[0].beat) return points[0].value;
  for (let i = 1; i < points.length; i++) {
    if (beat <= points[i].beat) {
      const span = points[i].beat - points[i - 1].beat;
      const ratio = span ? (beat - points[i - 1].beat) / span : 0;
      return points[i - 1].value + (points[i].value - points[i - 1].value) * ratio;
    }
  }
  return points[points.length - 1].value;
}
export function randomForm(rng, length = 6) {
  const middle = ["verse", "chorus", "bridge", "prechorus", "breakdown", "solo", "interlude"];
  const form = ["intro"];
  for (let i = 0; i < length; i++) form.push(rng.pick(middle));
  form.push("chorus", "outro");
  return form;
}
export function mutateArrangement(rng, sections, probability = 0.2) {
  return sections.map((section) => {
    if (!rng.bool(probability)) return { ...section };
    const type = rng.pick(Object.keys(SECTION_TYPES));
    return { ...section, ...sectionSpec(type), bars: section.bars,
      startBar: section.startBar, startBeat: section.startBeat,
      durationBeats: section.durationBeats, endBar: section.endBar, endBeat: section.endBeat };
  });
}
export function describeArrangement(sections) {
  return {
    form: sections.map((section) => section.type).join("-"),
    totalBars: totalBars(sections),
    totalBeats: totalBeats(sections),
    peakSection: sections.reduce((best, section) =>
      section.energy > (best?.energy ?? -1) ? section : best, null)?.type,
    averageEnergy: sections.reduce((sum, s) => sum + s.energy * s.bars, 0) / Math.max(1, totalBars(sections)),
    transitions: transitions(sections),
  };
}
export function loopSection(section, repeats) {
  return Array.from({ length: repeats }, (_, i) => ({
    ...section, index: i, startBar: section.startBar + i * section.bars,
    startBeat: section.startBeat + i * section.durationBeats,
    endBar: section.startBar + (i + 1) * section.bars,
    endBeat: section.startBeat + (i + 1) * section.durationBeats,
  }));
}
export function crescendo(sections) {
  return sections.map((section, i) => ({
    ...section, energy: clamp(section.energy + i * 0.03, 0, 1),
  }));
}
