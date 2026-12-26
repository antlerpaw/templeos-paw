import { NoteType, noteEndBeat, validateChart } from "./chart.mjs";
import {
  DEFAULT_WINDOWS,
  Judge,
  accuracyFromCounts,
  gradeForAccuracy,
  judgeAccuracyWeight,
  judgeFeverDelta,
  judgeForDelta,
  judgeHealthDelta,
  judgeScoreValue,
  timingLabel,
  timingStats,
  validateWindows,
} from "./timing.mjs";
import { Emitter, clamp, hashValue } from "./util.mjs";

export const GamePhase = Object.freeze({
  READY: "ready",
  PLAYING: "playing",
  PAUSED: "paused",
  FINISHED: "finished",
  FAILED: "failed",
});
export class RhythmGame extends Emitter {
  constructor(chart, options = {}) {
    super();
    const validation = validateChart(chart);
    if (!validation.valid && !options.allowInvalid) {
      throw new Error(`invalid chart: ${validation.errors.join("; ")}`);
    }
    this.chart = chart;
    this.windows = options.windows ?? DEFAULT_WINDOWS;
    const windowErrors = validateWindows(this.windows);
    if (windowErrors.length) throw new Error(windowErrors.join("; "));
    this.offsetSeconds = options.offsetSeconds ?? 0;
    this.speed = options.speed ?? 1;
    this.failOnEmptyHealth = options.failOnEmptyHealth ?? false;
    this.phase = GamePhase.READY;
    this.currentTime = 0;
    this.startedAt = null;
    this.pausedAt = null;
    this.totalPausedSeconds = 0;
    this.notes = chart.notes.map((note) => ({
      ...note,
      time: chart.bpmMap.beatToTime(note.beat),
      endTime: chart.bpmMap.beatToTime(noteEndBeat(note)),
      state: "pending",
      judge: null,
      delta: null,
      holdTicks: 0,
      holdBroken: false,
      slideProgress: 0,
    }));
    this.notes.sort((a, b) => a.time - b.time || a.lane - b.lane);
    this.heldLanes = new Set();
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.health = options.startHealth ?? 70;
    this.fever = 0;
    this.feverActive = false;
    this.feverActivations = 0;
    this.counts = { perfect: 0, great: 0, good: 0, miss: 0 };
    this.deltas = [];
    this.judgmentLog = [];
    this.inputLog = [];
    this.ghostTaps = 0;
    this.laneStats = Array.from({ length: chart.lanes }, () => ({ hits: 0, misses: 0, deltas: [] }));
    this.lastJudge = null;
    this.lastJudgeAt = -Infinity;
  }
  start(atTime = 0) {
    this.phase = GamePhase.PLAYING;
    this.startedAt = atTime;
    this.currentTime = atTime;
    this.emit("start", { atTime });
    return this;
  }
  pause(atTime) {
    if (this.phase !== GamePhase.PLAYING) return false;
    this.phase = GamePhase.PAUSED;
    this.pausedAt = atTime;
    this.emit("pause", { atTime });
    return true;
  }
  resume(atTime) {
    if (this.phase !== GamePhase.PAUSED) return false;
    this.totalPausedSeconds += atTime - this.pausedAt;
    this.phase = GamePhase.PLAYING;
    this.pausedAt = null;
    this.emit("resume", { atTime });
    return true;
  }
  songTime(rawTime) {
    return rawTime - this.offsetSeconds;
  }
  get judgedCount() {
    return this.counts.perfect + this.counts.great + this.counts.good + this.counts.miss;
  }
  get totalNotes() {
    return this.notes.length;
  }
  get accuracy() {
    if (this.judgedCount === 0) return 1;
    return accuracyFromCounts(this.counts);
  }
  get fullCombo() {
    return this.counts.miss === 0 && this.judgedCount === this.totalNotes && this.totalNotes > 0;
  }
  get allPerfect() {
    return this.counts.perfect === this.totalNotes && this.totalNotes > 0;
  }
  comboMultiplier() {
    if (this.combo >= 100) return 1.5;
    if (this.combo >= 50) return 1.3;
    if (this.combo >= 30) return 1.2;
    if (this.combo >= 10) return 1.1;
    return 1;
  }
  feverMultiplier() {
    return this.feverActive ? 2 : 1;
  }
  #recordJudge(note, judge, delta, atTime, reason) {
    note.state = judge === Judge.MISS ? "missed" : "hit";
    note.judge = judge;
    note.delta = delta;
    this.counts[judge] += 1;
    if (judge === Judge.MISS) {
      this.combo = 0;
      this.laneStats[note.lane].misses += 1;
    } else {
      this.combo += 1;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      this.laneStats[note.lane].hits += 1;
      if (delta !== null) {
        this.deltas.push(delta);
        this.laneStats[note.lane].deltas.push(delta);
      }
    }
    const base = judgeScoreValue(judge);
    const gained = Math.round(base * this.comboMultiplier() * this.feverMultiplier());
    this.score += gained;
    this.health = clamp(this.health + judgeHealthDelta(judge), 0, 100);
    this.#updateFever(judge);
    this.lastJudge = judge;
    this.lastJudgeAt = atTime;
    const entry = {
      noteId: note.id,
      lane: note.lane,
      type: note.type,
      judge,
      delta,
      label: delta === null ? "miss" : timingLabel(delta, this.windows),
      combo: this.combo,
      scoreGained: gained,
      atTime,
      reason,
    };
    this.judgmentLog.push(entry);
    this.emit("judge", entry);
    if (this.health <= 0 && this.failOnEmptyHealth) {
      this.phase = GamePhase.FAILED;
      this.emit("failed", { atTime });
    }
    return entry;
  }
  #updateFever(judge) {
    if (this.feverActive) {
      if (judge === Judge.MISS) {
        this.fever = Math.max(0, this.fever - 25);
        if (this.fever === 0) this.feverActive = false;
      }
      return;
    }
    this.fever = clamp(this.fever + judgeFeverDelta(judge), 0, 100);
    if (this.fever >= 100) {
      this.feverActive = true;
      this.feverActivations += 1;
      this.emit("fever", { activations: this.feverActivations });
    }
  }
  #findCandidate(lane, time, types) {
    let best = null;
    let bestDistance = Infinity;
    for (const note of this.notes) {
      if (note.state !== "pending") continue;
      if (note.lane !== lane) continue;
      if (types && !types.includes(note.type)) continue;
      const delta = time - note.time;
      const distance = Math.abs(delta);
      if (distance <= this.windows.good && distance < bestDistance) {
        best = note;
        bestDistance = distance;
      }
      if (note.time - time > this.windows.good) break;
    }
    return best;
  }
  inputDown(lane, rawTime) {
    const time = this.songTime(rawTime);
    this.inputLog.push({ kind: "down", lane, time: rawTime });
    this.heldLanes.add(lane);
    this.update(time);
    const note = this.#findCandidate(lane, time, [NoteType.TAP, NoteType.HOLD, NoteType.SLIDE]);
    if (!note) {
      this.ghostTaps += 1;
      this.emit("ghost", { lane, time });
      return null;
    }
    const delta = time - note.time;
    const judge = judgeForDelta(delta, this.windows);
    if (note.type === NoteType.TAP) {
      return this.#recordJudge(note, judge, delta, time, "tap");
    }
    note.state = "holding";
    note.headJudge = judge;
    note.headDelta = delta;
    note.holdStartedAt = time;
    note.nextTickAt = note.time + 0.25;
    this.emit("holdStart", { noteId: note.id, lane, judge, delta });
    return { noteId: note.id, judge, delta, holding: true };
  }
  inputUp(lane, rawTime) {
    const time = this.songTime(rawTime);
    this.inputLog.push({ kind: "up", lane, time: rawTime });
    this.heldLanes.delete(lane);
    for (const note of this.notes) {
      if (note.state !== "holding") continue;
      if (note.type === NoteType.HOLD && note.lane === lane) {
        if (time >= note.endTime - this.windows.good) {
          return this.#completeLongNote(note, time, "hold-complete");
        }
        note.holdBroken = true;
        return this.#recordJudge(note, Judge.MISS, note.headDelta, time, "hold-released-early");
      }
      if (note.type === NoteType.SLIDE && (note.lane === lane || note.endLane === lane)) {
        if (time >= note.endTime - this.windows.good && note.slideProgress >= 0.8) {
          return this.#completeLongNote(note, time, "slide-complete");
        }
        if (time >= note.endTime - this.windows.good) {
          return this.#recordJudge(note, Judge.GOOD, note.headDelta, time, "slide-partial");
        }
        note.holdBroken = true;
        return this.#recordJudge(note, Judge.MISS, note.headDelta, time, "slide-released-early");
      }
    }
    return null;
  }
  flick(lane, direction, rawTime) {
    const time = this.songTime(rawTime);
    this.inputLog.push({ kind: "flick", lane, direction, time: rawTime });
    this.update(time);
    const note = this.#findCandidate(lane, time, [NoteType.FLICK]);
    if (!note) {
      this.ghostTaps += 1;
      return null;
    }
    const delta = time - note.time;
    if (note.direction !== direction) {
      return this.#recordJudge(note, Judge.GOOD, delta, time, "flick-wrong-direction");
    }
    const judge = judgeForDelta(delta, this.windows);
    return this.#recordJudge(note, judge, delta, time, "flick");
  }
  slideMove(lane, rawTime) {
    const time = this.songTime(rawTime);
    this.inputLog.push({ kind: "slide", lane, time: rawTime });
    let moved = null;
    for (const note of this.notes) {
      if (note.state !== "holding" || note.type !== NoteType.SLIDE) continue;
      const span = Math.max(1, Math.abs(note.endLane - note.lane));
      const travelled = Math.abs(lane - note.lane);
      const towardEnd = Math.sign(note.endLane - note.lane) === Math.sign(lane - note.lane) || lane === note.lane;
      if (towardEnd) {
        note.slideProgress = Math.max(note.slideProgress, clamp(travelled / span, 0, 1));
        moved = { noteId: note.id, progress: note.slideProgress };
      }
    }
    return moved;
  }
  #completeLongNote(note, time, reason) {
    const judge = note.headJudge ?? Judge.GOOD;
    return this.#recordJudge(note, judge, note.headDelta, time, reason);
  }
  update(rawTime) {
    if (this.phase === GamePhase.PAUSED || this.phase === GamePhase.FAILED) return [];
    const time = rawTime;
    this.currentTime = Math.max(this.currentTime, time);
    const events = [];
    for (const note of this.notes) {
      if (note.state === "pending" && time > note.time + this.windows.good) {
        events.push(this.#recordJudge(note, Judge.MISS, null, time, "timeout"));
      } else if (note.state === "holding") {
        while (note.nextTickAt <= Math.min(time, note.endTime)) {
          note.holdTicks += 1;
          this.score += Math.round(10 * this.feverMultiplier());
          note.nextTickAt += 0.25;
        }
        if (note.type === NoteType.SLIDE) {
          const elapsed = clamp((time - note.time) / Math.max(0.001, note.endTime - note.time), 0, 1);
          if (this.heldLanes.has(note.endLane)) note.slideProgress = Math.max(note.slideProgress, elapsed);
        }
        if (time >= note.endTime + this.windows.good) {
          if (note.type === NoteType.SLIDE && note.slideProgress < 0.5) {
            events.push(this.#recordJudge(note, Judge.MISS, note.headDelta, time, "slide-not-followed"));
          } else {
            events.push(this.#completeLongNote(note, time, "long-auto-complete"));
          }
        }
      }
    }
    if (this.feverActive) {
      this.fever = Math.max(0, this.fever - 0.5);
      if (this.fever === 0) this.feverActive = false;
    }
    const lastEnd = this.notes.length ? Math.max(...this.notes.map((note) => note.endTime)) : 0;
    if (this.judgedCount === this.totalNotes && time >= lastEnd) {
      if (this.phase !== GamePhase.FINISHED) {
        this.phase = GamePhase.FINISHED;
        this.emit("finish", this.results());
      }
    }
    return events;
  }
  finish(atTime = Infinity) {
    const end = atTime === Infinity ? (this.notes.length ? Math.max(...this.notes.map((n) => n.endTime)) + 1 : 0) : atTime;
    this.update(end);
    for (const note of this.notes) {
      if (note.state === "pending") this.#recordJudge(note, Judge.MISS, null, end, "finish-timeout");
      if (note.state === "holding") this.#completeLongNote(note, end, "finish-hold");
    }
    this.phase = this.health <= 0 && this.failOnEmptyHealth ? GamePhase.FAILED : GamePhase.FINISHED;
    return this.results();
  }
  visibleNotes(time, approachSeconds = 2) {
    return this.notes.filter((note) => {
      if (note.state === "hit" || note.state === "missed") return time - note.time < 0.25;
      return note.time - time <= approachSeconds && note.endTime >= time - 0.25;
    });
  }
  results() {
    const accuracy = this.accuracy;
    const grade = gradeForAccuracy(accuracy, this.fullCombo, this.allPerfect);
    const maxScore = this.totalNotes * 300;
    return {
      chartId: this.chart.id,
      title: this.chart.title,
      score: this.score,
      maxBaseScore: maxScore,
      scoreRatio: maxScore ? this.score / maxScore : 0,
      combo: this.combo,
      maxCombo: this.maxCombo,
      counts: { ...this.counts },
      judged: this.judgedCount,
      totalNotes: this.totalNotes,
      accuracy,
      grade,
      fullCombo: this.fullCombo,
      allPerfect: this.allPerfect,
      health: this.health,
      feverActivations: this.feverActivations,
      ghostTaps: this.ghostTaps,
      timing: timingStats(this.deltas),
      laneStats: this.laneStats.map((lane) => ({
        hits: lane.hits,
        misses: lane.misses,
        meanDelta: lane.deltas.length ? lane.deltas.reduce((a, b) => a + b, 0) / lane.deltas.length : 0,
      })),
      cleared: this.health > 0 && accuracy >= 0.7,
      phase: this.phase,
    };
  }
  stateHash() {
    return hashValue({
      chartId: this.chart.id,
      score: this.score,
      counts: this.counts,
      maxCombo: this.maxCombo,
      judgments: this.judgmentLog.map((entry) => [entry.noteId, entry.judge, entry.reason]),
    });
  }
  snapshot(time = this.currentTime) {
    return {
      phase: this.phase,
      time,
      score: this.score,
      combo: this.combo,
      maxCombo: this.maxCombo,
      health: this.health,
      fever: this.fever,
      feverActive: this.feverActive,
      accuracy: this.accuracy,
      counts: { ...this.counts },
      lastJudge: this.lastJudge,
      lastJudgeAge: time - this.lastJudgeAt,
      heldLanes: [...this.heldLanes],
      visible: this.visibleNotes(time),
    };
  }
}
export function createGame(chart, options) {
  return new RhythmGame(chart, options);
}
export function applyInput(game, input) {
  if (input.kind === "down") return game.inputDown(input.lane, input.time);
  if (input.kind === "up") return game.inputUp(input.lane, input.time);
  if (input.kind === "flick") return game.flick(input.lane, input.direction, input.time);
  if (input.kind === "slide") return game.slideMove(input.lane, input.time);
  throw new TypeError(`unknown input kind ${input.kind}`);
}
export function playInputs(chart, inputs, options = {}) {
  const game = new RhythmGame(chart, options);
  game.start(0);
  const sorted = [...inputs].sort((a, b) => a.time - b.time);
  for (const input of sorted) {
    game.update(input.time);
    applyInput(game, input);
  }
  const results = game.finish();
  return { game, results, hash: game.stateHash() };
}
export function perfectInputsForChart(chart) {
  const inputs = [];
  for (const note of chart.notes) {
    const time = chart.bpmMap.beatToTime(note.beat);
    const endTime = chart.bpmMap.beatToTime(noteEndBeat(note));
    if (note.type === NoteType.TAP) {
      inputs.push({ kind: "down", lane: note.lane, time });
      inputs.push({ kind: "up", lane: note.lane, time: time + 0.05 });
    } else if (note.type === NoteType.FLICK) {
      inputs.push({ kind: "flick", lane: note.lane, direction: note.direction, time });
    } else if (note.type === NoteType.HOLD) {
      inputs.push({ kind: "down", lane: note.lane, time });
      inputs.push({ kind: "up", lane: note.lane, time: endTime });
    } else if (note.type === NoteType.SLIDE) {
      inputs.push({ kind: "down", lane: note.lane, time });
      inputs.push({ kind: "slide", lane: note.endLane, time: (time + endTime) / 2 });
      inputs.push({ kind: "up", lane: note.endLane, time: endTime });
    }
  }
  return inputs.sort((a, b) => a.time - b.time);
}
export function scoreCeiling(chart, options = {}) {
  const { results } = playInputs(chart, perfectInputsForChart(chart), options);
  return results.score;
}
export function judgeDistribution(results) {
  const total = Math.max(1, results.judged);
  return {
    perfect: results.counts.perfect / total,
    great: results.counts.great / total,
    good: results.counts.good / total,
    miss: results.counts.miss / total,
  };
}
export function weightedAccuracyOfLog(log) {
  if (log.length === 0) return 1;
  let total = 0;
  for (const entry of log) total += judgeAccuracyWeight(entry.judge);
  return total / log.length;
}
