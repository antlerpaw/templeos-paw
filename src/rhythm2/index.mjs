export * from "./util.mjs";
export * from "./timing.mjs";
export * from "./chart.mjs";
export * from "./engine.mjs";
export * from "./audio.mjs";
export * from "./replay.mjs";
export * from "./bot.mjs";
export * from "./campaign.mjs";
export * from "./render.mjs";
export * from "./simulate.mjs";
import { generatePatternChart } from "./chart.mjs";
import { RhythmGame } from "./engine.mjs";
import { PlayerProgress, chartForStage } from "./campaign.mjs";
import { buildRenderCommands } from "./render.mjs";

export const RHYTHM2_VERSION = "1.0.0";
export const RHYTHM2_NAME = "Chmurkowy Rytm: sata andagi i pieczatki";
export function createRhythm2(options = {}) {
  const chart = options.chart ?? (options.stageId ? chartForStage(options.stageId) : generatePatternChart(options.chartOptions ?? {}));
  const game = new RhythmGame(chart, options.gameOptions ?? {});
  const progress = options.progress ?? new PlayerProgress(options.player ?? {});
  return {
    version: RHYTHM2_VERSION,
    name: RHYTHM2_NAME,
    chart,
    game,
    progress,
    start(atTime = 0) {
      return game.start(atTime);
    },
    render(time, renderOptions = {}) {
      return buildRenderCommands(game, time, renderOptions);
    },
    results() {
      return game.results();
    },
  };
}
export default createRhythm2;
