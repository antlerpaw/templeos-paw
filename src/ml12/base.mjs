// Shared detector contract: fit(X) -> score(X) (higher = more anomalous),
// predict(X) -> 0/1 labels via a contamination-quantile threshold.
import { assertMatrix } from "./linalg.mjs";
import { contaminationThreshold, labelsFromScores } from "./stats.mjs";

export class BaseDetector {
  constructor(options = {}) {
    this.contamination = options.contamination ?? 0.1;
    if (this.contamination <= 0 || this.contamination >= 1) {
      throw new RangeError("contamination must lie in (0, 1)");
    }
    this.threshold = null;
    this.dim = null;
    this.trainScores = null;
    this.fitted = false;
    this.name = this.constructor.name;
  }

  fit(X) {
    throw new Error(`${this.name}.fit is not implemented`);
  }

  score(X) {
    throw new Error(`${this.name}.score is not implemented`);
  }

  scoreOne(x) {
    return this.score([x])[0];
  }

  finishFit(X) {
    this.trainScores = this.score(X);
    this.threshold = contaminationThreshold(
      this.trainScores,
      this.contamination,
    );
    this.fitted = true;
    return this;
  }

  predict(X) {
    this.requireFitted();
    return labelsFromScores(this.score(X), this.threshold);
  }

  fitPredict(X) {
    this.fit(X);
    return this.predict(X);
  }

  fitScore(X) {
    this.fit(X);
    return this.trainScores.slice();
  }

  requireFitted() {
    if (!this.fitted) throw new Error(`${this.name} is not fitted yet`);
  }

  checkInput(X) {
    const { dim } = assertMatrix(X);
    if (this.dim !== null && dim !== this.dim) {
      throw new TypeError(`expected ${this.dim} features, got ${dim}`);
    }
    return dim;
  }

  setThresholdFromContamination(contamination) {
    this.requireFitted();
    this.contamination = contamination;
    this.threshold = contaminationThreshold(this.trainScores, contamination);
    return this.threshold;
  }

  topAnomalies(X, k = 10) {
    const scores = this.score(X);
    return scores
      .map((score, index) => ({ index, score }))
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }

  summary() {
    return {
      name: this.name,
      fitted: this.fitted,
      dim: this.dim,
      contamination: this.contamination,
      threshold: this.threshold,
      trainSize: this.trainScores ? this.trainScores.length : 0,
    };
  }
}

export function validateContamination(value) {
  if (typeof value !== "number" || value <= 0 || value >= 1) {
    throw new RangeError("contamination must lie in (0, 1)");
  }
  return value;
}

export function splitNormalAnomalous(X, labels) {
  const normal = [];
  const anomalous = [];
  for (let i = 0; i < X.length; i++) {
    if (labels[i] === 1) anomalous.push(X[i]);
    else normal.push(X[i]);
  }
  return { normal, anomalous };
}

export function featureRanges(X) {
  const { dim } = assertMatrix(X);
  const mins = new Array(dim).fill(Infinity);
  const maxs = new Array(dim).fill(-Infinity);
  for (const row of X) {
    for (let j = 0; j < dim; j++) {
      if (row[j] < mins[j]) mins[j] = row[j];
      if (row[j] > maxs[j]) maxs[j] = row[j];
    }
  }
  return { mins, maxs };
}
