import { argmax, topK } from "./rng.mjs";

export function accuracyScore(yTrue, yPred) {
  if (yTrue.length !== yPred.length || !yTrue.length) throw new RangeError("length mismatch");
  let correct = 0;
  for (let i = 0; i < yTrue.length; i++) if (yTrue[i] === yPred[i]) correct++;
  return correct / yTrue.length;
}
export function confusionMatrix(yTrue, yPred, numClasses) {
  const matrix = Array.from({ length: numClasses }, () => new Array(numClasses).fill(0));
  for (let i = 0; i < yTrue.length; i++) matrix[yTrue[i]][yPred[i]]++;
  return matrix;
}
export function perClassMetrics(matrix) {
  const numClasses = matrix.length;
  const result = [];
  for (let c = 0; c < numClasses; c++) {
    const tp = matrix[c][c];
    let fp = 0;
    let fn = 0;
    let support = 0;
    for (let i = 0; i < numClasses; i++) {
      if (i !== c) fp += matrix[i][c];
      if (i !== c) fn += matrix[c][i];
      support += matrix[c][i];
    }
    const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    result.push({ class: c, precision, recall, f1, support, tp, fp, fn });
  }
  return result;
}
export function macroF1(matrix) {
  const per = perClassMetrics(matrix);
  return per.reduce((s, m) => s + m.f1, 0) / per.length;
}
export function weightedF1(matrix) {
  const per = perClassMetrics(matrix);
  const total = per.reduce((s, m) => s + m.support, 0);
  return total ? per.reduce((s, m) => s + m.f1 * m.support, 0) / total : 0;
}
export function classificationReport(yTrue, yPred, numClasses, classNames = null) {
  const matrix = confusionMatrix(yTrue, yPred, numClasses);
  const per = perClassMetrics(matrix);
  const lines = [];
  lines.push("class        precision  recall     f1         support");
  for (const m of per) {
    const name = classNames ? classNames[m.class] : String(m.class);
    lines.push(
      `${name.padEnd(12)} ${m.precision.toFixed(4).padStart(9)}  ${m.recall.toFixed(4).padStart(9)}  ` +
        `${m.f1.toFixed(4).padStart(9)}  ${String(m.support).padStart(7)}`,
    );
  }
  lines.push(`accuracy: ${accuracyScore(yTrue, yPred).toFixed(4)}  macroF1: ${macroF1(matrix).toFixed(4)}`);
  return lines.join("\n");
}
export function formatConfusionMatrix(matrix, classNames = null) {
  const lines = [];
  const header = classNames || matrix.map((_, i) => String(i));
  lines.push("true\\pred  " + header.map((h) => String(h).slice(0, 6).padStart(6)).join(" "));
  matrix.forEach((row, i) => {
    lines.push(
      String(header[i]).slice(0, 10).padEnd(10) + " " + row.map((v) => String(v).padStart(6)).join(" "),
    );
  });
  return lines.join("\n");
}
export function topKAccuracy(probabilities, yTrue, k = 3) {
  if (!probabilities.length) throw new RangeError("empty");
  let correct = 0;
  for (let i = 0; i < yTrue.length; i++) {
    const top = topK(probabilities[i], k).map((t) => t.index);
    if (top.includes(yTrue[i])) correct++;
  }
  return correct / yTrue.length;
}
export function logLoss(probabilities, yTrue, eps = 1e-15) {
  let s = 0;
  for (let i = 0; i < yTrue.length; i++) {
    s -= Math.log(Math.max(eps, Math.min(1 - eps, probabilities[i][yTrue[i]])));
  }
  return s / yTrue.length;
}
export function brierScore(probabilities, yTrue) {
  let s = 0;
  for (let i = 0; i < yTrue.length; i++) {
    for (let c = 0; c < probabilities[i].length; c++) {
      const target = c === yTrue[i] ? 1 : 0;
      s += (probabilities[i][c] - target) ** 2;
    }
  }
  return s / yTrue.length;
}
export function expectedCalibrationError(probabilities, yTrue, numBins = 10) {
  const bins = Array.from({ length: numBins }, () => ({ count: 0, correct: 0, confSum: 0 }));
  for (let i = 0; i < yTrue.length; i++) {
    const pred = argmax(probabilities[i]);
    const conf = probabilities[i][pred];
    const binIdx = Math.min(numBins - 1, Math.floor(conf * numBins));
    bins[binIdx].count++;
    bins[binIdx].confSum += conf;
    if (pred === yTrue[i]) bins[binIdx].correct++;
  }
  let ece = 0;
  for (const bin of bins) {
    if (!bin.count) continue;
    const acc = bin.correct / bin.count;
    const conf = bin.confSum / bin.count;
    ece += (bin.count / yTrue.length) * Math.abs(acc - conf);
  }
  return ece;
}
export function rocAuc(scores, yTrue) {
  const positives = [];
  const negatives = [];
  for (let i = 0; i < yTrue.length; i++) {
    if (yTrue[i] === 1) positives.push(scores[i]);
    else negatives.push(scores[i]);
  }
  if (!positives.length || !negatives.length) throw new RangeError("need both classes");
  let wins = 0;
  for (const p of positives) {
    for (const n of negatives) {
      if (p > n) wins += 1;
      else if (p === n) wins += 0.5;
    }
  }
  return wins / (positives.length * negatives.length);
}
export function evaluateModel(model, data, opts = {}) {
  const yTrue = data.map((d) => d.label);
  const probabilities = data.map((d) => model.predictProba(d));
  const yPred = probabilities.map((p) => argmax(p));
  const numClasses = opts.numClasses ?? probabilities[0].length;
  const matrix = confusionMatrix(yTrue, yPred, numClasses);
  return {
    accuracy: accuracyScore(yTrue, yPred),
    top3Accuracy: topKAccuracy(probabilities, yTrue, Math.min(3, numClasses)),
    logLoss: logLoss(probabilities, yTrue),
    brier: brierScore(probabilities, yTrue),
    ece: expectedCalibrationError(probabilities, yTrue),
    confusion: matrix,
    perClass: perClassMetrics(matrix),
    macroF1: macroF1(matrix),
    yTrue,
    yPred,
    probabilities,
  };
}
export class RunningAverage {
  constructor() {
    this.sum = 0;
    this.count = 0;
  }
  update(value, n = 1) {
    this.sum += value * n;
    this.count += n;
  }
  get avg() {
    return this.count ? this.sum / this.count : 0;
  }
  reset() {
    this.sum = 0;
    this.count = 0;
  }
}
export class MetricHistory {
  constructor() {
    this.records = [];
  }
  log(record) {
    this.records.push({ ...record });
  }
  series(key) {
    return this.records.map((r) => r[key]);
  }
  best(key, mode = "max") {
    if (!this.records.length) return null;
    let bestRecord = this.records[0];
    for (const r of this.records) {
      if (mode === "max" ? r[key] > bestRecord[key] : r[key] < bestRecord[key]) bestRecord = r;
    }
    return bestRecord;
  }
  last() {
    return this.records[this.records.length - 1] || null;
  }
  toCSV() {
    if (!this.records.length) return "";
    const keys = Object.keys(this.records[0]);
    const lines = [keys.join(",")];
    for (const r of this.records) lines.push(keys.map((k) => r[k]).join(","));
    return lines.join("\n");
  }
}
