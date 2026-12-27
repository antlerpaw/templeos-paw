// Neighbourhood detectors: kNN distance, LOF, COF and ABOD-lite.
import { BaseDetector } from "./base.mjs";
import { assertMatrix, distance, dot, norm } from "./linalg.mjs";

export function knnSearch(trainX, query, k, metric = "euclidean", excludeIndex = -1) {
  const results = [];
  for (let i = 0; i < trainX.length; i++) {
    if (i === excludeIndex) continue;
    results.push({ index: i, distance: distance(trainX[i], query, metric) });
  }
  results.sort((a, b) => a.distance - b.distance);
  return results.slice(0, Math.min(k, results.length));
}

export function allKnn(X, k, metric = "euclidean") {
  return X.map((x, i) => knnSearch(X, x, k, metric, i));
}

export class KnnDetector extends BaseDetector {
  constructor(options = {}) {
    super(options);
    this.k = options.k ?? 5;
    this.metric = options.metric ?? "euclidean";
    this.method = options.method ?? "kth"; // kth | mean | median
    this.trainX = null;
  }

  fit(X) {
    const { dim } = assertMatrix(X);
    this.dim = dim;
    this.trainX = X.map((row) => row.slice());
    return this.finishFit(X);
  }

  aggregate(distances) {
    if (distances.length === 0) return 0;
    if (this.method === "mean") {
      return distances.reduce((a, b) => a + b, 0) / distances.length;
    }
    if (this.method === "median") {
      const sorted = distances.slice().sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    }
    return distances[distances.length - 1];
  }

  score(X) {
    if (!this.trainX) throw new Error("KnnDetector not fitted");
    this.checkInput(X);
    const selfScoring = X === this.trainX || X.length === this.trainX.length;
    return X.map((x, i) => {
      // When scoring the training set itself, drop the zero self-match.
      const neighbours = knnSearch(
        this.trainX,
        x,
        this.k + (selfScoring ? 1 : 0),
        this.metric,
        -1,
      ).filter((entry) => !(selfScoring && entry.index === i && entry.distance === 0));
      return this.aggregate(neighbours.slice(0, this.k).map((e) => e.distance));
    });
  }

