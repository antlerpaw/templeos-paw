function checkPair(yTrue, yPred, label) {
  if (yTrue.length !== yPred.length) throw new RangeError(`${label}: length mismatch`);
  if (yTrue.length === 0) throw new RangeError(`${label}: empty input`);
}
export function accuracyScore(yTrue, yPred) {
  checkPair(yTrue, yPred, "accuracyScore");
  let correct = 0;
  for (let i = 0; i < yTrue.length; i++) if (yTrue[i] === yPred[i]) correct += 1;
  return correct / yTrue.length;
}
export function confusionMatrix(yTrue, yPred, labels = null) {
  checkPair(yTrue, yPred, "confusionMatrix");
  const classes = labels ?? [...new Set([...yTrue, ...yPred])].sort((a, b) => a - b);
  const index = new Map(classes.map((label, i) => [label, i]));
  const matrix = classes.map(() => new Array(classes.length).fill(0));
  for (let i = 0; i < yTrue.length; i++) {
    matrix[index.get(yTrue[i])][index.get(yPred[i])] += 1;
  }
  return { labels: classes, matrix };
}
export function precisionRecallF1(yTrue, yPred, options = {}) {
  const { labels, matrix } = confusionMatrix(yTrue, yPred, options.labels ?? null);
  const average = options.average ?? "macro";
  const perClass = labels.map((label, i) => {
    const tp = matrix[i][i];
    let fp = 0;
    let fn = 0;
    for (let j = 0; j < labels.length; j++) {
      if (j !== i) fp += matrix[j][i];
      if (j !== i) fn += matrix[i][j];
    }
    const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
    const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
    const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
    const support = matrix[i].reduce((a, b) => a + b, 0);
    return { label, precision, recall, f1, support, tp, fp, fn };
  });
  const combine = (key) => {
    if (average === "macro") return perClass.reduce((s, c) => s + c[key], 0) / perClass.length;
    if (average === "weighted") {
      const totalSupport = perClass.reduce((s, c) => s + c.support, 0);
      return perClass.reduce((s, c) => s + c[key] * c.support, 0) / totalSupport;
    }
    if (average === "micro") {
      const tp = perClass.reduce((s, c) => s + c.tp, 0);
      const fp = perClass.reduce((s, c) => s + c.fp, 0);
      const fn = perClass.reduce((s, c) => s + c.fn, 0);
      if (key === "precision") return tp / (tp + fp);
      if (key === "recall") return tp / (tp + fn);
      const p = tp / (tp + fp);
      const r = tp / (tp + fn);
      return (2 * p * r) / (p + r);
    }
    throw new RangeError(`unknown average ${average}`);
  };
  return {
    precision: combine("precision"),
    recall: combine("recall"),
    f1: combine("f1"),
    perClass,
    accuracy: accuracyScore(yTrue, yPred),
  };
}
export function binaryCounts(yTrue, yPred, positiveLabel = 1) {
  checkPair(yTrue, yPred, "binaryCounts");
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (let i = 0; i < yTrue.length; i++) {
    const actual = yTrue[i] === positiveLabel;
    const predicted = yPred[i] === positiveLabel;
    if (actual && predicted) tp += 1;
    else if (!actual && predicted) fp += 1;
    else if (!actual && !predicted) tn += 1;
    else fn += 1;
  }
  return { tp, fp, tn, fn };
}
export function rocCurve(yTrue, scores, positiveLabel = 1) {
  checkPair(yTrue, scores, "rocCurve");
  const thresholds = [...new Set(scores)].sort((a, b) => b - a);
  const positives = yTrue.filter((v) => v === positiveLabel).length;
  const negatives = yTrue.length - positives;
  if (positives === 0 || negatives === 0) throw new RangeError("ROC needs both classes");
  const points = [{ threshold: Infinity, tpr: 0, fpr: 0 }];
  for (const threshold of thresholds) {
    let tp = 0;
    let fp = 0;
    for (let i = 0; i < yTrue.length; i++) {
      if (scores[i] >= threshold) {
        if (yTrue[i] === positiveLabel) tp += 1;
        else fp += 1;
      }
    }
    points.push({ threshold, tpr: tp / positives, fpr: fp / negatives });
  }
  if (points[points.length - 1].fpr < 1) points.push({ threshold: -Infinity, tpr: 1, fpr: 1 });
  return points;
}
export function rocAuc(yTrue, scores, positiveLabel = 1) {
  checkPair(yTrue, scores, "rocAuc");
  const paired = yTrue.map((label, i) => ({ label, score: scores[i] }));
  paired.sort((a, b) => a.score - b.score);
  const ranks = new Array(paired.length);
  let i = 0;
  while (i < paired.length) {
    let j = i;
    while (j + 1 < paired.length && paired[j + 1].score === paired[i].score) j += 1;
    const averageRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[k] = averageRank;
    i = j + 1;
  }
  let rankSumPositive = 0;
  let positives = 0;
  paired.forEach((item, index) => {
    if (item.label === positiveLabel) {
      rankSumPositive += ranks[index];
      positives += 1;
    }
  });
  const negatives = paired.length - positives;
  if (positives === 0 || negatives === 0) throw new RangeError("AUC needs both classes");
  return (rankSumPositive - (positives * (positives + 1)) / 2) / (positives * negatives);
}
export function precisionRecallCurve(yTrue, scores, positiveLabel = 1) {
  checkPair(yTrue, scores, "precisionRecallCurve");
  const thresholds = [...new Set(scores)].sort((a, b) => b - a);
  const positives = yTrue.filter((v) => v === positiveLabel).length;
  const points = [];
  for (const threshold of thresholds) {
    let tp = 0;
    let fp = 0;
    for (let i = 0; i < yTrue.length; i++) {
      if (scores[i] >= threshold) {
        if (yTrue[i] === positiveLabel) tp += 1;
        else fp += 1;
      }
    }
    points.push({
      threshold,
      precision: tp + fp === 0 ? 1 : tp / (tp + fp),
      recall: positives === 0 ? 0 : tp / positives,
    });
  }
  return points;
}
export function averagePrecision(yTrue, scores, positiveLabel = 1) {
  const points = precisionRecallCurve(yTrue, scores, positiveLabel);
  let area = 0;
  let previousRecall = 0;
  for (const point of points) {
    area += point.precision * (point.recall - previousRecall);
    previousRecall = point.recall;
  }
  return area;
}
export function logLoss(yTrue, probabilities, options = {}) {
  const eps = options.eps ?? 1e-15;
  if (Array.isArray(probabilities[0])) {
    if (yTrue.length !== probabilities.length) throw new RangeError("length mismatch");
    let total = 0;
    for (let i = 0; i < yTrue.length; i++) {
      const p = Math.min(1 - eps, Math.max(eps, probabilities[i][yTrue[i]]));
      total -= Math.log(p);
    }
    return total / yTrue.length;
  }
  checkPair(yTrue, probabilities, "logLoss");
  let total = 0;
  for (let i = 0; i < yTrue.length; i++) {
    const p = Math.min(1 - eps, Math.max(eps, probabilities[i]));
    total -= yTrue[i] === 1 ? Math.log(p) : Math.log(1 - p);
  }
  return total / yTrue.length;
}
export function brierScore(yTrue, probabilities) {
  checkPair(yTrue, probabilities, "brierScore");
  let total = 0;
  for (let i = 0; i < yTrue.length; i++) total += (probabilities[i] - yTrue[i]) ** 2;
  return total / yTrue.length;
}
export function meanSquaredError(yTrue, yPred) {
  checkPair(yTrue, yPred, "meanSquaredError");
  let total = 0;
  for (let i = 0; i < yTrue.length; i++) total += (yTrue[i] - yPred[i]) ** 2;
  return total / yTrue.length;
}
export function rootMeanSquaredError(yTrue, yPred) {
  return Math.sqrt(meanSquaredError(yTrue, yPred));
}
export function meanAbsoluteError(yTrue, yPred) {
  checkPair(yTrue, yPred, "meanAbsoluteError");
  let total = 0;
  for (let i = 0; i < yTrue.length; i++) total += Math.abs(yTrue[i] - yPred[i]);
  return total / yTrue.length;
}
export function meanAbsolutePercentageError(yTrue, yPred) {
  checkPair(yTrue, yPred, "meanAbsolutePercentageError");
  let total = 0;
  let count = 0;
  for (let i = 0; i < yTrue.length; i++) {
    if (yTrue[i] === 0) continue;
    total += Math.abs((yTrue[i] - yPred[i]) / yTrue[i]);
    count += 1;
  }
  return count === 0 ? 0 : total / count;
}
export function r2Score(yTrue, yPred) {
  checkPair(yTrue, yPred, "r2Score");
  const mean = yTrue.reduce((a, b) => a + b, 0) / yTrue.length;
  let residual = 0;
  let total = 0;
  for (let i = 0; i < yTrue.length; i++) {
    residual += (yTrue[i] - yPred[i]) ** 2;
    total += (yTrue[i] - mean) ** 2;
  }
  if (total === 0) return residual === 0 ? 1 : 0;
  return 1 - residual / total;
}
export function explainedVariance(yTrue, yPred) {
  checkPair(yTrue, yPred, "explainedVariance");
  const errors = yTrue.map((v, i) => v - yPred[i]);
  const meanError = errors.reduce((a, b) => a + b, 0) / errors.length;
  const meanTrue = yTrue.reduce((a, b) => a + b, 0) / yTrue.length;
  let errorVariance = 0;
  let trueVariance = 0;
  for (let i = 0; i < yTrue.length; i++) {
    errorVariance += (errors[i] - meanError) ** 2;
    trueVariance += (yTrue[i] - meanTrue) ** 2;
  }
  if (trueVariance === 0) return errorVariance === 0 ? 1 : 0;
  return 1 - errorVariance / trueVariance;
}
export function topKAccuracy(yTrue, scoreRows, k = 5) {
  if (yTrue.length !== scoreRows.length) throw new RangeError("length mismatch");
  let correct = 0;
  for (let i = 0; i < yTrue.length; i++) {
    const ranked = scoreRows[i]
      .map((score, label) => ({ score, label }))
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
    if (ranked.some((item) => item.label === yTrue[i])) correct += 1;
  }
  return correct / yTrue.length;
}
export function classificationReport(yTrue, yPred) {
  const metrics = precisionRecallF1(yTrue, yPred, { average: "weighted" });
  const lines = ["label precision recall f1 support"];
  for (const row of metrics.perClass) {
    lines.push(
      `${row.label} ${row.precision.toFixed(3)} ${row.recall.toFixed(3)} `
      + `${row.f1.toFixed(3)} ${row.support}`,
    );
  }
  lines.push(`accuracy ${metrics.accuracy.toFixed(3)}`);
  lines.push(`weighted f1 ${metrics.f1.toFixed(3)}`);
  return lines.join("\n");
}
export function cohenKappa(yTrue, yPred) {
  checkPair(yTrue, yPred, "cohenKappa");
  const observed = accuracyScore(yTrue, yPred);
  const labels = [...new Set([...yTrue, ...yPred])];
  let expected = 0;
  for (const label of labels) {
    const trueRate = yTrue.filter((v) => v === label).length / yTrue.length;
    const predRate = yPred.filter((v) => v === label).length / yPred.length;
    expected += trueRate * predRate;
  }
  if (expected === 1) return observed === 1 ? 1 : 0;
  return (observed - expected) / (1 - expected);
}
export function matthewsCorrelation(yTrue, yPred, positiveLabel = 1) {
  const { tp, fp, tn, fn } = binaryCounts(yTrue, yPred, positiveLabel);
  const denom = Math.sqrt((tp + fp) * (tp + fn) * (tn + fp) * (tn + fn));
  if (denom === 0) return 0;
  return (tp * tn - fp * fn) / denom;
}
export function silhouetteScore(X, labels) {
  if (X.length !== labels.length) throw new RangeError("length mismatch");
  const clusters = [...new Set(labels)];
  if (clusters.length < 2) return 0;
  const distance = (a, b) => Math.sqrt(a.reduce((s, v, j) => s + (v - b[j]) ** 2, 0));
  let total = 0;
  for (let i = 0; i < X.length; i++) {
    const own = [];
    const otherMeans = [];
    for (const cluster of clusters) {
      const members = [];
      for (let j = 0; j < X.length; j++) {
        if (j !== i && labels[j] === cluster) members.push(distance(X[i], X[j]));
      }
      if (members.length === 0) continue;
      const mean = members.reduce((a, b) => a + b, 0) / members.length;
      if (cluster === labels[i]) own.push(mean);
      else otherMeans.push(mean);
    }
    const a = own[0] ?? 0;
    const b = Math.min(...otherMeans);
    total += Math.max(a, b) === 0 ? 0 : (b - a) / Math.max(a, b);
  }
  return total / X.length;
}
export function calibrationBins(yTrue, probabilities, bins = 10) {
  checkPair(yTrue, probabilities, "calibrationBins");
  const result = [];
  for (let b = 0; b < bins; b++) {
    const low = b / bins;
    const high = (b + 1) / bins;
    let count = 0;
    let probSum = 0;
    let positiveSum = 0;
    for (let i = 0; i < yTrue.length; i++) {
      const p = probabilities[i];
      const inside = b === bins - 1 ? p >= low && p <= high : p >= low && p < high;
      if (!inside) continue;
      count += 1;
      probSum += p;
      positiveSum += yTrue[i] === 1 ? 1 : 0;
    }
    result.push({
      low,
      high,
      count,
      meanProbability: count ? probSum / count : 0,
      positiveRate: count ? positiveSum / count : 0,
    });
  }
  return result;
}
export function expectedCalibrationError(yTrue, probabilities, bins = 10) {
  const binRows = calibrationBins(yTrue, probabilities, bins);
  let total = 0;
  for (const bin of binRows) {
    total += (bin.count / yTrue.length) * Math.abs(bin.meanProbability - bin.positiveRate);
  }
  return total;
}
