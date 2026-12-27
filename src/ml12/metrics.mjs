// Evaluation metrics for anomaly scores against binary ground truth.
// Convention throughout ml12: label 1 = anomaly, higher score = stranger.
import { quantile, ranks, sortedCopy } from "./stats.mjs";

function checkPairs(labels, scores) {
  if (!Array.isArray(labels) || !Array.isArray(scores)) {
    throw new TypeError("labels and scores must be arrays");
  }
  if (labels.length !== scores.length || labels.length === 0) {
    throw new RangeError("labels and scores must share a non-zero length");
  }
  let positives = 0;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== 0 && labels[i] !== 1) {
      throw new TypeError(`label ${i} must be 0 or 1`);
    }
    if (!Number.isFinite(scores[i])) {
      throw new TypeError(`score ${i} is not finite`);
    }
    positives += labels[i];
  }
  return { positives, negatives: labels.length - positives };
}

export function confusionAt(labels, scores, threshold) {
  checkPairs(labels, scores);
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (let i = 0; i < labels.length; i++) {
    const predicted = scores[i] >= threshold ? 1 : 0;
    if (predicted === 1 && labels[i] === 1) tp += 1;
    else if (predicted === 1 && labels[i] === 0) fp += 1;
    else if (predicted === 0 && labels[i] === 0) tn += 1;
    else fn += 1;
  }
  return { tp, fp, tn, fn };
}

export function precisionRecallF1(labels, scores, threshold) {
  const { tp, fp, fn, tn } = confusionAt(labels, scores, threshold);
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const specificity = tn + fp === 0 ? 0 : tn / (tn + fp);
  const f1 =
    precision + recall === 0
      ? 0
      : (2 * precision * recall) / (precision + recall);
  const accuracy = (tp + tn) / labels.length;
  const balancedAccuracy = (recall + specificity) / 2;
  const mccDenom = Math.sqrt((tp + fp) * (tp + fn) * (tn + fp) * (tn + fn));
  const mcc = mccDenom === 0 ? 0 : (tp * tn - fp * fn) / mccDenom;
  return { precision, recall, specificity, f1, accuracy, balancedAccuracy, mcc };
}

export function rocAuc(labels, scores) {
  const { positives, negatives } = checkPairs(labels, scores);
  if (positives === 0 || negatives === 0) return 0.5;
  const scoreRanks = ranks(scores);
  let rankSumPositives = 0;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] === 1) rankSumPositives += scoreRanks[i];
  }
  const auc =
    (rankSumPositives - (positives * (positives + 1)) / 2) /
    (positives * negatives);
  return Math.min(1, Math.max(0, auc));
}

export function averagePrecision(labels, scores) {
  const { positives } = checkPairs(labels, scores);
  if (positives === 0) return 0;
  const order = scores
    .map((score, index) => ({ score, index }))
    .sort((a, b) => b.score - a.score);
  let tp = 0;
  let precisionSum = 0;
  for (let rank = 0; rank < order.length; rank++) {
    if (labels[order[rank].index] === 1) {
      tp += 1;
      precisionSum += tp / (rank + 1);
    }
  }
  return precisionSum / positives;
}

export function prAuc(labels, scores) {
  // Trapezoidal area under the precision-recall curve.
  const curve = prCurve(labels, scores);
  let area = 0;
  for (let i = 1; i < curve.length; i++) {
    const width = curve[i].recall - curve[i - 1].recall;
    area += width * (curve[i].precision + curve[i - 1].precision) / 2;
  }
  return area;
}

export function rocCurve(labels, scores) {
  const { positives, negatives } = checkPairs(labels, scores);
  const thresholds = [Infinity, ...sortedCopy(scores).reverse(), -Infinity];
  const unique = [...new Set(thresholds)];
  return unique.map((threshold) => {
    const { tp, fp } = confusionAt(labels, scores, threshold);
    return {
      threshold,
      tpr: positives === 0 ? 0 : tp / positives,
      fpr: negatives === 0 ? 0 : fp / negatives,
    };
  });
}

