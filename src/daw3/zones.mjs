import { clamp, clamp01, dbToGain, SeededRng } from "./util.mjs";
let nextZoneId = 1;
export class SampleZone {
  constructor(opts = {}) {
    this.id = opts.id ?? nextZoneId++;
    this.name = opts.name ?? `zone-${this.id}`;
    this.sampleName = opts.sampleName ?? this.name;
    this.channels = opts.channels ?? (opts.data ? [opts.data] : [new Float32Array(0)]);
    this.sampleRate = opts.sampleRate ?? 48000;
    this.rootNote = opts.rootNote ?? 60;
    this.keyLow = opts.keyLow ?? 0;
    this.keyHigh = opts.keyHigh ?? 127;
    this.velLow = opts.velLow ?? 1;
    this.velHigh = opts.velHigh ?? 127;
    this.keyCrossfade = opts.keyCrossfade ?? 0;
    this.velCrossfade = opts.velCrossfade ?? 0;
    this.tuneCents = opts.tuneCents ?? 0;
    this.gainDb = opts.gainDb ?? 0;
    this.pan = clamp(opts.pan ?? 0, -1, 1);
    this.startOffset = opts.startOffset ?? 0;
    this.endOffset = opts.endOffset ?? null;
    this.loopMode = opts.loopMode ?? "off";
    this.loopStart = opts.loopStart ?? 0;
    this.loopEnd = opts.loopEnd ?? null;
    this.loopCrossfade = opts.loopCrossfade ?? 0;
    this.roundRobinGroup = opts.roundRobinGroup ?? null;
    this.roundRobinIndex = opts.roundRobinIndex ?? 0;
    this.trigger = opts.trigger ?? "attack";
    this.group = opts.group ?? 0;
    this.offGroup = opts.offGroup ?? null;
    this.oneShot = opts.oneShot ?? false;
    this.reverse = opts.reverse ?? false;
    this.amplitudeVelocityTrack = opts.amplitudeVelocityTrack ?? 1;
    this.filterCutoffOffset = opts.filterCutoffOffset ?? 0;
  }
  get length() {
    return this.channels[0]?.length ?? 0;
  }
  get channelCount() {
    return this.channels.length;
  }
  effectiveEnd() {
    return this.endOffset === null ? this.length : Math.min(this.endOffset, this.length);
  }
  effectiveLoopEnd() {
    return this.loopEnd === null ? this.effectiveEnd() : Math.min(this.loopEnd, this.length);
  }
  containsKey(note) {
    return note >= this.keyLow - this.keyCrossfade && note <= this.keyHigh + this.keyCrossfade;
  }
  containsVelocity(velocity) {
    return velocity >= this.velLow - this.velCrossfade && velocity <= this.velHigh + this.velCrossfade;
  }
  keyGain(note) {
    if (note < this.keyLow) {
      if (this.keyCrossfade <= 0) return 0;
      return clamp01(1 - (this.keyLow - note) / this.keyCrossfade);
    }
    if (note > this.keyHigh) {
      if (this.keyCrossfade <= 0) return 0;
      return clamp01(1 - (note - this.keyHigh) / this.keyCrossfade);
    }
    return 1;
  }
  velocityGain(velocity) {
    if (velocity < this.velLow) {
      if (this.velCrossfade <= 0) return 0;
      return clamp01(1 - (this.velLow - velocity) / this.velCrossfade);
    }
    if (velocity > this.velHigh) {
      if (this.velCrossfade <= 0) return 0;
      return clamp01(1 - (velocity - this.velHigh) / this.velCrossfade);
    }
    return 1;
  }
  matchGain(note, velocity) {
    const kg = this.keyGain(note);
    const vg = this.velocityGain(velocity);
    return Math.sqrt(kg) * Math.sqrt(vg);
  }
  matches(note, velocity, trigger = "attack") {
    return this.trigger === trigger && this.matchGain(note, velocity) > 0;
  }
  playbackRate(note, pitchBendSemitones = 0) {
    const semitones = note - this.rootNote + this.tuneCents / 100 + pitchBendSemitones;
    return Math.pow(2, semitones / 12);
  }
  gainLinear() {
    return dbToGain(this.gainDb);
  }
  validate() {
    const errors = [];
    if (this.keyLow > this.keyHigh) errors.push("keyLow > keyHigh");
    if (this.velLow > this.velHigh) errors.push("velLow > velHigh");
    if (this.rootNote < 0 || this.rootNote > 127) errors.push("rootNote out of range");
    if (this.loopMode !== "off" && this.effectiveLoopEnd() <= this.loopStart) errors.push("invalid loop range");
    if (this.startOffset < 0 || this.startOffset >= Math.max(1, this.length)) errors.push("startOffset out of range");
    if (!["off", "forward", "pingpong", "release", "reverse"].includes(this.loopMode)) errors.push(`bad loopMode ${this.loopMode}`);
    return errors;
  }
  clone(overrides = {}) {
    return new SampleZone({
      ...this.toJSON(),
      channels: this.channels.map((c) => Float32Array.from(c)),
      ...overrides,
      id: overrides.id ?? nextZoneId++,
    });
  }
  toJSON() {
    return {
      id: this.id,
      name: this.name,
      sampleName: this.sampleName,
      sampleRate: this.sampleRate,
      rootNote: this.rootNote,
      keyLow: this.keyLow,
      keyHigh: this.keyHigh,
      velLow: this.velLow,
      velHigh: this.velHigh,
      keyCrossfade: this.keyCrossfade,
      velCrossfade: this.velCrossfade,
      tuneCents: this.tuneCents,
      gainDb: this.gainDb,
      pan: this.pan,
      startOffset: this.startOffset,
      endOffset: this.endOffset,
      loopMode: this.loopMode,
      loopStart: this.loopStart,
      loopEnd: this.loopEnd,
      loopCrossfade: this.loopCrossfade,
      roundRobinGroup: this.roundRobinGroup,
      roundRobinIndex: this.roundRobinIndex,
      trigger: this.trigger,
      group: this.group,
      offGroup: this.offGroup,
      oneShot: this.oneShot,
      reverse: this.reverse,
      amplitudeVelocityTrack: this.amplitudeVelocityTrack,
      filterCutoffOffset: this.filterCutoffOffset,
      length: this.length,
      channelCount: this.channelCount,
    };
  }
}
export class ZoneMap {
  constructor(zones = []) {
    this.zones = [];
    this.roundRobinCounters = new Map();
    this.rng = new SeededRng(987654321);
    for (const z of zones) this.addZone(z);
  }
  addZone(zone) {
    const z = zone instanceof SampleZone ? zone : new SampleZone(zone);
    const errors = z.validate();
    if (errors.length) throw new Error(`invalid zone ${z.name}: ${errors.join(", ")}`);
    this.zones.push(z);
    return z;
  }
  removeZone(id) {
    const idx = this.zones.findIndex((z) => z.id === id);
    if (idx < 0) return false;
    this.zones.splice(idx, 1);
    return true;
  }
  getZone(id) {
    return this.zones.find((z) => z.id === id) ?? null;
  }
  clear() {
    this.zones.length = 0;
    this.roundRobinCounters.clear();
  }
  candidates(note, velocity, trigger = "attack") {
    return this.zones
      .filter((z) => z.matches(note, velocity, trigger))
      .map((zone) => ({ zone, gain: zone.matchGain(note, velocity) }))
      .sort((a, b) => b.gain - a.gain);
  }
  select(note, velocity, trigger = "attack", mode = "roundRobin") {
    const cands = this.candidates(note, velocity, trigger);
    if (!cands.length) return [];
    const rrGroups = new Map();
    const plain = [];
    for (const cand of cands) {
      if (cand.zone.roundRobinGroup === null || cand.zone.roundRobinGroup === undefined) plain.push(cand);
      else {
        const key = String(cand.zone.roundRobinGroup);
        if (!rrGroups.has(key)) rrGroups.set(key, []);
        rrGroups.get(key).push(cand);
      }
    }
    const selected = plain.slice();
    for (const [key, group] of rrGroups) {
      group.sort((a, b) => a.zone.roundRobinIndex - b.zone.roundRobinIndex);
      let chosen;
      if (mode === "random") {
        chosen = group[Math.floor(this.rng.next() * group.length)];
      } else if (mode === "randomNoRepeat") {
        const last = this.roundRobinCounters.get(key) ?? -1;
        const pool = group.length > 1 ? group.filter((_, i) => i !== last) : group;
        chosen = pool[Math.floor(this.rng.next() * pool.length)];
        this.roundRobinCounters.set(key, group.indexOf(chosen));
      } else {
        const counter = this.roundRobinCounters.get(key) ?? 0;
        chosen = group[counter % group.length];
        this.roundRobinCounters.set(key, counter + 1);
      }
      selected.push(chosen);
    }
    return selected;
  }
  coverageReport() {
    const gaps = [];
    for (let note = 0; note <= 127; note++) {
      for (const vel of [1, 32, 64, 96, 127]) {
        if (!this.candidates(note, vel).length) gaps.push({ note, velocity: vel });
      }
    }
    const overlaps = [];
    for (let note = 0; note <= 127; note++) {
      const cands = this.candidates(note, 100);
      if (cands.length > 4) overlaps.push({ note, count: cands.length });
    }
    return { zoneCount: this.zones.length, gaps, overlaps, coveredNotes: 128 - new Set(gaps.map((g) => g.note)).size };
  }
  velocityLayersFor(note) {
    const layers = this.zones
      .filter((z) => z.containsKey(note))
      .map((z) => ({ velLow: z.velLow, velHigh: z.velHigh, name: z.name, rootNote: z.rootNote }))
      .sort((a, b) => a.velLow - b.velLow);
    return layers;
  }
  autoMap(samples, opts = {}) {
    const sorted = samples.slice().sort((a, b) => a.rootNote - b.rootNote);
    const velLayers = opts.velocityLayers ?? 1;
    this.clear();
    for (let i = 0; i < sorted.length; i++) {
      const sample = sorted[i];
      const prev = sorted[i - 1];
      const next = sorted[i + 1];
      const keyLow = prev ? Math.floor((prev.rootNote + sample.rootNote) / 2) + 1 : (opts.keyLow ?? 0);
      const keyHigh = next ? Math.floor((sample.rootNote + next.rootNote) / 2) : (opts.keyHigh ?? 127);
      for (let layer = 0; layer < velLayers; layer++) {
        const velLow = Math.floor((layer * 127) / velLayers) + 1;
        const velHigh = Math.floor(((layer + 1) * 127) / velLayers);
        this.addZone(new SampleZone({
          ...sample,
          name: velLayers > 1 ? `${sample.name ?? "sample"}-v${layer + 1}` : sample.name,
          keyLow,
          keyHigh,
          velLow,
          velHigh,
          velCrossfade: opts.velCrossfade ?? 0,
          keyCrossfade: opts.keyCrossfade ?? 0,
        }));
      }
    }
    return this;
  }
  buildVelocityLayers(baseZone, layerData) {
    const created = [];
    const count = layerData.length;
    layerData.forEach((data, i) => {
      const velLow = data.velLow ?? Math.floor((i * 127) / count) + 1;
      const velHigh = data.velHigh ?? Math.floor(((i + 1) * 127) / count);
      const zone = new SampleZone({
        ...(baseZone instanceof SampleZone ? baseZone.toJSON() : baseZone),
        ...data,
        channels: data.channels ?? baseZone.channels,
        velLow,
        velHigh,
        id: undefined,
      });
      created.push(this.addZone(zone));
    });
    return created;
  }
  buildRoundRobin(baseZone, variations) {
    const groupId = `rr-${Date.now()}-${Math.floor(this.rng.next() * 1e9)}`;
    const created = [];
    variations.forEach((data, i) => {
      const zone = new SampleZone({
        ...(baseZone instanceof SampleZone ? baseZone.toJSON() : baseZone),
        ...data,
        channels: data.channels ?? baseZone.channels,
        roundRobinGroup: groupId,
        roundRobinIndex: i,
        id: undefined,
      });
      created.push(this.addZone(zone));
    });
    return created;
  }
  toJSON() {
    return this.zones.map((z) => z.toJSON());
  }
}
export function splitKeyRange(low, high, count) {
  const ranges = [];
  const span = high - low + 1;
  for (let i = 0; i < count; i++) {
    const start = low + Math.floor((i * span) / count);
    const end = low + Math.floor(((i + 1) * span) / count) - 1;
    ranges.push({ keyLow: start, keyHigh: end });
  }
  return ranges;
}
export function splitVelocityRange(count, curve = "linear") {
  const ranges = [];
  for (let i = 0; i < count; i++) {
    let lowFrac = i / count;
    let highFrac = (i + 1) / count;
    if (curve === "exponential") {
      lowFrac = Math.pow(lowFrac, 1.4);
      highFrac = Math.pow(highFrac, 1.4);
    }
    ranges.push({
      velLow: Math.max(1, Math.floor(lowFrac * 127) + (i === 0 ? 1 : 1)),
      velHigh: Math.min(127, Math.floor(highFrac * 127)),
    });
  }
  ranges[0].velLow = 1;
  ranges[ranges.length - 1].velHigh = 127;
  for (let i = 1; i < ranges.length; i++) ranges[i].velLow = ranges[i - 1].velHigh + 1;
  return ranges;
}
