import { clamp, lerp, SeededRandom, smootherstep } from "./util.mjs";
import { DYNAMICS } from "./score.mjs";
export class ExpressionCurve {
  constructor(points = [{ beat: 0, value: 0.7 }], interpolation = "smooth") {
    this.points = points.slice().sort((a, b) => a.beat - b.beat);
    this.interpolation = interpolation;
    if (!this.points.length) this.points.push({ beat: 0, value: 0.7 });
  }
  addPoint(beat, value) {
    this.points.push({ beat, value: clamp(value, 0, 1) });
    this.points.sort((a, b) => a.beat - b.beat);
    return this;
  }
  valueAtBeat(beat) {
    const points = this.points;
    if (beat <= points[0].beat) return points[0].value;
    if (beat >= points[points.length - 1].beat) return points[points.length - 1].value;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      if (beat >= a.beat && beat <= b.beat) {
        const t = (beat - a.beat) / Math.max(0.0001, b.beat - a.beat);
        if (this.interpolation === "linear") return lerp(a.value, b.value, t);
        if (this.interpolation === "step") return a.value;
        if (this.interpolation === "exponential") return lerp(a.value, b.value, t * t);
        return lerp(a.value, b.value, smootherstep(0, 1, t));
      }
    }
    return points[points.length - 1].value;
  }
  velocityAtBeat(beat) {
    return clamp(Math.round(this.valueAtBeat(beat) * 127), 1, 127);
  }
  sample(startBeat, endBeat, count) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const beat = lerp(startBeat, endBeat, count === 1 ? 0 : i / (count - 1));
      out.push({ beat, value: this.valueAtBeat(beat) });
    }
    return out;
  }
  static hairpin(startBeat, endBeat, fromDynamic, toDynamic) {
    return new ExpressionCurve([
      { beat: startBeat, value: DYNAMICS[fromDynamic] / 127 },
      { beat: endBeat, value: DYNAMICS[toDynamic] / 127 },
    ]);
  }
  static phrase(startBeat, lengthBeats, peakDynamic = "f", edgeDynamic = "mp") {
    const peak = DYNAMICS[peakDynamic] / 127;
    const edge = DYNAMICS[edgeDynamic] / 127;
    return new ExpressionCurve([
      { beat: startBeat, value: edge },
      { beat: startBeat + lengthBeats * 0.38, value: peak },
      { beat: startBeat + lengthBeats * 0.72, value: lerp(peak, edge, 0.35) },
      { beat: startBeat + lengthBeats, value: edge * 0.92 },
    ]);
  }
}
export function dynamicsToVelocity(marking) {
  const velocity = DYNAMICS[marking];
  if (!velocity) throw new RangeError(`unknown dynamic ${marking}`);
  return velocity;
}
export function velocityToDynamic(velocity) {
  let best = "mf";
  let bestDistance = Infinity;
  for (const [marking, value] of Object.entries(DYNAMICS)) {
    if (marking === "sfz" || marking === "fp") continue;
    const distance = Math.abs(value - velocity);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = marking;
    }
  }
  return best;
}
export function humanizeScore(score, {
  seed = 42,
  timingMs = 12,
  velocityAmount = 7,
  detuneCents = 3,
  durationAmount = 0.04,
  accentDownbeats = true,
  phraseShaping = true,
} = {}) {
  const copy = score.clone();
  const rng = new SeededRandom(seed);
  const secondsPerBeat = 60 / copy.tempoMap.bpmAtBeat(0);
  for (const part of copy.parts) {
    const phraseCurve = phraseShaping
      ? ExpressionCurve.phrase(0, Math.max(4, part.durationBeats()), "f", "mp")
      : null;
    for (const note of part.notes) {
      const timingBeats = (rng.gaussian(0, timingMs) / 1000) / secondsPerBeat;
      note.timingOffsetBeats = (note.timingOffsetBeats || 0) + timingBeats;
      let velocity = note.velocity + rng.gaussian(0, velocityAmount);
      if (accentDownbeats) {
        const beatInBar = ((note.startBeat % 4) + 4) % 4;
        if (Math.abs(beatInBar) < 0.01) velocity += 6;
        else if (Math.abs(beatInBar - 2) < 0.01) velocity += 3;
        else if (Math.abs(beatInBar % 1) > 0.01) velocity -= 3;
      }
      if (phraseCurve) {
        const shaped = phraseCurve.velocityAtBeat(note.startBeat);
        velocity = lerp(velocity, shaped, 0.28);
      }
      if (note.articulation === "marcato") velocity += 8;
      if (note.articulation === "harmonic") velocity -= 10;
      note.velocity = clamp(Math.round(velocity), 1, 127);
      note.detuneCents = (note.detuneCents || 0) + rng.gaussian(0, detuneCents);
      note.durationBeats = Math.max(0.03, note.durationBeats * (1 + rng.gaussian(0, durationAmount)));
    }
  }
  return copy;
}
export function humanizePlayers(players, seed = 9) {
  const rng = new SeededRandom(seed);
  return players.map((player) => ({
    player,
    timingOffsetMs: player.timingOffsetMs + rng.gaussian(0, 4),
    detuneCents: player.detuneCents + rng.gaussian(0, 2),
    gain: player.gain * rng.range(0.94, 1.06),
    vibratoPhase: rng.range(0, Math.PI * 2),
  }));
}
export function rubatoTempoMap(baseBpm, phrases = []) {
  const points = [{ beat: 0, bpm: baseBpm }];
  for (const phrase of phrases) {
    const { startBeat, lengthBeats, amount = 0.08 } = phrase;
    points.push({ beat: startBeat, bpm: baseBpm * (1 - amount * 0.4) });
    points.push({ beat: startBeat + lengthBeats * 0.45, bpm: baseBpm * (1 + amount) });
    points.push({ beat: startBeat + lengthBeats * 0.85, bpm: baseBpm * (1 - amount * 0.7) });
    points.push({ beat: startBeat + lengthBeats, bpm: baseBpm });
  }
  points.sort((a, b) => a.beat - b.beat);
  return points;
}
export function applyExpressionCurve(part, curve, strength = 0.7) {
  for (const note of part.notes) {
    const target = curve.velocityAtBeat(note.startBeat);
    note.velocity = clamp(Math.round(lerp(note.velocity, target, clamp(strength, 0, 1))), 1, 127);
  }
  return part;
}
export function crescendo(part, startBeat, endBeat, fromDynamic, toDynamic) {
  const curve = ExpressionCurve.hairpin(startBeat, endBeat, fromDynamic, toDynamic);
  for (const note of part.notes) {
    if (note.startBeat >= startBeat && note.startBeat <= endBeat) {
      note.velocity = curve.velocityAtBeat(note.startBeat);
    }
  }
  part.addHairpin(startBeat, endBeat, fromDynamic, toDynamic);
  return part;
}
export function decrescendo(part, startBeat, endBeat, fromDynamic, toDynamic) {
  return crescendo(part, startBeat, endBeat, fromDynamic, toDynamic);
}
export function vibratoProfile(time, { style = "romantic", rate = 5.4, depthCents = 18 } = {}) {
  const profiles = {
    baroque: { delay: 0.35, ramp: 0.7, depthScale: 0.45, rateScale: 0.92 },
    classical: { delay: 0.25, ramp: 0.55, depthScale: 0.65, rateScale: 0.97 },
    romantic: { delay: 0.14, ramp: 0.42, depthScale: 1, rateScale: 1 },
    modern: { delay: 0.08, ramp: 0.3, depthScale: 1.15, rateScale: 1.06 },
    senza: { delay: 10, ramp: 1, depthScale: 0, rateScale: 1 },
  };
  const profile = profiles[style];
  if (!profile) throw new RangeError(`unknown vibrato style ${style}`);
  const amount = smootherstep(profile.delay, profile.delay + profile.ramp, time);
  return {
    rate: rate * profile.rateScale,
    depthCents: depthCents * profile.depthScale * amount,
    amount,
  };
}
export function bowChangePoints(durationBeats, bowLengthBeats = 4) {
  const points = [];
  let direction = "down";
  for (let beat = 0; beat < durationBeats; beat += bowLengthBeats) {
    points.push({ beat, direction });
    direction = direction === "down" ? "up" : "down";
  }
  return points;
}
export function assignBowings(part, { groupSize = 4, startDirection = "down" } = {}) {
  const sorted = part.notes.slice().sort((a, b) => a.startBeat - b.startBeat);
  let direction = startDirection;
  sorted.forEach((note, index) => {
    if (index > 0 && index % groupSize === 0) direction = direction === "down" ? "up" : "down";
    note.bowing = direction;
    if (note.articulation === "legato") note.bowing = direction;
  });
  return part;
}
