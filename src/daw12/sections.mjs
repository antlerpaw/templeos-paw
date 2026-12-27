import { Rng, clamp, clamp01, dbToLin, lerp } from './dsp.mjs';
export const INSTRUMENTS = {
  violin: {
    name: 'violin',
    label: 'Violin',
    lowMidi: 55,
    highMidi: 100,
    openStrings: [55, 62, 69, 76],
    body: 'violin',
    defaultPlayers: 14,
    vibratoRate: 5.6,
    vibratoDepthCents: 20,
    brightness: 0.62,
    damping: 0.999,
    stiffness: 0.1,
    pan: -0.35,
    gainDb: -3,
  },
  viola: {
    name: 'viola',
    label: 'Viola',
    lowMidi: 48,
    highMidi: 93,
    openStrings: [48, 55, 62, 69],
    body: 'viola',
    defaultPlayers: 10,
    vibratoRate: 5.2,
    vibratoDepthCents: 18,
    brightness: 0.52,
    damping: 0.9991,
    stiffness: 0.12,
    pan: -0.1,
    gainDb: -3.5,
  },
  cello: {
    name: 'cello',
    label: 'Cello',
    lowMidi: 36,
    highMidi: 84,
    openStrings: [36, 43, 50, 57],
    body: 'cello',
    defaultPlayers: 8,
    vibratoRate: 4.9,
    vibratoDepthCents: 16,
    brightness: 0.48,
    damping: 0.9992,
    stiffness: 0.14,
    pan: 0.22,
    gainDb: -2.5,
  },
  bass: {
    name: 'bass',
    label: 'Double Bass',
    lowMidi: 28,
    highMidi: 72,
    openStrings: [28, 33, 38, 43],
    body: 'bass',
    defaultPlayers: 6,
    vibratoRate: 4.4,
    vibratoDepthCents: 12,
    brightness: 0.4,
    damping: 0.9993,
    stiffness: 0.18,
    pan: 0.38,
    gainDb: -2,
  },
};
export const ARTICULATIONS = {
  legato: {
    name: 'legato',
    bowed: true,
    attack: 0.09,
    release: 0.14,
    durationScale: 1.02,
    gap: 0,
    velocityScale: 0.92,
    bowPressure: 0.46,
    bowSpeed: 0.52,
    bowPosition: 0.14,
    brightness: 0.55,
    vibratoScale: 1,
    accent: 0,
  },
  detache: {
    name: 'detache',
    bowed: true,
    attack: 0.035,
    release: 0.07,
    durationScale: 0.94,
    gap: 0.03,
    velocityScale: 1,
    bowPressure: 0.54,
    bowSpeed: 0.58,
    bowPosition: 0.13,
    brightness: 0.6,
    vibratoScale: 0.9,
    accent: 0.08,
  },
  marcato: {
    name: 'marcato',
    bowed: true,
    attack: 0.012,
    release: 0.09,
    durationScale: 0.82,
    gap: 0.06,
    velocityScale: 1.18,
    bowPressure: 0.78,
    bowSpeed: 0.66,
    bowPosition: 0.1,
    brightness: 0.72,
    vibratoScale: 0.55,
    accent: 0.35,
  },
  staccato: {
    name: 'staccato',
    bowed: true,
    attack: 0.01,
    release: 0.045,
    durationScale: 0.42,
    gap: 0.08,
    velocityScale: 1.05,
    bowPressure: 0.62,
    bowSpeed: 0.6,
    bowPosition: 0.12,
    brightness: 0.66,
    vibratoScale: 0.25,
    accent: 0.18,
  },
  spiccato: {
    name: 'spiccato',
    bowed: true,
    attack: 0.008,
    release: 0.06,
    durationScale: 0.36,
    gap: 0.05,
    velocityScale: 0.96,
    bowPressure: 0.48,
    bowSpeed: 0.72,
    bowPosition: 0.16,
    brightness: 0.7,
    vibratoScale: 0.15,
    accent: 0.12,
    bounce: true,
  },
  pizzicato: {
    name: 'pizzicato',
    bowed: false,
    plucked: true,
    attack: 0.003,
    release: 0.5,
    durationScale: 1,
    gap: 0,
    velocityScale: 1.02,
    bowPressure: 0,
    bowSpeed: 0,
    bowPosition: 0.3,
    brightness: 0.42,
    vibratoScale: 0,
    accent: 0.1,
  },
  tremolo: {
    name: 'tremolo',
    bowed: true,
    attack: 0.04,
    release: 0.08,
    durationScale: 1,
    gap: 0,
    velocityScale: 0.9,
    bowPressure: 0.5,
    bowSpeed: 0.85,
    bowPosition: 0.1,
    brightness: 0.64,
    vibratoScale: 0.4,
    accent: 0,
    tremoloRate: 11,
    tremoloDepth: 0.42,
  },
  sulPonticello: {
    name: 'sulPonticello',
    bowed: true,
    attack: 0.06,
    release: 0.1,
    durationScale: 1,
    gap: 0,
    velocityScale: 0.82,
    bowPressure: 0.58,
    bowSpeed: 0.42,
    bowPosition: 0.045,
    brightness: 0.92,
    vibratoScale: 0.35,
    accent: 0,
  },
  sulTasto: {
    name: 'sulTasto',
    bowed: true,
    attack: 0.12,
    release: 0.16,
    durationScale: 1.02,
    gap: 0,
    velocityScale: 0.78,
    bowPressure: 0.34,
    bowSpeed: 0.46,
    bowPosition: 0.36,
    brightness: 0.3,
    vibratoScale: 1.1,
    accent: 0,
  },
  harmonics: {
    name: 'harmonics',
    bowed: true,
    attack: 0.08,
    release: 0.2,
    durationScale: 1,
    gap: 0,
    velocityScale: 0.62,
    bowPressure: 0.3,
    bowSpeed: 0.5,
    bowPosition: 0.2,
    brightness: 0.78,
    vibratoScale: 0.2,
    accent: 0,
    harmonicNode: 2,
  },
  colLegno: {
    name: 'colLegno',
    bowed: false,
    plucked: true,
    attack: 0.002,
    release: 0.18,
    durationScale: 0.55,
    gap: 0.04,
    velocityScale: 0.88,
    bowPressure: 0,
    bowSpeed: 0,
    bowPosition: 0.5,
    brightness: 0.9,
    vibratoScale: 0,
    accent: 0.22,
  },
  portamento: {
    name: 'portamento',
    bowed: true,
    attack: 0.07,
    release: 0.12,
    durationScale: 1.04,
    gap: 0,
    velocityScale: 0.9,
    bowPressure: 0.44,
    bowSpeed: 0.5,
    bowPosition: 0.15,
    brightness: 0.52,
    vibratoScale: 1,
    accent: 0,
    glide: 0.22,
  },
  conSordino: {
    name: 'conSordino',
    bowed: true,
    attack: 0.1,
    release: 0.16,
    durationScale: 1,
    gap: 0,
    velocityScale: 0.72,
    bowPressure: 0.4,
    bowSpeed: 0.48,
    bowPosition: 0.18,
    brightness: 0.34,
    vibratoScale: 1.05,
    accent: 0,
    muted: true,
  },
  bartokPizz: {
    name: 'bartokPizz',
    bowed: false,
    plucked: true,
    attack: 0.002,
    release: 0.3,
    durationScale: 0.8,
    gap: 0,
    velocityScale: 1.25,
    bowPressure: 0,
    bowSpeed: 0,
    bowPosition: 0.22,
    brightness: 0.8,
    vibratoScale: 0,
    accent: 0.4,
    snap: true,
  },
};
export const DYNAMICS = {
  pppp: { name: 'pppp', velocity: 0.08, gainDb: -30, bowPressure: 0.12, bowSpeed: 0.22 },
  ppp: { name: 'ppp', velocity: 0.14, gainDb: -25, bowPressure: 0.18, bowSpeed: 0.28 },
  pp: { name: 'pp', velocity: 0.22, gainDb: -20, bowPressure: 0.25, bowSpeed: 0.34 },
  p: { name: 'p', velocity: 0.34, gainDb: -15, bowPressure: 0.34, bowSpeed: 0.42 },
  mp: { name: 'mp', velocity: 0.47, gainDb: -11, bowPressure: 0.43, bowSpeed: 0.5 },
  mf: { name: 'mf', velocity: 0.6, gainDb: -7.5, bowPressure: 0.53, bowSpeed: 0.58 },
  f: { name: 'f', velocity: 0.74, gainDb: -4.5, bowPressure: 0.64, bowSpeed: 0.67 },
  ff: { name: 'ff', velocity: 0.87, gainDb: -2, bowPressure: 0.76, bowSpeed: 0.76 },
  fff: { name: 'fff', velocity: 0.96, gainDb: -0.5, bowPressure: 0.88, bowSpeed: 0.86 },
  ffff: { name: 'ffff', velocity: 1, gainDb: 0, bowPressure: 0.97, bowSpeed: 0.95 },
};
export const DYNAMIC_ORDER = ['pppp', 'ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'ffff'];
export function getInstrument(name) {
  const inst = INSTRUMENTS[name];
  if (!inst) throw new Error(`unknown instrument ${name}`);
  return inst;
}
export function getArticulation(name = 'legato') {
  const art = ARTICULATIONS[name];
  if (!art) throw new Error(`unknown articulation ${name}`);
  return art;
}
export function getDynamic(name = 'mf') {
  const dyn = DYNAMICS[name];
  if (!dyn) throw new Error(`unknown dynamic ${name}`);
  return dyn;
}
export function dynamicAtVelocity(velocity) {
  let best = DYNAMICS.mf;
  let bestDist = Infinity;
  for (const name of DYNAMIC_ORDER) {
    const d = Math.abs(DYNAMICS[name].velocity - velocity);
    if (d < bestDist) {
      bestDist = d;
      best = DYNAMICS[name];
    }
  }
  return best;
}
export function interpolateDynamic(fromName, toName, t) {
  const a = getDynamic(fromName);
  const b = getDynamic(toName);
  const k = clamp01(t);
  return {
    velocity: lerp(a.velocity, b.velocity, k),
    gainDb: lerp(a.gainDb, b.gainDb, k),
    bowPressure: lerp(a.bowPressure, b.bowPressure, k),
    bowSpeed: lerp(a.bowSpeed, b.bowSpeed, k),
  };
}
export class Hairpin {
  constructor(fromDynamic, toDynamic, startBeat, endBeat) {
    this.from = fromDynamic;
    this.to = toDynamic;
    this.startBeat = startBeat;
    this.endBeat = endBeat;
  }
  get crescendo() {
    return DYNAMIC_ORDER.indexOf(this.to) > DYNAMIC_ORDER.indexOf(this.from);
  }
  valueAtBeat(beat) {
    if (beat <= this.startBeat) return interpolateDynamic(this.from, this.to, 0);
    if (beat >= this.endBeat) return interpolateDynamic(this.from, this.to, 1);
    const t = (beat - this.startBeat) / Math.max(1e-9, this.endBeat - this.startBeat);
    const eased = t * t * (3 - 2 * t);
    return interpolateDynamic(this.from, this.to, eased);
  }
}
export function nearestOpenString(instrumentName, midi) {
  const inst = getInstrument(instrumentName);
  let best = inst.openStrings[0];
  for (const s of inst.openStrings) {
    if (s <= midi && s > best) best = s;
  }
  return best;
}
export function stringForNote(instrumentName, midi) {
  const inst = getInstrument(instrumentName);
  let chosen = 0;
  for (let i = 0; i < inst.openStrings.length; i++) {
    if (midi >= inst.openStrings[i]) chosen = i;
  }
  return { index: chosen, openMidi: inst.openStrings[chosen], stoppedSemitones: midi - inst.openStrings[chosen] };
}
export function isInRange(instrumentName, midi) {
  const inst = getInstrument(instrumentName);
  return midi >= inst.lowMidi && midi <= inst.highMidi;
}
export function clampToRange(instrumentName, midi) {
  const inst = getInstrument(instrumentName);
  let m = midi;
  while (m < inst.lowMidi) m += 12;
  while (m > inst.highMidi) m -= 12;
  return m;
}
export class Player {
  constructor(instrumentName, index, rng) {
    this.instrument = instrumentName;
    this.index = index;
    this.detuneCents = rng.gaussian(0, 4.5);
    this.timingOffsetMs = rng.gaussian(0, 7);
    this.vibratoRateScale = rng.range(0.92, 1.08);
    this.vibratoPhase = rng.float();
    this.bowPressureScale = rng.range(0.92, 1.08);
    this.gainScale = rng.range(0.88, 1.05);
    this.panOffset = rng.range(-0.06, 0.06);
    this.brightnessOffset = rng.range(-0.05, 0.05);
  }
  describe() {
    return {
      instrument: this.instrument,
      index: this.index,
      detuneCents: this.detuneCents,
      timingOffsetMs: this.timingOffsetMs,
      gainScale: this.gainScale,
    };
  }
}
export class Section {
  constructor(instrumentName, options = {}) {
    this.instrument = getInstrument(instrumentName);
    this.name = options.name || instrumentName;
    const count = options.players ?? this.instrument.defaultPlayers;
    this.rng = new Rng(options.seed ?? 42);
    this.players = [];
    for (let i = 0; i < count; i++) this.players.push(new Player(instrumentName, i, this.rng));
    this.pan = options.pan ?? this.instrument.pan;
    this.gainDb = options.gainDb ?? this.instrument.gainDb;
    this.divisiGroups = options.divisi || 1;
    this.muted = Boolean(options.muted);
    this.solo = Boolean(options.solo);
    this.vibratoScale = options.vibratoScale ?? 1;
    this.humanize = options.humanize ?? 1;
  }
  get playerCount() {
    return this.players.length;
  }
  setPlayerCount(count, seed = 42) {
    const rng = new Rng(seed);
    this.players = [];
    for (let i = 0; i < count; i++) this.players.push(new Player(this.instrument.name, i, rng));
    return this;
  }
  ensembleGain() {
    return dbToLin(this.gainDb) / Math.sqrt(Math.max(1, this.players.length));
  }
  detuneSpreadCents() {
    if (this.players.length === 0) return 0;
    const values = this.players.map((p) => p.detuneCents);
    return Math.max(...values) - Math.min(...values);
  }
  assignDivisi(noteCount) {
    const wanted = noteCount > 1 ? noteCount : this.divisiGroups;
    const groups = Math.max(1, Math.min(wanted, Math.max(1, this.players.length)));
    const assignments = [];
    for (let g = 0; g < groups; g++) assignments.push([]);
    this.players.forEach((player, i) => {
      assignments[i % groups].push(player);
    });
    return assignments;
  }
  playersForNote(noteIndexInChord = 0, chordSize = 1) {
    if (chordSize <= 1) return this.players.slice();
    const groups = this.assignDivisi(chordSize);
    return groups[noteIndexInChord % groups.length].slice();
  }
  humanizedVelocity(baseVelocity, player) {
    const jitter = this.rng.gaussian(0, 0.025) * this.humanize;
    return clamp01(baseVelocity * player.gainScale + jitter);
  }
  describe() {
    return {
      name: this.name,
      instrument: this.instrument.name,
      players: this.playerCount,
      pan: this.pan,
      gainDb: this.gainDb,
      divisi: this.divisiGroups,
      detuneSpreadCents: this.detuneSpreadCents(),
    };
  }
}
export function createOrchestra(options = {}) {
  const sizes = options.sizes || {};
  return {
    violin1: new Section('violin', { name: 'violin1', players: sizes.violin1 ?? 14, pan: -0.42, seed: 101 }),
    violin2: new Section('violin', { name: 'violin2', players: sizes.violin2 ?? 12, pan: -0.24, seed: 202 }),
    viola: new Section('viola', { name: 'viola', players: sizes.viola ?? 10, pan: -0.05, seed: 303 }),
    cello: new Section('cello', { name: 'cello', players: sizes.cello ?? 8, pan: 0.2, seed: 404 }),
    bass: new Section('bass', { name: 'bass', players: sizes.bass ?? 6, pan: 0.4, seed: 505 }),
  };
}
export function createChamberEnsemble() {
  return createOrchestra({ sizes: { violin1: 6, violin2: 5, viola: 4, cello: 3, bass: 2 } });
}
export function createSoloist(instrumentName) {
  const section = new Section(instrumentName, { players: 1, pan: 0, seed: 9 });
  section.players[0].detuneCents = 0;
  section.players[0].timingOffsetMs = 0;
  return section;
}
export function articulationEnvelope(articulationName, durationSeconds, sampleRate) {
  const art = getArticulation(articulationName);
  const n = Math.max(1, Math.round(durationSeconds * sampleRate));
  const out = new Float32Array(n);
  const attack = Math.max(1, art.attack * sampleRate);
  const release = Math.max(1, art.release * sampleRate);
  for (let i = 0; i < n; i++) {
    let v = 1;
    if (i < attack) v = Math.pow(i / attack, 1.4);
    const remaining = n - i;
    if (remaining < release) v *= Math.pow(remaining / release, 1.2);
    if (art.tremoloRate) {
      const trem = 0.5 + 0.5 * Math.sin((2 * Math.PI * art.tremoloRate * i) / sampleRate);
      v *= 1 - art.tremoloDepth * trem;
    }
    if (art.bounce) {
      const t = i / sampleRate;
      v *= Math.exp(-t * 9) * (0.75 + 0.25 * Math.cos(2 * Math.PI * 13 * t));
    }
    out[i] = clamp01(v);
  }
  return out;
}
export function bowParameters(articulationName, dynamicName, velocityOverride) {
  const art = getArticulation(articulationName);
  const dyn = getDynamic(dynamicName);
  const velocity = velocityOverride ?? dyn.velocity;
  const pressure = clamp01(lerp(dyn.bowPressure, art.bowPressure, 0.45) * (0.7 + velocity * 0.5));
  const speed = clamp01(lerp(dyn.bowSpeed, art.bowSpeed, 0.45));
  return {
    pressure,
    speed,
    position: art.bowPosition,
    brightness: clamp01(art.brightness * (0.75 + velocity * 0.45)),
    velocity: clamp01(velocity * art.velocityScale),
  };
}
export function validateSection(section) {
  const errors = [];
  if (!section || !section.instrument) errors.push('missing instrument');
  if (section && section.playerCount < 1) errors.push('section has no players');
  if (section && Math.abs(section.pan) > 1) errors.push('pan out of range');
  if (section && section.gainDb > 12) errors.push('gain too hot');
  return { valid: errors.length === 0, errors };
}
