// One-class SVM (lite dual solver), ECOD, COPOD and HBOS detectors.
import { BaseDetector } from "./base.mjs";
import {
  assertMatrix,
  columnMeans,
  columnSds,
  dot,
  euclideanSq,
} from "./linalg.mjs";
import { makeRng } from "./rng.mjs";
import { ecdfValue, histogram, sortedCopy } from "./stats.mjs";

export function rbfKernel(a, b, gamma) {
  return Math.exp(-gamma * euclideanSq(a, b));
}

export function linearKernel(a, b) {
  return dot(a, b);
}

export function polynomialKernel(a, b, degree = 3, coef0 = 1, gamma = null) {
  const g = gamma ?? 1 / a.length;
  return Math.pow(g * dot(a, b) + coef0, degree);
}

export function kernelMatrix(X, Y, kernelFn) {
  return X.map((x) => Y.map((y) => kernelFn(x, y)));
}

export class OneClassSvmLite extends BaseDetector {
  // Solves the OC-SVM dual  min 0.5 a'Ka  s.t. sum(a)=1, 0<=a<=1/(nu*n)
  // with pairwise SMO-style coordinate updates that preserve the equality
  // constraint exactly. Features are standardised before the RBF kernel.
  constructor(options = {}) {
    super(options);
    this.nu = options.nu ?? 0.1;
    this.gamma = options.gamma ?? null; // null -> 1/dim
    this.kernel = options.kernel ?? "rbf";
    this.iterations = options.iterations ?? 4000;
    this.seed = options.seed ?? 42;
    this.trainX = null;
    this.alpha = null;
    this.rho = 0;
    this.mean = null;
    this.sd = null;
  }

  kernelFn() {
    if (this.kernel === "linear") return (a, b) => linearKernel(a, b);
    if (this.kernel === "poly") {
      return (a, b) => polynomialKernel(a, b, 3, 1, this.gammaValue);
    }
    return (a, b) => rbfKernel(a, b, this.gammaValue);
  }

  normalize(X) {
    return X.map((row) =>
      row.map((v, j) => (v - this.mean[j]) / (this.sd[j] || 1)),
    );
  }

  fit(X) {
    const { n, dim } = assertMatrix(X);
    if (this.nu <= 0 || this.nu > 1) throw new RangeError("nu in (0, 1]");
    this.dim = dim;
    this.gammaValue = this.gamma ?? 1 / dim;
    this.mean = columnMeans(X);
    this.sd = columnSds(X, this.mean).map((v) => v || 1);
    const data = this.normalize(X);
    this.trainX = data;
    const kernelFn = this.kernelFn();
    const K = kernelMatrix(data, data, kernelFn);
    const upper = 1 / (this.nu * n);
    const alpha = new Array(n).fill(1 / n);
    // Gradient of 0.5 a'Ka is K a; maintained incrementally.
    const gradient = K.map((row) => row.reduce((acc, v) => acc + v / n, 0));
    const rng = makeRng(this.seed);
    for (let iteration = 0; iteration < this.iterations; iteration++) {
      // Pick the most violating pair: smallest gradient with room to grow,
      // largest gradient with room to shrink.
      let i = -1;
      let j = -1;
      let minGradient = Infinity;
      let maxGradient = -Infinity;
      for (let t = 0; t < n; t++) {
        if (alpha[t] < upper - 1e-12 && gradient[t] < minGradient) {
          minGradient = gradient[t];
          i = t;
        }
        if (alpha[t] > 1e-12 && gradient[t] > maxGradient) {
          maxGradient = gradient[t];
          j = t;
        }
      }
      if (i === -1 || j === -1 || i === j) break;
      if (maxGradient - minGradient < 1e-10) break;
      const curvature = K[i][i] + K[j][j] - 2 * K[i][j];
      let delta = curvature > 1e-12
        ? (gradient[j] - gradient[i]) / curvature
        : upper;
      delta = Math.min(delta, upper - alpha[i], alpha[j]);
      if (delta <= 1e-14) {
        // Random feasible pair as a fallback to escape stalls.
        i = rng.int(0, n);
        j = rng.int(0, n);
        if (i === j) continue;
        delta = Math.min(upper - alpha[i], alpha[j]) * 0.5;
        if (delta <= 0) continue;
      }
      alpha[i] += delta;
      alpha[j] -= delta;
      for (let t = 0; t < n; t++) {
        gradient[t] += delta * (K[t][i] - K[t][j]);
      }
    }
    this.alpha = alpha;
    // rho: mean decision value over free support vectors (0 < a < upper).
    const decisions = data.map((_, t) => gradient[t]);
    const free = decisions.filter(
      (_, t) => alpha[t] > 1e-9 && alpha[t] < upper - 1e-9,
    );
    this.rho = free.length
      ? free.reduce((a, b) => a + b, 0) / free.length
      : decisions.slice().sort((a, b) => a - b)[Math.floor(this.nu * n)] ?? 0;
    this.supportCount = alpha.filter((a) => a > 1e-9).length;
    return this.finishFit(X);
  }

