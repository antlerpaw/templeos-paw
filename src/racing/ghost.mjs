import { clamp, lerp, roundTo, wrapAngle } from "./rng.mjs";
export class GhostRecorder {
  constructor(options = {}) {
    this.interval = options.interval ?? 1 / 12;
    this.kartId = options.kartId || null;
    this.trackId = options.trackId || null;
    this.frames = [];
    this.accumulator = Infinity;
    this.recording = true;
    this.lapTimes = [];
  }
  reset(trackId = this.trackId) {
    this.frames = [];
    this.accumulator = Infinity;
    this.trackId = trackId;
    this.lapTimes = [];
    return this;
  }
  record(time, kart, force = false) {
    if (!this.recording) return false;
    this.accumulator += 0;
    const last = this.frames[this.frames.length - 1];
    if (!force && last && time - last.t < this.interval) return false;
    this.frames.push({
      t: roundTo(time, 4),
      x: roundTo(kart.x, 3),
      y: roundTo(kart.y, 3),
      heading: roundTo(kart.heading, 4),
      speed: roundTo(kart.speed || 0, 3),
      progress: roundTo(kart.totalProgress || 0, 3),
      lap: kart.lap || 1,
      drift: kart.drift && kart.drift.active ? kart.drift.direction : 0,
      boost: kart.boostTimer > 0 ? 1 : 0,
      star: kart.starTimer > 0 ? 1 : 0,
    });
    if (!this.kartId) this.kartId = kart.id;
    return true;
  }
  maybeRecord(time, kart, dt) {
    this.accumulator = Math.min(this.accumulator + dt, 10);
    if (this.accumulator >= this.interval) {
      const ok = this.record(time, kart, true);
      if (ok) this.accumulator = 0;
      return ok;
    }
    return false;
  }
  finish(time, kart, lapTimes = []) {
    this.record(time, kart, true);
    this.lapTimes = lapTimes.slice();
    this.recording = false;
    return this.toGhost(kart.name);
  }
  toGhost(name = "Ghost") {
    return {
      version: 1,
      kind: "sata-cloud-ghost",
      name,
      kartId: this.kartId,
      trackId: this.trackId,
      interval: this.interval,
      duration: this.frames.length ? this.frames[this.frames.length - 1].t : 0,
      lapTimes: this.lapTimes.slice(),
      frames: this.frames.map((f) => ({ ...f })),
    };
  }
}
export function validateGhost(ghost) {
  const problems = [];
  if (!ghost || typeof ghost !== "object") problems.push("ghost is not an object");
  else {
    if (ghost.kind !== "sata-cloud-ghost") problems.push("unknown ghost kind");
    if (!Array.isArray(ghost.frames) || ghost.frames.length < 2) problems.push("ghost needs at least 2 frames");
    else {
      let prevT = -Infinity;
      for (const frame of ghost.frames) {
        if (!Number.isFinite(frame.t) || !Number.isFinite(frame.x) || !Number.isFinite(frame.y)) {
          problems.push("frame with non-finite values");
          break;
        }
        if (frame.t < prevT) { problems.push("frames out of order"); break; }
        prevT = frame.t;
      }
    }
  }
  return { ok: problems.length === 0, problems };
}
export class GhostPlayer {
  constructor(ghost) {
    const check = validateGhost(ghost);
    if (!check.ok) throw new TypeError(`invalid ghost: ${check.problems.join(", ")}`);
    this.ghost = ghost;
    this.frames = ghost.frames;
    this.duration = ghost.duration ?? this.frames[this.frames.length - 1].t;
    this.name = ghost.name || "Ghost";
    this.trackId = ghost.trackId || null;
  }
  frameIndexAt(time) {
    const frames = this.frames;
    if (time <= frames[0].t) return 0;
    if (time >= frames[frames.length - 1].t) return frames.length - 1;
    let lo = 0;
    let hi = frames.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].t < time) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  sampleAt(time) {
    const frames = this.frames;
    if (time <= frames[0].t) return { ...frames[0], active: true, finished: false, alpha: 0.55 };
    const last = frames[frames.length - 1];
    if (time >= last.t) return { ...last, active: true, finished: true, alpha: 0.35 };
    const idx = this.frameIndexAt(time);
    const b = frames[idx];
    const a = frames[idx - 1];
    const span = Math.max(0.0001, b.t - a.t);
    const t = clamp((time - a.t) / span, 0, 1);
    return {
      t: time,
      x: lerp(a.x, b.x, t),
      y: lerp(a.y, b.y, t),
      heading: a.heading + wrapAngle(b.heading - a.heading) * t,
      speed: lerp(a.speed || 0, b.speed || 0, t),
      progress: lerp(a.progress || 0, b.progress || 0, t),
      lap: t < 0.5 ? a.lap : b.lap,
      drift: t < 0.5 ? a.drift : b.drift,
      boost: t < 0.5 ? a.boost : b.boost,
      star: t < 0.5 ? a.star : b.star,
      active: true,
      finished: false,
      alpha: 0.55,
    };
  }
  progressAt(time) {
    return this.sampleAt(time).progress;
  }
  deltaAt(time, liveProgress) {
    const ghostProgress = this.progressAt(time);
    return {
      distanceDelta: liveProgress - ghostProgress,
      ahead: liveProgress > ghostProgress,
      ghostProgress,
    };
  }
  timeAtProgress(progress) {
    const frames = this.frames;
    if (progress <= (frames[0].progress || 0)) return frames[0].t;
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1];
      const b = frames[i];
      if ((b.progress || 0) >= progress) {
        const span = Math.max(0.0001, (b.progress || 0) - (a.progress || 0));
        const t = clamp((progress - (a.progress || 0)) / span, 0, 1);
        return lerp(a.t, b.t, t);
      }
    }
    return this.duration;
  }
  timeDeltaAt(time, liveProgress) {
    const ghostTimeForLiveProgress = this.timeAtProgress(liveProgress);
    return time - ghostTimeForLiveProgress;
  }
}
export function ghostFromRace(race, kartId) {
  if (!race.ghostRecorder) return null;
  const kart = race.karts.find((k) => k.id === kartId) || race.karts[0];
  const ghost = race.ghostRecorder.toGhost(kart ? kart.name : "Ghost");
  ghost.trackId = race.track.id;
  ghost.lapTimes = kart ? kart.lapTimes.slice() : [];
  return ghost;
}
export function compareGhosts(a, b) {
  const playerA = a instanceof GhostPlayer ? a : new GhostPlayer(a);
  const playerB = b instanceof GhostPlayer ? b : new GhostPlayer(b);
  const duration = Math.min(playerA.duration, playerB.duration);
  let maxLeadA = -Infinity;
  let maxLeadB = -Infinity;
  let leadChanges = 0;
  let prevSign = 0;
  for (let t = 0; t <= duration; t += 0.5) {
    const delta = playerA.progressAt(t) - playerB.progressAt(t);
    maxLeadA = Math.max(maxLeadA, delta);
    maxLeadB = Math.max(maxLeadB, -delta);
    const sign = Math.sign(delta);
    if (sign !== 0 && prevSign !== 0 && sign !== prevSign) leadChanges++;
    if (sign !== 0) prevSign = sign;
  }
  return {
    durationA: playerA.duration,
    durationB: playerB.duration,
    faster: playerA.duration <= playerB.duration ? playerA.name : playerB.name,
    timeDifference: Math.abs(playerA.duration - playerB.duration),
    maxLeadA, maxLeadB, leadChanges,
  };
}
export function serializeGhost(ghost) {
  const check = validateGhost(ghost);
  if (!check.ok) throw new TypeError(`cannot serialize ghost: ${check.problems.join(", ")}`);
  return JSON.stringify(ghost);
}
export function deserializeGhost(text) {
  const ghost = typeof text === "string" ? JSON.parse(text) : text;
  const check = validateGhost(ghost);
  if (!check.ok) throw new TypeError(`invalid ghost data: ${check.problems.join(", ")}`);
  return ghost;
}
export function trimGhost(ghost, maxFrames = 20000) {
  if (ghost.frames.length <= maxFrames) return ghost;
  const step = Math.ceil(ghost.frames.length / maxFrames);
  const frames = ghost.frames.filter((_, i) => i % step === 0 || i === ghost.frames.length - 1);
  return { ...ghost, frames };
}
