import { clamp, midiToFreq, SeededRandom, hashString } from "./util.mjs";
export const INSTRUMENTS = Object.freeze({
  violin: Object.freeze({
    id: "violin",
    name: "Violin",
    family: "strings",
    lowestMidi: 55,
    highestMidi: 103,
    openStrings: Object.freeze([55, 62, 69, 76]),
    stringNames: Object.freeze(["G3", "D4", "A4", "E5"]),
    bodyResonances: Object.freeze([
      { freq: 270, q: 6, gainDb: 4 },
      { freq: 440, q: 8, gainDb: 3 },
      { freq: 1200, q: 4, gainDb: 2 },
      { freq: 2800, q: 3, gainDb: 3 },
    ]),
    brightness: 0.82,
    bowNoise: 0.035,
    vibratoRate: 5.6,
    vibratoDepthCents: 18,
    defaultPlayers: 14,
    pan: -0.38,
    depth: 0.25,
    midiProgram: 40,
    clef: "treble",
  }),
  viola: Object.freeze({
    id: "viola",
    name: "Viola",
    family: "strings",
    lowestMidi: 48,
    highestMidi: 96,
    openStrings: Object.freeze([48, 55, 62, 69]),
    stringNames: Object.freeze(["C3", "G3", "D4", "A4"]),
    bodyResonances: Object.freeze([
      { freq: 220, q: 6, gainDb: 4 },
      { freq: 360, q: 7, gainDb: 3 },
      { freq: 900, q: 4, gainDb: 2 },
      { freq: 2200, q: 3, gainDb: 2 },
    ]),
    brightness: 0.64,
    bowNoise: 0.03,
    vibratoRate: 5.2,
    vibratoDepthCents: 16,
    defaultPlayers: 10,
    pan: -0.08,
    depth: 0.38,
    midiProgram: 41,
    clef: "alto",
  }),
  cello: Object.freeze({
    id: "cello",
    name: "Cello",
    family: "strings",
    lowestMidi: 36,
    highestMidi: 88,
    openStrings: Object.freeze([36, 43, 50, 57]),
    stringNames: Object.freeze(["C2", "G2", "D3", "A3"]),
    bodyResonances: Object.freeze([
      { freq: 95, q: 6, gainDb: 5 },
      { freq: 180, q: 7, gainDb: 4 },
      { freq: 520, q: 4, gainDb: 2 },
      { freq: 1600, q: 3, gainDb: 2 },
    ]),
    brightness: 0.55,
    bowNoise: 0.028,
    vibratoRate: 4.9,
    vibratoDepthCents: 20,
    defaultPlayers: 8,
    pan: 0.32,
    depth: 0.42,
    midiProgram: 42,
    clef: "bass",
  }),
  bass: Object.freeze({
    id: "bass",
    name: "Double Bass",
    family: "strings",
    lowestMidi: 28,
    highestMidi: 76,
    openStrings: Object.freeze([28, 33, 38, 43]),
    stringNames: Object.freeze(["E1", "A1", "D2", "G2"]),
    bodyResonances: Object.freeze([
      { freq: 55, q: 6, gainDb: 5 },
      { freq: 110, q: 7, gainDb: 4 },
      { freq: 320, q: 4, gainDb: 2 },
      { freq: 900, q: 3, gainDb: 1.5 },
    ]),
    brightness: 0.42,
    bowNoise: 0.024,
    vibratoRate: 4.4,
    vibratoDepthCents: 14,
    defaultPlayers: 6,
    pan: 0.48,
    depth: 0.55,
    midiProgram: 43,
    clef: "bass",
  }),
});
export function getInstrument(id) {
  const instrument = INSTRUMENTS[id];
  if (!instrument) throw new RangeError(`unknown instrument ${id}`);
  return instrument;
}
export function isInRange(instrumentId, midi) {
  const instrument = getInstrument(instrumentId);
  return midi >= instrument.lowestMidi && midi <= instrument.highestMidi;
}
export function clampToRange(instrumentId, midi) {
  const instrument = getInstrument(instrumentId);
  let value = midi;
  while (value < instrument.lowestMidi) value += 12;
  while (value > instrument.highestMidi) value -= 12;
  return clamp(value, instrument.lowestMidi, instrument.highestMidi);
}
export function chooseString(instrumentId, midi, prefer = "warm") {
  const instrument = getInstrument(instrumentId);
  let best = null;
  for (let index = 0; index < instrument.openStrings.length; index++) {
    const open = instrument.openStrings[index];
    if (midi < open) continue;
    const stopped = midi - open;
    if (stopped > 28) continue;
    let score = stopped;
    if (stopped === 0) score -= 6;
    if (prefer === "bright") score += index * 1.5;
    if (prefer === "warm") score -= index * 1.5;
    if (stopped > 19) score += (stopped - 19) * 2;
    if (!best || score < best.score) {
      best = {
        stringIndex: index,
        stringName: instrument.stringNames[index],
        openMidi: open,
        stoppedSemitones: stopped,
        isOpen: stopped === 0,
        score,
      };
    }
  }
  if (!best) throw new RangeError(`${midi} cannot be played on ${instrumentId}`);
  return best;
}
export function harmonicNode(instrumentId, midi, partial = 2) {
  const choice = chooseString(instrumentId, midi - 12 * Math.log2(partial));
  const soundingMidi = midi;
  const touchedFraction = 1 / partial;
  return {
    ...choice,
    partial,
    soundingMidi,
    soundingFreq: midiToFreq(soundingMidi),
    touchFractionFromNut: touchedFraction,
    nodeDescription: `touch at 1/${partial} of string length`,
  };
}
export function stringLengthMeters(instrumentId, stringIndex, midi) {
  const scaleLengths = { violin: 0.328, viola: 0.37, cello: 0.69, bass: 1.06 };
  const instrument = getInstrument(instrumentId);
  const open = instrument.openStrings[stringIndex];
  const stopped = Math.max(0, midi - open);
  return scaleLengths[instrumentId] * Math.pow(2, -stopped / 12);
}
export class Player {
  constructor({ sectionId, index, desk, seat, detuneCents, vibratoRate, vibratoDepthCents, panOffset, timingOffsetMs, gain }) {
    this.sectionId = sectionId;
    this.index = index;
    this.desk = desk;
    this.seat = seat;
    this.detuneCents = detuneCents;
    this.vibratoRate = vibratoRate;
    this.vibratoDepthCents = vibratoDepthCents;
    this.panOffset = panOffset;
    this.timingOffsetMs = timingOffsetMs;
    this.gain = gain;
    this.id = `${sectionId}-${index + 1}`;
  }
}
export class Section {
  constructor(instrumentId, { players = null, name = null, pan = null, depth = null, seed = 1, divisi = 1 } = {}) {
    this.instrument = getInstrument(instrumentId);
    this.id = instrumentId;
    this.name = name || this.instrument.name;
    this.pan = pan === null ? this.instrument.pan : clamp(pan, -1, 1);
    this.depth = depth === null ? this.instrument.depth : clamp(depth, 0, 1);
    this.seed = seed;
    this.divisi = Math.max(1, Math.floor(divisi));
    const count = players === null ? this.instrument.defaultPlayers : Math.max(1, Math.floor(players));
    this.players = this.buildPlayers(count, seed);
  }
  buildPlayers(count, seed) {
    const rng = new SeededRandom(seed * 100003 + hashString(this.id));
    const players = [];
    for (let i = 0; i < count; i++) {
      const desk = Math.floor(i / 2);
      const seat = i % 2;
      const spread = count > 1 ? (i / (count - 1) - 0.5) : 0;
      players.push(new Player({
        sectionId: this.id,
        index: i,
        desk,
        seat,
        detuneCents: rng.gaussian(0, 4.5),
        vibratoRate: this.instrument.vibratoRate * rng.range(0.92, 1.08),
        vibratoDepthCents: this.instrument.vibratoDepthCents * rng.range(0.8, 1.2),
        panOffset: spread * 0.18 + (seat === 0 ? -0.015 : 0.015),
        timingOffsetMs: rng.gaussian(0, 7),
        gain: rng.range(0.88, 1.05),
      }));
    }
    return players;
  }
  setPlayerCount(count) {
    this.players = this.buildPlayers(Math.max(1, Math.floor(count)), this.seed);
    return this;
  }
  setDivisi(divisi) {
    this.divisi = Math.max(1, Math.floor(divisi));
    return this;
  }
  divisiGroups() {
    const groups = [];
    for (let g = 0; g < this.divisi; g++) groups.push([]);
    this.players.forEach((player, index) => {
      groups[index % this.divisi].push(player);
    });
    return groups;
  }
  playersForNote(noteIndexInChord = 0, chordSize = 1, maxPlayers = Infinity) {
    let pool = this.players;
    if (chordSize > 1 || this.divisi > 1) {
      const groups = this.divisiGroups();
      const groupIndex = ((noteIndexInChord % groups.length) + groups.length) % groups.length;
      pool = groups[groupIndex].length ? groups[groupIndex] : this.players;
    }
    if (Number.isFinite(maxPlayers)) pool = pool.slice(0, Math.max(1, Math.floor(maxPlayers)));
    return pool;
  }
  ensembleGain() {
    return 1 / Math.sqrt(this.players.length);
  }
  describe() {
    return {
      id: this.id,
      name: this.name,
      players: this.players.length,
      divisi: this.divisi,
      pan: this.pan,
      depth: this.depth,
      range: [this.instrument.lowestMidi, this.instrument.highestMidi],
    };
  }
}
export class Orchestra {
  constructor({ seed = 7, layout = "standard" } = {}) {
    this.seed = seed;
    this.layout = layout;
    this.sections = new Map();
    if (layout === "standard") {
      this.addSection("violin", { name: "Violin I", players: 14, pan: -0.42, depth: 0.22 });
      this.addSection("viola", { players: 10, pan: -0.08, depth: 0.38 });
      this.addSection("cello", { players: 8, pan: 0.34, depth: 0.42 });
      this.addSection("bass", { players: 6, pan: 0.52, depth: 0.58 });
    } else if (layout === "chamber") {
      this.addSection("violin", { name: "Violin I", players: 6, pan: -0.36, depth: 0.2 });
      this.addSection("viola", { players: 4, pan: -0.05, depth: 0.34 });
      this.addSection("cello", { players: 3, pan: 0.3, depth: 0.4 });
      this.addSection("bass", { players: 2, pan: 0.46, depth: 0.52 });
    } else if (layout === "solo") {
      this.addSection("violin", { name: "Solo Violin", players: 1, pan: -0.12, depth: 0.12 });
      this.addSection("viola", { name: "Solo Viola", players: 1, pan: -0.02, depth: 0.16 });
      this.addSection("cello", { name: "Solo Cello", players: 1, pan: 0.12, depth: 0.16 });
      this.addSection("bass", { name: "Solo Bass", players: 1, pan: 0.22, depth: 0.24 });
    } else if (layout === "antiphonal") {
      this.addSection("violin", { name: "Violin I", players: 12, pan: -0.55, depth: 0.28 });
      this.addSection("viola", { players: 10, pan: 0.05, depth: 0.45 });
      this.addSection("cello", { players: 8, pan: 0.55, depth: 0.3 });
      this.addSection("bass", { players: 6, pan: 0.1, depth: 0.65 });
    } else {
      throw new RangeError(`unknown orchestra layout ${layout}`);
    }
  }
  addSection(instrumentId, options = {}) {
    const section = new Section(instrumentId, { seed: this.seed, ...options });
    const key = options.key || instrumentId;
    section.key = key;
    this.sections.set(key, section);
    return section;
  }
  getSection(key) {
    const section = this.sections.get(key);
    if (!section) throw new RangeError(`no section ${key}`);
    return section;
  }
  totalPlayers() {
    let total = 0;
    for (const section of this.sections.values()) total += section.players.length;
    return total;
  }
  seatingChart() {
    const rows = [];
    for (const section of this.sections.values()) {
      for (const player of section.players) {
        rows.push({
          section: section.name,
          player: player.id,
          desk: player.desk + 1,
          seat: player.seat === 0 ? "outside" : "inside",
          pan: section.pan + player.panOffset,
          depth: section.depth,
        });
      }
    }
    return rows;
  }
  describe() {
    return [...this.sections.values()].map((section) => section.describe());
  }
}
export const ORCHESTRA_PRESETS = Object.freeze({
  symphonic: Object.freeze({ layout: "standard", hall: "concert", playersPerSection: null }),
  chamber: Object.freeze({ layout: "chamber", hall: "chamber", playersPerSection: null }),
  soloQuartet: Object.freeze({ layout: "solo", hall: "studio", playersPerSection: 1 }),
  antiphonal: Object.freeze({ layout: "antiphonal", hall: "cathedral", playersPerSection: null }),
});
