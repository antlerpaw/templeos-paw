import { Variable, customOp, sub, squareVar, meanAll, sumAll, scale, absVar, mul, add } from "./autograd.mjs";
import { sigmoidScalar } from "./activations.mjs";

function asVar(value) {
  return value instanceof Variable ? value : Variable.from(value);
}
function checkSameSize(a, b, label) {
  if (a.size !== b.size) throw new RangeError(`${label}: size mismatch ${a.size} vs ${b.size}`);
}
export function mseLoss(predInput, targetInput, reduction = "mean") {
  const pred = asVar(predInput);
  const target = asVar(targetInput);
  checkSameSize(pred, target, "mseLoss");
  const diff = sub(pred, target);
  const squared = squareVar(diff);
  if (reduction === "mean") return meanAll(squared);
  if (reduction === "sum") return sumAll(squared);
  if (reduction === "none") return squared;
  throw new RangeError(`unknown reduction ${reduction}`);
}
export function maeLoss(predInput, targetInput, reduction = "mean") {
  const pred = asVar(predInput);
  const target = asVar(targetInput);
  checkSameSize(pred, target, "maeLoss");
  const absolute = absVar(sub(pred, target));
  if (reduction === "mean") return meanAll(absolute);
  if (reduction === "sum") return sumAll(absolute);
  if (reduction === "none") return absolute;
  throw new RangeError(`unknown reduction ${reduction}`);
}
export function huberLoss(predInput, targetInput, delta = 1, reduction = "mean") {
  const pred = asVar(predInput);
  const target = asVar(targetInput);
  checkSameSize(pred, target, "huberLoss");
  if (delta <= 0) throw new RangeError("delta must be positive");
  const out = new Float64Array(pred.size);
  for (let i = 0; i < pred.size; i++) {
    const err = Math.abs(pred.data[i] - target.data[i]);
    out[i] = err <= delta ? 0.5 * err * err : delta * (err - 0.5 * delta);
  }
  const elementwise = customOp([pred], out, pred.shape, [
    (g) => {
      const grad = new Float64Array(pred.size);
      for (let i = 0; i < pred.size; i++) {
        const err = pred.data[i] - target.data[i];
        grad[i] = g[i] * Math.max(-delta, Math.min(delta, err));
      }
      return grad;
    },
  ]);
  if (reduction === "mean") return meanAll(elementwise);
  if (reduction === "sum") return sumAll(elementwise);
  if (reduction === "none") return elementwise;
  throw new RangeError(`unknown reduction ${reduction}`);
}
export function crossEntropyLoss(logitsInput, labels, options = {}) {
  const logits = asVar(logitsInput);
  if (logits.ndim !== 2) throw new RangeError("crossEntropyLoss needs 2D logits");
  const [rows, cols] = logits.shape;
  if (labels.length !== rows) throw new RangeError("labels length must match batch size");
  const labelSmoothing = options.labelSmoothing ?? 0;
  const classWeights = options.classWeights ?? null;
  if (labelSmoothing < 0 || labelSmoothing >= 1) throw new RangeError("labelSmoothing in [0,1)");
  const probs = new Float64Array(logits.size);
  let total = 0;
  let weightSum = 0;
  for (let i = 0; i < rows; i++) {
    const label = labels[i];
    if (!Number.isInteger(label) || label < 0 || label >= cols) {
      throw new RangeError(`label ${label} out of range`);
    }
    let max = -Infinity;
    for (let j = 0; j < cols; j++) max = Math.max(max, logits.data[i * cols + j]);
    let sum = 0;
    for (let j = 0; j < cols; j++) {
      probs[i * cols + j] = Math.exp(logits.data[i * cols + j] - max);
      sum += probs[i * cols + j];
    }
    for (let j = 0; j < cols; j++) probs[i * cols + j] /= sum;
    const logSum = max + Math.log(sum);
    let rowLoss = 0;
    for (let j = 0; j < cols; j++) {
      const targetProb = (j === label ? 1 - labelSmoothing : 0) + labelSmoothing / cols;
      rowLoss -= targetProb * (logits.data[i * cols + j] - logSum);
    }
    const weight = classWeights ? classWeights[label] : 1;
    total += weight * rowLoss;
    weightSum += weight;
  }
  const meanLoss = total / weightSum;
  return customOp([logits], new Float64Array([meanLoss]), [], [
    (g) => {
      const grad = new Float64Array(logits.size);
      for (let i = 0; i < rows; i++) {
        const label = labels[i];
        const weight = (classWeights ? classWeights[label] : 1) / weightSum;
        for (let j = 0; j < cols; j++) {
          const targetProb = (j === label ? 1 - labelSmoothing : 0) + labelSmoothing / cols;
          grad[i * cols + j] = g[0] * weight * (probs[i * cols + j] - targetProb);
        }
      }
      return grad;
    },
  ]);
}
export function binaryCrossEntropyWithLogits(logitsInput, targetsInput, options = {}) {
  const logits = asVar(logitsInput);
  const targets = asVar(targetsInput);
  checkSameSize(logits, targets, "binaryCrossEntropyWithLogits");
  const posWeight = options.posWeight ?? 1;
  const out = new Float64Array(logits.size);
  for (let i = 0; i < logits.size; i++) {
    const x = logits.data[i];
    const z = targets.data[i];
    const stable = Math.max(x, 0) - x * z + Math.log1p(Math.exp(-Math.abs(x)));
    const weighted = z === 1 ? posWeight * stable : stable;
    out[i] = weighted;
  }
  const elementwise = customOp([logits], out, logits.shape, [
    (g) => {
      const grad = new Float64Array(logits.size);
      for (let i = 0; i < logits.size; i++) {
        const z = targets.data[i];
        const weight = z === 1 ? posWeight : 1;
        grad[i] = g[i] * weight * (sigmoidScalar(logits.data[i]) - z);
      }
      return grad;
    },
  ]);
  const reduction = options.reduction ?? "mean";
  if (reduction === "mean") return meanAll(elementwise);
  if (reduction === "sum") return sumAll(elementwise);
  if (reduction === "none") return elementwise;
  throw new RangeError(`unknown reduction ${reduction}`);
}
export function binaryCrossEntropy(probsInput, targetsInput, eps = 1e-12) {
  const probs = asVar(probsInput);
  const targets = asVar(targetsInput);
  checkSameSize(probs, targets, "binaryCrossEntropy");
  const out = new Float64Array(probs.size);
  for (let i = 0; i < probs.size; i++) {
    const p = Math.min(1 - eps, Math.max(eps, probs.data[i]));
    const z = targets.data[i];
    out[i] = -(z * Math.log(p) + (1 - z) * Math.log(1 - p));
  }
  const elementwise = customOp([probs], out, probs.shape, [
    (g) => {
      const grad = new Float64Array(probs.size);
      for (let i = 0; i < probs.size; i++) {
        const p = Math.min(1 - eps, Math.max(eps, probs.data[i]));
        const z = targets.data[i];
        grad[i] = g[i] * ((p - z) / (p * (1 - p)));
      }
      return grad;
    },
  ]);
  return meanAll(elementwise);
}
export function klDivergenceLoss(logProbsInput, targetProbsInput) {
  const logProbs = asVar(logProbsInput);
  const target = asVar(targetProbsInput);
  checkSameSize(logProbs, target, "klDivergenceLoss");
  const rows = logProbs.ndim === 2 ? logProbs.shape[0] : 1;
  const out = new Float64Array(1);
  for (let i = 0; i < logProbs.size; i++) {
    const p = target.data[i];
    if (p > 0) out[0] += p * (Math.log(p) - logProbs.data[i]);
  }
  out[0] /= rows;
  return customOp([logProbs], out, [], [
    (g) => {
      const grad = new Float64Array(logProbs.size);
      for (let i = 0; i < logProbs.size; i++) grad[i] = (-g[0] * target.data[i]) / rows;
      return grad;
    },
  ]);
}
export function hingeLoss(scoresInput, labels) {
  const scores = asVar(scoresInput);
  if (scores.size !== labels.length) throw new RangeError("hinge labels length mismatch");
  const out = new Float64Array(scores.size);
  for (let i = 0; i < scores.size; i++) {
    const y = labels[i] === 1 ? 1 : -1;
    out[i] = Math.max(0, 1 - y * scores.data[i]);
  }
  const elementwise = customOp([scores], out, scores.shape, [
    (g) => {
      const grad = new Float64Array(scores.size);
      for (let i = 0; i < scores.size; i++) {
        const y = labels[i] === 1 ? 1 : -1;
        grad[i] = 1 - y * scores.data[i] > 0 ? -g[i] * y : 0;
      }
      return grad;
    },
  ]);
  return meanAll(elementwise);
}
export function l2Penalty(params, lambda = 0.0001) {
  if (lambda < 0) throw new RangeError("lambda must be non-negative");
  let total = Variable.scalar(0);
  for (const param of params) total = add(total, sumAll(squareVar(param)));
  return scale(total, 0.5 * lambda);
}
export function l1Penalty(params, lambda = 0.0001) {
  if (lambda < 0) throw new RangeError("lambda must be non-negative");
  let total = Variable.scalar(0);
  for (const param of params) total = add(total, sumAll(absVar(param)));
  return scale(total, lambda);
}
export function cosineEmbeddingLoss(aInput, bInput, labels, margin = 0) {
  const a = asVar(aInput);
  const b = asVar(bInput);
  if (a.ndim !== 2 || b.ndim !== 2 || a.shape[0] !== b.shape[0] || a.shape[1] !== b.shape[1]) {
    throw new RangeError("cosineEmbeddingLoss needs matching matrices");
  }
  const [rows, cols] = a.shape;
  if (labels.length !== rows) throw new RangeError("labels length mismatch");
  const cosines = new Float64Array(rows);
  let total = 0;
  for (let i = 0; i < rows; i++) {
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let j = 0; j < cols; j++) {
      dot += a.data[i * cols + j] * b.data[i * cols + j];
      normA += a.data[i * cols + j] ** 2;
      normB += b.data[i * cols + j] ** 2;
    }
    cosines[i] = dot / Math.max(1e-12, Math.sqrt(normA) * Math.sqrt(normB));
    total += labels[i] === 1 ? 1 - cosines[i] : Math.max(0, cosines[i] - margin);
  }
  const mean = total / rows;
  const gradFor = (self, other, isA) => (g) => {
    const grad = new Float64Array(self.size);
    for (let i = 0; i < rows; i++) {
      const active = labels[i] === 1 || cosines[i] > margin;
      if (!active) continue;
      const coeff = (labels[i] === 1 ? -1 : 1) * (g[0] / rows);
      let normSelf = 0;
      let normOther = 0;
      let dot = 0;
      for (let j = 0; j < cols; j++) {
        normSelf += self.data[i * cols + j] ** 2;
        normOther += other.data[i * cols + j] ** 2;
        dot += self.data[i * cols + j] * other.data[i * cols + j];
      }
      const denom = Math.max(1e-12, Math.sqrt(normSelf) * Math.sqrt(normOther));
      for (let j = 0; j < cols; j++) {
        const dCos = other.data[i * cols + j] / denom
          - (dot * self.data[i * cols + j]) / (denom * Math.max(1e-12, normSelf));
        grad[i * cols + j] = coeff * dCos;
      }
      void isA;
    }
    return grad;
  };
  return customOp([a, b], new Float64Array([mean]), [], [gradFor(a, b, true), gradFor(b, a, false)]);
}
export function mseValue(predictions, targets) {
  if (predictions.length !== targets.length) throw new RangeError("length mismatch");
  let sum = 0;
  for (let i = 0; i < predictions.length; i++) sum += (predictions[i] - targets[i]) ** 2;
  return sum / predictions.length;
}
export function crossEntropyValue(logitsRows, labels) {
  let total = 0;
  for (let i = 0; i < logitsRows.length; i++) {
    const row = logitsRows[i];
    const max = Math.max(...row);
    let sum = 0;
    for (const v of row) sum += Math.exp(v - max);
    total += max + Math.log(sum) - row[labels[i]];
  }
  return total / logitsRows.length;
}
export const LOSSES = {
  mse: (pred, target) => mseLoss(pred, target),
  mae: (pred, target) => maeLoss(pred, target),
  huber: (pred, target) => huberLoss(pred, target),
  crossEntropy: (logits, labels) => crossEntropyLoss(logits, labels),
  bceWithLogits: (logits, target) => binaryCrossEntropyWithLogits(logits, target),
};
export { mul as _mulForLossComposition };
