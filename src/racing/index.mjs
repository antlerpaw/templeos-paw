export * from "./rng.mjs";
export * from "./vec.mjs";
export * from "./spline.mjs";
export * from "./track.mjs";
export * from "./physics.mjs";
export * from "./items.mjs";
export * from "./ai.mjs";
export * from "./particles.mjs";
export * from "./ghost.mjs";
export * from "./race.mjs";
export * from "./championship.mjs";
export * from "./render.mjs";
export * from "./save.mjs";
import { createRace, stepRace, simulateBotRace, buildResults } from "./race.mjs";
import { createCamera, updateCamera, buildRenderCommands, applyRenderCommands } from "./render.mjs";
import { TRACK_PRESETS, trackSummary, generateTrack } from "./track.mjs";
import { CUPS } from "./championship.mjs";
export const RACING_VERSION = "1.0.0";
export const RACING_TITLE = "Sata Andagi Cloud Kart";
export function listTracks() {
  return TRACK_PRESETS.map((preset) => {
    const track = generateTrack({ presetId: preset.id, seed: preset.id });
    return { ...preset, summary: trackSummary(track) };
  });
}
export function listCups() {
  return Object.values(CUPS).map((cup) => ({ ...cup, tracks: cup.tracks.slice() }));
}
export class KartGame {
  constructor(options = {}) {
    this.options = options;
    this.race = createRace({
      presetId: options.presetId || "sata-andagi-loop",
      seed: options.seed ?? "osaka-race",
      laps: options.laps ?? 3,
      difficulty: options.difficulty || "normal",
      racerCount: options.racerCount ?? 8,
      humanIndex: options.humanIndex ?? 0,
      itemsEnabled: options.itemsEnabled ?? true,
      ghost: options.ghost || null,
    });
    this.camera = createCamera({
      width: options.width ?? 960,
      height: options.height ?? 540,
      followKartId: this.race.playerKartId,
    });
    const player = this.race.karts.find((k) => k.id === this.race.playerKartId);
    if (player) { this.camera.x = player.x; this.camera.y = player.y; }
    this.input = { steer: 0, throttle: 0, brake: 0, drift: false, useItem: false };
    this.keys = new Set();
  }
  setInput(input) {
    this.input = { ...this.input, ...input };
    return this.input;
  }
  keyDown(code) {
    this.keys.add(code);
    this.syncKeysToInput();
  }
  keyUp(code) {
    this.keys.delete(code);
    this.syncKeysToInput();
  }
  syncKeysToInput() {
    const k = this.keys;
    this.input = {
      steer: (k.has("ArrowRight") || k.has("KeyD") ? 1 : 0) - (k.has("ArrowLeft") || k.has("KeyA") ? 1 : 0),
      throttle: k.has("ArrowUp") || k.has("KeyW") ? 1 : 0,
      brake: k.has("ArrowDown") || k.has("KeyS") ? 1 : 0,
      drift: k.has("ShiftLeft") || k.has("ShiftRight") || k.has("KeyK"),
      useItem: k.has("Space") || k.has("KeyJ"),
      lookBack: k.has("KeyL"),
    };
    return this.input;
  }
  update(elapsedSeconds) {
    const steps = Math.max(1, Math.round(elapsedSeconds / this.race.fixedDt));
    const dt = elapsedSeconds / steps;
    for (let i = 0; i < steps; i++) {
      stepRace(this.race, { [this.race.playerKartId]: this.input }, dt);
      if (this.input.useItem) this.input = { ...this.input, useItem: false };
    }
    updateCamera(this.camera, this.race, elapsedSeconds);
    return this.race;
  }
  renderCommands() {
    return buildRenderCommands(this.race, this.camera);
  }
  draw(ctx) {
    return applyRenderCommands(ctx, this.renderCommands());
  }
  results() {
    return buildResults(this.race);
  }
  get finished() {
    return this.race.phase === "finished";
  }
}
export function quickBotRaceSummary(options = {}) {
  const sim = simulateBotRace(options);
  return {
    track: sim.track,
    duration: sim.duration,
    allFinished: sim.allFinished,
    winner: sim.winner ? sim.winner.name : null,
    results: sim.results.map((r) => `${r.position}. ${r.name} ${r.finishTimeText}`),
    stats: sim.stats,
  };
}