export function prCurve(labels, scores) {
  const { positives } = checkPairs(labels, scores);
  const thresholds = [...new Set(sortedCopy(scores).reverse())];
  const points = [{ threshold: Infinity, precision: 1, recall: 0 }];
  for (const threshold of thresholds) {
    const { tp, fp } = confusionAt(labels, scores, threshold);
    points.push({
      threshold,
      precision: tp + fp === 0 ? 1 : tp / (tp + fp),
      recall: positives === 0 ? 0 : tp / positives,
    });
  }
  return points;
}

export function bestThresholdByF1(labels, scores) {
  const candidates = [...new Set(scores)].sort((a, b) => a - b);
  let best = { threshold: candidates[0], f1: -1, precision: 0, recall: 0 };
  for (const threshold of candidates) {
    const metrics = precisionRecallF1(labels, scores, threshold);
    if (metrics.f1 > best.f1) {
      best = {
        threshold,
        f1: metrics.f1,
        precision: metrics.precision,
        recall: metrics.recall,
      };
    }
  }
  return best;
}

export function bestThresholdByYouden(labels, scores) {
  const candidates = [...new Set(scores)].sort((a, b) => a - b);
  let best = { threshold: candidates[0], youden: -Infinity, tpr: 0, fpr: 0 };
  for (const threshold of candidates) {
    const metrics = precisionRecallF1(labels, scores, threshold);
    const youden = metrics.recall + metrics.specificity - 1;
    if (youden > best.youden) {
      best = {
        threshold,
        youden,
        tpr: metrics.recall,
        fpr: 1 - metrics.specificity,
      };
    }
  }
  return best;
}

export function thresholdAtFpr(labels, scores, targetFpr = 0.05) {
  const negativeScores = scores.filter((_, i) => labels[i] === 0);
  if (negativeScores.length === 0) return Math.min(...scores);
  return quantile(negativeScores, 1 - targetFpr);
}

export function precisionAtK(labels, scores, k) {
  checkPairs(labels, scores);
  const order = scores
    .map((score, index) => ({ score, index }))
    .sort((a, b) => b.score - a.score);
  const take = Math.min(k, order.length);
  let hits = 0;
  for (let i = 0; i < take; i++) hits += labels[order[i].index];
  return take === 0 ? 0 : hits / take;
}

export function recallAtK(labels, scores, k) {
  const { positives } = checkPairs(labels, scores);
  if (positives === 0) return 0;
  const order = scores
    .map((score, index) => ({ score, index }))
    .sort((a, b) => b.score - a.score);
  const take = Math.min(k, order.length);
  let hits = 0;
  for (let i = 0; i < take; i++) hits += labels[order[i].index];
  return hits / positives;
}

export function ndcgAtK(labels, scores, k = labels.length) {
  checkPairs(labels, scores);
  const order = scores
    .map((score, index) => ({ score, index }))
    .sort((a, b) => b.score - a.score);
  let dcg = 0;
  const take = Math.min(k, order.length);
  for (let i = 0; i < take; i++) {
    dcg += labels[order[i].index] / Math.log2(i + 2);
  }
  const ideal = labels.slice().sort((a, b) => b - a);
  let idcg = 0;
  for (let i = 0; i < take; i++) idcg += ideal[i] / Math.log2(i + 2);
  return idcg === 0 ? 0 : dcg / idcg;
}