  decisionFunction(X) {
    if (!this.alpha) throw new Error("OneClassSvmLite not fitted");
    this.checkInput(X);
    const kernelFn = this.kernelFn();
    const data = this.normalize(X);
    return data.map((x) => {
      let sum = 0;
      for (let i = 0; i < this.trainX.length; i++) {
        if (this.alpha[i] === 0) continue;
        sum += this.alpha[i] * kernelFn(this.trainX[i], x);
      }
      return sum - this.rho;
    });
  }

  score(X) {
    return this.decisionFunction(X).map((value) => -value);
  }

  toJSON() {
    return {
      type: "OneClassSvmLite",
      contamination: this.contamination,
      nu: this.nu,
      gamma: this.gamma,
      gammaValue: this.gammaValue,
      kernel: this.kernel,
      iterations: this.iterations,
      seed: this.seed,
      dim: this.dim,
      mean: this.mean,
      sd: this.sd,
      trainX: this.trainX,
      alpha: this.alpha,
      rho: this.rho,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new OneClassSvmLite(data);
    model.dim = data.dim;
    model.gammaValue = data.gammaValue;
    model.mean = data.mean;
    model.sd = data.sd;
    model.trainX = data.trainX;
    model.alpha = data.alpha;
    model.rho = data.rho;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}

export class EcodDetector extends BaseDetector {
  // Empirical Cumulative Distribution based outlier detection (Li et al.
  // 2022): score sums -log tail probabilities per feature, both sides.
  constructor(options = {}) {
    super(options);
    this.sortedColumns = null;
  }

  fit(X) {
    const { dim } = assertMatrix(X);
    this.dim = dim;
    this.sortedColumns = [];
    for (let j = 0; j < dim; j++) {
      this.sortedColumns.push(sortedCopy(X.map((row) => row[j])));
    }
    this.trainSize = X.length;
    return this.finishFit(X);
  }

  featureScores(x) {
    const n = this.trainSize;
    return x.map((value, j) => {
      const column = this.sortedColumns[j];
      const left = ecdfValue(column, value);
      // Right tail: fraction strictly above, with +1 smoothing.
      let above = 0;
      for (let i = column.length - 1; i >= 0 && column[i] > value; i--) {
        above += 1;
      }
      const rightTail = (above + 1) / (n + 1);
      const leftTail = Math.max(left, 1 / (n + 1));
      return Math.max(-Math.log(leftTail), -Math.log(rightTail));
    });
  }

  score(X) {
    if (!this.sortedColumns) throw new Error("EcodDetector not fitted");
    this.checkInput(X);
    return X.map((x) =>
      this.featureScores(x).reduce((acc, v) => acc + v, 0),
    );
  }

  toJSON() {
    return {
      type: "EcodDetector",
      contamination: this.contamination,
      dim: this.dim,
      sortedColumns: this.sortedColumns,
      trainSize: this.trainSize,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new EcodDetector(data);
    model.dim = data.dim;
    model.sortedColumns = data.sortedColumns;
    model.trainSize = data.trainSize;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}

export class CopodDetector extends BaseDetector {
  // Copula-based outlier detection: empirical copula tail probabilities,
  // using the skewness sign to pick the relevant tail per feature.
  constructor(options = {}) {
    super(options);
    this.sortedColumns = null;
    this.skewnessSigns = null;
  }

  fit(X) {
    const { dim } = assertMatrix(X);
    this.dim = dim;
    this.sortedColumns = [];
    this.skewnessSigns = [];
    for (let j = 0; j < dim; j++) {
      const column = X.map((row) => row[j]);
      this.sortedColumns.push(sortedCopy(column));
      const meanValue = column.reduce((a, b) => a + b, 0) / column.length;
      let third = 0;
      for (const v of column) third += Math.pow(v - meanValue, 3);
      this.skewnessSigns.push(third >= 0 ? 1 : -1);
    }
    this.trainSize = X.length;
    return this.finishFit(X);
  }

  score(X) {
    if (!this.sortedColumns) throw new Error("CopodDetector not fitted");
    this.checkInput(X);
    const n = this.trainSize;
    return X.map((x) => {
      let leftScore = 0;
      let rightScore = 0;
      let skewedScore = 0;
      for (let j = 0; j < x.length; j++) {
        const column = this.sortedColumns[j];
        const u = Math.min(
          n / (n + 1),
          Math.max(1 / (n + 1), ecdfValue(column, x[j])),
        );
        leftScore += -Math.log(u);
        rightScore += -Math.log(1 - u + 1 / (n + 1));
        skewedScore += this.skewnessSigns[j] > 0
          ? -Math.log(1 - u + 1 / (n + 1))
          : -Math.log(u);
      }
      return Math.max(leftScore, rightScore, skewedScore);
    });
  }

  toJSON() {
    return {
      type: "CopodDetector",
      contamination: this.contamination,
      dim: this.dim,
      sortedColumns: this.sortedColumns,
      skewnessSigns: this.skewnessSigns,
      trainSize: this.trainSize,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new CopodDetector(data);
    model.dim = data.dim;
    model.sortedColumns = data.sortedColumns;
    model.skewnessSigns = data.skewnessSigns;
    model.trainSize = data.trainSize;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}

export class HbosDetector extends BaseDetector {
  // Histogram-Based Outlier Score: per-feature -log bin frequency.
  constructor(options = {}) {
    super(options);
    this.bins = options.bins ?? 10;
    this.histograms = null;
  }

  fit(X) {
    const { dim } = assertMatrix(X);
    this.dim = dim;
    this.histograms = [];
    for (let j = 0; j < dim; j++) {
      const column = X.map((row) => row[j]);
      const hist = histogram(column, this.bins);
      const maxCount = Math.max(...hist.counts, 1);
      this.histograms.push({
        ...hist,
        heights: hist.counts.map((count) => count / maxCount),
      });
    }
    return this.finishFit(X);
  }

  score(X) {
    if (!this.histograms) throw new Error("HbosDetector not fitted");
    this.checkInput(X);
    return X.map((x) => {
      let total = 0;
      for (let j = 0; j < x.length; j++) {
        const hist = this.histograms[j];
        let index = Math.floor((x[j] - hist.min) / hist.width);
        if (index < 0 || index >= this.bins) {
          total += -Math.log(1e-4);
          continue;
        }
        total += -Math.log(Math.max(hist.heights[index], 1e-4));
      }
      return total;
    });
  }

  toJSON() {
    return {
      type: "HbosDetector",
      contamination: this.contamination,
      bins: this.bins,
      dim: this.dim,
      histograms: this.histograms,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new HbosDetector(data);
    model.dim = data.dim;
    model.histograms = data.histograms;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}

export class KernelPcaDetector extends BaseDetector {
  // Kernel PCA reconstruction in feature space (RBF kernel, centred Gram).
  constructor(options = {}) {
    super(options);
    this.nComponents = options.nComponents ?? 5;
    this.gamma = options.gamma ?? null;
    this.trainX = null;
    this.mean = null;
    this.sd = null;
  }

  normalize(X) {
    return X.map((row) =>
      row.map((v, j) => (v - this.mean[j]) / (this.sd[j] || 1)),
    );
  }

  centerKernel(K, rowMeans = null, totalMean = null) {
    const n = K.length;
    const m = K[0].length;
    const colMeans = new Array(m).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < m; j++) colMeans[j] += K[i][j] / n;
    }
    const means = rowMeans ?? colMeans;
    const grand = totalMean ??
      colMeans.reduce((a, b) => a + b, 0) / m;
    return K.map((row, i) =>
      row.map((value, j) => value - means[j] - colMeans[i] + grand),
    );
  }

  fit(X) {
    const { n, dim } = assertMatrix(X);
    this.dim = dim;
    this.gammaValue = this.gamma ?? 1 / dim;
    this.mean = columnMeans(X);
    this.sd = columnSds(X, this.mean).map((v) => v || 1);
    const data = this.normalize(X);
    this.trainX = data;
    const kernelFn = (a, b) => rbfKernel(a, b, this.gammaValue);
    const K = kernelMatrix(data, data, kernelFn);
    this.trainRowMeans = K.map(
      (row) => row.reduce((a, b) => a + b, 0) / n,
    );
    this.trainTotalMean =
      this.trainRowMeans.reduce((a, b) => a + b, 0) / n;
    const centered = this.centerKernel(K);
    // Power iteration with deflation for the top components.
    const work = centered.map((row) => row.slice());
    this.alphas = [];
    this.eigenvalues = [];
    const components = Math.min(this.nComponents, n - 1);
    for (let c = 0; c < components; c++) {
      let vector = new Array(n).fill(1 / Math.sqrt(n));
      let value = 0;
      for (let iteration = 0; iteration < 200; iteration++) {
        const next = work.map((row) => dot(row, vector));
        const length = Math.sqrt(dot(next, next));
        if (length < 1e-12) break;
        vector = next.map((v) => v / length);
        value = length;
      }
      if (value < 1e-10) break;
      this.alphas.push(vector.map((v) => v / Math.sqrt(value)));
      this.eigenvalues.push(value);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          work[i][j] -= value * vector[i] * vector[j];
        }
      }
    }
    return this.finishFit(X);
  }

  score(X) {
    if (!this.trainX) throw new Error("KernelPcaDetector not fitted");
    this.checkInput(X);
    const kernelFn = (a, b) => rbfKernel(a, b, this.gammaValue);
    const data = this.normalize(X);
    const K = kernelMatrix(data, this.trainX, kernelFn);
    const centered = this.centerKernel(
      K,
      this.trainRowMeans,
      this.trainTotalMean,
    );
    return centered.map((row, i) => {
      // ||phi(x)||^2 in centred space minus explained projection energy.
      let selfKernel = 1;
      const rowMean = K[i].reduce((a, b) => a + b, 0) / K[i].length;
      selfKernel = 1 - 2 * rowMean + this.trainTotalMean;
      let explained = 0;
      for (const alpha of this.alphas) {
        const projection = dot(alpha, row);
        explained += projection * projection;
      }
      return Math.sqrt(Math.max(0, selfKernel - explained));
    });
  }

  toJSON() {
    return {
      type: "KernelPcaDetector",
      contamination: this.contamination,
      nComponents: this.nComponents,
      gamma: this.gamma,
      gammaValue: this.gammaValue,
      dim: this.dim,
      mean: this.mean,
      sd: this.sd,
      trainX: this.trainX,
      alphas: this.alphas,
      eigenvalues: this.eigenvalues,
      trainRowMeans: this.trainRowMeans,
      trainTotalMean: this.trainTotalMean,
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data) {
    const model = new KernelPcaDetector(data);
    model.dim = data.dim;
    model.gammaValue = data.gammaValue;
    model.mean = data.mean;
    model.sd = data.sd;
    model.trainX = data.trainX;
    model.alphas = data.alphas;
    model.eigenvalues = data.eigenvalues;
    model.trainRowMeans = data.trainRowMeans;
    model.trainTotalMean = data.trainTotalMean;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}
