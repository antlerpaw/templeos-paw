import { DEFAULT_PPQ, SeededRandom, clamp, clampInt, gridTicks, nextId, sortNotes } from "./util.mjs";
import { snapPitchToScale } from "./theory.mjs";
export function euclideanRhythm(pulses, steps, rotation = 0) {
  if (!Number.isInteger(steps) || steps <= 0) throw new RangeError(`euclideanRhythm: steps must be positive, got ${steps}`);
  if (!Number.isInteger(pulses) || pulses < 0 || pulses > steps) {
    throw new RangeError(`euclideanRhythm: pulses must be 0..steps, got ${pulses}/${steps}`);
  }
  if (pulses === 0) return new Array(steps).fill(0);
  if (pulses === steps) return new Array(steps).fill(1);
  let pattern = [];
  let counts = [];
  let remainders = [pulses];
  let divisor = steps - pulses;
  let level = 0;
  while (true) {
    counts.push(Math.floor(divisor / remainders[level]));
    remainders.push(divisor % remainders[level]);
    divisor = remainders[level];
    level += 1;
    if (remainders[level] <= 1) break;
  }
  counts.push(divisor);
  const build = (lvl) => {
    if (lvl === -1) pattern.push(0);
    else if (lvl === -2) pattern.push(1);
    else {
      for (let i = 0; i < counts[lvl]; i++) build(lvl - 1);
      if (remainders[lvl] !== 0) build(lvl - 2);
    }
  };
  build(level);
  const firstOne = pattern.indexOf(1);
  if (firstOne > 0) pattern = [...pattern.slice(firstOne), ...pattern.slice(0, firstOne)];
  const shift = ((rotation % steps) + steps) % steps;
  return pattern.map((_, i) => pattern[(i - shift + steps) % steps]);
}
export class StepPattern {
  constructor({ id = null, name = "pattern", steps = 16, division = "1/16", ppq = DEFAULT_PPQ } = {}) {
    if (!Number.isInteger(steps) || steps <= 0) throw new RangeError(`StepPattern: steps must be positive, got ${steps}`);
    this.id = id ?? nextId("pattern");
    this.name = name;
    this.steps = steps;
    this.division = division;
    this.ppq = ppq;
    this.lanes = new Map();
  }
  get stepTicks() {
    return gridTicks(this.division, this.ppq);
  }
  get lengthTicks() {
    return this.stepTicks * this.steps;
  }
  ensureLane(pitch, { velocity = 100, channel = 0, gate = 0.9 } = {}) {
    if (!this.lanes.has(pitch)) {
      this.lanes.set(pitch, {
        pitch, channel, defaultVelocity: velocity, gate,
        cells: Array.from({ length: this.steps }, () => null),
      });
    }
    return this.lanes.get(pitch);
  }
  setStep(pitch, step, { velocity = null, gate = null, probability = 1, ratchet = 1, offsetTicks = 0 } = {}) {
    this.assertStep(step);
    const lane = this.ensureLane(pitch);
    lane.cells[step] = {
      velocity: clampInt(velocity ?? lane.defaultVelocity, 1, 127),
      gate: gate ?? lane.gate,
      probability: clamp(probability, 0, 1),
      ratchet: Math.max(1, Math.round(ratchet)),
      offsetTicks: Math.round(offsetTicks),
    };
    return lane.cells[step];
  }
  clearStep(pitch, step) {
    this.assertStep(step);
    const lane = this.lanes.get(pitch);
    if (!lane) return false;
    const had = lane.cells[step] !== null;
    lane.cells[step] = null;
    return had;
  }
  toggleStep(pitch, step, options = {}) {
    this.assertStep(step);
    const lane = this.ensureLane(pitch);
    if (lane.cells[step]) {
      lane.cells[step] = null;
      return false;
    }
    this.setStep(pitch, step, options);
    return true;
  }
  getStep(pitch, step) {
    this.assertStep(step);
    return this.lanes.get(pitch)?.cells[step] ?? null;
  }
  assertStep(step) {
    if (!Number.isInteger(step) || step < 0 || step >= this.steps) {
      throw new RangeError(`step must be 0..${this.steps - 1}, got ${step}`);
    }
  }
  fillEuclidean(pitch, pulses, { rotation = 0, velocity = 100, accentEvery = 0, accentVelocity = 127 } = {}) {
    const rhythm = euclideanRhythm(pulses, this.steps, rotation);
    rhythm.forEach((hit, step) => {
      if (!hit) return;
      const accented = accentEvery > 0 && step % accentEvery === 0;
      this.setStep(pitch, step, { velocity: accented ? accentVelocity : velocity });
    });
    return rhythm;
  }
  fillEvery(pitch, interval, { offset = 0, velocity = 100 } = {}) {
    for (let step = offset; step < this.steps; step += interval) {
      this.setStep(pitch, step, { velocity });
    }
    return this;
  }
  clearLane(pitch) {
    return this.lanes.delete(pitch);
  }
  clear() {
    this.lanes.clear();
    return this;
  }
  resize(newSteps) {
    if (!Number.isInteger(newSteps) || newSteps <= 0) throw new RangeError(`resize: steps must be positive, got ${newSteps}`);
    for (const lane of this.lanes.values()) {
      const cells = Array.from({ length: newSteps }, (_, i) => lane.cells[i] ?? null);
      lane.cells = cells;
    }
    this.steps = newSteps;
    return this;
  }
  rotate(stepsToRotate) {
    const shift = ((stepsToRotate % this.steps) + this.steps) % this.steps;
    for (const lane of this.lanes.values()) {
      lane.cells = lane.cells.map((_, i) => lane.cells[(i - shift + this.steps) % this.steps]);
    }
    return this;
  }
  reverse() {
    for (const lane of this.lanes.values()) lane.cells.reverse();
    return this;
  }
  invert() {
    for (const lane of this.lanes.values()) {
      lane.cells = lane.cells.map((cell) => (cell ? null : { velocity: lane.defaultVelocity, gate: lane.gate, probability: 1, ratchet: 1, offsetTicks: 0 }));
    }
    return this;
  }
  activeStepCount() {
    let count = 0;
    for (const lane of this.lanes.values()) {
      for (const cell of lane.cells) if (cell) count += 1;
    }
    return count;
  }
  toNotes({ startTick = 0, swing = 0, seed = null, humanizeTicks = 0 } = {}) {
    const random = seed === null ? null : new SeededRandom(seed);
    const notes = [];
    for (const lane of this.lanes.values()) {
      lane.cells.forEach((cell, step) => {
        if (!cell) return;
        if (random && cell.probability < 1 && !random.chance(cell.probability)) return;
        let stepStart = startTick + step * this.stepTicks + (cell.offsetTicks ?? 0);
        if (swing > 0 && step % 2 === 1) stepStart += Math.round(this.stepTicks * clamp(swing, 0, 0.75) * 0.5);
        if (humanizeTicks > 0 && random) stepStart += Math.round(random.range(-humanizeTicks, humanizeTicks));
        const ratchet = Math.max(1, cell.ratchet ?? 1);
        const subTicks = Math.max(1, Math.floor(this.stepTicks / ratchet));
        for (let sub = 0; sub < ratchet; sub++) {
          notes.push({
            pitch: lane.pitch,
            start: Math.max(0, stepStart + sub * subTicks),
            duration: Math.max(1, Math.round(subTicks * clamp(cell.gate ?? 0.9, 0.05, 4))),
            velocity: clampInt(cell.velocity * (sub === 0 ? 1 : 0.8), 1, 127),
            channel: lane.channel,
          });
        }
      });
    }
    return sortNotes(notes);
  }
  clone(newName = null) {
    const copy = new StepPattern({ name: newName ?? `${this.name} copy`, steps: this.steps, division: this.division, ppq: this.ppq });
    for (const lane of this.lanes.values()) {
      const target = copy.ensureLane(lane.pitch, { velocity: lane.defaultVelocity, channel: lane.channel, gate: lane.gate });
      target.cells = lane.cells.map((cell) => (cell ? { ...cell } : null));
    }
    return copy;
  }
  toJSON() {
    return {
      id: this.id, name: this.name, steps: this.steps, division: this.division, ppq: this.ppq,
      lanes: [...this.lanes.values()].map((lane) => ({
        pitch: lane.pitch, channel: lane.channel, defaultVelocity: lane.defaultVelocity,
        gate: lane.gate, cells: lane.cells.map((cell) => (cell ? { ...cell } : null)),
      })),
    };
  }
  static fromJSON(data) {
    const pattern = new StepPattern({ id: data.id, name: data.name, steps: data.steps, division: data.division, ppq: data.ppq });
    for (const laneData of data.lanes ?? []) {
      const lane = pattern.ensureLane(laneData.pitch, { velocity: laneData.defaultVelocity, channel: laneData.channel, gate: laneData.gate });
      lane.cells = laneData.cells.map((cell) => (cell ? { ...cell } : null));
      while (lane.cells.length < pattern.steps) lane.cells.push(null);
      lane.cells.length = pattern.steps;
    }
    return pattern;
  }
}
export class SongArrangement {
  constructor({ ppq = DEFAULT_PPQ } = {}) {
    this.ppq = ppq;
    this.patterns = new Map();
    this.placements = [];
  }
  addPattern(pattern) {
    this.patterns.set(pattern.id, pattern);
    return pattern;
  }
  getPattern(id) {
    return this.patterns.get(id) ?? null;
  }
  removePattern(id) {
    this.placements = this.placements.filter((placement) => placement.patternId !== id);
    return this.patterns.delete(id);
  }
  place(patternId, startTick, { repeats = 1, transpose = 0, trackId = null, muted = false } = {}) {
    const pattern = this.patterns.get(patternId);
    if (!pattern) throw new RangeError(`place: unknown pattern ${patternId}`);
    const placement = {
      id: nextId("placement"), patternId, startTick: Math.round(startTick),
      repeats: Math.max(1, Math.round(repeats)), transpose, trackId, muted,
      lengthTicks: pattern.lengthTicks * Math.max(1, Math.round(repeats)),
    };
    this.placements.push(placement);
    this.placements.sort((a, b) => a.startTick - b.startTick);
    return placement;
  }
  placeSequentially(patternIds, { startTick = 0, gapTicks = 0 } = {}) {
    let cursor = startTick;
    const placed = [];
    for (const patternId of patternIds) {
      const placement = this.place(patternId, cursor);
      placed.push(placement);
      cursor += placement.lengthTicks + gapTicks;
    }
    return placed;
  }
  removePlacement(placementId) {
    const before = this.placements.length;
    this.placements = this.placements.filter((placement) => placement.id !== placementId);
    return this.placements.length !== before;
  }
  movePlacement(placementId, newStartTick) {
    const placement = this.placements.find((item) => item.id === placementId);
    if (!placement) throw new RangeError(`movePlacement: unknown placement ${placementId}`);
    placement.startTick = Math.max(0, Math.round(newStartTick));
    this.placements.sort((a, b) => a.startTick - b.startTick);
    return placement;
  }
  durationTicks() {
    let max = 0;
    for (const placement of this.placements) {
      max = Math.max(max, placement.startTick + placement.lengthTicks);
    }
    return max;
  }
  placementsAt(tick) {
    return this.placements.filter((placement) => placement.startTick <= tick && tick < placement.startTick + placement.lengthTicks);
  }
  toNotes({ swing = 0, seed = 1, trackId = null } = {}) {
    const notes = [];
    this.placements.forEach((placement, index) => {
      if (placement.muted) return;
      if (trackId !== null && placement.trackId !== trackId) return;
      const pattern = this.patterns.get(placement.patternId);
      if (!pattern) return;
      for (let repeat = 0; repeat < placement.repeats; repeat++) {
        const startTick = placement.startTick + repeat * pattern.lengthTicks;
        const rendered = pattern.toNotes({ startTick, swing, seed: seed + index * 131 + repeat });
        for (const note of rendered) {
          const pitch = note.pitch + placement.transpose;
          if (pitch >= 0 && pitch <= 127) notes.push({ ...note, pitch });
        }
      }
    });
    return sortNotes(notes);
  }
  sections() {
    return this.placements.map((placement) => ({
      placementId: placement.id,
      patternName: this.patterns.get(placement.patternId)?.name ?? "?",
      startTick: placement.startTick,
      endTick: placement.startTick + placement.lengthTicks,
      repeats: placement.repeats,
    }));
  }
  toJSON() {
    return {
      ppq: this.ppq,
      patterns: [...this.patterns.values()].map((pattern) => pattern.toJSON()),
      placements: this.placements.map((placement) => ({ ...placement })),
    };
  }
  static fromJSON(data) {
    const song = new SongArrangement({ ppq: data.ppq ?? DEFAULT_PPQ });
    for (const patternData of data.patterns ?? []) song.addPattern(StepPattern.fromJSON(patternData));
    for (const placement of data.placements ?? []) {
      song.placements.push({ ...placement });
    }
    song.placements.sort((a, b) => a.startTick - b.startTick);
    return song;
  }
}
export function generateMelody({ steps = 16, rootPitch = 60, scale = "minorPentatonic", seed = 1, density = 0.7, division = "1/16", ppq = DEFAULT_PPQ, maxLeap = 5 } = {}) {
  const random = new SeededRandom(seed);
  const rootPc = ((rootPitch % 12) + 12) % 12;
  const pattern = new StepPattern({ name: "generated melody", steps, division, ppq });
  let current = rootPitch;
  for (let step = 0; step < steps; step++) {
    if (!random.chance(density)) continue;
    const leap = random.int(-maxLeap, maxLeap);
    current = snapPitchToScale(clampInt(current + leap, rootPitch - 12, rootPitch + 19), rootPc, scale);
    const velocity = step % 4 === 0 ? random.int(100, 120) : random.int(70, 100);
    pattern.setStep(current, step, { velocity, gate: random.range(0.6, 1.4) });
  }
  return pattern;
}
export function generateDrumPattern({ steps = 16, seed = 1, style = "fourFloor", ppq = DEFAULT_PPQ } = {}) {
  const pattern = new StepPattern({ name: `drums ${style}`, steps, division: "1/16", ppq });
  const kick = 36;
  const snare = 38;
  const closedHat = 42;
  const openHat = 46;
  const clap = 39;
  if (style === "fourFloor") {
    pattern.fillEvery(kick, 4, { velocity: 120 });
    pattern.fillEvery(clap, 8, { offset: 4, velocity: 105 });
    pattern.fillEvery(closedHat, 2, { velocity: 80 });
    pattern.fillEvery(openHat, 4, { offset: 2, velocity: 90 });
  } else if (style === "breakbeat") {
    pattern.fillEuclidean(kick, 5, { velocity: 118 });
    pattern.fillEvery(snare, 8, { offset: 4, velocity: 112 });
    pattern.fillEuclidean(closedHat, 11, { rotation: 1, velocity: 72 });
  } else if (style === "trap") {
    pattern.fillEuclidean(kick, 4, { rotation: 0, velocity: 122 });
    pattern.fillEvery(snare, 8, { offset: 4, velocity: 115 });
    for (let step = 0; step < steps; step++) {
      pattern.setStep(closedHat, step, { velocity: step % 2 ? 60 : 85, ratchet: step === steps - 1 ? 3 : 1 });
    }
  } else if (style === "bossa") {
    pattern.fillEuclidean(kick, 5, { velocity: 110 });
    pattern.fillEuclidean(38 + 37, 7, { velocity: 70 });
    pattern.fillEvery(closedHat, 2, { velocity: 65 });
  } else {
    throw new RangeError(`generateDrumPattern: unknown style "${style}"`);
  }
  const random = new SeededRandom(seed);
  for (const lane of pattern.lanes.values()) {
    lane.channel = 9;
    lane.cells.forEach((cell) => {
      if (cell) cell.velocity = clampInt(cell.velocity + random.int(-6, 6), 1, 127);
    });
  }
  return pattern;
}
export function polyrhythmNotes(layers, { totalTicks = 1920, ppq = DEFAULT_PPQ } = {}) {
  const notes = [];
  for (const layer of layers) {
    const stepTicks = totalTicks / layer.steps;
    const rhythm = layer.pulses !== undefined
      ? euclideanRhythm(layer.pulses, layer.steps, layer.rotation ?? 0)
      : new Array(layer.steps).fill(1);
    rhythm.forEach((hit, step) => {
      if (!hit) return;
      notes.push({
        pitch: layer.pitch,
        start: Math.round(step * stepTicks),
        duration: Math.max(1, Math.round(stepTicks * (layer.gate ?? 0.8))),
        velocity: layer.velocity ?? 100,
        channel: layer.channel ?? 0,
      });
    });
  }
  return sortNotes(notes);
}