  toJSON() {
    return {
      type: "KnnDetector",
      contamination: this.contamination,
      k: this.k,
      metric: this.metric,
      method: this.method,
      dim: this.dim,
      trainX: this.trainX,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new KnnDetector(data);
    model.dim = data.dim;
    model.trainX = data.trainX;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}

export class LofDetector extends BaseDetector {
  // Local Outlier Factor (Breuning et al. 2000). Novelty mode: training
  // points define local densities; queries compare against them.
  constructor(options = {}) {
    super(options);
    this.k = options.k ?? 20;
    this.metric = options.metric ?? "euclidean";
    this.trainX = null;
    this.kDistances = null;
    this.lrd = null;
    this.neighbours = null;
  }

  fit(X) {
    const { n, dim } = assertMatrix(X);
    this.dim = dim;
    this.trainX = X.map((row) => row.slice());
    const k = Math.min(this.k, Math.max(1, n - 1));
    this.effectiveK = k;
    this.neighbours = allKnn(this.trainX, k, this.metric);
    this.kDistances = this.neighbours.map(
      (list) => list[list.length - 1]?.distance ?? 0,
    );
    this.lrd = this.neighbours.map((list) => {
      let reachabilitySum = 0;
      for (const entry of list) {
        reachabilitySum += Math.max(this.kDistances[entry.index], entry.distance);
      }
      const meanReachability = reachabilitySum / Math.max(1, list.length);
      return 1 / Math.max(meanReachability, 1e-12);
    });
    return this.finishFit(X);
  }

  lofForNeighbours(neighbours) {
    let reachabilitySum = 0;
    let lrdSum = 0;
    for (const entry of neighbours) {
      reachabilitySum += Math.max(this.kDistances[entry.index], entry.distance);
      lrdSum += this.lrd[entry.index];
    }
    const count = Math.max(1, neighbours.length);
    const ownLrd = 1 / Math.max(reachabilitySum / count, 1e-12);
    return (lrdSum / count) / ownLrd;
  }

  score(X) {
    if (!this.trainX) throw new Error("LofDetector not fitted");
    this.checkInput(X);
    const isTrain = X.length === this.trainX.length;
    return X.map((x, i) => {
      if (isTrain && x.every((v, j) => v === this.trainX[i][j])) {
        return this.lofForNeighbours(this.neighbours[i]);
      }
      const neighbours = knnSearch(this.trainX, x, this.effectiveK, this.metric);
      return this.lofForNeighbours(neighbours);
    });
  }

  localDensities() {
    return this.lrd ? this.lrd.slice() : [];
  }

  toJSON() {
    return {
      type: "LofDetector",
      contamination: this.contamination,
      k: this.k,
      metric: this.metric,
      dim: this.dim,
      trainX: this.trainX,
      kDistances: this.kDistances,
      lrd: this.lrd,
      neighbours: this.neighbours,
      effectiveK: this.effectiveK,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new LofDetector(data);
    model.dim = data.dim;
    model.trainX = data.trainX;
    model.kDistances = data.kDistances;
    model.lrd = data.lrd;
    model.neighbours = data.neighbours;
    model.effectiveK = data.effectiveK;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}

export class CofDetector extends BaseDetector {
  // Connectivity-based Outlier Factor: compares the average chaining
  // distance of a point to that of its neighbours.
  constructor(options = {}) {
    super(options);
    this.k = options.k ?? 10;
    this.metric = options.metric ?? "euclidean";
    this.trainX = null;
    this.trainCof = null;
  }

  chainingDistance(X, startIndex, k) {
    // SBN path: repeatedly attach the closest remaining neighbour.
    const neighbours = knnSearch(X, X[startIndex], k, this.metric, startIndex);
    const remaining = new Set(neighbours.map((e) => e.index));
    const attached = [startIndex];
    let weightedSum = 0;
    let step = 0;
    while (remaining.size > 0) {
      let bestIndex = -1;
      let bestDistance = Infinity;
      for (const candidate of remaining) {
        for (const anchor of attached) {
          const d = distance(X[candidate], X[anchor], this.metric);
          if (d < bestDistance) {
            bestDistance = d;
            bestIndex = candidate;
          }
        }
      }
      step += 1;
      const weight = 2 * (k - step + 1) / (k * (k + 1));
      weightedSum += weight * bestDistance;
      attached.push(bestIndex);
      remaining.delete(bestIndex);
    }
    return weightedSum;
  }

  fit(X) {
    const { n, dim } = assertMatrix(X);
    this.dim = dim;
    this.trainX = X.map((row) => row.slice());
    const k = Math.min(this.k, Math.max(1, n - 1));
    this.effectiveK = k;
    const chaining = X.map((_, i) => this.chainingDistance(X, i, k));
    this.chaining = chaining;
    this.trainCof = X.map((x, i) => {
      const neighbours = knnSearch(X, x, k, this.metric, i);
      const meanNeighbour =
        neighbours.reduce((acc, e) => acc + chaining[e.index], 0) /
        Math.max(1, neighbours.length);
      return chaining[i] / Math.max(meanNeighbour, 1e-12);
    });
    return this.finishFit(X);
  }

  score(X) {
    if (!this.trainX) throw new Error("CofDetector not fitted");
    this.checkInput(X);
    const isTrain = X.length === this.trainX.length;
    return X.map((x, i) => {
      if (isTrain && x.every((v, j) => v === this.trainX[i][j])) {
        return this.trainCof[i];
      }
      const neighbours = knnSearch(this.trainX, x, this.effectiveK, this.metric);
      // Approximate chaining for a novel point against its neighbours.
      const distances = neighbours.map((e) => e.distance).sort((a, b) => a - b);
      let own = 0;
      distances.forEach((d, idx) => {
        own += (2 * (distances.length - idx)) /
          (distances.length * (distances.length + 1)) * d;
      });
      const meanNeighbour =
        neighbours.reduce((acc, e) => acc + this.chaining[e.index], 0) /
        Math.max(1, neighbours.length);
      return own / Math.max(meanNeighbour, 1e-12);
    });
  }

  toJSON() {
    return {
      type: "CofDetector",
      contamination: this.contamination,
      k: this.k,
      metric: this.metric,
      dim: this.dim,
      trainX: this.trainX,
      chaining: this.chaining,
      trainCof: this.trainCof,
      effectiveK: this.effectiveK,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new CofDetector(data);
    model.dim = data.dim;
    model.trainX = data.trainX;
    model.chaining = data.chaining;
    model.trainCof = data.trainCof;
    model.effectiveK = data.effectiveK;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}

export class AbodDetector extends BaseDetector {
  // Angle-Based Outlier Detection (fast variant): inliers see neighbours
  // from many directions, outliers see them inside a narrow cone, so the
  // variance of pairwise angle cosines is small for outliers.
  constructor(options = {}) {
    super(options);
    this.k = options.k ?? 15;
    this.trainX = null;
    this.trainScoresCache = null;
  }

  angleVariance(x, neighbours) {
    const vectors = neighbours.map((row) =>
      row.map((v, j) => v - x[j]),
    );
    let count = 0;
    let mean = 0;
    let m2 = 0;
    for (let i = 0; i < vectors.length; i++) {
      for (let j = i + 1; j < vectors.length; j++) {
        const denom = norm(vectors[i]) * norm(vectors[j]);
        if (denom === 0) continue;
        const weight = 1 / (denom * denom);
        const value = dot(vectors[i], vectors[j]) * weight;
        count += 1;
        const delta = value - mean;
        mean += delta / count;
        m2 += delta * (value - mean);
      }
    }
    return count > 1 ? m2 / (count - 1) : 0;
  }

  fit(X) {
    const { n, dim } = assertMatrix(X);
    this.dim = dim;
    this.trainX = X.map((row) => row.slice());
    const k = Math.min(this.k, Math.max(2, n - 1));
    this.effectiveK = k;
    this.trainScoresCache = X.map((x, i) => {
      const neighbours = knnSearch(X, x, k, "euclidean", i).map(
        (e) => X[e.index],
      );
      return 1 / (this.angleVariance(x, neighbours) + 1e-12);
    });
    return this.finishFit(X);
  }

  score(X) {
    if (!this.trainX) throw new Error("AbodDetector not fitted");
    this.checkInput(X);
    const isTrain = X.length === this.trainX.length;
    return X.map((x, i) => {
      if (isTrain && x.every((v, j) => v === this.trainX[i][j])) {
        return this.trainScoresCache[i];
      }
      const neighbours = knnSearch(this.trainX, x, this.effectiveK).map(
        (e) => this.trainX[e.index],
      );
      return 1 / (this.angleVariance(x, neighbours) + 1e-12);
    });
  }

  toJSON() {
    return {
      type: "AbodDetector",
      contamination: this.contamination,
      k: this.k,
      dim: this.dim,
      trainX: this.trainX,
      trainScoresCache: this.trainScoresCache,
      effectiveK: this.effectiveK,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new AbodDetector(data);
    model.dim = data.dim;
    model.trainX = data.trainX;
    model.trainScoresCache = data.trainScoresCache;
    model.effectiveK = data.effectiveK;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}

export class OdinDetector extends BaseDetector {
  // In-degree of the kNN graph: points nobody points to are suspicious.
  constructor(options = {}) {
    super(options);
    this.k = options.k ?? 10;
    this.metric = options.metric ?? "euclidean";
    this.trainX = null;
    this.inDegrees = null;
  }

  fit(X) {
    const { n, dim } = assertMatrix(X);
    this.dim = dim;
    this.trainX = X.map((row) => row.slice());
    const k = Math.min(this.k, Math.max(1, n - 1));
    this.effectiveK = k;
    this.inDegrees = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      for (const entry of knnSearch(X, X[i], k, this.metric, i)) {
        this.inDegrees[entry.index] += 1;
      }
    }
    return this.finishFit(X);
  }

  score(X) {
    if (!this.trainX) throw new Error("OdinDetector not fitted");
    this.checkInput(X);
    const isTrain = X.length === this.trainX.length;
    return X.map((x, i) => {
      if (isTrain && x.every((v, j) => v === this.trainX[i][j])) {
        return -this.inDegrees[i];
      }
      // Novel point: how many training points would adopt it as neighbour?
      let adopters = 0;
      for (let t = 0; t < this.trainX.length; t++) {
        const neighbours = knnSearch(this.trainX, this.trainX[t], this.effectiveK, this.metric, t);
        const kth = neighbours[neighbours.length - 1]?.distance ?? Infinity;
        if (distance(x, this.trainX[t], this.metric) < kth) adopters += 1;
      }
      return -adopters;
    });
  }

  toJSON() {
    return {
      type: "OdinDetector",
      contamination: this.contamination,
      k: this.k,
      metric: this.metric,
      dim: this.dim,
      trainX: this.trainX,
      inDegrees: this.inDegrees,
      effectiveK: this.effectiveK,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new OdinDetector(data);
    model.dim = data.dim;
    model.trainX = data.trainX;
    model.inDegrees = data.inDegrees;
    model.effectiveK = data.effectiveK;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}
