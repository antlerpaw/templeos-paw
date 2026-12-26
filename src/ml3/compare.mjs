import { SeededRNG } from "./rng.mjs";
import { NoiseSchedule } from "./schedule.mjs";
import { Diffusion } from "./diffusion.mjs";
import { evaluateSamples, fidLike, rowsFromFlat, sampleStats } from "./metrics.mjs";
export function compareSchedules(configs = null) {
  const effective = configs ?? [
    { type: "linear", T: 100 },
    { type: "cosine", T: 100 },
    { type: "scaled_linear", T: 100 },
    { type: "quadratic", T: 100 },
    { type: "sigmoid", T: 100 },
  ];
  return effective.map((config) => {
    const schedule = new NoiseSchedule(config);
    const summary = schedule.summary();
    return {
      name: `${config.type}-T${schedule.T}`,
      type: config.type,
      T: schedule.T,
      betaMin: summary.betaMin,
      betaMax: summary.betaMax,
      alphabarFirst: summary.alphabarFirst,
      alphabarQuarter: schedule.alphabarAtFraction(0.25),
      alphabarMid: summary.alphabarMid,
      alphabarThreeQuarter: schedule.alphabarAtFraction(0.75),
      alphabarLast: summary.alphabarLast,
      snrFirst: summary.snrFirst,
      snrMid: summary.snrMid,
      snrLast: summary.snrLast,
      logSnrRange: summary.logSnrFirst - summary.logSnrLast,
    };
  });
}
export function compareSamplers(model, schedule, options = {}) {
  const diffusion = new Diffusion(schedule);
  const batchSize = options.batchSize ?? 16;
  const dim = options.dim ?? model.inputDim;
  const seed = options.seed ?? 5;
  const variants = options.variants ?? [
    { name: "ddpm", method: "ddpm" },
    { name: "ddim-eta0", method: "ddim", steps: 20, eta: 0 },
    { name: "ddim-eta0.5", method: "ddim", steps: 20, eta: 0.5 },
    { name: "ddim-eta1", method: "ddim", steps: 20, eta: 1 },
    { name: "ddim-5steps", method: "ddim", steps: 5, eta: 0 },
    { name: "ddim-50steps", method: "ddim", steps: 50, eta: 0 },
  ];
  const rows = [];
  for (const variant of variants) {
    const started = performance.now();
    const samples = diffusion.sample(model, {
      ...variant,
      batchSize,
      dim,
      labels: options.labels,
      guidanceScale: options.guidanceScale,
      rng: new SeededRNG(seed),
    });
    const elapsedMs = performance.now() - started;
    const stats = sampleStats(samples, batchSize, dim);
    const row = {
      name: variant.name,
      method: variant.method,
      steps: variant.method === "ddpm" ? schedule.T : variant.steps,
      eta: variant.eta ?? null,
      elapsedMs,
      meanMagnitude: stats.meanMagnitude,
      std: stats.std,
      min: stats.min,
      max: stats.max,
      diversity: stats.diversity,
    };
    if (options.realData) {
      row.fidLike = fidLike(
        options.realData,
        samples,
        options.realBatchSize,
        batchSize,
        dim,
      );
      const evaluation = evaluateSamples(
        options.realData,
        samples,
        options.realBatchSize,
        batchSize,
        dim,
      );
      row.mmd = evaluation.mmd;
      row.precision = evaluation.precision;
      row.recall = evaluation.recall;
    }
    rows.push(row);
  }
  return rows;
}
export function compareGuidanceScales(model, schedule, options = {}) {
  const scales = options.scales ?? [0, 1, 2, 4, 7.5];
  const diffusion = new Diffusion(schedule);
  const batchSize = options.batchSize ?? 16;
  const dim = options.dim ?? model.inputDim;
  return scales.map((guidanceScale) => {
    const samples = diffusion.sampleDDIM(model, {
      batchSize,
      dim,
      steps: options.steps ?? 20,
      eta: 0,
      labels: options.labels ?? 0,
      guidanceScale,
      rng: new SeededRNG(options.seed ?? 9),
    });
    const stats = sampleStats(samples, batchSize, dim);
    return {
      guidanceScale,
      meanMagnitude: stats.meanMagnitude,
      std: stats.std,
      diversity: stats.diversity,
      min: stats.min,
      max: stats.max,
    };
  });
}
export function compareEta(model, schedule, options = {}) {
  const etas = options.etas ?? [0, 0.25, 0.5, 0.75, 1];
  const diffusion = new Diffusion(schedule);
  const batchSize = options.batchSize ?? 16;
  const dim = options.dim ?? model.inputDim;
  return etas.map((eta) => {
    const samples = diffusion.sampleDDIM(model, {
      batchSize,
      dim,
      steps: options.steps ?? 20,
      eta,
      labels: options.labels,
      guidanceScale: options.guidanceScale,
      rng: new SeededRNG(options.seed ?? 13),
    });
    const stats = sampleStats(samples, batchSize, dim);
    return {
      eta,
      std: stats.std,
      diversity: stats.diversity,
      meanMagnitude: stats.meanMagnitude,
    };
  });
}
export function compareImg2ImgStrengths(model, schedule, init, options = {}) {
  const strengths = options.strengths ?? [0, 0.2, 0.5, 0.8, 1];
  const diffusion = new Diffusion(schedule);
  const batchSize = options.batchSize ?? 1;
  const dim = options.dim ?? model.inputDim;
  return strengths.map((strength) => {
    const samples = diffusion.img2img(model, {
      init,
      batchSize,
      dim,
      strength,
      steps: options.steps ?? 20,
      labels: options.labels,
      guidanceScale: options.guidanceScale,
      rng: new SeededRNG(options.seed ?? 17),
    });
    let distance = 0;
    for (let i = 0; i < init.length; i++) {
      distance += (samples[i] - init[i]) ** 2;
    }
    distance = Math.sqrt(distance / init.length);
    const stats = sampleStats(samples, batchSize, dim);
    return { strength, rmseFromInit: distance, std: stats.std, diversity: stats.diversity };
  });
}
export function rankRows(rows, key, ascending = true) {
  return [...rows].sort((a, b) => {
    const diff = (a[key] ?? Infinity) - (b[key] ?? Infinity);
    return ascending ? diff : -diff;
  });
}
export function formatComparisonTable(rows, columns = null) {
  if (rows.length === 0) {
    return "(no rows)";
  }
  const cols = columns ?? Object.keys(rows[0]);
  const formatValue = (value) => {
    if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        return String(value);
      }
      return Math.abs(value) >= 1000 || (Math.abs(value) < 0.001 && value !== 0)
        ? value.toExponential(3)
        : value.toFixed(4);
    }
    return String(value ?? "");
  };
  const widths = cols.map((col) => {
    let width = col.length;
    for (const row of rows) {
      width = Math.max(width, formatValue(row[col]).length);
    }
    return width;
  });
  const header = cols.map((col, i) => col.padEnd(widths[i])).join(" | ");
  const separator = widths.map((width) => "-".repeat(width)).join("-+-");
  const lines = rows.map((row) =>
    cols.map((col, i) => formatValue(row[col]).padEnd(widths[i])).join(" | "),
  );
  return [header, separator, ...lines].join("\n");
}
export function samplerRowsToReport(rows) {
  const ranked = rankRows(rows.filter((row) => row.fidLike !== undefined), "fidLike");
  return {
    rows,
    bestByFid: ranked.length > 0 ? ranked[0].name : null,
    fastest: rankRows(rows, "elapsedMs")[0]?.name ?? null,
    mostDiverse: rankRows(rows, "diversity", false)[0]?.name ?? null,
    table: formatComparisonTable(rows),
  };
}
export function scheduleRowsToReport(rows) {
  return {
    rows,
    slowestDecay: rankRows(rows, "alphabarLast", false)[0]?.name ?? null,
    fastestDecay: rankRows(rows, "alphabarLast")[0]?.name ?? null,
    widestLogSnrRange: rankRows(rows, "logSnrRange", false)[0]?.name ?? null,
    table: formatComparisonTable(rows),
  };
}
export function sampleBatchDistance(samplesA, samplesB, batchSize, dim) {
  const rowsA = rowsFromFlat(samplesA, batchSize, dim);
  const rowsB = rowsFromFlat(samplesB, batchSize, dim);
  let total = 0;
  for (let i = 0; i < batchSize; i++) {
    let rowTotal = 0;
    for (let j = 0; j < dim; j++) {
      rowTotal += (rowsA[i][j] - rowsB[i][j]) ** 2;
    }
    total += Math.sqrt(rowTotal);
  }
  return total / batchSize;
}