export function topKIndices(scores, k) {
  return scores
    .map((score, index) => ({ score, index }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((entry) => entry.index);
}

export function brierScore(labels, probabilities) {
  checkPairs(labels, probabilities);
  let total = 0;
  for (let i = 0; i < labels.length; i++) {
    const p = Math.min(1, Math.max(0, probabilities[i]));
    total += (p - labels[i]) * (p - labels[i]);
  }
  return total / labels.length;
}

export function logLoss(labels, probabilities, epsilon = 1e-15) {
  checkPairs(labels, probabilities);
  let total = 0;
  for (let i = 0; i < labels.length; i++) {
    const p = Math.min(1 - epsilon, Math.max(epsilon, probabilities[i]));
    total += labels[i] * Math.log(p) + (1 - labels[i]) * Math.log(1 - p);
  }
  return -total / labels.length;
}

export function calibrationBins(labels, probabilities, bins = 10) {
  checkPairs(labels, probabilities);
  const out = [];
  for (let b = 0; b < bins; b++) {
    const low = b / bins;
    const high = (b + 1) / bins;
    let count = 0;
    let predictedSum = 0;
    let positiveSum = 0;
    for (let i = 0; i < labels.length; i++) {
      const p = probabilities[i];
      const inside = b === bins - 1 ? p >= low && p <= high : p >= low && p < high;
      if (!inside) continue;
      count += 1;
      predictedSum += p;
      positiveSum += labels[i];
    }
    out.push({
      low,
      high,
      count,
      meanPredicted: count === 0 ? 0 : predictedSum / count,
      fractionPositive: count === 0 ? 0 : positiveSum / count,
    });
  }
  return out;
}

export function expectedCalibrationError(labels, probabilities, bins = 10) {
  const table = calibrationBins(labels, probabilities, bins);
  let error = 0;
  for (const bin of table) {
    error +=
      (bin.count / labels.length) *
      Math.abs(bin.meanPredicted - bin.fractionPositive);
  }
  return error;
}

export function partialAuc(labels, scores, maxFpr = 0.1) {
  const curve = rocCurve(labels, scores)
    .filter((point) => point.fpr <= maxFpr)
    .sort((a, b) => a.fpr - b.fpr);
  if (curve.length < 2) return 0;
  let area = 0;
  for (let i = 1; i < curve.length; i++) {
    const width = curve[i].fpr - curve[i - 1].fpr;
    area += width * (curve[i].tpr + curve[i - 1].tpr) / 2;
  }
  return area / maxFpr;
}

export function evaluateScores(labels, scores, contamination = null) {
  const { positives } = checkPairs(labels, scores);
  const rate = contamination ?? positives / labels.length;
  const threshold = quantile(scores, 1 - rate);
  const atThreshold = precisionRecallF1(labels, scores, threshold);
  const best = bestThresholdByF1(labels, scores);
  const k = Math.max(1, positives);
  return {
    n: labels.length,
    positives,
    contamination: rate,
    rocAuc: rocAuc(labels, scores),
    averagePrecision: averagePrecision(labels, scores),
    prAuc: prAuc(labels, scores),
    partialAuc10: partialAuc(labels, scores, 0.1),
    precisionAtK: precisionAtK(labels, scores, k),
    recallAtK: recallAtK(labels, scores, k),
    ndcg: ndcgAtK(labels, scores),
    threshold,
    precision: atThreshold.precision,
    recall: atThreshold.recall,
    f1: atThreshold.f1,
    bestF1: best.f1,
    bestThreshold: best.threshold,
  };
}

export function compareDetectors(labels, scoreMap) {
  const rows = [];
  for (const [name, scores] of Object.entries(scoreMap)) {
    const evaluation = evaluateScores(labels, scores);
    rows.push({ name, ...evaluation });
  }
  rows.sort((a, b) => b.rocAuc - a.rocAuc);
  return rows;
}

export function rankAgreement(scoresA, scoresB) {
  // Spearman correlation between two detectors' rankings.
  const ranksA = ranks(scoresA);
  const ranksB = ranks(scoresB);
  const n = scoresA.length;
  const meanA = ranksA.reduce((a, b) => a + b, 0) / n;
  const meanB = ranksB.reduce((a, b) => a + b, 0) / n;
  let numerator = 0;
  let denomA = 0;
  let denomB = 0;
  for (let i = 0; i < n; i++) {
    numerator += (ranksA[i] - meanA) * (ranksB[i] - meanB);
    denomA += (ranksA[i] - meanA) ** 2;
    denomB += (ranksB[i] - meanB) ** 2;
  }
  const denom = Math.sqrt(denomA * denomB);
  return denom === 0 ? 0 : numerator / denom;
}
